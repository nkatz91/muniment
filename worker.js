// Quittary Worker — serves site/ assets and handles Paddle fulfillment.
// POST /api/paddle-webhook  Paddle -> verify -> mint license serial -> KV
// GET  /api/order?txn=...   success page -> license lookup by transaction id
// Everything else falls through to static assets.

import { PRO_PRICES } from "./site/catalog.js";
import { reportEvents, reportingBase } from "./src/qtr-report-events.mjs";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const response = await route(request, env, url);
    if (!url.pathname.startsWith("/api/")) return response;
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, headers });
  },
};

async function route(request, env, url) {
    // Count accepted POSTs using Cloudflare's existing request analytics.
    // No application log, KV entry, cookie or request-body parsing.
    if (url.pathname.startsWith('/api/analytics/')) {
      const accepted = reportEvents.some((event) => url.href === reportingBase + event)
        && request.method === 'POST' && request.headers.get('X-Quittary-Wave') === '1'
        && (!request.body || request.headers.get('content-length') === '0')
        && !request.headers.has('cookie') && !request.headers.has('authorization');
      return new Response(null, { status: accepted ? 204 : 400 });
    }
    if (url.pathname === "/travelers" && ["GET", "HEAD"].includes(request.method)) {
      url.pathname = "/";
      return env.ASSETS.fetch(new Request(url, request));
    }
    if (url.pathname === "/api/checkout-config" && request.method === "GET")
      return checkoutConfig(env);
    if (url.pathname === "/api/paddle-webhook" && request.method === "POST")
      return handleWebhook(request, env);
    if (url.pathname === "/api/order" && request.method === "GET")
      return rateLimited(request, env, () => handleOrder(url, env));
    if (url.pathname === "/api/license" && request.method === "GET")
      return rateLimited(request, env, () => handleLicense(url, env));
    if (url.pathname === "/api/shipment" && request.method === "POST")
      return rateLimited(request, env, () => handleShipmentPost(request, env));
    if (url.pathname === "/api/shipment" && request.method === "GET")
      return rateLimited(request, env, () => handleShipmentGet(url, env));
    return env.ASSETS.fetch(request);
}

// Off unless deliberately enabled. Only the public client token is returned.
function checkoutConfig(env) {
  const prefix = { sandbox: "test_", production: "live_" }[env.PADDLE_ENV];
  const token = env.PADDLE_CLIENT_TOKEN;
  if (env.PRO_CHECKOUT !== "enabled" || !prefix || typeof token !== "string" || !token.startsWith(prefix))
    return Response.json({ enabled: false });
  return Response.json({ enabled: true, environment: env.PADDLE_ENV, token });
}

// Sliding-window throttle for public lookups - serial/txn ids are the
// bearer secrets, so probing is bounded per client IP. 30 req/min.
async function rateLimited(request, env, handler) {
  const ip = request.headers.get("cf-connecting-ip") || "anon";
  const win = Math.floor(Date.now() / 60000);
  const key = `rl:${ip}:${win}`;
  const n = Number(await env.LICENSES.get(key) || 0) + 1;
  await env.LICENSES.put(key, String(n), { expirationTtl: 120 });
  if (n > 30)
    return Response.json({ error: "rate limited" }, { status: 429 });
  return handler();
}

async function handleWebhook(request, env) {
  const signature = request.headers.get("paddle-signature") ?? "";
  const rawBody = await request.text();
  if (!signature || !rawBody)
    return Response.json({ error: "missing signature or body" }, { status: 400 });
  if (!env.PADDLE_WEBHOOK_SECRET)
    return Response.json({ error: "webhook not configured" }, { status: 500 });

  let event = null;
  try {
    if (!(await verifySignature(rawBody, signature, env.PADDLE_WEBHOOK_SECRET)))
      return Response.json({ error: "bad signature" }, { status: 401 });

    try { event = JSON.parse(rawBody); } catch { /* reported below */ }
    if (typeof event?.event_id !== "string" || !/^[\w-]{1,128}$/.test(event.event_id)
        || Number.isNaN(Date.parse(event.occurred_at ?? "")) || typeof event.data?.id !== "string" || !event.data.id)
      return Response.json({ error: "malformed event" }, { status: 400 });

    const key = "event:" + event.event_id;
    if (await env.LICENSES.get(key)) return Response.json({ received: true, duplicate: true });

    let handled = true;
    if (event.event_type === "transaction.completed") {
      handled = await completeTransaction(env, event);
    } else if (/^subscription\.(created|trialing|updated|canceled|activated|resumed|paused|past_due)$/.test(event.event_type)) {
      handled = await changeSubscription(env, event);
    }
    // Marked only once fully handled, so a failure is retried by the provider.
    await env.LICENSES.put(key, "1", { expirationTtl: 90 * 86400 });
    if (!handled) {
      console.warn("webhook ignored:", event.event_type, event.event_id);
      return Response.json({ received: true, ignored: true });
    }
    return Response.json({ received: true });
  } catch (e) {
    // Names only: messages and objects may carry customer data.
    console.error("webhook error:", e?.name, event?.event_id ?? "");
    return Response.json({ error: "internal" }, { status: 500 });
  }
}

