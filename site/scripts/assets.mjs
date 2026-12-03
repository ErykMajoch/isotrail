// Makes what the pages need from the repository's assets: the monogram web
// font, traced from the glyph grid the stills are drawn with, the colours of
// the built-in palettes, and the site's icons from its pixel logo
//
//   node scripts/assets.mjs

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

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

// The logo's 16 by 16 pixels, as rows of colours or nothing
function logo(svg) {
  const pixels = Array.from({ length: 16 }, () => Array(16).fill(null));
  for (const [, fill, path] of svg.matchAll(/<path fill="#([0-9a-f]{6})" d="([^"]+)"/g)) {
    const colour = [0, 2, 4].map((at) => parseInt(fill.slice(at, at + 2), 16));
    for (const [, x, y, width, height] of path.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-\d+z/g)) {
      for (let row = +y; row < +y + +height; row++) {
        for (let column = +x; column < +x + +width; column++) pixels[row][column] = colour;
      }
    }
  }
  return pixels;
}

function png(width, height, rgba) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// The logo enlarged by whole pixels and centred on a square, over a colour
// or over nothing
function drawn(pixels, size, scale, background) {
  const rgba = Buffer.alloc(size * size * 4);
  const margin = (size - 16 * scale) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const colour = pixels[Math.floor((y - margin) / scale)]?.[Math.floor((x - margin) / scale)] ?? background;
      if (colour) rgba.set([...colour, 255], (y * size + x) * 4);
    }
  }
  return png(size, size, rgba);
}

// An icon file holding PNG pictures, as browsers read /favicon.ico
function ico(pictures) {
  const header = Buffer.alloc(6 + 16 * pictures.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pictures.length, 4);
  let at = header.length;
  pictures.forEach(({ size, bytes }, i) => {
    const entry = 6 + 16 * i;
    header.set([size % 256, size % 256], entry);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(bytes.length, entry + 8);
    header.writeUInt32LE(at, entry + 12);
    at += bytes.length;
  });
  return Buffer.concat([header, ...pictures.map(({ bytes }) => bytes)]);
}

async function icons() {
  const svg = await readFile(join(SITE, 'src', 'icons', 'logo.svg'), 'utf8');
  const pixels = logo(svg);
  const folder = join(SITE, 'public');
  await writeFile(join(folder, 'favicon.svg'), svg);
  await writeFile(join(folder, 'favicon.ico'), ico([16, 32].map((size) => ({ size, bytes: drawn(pixels, size, size / 16) }))));
  // A home screen fills what is see-through with black, so this one sits on
  // the diorama's frame colour
  await writeFile(join(folder, 'apple-touch-icon.png'), drawn(pixels, 180, 10, [0x20, 0x2e, 0x37]));
}

const [woffBytes, colours] = await Promise.all([font(), palettes(), icons()]);
await writeFile(join(SITE, 'src', 'monogram.woff'), woffBytes);
await writeFile(join(SITE, 'src', 'palettes.json'), `${JSON.stringify(colours, null, 2)}\n`);
console.log(`monogram.woff (${woffBytes.length} bytes) and palettes.json written to src/, and the icons to public/`);
