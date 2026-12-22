// giant-watcher.mjs - durable supervisor. File-backed state so it survives
// restarts; exclusive lock prevents duplicate watchers; stale-thread
// detection and idle backoff are deterministic so they are testable.

import {
  readFileSync, writeFileSync, renameSync, existsSync, statSync,
  openSync, writeSync, closeSync, rmSync, mkdirSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { loadLauncher, saveLauncher } from './giant-launcher.mjs';
import { emitEvent } from './giant-events.mjs';

export const DEFAULTS = {
  stale_ms: 30 * 60 * 1000,        // thread with no event for 30m is stale
  lock_fresh_ms: 2 * 60 * 1000,    // lock younger than this = live watcher
  backoff_base_ms: 5000,
  backoff_max_ms: 5 * 60 * 1000,
};

function fail(message) {
  throw new Error(`giant-watcher: ${message}`);
}

function watcherPath(root) { return join(root, 'state', 'watcher.json'); }
function lockPath(root) { return join(root, 'state', 'watcher.lock'); }

export function acquireWatcher(root, now = Date.now()) {
  const lock = lockPath(root);
  if (existsSync(lock)) {
    let stale = true;
    try {
      const age = now - statSync(lock).mtimeMs;
      stale = age > DEFAULTS.lock_fresh_ms;
    } catch { /* unreadable -> treat as stale */ }
    if (!stale) fail(`watcher already running (lock at ${lock})`);
    rmSync(lock, { force: true }); // crashed watcher's stale lock
  }
  let fd;
  try { fd = openSync(lock, 'wx'); }
  catch { fail(`watcher already running (lock at ${lock})`); }
  writeSync(fd, `${process.pid}\n`);
  closeSync(fd);
  const state = {
    pid: process.pid,
    started_at: new Date(now).toISOString(),
    last_beat: new Date(now).toISOString(),
    beat_count: 0,
    idle_ticks: 0,
  };
  writeFileSync(watcherPath(root), JSON.stringify(state, null, 2) + '\n', 'utf8');
  return state;
}

export function releaseWatcher(root) {
  rmSync(lockPath(root), { force: true });
}

// One heartbeat: refresh lock mtime + beat record, scan threads for
// staleness, mark newly stale threads (state change only, no event spam).
export function tick(root, now = Date.now()) {
  const statePath = watcherPath(root);
  if (!existsSync(statePath)) fail('watcher not started');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  state.last_beat = new Date(now).toISOString();
  state.beat_count += 1;

  const launcher = loadLauncher(root);
  const stale = [];
  let changed = false;
  for (const t of Object.values(launcher.threads)) {
    if (t.state !== 'active') continue;
    if (now - Date.parse(t.last_event_at) > DEFAULTS.stale_ms) {
      t.state = 'stale';
      stale.push(t.thread_id);
      changed = true;
    }
  }
  if (changed) saveLauncher(launcher, root);

  state.idle_ticks = stale.length || Object.values(launcher.threads)
    .some((t) => t.state === 'active') ? 0 : state.idle_ticks + 1;
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  // touch lock mtime to prove liveness
  try {
    const lock = lockPath(root);
    const d = new Date(now);
    writeFileSync(lock, `${state.pid}\n`, 'utf8');
  } catch { /* lock missing is handled on next acquire */ }
  return { beat: state.beat_count, newlyStale: stale, idle_ticks: state.idle_ticks };
}

// Idle backoff: grows while no active threads exist, capped.
export function backoffMs(idleTicks) {
  const ms = DEFAULTS.backoff_base_ms * (2 ** Math.min(idleTicks, 12));
  return Math.min(ms, DEFAULTS.backoff_max_ms);
}

// Re-stale check on restart: a watcher that died leaves a stale lock and a
// frozen beat; reacquire clears it. Stale threads can be revived when a
// thread produces a new event - revive() flips stale->active.
export function revive(root, threadId, at = new Date().toISOString()) {
  const launcher = loadLauncher(root);
  const t = launcher.threads[threadId];
  if (!t) fail(`unknown thread '${threadId}'`);
  if (t.state !== 'stale') fail(`thread '${threadId}' is '${t.state}', not stale`);
  t.state = 'active';
  t.last_event_at = at;
  saveLauncher(launcher, root);
  return t;
}
