import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, rmSync as rm } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanProjectFiles, verifyFiles } from '../src/giant-files.mjs';

function proj() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-files-'));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.mjs'), 'const a = 1;\n');
  writeFileSync(join(dir, 'README.md'), '# hi\n');
  mkdirSync(join(dir, 'state', 'keys'), { recursive: true });
  writeFileSync(join(dir, 'state', 'keys', 'k.pem'), 'SECRET\n');
  return dir;
}

test('scanProjectFiles inventories with hashes; keys excluded', () => {
  const dir = proj();
  try {
    const m = scanProjectFiles(dir);
    assert.equal(m.count, 2);
    assert.ok(m.files['src\\a.mjs'] || m.files['src/a.mjs']);
    assert.ok(!JSON.stringify(m).includes('SECRET'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('verifyFiles reports changed, missing, unexpected', () => {
  const dir = proj();
  try {
    const m = scanProjectFiles(dir);
    writeFileSync(join(dir, 'README.md'), '# changed\n');
    rm(join(dir, 'src', 'a.mjs'));
    writeFileSync(join(dir, 'new.txt'), 'x');
    const v = verifyFiles(m, dir);
    assert.equal(v.ok, false);
    assert.ok(v.changed.length === 1);
    assert.ok(v.missing.length === 1);
    assert.ok(v.unexpected.length === 1);
    assert.equal(verifyFiles(m, dir).checked, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
