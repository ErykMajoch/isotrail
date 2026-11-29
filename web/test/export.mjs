// Headless browser check of reading stills and animation frames back in the
// web app's renderer
//
//   node web/test/export.mjs [chrome|edge] [--webgl | --webgl-gpu]
//
// Needs what web/test/check.mjs needs, with the web app's renderer built into
// web/app/pkg (sh web/build-app.sh) in place of web/pkg. It reads stills and
// frames in the page and compares them with the ones isotrail draws natively
// through the graphics API the browser uses (Direct3D 12 on Windows). On
// WebGPU up to 0.01% of the pixels may differ, where the browser's shader
// compiler rounds differently from isotrail's. --webgl draws on WebGL2 with
// SwiftShader, compared with native drawing on the browser's own SwiftShader
// Vulkan driver, and --webgl-gpu on WebGL2 with the graphics card. WebGL2 has
// no native twin, so up to 0.5% of the pixels may differ there, as between
// the goldens of two graphics cards.
// The check prints each count. Finished stills, with their text and as PNG
// files, are compared with the files isotrail render writes, with the same
// warnings and caption credit. So are GIFs: the same file, or the same
// frames at the same times within those shares. A cancelled GIF has to give
// back its GPU objects and memory, and a GIF is made while timers and
// animation frames never fire, as in a hidden tab. It also prints how long
// each read takes, and exits with 1 if any check fails

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { connect, launch, nativeDrawing, quit, sleepFor } from './browser.mjs';
import { decodePng } from './png.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const APP = join(ROOT, 'web', 'app', 'pkg');
const args = process.argv.slice(2);
const SWIFTSHADER = args.includes('--webgl');
const WEBGL = SWIFTSHADER || args.includes('--webgl-gpu');
// The share of pixels that may differ from the native ones
const ALLOWED = WEBGL ? 0.005 : 0.0001;
const BROWSER = args.find((arg) => !arg.startsWith('--')) ?? 'chrome';
const TIMEOUT_MS = 60000;
const VIEWPORT = { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false };
const SIZE = { width: 640, height: 360 };
const BACKGROUNDS = { sky: 'sky', flat: '#1e2a33', transparent: 'transparent' };
const SAMPLED = [0, 75, 150, 225, 299];
// Finished stills: each case's options, as the page gives them and as flags
const STILLS = {
  shapes: { aspect: ['story', 'video', 'portrait', 'feed', 'square', 'wide'] },
  size: { size: '500x400', scale: 1 },
  'scale 1': { aspect: ['story'], scale: 1 },
  'scale 6': { aspect: ['wide'], scale: 6 },
  transparent: { aspect: ['square'], background: 'transparent' },
  crowded: { aspect: ['square', 'wide'], scale: 6, stats: 'distance,gain,loss,time,elapsed,high,low,speed,pace' },
  'no text': { aspect: ['feed'], overlay: 'none' },
  'title and subtitle': { aspect: ['story'], title: 'Grań Rysów: Morskie Oko', subtitle: 'Łódź to Zakopane', 'date-format': 'short' },
  'text options': {
    aspect: ['feed'], 'title-size': 'small', panel: 'none', units: 'imperial', stats: 'gain,loss,elapsed,speed,pace',
    layout: 'column', 'credit-extra': 'example.com', 'date-format': 'iso',
  },
  'own date': { aspect: ['wide'], date: 'Midsummer 2025', overlay: 'title,date,stats' },
  'no credit': { aspect: ['portrait'], 'no-attribution': true },
  'tiny frame': { size: '96x96', scale: 1 },
  'long title': { aspect: ['square'], scale: 6, title: 'The longest day on the ridge from the old quarry to the summit and back' },
  'palette file': { aspect: ['wide'], palette: 'warm.hex' },
  'theme file': { aspect: ['story'], theme: 'polski.toml', stats: 'distance,gain,time,high', 'date-format': 'long' },
};
// Files the cases above name, by name
const FILES = {
  'warm.hex': [
    '1a1423', '3b1f2b', '6b2737', 'a33b3b', 'd9693f', 'f2a65a', 'f7d08a', 'fff3d6', '2e3b2b', '4f6b3a', '7d9a4a', 'b4c96b',
    '24435c', '3f7a8c', '7fb8c2', 'd6eef0', '5c4a3d', '8c6e54', 'bfa07a', 'e8d5b5', '202020', '585858', '9a9a9a', 'e6e6e6',
  ].join('\n'),
  'polski.toml': `[route]
colour = "#3b5bdb"

[labels]
distance = "dystans"
gain = "podejścia"
time = "czas"
high-point = "wysokość"
decimal = ","
hours = "{h} godz. {mm} min"
minutes = "{m} min"
date-long = "{weekday}, {day} {month} {year}"
months = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"]
months-short = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"]
weekdays = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"]
`,
};
// Options the tool refuses after reading the scene, with the page's reason
const REFUSED = {
  'text that never fits': { size: '64x64', scale: 1, title: 'A title' },
};
// Fewer pixels than the smallest still above
const TOO_MANY = 100000;
// GIFs: each case's scene and options, as the page gives them
const GIFS = {
  defaults: { scene: 'hike.itb', options: { aspect: ['story'] } },
  'no orbit': { scene: 'hike.itb', options: { aspect: ['story'], orbit: 0 } },
  'loop back': { scene: 'hike.itb', options: { aspect: ['story'], 'loop-back': true } },
  'GIF scale 1': { scene: 'hike.itb', options: { aspect: ['story'], 'gif-scale': 1 } },
  'time pace': { scene: 'paced.itb', options: { aspect: ['story'], pace: 'time' } },
  'two shapes, short': {
    scene: 'hike.itb', options: { aspect: ['square', 'wide'], scale: 6, duration: 2, fps: 10, 'step-fps': 5, loop: 3 },
  },
};
// Options the tool refuses for a GIF
const GIF_REFUSED = {
  'a GIF over 60s': { duration: 70 },
  'a GIF over 50 frames a second': { fps: 55 },
  'a GIF without a palette': { palette: 'none' },
  'a GIF scale over the scale': { 'gif-scale': 4 },
};
// A short GIF, for the checks that make several
const SHORT = { aspect: ['square'], scale: 6, duration: 2, fps: 10 };

