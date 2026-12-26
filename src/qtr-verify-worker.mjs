import { parentPort, workerData } from 'node:worker_threads';
import { verifyFiles } from './qtr-files.mjs';

const { manifest, root } = workerData;
let last = 0;
const v = verifyFiles(manifest, root, (done, total) => {
  const now = Date.now();
  if (!done || done === total || now - last >= 100) {
    last = now;
    parentPort.postMessage({ done, total });
  }
});
// Group new tool output only. Never suppress a changed or missing baseline file.
const isTool = name => /^(?:\.wrangler|\.next|\.nuxt|\.turbo|\.cache|coverage)[\\/]/i.test(name);
const other = v.unexpected.filter(name => !isTool(name));
const tool = v.unexpected.filter(isTool);
parentPort.postMessage({
  result: {
    ok: v.ok,
    count: manifest.count,
    scanned_at: manifest.scanned_at,
    checked_at: new Date().toISOString(),
    counts: { changed: v.changed.length, missing: v.missing.length, unexpected: v.unexpected.length },
    changed: v.changed.slice(0, 10),
    missing: v.missing.slice(0, 10),
    unexpected: other.slice(0, 10),
    tool_count: tool.length,
    tool_examples: tool.slice(0, 10),
  },
});
