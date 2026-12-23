#!/usr/bin/env node
// mun.mjs - the Muniment CLI. One entry point for the whole product:
//
//   node mun.mjs init                      seed registry + launcher + scope
//   node mun.mjs status                    what is happening / blocked / next
//   node mun.mjs serve                     dashboard at http://127.0.0.1:4173
//   node mun.mjs launch ...                master launcher (list|launch|pack|resume|suspect|adjudicate|scan)
//   node mun.mjs checkout <proj> -u <user> -p <pw> [--ttl <ms>]
//   node mun.mjs checkin <co_token>
//   node mun.mjs export <out.mnb.json> [--content]
//   node mun.mjs grant <licensee-id> [--rights a,b] [--ttl <ms>] [--delivery-pub <pem>]
//   node mun.mjs send <outdir> --licensee <id> [--content] [--delivery-pub <pem>]
//                                         grant + bundle + signer.pub.pem + pin instructions
//   node mun.mjs receive <bundle> <dir> [--pin k --pubkey f] [--confirm]
//   node mun.mjs verify <dir>              context integrity audit (imported copy)
//   node mun.mjs probe <dir>               workability probe (imported copy)
//   node mun.mjs anchor [--publish <url>]  sign + record (+ publish) chain-head attestation
//   node mun.mjs keys [--delivery | --encrypt --key-pass <pw> | --release --key-pass <pw>]
//   node mun.mjs sink [--port n] [--state dir] [--seed json]  licensing service (anchors+grants+holders)
//   node mun.mjs test                      run the full suite

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const [, , cmd, ...args] = process.argv;
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const has = (name) => args.includes(name);
const out = (v) => console.log(JSON.stringify(v, null, 2));
const fail = (m) => { console.error(`mun: ${m}`); process.exit(1); };

// Run a sibling tool with the same node; pass through its exit code.
function run(script, scriptArgs) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...scriptArgs], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

async function treeModules() {
  return await import('./src/mun-tree.mjs');
}

async function authenticateUser(tree, root) {
  const { authenticate } = await treeModules();
  const user = flag('-u') || flag('--user');
  const pw = flag('-p') || flag('--password');
  if (!user || !pw) fail('checkout needs -u <user> -p <password>');
  return authenticate(tree, root, { user_id: user, password: pw });
}

