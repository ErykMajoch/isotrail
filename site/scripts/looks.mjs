// Draws the looks' small pictures in site/public/looks from the first sample
// walk's scene file, each with its look's settings, and the picture a link
// to the site shows (site/public/social.png) from the same scene. Run it
// after a change to a look or to the way scenes are drawn:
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

function render(output, ...flags) {
  const args = ['run', '--quiet', '--release', '-p', 'isotrail-cli', '--', 'render', SCENE, '-o', output, '--quiet', ...flags];
  const run = spawnSync('cargo', args, { cwd: SITE, stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status ?? 1);
  console.log(output);
}

mkdirSync(OUT, { recursive: true });
for (const { id, values } of LOOKS) {
  const flags = Object.entries(values).flatMap(([name, value]) => [`--${name}=${value}`]);
  render(join(OUT, `${id}.png`), '--size', '216x144', '--scale', '1', '--overlay', 'none', ...flags);
}
// The size link previews ask for, with the name over the diorama and the
// data credit under it
render(join(SITE, 'public', 'social.png'), '--size', '1200x630', '--scale', '3', '--overlay', 'title', '--layout', 'stacked',
  '--title', 'isotrail', '--subtitle', 'Your hikes as little pixel worlds');
