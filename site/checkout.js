// Pro checkout. Closed unless the site's configuration endpoint opens it.
import { PRO_PRICES } from './catalog.js';

const PREFIX = { sandbox: 'test_', production: 'live_' };
const status = document.getElementById('checkout-status');
const buttons = [...document.querySelectorAll('button[data-interval]')];

async function config() {
  try {
    const res = await fetch('/api/checkout-config', { cache: 'no-store' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

function open(environment) {
  const script = document.createElement('script');
  script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
  script.onerror = () => { status.textContent = 'Checkout could not load. Please try again later.'; };
  script.onload = () => {
    const { Paddle } = window;
    if (environment.mode === 'sandbox') Paddle.Environment.set('sandbox');
    Paddle.Initialize({
      token: environment.token,
      eventCallback(e) {
        if (e.name === 'checkout.completed' && /^txn_[a-z0-9]+$/i.test(e.data?.transaction_id))
          location.assign('/success#txn=' + encodeURIComponent(e.data.transaction_id));
      },
    });
    for (const button of buttons) {
      button.disabled = false;
      button.addEventListener('click', () => Paddle.Checkout.open({
        items: [{ priceId: PRO_PRICES[environment.mode][button.dataset.interval], quantity: 1 }],
      }));
    }
    status.textContent = environment.mode === 'sandbox' ? 'Test checkout - no real payment.' : '';
  };
  document.head.append(script);
}

const answer = await config();
const mode = answer?.environment;
if (answer?.enabled === true && Object.hasOwn(PREFIX, mode) && String(answer.token).startsWith(PREFIX[mode]))
  open({ mode, token: answer.token });
