// Lists the licences of the Rust crates in the page's two WebAssembly files,
// the renderer and the scene worker, for the notices page. Each licence
// text is kept once, with the crates it covers. Needs cargo-about
//
//   node scripts/notices.mjs

import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(SITE, '..');
const OWN = 'https://github.com/ErykMajoch/isotrail';

// The crates as the site builds them
const BUILT = [
  ['crates/isotrail-web/Cargo.toml', '--features', 'export'],
  ['crates/isotrail-scene/Cargo.toml'],
];

const temp = await mkdtemp(join(tmpdir(), 'isotrail-notices-'));
const licences = new Map();
try {
  for (const [manifest, ...features] of BUILT) {
    const output = join(temp, 'notices.json');
    const run = spawnSync('cargo', ['about', 'generate', '--locked', '--fail', '--format', 'json', '--target', 'wasm32-unknown-unknown',
      '-m', manifest, ...features, '-o', output], { cwd: ROOT, encoding: 'utf8' });
    // Its warnings name the configuration's other targets, which don't matter here
    if (run.status !== 0) {
      console.error(run.stderr);
      console.error('cargo about failed; it installs with `cargo install cargo-about --locked --features cli`');
      process.exit(1);
    }
    for (const { name, id, text, used_by: usedBy } of JSON.parse(await readFile(output, 'utf8')).licenses) {
      const key = `${id}\n${text.trim()}`;
      if (!licences.has(key)) licences.set(key, { name, id, text: text.trim(), crates: new Map() });
      for (const { crate } of usedBy) {
        if (crate.repository === OWN) continue;
        licences.get(key).crates.set(`${crate.name} ${crate.version}`, {
          name: crate.name,
          version: crate.version,
          url: crate.repository || `https://crates.io/crates/${crate.name}`,
        });
      }
    }
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

const listed = [...licences.values()]
  .filter(({ crates }) => crates.size)
  .map(({ crates, ...licence }) => ({ ...licence, crates: [...crates.values()].sort((a, b) => a.name.localeCompare(b.name)) }))
  .sort((a, b) => a.name.localeCompare(b.name) || b.crates.length - a.crates.length);
await writeFile(join(SITE, 'src', 'notices.json'), `${JSON.stringify(listed)}\n`);
const crates = new Set(listed.flatMap(({ crates: some }) => some.map(({ name, version }) => `${name} ${version}`)));
console.log(`notices.json written to src/: ${crates.size} crates under ${listed.length} licence texts`);
