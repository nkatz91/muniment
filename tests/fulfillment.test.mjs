// Offline fulfillment fixtures: an in-memory KV and locally signed,
// synthetic Paddle events against the worker's fetch handler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import worker from '../worker.js';
import { PRO_PRICES } from '../site/catalog.js';

const SECRET = 'synthetic-test-secret';
const DAY = 86400000;
const iso = (days) => new Date(Date.now() + days * DAY).toISOString();
const SOLO = 'pri_01mage41sj26t9023fc265c3z6';

function fixture(paddleEnv) {
  const store = new Map();
  const env = {
    PADDLE_WEBHOOK_SECRET: SECRET,
    ...(paddleEnv ? { PADDLE_ENV: paddleEnv } : {}),
    LICENSES: {
      get: async (k, type) => (!store.has(k) ? null : type === 'json' ? JSON.parse(store.get(k)) : store.get(k)),
      put: async (k, v) => { store.set(k, v); },
    },
  };
  return { env, store };
}

let eventId = 0;
async function send(env, event_type, data, { occurred = 0, signature, headerSecret = SECRET, id, raw } = {}) {
  const body = raw ?? JSON.stringify({ event_id: id ?? `evt_test${++eventId}`, event_type, occurred_at: iso(occurred), data });
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac('sha256', headerSecret).update(`${ts}:${body}`).digest('hex');
  const res = await worker.fetch(new Request('https://test.invalid/api/paddle-webhook', {
    method: 'POST', headers: { 'paddle-signature': signature ?? `ts=${ts};h1=${h1}` }, body,
  }), env);
  return { status: res.status, ...(await res.json()) };
}

const get = async (env, path) => (await worker.fetch(new Request(`https://test.invalid${path}`), env)).json();
const txn = (id, price, { sub = 'sub_a', ends = 365, nested = false, quantity = 1 } = {}) => ({
  id, subscription_id: sub, customer_id: 'ctm_test',
  items: [nested ? { price: { id: price }, quantity } : { price_id: price, quantity }],
  ...(ends === null ? {} : { billing_period: { ends_at: iso(ends) } }),
});
const license = async (env, txnId) => {
  const order = await get(env, `/api/order?txn=${txnId}`);
  return order.serial ? get(env, `/api/license?serial=${order.serial}`) : order;
};
const near = (value, days) => assert.ok(Math.abs(Date.parse(value) - Date.parse(iso(days))) < 60000, value);
const serials = (store) => [...store.keys()].filter((k) => k.startsWith('serial:')).length;

test('Pro monthly and annual mint one unlimited-project seat, per environment only', async () => {
  for (const [mode, other] of [['production', 'sandbox'], ['sandbox', 'production']]) {
    const { env, store } = fixture(mode === 'sandbox' ? 'sandbox' : undefined);
    for (const interval of ['month', 'year']) {
      const id = `txn_${mode}${interval}`;
      const sent = await send(env, 'transaction.completed',
        txn(id, PRO_PRICES[mode][interval], { sub: `sub_${mode}${interval}`, nested: interval === 'year' }));
      assert.deepEqual([sent.status, sent.ignored], [200, undefined]);
      const rec = await license(env, id);
      assert.deepEqual(rec.entitlements, {
        plan: 'pro', interval, seats: 1, projects: 0, packs: 0, solo: false, pro: true, unlimited_projects: true,
      });
      assert.equal(rec.subscription_status, 'active');
      near(rec.verify_by, 370);
    }
    const wrong = await send(env, 'transaction.completed', txn(`txn_wrong${mode}`, PRO_PRICES[other].month, { sub: 'sub_wrong' }));
    assert.deepEqual([wrong.status, wrong.received, wrong.ignored], [200, true, true]);
    assert.equal(serials(store), 2);
  }
  const sandbox = fixture('sandbox');
  assert.equal((await send(sandbox.env, 'transaction.completed', txn('txn_legacy', SOLO))).ignored, true);
});

test('unknown, mixed, multi-seat and subscription-less carts mint nothing; legacy Solo still does', async () => {
  const { env, store } = fixture();
  const mixed = txn('txn_mixed', PRO_PRICES.production.month);
  mixed.items.push({ price_id: SOLO, quantity: 1 });
  for (const data of [
    txn('txn_unknown', 'pri_notours'), { id: 'txn_empty', items: [] }, mixed,
    txn('txn_two', PRO_PRICES.production.month, { quantity: 2 }),
    txn('txn_nosub', PRO_PRICES.production.year, { sub: null }),
  ]) {
    assert.equal((await send(env, 'transaction.completed', data)).ignored, true, data.id);
    assert.deepEqual(await get(env, `/api/order?txn=${data.id}`), { status: 'review' });
  }
  assert.equal(serials(store), 0);
  const partly = txn('txn_partly', SOLO);
  partly.items.push({ price_id: 'pri_notours', quantity: 1 });
  assert.equal((await send(env, 'transaction.completed', partly)).ignored, true);
  assert.equal(serials(store), 0);
  await send(env, 'transaction.completed', txn('txn_solo', SOLO, { ends: null }));
  const solo = await license(env, 'txn_solo');
  assert.deepEqual(solo.entitlements, { seats: 1, projects: 3, packs: 0, solo: true });
  near(solo.verify_by, 35);
  // an unrecognised charge on the same subscription changes nothing
  await send(env, 'transaction.completed', txn('txn_extra', 'pri_notours'));
  assert.deepEqual(await license(env, 'txn_solo'), solo);
});

