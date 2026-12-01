#!/usr/bin/env node
// Starts the Azure Functions API (api/) with Azure Functions Core Tools ("func start").
//
// `func` is looked up on PATH first. nvm users usually install Core Tools under Node 22
// (its installer fails silently under newer Node versions), so when `func` is not on PATH
// the newest nvm-installed Node 22 is tried as well – then the API also runs on Node 22,
// the same version Azure uses in production.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const isWindows = process.platform === 'win32';
const funcFile = isWindows ? 'func.cmd' : 'func';
const apiDir = fileURLToPath(new URL('../api/', import.meta.url));
const env = { ...process.env };
const pathDirs = (env.PATH || '').split(delimiter).filter(Boolean);

function versionKey(name) {
  return name.replace(/^v/, '').split('.').map((n) => Number(n) || 0);
}

function newestFirst(a, b) {
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  }
  return 0;
}

let funcDir = pathDirs.find((dir) => existsSync(join(dir, funcFile)));

if (!funcDir) {
  const versionsDir = join(env.NVM_DIR || join(homedir(), '.nvm'), 'versions', 'node');
  if (existsSync(versionsDir)) {
    const node22 = readdirSync(versionsDir).filter((v) => /^v22\./.test(v)).sort(newestFirst);
    for (const version of node22) {
      const bin = join(versionsDir, version, 'bin');
      if (existsSync(join(bin, funcFile))) {
        funcDir = bin;
        env.PATH = [bin, ...pathDirs].join(delimiter); // its `node` (22) runs the API worker
        break;
      }
    }
  }
}

if (!funcDir) {
  console.error(`
Nem található az Azure Functions Core Tools ("func").

Telepítsd egyszer, Node 22 alatt (újabb Node-dal a telepítője csendben elakad):
  nvm install 22
  nvm use 22
  npm i -g azure-functions-core-tools@4      (kb. 600 MB-ot tölt le)

Utána újra: npm run api
`);
  process.exit(1);
}

const nodeVersion = spawnSync('node', ['--version'], { env, encoding: 'utf8', shell: isWindows }).stdout.trim();
console.log(`API indítása: ${join(funcDir, funcFile)} (Node ${nodeVersion || '?'})\n`);

const child = spawn(funcFile, ['start', ...process.argv.slice(2)], {
  cwd: apiDir,
  env,
  stdio: 'inherit',
  shell: isWindows,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