// Events arrive out of order; the issuer's occurred_at is the ordering key.
function eventTime(event) {
  const at = Date.parse(event.occurred_at ?? "");
  return Number.isNaN(at) ? Date.now() : at;
}

// Null for anything this catalog cannot fulfil. Sandbox and production
// price ids are never accepted by the other environment.
function entitle(items, env) {
  const sandbox = env.PADDLE_ENV === "sandbox";
  const pro = Object.entries(PRO_PRICES[sandbox ? "sandbox" : "production"]);
  const interval = (id) => pro.find(([, price]) => price === id)?.[0];
  if (items.some((i) => interval(i.price_id))) {
    // Pro is exactly one seat; a mixed or multi-quantity cart is unsupported.
    if (items.length !== 1 || items[0].quantity !== 1) return null;
    return { plan: "pro", interval: interval(items[0].price_id), seats: 1, projects: 0, packs: 0,
      solo: false, pro: true, unlimited_projects: true };
  }
  const legacy = sandbox ? {} : ENTITLEMENTS;
  // A partly known cart is not fulfilled by guesswork: it goes to review.
  if (!items.length || !items.every((i) => Object.hasOwn(legacy, i.price_id))) return null;
  const entitlements = { seats: 0, projects: 0, packs: 0, solo: false };
  for (const i of items) {
    const e = legacy[i.price_id];
    if (e.kind === "solo") { entitlements.solo = true; entitlements.seats += e.seats; entitlements.projects += e.projects; }
    else if (e.kind === "seats") entitlements.seats += e.qty * i.quantity;
    else if (e.kind === "projects") entitlements.projects += e.qty * i.quantity;
    else if (e.kind === "pack") entitlements.packs += e.qty * i.quantity;
  }
  return entitlements;
}

async function saveRecord(env, record, ...txnIds) {
  const json = JSON.stringify(record);
  await env.LICENSES.put(`serial:${record.serial}`, json);
  for (const id of new Set([record.txn_id, ...txnIds])) await env.LICENSES.put(`txn:${id}`, json);
}

async function completeTransaction(env, event) {
  const txn = event.data;
  if (await env.LICENSES.get(`txn:${txn.id}`)) return true;
  const items = (txn.items ?? []).map((i) => ({ price_id: i.price_id ?? i.price?.id, quantity: i.quantity ?? 1 }));
  const entitlements = entitle(items, env);
  const subId = txn.subscription_id ?? null;
  if (!entitlements || (entitlements.pro && !subId)) {
    // Paid but not fulfillable: keep a note for support, never provision.
    await env.LICENSES.put(`review:${txn.id}`,
      JSON.stringify({ event_id: event.event_id ?? null, at: new Date().toISOString() }),
      { expirationTtl: 90 * 86400 });
    return false;
  }

  const at = eventTime(event);
  // verify_by is encoded at mint: billing period end + 5 days grace, or 35
  // days when the period is missing. One-time purchases are permanent.
  const periodEnd = Date.parse(txn.billing_period?.ends_at ?? "");
  const verifyBy = subId
    ? new Date(Number.isNaN(periodEnd) ? at + 35 * DAY : periodEnd + 5 * DAY).toISOString()
    : null;

  // Renewals must not mint new serials - the subscription's serial is the
  // durable bearer credential; a renewal just re-extends it.
  const existing = subId ? await env.LICENSES.get(`sub:${subId}`) : null;
  if (existing) {
    const record = await env.LICENSES.get(`serial:${existing}`, "json");
    // Failing lets the provider retry instead of dropping a paid renewal.
    if (!record) throw new Error("subscription index points at a missing serial record");
    if (record.txn_id !== txn.id && at >= (record.txn_occurred_at ?? 0)) {
      if (!record.verify_by || verifyBy > record.verify_by) record.verify_by = verifyBy;
      record.txn_occurred_at = at;
      record.renewed_at = new Date().toISOString();
      record.last_renewal_txn = txn.id;
      // Legacy add-on proration carries only part of the plan: keep its totals.
      if (entitlements.pro) { record.items = items; record.entitlements = entitlements; }
      // Cancellation is final, and a newer lifecycle event outranks this payment.
      if (record.subscription_status !== "canceled" && !((record.status_at ?? 0) > at))
        record.subscription_status = "active";
    }
    await saveRecord(env, record, txn.id);
    return true;
  }

  const serial = mintSerial();
  const pending = subId ? await env.LICENSES.get(`lifecycle:${subId}`, "json") : null;
  const overrides = pending && (pending.status === "canceled" || pending.at > at);
  const record = {
    serial,
    txn_id: txn.id,
    customer_id: txn.customer_id ?? null,
    email: txn.customer?.email ?? null,
    items,
    entitlements,
    subscription_id: subId,
    subscription_status: subId ? (overrides ? pending.status : "active") : null,
    status_at: overrides ? pending.at : 0,
    txn_occurred_at: at,
    issued_at: new Date().toISOString(),
    // when the record must be re-verified; null = permanent capacity
    verify_by: verifyBy,
  };
  // The txn: entry marks completion, so it is written last and a retry
  // after a partial failure finds the subscription's serial.
  const json = JSON.stringify(record);
  await env.LICENSES.put(`serial:${serial}`, json);
  if (subId) await env.LICENSES.put(`sub:${subId}`, serial);
  await env.LICENSES.put(`txn:${txn.id}`, json);
  return true;
}