test('renewals reuse the serial and stale or repeated events cannot shorten or replace it', async () => {
  const { env, store } = fixture();
  const { month, year } = PRO_PRICES.production;
  await send(env, 'transaction.completed', txn('txn_first', month, { ends: 30 }), { occurred: -20 });
  const first = await license(env, 'txn_first');
  await send(env, 'transaction.completed', txn('txn_renew', year, { ends: 395 }), { occurred: -1 });
  await send(env, 'transaction.completed', txn('txn_renew', year, { ends: 395 }), { occurred: -1 });
  await send(env, 'transaction.completed', txn('txn_late', month, { ends: 10 }), { occurred: -10 });
  const now = await license(env, 'txn_first');
  assert.equal(now.serial, first.serial);
  assert.equal(now.txn_id, 'txn_first');
  assert.equal((await license(env, 'txn_renew')).serial, first.serial);
  assert.equal((await license(env, 'txn_late')).serial, first.serial);
  assert.deepEqual([now.entitlements.interval, now.entitlements.seats], ['year', 1]);
  near(now.verify_by, 400);
  assert.equal(serials(store), 1);
});

test('lifecycle: annual period preserved, out-of-order ignored, cancel is final', async () => {
  const { env } = fixture();
  const price = PRO_PRICES.production.year;
  const sub = (status, extra = {}) => ({ id: 'sub_a', status, ...extra });
  await send(env, 'transaction.completed', txn('txn_year', price), { occurred: -10 });
  const paid = (await license(env, 'txn_year')).verify_by;
  const state = async () => { const r = await license(env, 'txn_year'); assert.equal(r.verify_by, paid); return r.subscription_status; };
  await send(env, 'subscription.activated', sub('active'), { occurred: -9 });
  assert.equal(await state(), 'active');
  await send(env, 'subscription.updated', sub('past_due'), { occurred: -5 });
  assert.equal(await state(), 'past_due');
  await send(env, 'subscription.updated', sub('active'), { occurred: -8 });
  assert.equal(await state(), 'past_due');
  await send(env, 'subscription.resumed', sub('active'), { occurred: -4 });
  assert.equal(await state(), 'active');
  await send(env, 'subscription.updated', sub('active', { scheduled_change: { action: 'cancel' } }), { occurred: -3 });
  assert.equal(await state(), 'active');
  await send(env, 'subscription.paused', sub('paused'), { occurred: -2 });
  assert.equal(await state(), 'paused');
  await send(env, 'subscription.canceled', sub('canceled'), { occurred: -1 });
  await send(env, 'subscription.activated', sub('active'), { occurred: 0 });
  await send(env, 'transaction.completed', txn('txn_old', price, { ends: 20 }), { occurred: -7 });
  assert.equal(await state(), 'canceled');
});

test('status that arrives before the first transaction applies to it', async () => {
  const { env } = fixture();
  await send(env, 'subscription.canceled', { id: 'sub_early', status: 'canceled' }, { occurred: -1 });
  await send(env, 'transaction.completed', txn('txn_early', PRO_PRICES.production.month, { sub: 'sub_early' }), { occurred: -2 });
  assert.equal((await license(env, 'txn_early')).subscription_status, 'canceled');
  // an older failure does not outrank the payment that followed it
  await send(env, 'subscription.past_due', { id: 'sub_late', status: 'past_due' }, { occurred: -5 });
  await send(env, 'transaction.completed', txn('txn_paid', PRO_PRICES.production.month, { sub: 'sub_late' }), { occurred: -1 });
  assert.equal((await license(env, 'txn_paid')).subscription_status, 'active');
});

test('bad signatures and missing configuration are refused without writes', async () => {
  const { env, store } = fixture();
  const data = txn('txn_forged', PRO_PRICES.production.month);
  assert.equal((await send(env, 'transaction.completed', data, { headerSecret: 'wrong' })).status, 401);
  assert.equal((await send(env, 'transaction.completed', data, { signature: 'garbage' })).status, 401);
  delete env.PADDLE_WEBHOOK_SECRET;
  assert.equal((await send(env, 'transaction.completed', data)).status, 500);
  assert.equal(store.size, 0);
});

