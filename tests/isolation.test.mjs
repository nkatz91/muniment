import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkIsolation } from '../src/giant-isolation.mjs';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'giant-iso-'));
}

test('real Iron Giant runtime tree passes isolation', () => {
  const res = checkIsolation(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  assert.equal(res.violations.length, 0, JSON.stringify(res.violations, null, 2));
  assert.ok(res.scanned >= 4, `scanned=${res.scanned}`);
});

test('clean synthetic tree passes', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.mjs'), "import x from './b.mjs';\nimport { readFileSync } from 'node:fs';\n");
    writeFileSync(join(dir, 'src', 'b.mjs'), 'export default 1;\n');
    const res = checkIsolation(dir);
    assert.equal(res.violations.length, 0);
    assert.equal(res.scanned, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sibling workspace literal is flagged', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'bad.mjs'), "const p = 'C:\\\\Games\\\\vodka-run\\\\agent-bridge';\n");
    const res = checkIsolation(dir);
    assert.ok(res.violations.length >= 1);
    assert.match(res.violations[0].reason, /forbidden|sibling|outside/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('import escaping project root is flagged', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'bad.mjs'), "import x from '../../outside/evil.mjs';\n");
    const res = checkIsolation(dir);
    assert.ok(res.violations.some((v) => /escapes project root/.test(v.reason)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('absolute import outside root is flagged', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'bad.mjs'), "import x from 'C:\\\\other\\\\lib.mjs';\n");
    const res = checkIsolation(dir);
    assert.ok(res.violations.length >= 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unverifiable indirection is flagged', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'bad.mjs'), "const m = await import(name);\n");
    writeFileSync(join(dir, 'src', 'bad2.mjs'), "const f = eval('1+1');\n");
    writeFileSync(join(dir, 'src', 'bad3.mjs'), "const req = createRequire(import.meta.url);\n");
    writeFileSync(join(dir, 'src', 'ok.mjs'), "const m = await import('./ok.mjs');\n");
    const res = checkIsolation(dir);
    assert.ok(res.violations.some((v) => /dynamic import\(\) without literal/.test(v.reason)));
    assert.ok(res.violations.filter((v) => /require-factory usage/.test(v.reason)).length >= 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('banned tooling names are flagged', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'bad.mjs'), "const tool = 'steel-trap';\n");
    writeFileSync(join(dir, 'src', 'bad2.mjs'), "const other = 'agent-bridge';\n");
    const res = checkIsolation(dir);
    assert.ok(res.violations.length >= 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
