// Runs before `npm start`: if any package's source is newer than its built dist/ (for example after `git pull`),
// rebuild first so the server never serves old code. Skip with SKIP_BUILD_CHECK=1.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

if (process.env.SKIP_BUILD_CHECK) process.exit(0);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgs = ['packages/shared', 'packages/engine', 'apps/server', 'apps/web'];

function newest(dir) {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const stale = pkgs.filter((p) => {
  const dist = join(root, p, 'dist');
  if (!existsSync(dist)) return true;
  const src = Math.max(newest(join(root, p, 'src')), existsSync(join(root, p, 'index.html')) ? statSync(join(root, p, 'index.html')).mtimeMs : 0);
  return src > newest(dist) + 1000;
});
if (!stale.length) process.exit(0);
console.log(`Source changed since the last build (${stale.join(', ')}); rebuilding before start...`);
const r = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
