// Quittary Worker — serves site/ assets and handles Paddle fulfillment.
// POST /api/paddle-webhook  Paddle -> verify -> mint license serial -> KV
// GET  /api/order?txn=...   success page -> license lookup by transaction id
// Everything else falls through to static assets.

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/paddle-webhook" && request.method === "POST")
      return handleWebhook(request, env);
    if (url.pathname === "/api/order" && request.method === "GET")
      return rateLimited(request, env, () => handleOrder(url, env));
    if (url.pathname === "/api/license" && request.method === "GET")
      return rateLimited(request, env, () => handleLicense(url, env));
    return env.ASSETS.fetch(request);
  },
};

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

  try {
    if (!(await verifySignature(rawBody, signature, env.PADDLE_WEBHOOK_SECRET)))
      throw new Error("bad signature");

    const event = JSON.parse(rawBody);
    if (event.event_type === "transaction.completed") {
      const txn = event.data;
      const key = `txn:${txn.id}`;
      const existing = await env.LICENSES.get(key);
      if (!existing) {
        const serial = mintSerial();
        const record = JSON.stringify({
          serial,
          txn_id: txn.id,
          customer_id: txn.customer_id ?? null,
          email: txn.customer?.email ?? null,
          items: (txn.items ?? []).map(i => i.price_id),
          issued_at: new Date().toISOString(),
        });
        await env.LICENSES.put(key, record);
        await env.LICENSES.put(`serial:${serial}`, record);
      }
    }
    return Response.json({ received: true });
  } catch (e) {
    console.error("webhook error:", e);
    return Response.json({ error: "internal" }, { status: 500 });
  }
}

async function handleOrder(url, env) {
  const txn = url.searchParams.get("txn") ?? "";
  if (!/^txn_[a-z0-9]+$/i.test(txn))
    return Response.json({ error: "bad txn" }, { status: 400 });
  const record = await env.LICENSES.get(`txn:${txn}`, "json");
  if (!record)
    return Response.json({ status: "pending" }, { status: 404 });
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
    issued_at: record.issued_at,
  });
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

function mintSerial() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `qtl_${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}`;
}