if (!existsSync(join(APP, 'isotrail_web_bg.wasm'))) {
  console.error('web/app/pkg has no renderer: build it first with sh web/build-app.sh');
  process.exit(1);
}

const data = await mkdtemp(join(tmpdir(), 'isotrail-export-'));
const { driver: swiftshader, env } = nativeDrawing(BROWSER, SWIFTSHADER);
if (SWIFTSHADER) {
  console.log(swiftshader
    ? `     native references drawn on ${swiftshader}`
    : `     ${BROWSER} ships no SwiftShader Vulkan driver here, so the native references are drawn on the system's software renderer`);
}
const cargo = (what, list, capture = false) => {
  const run = spawnSync('cargo', ['run', '--quiet', ...list], {
    cwd: ROOT,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    env,
  });
  if (run.status !== 0) {
    if (capture) console.error(run.stderr);
    console.error(`could not ${what} with cargo`);
    process.exit(1);
  }
  return run;
};
// A switch is a flag alone, and a file the page names is a path here
const flags = (options) =>
  Object.entries(options).flatMap(([name, value]) => {
    if (value === true) return [`--${name}`];
    const text = Array.isArray(value) ? value.join(',') : String(value);
    return [`--${name}`, Object.hasOwn(FILES, text) ? join(data, text) : text];
  });
