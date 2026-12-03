// Prints the built site's files as a Markdown table, with their sizes as
// served and gzipped, largest first. Then the same for the files a visitor
// fetches before choosing a hike, and fails when those weigh more than the
// limit
//
//   node scripts/size.mjs

import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));

// The most the page may weigh before a hike is chosen, in gzipped bytes
export const LIMIT = 80000;

// The paths the page fetches before a hike is chosen: the page, and what
// its scripts, style sheets, preloads and icons name, with what those import
export async function firstView(dist = DIST) {
  const found = ['/index.html'];
  const add = (path) => {
    if (path.startsWith('/') && !found.includes(path)) found.push(path);
  };
  const page = await readFile(join(dist, 'index.html'), 'utf8');
  for (const [tag] of page.matchAll(/<(?:script|link)\b[^>]*>/g)) {
    const address = /\b(?:src|href)="([^"]+)"/.exec(tag)?.[1];
    if (address && (tag.startsWith('<script') || /\brel="(?:stylesheet|preload|modulepreload|icon)"/.test(tag))) add(address);
  }
  for (const path of found) {
    const text = /\.(?:js|css)$/.test(path) ? await readFile(join(dist, path), 'utf8') : '';
    const named = path.endsWith('.css')
      ? [...text.matchAll(/url\(["']?([^"')]+)["']?\)/g)]
      : [...text.matchAll(/(?:^|[;}\s])(?:import|export)\b[^'"`(;]*?["']([^"']+)["']/g)];
    for (const [, address] of named) {
      if (!address.startsWith('data:')) add(new URL(address, `file://${path}`).pathname);
    }
  }
  return found;
}

async function sizes(dist, paths) {
  const rows = [];
  for (const path of paths) {
    const bytes = await readFile(join(dist, path));
    rows.push({ file: path.replace(/^\//, ''), bytes: bytes.length, gzipped: gzipSync(bytes, { level: 9 }).length });
  }
  return rows.sort((a, b) => b.bytes - a.bytes || a.file.localeCompare(b.file));
}

function table(title, rows) {
  const total = (key) => rows.reduce((sum, row) => sum + row[key], 0);
  console.log(`| ${title} | Bytes | Gzipped bytes |`);
  console.log('|---|---|---|');
  for (const { file, bytes, gzipped } of rows) console.log(`| \`${file}\` | ${bytes} | ${gzipped} |`);
  console.log(`| **Total** | **${total('bytes')}** | **${total('gzipped')}** |`);
  return total('gzipped');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = [];
  for (const entry of await readdir(DIST, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) all.push(`/${relative(DIST, join(entry.parentPath, entry.name)).replaceAll('\\', '/')}`);
  }
  table('Site file', await sizes(DIST, all));
  console.log('');
  const weight = table('Fetched before a hike is chosen', await sizes(DIST, await firstView()));
  if (weight > LIMIT) {
    console.error(`the page weighs ${weight} bytes gzipped before a hike is chosen, over the limit of ${LIMIT}; see the second table for its files`);
    process.exit(1);
  }
}
