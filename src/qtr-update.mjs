import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, lstat, readFile, readdir, writeFile, realpath, rm, copyFile } from 'node:fs/promises';
import { homedir, devNull } from 'node:os';
import { basename, dirname, join, relative, isAbsolute, sep, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const current = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const registry = 'https://registry.npmjs.org/quittary';
const check = condition => { if (!condition) throw new Error('Update verification failed'); };
const digest = bytes => createHash('sha512').update(bytes).digest('base64');
const inside = (base, path) => { const r = relative(base, path); return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep); };

export function validateRelease(meta, version, installed = current) {
  check(typeof version === 'string' && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(version));
  const parts = installed.split('.').map(Number);
  const diff = version.split('.').map((v,i) => Number(v) - parts[i]).find(n => n !== 0);
  check(diff === undefined || diff > 0);
  check(meta.name === 'quittary' && meta.version === version && meta.dist?.tarball === `${registry}/-/quittary-${version}.tgz`);
  check(/^sha512-[A-Za-z0-9+/]{86}==$/.test(meta.dist.integrity) && meta.dist.attestations?.url?.startsWith('https://registry.npmjs.org/'));
  return meta.dist;
}

async function download(url, max) {
  const res = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000) });
  check(res.ok && Number(res.headers.get('content-length')) <= max);
  const chunks = []; let size = 0;
  for await (const buf of res.body) { size += buf.length; check(size <= max); chunks.push(buf); }
  return Buffer.concat(chunks);
}

// Never follow links out of the workspace or replace an existing backup.
async function snapshot(source, dest, hashes, prefix = '') {
  check((await lstat(source)).isDirectory());
  if (dest) await mkdir(dest, { mode: 0o700 });
  for (const entry of (await readdir(source)).sort()) {
    const path = join(source, entry), out = dest && join(dest, entry), key = join(prefix, entry);
    const st = await lstat(path);
    if (st.isDirectory()) await snapshot(path, out, hashes, key);
    else {
      check(st.isFile() && st.size <= 128 * 1024 * 1024);
      const data = await readFile(path);
      hashes.push([key, digest(data)]);
      if (out) await writeFile(out, data, { flag: 'wx', mode: 0o600 });
    }
  }
}

async function backup(root, dest) {
  const manifest = async (source, output) => {
    const hashes = [];
    for (const name of ['state', 'metrics']) {
      if (name === 'metrics' && !existsSync(join(source,name))) continue;
      await snapshot(join(source,name), output && join(output,name), hashes, name);
    }
    return JSON.stringify(hashes);
  };
  for (const name of ['tree.json','registry.json']) check((await lstat(join(root,'state',name))).isFile());
  await mkdir(dest, { mode: 0o700 });
  const expected = await manifest(root,dest);
  check(expected === await manifest(dest) && expected === await manifest(root));
}

async function installPackage(dir, tarball) {
  const bin = dirname(process.execPath);
  const npm = [
    join(bin,'node_modules/npm/bin/npm-cli.js'),
    resolve(bin,'../lib/node_modules/npm/bin/npm-cli.js'),
    resolve(bin,'../share/nodejs/npm/bin/npm-cli.js'),
  ].find(existsSync);
  check(npm);
  const archive = join(dir, 'quittary.tgz');
  await writeFile(archive,tarball,{ flag:'wx',mode:0o600 });
  const env = {
    PATH: bin,
    HOME: dir,
    USERPROFILE: dir,
    npm_config_cache: join(dir,'cache'),
    npm_config_userconfig: devNull,
    npm_config_globalconfig: join(dir,'empty.npmrc'),
  };
  if (process.platform === 'win32') {
    Object.assign(env, { SystemRoot:process.env.SystemRoot, APPDATA:dir, LOCALAPPDATA:dir, TEMP:dir, TMP:dir });
  }
  const args = [
    npm, 'install', '--prefix', dir,
    '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save', '--no-bin-links', '--update-notifier=false',
    archive,
  ];
  await run(process.execPath, args, {cwd:dir, windowsHide:true, timeout:90000, env});
  return join(dir,'node_modules','quittary');
}

