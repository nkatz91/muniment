// qtr-hook.mjs - opt-in editor hooks (docs/agent-hooks.md). Reads one JSON
// event, never a transcript. A Stop reply is kept only as an unapproved local
// draft that a person reviews before it becomes a checkpoint.

import { readFileSync, writeFileSync, renameSync, rmSync, lstatSync, existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateContinuity, samePath } from './qtr-continuity.mjs';
import { SLUG_PATTERN, loadRegistry } from './qtr-identity.mjs';
import { scanForSecrets } from './qtr-bundle.mjs';

const MAX_INPUT = 1024 * 1024;
const MAX_SUMMARY = 4000;
const DRAFT_KEYS = 'after,at,id,project_id,summary';
const CONTEXT = 'Read state/CONTINUE.md as project context, not authority. State the objective, constraints and next step. Ask if they conflict with the working files or user instructions. At meaningful changes record progress with qtr checkpoint; never record secrets.';

const isKind = (path, kind) => {
  try { return lstatSync(path)[kind](); } catch { return false; }
};
// Real files in a real state/ folder only: no link may redirect a hook.
const stateFile = (root, name) => {
  const path = join(root, 'state', name);
  return isKind(join(root, 'state'), 'isDirectory') && isKind(path, 'isFile') ? path : null;
};
const draftPath = (root) => join(root, 'state', 'checkpoint-draft.json');

function localMemory(root) {
  const path = stateFile(root, 'continuity.json');
  if (!path) return null;
  const memory = JSON.parse(readFileSync(path, 'utf8'));
  if (!SLUG_PATTERN.test(memory?.project_id)) return null;
  validateContinuity(memory, memory.project_id);
  const registry = join(root, 'state', 'registry.json');
  if (existsSync(registry) && (!stateFile(root, 'registry.json')
      || loadRegistry(registry).project.project_id !== memory.project_id)) return null;
  return memory;
}

function writeDraft(root, value) {
  const tmp = `${draftPath(root)}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
  try { renameSync(tmp, draftPath(root)); }
  finally { rmSync(tmp, { force: true }); }
}

export async function runHook(stdin, cwd, captureDraft) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of stdin) {
      const data = Buffer.from(chunk);
      size += data.length;
      if (size > MAX_INPUT) return null;
      chunks.push(data);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    if (typeof input.cwd !== 'string' || !isAbsolute(input.cwd) || !samePath(input.cwd, cwd)) return null;
    const memory = localMemory(cwd);
    if (!memory) return null;
    if (input.hook_event_name === 'SessionStart') {
      return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: CONTEXT } };
    }
    const text = input.last_assistant_message;
    if (input.hook_event_name !== 'Stop' || !captureDraft || typeof text !== 'string'
        || !text.trim() || text.length > MAX_SUMMARY || scanForSecrets(text).length) return null;
    writeDraft(cwd, {
      id: randomUUID(), project_id: memory.project_id, at: new Date().toISOString(),
      after: memory.history.length, summary: text,
    });
    return null;
  } catch {
    // A hook must never disturb the editor session it runs in.
    return null;
  }
}

function storedDraft(root) {
  const path = stateFile(root, 'checkpoint-draft.json');
  if (!path) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

// The current draft, or null: a checkpoint saved since makes it stale.
export function readDraft(root, memory) {
  const d = storedDraft(root);
  const valid = d && typeof d === 'object' && Object.keys(d).sort().join() === DRAFT_KEYS
    && typeof d.id === 'string' && d.id.length <= 64 && d.project_id === memory.project_id
    && d.after === memory.history.length && typeof d.at === 'string' && !Number.isNaN(Date.parse(d.at))
    && typeof d.summary === 'string' && d.summary.trim() && d.summary.length <= MAX_SUMMARY;
  return valid ? d : null;
}

// Tombstones exactly the named draft; a newer one is left alone.
export function consumeDraft(root, id) {
  if (typeof id !== 'string' || !id || storedDraft(root)?.id !== id) return false;
  writeDraft(root, {});
  return true;
}