switch (cmd) {
  case 'init': {
    // Seed project state, then optionally create the admin tree so the
    // dashboard and checkout flow are usable immediately:
    //   mun init                       project files only
    //   mun init --admin <id> -p <pw>  also creates tree + admin user
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'init-state.mjs')], { stdio: 'inherit', cwd: ROOT });
    if (r.status !== 0) process.exit(r.status);
    const admin = flag('--admin');
    if (admin) {
      const pw = flag('-p') || flag('--password');
      if (!pw) fail('--admin needs -p <password>');
      const t = await treeModules();
      if (!existsSync(join(ROOT, 'state', 'tree.json'))) {
        t.saveTree(t.createTree({ adminId: admin, adminPassword: pw }), ROOT);
        console.log(`tree created - admin '${admin}'. Sign in on the dashboard or checkout with -u ${admin} -p <pw>`);
      } else {
        console.log('tree.json already exists - admin bootstrap skipped');
      }
    }
    break;
  }

  case 'user': {
    // mun user <id> [-c clearance] [-p password] - add a tree user
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const userId = args[0];
    if (!userId) fail('usage: mun user <id> [-c viewer|operator|admin] [-p <pw>]');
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
    if (!sub) fail('usage: mun tree <roster|users|projects|register|set-state|invite|redeem|rescind|grant|revoke|master|remove|assign|unassign|set-admin> ... [-u u -p pw]');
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
      // has no session yet. mun tree redeem <invite-token> -p <password>
      if (!uid) fail('usage: mun tree redeem <invite-token> -p <password> [--pubkey <pem-file>]');
      const pw = flag('-p') || flag('--password') || fail('-p <new password> required');
      const { readFileSync } = await import('node:fs');
      out(t.redeemInvite(tree, ROOT, uid, {
        password: pw,
        public_key: flag('--pubkey') ? readFileSync(resolve(flag('--pubkey')), 'utf8') : null,
      }));
      break;
    }
    const token = await authenticateUser(tree, ROOT);
    if (sub === 'projects') {
      // grouped collections: proposed/active/finished/canceled/archived
      out(t.listProjectsByLifecycle(tree, ROOT, token));
    } else if (sub === 'register') {
      // mun tree register <dir> [--id <project-id>] [--clearance <c>] [--status <line>]
      // CLI twin of the dashboard's /api/admin/enroll - the only way to
      // register a first project headless.
      const dir = uid ? resolve(uid) : fail('usage: mun tree register <dir> [--id <project-id>] [-u u -p pw]');
      const { verifySession, canDo, isTop } = await treeModules();
      const { user: actor } = verifySession(tree, token);
      if (!canDo(actor, 'create-project') && !isTop(actor))
        fail('create-project capability or owner clearance required');
      const { scanProjectFiles } = await import('./src/mun-files.mjs');
      const { appendAudit } = await import('./src/mun-audit.mjs');
      const { loadProjectSigningKey } = await import('./src/mun-scope.mjs');
      const p = t.registerTreeProject(tree, ROOT, {
        project_id: flag('--id') || dir.split(/[\\/]/).filter(Boolean).pop().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project',
        canonical_root: dir,
        required_clearance: flag('--clearance') || 'operator',
        description_ref: flag('--description') || null,
      });
      p.status_line = flag('--status') || null;
      p.files_manifest = scanProjectFiles(dir, { policy: p.content_policy });
      t.saveTree(tree, ROOT);
      appendAudit(join(ROOT, 'state', 'audit.jsonl'), {
        actor: actor.user_id, action: 'project-registered',
        target: p.project_id, signingKey: loadProjectSigningKey(ROOT),
      });
      out({ project_id: p.project_id, files: p.files_manifest.count });
    } else if (sub === 'set-state') {
      // mun tree set-state <project> --proposed|--active|--finished|--canceled|--archived
      const lc = ['proposed', 'active', 'finished', 'canceled', 'archived']
        .find((l) => has(`--${l}`)) || fail('needs --proposed|--active|--finished|--canceled|--archived');
      out(t.setLifecycle(tree, ROOT, token, {
        project_id: uid || fail('usage: mun tree set-state <project> --<state>'),
        lifecycle: lc,
      }));
    } else if (sub === 'invite') {
      if (!uid) fail('usage: mun tree invite <user-id> [-c clearance] [--projects a,b] [--kind human|model]');
      const inv = t.issueInvite(tree, ROOT, token, {
        user_id: uid, kind: flag('--kind') || 'human',
        clearance: flag('-c') || flag('--clearance') || 'viewer', projects: projs,
      });
      out({ invite: inv });
    } else if (sub === 'grant') {
      if (!uid) fail('usage: mun tree grant <user-id> --cap <cap> [--project <id>]');
      out(t.grantCap(tree, ROOT, token, {
        user_id: uid, cap: flag('--cap') || fail('--cap required'),
        scope: flag('--project') || '*',
      }));
    } else if (sub === 'revoke') {
      if (!uid) fail('usage: mun tree revoke <user-id> --cap <cap> [--project <id>]');
      out(t.revokeCap(tree, ROOT, token, {
        user_id: uid, cap: flag('--cap') || fail('--cap required'),
        scope: flag('--project') || '*',
      }));
    } else if (sub === 'rescind') {
      if (!uid) fail('usage: mun tree rescind <invite-token|user-id>');
      out(t.rescindInvite(tree, ROOT, token, uid));
    } else if (sub === 'master') {
      if (!uid) fail('usage: mun tree master <user-id> --acknowledge-master');
      out(t.grantMaster(tree, ROOT, token, {
        user_id: uid, acknowledge_master: has('--acknowledge-master'),
      }));
    } else if (sub === 'remove') {
      if (!uid) fail('usage: mun tree remove <user-id>');
      out(t.removeUser(tree, ROOT, token, { user_id: uid }));
    } else if (sub === 'assign') {
      if (!uid) fail('usage: mun tree assign <user-id> --project <id>');
      out(t.assignProject(tree, ROOT, token, {
        user_id: uid, project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'unassign') {
      if (!uid) fail('usage: mun tree unassign <user-id> --project <id>');
      out(t.unassignProject(tree, ROOT, token, {
        user_id: uid, project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'set-admin') {
      if (!uid || !projs.length) fail('usage: mun tree set-admin <user-id> --projects a,b');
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
      const { appendAudit } = await import('./src/mun-audit.mjs');
      const { loadProjectSigningKey } = await import('./src/mun-scope.mjs');
      appendAudit(join(ROOT, 'state', 'audit.jsonl'), {
        actor: actor.user_id, action: 'set-admin',
        target: `${uid}:[${projs.join(',')}]`, signingKey: loadProjectSigningKey(ROOT),
      });
      out({ user_id: uid, clearance: 'admin', admin_scope: projs });
    } else fail(`unknown tree subcommand '${sub}'`);
    break;
  }
  case 'locker': {
    // mun locker list|declare|approve|request|decide|checkout|return -u u -p pw
    const L = await import('./src/mun-locker-gov.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const sub = args[0];
    const token = await authenticateUser(tree, ROOT);
    if (sub === 'list' || sub === 'ls') {
      out(L.listLocker(tree, ROOT, token, { project_id: flag('--project') || null }));
    } else if (sub === 'declare') {
      // mun locker declare <tool-id> --cap <capability> [--org] [--note str]
      out(L.declareLockerTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker declare <tool-id> --cap <capability> [--org]'),
        capability: flag('--cap') || fail('--cap required (one of: shell browser network-read network-write credentials payment deploy audio desktop)'),
        note: flag('--note') || '', org: has('--org'),
      }));
    } else if (sub === 'approve' || sub === 'refuse-tool') {
      // master/owner activates or refuses a pending org declaration
      out(L.decideLockerTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker approve|refuse-tool <tool-id>'),
        approve: sub === 'approve', reason: flag('--reason') || '',
      }));
    } else if (sub === 'request') {
      // mun locker request <tool-id> --project <id>  |  --new --cap <capability> --note str
      out(L.requestTool(tree, ROOT, token, {
        tool_id: has('--new') ? null : (args[1] || fail('usage: mun locker request <tool-id> --project <id> | --new --cap <c> --note <s>')),
        capability: flag('--cap'), project_id: flag('--project') || fail('--project required'),
        comment: flag('--comment') || '', note: flag('--note') || '',
      }));
    } else if (sub === 'decide') {
      // mun locker decide <request_id> --fulfill | --refuse [--reason s]
      out(L.decideToolRequest(tree, ROOT, token, {
        request_id: args[1] || fail('usage: mun locker decide <request_id> --fulfill|--refuse [--with-tool <id>]'),
        fulfill: has('--fulfill'), reason: flag('--reason') || '',
        with_tool: flag('--with-tool') || null,
      }));
    } else if (sub === 'checkout') {
      out(L.checkoutTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker checkout <tool-id> --project <id>'),
        project_id: flag('--project') || fail('--project required'),
      }));
    } else if (sub === 'return') {
      out(L.returnTool(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker return <tool-id>'),
      }));
    } else if (sub === 'seal') {
      // mun locker seal <tool-id> --text <s> | --file <f>   (owner / master for org tools)
      const M = await import('./src/mun-materialize.mjs');
      const text = flag('--text')
        || (flag('--file') ? (await import('node:fs')).readFileSync(resolve(flag('--file')), 'utf8')
          : fail('usage: mun locker seal <tool-id> --text <secret> | --file <path>'));
      out(M.sealMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker seal <tool-id> --text|--file'),
        plaintext: text,
      }));
    } else if (sub === 'register-key') {
      // mun locker register-key [--pub <path>] - publish your delivery pubkey to the tree
      const M = await import('./src/mun-materialize.mjs');
      const pubPath = flag('--pub') || join(ROOT, 'state', 'keys', 'delivery.x25519.pub');
      const { readFileSync } = await import('node:fs');
      out(M.registerDeliveryKey(tree, ROOT, token, { publicPem: readFileSync(pubPath, 'utf8') }));
    } else if (sub === 'materialize') {
      // the ceremony: hold the tool + 2FA + delivery key -> sealed grant
      const M = await import('./src/mun-materialize.mjs');
      out(M.materialize(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker materialize <tool-id> --project <id> --totp <code>'),
        project_id: flag('--project') || fail('--project required'),
        second_factor: flag('--totp') || fail('--totp required - materialization is a 2FA ceremony'),
        keyPass: flag('--key-pass'), ttlMs: flag('--ttl') ? +flag('--ttl') : undefined,
      }));
    } else if (sub === 'revoke') {
      const M = await import('./src/mun-materialize.mjs');
      out(M.revokeMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker revoke <tool-id> <grant-id> [--reason s]'),
        grant_id: args[2] || fail('grant id required'),
        reason: flag('--reason') || '',
      }));
    } else if (sub === 'grants') {
      const M = await import('./src/mun-materialize.mjs');
      out(M.materialGrants(tree, token, { tool_id: args[1] || null }));
    } else if (sub === 'open') {
      // mun locker open <tool-id> - decrypt your live grant's material locally
      const M = await import('./src/mun-materialize.mjs');
      out({ material: M.openGrantMaterial(tree, ROOT, token, {
        tool_id: args[1] || fail('usage: mun locker open <tool-id>'),
        keyPass: flag('--key-pass'),
      }) });
    } else fail('usage: mun locker <list|declare|approve|refuse-tool|request|decide|checkout|return|seal|register-key|materialize|revoke|grants|open>');
    break;
  }
  case 'comment': {
    // mun comment add|list|moderate|queue
    const C = await import('./src/mun-comments.mjs');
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
        comment_id: args[1] || fail('usage: mun comment moderate <comment_id> --project <id> --display|--edit <text>|--sensitive'),
        verdict: has('--display') ? 'display' : has('--edit') ? 'edit' : has('--sensitive') ? 'sensitive' : fail('needs --display|--edit|--sensitive'),
        edited_text: flag('--edit') || null,
      }));
    } else if (sub === 'queue') {
      out({ pending: C.moderationQueue(tree, ROOT, token) });
    } else fail('usage: mun comment <add|list|moderate|queue>');
    break;
  }
  case 'hand-in': {
    // mun hand-in <task_id> --completed|--blocked|--decision|--review|--failed
    //   [--comment t] [--question q] [--request-tool id | --new-tool --cap c --note n]
    const { reportOutcome } = await import('./src/mun-coordinator.mjs');
    const C = await import('./src/mun-comments.mjs');
    const L = await import('./src/mun-locker-gov.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const taskId = args[0] || fail('usage: mun hand-in <task_id> --completed|... -u u -p pw');
    const kind = ['completed', 'blocked', 'decision', 'review', 'failed']
      .find((k) => has(`--${k}`)) || fail('needs a terminal kind (--completed|--blocked|--decision|--review|--failed)');
    const token = await authenticateUser(tree, ROOT);
    const { user: actor } = t.verifySession(tree, token);
    const project_id = flag('--project') || Object.keys(tree.projects).find((p) => actor.assigned.includes(p))
      || fail('--project required (no assigned project found)');
    const projRoot = tree.projects[project_id]?.canonical_root || ROOT;
    const result = reportOutcome(projRoot, taskId, kind, { source: actor.kind === 'model' ? 'devin' : 'human' });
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
    out({ task: result.task, event: result.event, comment, requests: minted });
    break;
  }
  case 'changelog': {
    // mun changelog view|download|retention|sweep -u u -p pw
    const CL = await import('./src/mun-changelog.mjs');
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
        args[1] || fail('usage: mun changelog download <out.json>')));
    } else if (sub === 'retention') {
      out(CL.setRetention(tree, ROOT, token, {
        sensitive_class: flag('--class') || fail('--class required (employee-records|security|administration|telemetry)'),
        days: Number(flag('--days') || fail('--days required')),
      }));
    } else if (sub === 'sweep') {
      out(CL.sweepRetention(tree, ROOT, token, {}));
    } else fail('usage: mun changelog <view|download|retention|sweep>');
    break;
  }
  case 'perf': {
    // mun perf report <user>|team|comment <user> --text "..." -u u -p pw
    const P = await import('./src/mun-performance.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const sub = args[0];
    if (sub === 'report') {
      out(P.userReport(tree, ROOT, token, { user_id: args[1] || fail('usage: mun perf report <user>') }));
    } else if (sub === 'team') {
      out(P.teamReport(tree, ROOT, token, {}));
    } else if (sub === 'comment') {
      out(P.addManagerComment(tree, ROOT, token, {
        user_id: args[1] || fail('usage: mun perf comment <user> --text "..."'),
        text: flag('--text') || fail('--text required'),
      }));
    } else if (sub === 'heartbeat-policy') {
      // master/owner: enable liveness collection with an expected cadence
      out(P.setHeartbeatPolicy(tree, ROOT, token, {
        enabled: has('--on'), expected_ms: flag('--expected-ms') ? +flag('--expected-ms') : undefined,
      }));
    } else fail('usage: mun perf <report <user>|team|comment <user> --text s|heartbeat-policy --on|--off>');
    break;
  }
  case 'heartbeat': {
    // mun heartbeat <project> [--task t] -u u -p pw - opt-in liveness ping
    const P = await import('./src/mun-performance.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    out(P.heartbeat(tree, ROOT, token, {
      project_id: args[0] || fail('usage: mun heartbeat <project> [--task t]'),
      task_id: flag('--task') || null,
    }));
    break;
  }
  case 'spend': {
    // mun spend set|add|report --project <id> -u u -p pw
    const S = await import('./src/mun-spend.mjs');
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
      // mun spend add --project a --currency 12.50 | --tool shell --units 3 | --time-ms 3600000 [--deliverable dl-a]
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
    } else fail('usage: mun spend <set|add|report> --project <id>');
    break;
  }
  case 'plan': {
    // mun plan scan <dir> | mun plan submit <dir> --project <id> --summary "..." -u u -p pw
    const P = await import('./src/mun-plan.mjs');
    const sub = args[0];
    const dir = args[1] ? resolve(args[1]) : fail('usage: mun plan <scan|submit> <dir> [--backend <url> --model <m>]');
    // deterministic by default; --backend/--model or MUNIMENT_PLAN_BACKEND/
    // MUNIMENT_PLAN_MODEL plug in a chat-completions-compatible endpoint
    const pOpts = { project_id: flag('--project') || basename(dir),
                    backend: flag('--backend'), model: flag('--model'),
                    exclude: flag('--exclude') ? flag('--exclude').split(',').map((s) => s.trim()).filter(Boolean) : [] };
    if (sub === 'scan' || sub === 'draft') {
      out(await P.planDraftAuto(dir, pOpts));
    } else if (sub === 'submit') {
      // the analyzer proposes; submitScopeChange (admin+) carries it into
      // the governed queue for a human to sign
      const CR = await import('./src/mun-scopecr.mjs');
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
    } else fail('usage: mun plan <scan|submit> <dir>');
    break;
  }
  case 'verify-suspect': {
    // mun verify-suspect <file> - forensic check: decode any surviving
    // recipient mark, then mark-free similarity vs the delivery registry
    const M = await import('./src/mun-mark.mjs');
    const { readFileSync } = await import('node:fs');
    const file = args[0] ? resolve(args[0]) : fail('usage: mun verify-suspect <file>');
    out(M.verifySuspect(ROOT, readFileSync(file, 'utf8')));
    break;
  }
  case 'run': {
    // mun run <project> [-u u -p pw] [--watch --interval ms --passes n --idle n]
    const R = await import('./src/mun-run.mjs');
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = await authenticateUser(tree, ROOT);
    const project_id = args[0] || fail('usage: mun run <project> [--watch] -u u -p pw');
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
    // mun scope policy|deliverables --project <id> -u u -p pw
    const R = await import('./src/mun-run.mjs');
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
      // mun scope deliverables --project <id> --file <deliverables.json>
      const { readFileSync } = await import('node:fs');
      const file = flag('--file') || fail('--file <deliverables.json> required');
      out(R.setDeliverables(tree, ROOT, token, {
        project_id: flag('--project') || fail('--project required'),
        deliverables: JSON.parse(readFileSync(resolve(file), 'utf8')),
      }));
    } else if (sub === 'request' || sub === 'requests' || sub === 'decide' || sub === 'eval-clear') {
      // governed scope-change workflow
      const CR = await import('./src/mun-scopecr.mjs');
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
          project_id, request_id: args[1] || fail('usage: mun scope decide <request_id> --approve|--refuse'),
          approve: has('--approve'), reason: flag('--reason') || '',
        }));
      } else {
        out(CR.clearReeval(tree, ROOT, token, {
          project_id, task_id: args[1] || fail('usage: mun scope eval-clear <task_id>'),
        }));
      }
    } else fail('usage: mun scope <policy|deliverables|request|requests|decide|eval-clear> --project <id>');
    break;
  }
  case 'demo': run('scripts/demo-loop.mjs', args); break;
  case 'serve': run('src/mun-serve.mjs', args); break;
  case 'launch': run('src/mun-launch.mjs', args); break;
  case 'receive': run('dist/mun-receive.mjs', args); break;
  case 'sink': run('dist/mun-sink.mjs', args); break;
  case 'verify': run('dist/mun-verify.mjs', args); break;
  case 'probe': run('dist/mun-probe.mjs', args); break;
  case 'test': {
    const r = spawnSync(process.execPath, ['--test', 'tests/*.test.mjs'], { stdio: 'inherit', cwd: ROOT });
    process.exit(r.status ?? 1);
  }

  case 'status': {
    const { buildStatus } = await import('./src/mun-serve.mjs');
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
    if (!projectId) fail('usage: mun checkout <project_id> -u <user> -p <pw> [--ttl <ms>]');
    const ttl = flag('--ttl') ? Number(flag('--ttl')) : undefined;
    out(t.checkout(tree, ROOT, token, projectId, ttl ? { ttlMs: ttl } : {}));
    break;
  }

  case 'checkin': {
    const t = await treeModules();
    const tree = t.loadTree(ROOT);
    const token = args[0];
    if (!token) fail('usage: mun checkin <checkout_token>');
    out(t.checkin(tree, ROOT, token));
    break;
  }

  case 'export': {
    const { writeBundle } = await import('./src/mun-bundle.mjs');
    const outPath = args[0];
    if (!outPath) fail('usage: mun export <out.mnb.json> [--content] [--files a,b] [--exclude a,b]');
    out(writeBundle(ROOT, resolve(outPath), {
      includeContent: has('--content'), keyPass: flag('--key-pass'),
      manifestPaths: flag('--files') ? flag('--files').split(',').map((s) => s.trim()).filter(Boolean) : null,
      excludePaths: flag('--exclude') ? flag('--exclude').split(',').map((s) => s.trim()).filter(Boolean) : null,
    }));
    break;
  }

  case 'grant': {
    const { issueGrant } = await import('./src/mun-license.mjs');
    const { loadLicensorKeys } = await import('./src/mun-scope.mjs');
    const { loadRegistry } = await import('./src/mun-identity.mjs');
    const licenseeId = args[0];
    if (!licenseeId) fail('usage: mun grant <licensee-id> [--rights a,b] [--ttl <ms>] [--delivery-pub <pem>] [--key-pass <pw>]');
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
    const { exportBundle } = await import('./src/mun-bundle.mjs');
    const { issueGrant } = await import('./src/mun-license.mjs');
    const { loadLicensorKeys } = await import('./src/mun-scope.mjs');
    const { loadRegistry } = await import('./src/mun-identity.mjs');
    const { readFileSync } = await import('node:fs');
    const outdir = args[0];
    const licensee = flag('--licensee');
    if (!outdir || !licensee)
      fail('usage: mun send <outdir> --licensee <id> [--content] [--files a,b] [--exclude a,b] [--delivery-pub <pem>] [--ttl <ms>] [--rights a,b] [--key-pass <pw>]');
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
    const bundlePath = join(dir, `${reg.project.project_id}.mnb.json`);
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
        `node mun-receive.mjs ${bundlePath} <target-dir> --pin ${key_id} ` +
        `--pubkey ${pubPath}  # then re-run with --confirm`,
    });
    break;
  }

  case 'anchor': {
    const { attestAnchor, recordAnchor, publishAnchor } = await import('./src/mun-anchor.mjs');
    const { ensureProjectKeys } = await import('./src/mun-scope.mjs');
    const { loadRegistry } = await import('./src/mun-identity.mjs');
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
    // Bare `mun keys` lists status.
    const { generateDeliveryKeypair } = await import('./src/mun-seal.mjs');
    const { encryptKeysDir, isEncryptedKey } = await import('./src/mun-keys.mjs');
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = join(ROOT, 'state', 'keys');
    const pass = flag('--key-pass') || process.env.MUNIMENT_KEY_PASSPHRASE || null;
    if (has('--holder')) {
      // Recipient-side: mint an Ed25519 holder identity for registry
      // registrations (x25519 delivery keys seal but cannot sign).
      const { generateKeyPairSync } = await import('node:crypto');
      const { writePrivateKey } = await import('./src/mun-keys.mjs');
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
      const { writePrivateKey } = await import('./src/mun-keys.mjs');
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
      if (!pass) fail('mun keys --encrypt needs --key-pass <passphrase> or MUNIMENT_KEY_PASSPHRASE');
      const done = encryptKeysDir(dir, pass);
      out({ encrypted: done,
            note: done.length
              ? 'signing now needs --key-pass or MUNIMENT_KEY_PASSPHRASE; audit falls back to unsigned entries without it'
              : 'no plaintext private keys found' });
      break;
    }
    if (has('--release')) {
      // The release key IS the licensor identity - a plaintext one defeats
      // the point of separation. Passphrase required, no silent fallback.
      if (!pass) fail('mun keys --release requires --key-pass or MUNIMENT_KEY_PASSPHRASE - a plaintext licensor key is refused');
      const { ensureReleaseKeys } = await import('./src/mun-scope.mjs');
      const { loadRegistry } = await import('./src/mun-identity.mjs');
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
      note: 'mun keys --delivery [--key-pass] | --encrypt --key-pass <pw> | --release [--key-pass <pw>]',
    });
    break;
  }

  default:
    if (cmd) console.error(`mun: unknown command '${cmd}'\n`);
    console.log(`Muniment CLI

  init [--admin <id> -p <pw>] | user <id> [-c clearance] [-p pw] | demo | serve | status | launch ...
  checkout <proj> -u <user> -p <pw> [--ttl ms] | checkin <token>
  export <out.mnb.json> [--content] [--files a,b] [--exclude a,b]
  grant <licensee-id> [--rights a,b] [--ttl ms] [--delivery-pub pem]
  send <outdir> --licensee <id> [--content] [--files a,b] [--exclude a,b] [--delivery-pub pem]
  receive <bundle> <dir> [--pin k --pubkey f] [--confirm]
  verify <dir> | probe <dir> | verify-suspect <file>  forensic leak check
  keys [--delivery | --encrypt --key-pass pw | --release --key-pass pw] | anchor [--publish url]
  sink [--port n] [--state dir] [--seed json]  holder registry + anchor store | test`);
    process.exit(cmd ? 1 : 0);
}