async function launcher(dir, root, port, cli, desktop, authorize) {
  const args = ['serve','--existing','--open','--port', String(port)];
  if (process.platform === 'win32') {
    const system = process.env.SystemRoot;
    const powershell = join(system,'System32/WindowsPowerShell/v1.0/powershell.exe');
    const options = {
      cwd: dir,
      windowsHide: true,
      timeout: 15000,
      env: {
        SystemRoot: system,
        windir: system,
        USERPROFILE: homedir(),
        PSModulePath: join(system,'System32/WindowsPowerShell/v1.0/Modules'),
      },
    };
    const findDesktop = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('DesktopDirectory')";
    const target = desktop
      ?? (await run(powershell,['-NoProfile','-NonInteractive','-Command',findDesktop],options)).stdout.trim();
    check(isAbsolute(target) && (await lstat(target)).isDirectory() && !inside(root,await realpath(target)));
    const path = join(target, 'Quittary ' + basename(dir) + '.lnk');
    const temp = join(dir,'Open Quittary.lnk');
    // Only constant PowerShell source; never interpolate local paths into script text.
    const command = [
      "$ErrorActionPreference = 'Stop'",
      "$shell = New-Object -ComObject WScript.Shell",
      '$link = $shell.CreateShortcut($env:Q_LINK)',
      '$link.TargetPath = $env:Q_NODE',
      '$link.Arguments = $env:Q_ARGS',
      '$link.WorkingDirectory = $env:Q_WORK',
      '$link.Save()',
    ].join('; ');
    const env = {...options.env, Q_LINK:temp, Q_NODE:process.execPath, Q_ARGS:'"'+cli+'" '+args.join(' '), Q_WORK:root};
    await run(powershell,['-NoProfile','-NonInteractive','-Command',command],{...options, env});
    check((await lstat(temp)).isFile());
    // The visible shortcut is the last step, and never replaces an existing one.
    authorize();
    await copyFile(temp,path,constants.COPYFILE_EXCL);
    return path;
  }
  const path = join(dir, process.platform === 'darwin' ? 'Open Quittary.command' : 'Open Quittary.sh');
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  await writeFile(path, '#!/bin/sh\nset -eu\ncd '+quote(root)+'\nexec '+[process.execPath,cli,...args].map(quote).join(' ')+'\n',{flag:'wx',mode:0o700});
  return path;
}

export function createInstaller({ home = homedir(), get = download, unpack = installPackage, desktop = null } = {}) {
  let busy = false;
  return async ({root, port, version, authorize}) => {
    check(!busy); busy = true;
    let dir;
    try {
      authorize();
      const dist = validateRelease(JSON.parse((await get(registry+'/latest', 256*1024)).toString('utf8')),version);
      const bytes = await get(dist.tarball, 16*1024*1024);
      check('sha512-'+digest(bytes) === dist.integrity);
      authorize();
      const workspace = await realpath(root);
      let base = await realpath(home);
      for (const part of ['.quittary','installations']) {
        base = join(base,part);
        check(!inside(workspace,base));
        if (!existsSync(base)) await mkdir(base,{mode:0o700});
        check((await lstat(base)).isDirectory() && await realpath(base) === base);
      }
      dir = await mkdtemp(join(base,version+'-'));
      const pkg = await unpack(dir,bytes);
      const info = JSON.parse(await readFile(join(pkg,'package.json'),'utf8'));
      check(info.name === 'quittary' && info.version === version);
      for (const file of ['qtr.mjs','src/qtr-serve.mjs','src/qtr-dash-workspace.mjs']) check((await lstat(join(pkg,file))).isFile());
      authorize();
      const state = join(workspace,'state');
      check((await lstat(state)).isDirectory() && await realpath(state) === state);
      const saved = join(dir,'backup');
      check(!inside(workspace,saved));
      await backup(workspace,saved);
      authorize();
      // A custom home (tests) must never reach the personal desktop.
      const path = await launcher(dir,workspace,port,join(pkg,'qtr.mjs'),desktop ?? (home === homedir() ? null : dir),authorize);
      return {version, launcher:path, backup:saved};
    } catch (err) {
      if (dir) await rm(dir,{recursive:true,force:true}).catch(()=>{});
      throw err;
    } finally {busy=false;}
  };
}
