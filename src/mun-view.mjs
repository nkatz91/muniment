// mun-view.mjs - minimal read-only CLI adapter: prints fixed-label status
// lines for the handoff event log. Fails closed on unreadable/corrupt logs.
// Usage: node src/mun-view.mjs [events.jsonl]

import { resolve } from 'node:path';
import { replay } from './mun-events.mjs';
import { summarize, nextAction } from './mun-status.mjs';

const eventsPath = resolve(process.argv[2] || 'state/events.jsonl');

let result;
try {
  result = replay(eventsPath);
} catch {
  console.error('mun-view: could not read event log');
  process.exit(2);
}

const lines = summarize(result.rows);
if (!lines.length) {
  console.log('No Muniment handoffs are recorded.');
} else {
  for (const line of lines) console.log(line);
}
console.log(`next: ${nextAction(result.rows)}`);
if (result.dropped) console.log(`note: ${result.dropped} malformed event line(s) skipped`);
