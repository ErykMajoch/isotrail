// Makes what the pages need from the repository's assets: the monogram web
// font, traced from the glyph grid the stills are drawn with, and the
// colours of the built-in palettes
//
//   node scripts/assets.mjs

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

import opentype from 'opentype.js';

import { decodePng } from '../../web/test/png.mjs';

const { Font, Glyph, Path } = opentype;
const SITE = fileURLToPath(new URL('..', import.meta.url));
const ASSETS = join(SITE, '..', 'assets');

// The grid's layout, as the renderer reads it
const CELL_WIDTH = 8;
const CELL_HEIGHT = 13;
const INK_OFFSET = 1;
const ADVANCE = 6;
// Rows from a cell's top to the baseline
const BASELINE = 11;
// Font units per font pixel. The em is 12 font pixels, one line of text
const UNIT = 100;
// A fixed date keeps the file's bytes, and so its address, the same
const MADE = Date.UTC(2026, 0, 1) / 1000;

// The outline of a set of pixels as loops of edges, so pixels side by side
// share no seam
function loops(pixels) {
  const key = ([x, y]) => `${x},${y}`;
  const edges = new Map();
  for (const [x, y] of pixels) {
    const x0 = (x - INK_OFFSET) * UNIT;
    const x1 = x0 + UNIT;
    const top = (BASELINE - y) * UNIT;
    const bottom = top - UNIT;
    const sides = [[[x0, bottom], [x0, top]], [[x0, top], [x1, top]], [[x1, top], [x1, bottom]], [[x1, bottom], [x0, bottom]]];
    for (const [a, b] of sides) {
      const back = `${key(b)}>${key(a)}`;
      if (edges.has(back)) edges.delete(back);
      else edges.set(`${key(a)}>${key(b)}`, [a, b]);
    }
  }
  const starts = new Map();
  for (const [a, b] of edges.values()) {
    if (!starts.has(key(a))) starts.set(key(a), { at: a, next: [] });
    starts.get(key(a)).next.push(b);
  }
  const found = [];
  while (starts.size) {
    const first = starts.values().next().value.at;
    const loop = [first];
    let at = first;
    let came;
    for (;;) {
      const options = starts.get(key(at)).next;
      let next = options[0];
      // Where two pixels touch at a corner, turn right so each keeps its own loop
      if (options.length > 1 && came) {
        const right = [at[0] + (at[1] - came[1]), at[1] - (at[0] - came[0])];
        next = options.find((option) => key(option) === key(right)) ?? next;
      }
      options.splice(options.indexOf(next), 1);
      if (!options.length) starts.delete(key(at));
      came = at;
      at = next;
      if (key(at) === key(first)) break;
      loop.push(at);
    }
    // Points on a straight line add nothing
    found.push(loop.filter((point, i) => {
      const before = loop.at(i - 1);
      const after = loop[(i + 1) % loop.length];
      return (point[0] - before[0]) * (after[1] - point[1]) !== (point[1] - before[1]) * (after[0] - point[0]);
    }));
  }
  return found;
}

function glyph(name, unicode, pixels) {
  const path = new Path();
  for (const loop of loops(pixels)) {
    path.moveTo(...loop[0]);
    for (const point of loop.slice(1)) path.lineTo(...point);
    path.close();
  }
  return new Glyph({ name, unicode, advanceWidth: ADVANCE * UNIT, path });
}

async function font() {
  const { width, rgba } = decodePng(await readFile(join(ASSETS, 'fonts', 'monogram.png')));
  const lines = (await readFile(join(ASSETS, 'fonts', 'monogram.txt'), 'utf8')).replaceAll('\r\n', '\n').split('\n');
  const box = [];
  for (let x = 1; x < 6; x++) for (let y = 4; y < 11; y++) if (x === 1 || x === 5 || y === 4 || y === 10) box.push([x, y]);
  const glyphs = [glyph('.notdef', undefined, box)];
  lines.forEach((line, row) => {
    [...line].forEach((char, column) => {
      const pixels = [];
      for (let y = 0; y < CELL_HEIGHT; y++) {
        for (let x = 0; x < CELL_WIDTH; x++) {
          const at = ((row * CELL_HEIGHT + y) * width + column * CELL_WIDTH + x) * 4 + 3;
          if (rgba[at] >= 128) pixels.push([x, y]);
        }
      }
      const code = char.codePointAt(0);
      glyphs.push(glyph(`u${code.toString(16).toUpperCase().padStart(4, '0')}`, code, pixels));
    });
  });
  // A no-break space, so a number keeps its unit
  glyphs.push(glyph('u00A0', 0xa0, []));
  const made = new Font({
    familyName: 'isotrail monogram',
    styleName: 'Regular',
    unitsPerEm: 12 * UNIT,
    ascender: BASELINE * UNIT,
    descender: -(CELL_HEIGHT - BASELINE) * UNIT,
    createdTimestamp: MADE,
    glyphs,
  });
  return woff(Buffer.from(made.toArrayBuffer()));
}

