// Draws the looks' small pictures in site/public/looks from the first sample
// walk's scene file, each with its look's settings. Run it after a change to
// a look or to the way scenes are drawn:
//
//   node site/scripts/looks.mjs

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOKS } from '../src/scripts/looks.js';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCENE = join(SITE, 'public', 'samples', 'tre-cime.itb');
const OUT = join(SITE, 'public', 'looks');

mkdirSync(OUT, { recursive: true });
for (const { id, values } of LOOKS) {
  const flags = Object.entries(values).flatMap(([name, value]) => [`--${name}=${value}`]);
  const args = ['run', '--quiet', '--release', '-p', 'isotrail-cli', '--', 'render', SCENE, '-o', join(OUT, `${id}.png`),
    '--size', '216x144', '--scale', '1', '--overlay', 'none', '--quiet', ...flags];
  const run = spawnSync('cargo', args, { cwd: SITE, stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status ?? 1);
  console.log(`${id}.png`);
}
