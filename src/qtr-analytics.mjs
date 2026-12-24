// Off by default. No project, user ID, event history or retry queue: a one-use
// permission, or an ongoing one that keeps only each event's latest outcome.
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync,
  rmdirSync, unlinkSync, utimesSync, writeSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { reportEvents, reportingBase } from './qtr-report-events.mjs';

const day = 24 * 60 * 60 * 1000;
const checkout = existsSync(new URL('../.git', import.meta.url));
const scope = 'CLI and MCP follow this operating system account across projects. Dashboard events are limited to the sole human owner in a single-person workspace. A project invitation does not enable reporting. Dashboard events are excluded when a workspace has multiple human accounts.';
const outcomes = { P: 'attempted; result unknown', A: 'accepted (204)', R: 'not accepted', U: 'no confirmation' };

function disabled() {
  return checkout || process.env.DO_NOT_TRACK === '1' || !!process.env.CI || !!process.env.NODE_TEST_CONTEXT;
}

export function permission(home, now = Date.now) {
  if (!isAbsolute(home)) throw new Error('No local home folder.');
  const dir = join(home, '.quittary');
  // An empty directory is a single-use ticket. Only one process can successfully
  // remove it, even when several assistants resume projects at the same time.
  const ticket = join(dir, 'mcp-resume-once-v1');
  const ongoing = join(dir, 'usage-ongoing-v1');
  const receipt = (event) => join(dir, `usage-last-v1-${event}`);
  function parent() {
    const found = lstatSync(dir, { throwIfNoEntry: false });
    if (!found) return false;
    if (!found.isDirectory()) throw new Error('Expected a local Quittary settings folder.');
    return true;
  }
  function expiry() {
    if (!parent()) return null;
    const marker = lstatSync(ticket, { throwIfNoEntry: false });
    if (!marker) return null;
    if (!marker.isDirectory()) throw new Error('Invalid analytics preference.');
    const issued = Math.round(marker.mtimeMs);
    const age = now() - issued;
    return age >= 0 && age < day ? issued + day : null;
  }
  function clearOnce() {
    expiry();
    try { rmdirSync(ticket); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  function enabled() {
    if (!parent()) return false;
    const marker = lstatSync(ongoing, { throwIfNoEntry: false });
    if (marker && !marker.isDirectory()) throw new Error('Invalid ongoing reporting preference.');
    return !!marker;
  }
  function enable() {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (enabled()) return;
    // Remove the old one-use ticket only after explicit ONGOING confirmation.
    clearOnce();
    mkdirSync(ongoing, { mode: 0o700 });
  }
  function clear() {
    if (!parent()) return;
    if (enabled()) rmdirSync(ongoing);
    clearOnce();
    for (const event of reportEvents) {
      try { unlinkSync(receipt(event)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  function arm() {
    if (enabled()) throw new Error('Ongoing reporting is enabled. Turn it off first with qtr analytics off.');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    clearOnce();
    mkdirSync(ticket, { mode: 0o700 });
    // Windows can stamp a new folder slightly ahead of the JS wall clock.
    const issued = new Date(now());
    utimesSync(ticket, issued, issued);
  }
  function claim() {
    if (!expiry()) return false;
    try { rmdirSync(ticket); return true; } catch { return false; }
  }
  function last(event) {
    if (!reportEvents.includes(event) || !parent()) return null;
    const file = receipt(event);
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st) return null;
    if (!st.isFile() || st.size !== 1) return 'unknown';
    return outcomes[readFileSync(file, 'utf8')] || 'unknown';
  }
  // Each attempt owns the file it renamed into place, so a late answer cannot
  // overwrite a newer attempt or bring back a result cleared by off.
  function begin(event) {
    if (!reportEvents.includes(event) || !enabled()) return null;
    const path = receipt(event);
    const temp = `${path}.${randomUUID()}`;
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeSync(fd, 'P', 0);
      // Windows will not rename over a receipt an earlier attempt still holds
      // open, so that one is moved aside first.
      for (let i = 0; ; i++) {
        try { renameSync(temp, path); break; } catch (e) {
          if (i >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
          try { renameSync(path, `${temp}.${i}`); unlinkSync(`${temp}.${i}`); } catch (x) { if (x.code !== 'ENOENT') throw x; }
        }
      }
    } catch (e) {
      closeSync(fd);
      try { unlinkSync(temp); } catch {}
      throw e;
    }
    return (code) => { try { writeSync(fd, code, 0); } finally { closeSync(fd); } };
  }
  return { expiry, clear, arm, claim, enable, enabled, begin, last };
}

function savedSetting(pref) {
  const until = pref.expiry();
  if (pref.enabled()) console.log('Ongoing reporting enabled until turned off.');
  else console.log(until ? `One report allowed until ${new Date(until).toISOString()}.` : 'Off. No pending permission.');
  if (!disabled()) return;
  const why = [checkout && 'Git source checkout', process.env.DO_NOT_TRACK === '1' && 'DO_NOT_TRACK=1',
    process.env.CI && 'CI', process.env.NODE_TEST_CONTEXT && 'Node tests'].filter(Boolean).join(', ');
  console.log(`Reporting disabled here (${why}). The saved setting is kept.`);
}

function requests(pref) {
  console.log(scope);
  console.log('Each report is one empty HTTPS POST with no body, sending User-Agent: Quittary-Wave/1 and X-Quittary-Wave: 1.');
  console.log('Ongoing reporting can use exactly these URLs:');
  for (const event of reportEvents) console.log(`  ${reportingBase}${event}  latest: ${pref.last(event) ?? 'none'}`);
  console.log('A one-time permission uses only the mcp-resume URL. A 204 means accepted, not that the work succeeded.');
  console.log('Stop both and clear local results with qtr analytics off.');
}

async function typed(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await prompt.question(question)).trim(); } finally { prompt.close(); }
}

export async function analyticsCommand(args) {
  const action = args[0] ?? 'status';
  if (args.length > 1 || !['status', 'once', 'on', 'off'].includes(action)) {
    throw new Error('usage: qtr analytics [status|once|on|off]');
  }
  const pref = permission(homedir());
  if (action === 'off') {
    pref.clear();
    console.log('Off. No pending permission or ongoing reporting. Latest results cleared. This cannot recall a report already started.');
    return;
  }
  savedSetting(pref);
  if (action === 'status') return requests(pref);
  if (disabled()) { process.exitCode = 1; return; }
  if (action === 'once') {
    if (pref.enabled()) {
      console.log('Turn ongoing reporting off first with qtr analytics off. Nothing changed.');
      process.exitCode = 1;
      return;
    }
    console.log(`One empty POST to ${reportingBase}mcp-resume after a successful quittary_resume. Cancel with qtr analytics off.`);
    if (pref.expiry()) return;
  } else if (pref.enabled()) return requests(pref);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Opt in from an interactive terminal.');
  if (action === 'once') {
    console.log(`Hello? Is anybody there?
Quittary is private by default. Want to give us a little wave?
For the next 24 hours, the first successful MCP resume under this local user
account, in ANY project, can report once. No project text, paths or device ID.
Cloudflare processes normal network details, including IP and time. We count
reports by day. No retries, even offline. Feedback is always welcome.
Skip this and everything still works.`);
    if (await typed('Type WAVE to opt in once, or press Enter to skip: ') !== 'WAVE') return console.log('Off. Nothing changed.');
    pref.arm();
    console.log('One wave enabled. Check with qtr analytics status or cancel with qtr analytics off.');
    return;
  }
  console.log(`Reporting is optional and off by default. Until you run qtr analytics off, each checkpoint save, working Traveler creation or restore, successful MCP resume and different-next-action advisory can send one empty HTTPS POST. This replaces any one-time permission. No project text, user or device ID, OS, version or retry queue. Cloudflare processes IP address, headers and time. Counts may be sampled. Only the latest outcome per event stays locally; off clears it. A 204 means accepted, not that the work succeeded.`);
  requests(pref);
  if (await typed('Type ONGOING to opt in until turned off, or press Enter to keep your current setting: ') !== 'ONGOING') {
    return console.log('Nothing changed.');
  }
  pref.enable();
  console.log('Ongoing reporting enabled. Inspect with qtr analytics status or stop with qtr analytics off.');
}

async function postEvent(event, post) {
  if (!reportEvents.includes(event)) return;
  const response = await post(reportingBase + event, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(2000),
    headers: { 'User-Agent': 'Quittary-Wave/1', 'X-Quittary-Wave': '1' },
  });
  await response.body?.cancel();
  return response.status;
}

export async function sendOnce(pref, post) {
  if (pref.claim()) await postEvent('mcp-resume', post);
}

export async function sendEvent(pref, event, post) {
  if (!reportEvents.includes(event)) return;
  if (!pref.enabled()) {
    if (event === 'mcp-resume') await sendOnce(pref, post);
    return;
  }
  const finish = pref.begin(event);
  if (!finish) return;
  let code = 'U';
  try {
    if (!pref.enabled()) return;
    code = (await postEvent(event, post)) === 204 ? 'A' : 'R';
  } finally { finish(code); }
}

export function reportEvent(event) {
  if (disabled()) return;
  // Never stall work or write diagnostics into the MCP protocol stream.
  try { void sendEvent(permission(homedir()), event, fetch).catch(() => {}); } catch { /* Reporting cannot block work. */ }
}

export function reportResume() { reportEvent('mcp-resume'); }