const checksum = (bytes) => {
  const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
  let sum = 0;
  for (let at = 0; at < padded.length; at += 4) sum = (sum + padded.readUInt32BE(at)) >>> 0;
  return sum;
};

// An OpenType font as WOFF 1.0, with its tables compressed, and the date it
// was changed set to the date it was made
function woff(sfnt) {
  const count = sfnt.readUInt16BE(4);
  const tables = [];
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const tag = sfnt.toString('latin1', at, at + 4);
    const offset = sfnt.readUInt32BE(at + 8);
    const length = sfnt.readUInt32BE(at + 12);
    tables.push({ tag, data: Buffer.from(sfnt.subarray(offset, offset + length)) });
  }
  const head = tables.find(({ tag }) => tag === 'head').data;
  head.writeUInt32BE(0, 8);
  head.copy(head, 28, 20, 28);
  for (const table of tables) table.checksum = checksum(table.data);
  // The whole font's checksum, as the font would be laid out again
  const sfntSize = 12 + 16 * count + tables.reduce((sum, { data }) => sum + Math.ceil(data.length / 4) * 4, 0);
  let whole = checksum(sfnt.subarray(0, 12));
  let offset = 12 + 16 * count;
  for (const table of tables) {
    const entry = Buffer.alloc(16);
    entry.write(table.tag, 0, 'latin1');
    entry.writeUInt32BE(table.checksum, 4);
    entry.writeUInt32BE(offset, 8);
    entry.writeUInt32BE(table.data.length, 12);
    whole = (whole + checksum(entry) + table.checksum) >>> 0;
    offset += Math.ceil(table.data.length / 4) * 4;
  }
  // The head table's own checksum is taken with this at 0
  head.writeUInt32BE((0xb1b0afba - whole) >>> 0, 8);

  const pad = (bytes) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
  const bodies = tables.map((table) => {
    const packed = deflateSync(table.data, { level: 9 });
    return { ...table, stored: packed.length < table.data.length ? packed : table.data };
  });
  const header = Buffer.alloc(44);
  const directory = Buffer.alloc(20 * count);
  let at = 44 + 20 * count;
  bodies.forEach(({ tag, data, stored, checksum: sum }, i) => {
    const entry = i * 20;
    directory.write(tag, entry, 'latin1');
    directory.writeUInt32BE(at, entry + 4);
    directory.writeUInt32BE(stored.length, entry + 8);
    directory.writeUInt32BE(data.length, entry + 12);
    directory.writeUInt32BE(sum, entry + 16);
    at += Math.ceil(stored.length / 4) * 4;
  });
  header.write('wOFF', 0, 'latin1');
  sfnt.copy(header, 4, 0, 4);
  header.writeUInt32BE(at, 8);
  header.writeUInt16BE(count, 12);
  header.writeUInt32BE(sfntSize, 16);
  header.writeUInt16BE(1, 20);
  return Buffer.concat([header, directory, ...bodies.map(({ stored }) => pad(stored))]);
}

// The colours of each palette in assets/palettes, by its name
async function palettes() {
  const folder = join(ASSETS, 'palettes');
  const named = {};
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.hex')).sort()) {
    const text = await readFile(join(folder, file), 'utf8');
    named[file.slice(0, -4)] = text.split(/\r?\n/).map((line) => line.trim().toLowerCase()).filter(Boolean).map((hex) => `#${hex}`);
  }
  return named;
}

const [woffBytes, colours] = await Promise.all([font(), palettes()]);
await writeFile(join(SITE, 'src', 'monogram.woff'), woffBytes);
await writeFile(join(SITE, 'src', 'palettes.json'), `${JSON.stringify(colours, null, 2)}\n`);
console.log(`monogram.woff (${woffBytes.length} bytes) and palettes.json written to src/`);
