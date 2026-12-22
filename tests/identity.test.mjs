import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  createRegistry, validateRegistry, saveRegistry, loadRegistry,
  addTask, transitionTask, resolveTask, resolveProjectRoot, validateSlug,
} from '../src/giant-identity.mjs';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'giant-id-'));
}

function reg(root) {
  return createRegistry({
    projectId: 'iron-giant', name: 'Iron Giant', root,
    aliases: ['giant', 'ig'],
  });
}

test('createRegistry produces a valid registry', () => {
  const dir = tmp();
  try {
    const r = reg(dir);
    assert.deepEqual(validateRegistry(r), []);
    assert.equal(r.project.project_id, 'iron-giant');
    assert.equal(r.schema_version, '1.0');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('slug validation rejects bad ids', () => {
  assert.throws(() => validateSlug('Bad Slug'), /invalid/);
  assert.throws(() => validateSlug(''), /invalid/);
  assert.throws(() => validateSlug('a'.repeat(70)), /invalid/);
  assert.equal(validateSlug('ok-slug-1'), 'ok-slug-1');
});

test('registry save/load round-trips and refuses invalid', () => {
  const dir = tmp();
  try {
    const r = reg(dir);
    const path = join(dir, 'registry.json');
    saveRegistry(r, path);
    assert.ok(existsSync(path));
    const loaded = loadRegistry(path);
    assert.equal(loaded.project.project_id, 'iron-giant');
    const bad = { schema_version: '9.9' };
    assert.throws(() => saveRegistry(bad, join(dir, 'bad.json')), /refusing/);
    assert.throws(() => loadRegistry(join(dir, 'missing.json')), /cannot load/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('addTask enforces unique ids and unique names', () => {
  const r = reg(tmpdir());
  addTask(r, { taskId: 'task-one', name: 'First Task' });
  assert.throws(() => addTask(r, { taskId: 'task-one', name: 'Other' }), /already exists/);
  assert.throws(() => addTask(r, { taskId: 'task-two', name: 'first task' }), /already used/);
  assert.throws(() => addTask(r, { taskId: 'bad id!', name: 'x' }), /invalid/);
});

test('bounded transitions enforced', () => {
  const r = reg(tmpdir());
  addTask(r, { taskId: 't1', name: 'T1' });
  assert.throws(() => transitionTask(r, 't1', 'completed'), /illegal transition/);
  transitionTask(r, 't1', 'active');
  transitionTask(r, 't1', 'review');
  transitionTask(r, 't1', 'completed');
  assert.equal(r.tasks['t1'].status, 'completed');
  assert.throws(() => transitionTask(r, 't1', 'active'), /illegal/);
  assert.throws(() => transitionTask(r, 't1', 'bogus'), /unknown status/);
  assert.throws(() => transitionTask(r, 'nope', 'active'), /unknown task/);
  assert.equal(r.tasks['t1'].history.length, 4);
});

test('review can send work back to active for rework', () => {
  const r = reg(tmpdir());
  addTask(r, { taskId: 't3', name: 'T3' });
  transitionTask(r, 't3', 'active');
  transitionTask(r, 't3', 'review');
  transitionTask(r, 't3', 'active');
  transitionTask(r, 't3', 'review');
  transitionTask(r, 't3', 'completed');
  assert.equal(r.tasks['t3'].status, 'completed');
});

test('registry save refuses while a writelock exists', () => {
  const dir = tmp();
  try {
    const r = reg(dir);
    const path = join(dir, 'registry.json');
    writeFileSync(`${path}.writelock`, '999999\n');
    assert.throws(() => saveRegistry(r, path), /locked/);
    rmSync(`${path}.writelock`);
    saveRegistry(r, path);
    assert.ok(existsSync(path));
    assert.ok(!existsSync(`${path}.writelock`), 'lock released after save');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('blocked and decision tasks can resume', () => {
  const r = reg(tmpdir());
  addTask(r, { taskId: 't2', name: 'T2' });
  transitionTask(r, 't2', 'active');
  transitionTask(r, 't2', 'blocked');
  transitionTask(r, 't2', 'active');
  transitionTask(r, 't2', 'decision');
  transitionTask(r, 't2', 'active');
  transitionTask(r, 't2', 'failed');
  assert.equal(r.tasks['t2'].status, 'failed');
  assert.throws(() => transitionTask(r, 't2', 'active'), /illegal/);
});

test('resolveTask exact id or unambiguous name only', () => {
  const r = reg(tmpdir());
  addTask(r, { taskId: 'alpha-one', name: 'Alpha One' });
  addTask(r, { taskId: 'alpha-two', name: 'Alpha Two' });
  assert.equal(resolveTask(r, 'alpha-one').task_id, 'alpha-one');
  assert.equal(resolveTask(r, 'Alpha Two').task_id, 'alpha-two');
  assert.throws(() => resolveTask(r, 'alpha'), /unknown task/);
  assert.throws(() => resolveTask(r, ''), /empty/);
});

test('resolveProjectRoot fails closed on wrong directory', () => {
  const dir = tmp();
  try {
    const r = reg(dir);
    assert.equal(resolveProjectRoot(r, dir).toLowerCase(), dir.toLowerCase());
    assert.throws(() => resolveProjectRoot(r, join(dir, 'elsewhere')), /wrong project directory/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
