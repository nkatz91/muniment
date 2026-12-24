import { createHash } from 'node:crypto';
import qrcodegen from './qrcodegen.mjs';
import { consumeActionCode, enroll2fa, saveTree, treeAudit, verifyAccountPassword } from './qtr-tree.mjs';
import { individualOwner, lockerOf } from './qtr-locker-gov.mjs';

function qrPath(uri) {
  const qr = qrcodegen.QrCode.encodeText(uri, qrcodegen.QrCode.Ecc.LOW);
  let path = '';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  return { path, size: qr.size + 8 };
}

export function dashboardSecurity(root) {
  const pending = new Map();
  const failures = new Map();
  // The only pending copy is ephemeral. Bind to this signed-in session and
  // discard on timeout rather than committing an untested factor to disk.
  function clear(id) {
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }
  function limited(user, fn) {
    const id = user.user_id;
    const rec = failures.get(id);
    const count = rec && Date.now() < rec.until ? rec.count : 0;
    if (count >= 5) throw new Error('Too many attempts. Try again in a minute.');
    try {
      const result = fn();
      failures.delete(id);
      return result;
    } catch (err) {
      failures.set(id, { count: count + 1, until: Date.now() + 60000 });
      throw err;
    }
  }
  function update(tree, user, token, body) {
    const id = user.user_id;
    if (user.kind !== 'human') throw new Error('Human account required.');
    const session = createHash('sha256').update(token).digest('hex');
    const grant = pending.get(id);
    if (body.action === 'cancel') {
      if (grant?.session === session) clear(id);
      return { ok: true };
    }
    return limited(user, () => {
      if (body.action === 'begin') {
        if (user.two_factor || !verifyAccountPassword(user, body.password)) throw new Error('Check your password and whether two-factor sign-in is already on.');
        clear(id);
        const candidate = {};
        const enrollment = enroll2fa({ users: { [id]: candidate } }, id);
        const timer = setTimeout(() => clear(id), 300000);
        timer.unref();
        pending.set(id, { session, candidate, recovery: enrollment.recovery, salt: user.password.salt, expires: Date.now() + 300000, timer });
        return { secret: enrollment.secret, qr: qrPath(enrollment.uri) };
      }
      if (body.action === 'verify') {
        if (!grant || grant.session !== session || grant.expires <= Date.now() || user.two_factor || user.password?.salt !== grant.salt)
          throw new Error('Start authenticator setup again.');
        consumeActionCode({ kind: user.kind, two_factor: grant.candidate.two_factor }, body.code);
        clear(id);
        user.two_factor = grant.candidate.two_factor;
        user.recovery_codes = grant.candidate.recovery_codes;
        for (const [key, s] of Object.entries(tree.sessions)) if (s.user_id === id && key !== session) delete tree.sessions[key];
        saveTree(tree, root);
        treeAudit(root, { actor: id, action: 'authenticator-enrolled' });
        return { recovery: grant.recovery };
      }
      if (body.action === 'mode') {
        if (id !== tree.admin_id || user.clearance !== 'owner' || !['individual', 'independent'].includes(body.mode)) throw new Error('Workspace owner required.');
        if (body.mode === 'individual' && (!individualOwner(tree, user) || body.confirm !== true)) throw new Error('Individual approval requires a sole owner and explicit confirmation.');
        consumeActionCode(user, body.code);
        lockerOf(tree).approval_mode = body.mode;
        saveTree(tree, root);
        treeAudit(root, { actor: id, action: 'locker-policy', target: body.mode });
        return { ok: true };
      }
      throw new Error('Unknown security setting.');
    });
  }
  function traveler(tree, user, code) {
    if (!user.two_factor) return;
    limited(user, () => consumeActionCode(user, code));
    saveTree(tree, root);
  }
  return { update, traveler, limited };
}
