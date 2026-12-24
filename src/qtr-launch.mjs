// qtr-launch.mjs - master launcher CLI.
//   node src/qtr-launch.mjs list
//   node src/qtr-launch.mjs launch <project_id> <harness>
//   node src/qtr-launch.mjs pack <project_id>        (print launch pack)
//   node src/qtr-launch.mjs resume <thread_id>       (print resume pack)
//   node src/qtr-launch.mjs suspect <thread_id> <reason...>
//   node src/qtr-launch.mjs adjudicate <thread_id> restore|confirm-foreign

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  loadLauncher, saveLauncher, launchThread, buildLaunchPack, buildResumePack,
  flagSuspect, adjudicate, masterView, registerProject,
} from './qtr-launcher.mjs';

function fail(message) {
  console.error(`qtr-launch: ${message}`);
  process.exit(1);
}

const ROOT = process.env.QTR_ROOT ? resolve(process.env.QTR_ROOT) : dirname(dirname(fileURLToPath(import.meta.url)));
const [, , cmd, ...args] = process.argv;
const launcher = loadLauncher(ROOT);

function out(v) { console.log(JSON.stringify(v, null, 2)); }

const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

async function cliAuth() {
  const treeRoot = flag('--tree') ? resolve(flag('--tree')) : null;
  const u = flag('-u');
  const pw = flag('-p');
  const tok = flag('--token');
  if (u && pw) {
    const { loadTree, authenticate } = await import('./qtr-tree.mjs');
    const dir = treeRoot || ROOT;
    const tree = loadTree(dir);
    const token = authenticate(tree, dir, { user_id: u, password: pw });
    return { treeRoot: dir, token };
  }
  if (tok) return { ...(treeRoot ? { treeRoot } : {}), token: tok };
  if (treeRoot) return { treeRoot };
  if (!existsSync(join(ROOT, 'state', 'tree.json'))) return { standaloneRoot: ROOT };
  return null;
}

switch (cmd) {
  case 'list':
    out(masterView(launcher));
    break;
  case 'register': {
    // qtr launch register <project-id> [--agents a,b] [--prompt "..."] [-u u -p pw]
    // Mints a launch manifest for a registered tree project - without it,
    // launch/pack/probe dead-end with 'no launch manifest'.
    const [projectId] = args;
    if (!projectId) fail('usage: qtr launch register <project-id> [--agents a,b] [--prompt "..."] [-u u -p pw]');
    const { loadTree, verifySession, authenticate, isTop, isAdminFor } = await import('./qtr-tree.mjs');
    const tree = loadTree(ROOT);
    const p = tree.projects[projectId];
    if (!p) fail(`unknown project '${projectId}'`);
    const u = flag('-u'), pw = flag('-p');
    if (u && pw) {
      const { user: actor } = verifySession(tree, authenticate(tree, ROOT, { user_id: u, password: pw }));
      if (!isTop(actor) && !isAdminFor(actor, projectId))
        fail('owner clearance or project admin required');
    }
    const agents = flag('--agents') ? flag('--agents').split(',').map((s) => s.trim()).filter(Boolean) : ['devin-local'];
    const manifest = registerProject(launcher, {
      project_id: p.project_id,
      name: p.project_id,
      canonical_root: p.canonical_root,
      approved_agents: agents,
      recognition: {
        identity_prompt: flag('--prompt') || `This thread belongs to ${p.project_id} (project_id: ${p.project_id}). Canonical root: ${p.canonical_root}. Confirm before acting.`,
        forbidden_markers: flag('--forbid') ? flag('--forbid').split(',').map((s) => s.trim()).filter(Boolean) : [],
      },
    });
    saveLauncher(launcher, ROOT);
    out(manifest);
    break;
  }
  case 'launch': {
    const [projectId, harness] = args;
    const t = launchThread(launcher, ROOT, projectId, harness, await cliAuth());
    out({ launched: t.thread_id, state: t.state, context_scope: t.context_scope });
    break;
  }
  case 'pack':
    out(buildLaunchPack(launcher, args[0], await cliAuth()));
    break;
  case 'resume':
    out(buildResumePack(launcher, args[0], await cliAuth()));
    break;
  case 'suspect':
    out(flagSuspect(launcher, ROOT, args[0], args.slice(1)));
    break;
  case 'adjudicate':
    out(adjudicate(launcher, ROOT, args[0], args[1]));
    break;
  case 'scan': {
    const [threadId, file] = args;
    const { scanForForeign } = await import('./qtr-launcher.mjs');
    out(scanForForeign(launcher, threadId, readFileSync(file, 'utf8')));
    break;
  }
  default:
    console.log('usage: list | register <project> [--agents a,b] | launch <project> <harness> | pack <project> | resume <thread> | suspect <thread> <reason...> | adjudicate <thread> restore|confirm-foreign | scan <thread> <file>');
    process.exitCode = 1;
}