// Subscription lifecycle flips the status only; the paid period (verify_by)
// belongs to completed transactions.
async function changeSubscription(env, event) {
  const sub = event.data;
  const reported = sub.status === "trialing" ? "active" : sub.status;
  const status = event.event_type === "subscription.updated" ? reported
    : event.event_type === "subscription.created" ? reported ?? "active"
      : SUB_STATUS[event.event_type];
  if (!Object.values(SUB_STATUS).includes(status)) return false;
  const at = eventTime(event);
  const serial = await env.LICENSES.get(`sub:${sub.id}`);
  if (!serial) {
    // Arrived before the first transaction: remember it for the mint.
    const key = `lifecycle:${sub.id}`;
    const pending = await env.LICENSES.get(key, "json");
    if (pending && (pending.status === "canceled" || pending.at > at)) return true;
    await env.LICENSES.put(key, JSON.stringify({ status, at }));
    return true;
  }
  const record = await env.LICENSES.get(`serial:${serial}`, "json");
  if (!record) throw new Error("subscription index points at a missing serial record");
  if (record.subscription_status === "canceled") return true;
  const stale = at < (record.status_at ?? 0)
    || (status !== "canceled" && at < (record.txn_occurred_at ?? 0));
  if (stale) return true;
  record.subscription_status = status;
  record.status_at = at;
  record.subscription_updated_at = new Date().toISOString();
  await saveRecord(env, record);
  return true;
}

async function handleOrder(url, env) {
  const txn = url.searchParams.get("txn") ?? "";
  if (!/^txn_[a-z0-9]+$/i.test(txn))
    return Response.json({ error: "bad txn" }, { status: 400 });
  const record = await env.LICENSES.get(`txn:${txn}`, "json");
  if (!record) {
    if (await env.LICENSES.get(`review:${txn}`))
      return Response.json({ status: "review" });
    return Response.json({ status: "pending" }, { status: 404 });
  }
  return Response.json({ status: "issued", serial: record.serial, issued_at: record.issued_at });
}

// qtr activate lookups: serial -> purchase proof. Public by design - the
// serial itself is the bearer credential, same class as a license key.
async function handleLicense(url, env) {
  const serial = url.searchParams.get("serial") ?? "";
  if (!/^qtl_[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}$/i.test(serial))
    return Response.json({ error: "bad serial" }, { status: 400 });
  const record = await env.LICENSES.get(`serial:${serial.toLowerCase()}`, "json");
  if (!record)
    return Response.json({ status: "unknown" }, { status: 404 });
  return Response.json({
    status: "issued",
    serial: record.serial,
    txn_id: record.txn_id,
    entitlements: record.entitlements ?? null,
    subscription_status: record.subscription_status ?? null,
    verify_by: record.verify_by ?? null,
    issued_at: record.issued_at,
  });
}

