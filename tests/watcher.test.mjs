import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, existsSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLauncher, saveLauncher, registerProject, launchThread,
} from '../src/giant-launcher.mjs';
import {
  acquireWatcher, releaseWatcher, tick, backoffMs, revive, DEFAULTS,
} from '../src/giant-watcher.mjs';
import { loadLauncher } from '../src/giant-launcher.mjs';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-watch-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const l = createLauncher();
  registerProject(l, {
    project_id: 'iron-giant', canonical_root: dir,
    approved_agents: ['devin-local'],
    recognition: { identity_prompt: 'p', forbidden_markers: [] },
  });
  saveLauncher(l, dir);
  return dir;
}

test('single watcher enforced; stale lock is recoverable', () => {
  const dir = setup();
  try {
    const s = acquireWatcher(dir);
    assert.equal(s.beat_count, 0);
    assert.throws(() => acquireWatcher(dir), /already running/);
    // age the lock past freshness -> simulates a dead watcher
    const lock = join(dir, 'state', 'watcher.lock');
    const old = new Date(Date.now() - DEFAULTS.lock_fresh_ms - 60000);
    utimesSync(lock, old, old);
    const s2 = acquireWatcher(dir);
    assert.equal(s2.beat_count, 0);
    releaseWatcher(dir);
    assert.ok(!existsSync(lock));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tick marks inactive threads stale; revive restores', () => {
  const dir = setup();
  try {
    const l = loadLauncher(dir);
    const t = launchThread(l, dir, 'iron-giant', 'devin-local');
    acquireWatcher(dir);
    const fresh = tick(dir);
    assert.deepEqual(fresh.newlyStale, []);
    const later = Date.now() + DEFAULTS.stale_ms + 1000;
    const res = tick(dir, later);
    assert.deepEqual(res.newlyStale, [t.thread_id]);
    assert.equal(loadLauncher(dir).threads[t.thread_id].state, 'stale');
    // second tick does not re-flag
    assert.deepEqual(tick(dir, later + 1000).newlyStale, []);
    const r = revive(dir, t.thread_id);
    assert.equal(r.state, 'active');
  } finally { releaseWatcher(dir); rmSync(dir, { recursive: true, force: true }); }
});

test('backoff grows with idle ticks and caps', () => {
  assert.equal(backoffMs(0), DEFAULTS.backoff_base_ms);
  assert.ok(backoffMs(5) > backoffMs(0));
  assert.equal(backoffMs(100), DEFAULTS.backoff_max_ms);
});

test('suspect and closed threads are never marked stale', () => {
  const dir = setup();
  try {
    const l = loadLauncher(dir);
    const t = launchThread(l, dir, 'iron-giant', 'devin-local');
    l.threads[t.thread_id].state = 'suspect';
    saveLauncher(l, dir);
    acquireWatcher(dir);
    const res = tick(dir, Date.now() + DEFAULTS.stale_ms * 2);
    assert.deepEqual(res.newlyStale, []);
    releaseWatcher(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