cargo('make the test bundles', ['-p', 'isotrail-testkit', '--example', 'web_check_bundles', '--', data]);
for (const [name, text] of Object.entries(FILES)) await writeFile(join(data, name), text);
for (const [name, background] of Object.entries(BACKGROUNDS)) {
  cargo(`render the ${name} still`, [
    '-p', 'isotrail-cli', '--', 'render', join(data, 'hike.itb'), '-o', join(data, `still-${name}.png`),
    '--size', `${SIZE.width}x${SIZE.height}`, '--scale', '1', '--overlay', 'none',
    '--background', background, '--quiet',
  ]);
}
// What the tool wrote for each case: its files, by the part of the name the
// page gets, its warnings and its caption credit
const natives = {};
for (const [name, options] of Object.entries(STILLS)) {
  const stem = name.replaceAll(' ', '-');
  const run = cargo(`render the ${name} stills`, [
    '-p', 'isotrail-cli', '--', 'render', join(data, 'hike.itb'), '-o', join(data, 'stills', `${stem}.png`),
    ...flags(options), '--json',
  ], true);
  const report = JSON.parse(run.stdout);
  natives[name] = {
    files: report.files.map((file) => file.path),
    caption: report.caption_credit ?? undefined,
    warnings: run.stderr.split(/\r?\n/).filter((line) => line.includes('WARN')).map((line) => line.replace(/^.*WARN\s+/, '')),
  };
}
// The tool's message for each refusal: the line after `error: `
const refusals = {};
for (const [name, options] of Object.entries(REFUSED)) {
  const run = spawnSync('cargo', [
    'run', '--quiet', '-p', 'isotrail-cli', '--', 'render', join(data, 'hike.itb'), '-o', join(data, 'refused.png'), ...flags(options),
  ], { cwd: ROOT, encoding: 'utf8', env });
  refusals[name] = { status: run.status, message: /^error: (.*)$/m.exec(run.stderr)?.[1] };
}
// The tool's GIFs, as for the stills
const gifNatives = {};
for (const [name, { scene, options }] of Object.entries(GIFS)) {
  const stem = name.replaceAll(' ', '-').replaceAll(',', '');
  const run = cargo(`render the ${name} GIFs`, [
    '--release', '-p', 'isotrail-cli', '--', 'render', join(data, scene), '-o', join(data, 'gifs', `${stem}.gif`),
    ...flags(options), '--json',
  ], true);
  const report = JSON.parse(run.stdout);
  gifNatives[name] = {
    stem,
    files: report.files.map((file) => file.path),
    caption: report.caption_credit ?? undefined,
    warnings: run.stderr.split(/\r?\n/).filter((line) => line.includes('WARN')).map((line) => line.replace(/^.*WARN\s+/, '')),
  };
}
for (const [name, options] of Object.entries(GIF_REFUSED)) {
  const run = spawnSync('cargo', [
    'run', '--quiet', '-p', 'isotrail-cli', '--', 'render', join(data, 'hike.itb'), '-o', join(data, 'refused.gif'), ...flags(options),
  ], { cwd: ROOT, encoding: 'utf8', env });
  refusals[name] = { status: run.status, message: /^error: (.*)$/m.exec(run.stderr)?.[1] };
}
if (spawnSync('cargo', ['build', '--quiet', '-p', 'isotrail-testkit', '--example', 'compare_gifs'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  console.error('could not build the GIF comparison with cargo');
  process.exit(1);
}
await mkdir(join(data, 'uploads'), { recursive: true });

cargo('render the animation frames', [
  '-p', 'isotrail-export', '--example', 'clip_frames', '--',
  join(data, 'timed.itb'), `${SIZE.width}x${SIZE.height}`, join(data, 'frames'), SAMPLED.join(','),
]);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
import init, { Viewer } from '/app/isotrail_web.js';
const { width, height } = ${JSON.stringify(SIZE)};
const base64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
let viewer;
let wasm;
window.openHike = async (file, backend) => {
  wasm = await init();
  viewer?.free();
  const bytes = new Uint8Array(await (await fetch('/data/' + file)).arrayBuffer());
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  document.body.replaceChildren(canvas);
  viewer = await Viewer.load(canvas, bytes, backend, {});
  viewer.resize(width, height);
  viewer.draw();
  return viewer.backend;
};
window.still = async (background) => {
  viewer.setOptions({ background });
  const start = performance.now();
  const still = viewer.still(width, height);
  const drawn = performance.now();
  const rgba = await still.read();
  const read = performance.now();
  still.free();
  viewer.draw();
  return { draw: drawn - start, read: read - drawn, rgba: base64(rgba) };
};
window.clip = async (sampled) => {
  const tasks = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((e) => e.duration)));
  try { observer.observe({ type: 'longtask' }); } catch {}
  const clip = viewer.clip(width, height);
  const frames = clip.frames;
  const times = [];
  const kept = {};
  let madeAtFirst = 0;
  const start = performance.now();
  for (let i = 0; ; i++) {
    const before = performance.now();
    const rgba = await clip.next();
    if (!rgba) break;
    times.push(performance.now() - before);
    if (i === 0) madeAtFirst = __gpu.made;
    if (sampled.includes(i)) kept[i] = base64(rgba);
    // The live view keeps drawing between reads
    if (i % 10 === 0) viewer.draw();
  }
  const total = performance.now() - start;
  clip.free();
  await new Promise((resolve) => setTimeout(resolve, 100));
  observer.disconnect();
  return { frames, times, total, made: __gpu.made - madeAtFirst, kept, longest: Math.max(0, ...tasks) };
};
window.overlap = async () => {
  const clip = viewer.clip(width, height, 1, 2);
  const first = clip.next();
  const second = await clip.next().then(() => '', (error) => error.message);
  await first;
  const after = await clip.next().then((rgba) => rgba?.length ?? 0);
  clip.free();
  return { second, after };
};
window.stills = async (options, maxPixels, palette, theme) => {
  let stills;
  try {
    stills = viewer.stills(JSON.stringify(options), palette, theme, maxPixels);
  } catch (error) {
    return { error: error.reason + ': ' + error.message };
  }
  const files = [];
  const times = [];
  for (;;) {
    const start = performance.now();
    const png = await stills.next();
    if (!png) break;
    times.push(performance.now() - start);
    files.push(base64(png));
  }
  const made = { names: stills.names, warnings: stills.warnings, caption: stills.caption, files, times };
  stills.free();
  return made;
};
// The next task, as the page's GIF loop waits for it, through one channel
const pauses = new MessageChannel();
const waiting = [];
pauses.port1.onmessage = () => waiting.shift()?.();
const nextTask = () => new Promise((resolve) => {
  waiting.push(resolve);
  pauses.port2.postMessage(undefined);
});
// Makes the GIFs as the page does and sends each to the server as \`upload\`
// with the part of its name
window.gifs = async (options, maxPixels, upload) => {
  let job;
  try {
    job = viewer.gifs(JSON.stringify(options), null, null, maxPixels);
  } catch (error) {
    return { error: error.reason + ': ' + error.message };
  }
  const tasks = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((e) => e.duration)));
  try { observer.observe({ type: 'longtask' }); } catch {}
  const names = job.names;
  const start = performance.now();
  let estimate;
  try {
    estimate = await job.estimate();
  } catch (error) {
    job.free();
    return { error: error.reason + ': ' + error.message };
  }
  const estimated = performance.now();
  const files = [];
  const times = [];
  let parts = [];
  let madeAtFirst;
  let made;
  let channelsAtFirst;
  let channels;
  for (;;) {
    const before = performance.now();
    const step = await job.next();
    if (!step) break;
    times.push(performance.now() - before);
    if (madeAtFirst === undefined) madeAtFirst = __gpu.made;
    if (channelsAtFirst === undefined) channelsAtFirst = __channels;
    if (step.bytes) parts.push(new Blob([step.bytes]));
    if (step.done) {
      const blob = new Blob(parts, { type: 'image/gif' });
      parts = [];
      await fetch('/upload/' + upload + '-' + names[step.file] + '.gif', { method: 'POST', body: blob });
      files.push(blob.size);
      if (made === undefined) made = __gpu.made - madeAtFirst;
      if (channels === undefined) channels = __channels - channelsAtFirst;
    }
    await nextTask();
  }
  const total = performance.now() - start;
  const result = {
    names, warnings: job.warnings, caption: job.caption, frames: job.frames, estimate, files, times, made, channels,
    estimating: estimated - start, total, memory: wasm.memory.buffer.byteLength,
  };
  job.free();
  observer.disconnect();
  result.longest = Math.max(0, ...tasks);
  return result;
};
// Starts the GIFs, stops after \`at\` frames and frees them, as the page's
// cancel does
window.cancelGif = async (options, at) => {
  const job = viewer.gifs(JSON.stringify(options), null, null, 2 ** 26);
  await job.estimate();
  for (let frame = 0; frame < at; frame++) {
    if (!await job.next()) break;
    await nextTask();
  }
  job.free();
  await nextTask();
  return { live: __gpu.live(), memory: wasm.memory.buffer.byteLength };
};
window.gpuLive = () => ({ live: __gpu.live(), memory: wasm.memory.buffer.byteLength });
// A GIF made while timers and animation frames never fire
window.withoutTimers = async (options, upload) => {
  const kept = [window.setTimeout, window.setInterval, window.requestAnimationFrame];
  window.setTimeout = window.setInterval = window.requestAnimationFrame = () => 0;
  try {
    return await window.gifs(options, 2 ** 26, upload);
  } finally {
    [window.setTimeout, window.setInterval, window.requestAnimationFrame] = kept;
  }
};
window.tooLarge = () => {
  try { viewer.still(100000, 10).free(); return ''; } catch (error) { return error.reason + ': ' + error.message; }
};
window.ready = true;
</script>`;

const INSTRUMENT = `
  window.__gpu = { made: 0, destroyed: 0, live: () => __gpu.made - __gpu.destroyed };
  const count = (proto, names, key) => {
    if (!proto) return;
    for (const name of names) {
      const original = proto[name];
      proto[name] = function (...a) { __gpu[key]++; return original.apply(this, a); };
    }
  };
  count(window.GPUDevice?.prototype, ['createTexture', 'createBuffer'], 'made');
  count(window.GPUTexture?.prototype, ['destroy'], 'destroyed');
  count(window.GPUBuffer?.prototype, ['destroy'], 'destroyed');
  count(window.WebGL2RenderingContext?.prototype, ['createTexture', 'createBuffer', 'createFramebuffer'], 'made');
  count(window.WebGL2RenderingContext?.prototype, ['deleteTexture', 'deleteBuffer', 'deleteFramebuffer'], 'destroyed');
  // Each channel holds native memory until a full collection
  window.__channels = 0;
  const Channel = window.MessageChannel;
  window.MessageChannel = class extends Channel {
    constructor() { super(); __channels++; }
  };
