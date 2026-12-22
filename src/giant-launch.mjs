// giant-launch.mjs - master launcher CLI.
//   node src/giant-launch.mjs list
//   node src/giant-launch.mjs launch <project_id> <harness>
//   node src/giant-launch.mjs pack <project_id>        (print launch pack)
//   node src/giant-launch.mjs resume <thread_id>       (print resume pack)
//   node src/giant-launch.mjs suspect <thread_id> <reason...>
//   node src/giant-launch.mjs adjudicate <thread_id> restore|confirm-foreign

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  loadLauncher, launchThread, buildLaunchPack, buildResumePack,
  flagSuspect, adjudicate, masterView,
} from './giant-launcher.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const [, , cmd, ...args] = process.argv;
const launcher = loadLauncher(ROOT);

function out(v) { console.log(JSON.stringify(v, null, 2)); }

switch (cmd) {
  case 'list':
    out(masterView(launcher));
    break;
  case 'launch': {
    const [projectId, harness] = args;
    const t = launchThread(launcher, ROOT, projectId, harness);
    out({ launched: t.thread_id, state: t.state });
    break;
  }
  case 'pack':
    out(buildLaunchPack(launcher, args[0]));
    break;
  case 'resume':
    out(buildResumePack(launcher, args[0]));
    break;
  case 'suspect':
    out(flagSuspect(launcher, ROOT, args[0], args.slice(1)));
    break;
  case 'adjudicate':
    out(adjudicate(launcher, ROOT, args[0], args[1]));
    break;
  case 'scan': {
    const [threadId, file] = args;
    const { scanForForeign } = await import('./giant-launcher.mjs');
    out(scanForForeign(launcher, threadId, readFileSync(file, 'utf8')));
    break;
  }
  default:
    console.log('usage: list | launch <project> <harness> | pack <project> | resume <thread> | suspect <thread> <reason...> | adjudicate <thread> restore|confirm-foreign | scan <thread> <file>');
    process.exitCode = 1;
}
