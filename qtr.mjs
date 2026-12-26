#!/usr/bin/env node
// qtr.mjs - the quittary CLI. One entry point for the whole product:
//
//   node qtr.mjs init                      seed registry + launcher + scope
//   node qtr.mjs status                    what is happening / blocked / next
//   node qtr.mjs serve                     dashboard at http://127.0.0.1:4173
//   node qtr.mjs launch ...                master launcher (list|launch|pack|resume|suspect|adjudicate|scan)
//   node qtr.mjs checkout <proj> -u <user> -p <pw> [--ttl <ms>]
//   node qtr.mjs checkin <co_token> [--note <text>]
//   node qtr.mjs intent --objective <text> [--constraints <text>]
//   node qtr.mjs checkpoint --summary <text> --next <text> [--decision --reason --supersedes N
//                           --failed --blocker --evidence --files --environment]
//   node qtr.mjs resume [--json]             print the brief a fresh agent resumes from
//   node qtr.mjs travel <out.qtb.json> [--key-pass <pw>] [--context-only] [--encrypt]   your own working traveler
//   node qtr.mjs hook [--capture-draft]      editor hook: one JSON event on stdin
//   node qtr.mjs mcp                              stdio tool catalog; no project access
//   node qtr.mjs mcp --list-tools                 print the catalog as JSON and exit
//   node qtr.mjs mcp --dashboard <port>           request read-only access from the local dashboard
//   node qtr.mjs mcp --project <absolute-folder>   read-only MCP over stdio
//   node qtr.mjs mcp --intake <absolute-folder> [--approved-baseline <sha256>]   project intake over MCP
//   node qtr.mjs baseline preview <absolute-folder> <request.json>   owner review of a proposal
//   node qtr.mjs export <out.qtb.json> [--content]
//   node qtr.mjs grant <licensee-id> [--rights a,b] [--ttl <ms>] [--delivery-pub <pem>]
//   node qtr.mjs send <outdir> --licensee <id> [--content] [--delivery-pub <pem>]
//                                         grant + bundle + signer.pub.pem + pin instructions
//   node qtr.mjs receive <bundle> <dir> [--pin k --pubkey f] [--confirm]
//   node qtr.mjs verify <dir>              context integrity audit (imported copy)
//   node qtr.mjs probe <dir>               workability probe (imported copy)
//   node qtr.mjs anchor [--publish <url>]  sign + record (+ publish) chain-head attestation
//   node qtr.mjs keys [--delivery | --encrypt --key-pass <pw> | --release --key-pass <pw>]
//   node qtr.mjs activate <serial>           bind a quittary.dev purchase serial to this tree
//   node qtr.mjs reverify                    re-check that serial with the issuer
//   node qtr.mjs backup <file> -p <pw>       encrypted state archive (keys + tree + registry)
//   node qtr.mjs restore <file> -p <pw>      restore a backup archive
//   node qtr.mjs tree 2fa [user] -u u -p pw  enroll TOTP + print recovery codes
//   node qtr.mjs sink [--port n] [--state dir] [--seed json]  licensing service (anchors+grants+holders)
//   node qtr.mjs test                      run the full suite

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve, isAbsolute } from 'node:path';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { reportEvent } from './src/qtr-analytics.mjs';

// PKG is where this file's code lives; ROOT is the project being worked
// on. Under npm -g they differ: the project is the dir you invoked qtr
// from (nearest ancestor with state/ or qtr.mjs), else cwd itself.
// QTR_ROOT pins it explicitly.
const PKG = dirname(fileURLToPath(import.meta.url));
function resolveProjectRoot() {
  if (process.env.QTR_ROOT) return resolve(process.env.QTR_ROOT);
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, 'state')) || existsSync(join(dir, 'qtr.mjs'))) return dir;
    const up = dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
}
const [, , cmd, ...args] = process.argv;
// Do not search project ancestors for explicit folders or user preferences.
const ROOT = ['mcp', 'baseline', 'analytics'].includes(cmd) ? null : resolveProjectRoot();
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const has = (name) => args.includes(name);
const out = (v) => console.log(JSON.stringify(v, null, 2));
const fail = (m) => { console.error(`qtr: ${m}`); process.exit(1); };

// Run a sibling tool with the same node; pass through its exit code.
function run(script, scriptArgs) {
  const r = spawnSync(process.execPath, [join(PKG, script), ...scriptArgs], { stdio: 'inherit', env: { ...process.env, QTR_ROOT: ROOT } });
  process.exit(r.status ?? 1);
}

// --name value pairs only: a mistyped flag must not silently drop context.
// Windows PowerShell drops '' arguments, so a bare --blocker clears it.
function fieldsFrom(names) {
  const fields = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i].replace(/^--/, '');
    if (!args[i].startsWith('--') || !names.includes(name)) fail(`unknown option '${args[i]}'`);
    const value = args[i + 1];
    if (name === 'blocker' && (value === undefined || value.startsWith('--'))) fields[name] = '';
    else if (value === undefined || value.startsWith('--')) fail(`${args[i]} needs a value`);
    else { fields[name] = value; i++; }
  }
  return fields;
}

// The registry, or for a dashboard-enrolled folder without one, the id its
// working memory was recorded under.
async function projectId() {
  const registryPath = join(ROOT, 'state', 'registry.json');
  if (!existsSync(registryPath)) {
    const { storedProjectId } = await import('./src/qtr-continuity.mjs');
    const stored = storedProjectId(ROOT);
    if (stored) return stored;
  }
  const { loadRegistry } = await import('./src/qtr-identity.mjs');
  return loadRegistry(registryPath).project.project_id;
}

async function treeModules() {
  return await import('./src/qtr-tree.mjs');
}

async function promptLine(question) {
  const { createInterface } = await import('node:readline');
  return new Promise((res) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    rl.question(question, (a) => { rl.close(); res(a.trim()); });
  });
}
function promptSecret(question) {
  return new Promise((res) => {
    process.stderr.write(question);
    const stdin = process.stdin, buf = [];
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const onKey = (c) => {
      if (c === '\r' || c === '\n') {
        stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onKey);
        process.stderr.write('\n'); res(buf.join(''));
      } else if (c === '') { process.exit(1); }
      else if (c === '' || c === '') { buf.pop(); process.stderr.write(' '); }
      else { buf.push(c); process.stderr.write('*'); }
    };
    stdin.on('data', onKey);
  });
}
async function authenticateUser(tree, root) {
  const { authenticate } = await treeModules();
  const user = flag('-u') || flag('--user');
  const pw = flag('-p') || flag('--password');
  if (!user || !pw) fail('checkout needs -u <user> -p <password>');
  return authenticate(tree, root, {
    user_id: user, password: pw, second_factor: flag('--totp'),
  });
}