`;

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (req.method === 'POST' && path.startsWith('/upload/')) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    await writeFile(join(data, 'uploads', normalize(path.slice(8))), Buffer.concat(chunks));
    res.writeHead(204);
    res.end();
    return;
  }
  if (path === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
    return;
  }
  const file = path.startsWith('/app/')
    ? join(APP, normalize(path.slice(5)))
    : path.startsWith('/data/')
      ? join(data, normalize(path.slice(6)))
      : null;
  try {
    if (!file) throw new Error('not found');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const failures = [];
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`);
}

// How many pixels of two RGBA images of the same size differ, and whether
// that is within what's allowed
function compare(rgba, native) {
  if (rgba.length !== native.length) return { ok: false, detail: `${rgba.length} bytes, expected ${native.length}` };
  let pixels = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] !== native[i] || rgba[i + 1] !== native[i + 1] || rgba[i + 2] !== native[i + 2] || rgba[i + 3] !== native[i + 3]) pixels++;
  }
  const detail = `${pixels} of ${rgba.length / 4} pixels differ`;
  if (pixels) console.log(`     ${detail}`);
  return { ok: pixels <= ALLOWED * (rgba.length / 4), detail };
}
// A GIF from the page against the tool's: the same file, or the same frames
// at the same times with at most the share of pixels allowed differing
function compareGifs(page, tool) {
  const run = spawnSync('cargo', ['run', '--quiet', '-p', 'isotrail-testkit', '--example', 'compare_gifs', '--', page, tool], {
    cwd: ROOT, encoding: 'utf8',
  });
  if (run.status !== 0) return { ok: false, detail: run.stderr.trim().split(/\r?\n/).at(-1) };
  const found = JSON.parse(run.stdout);
  const detail = `${found.frames[0]} and ${found.frames[1]} frames, at most ${found.worst} of ${found.pixels} pixels differ at ${found.differing_moments} moments`;
  console.log(`     ${detail}`);
  const timed = found.sized && found.length_cs[0] === found.length_cs[1];
  return { ok: timed && found.worst <= ALLOWED * found.pixels, detail };
}
const heapUsed = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize;
};
const within = WEBGL ? '0.5%' : '0.01%';
const same = `is the native one, within ${within}`;
const ms = (value) => `${value.toFixed(1)}ms`;
const quantile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];

