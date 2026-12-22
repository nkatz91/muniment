import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  attestAnchor, verifyAnchor, publishAnchor, recordAnchor,
  loadAnchors, chainHead,
} from '../src/giant-anchor.mjs';
import { appendAudit } from '../src/giant-audit.mjs';
import { ensureProjectKeys } from '../src/giant-scope.mjs';
import { createRegistry, saveRegistry } from '../src/giant-identity.mjs';

function projDir() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-anc-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({ projectId: 'anc-proj', name: 'Anc Proj', root: dir });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  return dir;
}

test('anchor: signed attestation verifies; rewritten history is caught', async () => {
  const dir = projDir();
  try {
    const { privatePem, publicPem, key_id } = ensureProjectKeys(dir, 'anc-proj');
    const audit = join(dir, 'state', 'audit.jsonl');
    appendAudit(audit, { actor: 'nate', action: 'grant-issued', target: 'client-x' });
    appendAudit(audit, { actor: 'nate', action: 'export', target: 'anc-proj' });

    const head = chainHead(dir);
    assert.equal(head.entries, 2);

    const att = attestAnchor(dir, { project_id: 'anc-proj', privatePem, key_id });
    recordAnchor(dir, att);
    assert.equal(loadAnchors(dir).length, 1);

    // verifies against live chain
    const v = verifyAnchor(dir, att, publicPem);
    assert.equal(v.ok, true);
    assert.equal(v.seq, head.seq);

    // publish over real HTTP to a local sink
    const received = [];
    const sink = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200).end('ok');
      });
    });
    await new Promise((r) => sink.listen(0, '127.0.0.1', r));
    const port = sink.address().port;
    await publishAnchor(att, `http://127.0.0.1:${port}/anchor`);
    sink.close();
    assert.equal(received.length, 1);
    assert.equal(received[0].head_hash, att.head_hash);
    // the *published* copy verifies too
    assert.equal(verifyAnchor(dir, received[0], publicPem).ok, true);

    // rewrite history: tamper with seq 2's target after anchoring
    appendFileSync(audit, ''); // touch
    const lines = (await import('node:fs')).readFileSync(audit, 'utf8').split('\n').filter(Boolean);
    const e2 = JSON.parse(lines[1]);
    e2.target = 'competitor-y'; // the sale that must not be hideable
    // re-hash it so the chain itself still verifies internally
    const { createHash } = await import('node:crypto');
    e2.hash = createHash('sha256').update(JSON.stringify(e2)).digest('hex');
    writeFileSync(audit, lines.map((l, i) => (i === 1 ? JSON.stringify(e2) : l)).join('\n') + '\n');
    const v2 = verifyAnchor(dir, att, publicPem);
    assert.equal(v2.ok, false);
    assert.match(v2.reason, /diverged|truncated/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('anchor: empty chain refuses; forged signature rejected', () => {
  const dir = projDir();
  try {
    const { privatePem, publicPem, key_id } = ensureProjectKeys(dir, 'anc-proj');
    assert.throws(() => chainHead(dir), /empty/);
    const audit = join(dir, 'state', 'audit.jsonl');
    appendAudit(audit, { actor: 'nate', action: 'x' });
    const att = attestAnchor(dir, { project_id: 'anc-proj', privatePem, key_id });
    att.head_hash = 'f'.repeat(64); // forged claim
    const v = verifyAnchor(dir, att, publicPem);
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'attestation signature invalid');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