test('a repeated event id is applied once; a failed write is retried', async () => {
  const { env, store } = fixture();
  const price = PRO_PRICES.production.month;
  const put = env.LICENSES.put;
  env.LICENSES.put = async (k, v) => { if (k === 'txn:txn_retry') throw new Error('kv down'); return put(k, v); };
  const data = txn('txn_retry', price);
  assert.equal((await send(env, 'transaction.completed', data, { id: 'evt_once' })).status, 500);
  assert.ok(!store.has('event:evt_once'));
  env.LICENSES.put = put;
  assert.equal((await send(env, 'transaction.completed', data, { id: 'evt_once' })).status, 200);
  assert.equal(serials(store), 1);
  const rec = await license(env, 'txn_retry');
  assert.equal((await send(env, 'transaction.completed', data, { id: 'evt_once' })).duplicate, true);
  await send(env, 'subscription.paused', { id: 'sub_a', status: 'paused' }, { id: 'evt_pause', occurred: 1 });
  assert.equal((await license(env, 'txn_retry')).subscription_status, 'paused');
  await send(env, 'subscription.trialing', { id: 'sub_a', status: 'trialing' }, { occurred: 2 });
  assert.equal((await license(env, 'txn_retry')).subscription_status, 'active');
  assert.equal((await send(env, 'subscription.paused', { id: 'sub_a' }, { id: 'evt_pause', occurred: 3 })).duplicate, true);
  assert.equal((await license(env, 'txn_retry')).subscription_status, 'active');
  await send(env, 'subscription.created', { id: 'sub_new', status: 'trialing' });
  await send(env, 'transaction.completed', txn('txn_trial', price, { sub: 'sub_new' }), { occurred: -1 });
  assert.equal((await license(env, 'txn_trial')).subscription_status, 'active');

  store.delete(`serial:${rec.serial}`);
  assert.equal((await send(env, 'subscription.canceled', { id: 'sub_a' }, { occurred: 4 })).status, 500);
  assert.equal((await send(env, 'transaction.completed', txn('txn_next', price), { occurred: 4 })).status, 500);
  for (const raw of ['not json', JSON.stringify({ event_type: 'x', data: {} }),
    JSON.stringify({ event_id: 'evt_bad', occurred_at: 'never', data: { id: 'x' } })]) {
    assert.equal((await send(env, 'x', {}, { raw })).status, 400, raw);
  }
});

test('api responses are never cached; checkout stays closed unless fully configured', async () => {
  const { env } = fixture();
  const call = (path, init) => worker.fetch(new Request(`https://test.invalid${path}`, init), env);
  const config = async () => (await call('/api/checkout-config')).json();
  for (const path of ['/api/checkout-config', '/api/order?txn=txn_none', '/api/license?serial=bad']) {
    assert.equal((await call(path)).headers.get('cache-control'), 'no-store', path);
  }
  assert.deepEqual(await config(), { enabled: false });
  Object.assign(env, { PADDLE_ENV: 'sandbox', PADDLE_CLIENT_TOKEN: 'test_synthetic' });
  assert.deepEqual(await config(), { enabled: false });
  env.PRO_CHECKOUT = 'enabled';
  assert.deepEqual(await config(), { enabled: true, environment: 'sandbox', token: 'test_synthetic' });
  env.PADDLE_CLIENT_TOKEN = 'live_synthetic';
  assert.deepEqual(await config(), { enabled: false });
  env.PADDLE_ENV = 'production';
  assert.equal((await config()).enabled, true);
  env.PADDLE_ENV = 'constructor';
  assert.deepEqual(await config(), { enabled: false });
});

test('only licensed client bundles are hosted; /travelers serves the home page', async () => {
  const { env, store } = fixture();
  const post = async (sections) => (await worker.fetch(new Request('https://test.invalid/api/shipment', {
    method: 'POST', body: JSON.stringify({ format: 'quittary-bundle/1.0', sections }),
  }), env)).status;
  assert.equal(await post({}), 400);
  assert.equal(await post({ grant: null, continuity: { memory: {} } }), 400);
  assert.equal(await post({ grant: { serial: 's' }, continuity: { memory: {} } }), 400);
  assert.ok(![...store.keys()].some((k) => k.startsWith('ship:')));
  assert.equal(await post({ grant: { serial: 's' } }), 200);
  const asked = [];
  env.ASSETS = { fetch: async (request) => { asked.push([request.method, new URL(request.url).pathname]); return new Response('home'); } };
  for (const method of ['GET', 'HEAD']) await worker.fetch(new Request('https://test.invalid/travelers', { method }), env);
  assert.deepEqual(asked, [['GET', '/'], ['HEAD', '/']]);
});