const browser = await launch(BROWSER, { webgl: SWIFTSHADER, viewport: VIEWPORT }).catch(async (error) => {
  console.error(error.message);
  await rm(data, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
});
const cdp = await connect(browser.port, TIMEOUT_MS);
await cdp.send('Runtime.enable');
await cdp.send('Page.enable');
await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
const backend = JSON.stringify(WEBGL ? 'webgl' : 'auto');

try {
  await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
  await cdp.send('Page.navigate', { url: `${origin}/` });
  check('the page loads the web app\'s renderer', await cdp.waitFor('window.ready === true'));
  const used = await cdp.evaluate(`openHike('hike.itb', ${backend})`);
  console.log(`     drawing with ${used}`);
  check('the backend is the one asked for', WEBGL ? used === 'gl' : used !== '', used);

  for (const [name, background] of Object.entries(BACKGROUNDS)) {
    const still = await cdp.evaluate(`still(${JSON.stringify(background)})`);
    const native = decodePng(await readFile(join(data, `still-${name}.png`)));
    const { ok, detail } = compare(Buffer.from(still.rgba, 'base64'), native.rgba);
    check(`the ${name} still read in the browser ${same}`, ok, detail);
    console.log(`     ${name} still: drawn in ${ms(still.draw)}, read in ${ms(still.read)}`);
  }
  check('a still too large for the GPU is refused', (await cdp.evaluate('tooLarge()')).startsWith('gpu: '));

  const PLENTY = 2 ** 26;
  for (const [name, options] of Object.entries(STILLS)) {
    const files = [FILES[options.palette], FILES[options.theme]].map((text) => JSON.stringify(text ?? null));
    const made = await cdp.evaluate(`stills(${JSON.stringify(options)}, ${PLENTY}, ${files.join(', ')})`);
    const native = natives[name];
    if (made.error) {
      check(`the ${name} stills are made in the browser`, false, made.error);
      continue;
    }
    const several = made.names.length > 1;
    const stem = name.replaceAll(' ', '-');
    const expected = made.names.map((part) => join(data, 'stills', several ? `${stem}-${part}.png` : `${stem}.png`));
    check(`the ${name} stills are named as the tool names them`, JSON.stringify(expected) === JSON.stringify(native.files), `${made.names}`);
    for (const [at, file] of native.files.entries()) {
      const png = Buffer.from(made.files[at] ?? '', 'base64');
      const wrote = await readFile(file);
      const label = `the ${name} still ${several ? `${made.names[at]} ` : ''}from the browser`;
      const { ok, detail } = png.equals(wrote) ? { ok: true } : compare(decodePng(png).rgba, decodePng(wrote).rgba);
      check(`${label} is the tool's file, within ${within}`, ok, detail);
    }
    check(`the ${name} stills warn as the tool does`, JSON.stringify(made.warnings) === JSON.stringify(native.warnings), `${JSON.stringify(made.warnings)} against ${JSON.stringify(native.warnings)}`);
    check(`the ${name} stills give the tool's caption credit`, made.caption === native.caption, `${made.caption} against ${native.caption}`);
    console.log(`     ${name}: ${made.times.map(ms).join(', ')}`);
  }
  for (const [name, options] of Object.entries(REFUSED)) {
    const made = await cdp.evaluate(`stills(${JSON.stringify(options)}, ${PLENTY})`);
    const tool = refusals[name];
    check(`the tool refuses ${name}`, tool.status === 2 && Boolean(tool.message), JSON.stringify(tool));
    check(`${name} is refused in the browser with the tool's message`, made.error === `usage: ${tool.message}`, `${made.error} against ${tool.message}`);
  }
  const refused = await cdp.evaluate(`stills(${JSON.stringify(STILLS.shapes)}, ${TOO_MANY})`);
  check('a still over the limit given is refused', refused.error?.startsWith('memory: '), JSON.stringify(refused));
  const bad = await cdp.evaluate(`stills({ scale: 7 }, ${PLENTY})`);
  check('options the tool refuses are refused with its message', bad.error?.startsWith('usage: ') && bad.error.includes('--scale'), JSON.stringify(bad));
  const after = await cdp.evaluate(`stills(${JSON.stringify(STILLS['scale 6'])}, ${PLENTY})`);
  check('stills are made after a refusal', after.files?.length === 1, JSON.stringify(after.error));

  // GIFs
  for (const [name, { scene, options }] of Object.entries(GIFS)) {
    await cdp.evaluate(`openHike(${JSON.stringify(scene)}, ${backend})`);
    const native = gifNatives[name];
    const made = await cdp.evaluate(`gifs(${JSON.stringify(options)}, ${PLENTY}, ${JSON.stringify(native.stem)})`);
    if (made.error) {
      check(`the ${name} GIFs are made in the browser`, false, made.error);
      continue;
    }
    const several = made.names.length > 1;
    const expected = made.names.map((part) => join(data, 'gifs', several ? `${native.stem}-${part}.gif` : `${native.stem}.gif`));
    check(`the ${name} GIFs are named as the tool names them`, JSON.stringify(expected) === JSON.stringify(native.files), `${made.names}`);
    for (const [at, file] of native.files.entries()) {
      const upload = join(data, 'uploads', `${native.stem}-${made.names[at]}.gif`);
      const gif = await readFile(upload).catch(() => Buffer.alloc(0));
      const wrote = await readFile(file);
      const label = `the ${name} GIF ${several ? `${made.names[at]} ` : ''}from the browser`;
      const sameFile = gif.equals(wrote);
      if (sameFile) console.log('     the same file');
      const { ok, detail } = sameFile ? { ok: true } : compareGifs(upload, file);
      check(`${label} is the tool's file, or its frames within ${within}`, ok, detail);
      const ratio = made.estimate[at] / wrote.length;
      console.log(`     ${made.names[at]}: ${wrote.length} bytes, estimated ${Math.round(made.estimate[at])} (${ratio.toFixed(2)}x)`);
      check(`${label} is estimated within half or double its size`, ratio >= 0.5 && ratio <= 2, ratio.toFixed(2));
    }
    check(`the ${name} GIFs warn as the tool does`, JSON.stringify(made.warnings) === JSON.stringify(native.warnings), `${JSON.stringify(made.warnings)} against ${JSON.stringify(native.warnings)}`);
    check(`the ${name} GIFs give the tool's caption credit`, made.caption === native.caption, `${made.caption} against ${native.caption}`);
    check(`making the ${name} GIF makes no GPU objects after its first frame`, made.made === 0, `${made.made} made`);
    check(`making the ${name} GIF opens no message channel after its first frame`, made.channels === 0, `${made.channels} opened`);
    const sorted = [...made.times].sort((a, b) => a - b);
    console.log(
      `     ${name}: ${made.files.length} file(s), ${made.times.length} frames in ${ms(made.total)} (size worked out in ${ms(made.estimating)}): median ${ms(quantile(sorted, 0.5))}, slowest ${ms(sorted.at(-1))}; longest task ${ms(made.longest)}; WebAssembly memory ${(made.memory / 2 ** 20).toFixed(0)}MB`,
    );
  }
  await cdp.evaluate(`openHike('hike.itb', ${backend})`);
  for (const [name, options] of Object.entries(GIF_REFUSED)) {
    const made = await cdp.evaluate(`gifs(${JSON.stringify(options)}, ${PLENTY}, 'refused')`);
    const tool = refusals[name];
    check(`the tool refuses ${name}`, tool.status === 2 && Boolean(tool.message), JSON.stringify(tool));
    check(`${name} is refused in the browser with the tool's message`, made.error === `usage: ${tool.message}`, `${made.error} against ${tool.message}`);
  }
  const bigGif = await cdp.evaluate(`gifs(${JSON.stringify(GIFS.defaults.options)}, ${TOO_MANY}, 'big')`);
  check('a GIF over the limit given is refused', bigGif.error?.startsWith('memory: '), JSON.stringify(bigGif.error));

  // A cancelled GIF gives back what it took. The first one may grow
  // WebAssembly memory, which never shrinks, so the others are measured
  await cdp.evaluate(`cancelGif(${JSON.stringify(GIFS.defaults.options)}, 50)`);
  const before = await cdp.evaluate('gpuLive()');
  const heapBefore = await heapUsed();
  const cancels = [];
  for (let i = 0; i < 3; i++) cancels.push(await cdp.evaluate(`cancelGif(${JSON.stringify(GIFS.defaults.options)}, 50)`));
  const heapAfter = await heapUsed();
  console.log(`     GPU objects ${before.live} before, ${cancels.map((c) => c.live).join(', ')} after each cancel; WebAssembly memory ${before.memory} then ${cancels.map((c) => c.memory).join(', ')}; JavaScript heap ${heapBefore} then ${heapAfter}`);
  check('a cancelled GIF leaves no GPU objects behind', cancels.every((c) => c.live === before.live), cancels.map((c) => c.live).join(', '));
  check('cancelled GIFs leave WebAssembly memory where it was', cancels.every((c) => c.memory === cancels[0].memory), cancels.map((c) => c.memory).join(', '));
  check('cancelled GIFs leave the JavaScript heap where it was, within 1MB', Math.abs(heapAfter - heapBefore) < 2 ** 20, `${heapBefore} then ${heapAfter}`);

  // Timers and animation frames wait in a hidden tab. The GIF mustn't
  const quiet = await cdp.evaluate(`withoutTimers(${JSON.stringify(SHORT)}, 'quiet')`);
  check('a GIF is made while timers and animation frames never fire', quiet.files?.length === 1, JSON.stringify(quiet.error));
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const hidden = await cdp.evaluate('document.visibilityState');
  const behind = await cdp.evaluate(`gifs(${JSON.stringify(SHORT)}, ${PLENTY}, 'behind')`);
  await cdp.send('Target.closeTarget', { targetId });
  console.log(`     with another tab in front, this one is ${hidden}`);
  check('a GIF is made with another tab in front', behind.files?.length === 1, JSON.stringify(behind.error));

  await cdp.evaluate(`openHike('timed.itb', ${backend})`);
  const clip = await cdp.evaluate(`clip(${JSON.stringify(SAMPLED)})`);
  check('the default animation has 300 frames', clip.frames === 300 && clip.times.length === 300, `${clip.frames}, read ${clip.times.length}`);
  for (const index of SAMPLED) {
    const native = decodePng(await readFile(join(data, 'frames', `frame-${index}.png`)));
    const { ok, detail } = clip.kept[index]
      ? compare(Buffer.from(clip.kept[index], 'base64'), native.rgba)
      : { ok: false, detail: 'not read' };
    check(`frame ${index} read in the browser ${same}`, ok, detail);
  }
  check('reading 300 frames makes no GPU objects after the first', clip.made === 0, `${clip.made} made`);
  const sorted = [...clip.times].sort((a, b) => a - b);
  console.log(
    `     300 frames in ${ms(clip.total)}: median ${ms(quantile(sorted, 0.5))}, 95th percentile ${ms(quantile(sorted, 0.95))}, slowest ${ms(sorted.at(-1))}; longest task ${ms(clip.longest)}`,
  );

  const overlap = await cdp.evaluate('overlap()');
  check('a second read before the first has finished is refused', overlap.second.includes('wait for it'), overlap.second);
  check('reading goes on after a refused read', overlap.after === SIZE.width * SIZE.height * 4, String(overlap.after));
  check('nothing threw in the page', cdp.exceptions.length === 0, cdp.exceptions.join(' | '));
} catch (error) {
  check('the check ran to the end', false, error.stack ?? String(error));
} finally {
  await quit(browser, cdp);
  server.close();
  await sleepFor(500);
  await rm(browser.profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  await rm(data, { recursive: true, force: true }).catch(() => {});
}

console.log(`\n${passed} passed, ${failures.length} failed (${BROWSER}${SWIFTSHADER ? ', WebGL2 on SwiftShader' : WEBGL ? ', WebGL2' : ''})`);
for (const failure of failures) console.log(`  ${failure}`);
process.exit(failures.length ? 1 : 0);
