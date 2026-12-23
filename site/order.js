// Shared by /success and /recover: look up the license issued for an order.
const TXN = /^txn_[a-z0-9]+$/i;
const byId = (id) => document.getElementById(id);
const form = byId('order-form');
const input = byId('order-txn');
const status = byId('order-status');
const result = byId('order-result');
const serial = byId('order-serial');
const copy = byId('order-copy');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let current = 0;

function say(text, kind = '') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

async function lookup(txn) {
  const mine = ++current;
  result.hidden = true;
  serial.textContent = '';
  for (let attempt = 0; attempt <= 10; attempt++) {
    say(attempt ? 'Still waiting for the order to arrive...' : 'Looking up your order...');
    let res = null;
    let data = null;
    try {
      res = await fetch('/api/order?txn=' + encodeURIComponent(txn), { cache: 'no-store' });
      data = await res.json();
    } catch { /* reported below */ }
    if (mine !== current) return;
    if (data?.status === 'issued' && data.serial) {
      serial.textContent = data.serial;
      result.hidden = false;
      say('License issued. Keep this serial private.', 'ok');
      return;
    }
    if (data?.status === 'review') {
      say('This order needs a person to check it. Email support@quittary.dev with your transaction ID.', 'bad');
      return;
    }
    if (res?.status === 429) { say('Too many requests. Wait a minute, then try again.', 'bad'); return; }
    if (data?.status !== 'pending') break;
    if (attempt < 10) await wait(2500);
    if (mine !== current) return;
  }
  say('No license was found yet. Try again in a few minutes, or email support@quittary.dev with your transaction ID.', 'bad');
}

// An edited ID drops the pending lookup and whatever it showed.
input.addEventListener('input', () => {
  current++;
  say('');
  result.hidden = true;
  serial.textContent = '';
  copy.textContent = 'Copy serial';
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const txn = input.value.trim();
  if (TXN.test(txn)) lookup(txn);
  else say('A transaction ID starts with txn_ and is on your Paddle receipt.', 'bad');
});

copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(serial.textContent);
    copy.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren(serial);
    copy.textContent = 'Selected - press Ctrl+C';
  }
});

// Accept the transaction from the address, then take it out of the address.
const given = new URLSearchParams(location.hash.slice(1)).get('txn') || new URLSearchParams(location.search).get('txn');
if (location.search || location.hash.includes('txn=')) history.replaceState(null, '', location.pathname);
if (TXN.test(given || '')) {
  input.value = given;
  lookup(given);
}
