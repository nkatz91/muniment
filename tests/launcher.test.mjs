import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry, saveRegistry } from '../src/mun-identity.mjs';
import {
  createLauncher, saveLauncher, loadLauncher, registerProject,
  launchThread, buildLaunchPack, buildResumePack, scanForForeign,
  flagSuspect, assertWritable, adjudicate, masterView,
} from '../src/mun-launcher.mjs';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'mun-launch-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({
    projectId: 'muniment', name: 'Muniment', root: dir,
  });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  const launcher = createLauncher();
  registerProject(launcher, {
    project_id: 'muniment',
    canonical_root: dir,
    approved_agents: ['devin-local', 'codex-acp'],
    recognition: {
      identity_prompt: 'You are working on Muniment',
      forbidden_markers: ['agent-bridge', 'steel-trap'],
    },
  });
  registerProject(launcher, {
    project_id: 'other-proj',
    name: 'Other Project',
    canonical_root: 'D:\\elsewhere\\other-proj',
    approved_agents: ['devin-local'],
    recognition: { identity_prompt: 'Other', forbidden_markers: [] },
  });
  return { dir, launcher };
}

test('registerProject validates manifest', () => {
  const l = createLauncher();
  assert.throws(() => registerProject(l, { project_id: 'x' }), /invalid manifest/);
  assert.throws(
    () => registerProject(l, {
      project_id: 'ok-proj', canonical_root: 'C:\\x', approved_agents: [],
      recognition: { identity_prompt: 'p' },
    }),
    /approved_agents/,
  );
});

test('launchThread verifies identity and emits launched event', () => {
  const { dir, launcher } = setup();
  try {
    const t = launchThread(launcher, dir, 'muniment', 'devin-local');
    assert.equal(t.state, 'active');
    assert.match(t.thread_id, /^th-muniment-/);
    assert.throws(
      () => launchThread(launcher, dir, 'muniment', 'evil-harness'),
      /not approved/,
    );
    const reloaded = loadLauncher(dir);
    assert.ok(reloaded.threads[t.thread_id]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('launch pack carries identity prompt and current state', () => {
  const { dir, launcher } = setup();
  try {
    const pack = buildLaunchPack(launcher, 'muniment');
    assert.equal(pack.project_id, 'muniment');
    assert.equal(pack.identity_prompt, 'You are working on Muniment');
    assert.ok(pack.current);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('resume pack returns only delta since last event', () => {
  const { dir, launcher } = setup();
  try {
    const t = launchThread(launcher, dir, 'muniment', 'devin-local');
    const pack = buildResumePack(launcher, t.thread_id);
    assert.equal(pack.thread_id, t.thread_id);
    assert.ok(Array.isArray(pack.delta));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('foreign context is flagged suspect and quarantined', () => {
  const { dir, launcher } = setup();
  try {
    const t = launchThread(launcher, dir, 'muniment', 'devin-local');
    const clean = scanForForeign(launcher, t.thread_id, 'working on muniment tasks');
    assert.equal(clean.suspect, false);
    const dirty = scanForForeign(launcher, t.thread_id,
      'resuming D:\\elsewhere\\other-proj and steel-trap notes');
    assert.equal(dirty.suspect, true);
    assert.ok(dirty.reasons.length >= 2);
    flagSuspect(launcher, dir, t.thread_id, dirty.reasons);
    const flagged = loadLauncher(dir).threads[t.thread_id];
    assert.equal(flagged.state, 'suspect');
    assert.throws(() => assertWritable(flagged), /SUSPECT/);
    // human restores it
    const restored = adjudicate(launcher, dir, t.thread_id, 'restore');
    assert.equal(restored.state, 'active');
    assertWritable(restored);
    // second suspect -> confirm-foreign -> closed, unwritable
    flagSuspect(launcher, dir, t.thread_id, ['foreign again']);
    const closed = adjudicate(launcher, dir, t.thread_id, 'confirm-foreign');
    assert.equal(closed.state, 'closed');
    assert.throws(() => assertWritable(closed), /closed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('masterView lists all projects with thread counts', () => {
  const { dir, launcher } = setup();
  try {
    launchThread(launcher, dir, 'muniment', 'devin-local');
    const view = masterView(launcher);
    assert.equal(view.projects.length, 2);
    const mun = view.projects.find((p) => p.project_id === 'muniment');
    assert.equal(mun.threads.active, 1);
    assert.equal(view.thread_count, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
