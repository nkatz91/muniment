// giant-locker.mjs - Power Tools Locker, interface v1. Projects declare
// the tools they need BY NAME AND CAPABILITY. Secret values never live in
// the tree, bundles, or events; resolution (decrypt, 2FA, revoke) is a
// later gate. v1 answers: which power tools does this project use?

import { SLUG_PATTERN } from './giant-identity.mjs';

export const CAPABILITIES = [
  'shell', 'browser', 'network-read', 'network-write',
  'credentials', 'payment', 'deploy', 'audio', 'desktop',
];

function fail(message) {
  throw new Error(`giant-locker: ${message}`);
}

export function declareTool({ tool_id, capability, required = false, note = '' }) {
  if (typeof tool_id !== 'string' || !SLUG_PATTERN.test(tool_id))
    fail(`invalid tool_id '${tool_id}'`);
  if (!CAPABILITIES.includes(capability))
    fail(`unknown capability '${capability}'`);
  return { tool_id, capability, required: required === true, note };
}

export function validateToolList(tools) {
  if (!Array.isArray(tools)) fail('locker_tools must be an array');
  const seen = new Set();
  for (const t of tools) {
    if (!t || typeof t.tool_id !== 'string' || !SLUG_PATTERN.test(t.tool_id))
      fail(`bad tool entry '${JSON.stringify(t)}'`);
    if (!CAPABILITIES.includes(t.capability))
      fail(`tool '${t.tool_id}' has unknown capability '${t.capability}'`);
    if (seen.has(t.tool_id)) fail(`duplicate tool '${t.tool_id}'`);
    seen.add(t.tool_id);
    for (const k of Object.keys(t)) {
      if (['secret', 'password', 'token', 'key', 'value'].includes(k))
        fail(`tool '${t.tool_id}' declares forbidden field '${k}'`);
    }
  }
  return true;
}

// What the project is allowed to ask the locker for.
export function toolManifest(tools) {
  validateToolList(tools);
  return {
    tools: tools.map((t) => t.tool_id),
    required: tools.filter((t) => t.required).map((t) => t.tool_id),
    capabilities: [...new Set(tools.map((t) => t.capability))].sort(),
  };
}

// ---- machine capability probes ---------------------------------------------
// What can THIS machine offer a dropped-in project? Best-effort, local,
// offline: probes answer "present/absent/unknown" plus a command a human
// or agent can run to verify deeper. No network calls ever.

import { platform, networkInterfaces } from 'node:os';
import { execSync } from 'node:child_process';

function probeCmd(cmd) {
  try { execSync(cmd, { stdio: 'ignore', timeout: 8000 }); return true; }
  catch { return false; }
}

const CAP_PROBES = {
  shell: () => ({ available: true, detail: platform() }),
  browser: () => ({ available: true, detail: 'os-managed' }),
  'network-read': () => ({
    available: Object.values(networkInterfaces()).flat()
      .some((i) => i && !i.internal && i.address),
    detail: 'interface check only - no request made',
  }),
  'network-write': () => CAP_PROBES['network-read'](),
  audio: () => platform() === 'win32'
    ? { available: true, detail: 'System.Speech stack; verify: check-speech.ps1' }
    : { available: 'unknown', detail: 'verify: espeak --version or OS TTS' },
  desktop: () => ({ available: platform() === 'win32', detail: 'uia automation' }),
  credentials: () => ({ available: false, detail: 'no locker backend configured yet' }),
  payment: () => ({ available: false, detail: 'not configured' }),
  deploy: () => ({ available: false, detail: 'not configured' }),
};

// Snapshot of machine capability. Stable shape for needs reports.
export function machineCapabilities() {
  const caps = {};
  for (const cap of CAPABILITIES) {
    const p = CAP_PROBES[cap] ? CAP_PROBES[cap]() : { available: 'unknown' };
    caps[cap] = p;
  }
  return { probed_at: new Date().toISOString(), capabilities: caps };
}

// Given a project's declared tools and a machine's capabilities, what is
// missing? Drives the recovery report after a drop-in.
export function assessNeeds(tools, caps) {
  validateToolList(tools);
  const missing_required = [];
  const missing_optional = [];
  const present = [];
  for (const t of tools) {
    const cap = caps.capabilities[t.capability];
    if (!cap || cap.available !== true) {
      (t.required ? missing_required : missing_optional)
        .push({ tool_id: t.tool_id, capability: t.capability, probe: cap ? cap.detail : 'no probe' });
    } else present.push(t.tool_id);
  }
  return {
    ready: missing_required.length === 0,
    missing_required, missing_optional, present,
  };
}
