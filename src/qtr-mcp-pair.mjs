// Workspace pairing shared by the dashboard and its MCP client. A root string
// is not authorization: the client holds a random channel key, and the short
// public code is only a comparison value for the owner to confirm.
import { createHash, createHmac } from 'node:crypto';
import { isAbsolute, parse, resolve } from 'node:path';

export function localRoot(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || /^[\\/]{2}/.test(path) || /[\x00-\x1f]/.test(path)
      || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))) throw new Error('Local workspace required');
  // Editors often report a lowercase drive letter for the same folder.
  const root = resolve(path).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  if (root === parse(root).root) throw new Error('Select one workspace');
  return root;
}
export const workspaceKey = (secret, root) => createHmac('sha256', secret).update(localRoot(root)).digest('hex');
export const pairingCode = (key, root) => createHash('sha256').update(JSON.stringify([key, localRoot(root)])).digest('hex').slice(0, 24);