// Hosted delivery pickup: the seller's ship flow uploads the signed
// bundle; the recipient gets a link -> /pickup shows grant terms +
// signer fingerprint + per-file download, all in the browser. The link
// is the bearer secret (same class as emailing the file); unguessable
// id, 90-day TTL, size-capped.
async function handleShipmentPost(request, env) {
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > 15 * 1024 * 1024)
    return Response.json({ error: "shipment too large (15MB max)" }, { status: 413 });
  const raw = new TextDecoder().decode(bytes);
  let bundle;
  try { bundle = JSON.parse(raw); } catch { return Response.json({ error: "not json" }, { status: 400 }); }
  if (!/^(quittary|muniment|iron-giant)-bundle\//.test(bundle.format || ""))
    return Response.json({ error: "not a quittary bundle" }, { status: 400 });
  // Only licensed client deliveries are hosted - never private working memory.
  if (!bundle.sections?.grant || bundle.sections.continuity !== undefined)
    return Response.json({ error: "only licensed client deliveries can be hosted" }, { status: 400 });
  const id = "shp_" + [...crypto.getRandomValues(new Uint8Array(16))]
    .map(b => b.toString(16).padStart(2, "0")).join("");
  await env.LICENSES.put(`ship:${id}`, raw, { expirationTtl: 90 * 86400 });
  return Response.json({ id, url: `https://quittary.dev/pickup?id=${id}`, expires_days: 90 });
}

async function handleShipmentGet(url, env) {
  const id = url.searchParams.get("id") ?? "";
  if (!/^shp_[0-9a-f]{32}$/i.test(id))
    return Response.json({ error: "bad shipment id" }, { status: 400 });
  const bundle = await env.LICENSES.get(`ship:${id}`, "json");
  if (!bundle)
    return Response.json({ error: "shipment not found or expired" }, { status: 404 });
  // meta=1: the inspect-before-download payload (no file contents)
  if (url.searchParams.get("meta") === "1") {
    const s = bundle.sections || {};
    const files = Object.entries(s.files?.files || {})
      .map(([path, f]) => ({ path, sha256: f.sha256, size: f.size }));
    const grant = s.grant || null;
    return Response.json({
      format: bundle.format,
      project_id: bundle.project_id,
      exported_at: bundle.exported_at,
      signer: bundle.signer,
      grant: grant ? {
        serial: grant.serial, licensee: grant.licensee?.id,
        rights: grant.rights, expires_at: grant.expires_at,
      } : null,
      sealed: !!s.contents?.alg,
      has_contents: !!s.contents && Object.keys(s.contents).length > 0,
      files,
      signed_checksums: !!bundle.checksums,
    });
  }
  return Response.json(bundle);
}

async function verifySignature(rawBody, header, secret) {
  const m = /ts=(\d+);h1=([0-9a-f]+)/i.exec(header ?? "");
  if (!m) return false;
  const [, ts, h1] = m;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(`${ts}:${rawBody}`),
  );
  const hex = [...new Uint8Array(sig)]
    .map(b => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== h1.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ h1.charCodeAt(i);
  return diff === 0;
}

const DAY = 86400000;

// price_id -> what the purchase entitles. The serial record carries this
// so `qtr activate` can apply capacity: a Solo sub declares 3 project
// slots + 1 seat; add-on items stack on top. Keeping it in the record
// means capacity is auditable purchase-proof, not a local claim.
// Paddle subscription event -> status recorded on the serial.
const SUB_STATUS = {
  "subscription.activated": "active",
  "subscription.trialing": "active",
  "subscription.resumed": "active",
  "subscription.past_due": "past_due",
  "subscription.paused": "paused",
  "subscription.canceled": "canceled",
};

const ENTITLEMENTS = {
  pri_01mage41j33c4969w67nes6kv1: { kind: "projects", qty: 10 },        // legacy pack10 $149 (archived price)
  pri_01mage41kx10x5k95whzk4tjxh: { kind: "projects", qty: 25 },        // legacy pack25 $299 (archived price)
  pri_01magtq2ey46z2h78en2ata746: { kind: "projects", qty: 10 },        // Project Pack 10 slots $499
  pri_01magtq2gr5s2mvzgex7x6cy5c: { kind: "projects", qty: 25 },        // Project Pack 25 slots $999
  pri_01mage41sj26t9023fc265c3z6: { kind: "solo", seats: 1, projects: 3 }, // Quittary Solo
  pri_01magrkcaxet5fs240az4y8xbt: { kind: "seats", qty: 1 },            // Extra Seat
  pri_01magrkcq2f9hw63xm7gp7kgnh: { kind: "projects", qty: 1 },         // Project Slot
  pri_01magrkcqx8k2n41mjzpga8aqz: { kind: "projects", qty: 3 },         // Project Slots x3
};

function mintSerial() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `qtl_${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}`;
}