try {
switch (cmd) {
  case 'init': {
    // Seed project state, then optionally create the admin tree so the
    // dashboard and checkout flow are usable immediately:
    //   qtr init                       project files only
    //   qtr init --admin <id> -p <pw>  also creates tree + admin user
    // Setup interrupted after the project record but before the admin tree:
    // finish it, leaving the existing registry untouched.
    const resumeSetup = existsSync(join(ROOT, 'state', 'registry.json'))
      && !existsSync(join(ROOT, 'state', 'tree.json'))
      && (flag('--admin') || (process.stdin.isTTY && process.stderr.isTTY));
    if (resumeSetup) {
      const { loadRegistry } = await import('./src/qtr-identity.mjs');
      loadRegistry(join(ROOT, 'state', 'registry.json'));
    } else {
      const r = spawnSync(process.execPath, [join(PKG, 'scripts', 'init-state.mjs')], { stdio: 'inherit', cwd: ROOT, env: { ...process.env, QTR_ROOT: ROOT } });
      if (r.status !== 0) process.exit(r.status);
    }
    let admin = flag('--admin'), pw = flag('-p') || flag('--password');
    if (admin && !pw) fail('--admin needs -p <password>');
    // Guided setup: interactive terminals with no --admin flag get the
    // full ceremony - admin, optional 2FA with QR, backup reminder.
    if (!admin && process.stdin.isTTY && process.stderr.isTTY) {
      console.log('\nquittary setup - create the admin account for this tree.');
      admin = await promptLine('  admin username: ');
      if (admin) {
        pw = await promptSecret('  password (min 8 chars): ');
        if (pw.length < 8) fail('password must be at least 8 characters');
        const pw2 = await promptSecret('  confirm password: ');
        if (pw !== pw2) fail('passwords do not match');
      }
    }
    if (admin) {
      const t = await treeModules();
      if (!existsSync(join(ROOT, 'state', 'tree.json'))) {
        t.saveTree(t.createTree({ adminId: admin, adminPassword: pw }), ROOT);
        console.log(`tree created - admin '${admin}'. Sign in on the dashboard or checkout with -u ${admin} -p <pw>`);
        if (!flag('--admin') && process.stdin.isTTY && process.stderr.isTTY) {
          const yn = await promptLine('  enroll in two-factor now? [Y/n] ');
          if (!/^n/i.test(yn)) {
            const tree = t.loadTree(ROOT);
            const enr = t.enroll2fa(tree, admin);
            t.saveTree(tree, ROOT);
            const { qrToTerminal } = await import('./src/qtr-qr.mjs');
            console.log('\nScan with any authenticator app:\n');
            console.log(qrToTerminal(enr.uri));
            console.log(`\nCan't scan? Paste this URI manually:\n  ${enr.uri}`);
            console.log(`\nRecovery codes - each works ONCE. Store offline:\n  ${enr.recovery.join('\n  ')}`);
          }
          console.log('\nNext: protect the tree - state/ holds your signing keys.');
          console.log('  qtr backup my-backup.qtbck -p <passphrase>');
          console.log('  qtr serve --port 4173   # dashboard\n');
        }
      } else {
        console.log('tree.json already exists - admin bootstrap skipped');
      }
    }
    break;
  }

  case 'user': {
    // qtr user <id> [-c clearance] [-p password] - add a tree user
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const userId = args[0];
    if (!userId) fail('usage: qtr user <id> [-c viewer|operator|admin] [-p <pw>]');
    t.addUser(tree, {
      user_id: userId,
      password: flag('-p') || flag('--password') || undefined,
      clearance: flag('-c') || flag('--clearance') || 'viewer',
    });
    t.saveTree(tree, ROOT);
    out({ added: userId, clearance: tree.users[userId].clearance });
    break;
  }
  case 'tree': {
    // Access management: roster, invites, cap grants, removals.
    // Mutations authenticate as the acting user (-u/-p).
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const sub = args[0];
    const uid = args[1];
    const projs = flag('--projects') ? flag('--projects').split(',') : [];
    if (!sub) fail('usage: qtr tree <roster|users|projects|register|set-state|invite|redeem|rescind|grant|revoke|master|remove|assign|unassign|set-admin|2fa|passwd> ... [-u u -p pw]');
    if (sub === 'roster') { out(t.roster(tree, ROOT)); break; }
    if (sub === 'users') {
      out({ users: Object.values(tree.users).map((u) => ({
        user_id: u.user_id, kind: u.kind, clearance: u.clearance, status: u.status,
        admin_scope: u.admin_scope, grants: u.grants, assigned: u.assigned,
      })) });
      break;
    }
    if (sub === 'redeem') {
      // Self-service: the invite token IS the credential - the invitee
      // has no session yet. qtr tree redeem <invite-token> -p <password>
      if (!uid) fail('usage: qtr tree redeem <invite-token> -p <password> [--pubkey <pem-file>]');
      const pw = flag('-p') || flag('--password') || fail('-p <new password> required');
      const { readFileSync } = await import('node:fs');
      out(t.redeemInvite(tree, ROOT, uid, {
        password: pw,
        public_key: flag('--pubkey') ? readFileSync(resolve(flag('--pubkey')), 'utf8') : null,
      }));
      break;
    }
    if (sub === 'passwd') {
      // Lockout recovery: local file authority, no session required.
      // qtr tree passwd <user-id> [new-password] [--clear-2fa]
      const pwArg = args[2] && !args[2].startsWith('-') ? args[2] : null;
      const npw = pwArg || flag('-p') || flag('--password');
      const clr = has('--clear-2fa');
      if (!uid || (!npw && !clr)) fail('usage: qtr tree passwd <user-id> [new-password] [--clear-2fa]');
      const res = {};
      if (npw) Object.assign(res, t.setUserPassword(tree, { user_id: uid, password: npw }));
      if (clr) Object.assign(res, t.clear2fa(tree, uid));
      out(res);
      t.saveTree(tree, ROOT);
      break;
    }
    const token = await authenticateUser(tree, ROOT);
    if (sub === '2fa') {
      // Self-enrollment: qtr tree 2fa [user-id] -u <user> -p <pw>
      // Enrolling another user requires top clearance.
      const { verifySession, isTop } = await treeModules();
      const { user: actor } = verifySession(tree, token);
      const target = uid || actor.user_id;
      if (target !== actor.user_id && !isTop(actor))
        fail('only owner/master can enroll another user in 2fa');
      const enr = t.enroll2fa(tree, target);
      t.saveTree(tree, ROOT);
      if (has('--json')) { out(enr); break; }
      const { qrToTerminal } = await import('./src/qtr-qr.mjs');
      console.log(`\n2FA enrolled for '${target}'. Scan with any authenticator app:\n`);
      console.log(qrToTerminal(enr.uri));
      console.log(`\nCan't scan? Paste this URI manually:\n  ${enr.uri}`);
      console.log(`\nRecovery codes - each works ONCE in place of a code. Store offline:\n  ${enr.recovery.join('\n  ')}\n`);
      break;
    }
    if (sub === 'projects') {
      // grouped collections: proposed/active/finished/canceled/archived
      out(t.listProjectsByLifecycle(tree, ROOT, token));
    } else if (sub === 'register') {
      // qtr tree register <dir> [--id <project-id>] [--clearance <c>] [--status <line>]
      // CLI twin of the dashboard's /api/admin/enroll - the only way to
      // register a first project headless.
      const dir = uid ? resolve(uid) : fail('usage: qtr tree register <dir> [--id <project-id>] [-u u -p pw]');
      const { verifySession, canDo, isTop } = await treeModules();
      const { user: actor } = verifySession(tree, token);
      if (!canDo(actor, 'create-project') && !isTop(actor))
        fail('create-project capability or owner clearance required');
      const { scanProjectFiles } = await import('./src/qtr-files.mjs');
      const { appendAudit } = await import('./src/qtr-audit.mjs');
      const { loadProjectSigningKey } = await import('./src/qtr-scope.mjs');
      const p = t.registerTreeProject(tree, ROOT, {
        project_id: flag('--id') || dir.split(/[\\/]/).filter(Boolean).pop().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project',
        canonical_root: dir,
        required_clearance: flag('--clearance') || 'operator',
        description_ref: flag('--description') || null,
      });
      if (flag('--status')) p.status_line = flag('--status');
      p.files_manifest = scanProjectFiles(dir, { policy: p.content_policy });
      t.saveTree(tree, ROOT);
      appendAudit(join(ROOT, 'state', 'audit.jsonl'), {
        actor: actor.user_id, action: 'project-registered',
        target: p.project_id, signingKey: loadProjectSigningKey(ROOT),
      });
      out({ project_id: p.project_id, files: p.files_manifest.count });
    } else if (sub === 'set-state') {
      // qtr tree set-state <project> --proposed|--active|--finished|--canceled|--archived
      const lc = ['proposed', 'active', 'finished', 'canceled', 'archived']
        .find((l) => has(`--${l}`)) || fail('needs --proposed|--active|--finished|--canceled|--archived');
      out(t.setLifecycle(tree, ROOT, token, {
        project_id: uid || fail('usage: qtr tree set-state <project> --<state>'),
        lifecycle: lc,
      }));
    } else if (sub === 'invite') {
      if (!uid) fail('usage: qtr tree invite <user-id> [-c clearance] [--projects a,b] [--kind human|model]');
      const inv = t.issueInvite(tree, ROOT, token, {
        user_id: uid, kind: flag('--kind') || 'human',
        clearance: flag('-c') || flag('--clearance') || 'viewer', projects: projs,
      });
      out({ invite: inv });
    } else if (sub === 'grant') {
      if (!uid) fail('usage: qtr tree grant <user-id> --cap <cap> [--project <id>]');
      out(t.grantCap(tree, ROOT, token, {
        user_id: uid, cap: flag('--cap') || fail('--cap required'),
        scope: flag('--project') || '*',
      }));
    } else if (sub === 'revoke') {
      if (!uid) fail('usage: qtr tree revoke <user-id> --cap <cap> [--project <id>]');
      out(t.revokeCap(tree, ROOT, token, {
        user_id: uid, cap: flag('--cap') || fail('--cap required'),
        scope: flag('--project') || '*',
      }));
    } else if (sub === 'rescind') {
      if (!uid) fail('usage: qtr tree rescind <invite-token|user-id>');
      out(t.rescindInvite(tree, ROOT, token, uid));
    } else if (sub === 'master') {
      if (!uid) fail('usage: qtr tree master <user-id> --acknowledge-master');
      out(t.grantMaster(tree, ROOT, token, {
        user_id: uid, acknowledge_master: has('--acknowledge-master'),
      }));
    } else if (sub === 'remove') {
      if (!uid) fail('usage: qtr tree remove <user-id>');
      out(t.removeUser(tree, ROOT, token, { user_id: uid }));
    } else if (sub === 'assign') {
      if (!uid) fail('usage: qtr tree assign <user-id> --project <id>');
      out(t.assignProject(tree, ROOT, token, {
        user_id: uid, project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'unassign') {
      if (!uid) fail('usage: qtr tree unassign <user-id> --project <id>');
      out(t.unassignProject(tree, ROOT, token, {
        user_id: uid, project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'set-admin') {
      if (!uid || !projs.length) fail('usage: qtr tree set-admin <user-id> --projects a,b');
      const u = tree.users[uid];
      if (!u) fail(`unknown user '${uid}'`);
      // Setting someone's admin reach is a manage-access act at '*' - a
      // scoped admin cannot widen their own or others' administration.
      const { verifySession, canDo, isTop } = await treeModules();
      const { user: actor } = verifySession(tree, token);
      if (!canDo(actor, 'manage-access', '*') && !isTop(actor))
        fail('manage-access at global scope required to set admin scope');
      u.clearance = 'admin';
      u.admin_scope = projs;
      t.saveTree(tree, ROOT);
      const { appendAudit } = await import('./src/qtr-audit.mjs');
      const { loadProjectSigningKey } = await import('./src/qtr-scope.mjs');
      appendAudit(join(ROOT, 'state', 'audit.jsonl'), {
        actor: actor.user_id, action: 'set-admin',
        target: `${uid}:[${projs.join(',')}]`, signingKey: loadProjectSigningKey(ROOT),
      });
      out({ user_id: uid, clearance: 'admin', admin_scope: projs });
    } else fail(`unknown tree subcommand '${sub}'`);
    break;
  }
  case 'locker': {
    // qtr locker list|declare|approve|request|decide|checkout|return -u u -p pw
    const sub = args[0];
    if (sub === 'recommend') {
      // qtr locker recommend <request.json> - read-only matching exercise.
      // The file supplies {deliverable, inventory, approvedAgents, allowedEngines}.
      // No tree, credential, assignment or worker launch is involved.
      const A = await import('./src/qtr-assignment.mjs');
      const file = args[1] || flag('--file') || fail('usage: qtr locker recommend <request.json>');
      const { readFileSync, statSync } = await import('node:fs');
      const path = resolve(file);
      if (statSync(path).size > 256 * 1024) fail('recommendation request is limited to 256 KiB');
      out(A.recommendAssignment(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))));
      break;
    }
    const L = await import('./src/qtr-locker-gov.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    if (sub === 'list' || sub === 'ls') {
      out(L.listLocker(tree, ROOT, token, { project_id: flag('--project') || null }));
    } else if (sub === 'declare') {
      // qtr locker declare <tool-id> --cap <capability> [--org] [--note str]
      out(L.declareLockerTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker declare <tool-id> --cap <capability> [--org]'),
        capability: flag('--cap') || fail('--cap required (one of: shell browser network-read network-write credentials payment deploy audio desktop)'),
        note: flag('--note') || '', org: has('--org'),
      }));
    } else if (sub === 'approve' || sub === 'refuse-tool') {
      // master/owner activates or refuses a pending org declaration
      out(L.decideLockerTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker approve|refuse-tool <tool-id>'),
        approve: sub === 'approve', reason: flag('--reason') || '',
      }));
    } else if (sub === 'request') {
      // qtr locker request <tool-id> --project <id>  |  --new --cap <capability> --note str
      out(L.requestTool(tree, ROOT, token, {
        tool_id: has('--new') ? null : (args[1] || fail('usage: qtr locker request <tool-id> --project <id> | --new --cap <c> --note <s>')),
        capability: flag('--cap'), project_id: flag('--project') || fail('--project required'),
        comment: flag('--comment') || '', note: flag('--note') || '',
      }));
    } else if (sub === 'decide') {
      // qtr locker decide <request_id> --fulfill | --refuse [--reason s]
      out(L.decideToolRequest(tree, ROOT, token, {
        request_id: args[1] || fail('usage: qtr locker decide <request_id> --fulfill|--refuse [--with-tool <id>]'),
        fulfill: has('--fulfill'), reason: flag('--reason') || '',
        with_tool: flag('--with-tool') || null,
      }));
    } else if (sub === 'checkout') {
      out(L.checkoutTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker checkout <tool-id> --project <id>'),
        project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'return') {
      out(L.returnTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker return <tool-id>'),
      }));
    } else if (sub === 'seal') {
      // qtr locker seal <tool-id> --text <s> | --file <f>   (owner / master for org tools)
      const M = await import('./src/qtr-materialize.mjs');
      const text = flag('--text')
        || (flag('--file') ? (await import('node:fs')).readFileSync(resolve(flag('--file')), 'utf8')
          : fail('usage: qtr locker seal <tool-id> --text <secret> | --file <path>'));
      out(M.sealMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker seal <tool-id> --text|--file'),
        plaintext: text,
      }));
    } else if (sub === 'register-key') {
      // qtr locker register-key [--pub <path>] - publish your delivery pubkey to the tree
      const M = await import('./src/qtr-materialize.mjs');
      const pubPath = flag('--pub') || join(ROOT, 'state', 'keys', 'delivery.x25519.pub');
      const { readFileSync } = await import('node:fs');
      out(M.registerDeliveryKey(tree, ROOT, token, { publicPem: readFileSync(pubPath, 'utf8') }));
    } else if (sub === 'materialize') {
      // the ceremony: hold the tool + 2FA + delivery key -> sealed grant
      const M = await import('./src/qtr-materialize.mjs');
      out(M.materialize(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker materialize <tool-id> --project <id> --totp <code>'),
        project_id: flag('--project') || fail('--project required'),
        second_factor: flag('--totp') || fail('--totp required - materialization is a 2FA ceremony'),
        keyPass: flag('--key-pass'), ttlMs: flag('--ttl') ? +flag('--ttl') : undefined,
      }));
    } else if (sub === 'revoke') {
      const M = await import('./src/qtr-materialize.mjs');
      out(M.revokeMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker revoke <tool-id> <grant-id> [--reason s]'),
        grant_id: args[2] || fail('grant id required'),
        reason: flag('--reason') || '',
      }));
    } else if (sub === 'grants') {
      const M = await import('./src/qtr-materialize.mjs');
      out(M.materialGrants(tree, token, { tool_id: args[1] || null }));
    } else if (sub === 'open') {
      // qtr locker open <tool-id> - decrypt your live grant's material locally
      const M = await import('./src/qtr-materialize.mjs');
      out({ material: M.openGrantMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: qtr locker open <tool-id>'),
        keyPass: flag('--key-pass'),
      }) });
    } else fail('usage: qtr locker <recommend|list|declare|approve|refuse-tool|request|decide|checkout|return|seal|register-key|materialize|revoke|grants|open>');
    break;
  }
  case 'comment': {
    // qtr comment add|list|moderate|queue
    const C = await import('./src/qtr-comments.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const sub = args[0];
    const token = await authenticateUser(tree, ROOT);
    if (sub === 'add') {
      const qs = flag('--questions') ? JSON.parse(flag('--questions')) : (flag('--question') ? [flag('--question')] : []);
      out(C.addComment(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        task_id: flag('--task') || null,
        text: flag('--text') || flag('--comment') || '',
        questions: qs,
        tool_requests: flag('--tool-request') ? [{ tool_id: flag('--tool-request') }] : [],
      }));
    } else if (sub === 'list') {
      out({ comments: C.listComments(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        task_id: flag('--task') || null,
      }) });
    } else if (sub === 'moderate') {
      out(C.moderateComment(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        comment_id: args[1] || fail('usage: qtr comment moderate <comment_id> --project <id> --display|--edit <text>|--sensitive'),
        verdict: has('--display') ? 'display' : has('--edit') ? 'edit' : has('--sensitive') ? 'sensitive' : fail('needs --display|--edit|--sensitive'),
        edited_text: flag('--edit') || null,
      }));
    } else if (sub === 'queue') {
      out({ pending: C.moderationQueue(tree, ROOT, token) });
    } else fail('usage: qtr comment <add|list|moderate|queue>');
    break;
  }
  case 'hand-in': {
    // qtr hand-in <task_id> --blocked|--decision|--failed|--review|--completed
    //   [--project <id>] -u <user> -p <pw> [--totp <code>]
    //   [--comment t] [--question q] [--request-tool id | --new-tool --cap c --note n]
    const { reportOutcome, loadProject } = await import('./src/qtr-coordinator.mjs');
    const C = await import('./src/qtr-comments.mjs');
    const L = await import('./src/qtr-locker-gov.mjs');
    const t = await treeModules();
    const taskId = args[0];
    if (!taskId || taskId.startsWith('-')) {
      fail('usage: qtr hand-in <task_id> --blocked|--decision|--failed [--project <id>] -u <user> -p <pw>');
    }
    const kind = ['completed', 'blocked', 'decision', 'review', 'failed']
      .find((k) => has(`--${k}`)) || fail('needs a terminal kind (--completed|--blocked|--decision|--review|--failed)');

    const projectIndices = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--project' || args[i].startsWith('--project=')) projectIndices.push(i);
    }
    if (projectIndices.length > 1) fail('duplicate --project option');
    let requestedProject = null;
    if (projectIndices.length === 1) {
      const arg = args[projectIndices[0]];
      if (arg.startsWith('--project=')) {
        const val = arg.slice('--project='.length).trim();
        if (!val || val.startsWith('-')) fail('--project requires a value');
        requestedProject = val;
      } else {
        const val = args[projectIndices[0] + 1];
        if (val === undefined || !val.trim() || val.startsWith('-')) fail('--project requires a value');
        requestedProject = val.trim();
      }
    }

    const user = flag('-u') || flag('--user');
    const pw = flag('-p') || flag('--password');
    if (!user || !pw) fail('hand-in needs -u <user> -p <password>');
    const token = t.dashboardLogin(ROOT, {
      user_id: user, password: pw, second_factor: flag('--totp'),
    });

    const outcome = t.withAccountLock(ROOT, token, (tree, actor) => {
      let project_id = requestedProject;
      if (!project_id) {
        const assigned = Array.isArray(actor.assigned)
          ? actor.assigned.filter((pid) =>
            Object.prototype.hasOwnProperty.call(tree.projects, pid)
            && Array.isArray(tree.projects[pid]?.assigned_users)
            && tree.projects[pid].assigned_users.includes(actor.user_id))
          : [];
        if (assigned.length === 1) {
          project_id = assigned[0];
        } else if (assigned.length > 1) {
          throw new Error('--project required (multiple assigned projects)');
        } else {
          throw new Error('--project required (no single assigned project found)');
        }
      }

      if (!Object.prototype.hasOwnProperty.call(tree.projects, project_id)) {
        throw new Error(`unknown project '${project_id}'`);
      }
      const proj = tree.projects[project_id];
      if (!proj || proj.project_id !== project_id) {
        throw new Error(`project record mismatch for '${project_id}'`);
      }
      if (!t.canAccessProject(tree, actor, project_id)) {
        throw new Error(`access denied for project '${project_id}'`);
      }
      const projRoot = typeof proj.canonical_root === 'string' ? proj.canonical_root.trim() : '';
      if (!projRoot || !isAbsolute(projRoot)) {
        throw new Error(`project '${project_id}' lacks a valid absolute canonical_root`);
      }
      const loaded = loadProject(projRoot);
      if (loaded.registry.project.project_id !== project_id) {
        throw new Error(`registry project_id mismatch for '${project_id}'`);
      }

      const result = reportOutcome(projRoot, taskId, kind, {
        source: actor.kind === 'model' ? 'devin' : 'human',
        treeRoot: ROOT,
        token,
      });
      const tool_requests = [];
      if (flag('--request-tool')) tool_requests.push({ tool_id: flag('--request-tool') });
      if (has('--new-tool')) tool_requests.push({ capability: flag('--cap'), note: flag('--note') || '' });
      let comment = null;
      if (flag('--comment') || flag('--question') || tool_requests.length) {
        comment = C.addComment(tree, ROOT, token, {
          project_id, task_id: taskId,
          text: flag('--comment') || '',
          questions: flag('--question') ? [flag('--question')] : [],
          tool_requests,
        });
      }
      // Mint REAL locker requests for each tool ask so they route to the
      // project's admin queue (not just comment metadata).
      const minted = [];
      for (const r of tool_requests) {
        minted.push(L.requestTool(tree, ROOT, token, {
          tool_id: r.tool_id || null, capability: r.capability || null,
          project_id, note: r.note || '', comment: flag('--comment') || '',
        }));
      }
      return { task: result.task, event: result.event, comment, requests: minted };
    });
    out(outcome);
    break;
  }
  case 'changelog': {
    // qtr changelog view|download|retention|sweep -u u -p pw
    const CL = await import('./src/qtr-changelog.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const sub = args[0];
    if (sub === 'view' || !sub) {
      // --self: subject-access lane - only entries where you're actor/target;
      // your own restricted records show in full to you
      out(CL.readChangelog(tree, ROOT, token, {
        limit: Number(flag('--limit') || 200), lane: has('--self') ? 'self' : 'org',
      }));
    } else if (sub === 'download') {
      out(CL.downloadChangelog(tree, ROOT, token,
        args[1] || fail('usage: qtr changelog download <out.json>')));
    } else if (sub === 'retention') {
      out(CL.setRetention(tree, ROOT, token, {
        sensitive_class: flag('--class') || fail('--class required (employee-records|security|administration|telemetry)'),
        days: Number(flag('--days') || fail('--days required')),
      }));
    } else if (sub === 'sweep') {
      out(CL.sweepRetention(tree, ROOT, token, {}));
    } else fail('usage: qtr changelog <view|download|retention|sweep>');
    break;
  }
  case 'perf': {
    // qtr perf report <user>|team|comment <user> --text "..." -u u -p pw
    const P = await import('./src/qtr-performance.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const sub = args[0];
    if (sub === 'report') {
      out(P.userReport(tree, ROOT, token, { user_id: args[1] || fail('usage: qtr perf report <user>') }));
    } else if (sub === 'team') {
      out(P.teamReport(tree, ROOT, token, {}));
    } else if (sub === 'comment') {
      out(P.addManagerComment(tree, ROOT, token, {
        user_id: args[1] || fail('usage: qtr perf comment <user> --text "..."'),
        text: flag('--text') || fail('--text required'),
      }));
    } else if (sub === 'heartbeat-policy') {
      // master/owner: enable liveness collection with an expected cadence
      out(P.setHeartbeatPolicy(tree, ROOT, token, {
        enabled: has('--on'), expected_ms: flag('--expected-ms') ? +flag('--expected-ms') : undefined,
      }));
    } else fail('usage: qtr perf <report <user>|team|comment <user> --text s|heartbeat-policy --on|--off>');
    break;
  }
  case 'heartbeat': {
    // qtr heartbeat <project> [--task t] -u u -p pw - opt-in liveness ping
    const P = await import('./src/qtr-performance.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    out(P.heartbeat(tree, ROOT, token, {
      project_id: args[0] || fail('usage: qtr heartbeat <project> [--task t]'),
      task_id: flag('--task') || null,
    }));
    break;
  }
  case 'spend': {
    // qtr spend set|add|report --project <id> -u u -p pw
    const S = await import('./src/qtr-spend.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const sub = args[0];
    const project_id = flag('--project') || fail('--project required');
    if (sub === 'set') {
      const per = flag('--deliverable-cap') // "dl-a:100,dl-b:50"
        ? Object.fromEntries(flag('--deliverable-cap').split(',').map((kv) => kv.split(':').map((x) => x.trim())))
        : {};
      out(S.setBudget(tree, ROOT, token, {
        project_id, currency: flag('--currency') || 'USD',
        total: flag('--total') ? Number(flag('--total')) : null,
        per_deliverable: per,
        time_cap_ms: flag('--time-cap-ms') ? Number(flag('--time-cap-ms')) : null,
        tool_cap_units: flag('--tool-cap') ? Number(flag('--tool-cap')) : null,
      }));
    } else if (sub === 'add') {
      // qtr spend add --project a --currency 12.50 | --tool shell --units 3 | --time-ms 3600000 [--deliverable dl-a]
      out(S.recordSpend(tree, ROOT, token, {
        project_id, deliverable: flag('--deliverable') || null,
        kind: flag('--currency') ? 'currency' : flag('--tool') ? 'tool' : flag('--time-ms') ? 'time' : fail('needs --currency|--tool|--time-ms'),
        amount: flag('--currency') ? Number(flag('--currency')) : null,
        tool_id: flag('--tool') || null,
        units: flag('--units') ? Number(flag('--units')) : null,
        ms: flag('--time-ms') ? Number(flag('--time-ms')) : null,
        note: flag('--note') || '',
      }));
    } else if (sub === 'report') {
      out(S.spendReport(tree, ROOT, token, { project_id }));
    } else fail('usage: qtr spend <set|add|report> --project <id>');
    break;
  }
  case 'plan': {
    // qtr plan scan <dir> | qtr plan submit <dir> --project <id> --summary "..." -u u -p pw
    const P = await import('./src/qtr-plan.mjs');
    const sub = args[0];
    const dir = args[1] ? resolve(args[1]) : fail('usage: qtr plan <scan|submit|intake> <dir> [--backend <url> --model <m>]');
    if (sub === 'intake') {
      const { prepareIntake, intakeMessage, askLocal, reviewIntake } = await import('./src/qtr-intake.mjs');
      const packet = prepareIntake(dir);
      if (has('--ask-local') && has('--reply')) fail('Choose either --ask-local or --reply');
      if (!has('--ask-local') && !has('--reply')) { console.log(intakeMessage(packet)); break; }
      const result = has('--ask-local') ? await askLocal(packet) : reviewIntake(packet, (await import('node:fs')).readFileSync(resolve(flag('--reply') || fail('--reply requires a file')), 'utf8'));
      if (prepareIntake(dir).fingerprint !== packet.fingerprint) fail('Sources changed. Prepare the intake again.');
      out(result); break;
    }
    // deterministic by default; --backend/--model or QUITTARY_PLAN_BACKEND/
    // QUITTARY_PLAN_MODEL plug in a chat-completions-compatible endpoint
    const pOpts = { project_id: flag('--project') || basename(dir),
                    backend: flag('--backend'), model: flag('--model'),
                    exclude: flag('--exclude') ? flag('--exclude').split(',').map((s) => s.trim()).filter(Boolean) : [] };
    if (sub === 'scan' || sub === 'draft') {
      out(await P.planDraftAuto(dir, pOpts));
    } else if (sub === 'submit') {
      // the analyzer proposes; submitScopeChange (admin+) carries it into
      // the governed queue for a human to sign
      const CR = await import('./src/qtr-scopecr.mjs');
      const t = await treeModules();
      const tree = t.loadTree(ROOT);
      const token = await authenticateUser(tree, ROOT);
      const { draft } = await P.planDraftAuto(dir, pOpts);
      out(CR.submitScopeChange(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        summary: flag('--summary') || `intake plan: ${draft.deliverables.length} deliverables (${draft.basis.code_files} code files, ~${draft.basis.total_loc} loc)`,
        deliverables: draft.deliverables,
        docs: [{ name: 'plan-draft.json', text: JSON.stringify(draft, null, 2) }],
      }));
    } else fail('usage: qtr plan <scan|submit|intake> <dir>');
    break;
  }
  case 'verify-suspect': {
    // qtr verify-suspect <file> - forensic check: decode any surviving
    // recipient mark, then mark-free similarity vs the delivery registry
    const M = await import('./src/qtr-mark.mjs');
    const { readFileSync } = await import('node:fs');
    const file = args[0] ? resolve(args[0]) : fail('usage: qtr verify-suspect <file>');
    out(M.verifySuspect(ROOT, readFileSync(file, 'utf8')));
    break;
  }
  case 'run': {
    // qtr run <project> [-u u -p pw] [--watch --interval ms --passes n --idle n]
    const R = await import('./src/qtr-run.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const project_id = args[0] || fail('usage: qtr run <project> [--watch] -u u -p pw');
    if (has('--watch')) {
      out(await R.runWatch(tree, ROOT, token, {
        project_id,
        intervalMs: flag('--interval') ? +flag('--interval') : undefined,
        maxPasses: flag('--passes') ? +flag('--passes') : undefined,
        maxIdle: flag('--idle') ? +flag('--idle') : undefined,
      }));
    } else {
      out(R.runPass(tree, ROOT, token, { project_id }));
    }
    break;
  }
  case 'scope': {
    // qtr scope policy|deliverables --project <id> -u u -p pw
    const R = await import('./src/qtr-run.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const sub = args[0];
    if (sub === 'policy') {
      out(R.setRunPolicy(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        mode: flag('--mode') || fail('--mode required (barrier|auto|auto-skip)'),
        skip: flag('--skip') ? flag('--skip').split(',') : [],
      }));
    } else if (sub === 'deliverables') {
      // qtr scope deliverables --project <id> --file <deliverables.json>
      const { readFileSync } = await import('node:fs');
      const file = flag('--file') || fail('--file <deliverables.json> required');
      out(R.setDeliverables(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        deliverables: JSON.parse(readFileSync(resolve(file), 'utf8')),
      }));
    } else if (sub === 'request' || sub === 'requests' || sub === 'decide' || sub === 'eval-clear') {
      // governed scope-change workflow
      const CR = await import('./src/qtr-scopecr.mjs');
      const project_id = flag('--project') || fail('--project required');
      if (sub === 'request') {
        const { readFileSync } = await import('node:fs');
        out(CR.submitScopeChange(tree, ROOT, token, {
          project_id,
          summary: flag('--summary') || fail('--summary required'),
          deliverables: flag('--deliverables') ? JSON.parse(readFileSync(resolve(flag('--deliverables')), 'utf8')) : null,
          run_policy: flag('--policy') ? JSON.parse(readFileSync(resolve(flag('--policy')), 'utf8')) : null,
          docs: flag('--doc') ? [{ name: flag('--doc'), text: readFileSync(resolve(flag('--doc')), 'utf8') }] : [],
        }));
      } else if (sub === 'requests') {
        out({ requests: CR.listScopeRequests(tree, ROOT, token, { project_id }) });
      } else if (sub === 'decide') {
        out(CR.decideScopeChange(tree, ROOT, token, {
          project_id, request_id: args[1] || fail('usage: qtr scope decide <request_id> --approve|--refuse'),
          approve: has('--approve'), reason: flag('--reason') || '',
        }));
      } else {
        out(CR.clearReeval(tree, ROOT, token, {
          project_id, task_id: args[1] || fail('usage: qtr scope eval-clear <task_id>'),
        }));
      }
    } else fail('usage: qtr scope <policy|deliverables|request|requests|decide|eval-clear> --project <id>');
    break;
  }
  case 'demo': run('scripts/demo-loop.mjs', args); break;
  case 'serve': run('src/qtr-serve.mjs', args); break;
  case 'launch': run('src/qtr-launch.mjs', args); break;
  case 'receive': {
    // Use the same standalone receiver; importing it returns only a success flag.
    process.argv.splice(2, 1);
    const { restoredWorkingTraveler } = await import('./dist/qtr-receive.mjs');
    if (restoredWorkingTraveler) reportEvent('traveler-restored');
    break;
  }
  case 'sink': run('dist/qtr-sink.mjs', args); break;
  case 'verify': run('dist/qtr-verify.mjs', args); break;
  case 'probe': run('dist/qtr-probe.mjs', args); break;
  case 'test': {
    const r = spawnSync(process.execPath, ['--test', 'tests/*.test.mjs'], { stdio: 'inherit', cwd: ROOT });
    process.exit(r.status ?? 1);
  }

  case 'status': {
    const { buildStatus } = await import('./src/qtr-serve.mjs');
    const s = buildStatus(ROOT);
    out({
      next: s.next, audit_ok: s.audit_ok,
      tasks: s.tasks, threads: s.threads,
      tree: s.tree ? { users: s.tree.users.length, projects: s.tree.projects } : null,
    });
    break;
  }

  case 'checkout': {
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const projectId = args[0];
    if (!projectId) fail('usage: qtr checkout <project_id> -u <user> -p <pw> [--totp c] [--checkout-totp c] [--ttl <ms>]');
    const ttl = flag('--ttl') ? Number(flag('--ttl')) : undefined;
    // --totp signs in; a project that requires 2FA wants a second, fresh code.
    out(t.checkout(tree, ROOT, token, projectId, {
      ...(ttl ? { ttlMs: ttl } : {}), second_factor: flag('--checkout-totp') || undefined,
    }));
    break;
  }

  case 'checkin': {
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = args[0];
    if (!token) fail('usage: qtr checkin <checkout_token> [--note <text>]');
    out(t.checkin(tree, ROOT, token, { note: flag('--note') }));
    break;
  }

  case 'export': {
    const { writeBundle } = await import('./src/qtr-bundle.mjs');
    const outPath = args[0];
    if (!outPath) fail('usage: qtr export <out.qtb.json> [--content] [--files a,b] [--exclude a,b]');
    out(writeBundle(ROOT, resolve(outPath), {
      includeContent: has('--content'), keyPass: flag('--key-pass'),
      manifestPaths: flag('--files') ? flag('--files').split(',').map((s) => s.trim()).filter(Boolean) : null,
      excludePaths: flag('--exclude') ? flag('--exclude').split(',').map((s) => s.trim()).filter(Boolean) : null,
    }));
    break;
  }

  case 'intent': {
    const { saveIntent } = await import('./src/qtr-continuity.mjs');
    const memory = saveIntent(ROOT, await projectId(), fieldsFrom(['objective', 'constraints']));
    out({ objective: memory.objective, constraints: memory.constraints, agent_brief: 'state/CONTINUE.md' });
    break;
  }

  case 'checkpoint': {
    const { checkpoint } = await import('./src/qtr-continuity.mjs');
    const memory = checkpoint(ROOT, await projectId(), fieldsFrom([
      'summary', 'next', 'decision', 'reason', 'supersedes', 'failed', 'blocker', 'evidence', 'files', 'environment',
    ]));
    out({ checkpoint: memory.history.at(-1), agent_brief: 'state/CONTINUE.md' });
    reportEvent('checkpoint-saved');
    break;
  }

  case 'resume': {
    const { readContinuity, localBrief } = await import('./src/qtr-continuity.mjs');
    const { loadRegistry } = await import('./src/qtr-identity.mjs');
    const registryPath = join(ROOT, 'state', 'registry.json');
    const id = await projectId();
    const registry = existsSync(registryPath) ? loadRegistry(registryPath) : null;
    const memory = readContinuity(ROOT, id);
    const brief = localBrief(ROOT, memory, registry);
    if (has('--json')) out({ memory, brief });
    else console.log(brief);
    break;
  }

  case 'travel': {
    const usage = 'usage: qtr travel <out.qtb.json> [--key-pass <pw>] [--context-only] [--encrypt]';
    if (!args[0] || !/\.qtb\.json$/i.test(args[0])) fail(usage);
    // A mistyped flag must not fall through to an unencrypted export.
    let contextOnly = false, encrypt = false, keyPass = null;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--context-only') contextOnly = true;
      else if (args[i] === '--encrypt') encrypt = true;
      else if (args[i] === '--key-pass' && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) keyPass = args[++i];
      else fail(`unknown option '${args[i]}' - ${usage}`);
    }
    const passphrase = process.env.QUITTARY_TRAVEL_PASSPHRASE;
    if (encrypt && (!passphrase || passphrase.length < 12))
      fail('set QUITTARY_TRAVEL_PASSPHRASE (12 or more characters) to use --encrypt');
    const bundlePath = resolve(args[0]);
    const pubPath = `${bundlePath}.pem`;
    for (const p of [bundlePath, pubPath])
      if (existsSync(p)) fail(`refusing to overwrite ${p}`);
    const { exportBundle } = await import('./src/qtr-bundle.mjs');
    const { text, findings, bundle } = exportBundle(ROOT, { working: true, contextOnly, keyPass });
    if (findings.length) fail(`refusing to export: ${findings.join('; ')}`);
    const { lockTraveler } = await import('./src/qtr-travel-lock.mjs');
    const written = encrypt ? lockTraveler(text, passphrase) : text;
    mkdirSync(dirname(bundlePath), { recursive: true });
    writeFileSync(bundlePath, written, { flag: 'wx' });
    writeFileSync(pubPath, bundle.signer.public_pem, { flag: 'wx' });
    out({ bundle: bundlePath, signer_pub: pubPath, key_id: bundle.signer.key_id, encrypted: encrypt,
      ...(contextOnly ? { context_only: true, note: 'project files not included - transfer them separately' } : {}) });
    reportEvent('traveler-created');
    break;
  }

  case 'analytics': {
    const { analyticsCommand } = await import('./src/qtr-analytics.mjs');
    await analyticsCommand(args);
    break;
  }
  case 'mcp': {
    const { serveCatalog, toolCatalog, serveMcp, serveTools } = await import('./src/qtr-mcp.mjs');
    if (!args.length) { await serveCatalog(); break; }
    if (args.length === 1 && args[0] === '--list-tools') { out(toolCatalog()); break; }
    if (args.length === 2 && args[0] === '--dashboard' && /^[1-9]\d{0,4}$/.test(args[1]) && Number(args[1]) <= 65535) {
      const { serveDashboardMcp } = await import('./src/qtr-mcp-client.mjs');
      await serveDashboardMcp(Number(args[1]));
      break;
    }
    const usage = 'usage: qtr mcp [--list-tools | --dashboard <port> | --project <absolute-folder> | --intake <absolute-folder> [--approved-baseline <sha256>]]';
    const [mode, folder, option, approved] = args;
    const project = mode === '--project' && args.length === 2;
    const intake = mode === '--intake'
      && (args.length === 2 || (args.length === 4 && option === '--approved-baseline' && /^[a-f0-9]{64}$/.test(approved)));
    if ((!project && !intake) || !isAbsolute(folder)) fail(usage);
    if (project) await serveMcp(folder);
    else {
      const { openIntake } = await import('./src/qtr-assessment.mjs');
      await serveTools(openIntake(folder, approved));
    }
    break;
  }

  case 'baseline': {
    // The owner's own look at a proposal before authorizing it. Writes nothing.
    const [sub, folder, file] = args;
    if (args.length !== 3 || sub !== 'preview' || !isAbsolute(folder))
      fail('usage: qtr baseline preview <absolute-folder> <request.json>');
    const { lstatSync, readFileSync } = await import('node:fs');
    const info = lstatSync(resolve(file), { throwIfNoEntry: false });
    if (!info?.isFile() || info.nlink !== 1 || info.size > 64 * 1024) fail('the request must be a plain JSON file of at most 64 KiB');
    let request;
    try { request = JSON.parse(readFileSync(resolve(file), 'utf8').replace(/^\uFEFF/, '')); } catch { fail('the request file is not JSON'); }
    const { openIntake } = await import('./src/qtr-assessment.mjs');
    const result = openIntake(folder).call('quittary_propose_baseline', request);
    const payload = JSON.parse(result.content[0].text);
    if (result.isError) fail(payload.error);
    out(payload);
    break;
  }

  case 'hook': {
    const { runHook } = await import('./src/qtr-hook.mjs');
    const result = await runHook(process.stdin, process.cwd(), args.includes('--capture-draft'));
    if (result) out(result);
    break;
  }

  case 'activate': {
    // qtr activate qtl_xxxxxxxx-xxxxxxxx-xxxxxxxx
    // Records the purchase serial on this tree; every grant minted afterwards
    // carries it. Offline records it unverified (attribution, not DRM).
    const { activatePurchase } = await import('./src/qtr-license.mjs');
    if (!args[0]) fail('usage: qtr activate qtl_xxxxxxxx-xxxxxxxx-xxxxxxxx');
    out(await activatePurchase(ROOT, args[0], { registry: flag('--registry') || 'https://quittary.dev' }));
    break;
  }

  case 'reverify': {
    // Re-check the stored subscription serial - an explicit network call.
    const { reverifySubscription } = await import('./src/qtr-license.mjs');
    out(await reverifySubscription(ROOT, { registry: flag('--registry') || 'https://quittary.dev' }));
    break;
  }

  case 'backup': {
    // qtr backup <outfile> -p <passphrase>
    const { createBackup } = await import('./src/qtr-backup.mjs');
    const outfile = args[0];
    const pw = flag('-p') || flag('--password') || process.env.QUITTARY_KEY_PASSPHRASE;
    if (!outfile || !pw) fail('usage: qtr backup <outfile> -p <passphrase>');
    const b = createBackup(ROOT, pw);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(resolve(outfile), JSON.stringify(b, null, 2) + '\n', 'utf8');
    out({ wrote: resolve(outfile), files: b.file_count });
    break;
  }

  case 'restore': {
    // qtr restore <backup-file> -p <passphrase> [--to <dir>]
    const { restoreBackup } = await import('./src/qtr-backup.mjs');
    const infile = args[0];
    const pw = flag('-p') || flag('--password') || process.env.QUITTARY_KEY_PASSPHRASE;
    if (!infile || !pw) fail('usage: qtr restore <backup-file> -p <passphrase> [--to <dir>]');
    const { readFileSync } = await import('node:fs');
    const dest = flag('--to') ? resolve(flag('--to')) : ROOT;
    out(restoreBackup(JSON.parse(readFileSync(resolve(infile), 'utf8')), dest, pw));
    break;
  }

  case 'grant': {
    const { issueGrant } = await import('./src/qtr-license.mjs');
    const { loadLicensorKeys } = await import('./src/qtr-scope.mjs');
    const { loadRegistry } = await import('./src/qtr-identity.mjs');
    const licenseeId = args[0];
    if (!licenseeId) fail('usage: qtr grant <licensee-id> [--rights a,b] [--ttl <ms>] [--delivery-pub <pem>] [--key-pass <pw>]');
    const reg = loadRegistry(join(ROOT, 'state', 'registry.json'));
    const { privatePem, key_id } = loadLicensorKeys(ROOT, reg.project.project_id, { passphrase: flag('--key-pass') });
    const { readFileSync } = await import('node:fs');
    const registryUrl = flag('--registry');
    const grant = issueGrant({ privatePem, key_id }, {
      project_id: reg.project.project_id,
      licensee: {
        id: licenseeId,
        delivery_pubkey: flag('--delivery-pub')
          ? readFileSync(resolve(flag('--delivery-pub')), 'utf8') : undefined,
        holder_pubkey: flag('--holder-pub')
          ? readFileSync(resolve(flag('--holder-pub')), 'utf8') : undefined,
      },
      rights: flag('--rights') ? flag('--rights').split(',') : undefined,
      ttl_ms: flag('--ttl') ? Number(flag('--ttl')) : undefined,
      registry_url: registryUrl,
    });
    if (registryUrl) {
      try {
        const res = await fetch(`${registryUrl.replace(/\/$/, '')}/grant`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(grant),
        });
        const r = await res.json();
        // Sibling field in the OUTPUT - never onto the signed grant
        // object (any added field invalidates verifyGrantSignature).
        if (!res.ok) fail(`registry refused grant: ${r.reason || res.status}`);
        out({ grant, registry: r });
      } catch (e) { fail(`registry publish failed: ${e.message}`); }
    } else {
      out({ grant });
    }
    break;
  }

  case 'send': {
    // The productized transfer: mint a grant, embed (and optionally seal)
    // it in a signed bundle, and emit everything the receiver needs -
    // bundle + signer pubkey + exact pin instructions.
    const { exportBundle } = await import('./src/qtr-bundle.mjs');
    const { issueGrant } = await import('./src/qtr-license.mjs');
    const { loadLicensorKeys } = await import('./src/qtr-scope.mjs');
    const { loadRegistry } = await import('./src/qtr-identity.mjs');
    const { readFileSync } = await import('node:fs');
    const outdir = args[0];
    const licensee = flag('--licensee');
    if (!outdir || !licensee)
      fail('usage: qtr send <outdir> --licensee <id> [--content] [--files a,b] [--exclude a,b] [--delivery-pub <pem>] [--ttl <ms>] [--rights a,b] [--key-pass <pw>]');
    const reg = loadRegistry(join(ROOT, 'state', 'registry.json'));
    const { privatePem, publicPem, key_id } = loadLicensorKeys(ROOT, reg.project.project_id, { passphrase: flag('--key-pass') });
    const registryUrl = flag('--registry');
    const grant = issueGrant({ privatePem, key_id }, {
      project_id: reg.project.project_id,
      licensee: {
        id: licensee,
        delivery_pubkey: flag('--delivery-pub')
          ? readFileSync(resolve(flag('--delivery-pub')), 'utf8') : undefined,
        holder_pubkey: flag('--holder-pub')
          ? readFileSync(resolve(flag('--holder-pub')), 'utf8') : undefined,
      },
      rights: flag('--rights') ? flag('--rights').split(',') : undefined,
      ttl_ms: flag('--ttl') ? Number(flag('--ttl')) : undefined,
      registry_url: registryUrl,
    });
    const { bundle, findings } = exportBundle(ROOT, {
      includeContent: has('--content'), license: grant, keyPass: flag('--key-pass'),
      manifestPaths: flag('--files') ? flag('--files').split(',').map((s) => s.trim()).filter(Boolean) : null,
      excludePaths: flag('--exclude') ? flag('--exclude').split(',').map((s) => s.trim()).filter(Boolean) : null,
    });
    if (findings.length) fail(`refusing to send: ${findings.join('; ')}`);
    // Publish AFTER the export passes - a published grant whose bundle
    // never ships strands enforcement. When --registry was requested, a
    // failed publish is fatal: the sender asked for enforcement.
    let registry = null;
    if (registryUrl) {
      try {
        const res = await fetch(`${registryUrl.replace(/\/$/, '')}/grant`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(grant),
        });
        registry = { status: res.status, ...(await res.json()) };
        if (!res.ok) fail(`registry refused grant: ${registry.reason || res.status}`);
      } catch (e) { fail(`registry publish failed: ${e.message}`); }
    }
    const dir = resolve(outdir);
    mkdirSync(dir, { recursive: true });
    const bundlePath = join(dir, `${reg.project.project_id}.qtb.json`);
    writeFileSync(bundlePath, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
    const pubPath = join(dir, 'signer.pub.pem');
    writeFileSync(pubPath, publicPem, 'utf8');
    out({
      bundle: bundlePath, signer_pub: pubPath,
      grant: { serial: grant.serial, licensee: grant.licensee.id,
               rights: grant.rights, expires_at: grant.expires_at,
               sealed: Boolean(grant.licensee.delivery_pubkey && has('--content')),
               registry },
      registry_url: registryUrl,
      receiver_instructions:
        `node qtr-receive.mjs ${bundlePath} <target-dir> --pin ${key_id} ` +
        `--pubkey ${pubPath}  # then re-run with --confirm`,
    });
    break;
  }

  case 'anchor': {
    const { attestAnchor, recordAnchor, publishAnchor } = await import('./src/qtr-anchor.mjs');
    const { ensureProjectKeys } = await import('./src/qtr-scope.mjs');
    const { loadRegistry } = await import('./src/qtr-identity.mjs');
    const reg = loadRegistry(join(ROOT, 'state', 'registry.json'));
    const { privatePem, key_id } = ensureProjectKeys(ROOT, reg.project.project_id, { passphrase: flag('--key-pass') });
    const att = attestAnchor(ROOT, { project_id: reg.project.project_id, privatePem, key_id });
    recordAnchor(ROOT, att);
    const url = flag('--publish');
    if (url) {
      // --publish accepts a sink root (like send --registry) or a full
      // endpoint path; bare roots get the /anchor route appended.
      const endpoint = new URL(url).pathname === '/' ? url.replace(/\/$/, '') + '/anchor' : url;
      const pub = await publishAnchor(att, endpoint);
      out({ attestation: att, published: pub });
    } else {
      out({ attestation: att, published: null, note: 'pass --publish <url> to ship it externally' });
    }
    break;
  }

  case 'keys': {
    // Key management: --delivery mints a recipient delivery keypair,
    // --encrypt encrypts every plaintext key at rest, --release creates
    // the separate licensor keypair that signs bundles and grants.
    // Bare `qtr keys` lists status.
    const { generateDeliveryKeypair } = await import('./src/qtr-seal.mjs');
    const { encryptKeysDir, isEncryptedKey } = await import('./src/qtr-keys.mjs');
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = join(ROOT, 'state', 'keys');
    const pass = flag('--key-pass') || process.env.QUITTARY_KEY_PASSPHRASE || null;
    if (has('--holder')) {
      // Recipient-side: mint an Ed25519 holder identity for registry
      // registrations (x25519 delivery keys seal but cannot sign).
      const { generateKeyPairSync } = await import('node:crypto');
      const { writePrivateKey } = await import('./src/qtr-keys.mjs');
      const privPath = join(dir, 'holder.ed25519.pem');
      if (existsSync(privPath) && !has('--force'))
        fail('holder key exists - pass --force to rotate (breaks existing seat registrations)');
      const kp = generateKeyPairSync('ed25519');
      mkdirSync(dir, { recursive: true });
      writePrivateKey(privPath,
        kp.privateKey.export({ type: 'pkcs8', format: 'pem' }), { passphrase: pass });
      writeFileSync(join(dir, 'holder.ed25519.pub'), kp.publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');
      out({ private: privPath, public: join(dir, 'holder.ed25519.pub'),
            note: 'share ONLY the .pub - it goes in the grant as holder_pubkey; sign registrations with the .pem' });
      break;
    }
    if (has('--delivery')) {
      const { writePrivateKey } = await import('./src/qtr-keys.mjs');
      const privPath = join(dir, 'delivery.x25519.pem');
      if (existsSync(privPath) && !has('--force'))
        fail('delivery key exists - pass --force to rotate (existing sealed payloads will not open)');
      const kp = generateDeliveryKeypair();
      mkdirSync(dir, { recursive: true });
      writePrivateKey(privPath, kp.privatePem, { passphrase: pass });
      writeFileSync(join(dir, 'delivery.x25519.pub'), kp.publicPem, 'utf8');
      out({ private: privPath, public: join(dir, 'delivery.x25519.pub'),
            note: 'share ONLY the .pub - it goes in the grant as delivery_pubkey' });
      break;
    }
    if (has('--encrypt')) {
      if (!pass) fail('qtr keys --encrypt needs --key-pass <passphrase> or QUITTARY_KEY_PASSPHRASE');
      const done = encryptKeysDir(dir, pass);
      out({ encrypted: done,
            note: done.length
              ? 'signing now needs --key-pass or QUITTARY_KEY_PASSPHRASE; audit falls back to unsigned entries without it'
              : 'no plaintext private keys found' });
      break;
    }
    if (has('--release')) {
      // The release key IS the licensor identity - a plaintext one defeats
      // the point of separation. Passphrase required, no silent fallback.
      if (!pass) fail('qtr keys --release requires --key-pass or QUITTARY_KEY_PASSPHRASE - a plaintext licensor key is refused');
      const { ensureReleaseKeys } = await import('./src/qtr-scope.mjs');
      const { loadRegistry } = await import('./src/qtr-identity.mjs');
      const reg = loadRegistry(join(ROOT, 'state', 'registry.json'));
      const k = ensureReleaseKeys(ROOT, reg.project.project_id, { passphrase: pass });
      out({ release_key_id: k.key_id, path: k.privPath, encrypted: Boolean(pass),
            note: 'grant/send/export now sign with this licensor identity; audit still uses the dev key' });
      break;
    }
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.pem')) : [];
    out({
      keys: files.map((f) => ({
        file: f,
        encrypted: isEncryptedKey(readFileSync(join(dir, f), 'utf8')),
      })),
      note: 'qtr keys --delivery [--key-pass] | --encrypt --key-pass <pw> | --release [--key-pass <pw>]',
    });
    break;
  }

  default:
    if (cmd) console.error(`qtr: unknown command '${cmd}'\n`);
    console.log(`quittary CLI

  init [--admin <id> -p <pw>] | user <id> [-c clearance] [-p pw] | demo | serve | status | launch ...
  checkout <proj> -u <user> -p <pw> [--totp c] [--checkout-totp c] [--ttl ms] | checkin <token> [--note text]
  activate <serial> | reverify          record or re-check a purchase (optional for local use)
  intent --objective text [--constraints text] | checkpoint --summary text --next text [...]
  resume [--json] | travel <out.qtb.json> [--key-pass pw] [--context-only] [--encrypt]
  analytics [status|once|on|off]       optional usage reporting (off by default)
  mcp                                  stdio tool catalog; no project access
  mcp --list-tools                     print the catalog as JSON and exit
  mcp --dashboard <port>               request read-only access from the local dashboard
  mcp --project <absolute-folder>      read-only MCP over stdio (docs/mcp.md)
  mcp --intake <absolute-folder> [--approved-baseline <sha256>]  project intake over MCP
  baseline preview <absolute-folder> <request.json>  review a proposed first record
  hook [--capture-draft]               opt-in editor hook (docs/agent-hooks.md)
  export <out.qtb.json> [--content] [--files a,b] [--exclude a,b]
  grant <licensee-id> [--rights a,b] [--ttl ms] [--delivery-pub pem]
  send <outdir> --licensee <id> [--content] [--files a,b] [--exclude a,b] [--delivery-pub pem]
  receive <bundle> <dir> [--pin k --pubkey f] [--confirm]
  verify <dir> | probe <dir> | verify-suspect <file>  forensic leak check
  keys [--delivery | --encrypt --key-pass pw | --release --key-pass pw] | anchor [--publish url]
  sink [--port n] [--state dir] [--seed json]  holder registry + anchor store | test`);
    process.exit(cmd ? 1 : 0);
}
} catch (e) {
  // User-facing errors: strip the module prefix and stack - a typo'd flag
  // should read 'qtr: invalid credentials', not a Node internals dump.
  const m = String(e && e.message || e).replace(/^qtr(?:-[a-z]+)?:\s*/, '');
  console.error(`qtr: ${m}`);
  process.exit(1);
}
