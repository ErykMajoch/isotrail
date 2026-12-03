// Headless browser check of the web app: a GPX file dropped or chosen, the
// sample walks, the keyboard, reduced motion, every failure the page can
// show, the scene file it hands back, the tabs, the looks and the controls,
// PNG and GIF downloads, the settings it keeps, phone and desktop sizes with
// an accessibility scan of each tab, a window zoomed to 400%, forced colours,
// touch, memory, and the about, licences and missing pages with what a
// link preview reads. The first view must fetch only what the weight limit
// counts (scripts/size.mjs)
//
//   node site/test/page.mjs [chrome|edge] [--webgl] [--site DIR] [--shots DIR]
//
// Needs a built site (sh site/build.sh), served with the headers in its
// _headers file. The elevation, map and weather services are played from the
// recordings in fixtures/ by a local server. --shots saves a screenshot of
// each state of the page. Exits with 1 if any check fails

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { connect, launch, nativeDrawing, quit, sleepFor } from '../../web/test/browser.mjs';
import { decodePng } from '../../web/test/png.mjs';
import { SERVICE, closedPort, serve } from '../../web/test/services.mjs';
import { firstView } from '../scripts/size.mjs';
import { placed as layoutPlaced, plain, unplaced } from '../src/scripts/layout.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GPX = join(ROOT, 'fixtures', 'gpx', 'snowdon.gpx');
const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const WEBGL = args.includes('--webgl');
const SITE = resolve(option('--site') ?? join(ROOT, 'site', 'dist'));
const SHOTS = option('--shots') && resolve(option('--shots'));
const BROWSER = args.find((arg, i) => !arg.startsWith('--') && !['--site', '--shots'].includes(args[i - 1])) ?? 'chrome';
const TIMEOUT_MS = 60000;
const VIEWPORT = { width: 1100, height: 1200, deviceScaleFactor: 1, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
// A 1280 by 1024 window zoomed to 400%
const ZOOMED = { width: 320, height: 256, deviceScaleFactor: 1, mobile: false };
const AXE = await readFile(join(ROOT, 'site', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

if (!existsSync(join(SITE, 'index.html'))) {
  console.error(`${SITE} holds no built site: build it first with sh site/build.sh`);
  process.exit(1);
}
const samples = JSON.parse(await readFile(join(ROOT, 'site', 'src', 'samples.json'), 'utf8'));

const services = await serve({ site: SITE });
const { origin: ORIGIN, servers: SERVERS, state } = services;
const OPTIONS = { detail: 32, ...SERVERS };
const CLOSED = await closedPort();

const temp = await mkdtemp(join(tmpdir(), 'isotrail-page-'));
const downloads = join(temp, 'downloads');
await mkdir(downloads);
if (SHOTS) await mkdir(SHOTS, { recursive: true });

// Files to drop: the fixture, the fixture without times, a picture, a route
// on one spot, a route too long for map data, and a folder
const gpx = await readFile(GPX, 'utf8');
const files = {
  walk: join(temp, 'walk.gpx'),
  untimed: join(temp, 'untimed.gpx'),
  photo: join(temp, 'photo.png'),
  spot: join(temp, 'spot.gpx'),
  long: join(temp, 'long.gpx'),
  folder: join(temp, 'Hikes'),
};
await writeFile(files.walk, gpx);
await writeFile(files.untimed, gpx.split('\n').filter((line) => !line.includes('<time>')).join('\n'));
await writeFile(files.photo, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
await writeFile(files.spot, '<gpx version="1.1"><trk><trkseg><trkpt lat="52" lon="-1.5"></trkpt><trkpt lat="52" lon="-1.5"></trkpt></trkseg></trk></gpx>');
const points = Array.from({ length: 11 }, (_, i) => `<trkpt lat="${(52 + (150 / 111.2) * i / 10).toFixed(6)}" lon="-1.5"><ele>200</ele></trkpt>`).join('');
await writeFile(files.long, `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><name>Long walk</name><trkseg>${points}</trkseg></trk></gpx>`);
await mkdir(files.folder);

const failures = [];
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`);
}

const browser = await launch(BROWSER, { webgl: WEBGL, viewport: VIEWPORT }).catch(async (error) => {
  console.error(error.message);
  services.close();
  await rm(temp, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
});
const cdp = await connect(browser.port, TIMEOUT_MS);

// Requests from the page and from its workers, which attach as they start
const asked = [];
const sessions = new Set();
let offline = false;
const conditions = () => ({ offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
cdp.on('Network.requestWillBeSent', ({ request }) => asked.push(request.url));
cdp.on('Target.attachedToTarget', async ({ sessionId }) => {
  sessions.add(sessionId);
  await cdp.send('Network.enable', {}, sessionId).catch(() => {});
  await cdp.send('Network.emulateNetworkConditions', conditions(), sessionId).catch(() => {});
  await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
});
cdp.on('Target.detachedFromTarget', ({ sessionId }) => sessions.delete(sessionId));
let chooser;
cdp.on('Page.fileChooserOpened', (event) => (chooser = event));
await cdp.send('Runtime.enable');
await cdp.send('Page.enable');
await cdp.send('DOM.enable');
await cdp.send('Network.enable');
await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

async function setOffline(value) {
  offline = value;
  for (const sessionId of [undefined, ...sessions]) {
    await cdp.send('Network.emulateNetworkConditions', conditions(), sessionId).catch(() => {});
  }
}

// The system's settings the page sees. Each call names every feature, as
// the browser forgets those left out. The check runs in the dark theme
const media = { motion: 'no-preference', scheme: 'dark', forced: 'none' };
async function emulate() {
  await cdp.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: media.motion },
    { name: 'prefers-color-scheme', value: media.scheme },
    { name: 'forced-colors', value: media.forced },
  ] });
}

async function reducedMotion(on) {
  media.motion = on ? 'reduce' : 'no-preference';
  await emulate();
}

async function colourScheme(scheme) {
  media.scheme = scheme;
  await emulate();
}

// The page's rules for forced colours. The browser's own forcing of colours
// isn't part of this
async function forcedColours(on) {
  media.forced = on ? 'active' : 'none';
  await emulate();
}

// Every Content-Security-Policy violation on every page, and the theme the
// first frame was drawn in, which can't come before the body is read
const violations = [];
await cdp.send('Runtime.addBinding', { name: '__violated' });
cdp.on('Runtime.bindingCalled', ({ name, payload }) => name === '__violated' && violations.push(payload));
await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `document.addEventListener('securitypolicyviolation', (event) => window.__violated(event.violatedDirective + ' ' + (event.blockedURI || 'inline')));
    requestAnimationFrame(() => (window.__firstFrame = {
      theme: document.documentElement.dataset.theme ?? null,
      background: getComputedStyle(document.documentElement).backgroundColor,
    }));`,
});
await emulate();

// The theme of the page's first frame, once that frame is drawn. A loaded
// browser can hold the frame back past the page's load
const firstFrame = async () => ((await cdp.waitFor('!!window.__firstFrame')) ? cdp.evaluate('window.__firstFrame') : null);

// The page, fresh, with every build pointed at the local services. Settings
// kept from an earlier visit are cleared unless `keep` is set
async function open(options = OPTIONS, { keep = false } = {}) {
  if (!keep) await cdp.send('Storage.clearDataForOrigin', { origin: ORIGIN, storageTypes: 'local_storage' });
  await cdp.send('Page.navigate', { url: `${ORIGIN}/` });
  await cdp.waitFor("document.readyState === 'complete' && window.__scene?.state === 'idle' && !!window.__scenes");
  // A reload keeps the scroll, which could leave the diorama off screen and not loading
  await cdp.evaluate('window.__controls.settled().then(() => window.scrollTo(0, 0))');
  await cdp.evaluate(`window.__options = ${JSON.stringify(options)}; window.__events = [];
    for (const type of ['isotrail-play', 'isotrail-ready']) document.getElementById('hike').addEventListener(type, () => window.__events.push(type))`);
}

async function shot(name) {
  if (SHOTS) await writeFile(join(SHOTS, `${name}.png`), Buffer.from(await cdp.screenshot(), 'base64'));
}

// What the page shows: its error, notes and what it shows in the frame
const shown = () => cdp.evaluate(`(() => {
  const $ = (id) => document.getElementById(id);
  return {
    error: $('error').hidden ? null : { lead: $('error-lead').textContent, text: $('error-text').textContent },
    retry: !$('retry').hidden,
    noMapData: !$('no-map-data').hidden,
    notes: [...document.querySelectorAll('#notes li')].map((li) => li.textContent),
    building: !$('build').hidden,
    hike: $('hike').hidden ? null : $('hike').dataset.state,
    empty: !$('empty').hidden,
  };
})()`);

// Drops these files on the drop zone as a person would, asking for another
// hike first when one shows
async function drop(paths) {
  const box = await cdp.evaluate(`(() => {
    if (document.getElementById('start').hidden) document.getElementById('another').click();
    document.getElementById('drop').scrollIntoView({ block: 'center' });
    const { x, y, width, height } = document.getElementById('drop').getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  await cdp.evaluate("window.__scene.state = 'dropping'");
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: box.x, y: box.y, data });
  }
}

const settled = () => cdp.waitFor("['built', 'failed', 'cancelled'].includes(window.__scene.state)");
const ready = () => cdp.waitFor("document.getElementById('hike').dataset.state === 'ready'");
const scene = async () => Buffer.from(await cdp.evaluate(`(() => {
  const bytes = window.__scene.scene ?? new Uint8Array();
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
})()`), 'base64');
const services_asked = () => state.seen.filter(({ url }) => SERVICE.test(new URL(url, ORIGIN).pathname));
const hash = async () => createHash('sha256').update(await cdp.screenshot()).digest('hex');

// The diorama once it holds still for a second, without the page round it
async function picture() {
  await cdp.evaluate('window.__controls.settled()');
  await ready();
  const clip = await cdp.evaluate(`(() => {
    const { x, y, width, height } = document.getElementById('frame').getBoundingClientRect();
    return { x: x + scrollX, y: y + scrollY, width, height, scale: 1 };
  })()`);
  const framed = async () => createHash('sha256').update(await cdp.screenshot(clip)).digest('hex');
  let seen = await framed();
  let still = 0;
  for (let i = 0; i < 60 && still < 4; i++) {
    await sleepFor(250);
    const now = await framed();
    still = now === seen ? still + 1 : 0;
    seen = now;
  }
  return seen;
}

// Sets a control as a visitor would, and waits for it to show
const set = (name, value) => cdp.evaluate(`window.__controls.set(${JSON.stringify(name)}, ${JSON.stringify(value)})`);

// Shows the live diorama or the still, as the switch above it does
async function showing(mode) {
  await cdp.evaluate(`(() => {
    const input = document.querySelector('input[name="showing"][value="${mode}"]');
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await cdp.evaluate('window.__controls.settled()');
}

// Presses the PNG download and waits for it to finish
async function downloadPngs() {
  await cdp.evaluate("document.getElementById('download-png').click()");
  await cdp.evaluate('window.__controls.settled()');
  return cdp.evaluate('window.__stills');
}

// Chooses PNG stills or GIF animations, as the switch does
const chooseFormat = (format) => cdp.evaluate(`window.__controls.format(${JSON.stringify(format)})`);

// Presses the GIF download and waits until the GIFs are saved, cancelled or
// refused, or until `until` holds
async function downloadGifs(until = "['saved', 'cancelled', 'failed'].includes(window.__gifs.state)") {
  await cdp.evaluate("document.getElementById('download-gif').click()");
  await cdp.waitFor(until, 5 * TIMEOUT_MS);
  return cdp.evaluate('window.__gifs');
}

// A GIF file's width and height, from its header
const gifSize = (bytes) => bytes && bytes.length > 10 && bytes.subarray(0, 6).toString() === 'GIF89a'
  ? `${bytes.readUInt16LE(6)}x${bytes.readUInt16LE(8)}` : 'none';

// Whether two GIFs show the same frames at the same times, with at most
// `allowed` of the pixels differing at any moment
function sameGif(a, b, allowed) {
  const run = spawnSync('cargo', ['run', '--quiet', '-p', 'isotrail-testkit', '--example', 'compare_gifs', '--', a, b], {
    cwd: ROOT, encoding: 'utf8',
  });
  if (run.status !== 0) return { ok: false, detail: run.stderr.trim().split(/\r?\n/).at(-1) };
  const found = JSON.parse(run.stdout);
  return {
    ok: found.sized && found.length_cs[0] === found.length_cs[1] && found.worst <= allowed * found.pixels,
    detail: `${found.frames[0]} and ${found.frames[1]} frames, at most ${found.worst} of ${found.pixels} pixels differ`,
  };
}

// A PNG file's width and height, from its header
const pngSize = (bytes) => bytes && bytes.length > 24 ? `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` : 'none';
const sha256 = (bytes) => bytes ? createHash('sha256').update(bytes).digest('hex') : 'none';
const shownScene = async () => Buffer.from(await cdp.evaluate(`(() => {
  const bytes = window.__scene.shown ?? new Uint8Array();
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
})()`), 'base64');

// A value for each control that shows on the diorama, with what it needs set
// first to show. Data options that would ask for map data or weather the
// recordings don't hold leave them out
const TRIES = {
  aspect: { value: 'square' },
  palette: { value: 'aap-64' },
  season: { value: 'winter' },
  weather: { value: 'overcast' },
  time: { value: '21:30' },
  mesher: { value: 'smooth' },
  'block-height': { value: 2 },
  occlusion: { value: 0 },
  'soft-shadows': { value: 0 },
  'god-rays': { value: 'on', with: { weather: 'clear' } },
  exaggeration: { value: 12 },
  'prop-density': { value: 0 },
  paths: { value: 'off' },
  streams: { value: 'off' },
  strata: { value: 'off' },
  'base-blocks': { value: 12 },
  outlines: { value: 0 },
  shadows: { value: 'off' },
  'night-sky': { value: 'off', with: { time: '23:30', weather: 'clear' } },
  'weather-effects': { value: 'none', with: { weather: 'rain' } },
  sun: { value: '90,20' },
  'route-colour': { value: '#00ff00' },
  'route-width': { value: 4 },
  'route-hidden': { value: 'off', with: { pitch: 12 } },
  markers: { value: 'none' },
  pitch: { value: 60 },
  turn: { value: 90 },
  zoom: { value: 1.5 },
  detail: { value: 40, with: { 'no-map-data': true } },
  'no-map-data': { value: true },
  padding: { value: '30,800', with: { 'no-map-data': true } },
  footprint: { value: 'north', with: { 'no-map-data': true } },
  'no-weather': { value: true },
  times: { value: 'none' },
  'trim-start': { value: '300m', with: { 'no-map-data': true, 'no-weather': true } },
  'trim-end': { value: '300m', with: { 'no-map-data': true, 'no-weather': true } },
  scale: { value: 6, still: true },
  size: { value: '640x480' },
  'safe-area': { value: '20', still: true },
  background: { value: '#ff0000' },
  overlay: { value: 'title,date', still: true },
  'no-attribution': { value: true, still: true },
  panel: { value: 'none', still: true },
  title: { value: 'Grań & Co', still: true },
  'title-size': { value: 'small', still: true },
  subtitle: { value: 'Łódź', still: true },
  date: { value: 'Midsummer', still: true },
  'date-format': { value: 'iso', still: true },
  stats: { value: 'gain,pace', still: true },
  units: { value: 'imperial', still: true },
  layout: { value: 'stacked', still: true },
  'credit-extra': { value: 'example.com', still: true },
  duration: { value: 4, gif: true },
  intro: { value: 1, gif: true },
  hold: { value: 2, gif: true },
  'loop-back': { value: true, gif: true },
  fps: { value: 12, gif: true },
  'step-fps': { value: 6, gif: true },
  orbit: { value: 0, gif: true },
  pace: { value: 'time', gif: true },
  'gif-scale': { value: 1, gif: true },
  loop: { value: 'once', gif: true },
};
// GIF options the live diorama also plays with
const PLAYED = ['duration', 'intro', 'hold', 'loop-back', 'orbit', 'pace'];
// A theme in Polish, as the configuration guide has it
const POLISH = `[labels]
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
`;
const REBUILDS = ['detail', 'no-map-data', 'padding', 'footprint', 'times', 'trim-start', 'trim-end'];

async function key(key, code = key, keyCode = 0, text) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, text });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
}

// What a screen reader is told about an element: its name and description
async function spoken(selector) {
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
  return { name: nodes[0]?.name?.value ?? '', description: nodes[0]?.description?.value ?? '' };
}

// Presses Tab until `focused` holds
async function tabTo(focused, presses = 40) {
  for (let i = 0; i < presses; i++) {
    await key('Tab', 'Tab', 9);
    if (await cdp.evaluate(focused)) return true;
  }
  return false;
}

// Unticks a map data server's box as a visitor would
async function untick(server) {
  await cdp.evaluate(`(() => {
    const box = document.querySelector('[data-server="${server}"]');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
  })()`);
  await cdp.evaluate('window.__controls.settled()');
}

// The window's size, and the browser's text size in pixels. A phone has a
// touch screen, so its pointer is coarse
async function size(screen, text) {
  await cdp.send('Emulation.setDeviceMetricsOverride', screen);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: screen.mobile, maxTouchPoints: screen.mobile ? 5 : 1 });
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: text, fixed: Math.round(text * 0.8125) } });
}

const sideways = () => cdp.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');

// The page's tabs, in order
const TAB_IDS = ['scene', 'land', 'route', 'text', 'export'];

// Shows a tab with its fold open, or closed
const showTab = (tab, open = true) => cdp.evaluate(`(() => {
  window.__controls.tab(${JSON.stringify(tab)});
  document.querySelectorAll('details.more').forEach((details) => (details.open = ${open}));
  return window.__controls.settled();
})()`);

// Whether the words on show name no flag, such as --scale, outside the
// section that gives the command, with the ones found
async function flagless() {
  const found = await cdp.evaluate(`(() => {
    const command = document.getElementById('command-set');
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || command?.contains(parent) || parent.closest('script, style, svg') || !parent.checkVisibility()) continue;
      for (const match of node.textContent.matchAll(/--[a-z]/gi)) found.push(node.textContent.slice(Math.max(0, match.index - 20), match.index + 20));
    }
    return found;
  })()`);
  return [found.length === 0, found.join(' | ')];
}

// The accessibility scan's serious and critical findings, shadow roots
// included. With --shots every finding is printed
async function scan(rules) {
  await cdp.evaluate(`${AXE}\n;true`);
  const only = rules
    ? { type: 'rule', values: rules }
    : { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] };
  const found = await cdp.evaluate(`axe.run(document, {
    runOnly: ${JSON.stringify(only)},
  }).then(({ violations }) => violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.slice(0, 3).map(({ target }) => target.flat().join(' ')) })))`);
  if (SHOTS) for (const { id, impact, nodes } of found) console.log(`     scan: ${impact} ${id} (${nodes.join(', ')})`);
  return found.filter(({ impact }) => ['serious', 'critical'].includes(impact));
}

const scanned = (found) => [found.length === 0, found.map(({ id, nodes }) => `${id}: ${nodes.join(', ')}`).join(' | ')];

// The contrast part of the scan, in the light theme
async function lightContrast() {
  await colourScheme('light');
  const found = await scan(['color-contrast']);
  await colourScheme('dark');
  return scanned(found);
}

// What has focus, in words, whether it shows an outline, and whether it is
// on screen and not covered
const FOCUSED = `(() => {
  const element = document.activeElement;
  if (!element || element === document.body) return { name: 'body' };
  if (element.id === 'hike') return { name: 'diorama', outline: true, seen: true, inside: true };
  const option = element.closest('[data-option]')?.dataset.option;
  const name = element.dataset.server ? 'server ' + element.dataset.server
    : element.dataset.sample ? 'sample ' + element.dataset.sample
    : element.dataset.look ? 'look ' + element.dataset.look
    : option ? 'option ' + option + (element.type === 'checkbox' && element.closest('fieldset') ? ' ' + element.value : '')
    : element.tagName === 'SUMMARY' ? 'fold ' + (element.parentElement.dataset.more ?? element.textContent)
    : element.id || element.tagName.toLowerCase();
  const ring = element.id === 'file' ? document.getElementById('drop') : element;
  const style = getComputedStyle(ring);
  const box = ring.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return {
    name,
    closed: element.tagName === 'SUMMARY' && !element.parentElement.open,
    // A time field's clock button has the focus inside it, and the browser rings it
    outline: (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || (element.type === 'time' && !element.matches(':focus')),
    seen: !!hit && (ring.contains(hit) || hit.contains(ring) || !!element.labels?.[0]?.contains(hit)),
    inside: box.bottom > 0 && box.top < innerHeight,
  };
})()`;

// Tabs through the whole page with a hike shown, once for each tab, opening
// its fold on the way. Every control must be reached, show its focus and
// not be covered
async function tabWalk(at, { gif = false } = {}) {
  await open();
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  check(`${at}: the diorama shows for the walk`, await ready(), await cdp.evaluate("document.getElementById('hike').dataset.state"));
  if (gif) await chooseFormat('gif');
  const orders = {};
  for (const tab of TAB_IDS) {
    await showTab(tab, false);
    await cdp.evaluate('document.activeElement?.blur(); window.scrollTo(0, 0)');
    const order = [];
    const unseen = [];
    for (let i = 0; i < 400; i++) {
      await key('Tab', 'Tab', 9);
      await sleepFor(30);
      const focused = await cdp.evaluate(FOCUSED);
      if (focused.name === 'body' || (order.length && focused.name === order[0])) break;
      order.push(focused.name);
      if (!focused.outline || !focused.seen || !focused.inside) {
        unseen.push(`${focused.name}${focused.outline ? '' : ' (no outline)'}${focused.seen && focused.inside ? '' : ' (covered)'}`);
      }
      if (focused.closed) await key('Enter', 'Enter', 13, '\r');
    }
    const wanted = await cdp.evaluate(`[...document.querySelectorAll('#controls [data-option]')].filter((control) => control.offsetParent)
      .flatMap((control) => control.dataset.kind === 'choices'
        ? [...control.querySelectorAll('input')].map((box) => 'option ' + control.dataset.option + ' ' + box.value)
        : ['option ' + control.dataset.option])
      .concat([...document.querySelectorAll('[data-server]')].filter((box) => box.offsetParent).map((box) => 'server ' + box.dataset.server),
        [...document.querySelectorAll('[data-look]')].filter((button) => button.offsetParent).map((button) => 'look ' + button.dataset.look),
        ['tab-${tab}', 'fold ${tab}', 'remember', 'reset-all', 'diorama'])`);
    wanted.push(gif ? 'download-gif' : 'download-png');
    if (tab === 'export') wanted.push('fold ways');
    const missed = wanted.filter((name) => !order.includes(name));
    check(`${at}, ${tab} tab: Tab reaches every control`, missed.length === 0, missed.join(', '));
    check(`${at}, ${tab} tab: each one shows its focus on screen`, unseen.length === 0, unseen.join(', '));
    orders[tab] = order;
  }
  return orders;
}

// A one-finger swipe from this point, by dx and dy
async function swipe({ x, y }, dx, dy) {
  const steps = 10;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }] });
    await sleepFor(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleepFor(400);
}

async function downloaded(name) {
  for (let i = 0; i < 100; i++) {
    const found = (await readdir(downloads)).includes(name);
    if (found) {
      await sleepFor(200);
      return readFile(join(downloads, name));
    }
    await sleepFor(100);
  }
  return undefined;
}

try {
  // The first view
  await reducedMotion(false);
  await open();
  const first = await shown();
  check('first view: an empty frame and nothing to build', first.empty && first.hike === null && !first.building && !first.error);
  check('first view: nothing is fetched but the page', state.seen.every(({ url }) => !SERVICE.test(new URL(url, ORIGIN).pathname) &&
    !url.includes('/samples/') && !url.includes('/looks/')));
  check('first view: no flag names in its words', ...(await flagless()));
  // The weight limit counts the files the page names. The browser must fetch
  // those and nothing else, so the scene worker starts with the first hike
  // The limit counts both icons, and a browser fetches one of them, or none
  // when it has no tab to show it in
  const icon = (path) => /^\/favicon\.(?:ico|svg)$/.test(path);
  const weighed = (await firstView(SITE)).filter((path) => !icon(path)).toSorted();
  const fetched = (seen) => [...new Set(seen.map(({ url }) => new URL(url, ORIGIN).pathname).map((path) => (path === '/' ? '/index.html' : path)))]
    .filter((path) => !icon(path)).toSorted();
  check('first view: it fetches the files the weight limit counts, and no others', JSON.stringify(fetched(state.seen)) === JSON.stringify(weighed),
    `fetched ${fetched(state.seen).join(' ')}; counted ${weighed.join(' ')}`);
  const visits = state.seen.length;
  await open();
  const again = fetched(state.seen.slice(visits));
  check('first view: a second visit fetches no other file', again.every((path) => weighed.includes(path)), again.join(' '));
  await cdp.send('Accessibility.enable');
  const fileField = await spoken('#file');
  check('first view: the file field is named by its two lines, with the privacy note as its description',
    fileField.name === 'Drop a GPX file here Or pick one' && fileField.description.startsWith('Your file stays in your browser.'), JSON.stringify(fileField));
  // A browser may put a space before the comma, which is read the same
  const sampleName = (await spoken('[data-sample]')).name;
  check('first view: a sample\'s name and place are read apart', sampleName.replace(' ,', ',') === `${samples[0].name}, ${samples[0].where} · ${samples[0].distance}`, sampleName);
  await shot('1-empty');

  // A dropped GPX file
  state.seen.length = 0;
  await drop([files.walk]);
  await settled();
  const walk = await scene();
  check('drop: the scene is built', (await cdp.evaluate('window.__scene.state')) === 'built' && walk.length > 0);
  check('drop: it shows live', await ready());
  check('drop: the looks\' pictures load once a hike shows', await cdp.waitFor(
    "[...document.querySelectorAll('.look img')].every((picture) => picture.complete && picture.naturalWidth === 216)", 10000));
  check('drop: the services were asked', services_asked().length > 0);
  check('drop: it plays by itself', await cdp.waitFor("window.__events.includes('isotrail-play')", 5000));
  const built = await shown();
  check('drop: no notes for a complete track', built.notes.length === 0, built.notes.join(' | '));
  await shot('2-built');

  // The scene file it hands back
  await cdp.evaluate("document.getElementById('download').click()");
  const file = await downloaded('walk.itb');
  check('download: named after the file, the scene\'s own bytes', file?.equals(walk), file ? `${file.length} against ${walk.length} bytes` : 'nothing downloaded');

  // A track without times, with notes
  await drop([files.untimed]);
  await settled();
  await ready();
  const untimed = await shown();
  check('notes: a track without times says so', untimed.notes.includes('The track has no timestamps, so time-based features are off.') &&
    untimed.notes.includes('The track has no times, so the weather is left out.'), untimed.notes.join(' | '));
  await shot('3-notes');

  // The samples, from the site alone
  for (const sample of samples) {
    await open();
    state.seen.length = 0;
    asked.length = 0;
    await cdp.evaluate(`document.querySelector('[data-sample="${sample.slug}"]').click()`);
    check(`sample ${sample.slug}: shows live`, await ready());
    const elsewhere = asked.filter((url) => !url.startsWith(`${ORIGIN}/`) && !/^(blob|data):/.test(url));
    check(`sample ${sample.slug}: no data service is asked`, services_asked().length === 0 && elsewhere.length === 0, elsewhere.join(', '));
    check(`sample ${sample.slug}: its scene file comes from the site`, state.seen.some(({ url }) => url === `/samples/${sample.slug}.itb`));
    const links = await cdp.evaluate("[document.getElementById('download').getAttribute('href'), document.getElementById('gpx').hidden ? null : document.getElementById('gpx').getAttribute('href')]");
    check(`sample ${sample.slug}: its scene and GPX files can be downloaded`, links[0] === `/samples/${sample.slug}.itb` && links[1] === `/samples/${sample.slug}.gpx`, JSON.stringify(links));
    if (sample === samples[0]) {
      await shot('4-sample');
      const worker = () => cdp.evaluate('window.__scenes.started');
      check('sample: the scene worker has not started with the diorama up', !(await worker()));
      const at = await cdp.evaluate(`(() => {
        const { x, y, width, height } = document.getElementById('tab-scene').getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      check('sample: a press on the controls starts it', await worker());
    }
  }

  // The keyboard alone, under reduced motion
  await reducedMotion(true);
  await open();
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
  chooser = undefined;
  check('keyboard: Tab reaches the drop zone', await tabTo("document.activeElement?.id === 'file'"));
  await key('Enter', 'Enter', 13, '\r');
  for (let i = 0; i < 30 && !chooser; i++) await sleepFor(100);
  if (!chooser) {
    await key(' ', 'Space', 32, ' ');
    for (let i = 0; i < 30 && !chooser; i++) await sleepFor(100);
  }
  check('keyboard: a key opens the file chooser', !!chooser);
  if (chooser) await cdp.send('DOM.setFileInputFiles', { files: [files.walk], backendNodeId: chooser.backendNodeId });
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: false });
  await settled();
  check('keyboard: the chosen file is built and shown', await ready());
  await sleepFor(3000);
  check('reduced motion: a built hike doesn\'t play by itself', !(await cdp.evaluate("window.__events.includes('isotrail-play')")));
  check('keyboard: Tab reaches the diorama', await tabTo("document.getElementById('hike').shadowRoot?.activeElement?.tagName === 'CANVAS'"));
  const before = await hash();
  await key('ArrowLeft', 'ArrowLeft', 37);
  await key('ArrowLeft', 'ArrowLeft', 37);
  await sleepFor(500);
  check('keyboard: arrows turn it', (await hash()) !== before);
  await key(' ', 'Space', 32, ' ');
  check('keyboard: Space plays it', await cdp.waitFor("window.__events.includes('isotrail-play')", 5000));
  // The main button comes after the diorama and its own buttons. Enter is
  // only pressed where it was reached, as the diorama's credit holds links
  await rm(join(downloads, 'walk.png'), { force: true });
  const onButton = await tabTo("document.activeElement?.id === 'download-png'", 15);
  check('keyboard: Tab reaches the main button after the diorama', onButton);
  if (onButton) await key('Enter', 'Enter', 13, '\r');
  const keyed = onButton ? await downloaded('walk.png') : undefined;
  check('keyboard: Enter on the main button saves walk.png', keyed?.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    keyed ? `${keyed.length} bytes` : 'nothing downloaded');
  await cdp.evaluate('window.__controls.settled()');
  check('keyboard: the main button keeps the focus once the file is saved', (await cdp.evaluate('document.activeElement?.id')) === 'download-png',
    await cdp.evaluate('document.activeElement?.id || document.activeElement?.tagName'));
  // The scene file is in the last tab, under Other ways to save
  await rm(join(downloads, 'walk.itb'), { force: true });
  check('keyboard: Tab reaches the tabs', await tabTo("document.activeElement?.getAttribute('role') === 'tab'"));
  await key('End', 'End', 35);
  check('keyboard: End chooses the Export tab', await cdp.evaluate("document.activeElement?.id === 'tab-export' && !document.getElementById('panel-export').hidden"));
  const onWays = await tabTo("document.activeElement?.parentElement?.id === 'command-set'");
  check('keyboard: Tab reaches Other ways to save', onWays);
  if (onWays) await key('Enter', 'Enter', 13, '\r');
  const onScene = onWays && await tabTo("document.activeElement?.id === 'download'", 2);
  check('keyboard: Enter opens it, and Tab reaches the scene file', onScene);
  if (onScene) await key('Enter', 'Enter', 13, '\r');
  check('keyboard: Enter downloads the scene file', onScene && (await downloaded('walk.itb'))?.equals(await scene()));
  await cdp.evaluate("document.getElementById('command-set').open = false");
  await open();
  check('keyboard: Tab reaches a sample', await tabTo(`document.activeElement?.dataset?.sample === '${samples[1].slug}'`));
  await key('Enter', 'Enter', 13, '\r');
  check('keyboard: Enter shows the sample', await ready());
  await sleepFor(3000);
  check('reduced motion: a sample doesn\'t play by itself', !(await cdp.evaluate("window.__events.includes('isotrail-play')")));
  await reducedMotion(false);

  // The controls, under reduced motion so the picture holds still
  await reducedMotion(true);
  await open();
  const described = JSON.parse(await readFile(join(ROOT, 'site', 'src', 'options.json'), 'utf8')).map(({ name }) => name);
  const placed = await cdp.evaluate('({ shown: window.__controls.shown, leftOut: window.__controls.leftOut, later: window.__controls.later })');
  const every = [...placed.shown, ...placed.leftOut, ...placed.later];
  check('controls: every option is a control, left out or for later, and nothing else',
    every.length === described.length && new Set(every).size === every.length && described.every((name) => every.includes(name)),
    JSON.stringify({ missing: described.filter((name) => !every.includes(name)), extra: every.filter((name) => !described.includes(name)) }));
  check('controls: the left-out list is the page\'s own',
    JSON.stringify(placed.leftOut.toSorted()) === JSON.stringify(['cache-dir', 'ffmpeg', 'heading', 'offline', 'overpass-url', 'terrain-url', 'weather-url']),
    placed.leftOut.join(', '));
  // The layout's own check, which stops the page from starting, on lists
  // that don't fit it
  const laidOut = layoutPlaced();
  const fits = unplaced([...laidOut, 'crf', 'preset', ...placed.leftOut], placed.leftOut, ['crf', 'preset']);
  check('layout: fits the options as they are', Object.values(fits).every((names) => names.length === 0), JSON.stringify(fits));
  const unfit = unplaced([...laidOut.filter((name) => name !== 'detail'), 'crf', 'preset', 'brand-new', ...placed.leftOut], placed.leftOut, ['crf', 'preset']);
  check('layout: names an option placed nowhere and one that is gone',
    JSON.stringify(unfit.missing) === '["brand-new"]' && JSON.stringify(unfit.extra) === '["detail"]', JSON.stringify(unfit));
  check('layout: a flag in a message becomes its label',
    plain('--scale 7 doesn\'t divide it; use --scale 6 or --gif-scale=1, not walk--2') === 'pixel size 7 doesn\'t divide it; use pixel size 6 or GIF pixel size 1, not walk--2');

  // The tabs: every panel in the page, one shown, and the arrow keys, Home
  // and End move between them
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  await ready();
  const panels = () => cdp.evaluate(`({
    selected: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab,
    focused: document.activeElement?.dataset.tab,
    shown: [...document.querySelectorAll('[role="tabpanel"]')].filter((panel) => !panel.hidden).map((panel) => panel.dataset.tab),
    all: document.querySelectorAll('[role="tabpanel"]').length,
  })`);
  check('tabs: five panels in the page, Scene shown', JSON.stringify(await panels()) === JSON.stringify({ selected: 'scene', shown: ['scene'], all: 5 }),
    JSON.stringify(await panels()));
  await cdp.evaluate("document.getElementById('tab-scene').focus()");
  const moves = [];
  for (const [name, code, keyCode] of [['ArrowRight', 'ArrowRight', 39], ['ArrowRight', 'ArrowRight', 39], ['End', 'End', 35],
    ['ArrowRight', 'ArrowRight', 39], ['ArrowLeft', 'ArrowLeft', 37], ['Home', 'Home', 36]]) {
    await key(name, code, keyCode);
    const now = await panels();
    moves.push(now.selected === now.focused && JSON.stringify(now.shown) === JSON.stringify([now.selected]) ? now.selected : JSON.stringify(now));
  }
  check('tabs: arrows, Home and End choose and show each tab', JSON.stringify(moves) === JSON.stringify(['land', 'route', 'export', 'scene', 'export', 'scene']),
    moves.join(', '));
  const edges = await cdp.evaluate(`(() => {
    const edge = (id) => getComputedStyle(document.getElementById(id), '::before').boxShadow;
    const probe = document.createElement('i');
    probe.style.color = 'var(--accent)';
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { chosen: edge('tab-scene'), other: edge('tab-land'), accent };
  })()`);
  check('tabs: the chosen tab has an edge in the accent colour, the others none', edges.chosen.includes(edges.accent) && !edges.other.includes(edges.accent),
    JSON.stringify(edges));
  const foldName = (await spoken('#panel-scene details.more > summary')).name;
  check('tabs: a fold\'s name reads its count apart from its words', /^More options ?, \d+ more$/.test(foldName), foldName);
  await cdp.evaluate("window.__controls.tab('export'); document.querySelector('[data-option=\"pitch\"] input[type=\"range\"]').focus()");
  await key('ArrowRight', 'ArrowRight', 39);
  await cdp.evaluate('window.__controls.settled()');
  check('tabs: an arrow key moves the tilt by a whole degree', (await cdp.evaluate("window.__controls.value('pitch')")) === 31,
    String(await cdp.evaluate("window.__controls.value('pitch')")));
  await set('pitch', undefined);
  await cdp.evaluate("window.__controls.tab('scene')");

  // The looks: each sets the season, the weather, the time and the sun, as
  // a hand change would, and As walked gives the first picture back
  const looksFirst = await picture();
  const lookState = () => cdp.evaluate(`({
    values: ['season', 'weather', 'time', 'sun'].map((name) => window.__controls.value(name) ?? null),
    pressed: [...document.querySelectorAll('[data-look][aria-pressed="true"]')].map((button) => button.dataset.look),
  })`);
  check('looks: As walked shows as chosen at first', JSON.stringify((await lookState()).pressed) === '["walked"]');
  const pressLook = (id) => cdp.evaluate(`document.querySelector('[data-look="${id}"]').click(); window.__controls.settled()`);
  for (const [id, values] of [['golden', [null, 'clear', null, '250,6']], ['winter', ['winter', 'snow', null, null]]]) {
    await pressLook(id);
    const looked = await lookState();
    check(`looks: ${id} sets its values, and shows as chosen`, JSON.stringify(looked) === JSON.stringify({ values, pressed: [id] }), JSON.stringify(looked));
    check(`looks: ${id} changes the picture`, (await picture()) !== looksFirst);
  }
  await set('time', '21:30');
  check('looks: a hand change leaves no look chosen', JSON.stringify(await lookState()) === JSON.stringify({ values: ['winter', 'snow', '21:30', null], pressed: [] }),
    JSON.stringify(await lookState()));
  await pressLook('walked');
  check('looks: As walked gives the first picture back', (await picture()) === looksFirst && JSON.stringify((await lookState()).pressed) === '["walked"]');
  check('looks: nothing new is kept', (await cdp.evaluate('window.__controls.kept()')) === null, JSON.stringify(await cdp.evaluate('window.__controls.kept()')));
  await cdp.evaluate('window.__controls.reset()');
  await open();

  // Each control that changes a finished scene is tried on a sample walk,
  // which has paths, streams and lakes and asks no data service. The ones
  // that build the scene again are tried on the dropped file, whose
  // services are the recordings
  const tryEach = async (names) => {
    for (const name of names) {
      const tried = TRIES[name];
      check(`control ${name}: has a value to try`, !!tried);
      if (!tried) continue;
      await cdp.evaluate('window.__controls.reset()');
      for (const [other, value] of Object.entries(tried.with ?? {})) await set(other, value);
      // The GIF's settings reach its job, and the play button for some
      if (tried.gif) {
        await chooseFormat('gif');
        await set(name, tried.value);
        const reached = await cdp.evaluate(`({
          problem: window.__controls.problem(${JSON.stringify(name)}) || (document.getElementById('still-problem').hidden ? '' : document.getElementById('still-problem').textContent),
          value: window.__gifs.options?.[${JSON.stringify(name)}],
          attribute: document.getElementById('hike').getAttribute(${JSON.stringify(name)}),
        })`);
        check(`control ${name}: reaches the GIF`, reached.value === tried.value && !reached.problem, JSON.stringify(reached));
        const played = PLAYED.includes(name);
        check(`control ${name}: ${played ? 'plays on the diorama' : 'leaves the diorama as it is'}`,
          played ? reached.attribute === String(tried.value) : reached.attribute === null, String(reached.attribute));
        await chooseFormat('png');
        if (played) {
          check(`control ${name}: plays only while a GIF is chosen`,
            (await cdp.evaluate(`document.getElementById('hike').getAttribute(${JSON.stringify(name)})`)) === null);
        }
        continue;
      }
      // Shown only in the still
      if (tried.still) await showing('still');
      const before = await picture();
      const sceneBefore = await shownScene();
      const seen = services_asked().length;
      await set(name, tried.value);
      const problem = await cdp.evaluate(`window.__controls.problem(${JSON.stringify(name)})`);
      const after = await picture();
      check(`control ${name}: changes the picture`, after !== before && !problem, problem);
      const rebuilt = services_asked().length - seen;
      if (REBUILDS.includes(name)) {
        check(`control ${name}: builds the scene again`, !(await shownScene()).equals(sceneBefore));
        await cdp.evaluate('window.__controls.reset()');
        for (const [other, value] of Object.entries(tried.with ?? {})) await set(other, value);
        const warm = services_asked().length;
        await set(name, tried.value);
        check(`control ${name}: again with a warm cache, with no request`, services_asked().length === warm && (await picture()) === after,
          `${services_asked().length - warm} requests, ${rebuilt} the first time`);
      } else {
        check(`control ${name}: with no request`, rebuilt === 0, `${rebuilt} requests`);
      }
      if (tried.still) await showing('live');
    }
  };
  check('controls: those that build again are controls', REBUILDS.every((name) => placed.shown.includes(name)));
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  await ready();
  const samplePicture = await picture();
  await shot('8-controls');
  await tryEach(placed.shown.filter((name) => name !== 'theme' && !REBUILDS.includes(name)));
  await cdp.evaluate('window.__controls.reset()');
  check('controls: reset gives the sample\'s first picture back exactly', (await picture()) === samplePicture);
  await drop([files.walk]);
  await settled();
  await ready();
  const firstPicture = await picture();
  await tryEach(REBUILDS);
  await cdp.evaluate('window.__controls.reset()');
  check('controls: reset gives the first picture back exactly', (await picture()) === firstPicture);

  // The view, from the keyboard
  await tabTo("document.getElementById('hike').shadowRoot?.activeElement?.tagName === 'CANVAS'");
  await key('ArrowLeft', 'ArrowLeft', 37);
  check('camera: the turn field follows the diorama',
    await cdp.waitFor("window.__controls.value('turn') === 10", 3000), String(await cdp.evaluate("window.__controls.value('turn')")));
  await cdp.evaluate("document.getElementById('hike').shadowRoot.activeElement?.blur()");
  await cdp.evaluate('window.__controls.reset()');
  check('camera: reset turns it back', (await picture()) === firstPicture);

  // Palette and theme files
  const bad = { palette: join(temp, 'bad.hex'), theme: join(temp, 'bad.toml') };
  const good = { palette: join(temp, 'lospec.hex'), theme: join(temp, 'green.toml') };
  await writeFile(bad.palette, 'ff0000\nzzzzzz\n');
  await writeFile(good.palette, '000000\n1d2b53\n7e2553\n008751\nab5236\n5f574f\nc2c3c7\nfff1e8\nff004d\nffa300\nffec27\n00e436\n29adff\n83769c\nff77a8\nffccaa\n');
  await writeFile(bad.theme, '[route]\nshade = 1\n');
  await writeFile(good.theme, '[route]\ncolour = "#00ff00"\n');
  const choose = async (input, path) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: input });
    await cdp.send('DOM.setFileInputFiles', { files: [path], nodeId });
    await cdp.evaluate('new Promise((resolve) => setTimeout(resolve, 100)).then(() => window.__controls.settled())');
  };
  await choose('#palette-input', bad.palette);
  check('palette file: a bad one gets the tool\'s message',
    (await cdp.evaluate("window.__controls.problem('palette')")) === 'Can\'t read the palette bad.hex: line 2: expected a colour as RRGGBB, found "zzzzzz".',
    await cdp.evaluate("window.__controls.problem('palette')"));
  check('palette file: a bad one changes nothing', (await picture()) === firstPicture);
  await choose('#palette-input', good.palette);
  check('palette file: a good one is used', (await picture()) !== firstPicture && (await cdp.evaluate("window.__controls.problem('palette')")) === '');
  const cards = () => cdp.evaluate(`[...document.querySelectorAll('[data-option="palette"] label')].filter((card) => !card.hidden)
    .map((card) => (card.querySelector('input').checked ? '*' : '') + card.querySelector('.name').textContent)`);
  const withFile = await cards();
  check('palette file: its card shows its name, ticked', withFile.at(-1) === '*lospec.hex' && !withFile.some((name) => /file/i.test(name)), withFile.join(', '));
  await cdp.evaluate('window.__controls.reset()');
  const errorsBefore = cdp.exceptions.length;
  await set('palette', 'file');
  const noFile = await cards();
  check('palette file: none chosen leaves the default, and no card for it',
    (await cdp.evaluate("window.__controls.value('palette') ?? null")) === null && noFile[0].startsWith('*') && noFile.length === 4 &&
    cdp.exceptions.length === errorsBefore && (await picture()) === firstPicture, noFile.join(', '));
  await choose('#option-theme', bad.theme);
  check('theme file: a bad one gets the tool\'s message',
    (await cdp.evaluate("window.__controls.problem('theme')")) === 'The theme bad.toml: unknown key "shade" in the [route] table.',
    await cdp.evaluate("window.__controls.problem('theme')"));
  check('theme file: a bad one changes nothing', (await picture()) === firstPicture);
  await choose('#option-theme', good.theme);
  check('theme file: a good one is used', (await picture()) !== firstPicture && (await cdp.evaluate("window.__controls.problem('theme')")) === '');
  await cdp.evaluate('window.__controls.reset()');
  check('files: reset leaves neither', (await picture()) === firstPicture);

  // The still, with its text, in place of the live view, and its PNG files
  await showing('still');
  const stillPicture = await picture();
  check('still: shown in place of the live view', stillPicture !== firstPicture &&
    await cdp.evaluate("!document.getElementById('still').hidden && window.__stills.previews > 0"));
  await shot('10-still');
  const saves = async (names) => {
    for (const name of names) await rm(join(downloads, name), { force: true });
    const stills = await downloadPngs();
    const files = [];
    for (const name of names) files.push(await downloaded(name));
    return { stills, files };
  };
  const one = await saves(['walk.png']);
  check('png: one file named after the GPX file, as the tool names it', pngSize(one.files[0]) === '1920x1080' &&
    one.stills.saved.length === 1 && sha256(one.files[0]) === one.stills.saved[0].sha256, `${pngSize(one.files[0])}, ${JSON.stringify(one.stills.saved)}`);
  check('png: it is the still shown', await cdp.evaluate(`fetch(document.getElementById('still').src).then((r) => r.arrayBuffer()).then((b) => b.byteLength)`) === one.files[0]?.length);
  await set('aspect', 'story,wide');
  check('png: the button says how many files', (await cdp.evaluate("document.getElementById('download-png').textContent")) === 'Download the 2 PNGs');
  check('png: the frame shows the first shape', (await cdp.evaluate("document.getElementById('hike').getAttribute('aspect')")) === 'story');
  const two = await saves(['walk-story.png', 'walk-wide.png']);
  check('png: one file per shape, named as the tool names them',
    pngSize(two.files[0]) === '1080x1920' && pngSize(two.files[1]) === '1920x1080' &&
    two.files.every((file, at) => sha256(file) === two.stills.saved[at]?.sha256), JSON.stringify(two.stills.saved));
  await set('size', '600x450,960x540');
  check('png: sizes take the place of the shapes', await cdp.evaluate(`(() => {
    const boxes = [...document.querySelectorAll('[data-option="aspect"] input')];
    return boxes.every((box) => box.disabled) && document.getElementById('hike').getAttribute('aspect') === '600:450';
  })()`));
  const sized = await saves(['walk-600x450.png', 'walk-960x540.png']);
  check('png: one file per size', pngSize(sized.files[0]) === '600x450' && pngSize(sized.files[1]) === '960x540', JSON.stringify(sized.stills.saved));
  await cdp.evaluate('window.__controls.reset()');
  await set('aspect', 'story');
  await set('scale', 12);
  const crowded = await cdp.evaluate(`({
    notes: [...document.querySelectorAll('#still-notes li')].map((li) => li.textContent),
    caption: document.getElementById('caption').hidden ? '' : document.getElementById('caption-text').textContent,
  })`);
  check('png: text that doesn\'t fit is said as the tool says it',
    crowded.notes.length === 1 && crowded.notes[0].startsWith("The text didn't fit the story image at pixel size 12, so it has"), crowded.notes.join(' | '));
  check('png: a credit left out is given for the caption', crowded.caption.startsWith('©'), crowded.caption);
  await set('scale', 7);
  check('png: a scale that doesn\'t divide the image gets the tool\'s message, naming the control',
    (await cdp.evaluate("document.getElementById('still-problem').textContent")).startsWith('Pixel size 7 doesn'),
    await cdp.evaluate("document.getElementById('still-problem').textContent"));
  check('png: no flag names in the messages', ...(await flagless()));
  await cdp.evaluate('window.__controls.reset()');
  await cdp.evaluate('window.__maxPixels = 1000000');
  const refused = await saves([]);
  check('png: a still too large for the device is refused, and says why',
    refused.stills.problem?.reason === 'memory' && refused.stills.saved.length === 0 &&
    (await cdp.evaluate("document.getElementById('still-problem').textContent")).includes('more than this device can hold'),
    JSON.stringify(refused.stills.problem));
  await cdp.evaluate('delete window.__maxPixels');
  const after = await saves(['walk.png']);
  check('png: the page goes on after a refusal', pngSize(after.files[0]) === '1920x1080' &&
    (await cdp.evaluate("document.getElementById('still-problem').hidden")));
  await showing('live');
  check('still: the switch gives the live view back', (await picture()) === firstPicture);

  // GIFs: the switch, a download, a cancel, the size warning, the limit and
  // a scene that changes while one is made
  const GIF_ONLY = ['duration', 'orbit', 'loop-back', 'intro', 'hold', 'pace', 'fps', 'step-fps', 'gif-scale', 'loop'];
  const shownGroups = async () => {
    await showTab('export');
    return cdp.evaluate(`({
      shown: ${JSON.stringify(GIF_ONLY)}.filter((name) => document.querySelector('[data-option="' + name + '"]').checkVisibility()),
      note: !document.getElementById('gif-note').hidden,
      png: !document.getElementById('download-png').hidden,
      gif: !document.getElementById('download-gif').hidden,
    })`);
  };
  const asPng = await shownGroups();
  check('gif: GIF-only controls don\'t show with PNG', asPng.shown.length === 0 && asPng.note && asPng.png && !asPng.gif, JSON.stringify(asPng));
  await chooseFormat('gif');
  const asGif = await shownGroups();
  check('gif: GIF-only controls show with GIF, with the GIF button', asGif.shown.length === GIF_ONLY.length && !asGif.note && !asGif.png && asGif.gif,
    JSON.stringify(asGif));
  await chooseFormat('png');
  await cdp.evaluate("document.getElementById('make-gif').click()");
  check('gif: "Make a GIF instead" chooses GIF', await cdp.evaluate(`window.__controls.settled().then(() =>
    document.querySelector('input[name="format"][value="gif"]').checked && !document.getElementById('download-gif').hidden)`));
  check('gif: its button hides, and focus goes on to the length', (await cdp.evaluate("document.activeElement?.closest('[data-option]')?.dataset.option")) === 'duration',
    await cdp.evaluate('document.activeElement?.outerHTML.slice(0, 80)'));
  await cdp.evaluate("window.__controls.tab('text'); document.getElementById('show-still').click()");
  await cdp.evaluate('window.__controls.settled()');
  check('still: "Show the still" hides with its note, and focus goes on to the text\'s controls',
    (await cdp.evaluate("document.getElementById('still-note').hidden && document.activeElement?.closest('[data-option]')?.dataset.option")) === 'overlay',
    await cdp.evaluate('document.activeElement?.outerHTML.slice(0, 80)'));
  await showing('live');
  await cdp.evaluate("window.__controls.tab('export')");
  const pauses = () => cdp.evaluate(`['intro', 'hold'].map((name) => {
    const control = document.querySelector('[data-option="' + name + '"]');
    const auto = control.querySelector('button.auto');
    return { value: window.__controls.value(name) ?? null, pressed: auto.getAttribute('aria-pressed'), says: auto.textContent, typed: control.querySelector('.field').value };
  })`);
  const unset = await pauses();
  check('gif: the pauses start at Auto, which says how long they are',
    JSON.stringify(unset) === JSON.stringify([
      { value: null, pressed: 'true', says: '5% of the clip', typed: '' },
      { value: null, pressed: 'true', says: '15% of the clip', typed: '' },
    ]), JSON.stringify(unset));
  await set('duration', 30);
  await set('intro', 5);
  await set('hold', 15);
  const typed = await pauses();
  check('gif: pauses of 5s and 15s are set and reach the GIF',
    typed[0].value === 5 && typed[1].value === 15 && typed.every(({ pressed }) => pressed === 'false') &&
    (await cdp.evaluate('[window.__gifs.options?.intro, window.__gifs.options?.hold].join()')) === '5,15', JSON.stringify(typed));
  await set('intro', undefined);
  await set('hold', undefined);
  await set('duration', undefined);
  const ends = await cdp.evaluate(`['duration', 'fps'].map((name) => {
    const control = document.querySelector('[data-option="' + name + '"]');
    return [control.querySelector('input[type="range"]').max, control.querySelector('.field').max];
  })`);
  check('gif: Length and Frames a second end at a GIF\'s limits', JSON.stringify(ends) === '[["60","60"],["50","50"]]', JSON.stringify(ends));
  await set('aspect', 'square');
  await set('duration', 2);
  await set('fps', 10);
  await rm(join(downloads, 'walk.gif'), { force: true });
  const oneGif = await downloadGifs();
  const gifFile = await downloaded('walk.gif');
  check('gif: one file named after the GPX file, as the tool names it', oneGif.state === 'saved' && gifSize(gifFile) === '1080x1080' &&
    gifFile.length === oneGif.saved[0]?.bytes, `${oneGif.state}, ${gifSize(gifFile)}, ${JSON.stringify(oneGif.saved)}`);
  check('gif: its size is worked out first', oneGif.estimate?.length === 1 && oneGif.estimate[0] > 0, JSON.stringify(oneGif.estimate));
  console.log(`     a 2s square GIF: ${gifFile?.length} bytes, estimated ${Math.round(oneGif.estimate?.[0])}, made in ${Math.round(oneGif.ms)}ms`);
  await set('aspect', 'square,wide');
  check('gif: the button says how many files', (await cdp.evaluate("document.getElementById('download-gif').textContent")) === 'Download the 2 GIFs');
  await set('aspect', 'square');
  await set('duration', 10);
  const progressing = await downloadGifs("window.__gifs.frame > 20");
  await shot('11-gif-making');
  check('gif: progress is shown by frame', await cdp.evaluate(`!document.getElementById('gif-making').hidden &&
    /^Frame \\d+ of 100$/.test(document.getElementById('gif-count').textContent)`), JSON.stringify(progressing));
  await rm(join(downloads, 'walk.gif'), { force: true });
  await cdp.evaluate("document.getElementById('gif-cancel').click()");
  await cdp.waitFor("window.__gifs.state === 'cancelled'", TIMEOUT_MS);
  await sleepFor(500);
  check('gif: cancel stops it and saves nothing', (await cdp.evaluate('window.__gifs.state')) === 'cancelled' &&
    !(await readdir(downloads)).includes('walk.gif') && (await cdp.evaluate("!document.getElementById('download-gif').hidden")));
  check('gif: focus goes from the Cancel button back to the download button', (await cdp.evaluate('document.activeElement?.id')) === 'download-gif',
    await cdp.evaluate('document.activeElement?.id'));
  await set('duration', 2);
  await cdp.evaluate('window.__gifWarnBytes = 1000');
  await downloadGifs("window.__gifs.state === 'asking'");
  check('gif: a large one asks first, with its size', await cdp.evaluate(`!document.getElementById('gif-confirm').hidden &&
    /^This GIF will be about \\d+KB\\.$/.test(document.getElementById('gif-size-text').textContent)`),
    await cdp.evaluate("document.getElementById('gif-size-text').textContent"));
  await shot('12-gif-size');
  await cdp.evaluate("document.getElementById('gif-stop').click()");
  await cdp.waitFor("window.__gifs.state === 'cancelled'", TIMEOUT_MS);
  check('gif: cancel at the question saves nothing', !(await readdir(downloads)).includes('walk.gif'));
  check('gif: focus goes from the question back to the download button', (await cdp.evaluate('document.activeElement?.id')) === 'download-gif',
    await cdp.evaluate('document.activeElement?.id'));
  await downloadGifs("window.__gifs.state === 'asking'");
  await cdp.evaluate("document.getElementById('gif-anyway').click()");
  check('gif: after "Make it anyway", focus is on the Cancel button', (await cdp.evaluate('document.activeElement?.id')) === 'gif-cancel',
    await cdp.evaluate('document.activeElement?.id'));
  await cdp.waitFor("['saved', 'failed'].includes(window.__gifs.state)", 5 * TIMEOUT_MS);
  check('gif: made anyway when asked', (await cdp.evaluate('window.__gifs.state')) === 'saved' && Boolean(await downloaded('walk.gif')));
  await cdp.evaluate('delete window.__gifWarnBytes; window.__gifMaxBytes = 1000');
  const refusedGif = await downloadGifs();
  check('gif: one too large for the device is refused, and says why', refusedGif.state === 'failed' &&
    (await cdp.evaluate("document.getElementById('still-problem').textContent")).includes('more than this device can hold'),
    await cdp.evaluate("document.getElementById('still-problem').textContent"));
  check('gif: no flag names in the refusal', ...(await flagless()));
  await cdp.evaluate('delete window.__gifMaxBytes');
  await set('fps', 55);
  check('gif: a speed the tool refuses for a GIF gets its message at once',
    (await cdp.evaluate("document.getElementById('still-problem').textContent")).startsWith('Frames a second 55 is too fast for a GIF'),
    await cdp.evaluate("document.getElementById('still-problem').textContent"));
  check('gif: no flag names in that message', ...(await flagless()));
  await set('fps', 10);
  await set('duration', 10);
  await downloadGifs('window.__gifs.frame > 10');
  await set('exaggeration', 12);
  await cdp.waitFor("window.__gifs.state === 'cancelled'", TIMEOUT_MS);
  check('gif: a scene that changes stops the GIF and says so', (await cdp.evaluate("document.getElementById('status').textContent")) === 'The scene changed, so the GIF was stopped.',
    await cdp.evaluate("document.getElementById('status').textContent"));
  await chooseFormat('png');
  const backToPng = await shownGroups();
  check('gif: PNG hides the GIF-only controls again', backToPng.shown.length === 0 && backToPng.png && !backToPng.gif &&
    (await cdp.evaluate("document.getElementById('hike').getAttribute('duration')")) === null, JSON.stringify(backToPng));
  await cdp.evaluate('window.__controls.reset()');

  // A key held on a slider that builds the scene again builds it once, when
  // the key comes up. The recordings hold no elevation tiles for the detail
  // it ends on, so that build may fail: only the number of builds counts
  await set('no-map-data', true);
  await cdp.evaluate(`(() => {
    window.__controls.reveal('detail');
    const scenes = window.__scenes;
    const build = scenes.build.bind(scenes);
    window.__built = 0;
    scenes.build = (...args) => {
      window.__built++;
      return build(...args);
    };
    document.getElementById('option-detail').focus();
  })()`);
  for (let i = 0; i < 10; i++) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, autoRepeat: i > 0 });
    await sleepFor(30);
  }
  const whileHeld = await cdp.evaluate('window.__built');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await cdp.evaluate('window.__controls.settled()');
  const held = await cdp.evaluate("({ built: window.__built, detail: window.__controls.value('detail'), state: window.__scene.state })");
  check('controls: a key held on Detail builds the scene once, when it comes up',
    whileHeld === 0 && held.built === 1 && held.detail < 256 && ['built', 'failed'].includes(held.state), JSON.stringify({ whileHeld, ...held }));
  await cdp.evaluate('window.__controls.reset()');

  // The way back to the command line: the command for each shell and the
  // config file, run with the tool, write the page's PNG files. Detail is
  // set by its control here, so the command carries it
  await reducedMotion(true);
  await open(SERVERS);
  await set('detail', 32);
  const named = join(temp, "Tom's walk.gpx");
  await writeFile(named, gpx);
  await drop([named]);
  await settled();
  await ready();
  const polish = join(temp, 'polski.toml');
  await writeFile(polish, POLISH);
  await choose('#palette-input', good.palette);
  await choose('#option-theme', polish);
  for (const [name, value] of [
    ['aspect', 'story,wide'], ['title', 'Grań Rysów! Tom\'s $5 walk'], ['subtitle', 'Łódź'], ['stats', 'distance,gain,time,pace'],
    ['units', 'imperial'], ['panel', 'none'], ['layout', 'column'], ['credit-extra', 'example.com'], ['date-format', 'long'],
    ['turn', 30], ['paths', 'off'],
  ]) await set(name, value);
  await cdp.evaluate("document.getElementById('command-set').open = true");
  await cdp.evaluate('new Promise((resolve) => setTimeout(resolve, 100)).then(() => window.__controls.settled())');
  const command = await cdp.evaluate('window.__command');
  const pngs = ["Tom's walk-story.png", "Tom's walk-wide.png"];
  const page = await saves(pngs);
  check('command: the PNGs are saved', page.files.every(Boolean), JSON.stringify(page.stills.saved));
  check('command: shown for this browser\'s shell, with the files to put beside it',
    (await cdp.evaluate("document.getElementById('command').textContent")) === command.lines?.[process.platform === 'win32' ? 'powershell' : 'sh'] &&
    (await cdp.evaluate("document.getElementById('command-files').textContent")) === "Run it from the folder with Tom's walk.gpx, lospec.hex and polski.toml in it.",
    JSON.stringify(command));
  await rm(join(downloads, 'config.toml'), { force: true });
  await cdp.evaluate("document.getElementById('config-save').click()");
  const config = await downloaded('config.toml');
  check('command: the config file is saved as config.toml', config?.toString() === command.config, config?.toString());
  console.log(`     sh: ${command.lines?.sh}\n     PowerShell: ${command.lines?.powershell}`);

  // The tool, on PATH as its install guide says, asks the same local services
  const toolBuilt = spawnSync('cargo', ['build', '--quiet', '-p', 'isotrail-cli'], { cwd: ROOT, stdio: 'inherit' });
  check('command: the tool builds', toolBuilt.status === 0);
  // In a folder of its own, so no other file or install on PATH is run
  const toolFile = process.platform === 'win32' ? 'isotrail.exe' : 'isotrail';
  const bin = join(temp, 'bin');
  await mkdir(bin, { recursive: true });
  await copyFile(join(ROOT, 'target', 'debug', toolFile), join(bin, toolFile));
  const isotrail = join(bin, toolFile);
  const { env: drawing } = nativeDrawing(BROWSER, WEBGL);
  const toolEnv = {
    ...drawing,
    PATH: `${bin}${delimiter}${drawing.PATH ?? drawing.Path ?? ''}`,
    ISOTRAIL_TERRAIN_URL: SERVERS['terrain-url'],
    ISOTRAIL_OVERPASS_URL: SERVERS['overpass-url'],
    ISOTRAIL_WEATHER_URL: SERVERS['weather-url'],
    ISOTRAIL_CACHE_DIR: join(temp, 'tool-cache'),
    ISOTRAIL_CONFIG: '',
  };
  delete toolEnv.Path;
  const allowed = WEBGL ? 0.005 : 0.0001;
  const sameAsPage = async (folder, label) => {
    for (const [at, name] of pngs.entries()) {
      const wrote = await readFile(join(folder, name)).catch(() => undefined);
      if (!wrote || !page.files[at]) {
        check(`${label}: writes ${name}`, false, wrote ? 'the page saved none' : 'not written');
        continue;
      }
      const ours = decodePng(page.files[at]);
      const theirs = decodePng(wrote);
      let pixels = 0;
      for (let i = 0; i < ours.rgba.length; i += 4) {
        if (ours.rgba.readUInt32LE(i) !== theirs.rgba.readUInt32LE(i)) pixels++;
      }
      const total = ours.rgba.length / 4;
      if (pixels) console.log(`     ${pixels} of ${total} pixels differ`);
      check(`${label}: writes the page's ${name}`, ours.rgba.length === theirs.rgba.length && pixels <= allowed * total,
        `${pixels} of ${total} pixels differ`);
    }
  };
  const folderFor = async (name, extra = {}) => {
    const folder = join(temp, name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "Tom's walk.gpx"), gpx);
    await copyFile(good.palette, join(folder, 'lospec.hex'));
    await copyFile(polish, join(folder, 'polski.toml'));
    for (const [file, text] of Object.entries(extra)) await writeFile(join(folder, file), text);
    return folder;
  };
  // Run while this process serves the tool's requests
  const run = async (label, program, args, cwd) => {
    const child = spawn(program, args, { cwd, env: toolEnv, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const ran = await new Promise((resolve) => {
      child.on('error', (error) => resolve({ error }));
      child.on('exit', (status) => resolve({ status }));
    });
    if (ran.error?.code === 'ENOENT') {
      console.log(`     ${label}: ${program} isn't here, so it isn't tried`);
      return false;
    }
    check(`${label}: the tool runs`, ran.status === 0, `${ran.status ?? ran.error}: ${stderr}`);
    return ran.status === 0;
  };
  const shFolder = await folderFor('in-sh', { 'run.sh': `${command.lines?.sh}\n` });
  if (await run('sh', 'sh', ['run.sh'], shFolder)) await sameAsPage(shFolder, 'the sh command');
  // Windows PowerShell 5.1 reads a script without a byte order mark as the
  // system's code page
  const script = { 'run.ps1': `﻿${command.lines?.powershell}\r\nexit $LASTEXITCODE\r\n` };
  for (const program of process.platform === 'win32' ? ['powershell', 'pwsh'] : ['pwsh']) {
    const folder = await folderFor(`in-${program}`, script);
    if (await run(program, program, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'run.ps1'], folder)) {
      await sameAsPage(folder, `the PowerShell command in ${program}`);
    }
  }
  const configFolder = await folderFor('with-config', { 'config.toml': command.config ?? '' });
  if (await run('config', isotrail, ['render', "Tom's walk.gpx", '--config', 'config.toml'], configFolder)) {
    await sameAsPage(configFolder, 'the config file');
  }
  check('command: the line for the config file names it', command.withConfig?.sh === "isotrail render 'Tom'\\''s walk.gpx' --config config.toml" &&
    command.withConfig?.powershell === "isotrail render 'Tom''s walk.gpx' --config config.toml", JSON.stringify(command.withConfig));

  // The same for GIFs, which the lines name
  await chooseFormat('gif');
  await set('duration', 2);
  await set('fps', 10);
  await cdp.evaluate('window.__controls.settled()');
  const gifCommand = await cdp.evaluate('window.__command');
  const gifNames = ["Tom's walk-story.gif", "Tom's walk-wide.gif"];
  for (const name of gifNames) await rm(join(downloads, name), { force: true });
  const pageGifs = await downloadGifs();
  check('command: the GIFs are saved', pageGifs.state === 'saved' && pageGifs.saved.map((file) => file.name).join() === gifNames.join(), JSON.stringify(pageGifs.saved));
  for (const name of gifNames) await downloaded(name);
  check('command: the lines name the GIF', gifCommand.lines?.sh?.startsWith("isotrail render 'Tom'\\''s walk.gpx' -o 'Tom'\\''s walk.gif' ") &&
    gifCommand.withConfig?.sh === "isotrail render 'Tom'\\''s walk.gpx' -o 'Tom'\\''s walk.gif' --config config.toml", JSON.stringify(gifCommand.lines));
  const sameGifs = async (folder, label) => {
    for (const name of gifNames) {
      const { ok, detail } = sameGif(join(downloads, name), join(folder, name), allowed);
      console.log(`     ${label}, ${name}: ${detail}`);
      check(`${label}: writes the page's ${name}`, ok, detail);
    }
  };
  const gifShFolder = await folderFor('gif-sh', { 'run.sh': `${gifCommand.lines?.sh}\n` });
  if (await run('sh, GIF', 'sh', ['run.sh'], gifShFolder)) await sameGifs(gifShFolder, 'the sh command for GIFs');
  const gifConfigFolder = await folderFor('gif-config', { 'config.toml': gifCommand.config ?? '' });
  if (await run('config, GIF', isotrail, ['render', "Tom's walk.gpx", '-o', "Tom's walk.gif", '--config', 'config.toml'], gifConfigFolder)) {
    await sameGifs(gifConfigFolder, 'the config file for GIFs');
  }
  await chooseFormat('png');

  // A word that Windows PowerShell 5.1 would change gets a note there
  await set('title', 'The "Edge"');
  await cdp.evaluate(`(() => {
    const input = document.querySelector('input[name="shell"][value="powershell"]');
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await cdp.evaluate('window.__controls.settled()');
  check('command: a double quote gets the note for Windows PowerShell',
    (await cdp.evaluate("window.__command.windowsPowerShell === false && !document.getElementById('command-note').hidden")));
  await set('stats', 'none');
  check('command: unticking every stat is refused at the control',
    (await cdp.evaluate("window.__controls.problem('stats')")).startsWith('Tick at least one stat') &&
    (await cdp.evaluate("window.__controls.value('stats')")) === 'distance,gain,time,pace',
    await cdp.evaluate("window.__controls.problem('stats')"));
  await cdp.evaluate('window.__controls.reset()');
  await reducedMotion(false);

  // A sample changed without a download, and servers left out
  const { 'overpass-url': _ours, ...builtIn } = OPTIONS;
  await open(builtIn);
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  await ready();
  state.seen.length = 0;
  asked.length = 0;
  const sample = await picture();
  for (const [name, value] of [['season', 'winter'], ['exaggeration', 3], ['no-weather', true]]) {
    await set(name, value);
    check(`sample: ${name} changes it`, (await picture()) !== sample);
    await set(name, undefined);
  }
  for (const box of ['dresel', 'vk-maps', 'overpass-api']) {
    await cdp.evaluate(`(() => { const box = document.querySelector('[data-server="${box}"]'); box.checked = false; box.dispatchEvent(new Event('change')); })()`);
  }
  await cdp.evaluate('window.__controls.settled()');
  check('servers: none left is said at once',
    (await cdp.evaluate("window.__controls.problem('servers')")).startsWith('None of the Overpass servers left can fetch the map data here'),
    await cdp.evaluate("window.__controls.problem('servers')"));
  const strays = asked.filter((url) => !url.startsWith(`${ORIGIN}/`) && !/^(blob|data):/.test(url));
  check('sample: nothing asked of a data service', services_asked().length === 0 && strays.length === 0, strays.join(', '));
  await shot('9-sample');
  await reducedMotion(false);

  // The settings this browser keeps
  await reducedMotion(true);
  await open();
  const setting = [
    ['aspect', 'square'], ['season', 'winter'], ['paths', 'off'], ['trim-start', '300m'], ['turn', 90],
    ['title', 'Ridge'], ['subtitle', 'East side'], ['date', 'Midsummer'], ['credit-extra', 'example.com'],
  ];
  for (const [name, value] of setting) await set(name, value);
  await untick('vk-maps');
  const kept = await cdp.evaluate('window.__controls.kept()');
  check('kept: the settings set, without the camera or the hike\'s own words',JSON.stringify(kept) === JSON.stringify({
    version: 1,
    remember: true,
    options: { season: 'winter', paths: 'off', 'trim-start': '300m', 'credit-extra': 'example.com', aspect: 'square' },
    skip: ['vk-maps'],
  }), JSON.stringify(kept));
  await open(OPTIONS, { keep: true });
  const back = await cdp.evaluate(`(() => {
    const value = window.__controls.value;
    return {
      values: ['aspect', 'season', 'paths', 'trim-start', 'turn', 'title', 'subtitle', 'date', 'credit-extra'].map(value),
      shape: getComputedStyle(document.getElementById('frame')).getPropertyValue('--shape').trim(),
      attribute: document.getElementById('hike').getAttribute('aspect'),
      box: document.querySelector('[data-server="vk-maps"]').checked,
      notice: document.getElementById('kept').hidden ? null : document.getElementById('kept-text').textContent,
    };
  })()`);
  check('kept: they come back after a reload', JSON.stringify(back.values) === JSON.stringify(['square', 'winter', 'off', '300m', null, null, null, null, 'example.com']) &&
    back.shape === '1 / 1' && back.attribute === 'square' && back.box === false, JSON.stringify(back));
  check('kept: the first screen names them',
    back.notice === 'Your settings from last time are back: Season, Paths, Map data servers, Trim the start, Your own credit line and Shape.', back.notice);
  await cdp.evaluate("document.getElementById('kept-reset').focus(); document.getElementById('kept-reset').click()");
  await cdp.evaluate('window.__controls.settled()');
  check('kept: "Reset them" hides the notice, and focus goes on to the file field',
    await cdp.evaluate("document.getElementById('kept').hidden && document.activeElement?.id === 'file' && window.__controls.kept() === null"),
    await cdp.evaluate('document.activeElement?.id || document.activeElement?.tagName'));
  for (const [name, value] of setting) await set(name, value);
  await untick('vk-maps');
  await cdp.evaluate("document.getElementById('remember').click()");
  const off = JSON.stringify({ version: 1, remember: false });
  check('kept: turning remembering off keeps only that', JSON.stringify(await cdp.evaluate('window.__controls.kept()')) === off,
    JSON.stringify(await cdp.evaluate('window.__controls.kept()')));
  await open(OPTIONS, { keep: true });
  const forgotten = await cdp.evaluate(`({
    aspect: window.__controls.value('aspect') ?? null,
    box: document.querySelector('[data-server="vk-maps"]').checked,
    remember: document.getElementById('remember').checked,
    notice: !document.getElementById('kept').hidden,
  })`);
  check('kept: after a reload, nothing comes back and the switch stays off',
    JSON.stringify(forgotten) === JSON.stringify({ aspect: null, box: true, remember: false, notice: false }), JSON.stringify(forgotten));
  await set('season', 'summer');
  check('kept: nothing is saved while it is off', JSON.stringify(await cdp.evaluate('window.__controls.kept()')) === off);
  await cdp.evaluate("document.getElementById('remember').click()");
  check('kept: turning it on again saves what shows', JSON.stringify((await cdp.evaluate('window.__controls.kept()'))?.options) === JSON.stringify({ season: 'summer' }),
    JSON.stringify(await cdp.evaluate('window.__controls.kept()')));
  await cdp.evaluate('window.__controls.reset()');
  check('kept: reset leaves nothing kept', (await cdp.evaluate('window.__controls.kept()')) === null);
  await chooseFormat('gif');
  await set('duration', 4);
  check('kept: a GIF and its settings', JSON.stringify((await cdp.evaluate('window.__controls.kept()'))?.options) === JSON.stringify({ duration: 4, format: 'gif' }),
    JSON.stringify(await cdp.evaluate('window.__controls.kept()')));
  await open(OPTIONS, { keep: true });
  const gifBack = await cdp.evaluate(`({
    gif: document.querySelector('input[name="format"][value="gif"]').checked,
    shown: !document.querySelector('[data-section="animation"]').hidden,
    duration: window.__controls.value('duration'),
    notice: document.getElementById('kept-text').textContent,
  })`);
  check('kept: the GIF comes back after a reload, and is named', gifBack.gif && gifBack.shown && gifBack.duration === 4 &&
    gifBack.notice === 'Your settings from last time are back: GIF animation and Length.', JSON.stringify(gifBack));
  await cdp.evaluate('window.__controls.reset()');
  check('kept: reset goes back to PNG', (await cdp.evaluate('window.__controls.kept()')) === null &&
    (await cdp.evaluate(`document.querySelector('input[name="format"][value="png"]').checked`)));
  const stored = [
    ['another version', JSON.stringify({ version: 0, options: { aspect: 'square' } })],
    ['a broken one', '{"version": 1, "options": {'],
    ['values the page no longer takes', JSON.stringify({
      version: 1, remember: true, options: { aspect: 'triangle', 'block-height': 99, turn: 5, nonsense: 1 }, skip: ['nowhere'],
    })],
  ];
  for (const [what, text] of stored) {
    await cdp.evaluate(`localStorage.setItem('isotrail.settings', ${JSON.stringify(text)})`);
    const errors = cdp.exceptions.length;
    await open(OPTIONS, { keep: true });
    const fresh = await cdp.evaluate(`({
      aspect: window.__controls.value('aspect') ?? null,
      height: window.__controls.value('block-height') ?? null,
      notice: !document.getElementById('kept').hidden,
      kept: window.__controls.kept(),
    })`);
    check(`kept: ${what} is dropped without an error`,
      fresh.aspect === null && fresh.height === null && !fresh.notice && fresh.kept === null && cdp.exceptions.length === errors, JSON.stringify(fresh));
  }
  // The tool checks kept values with the first hike, as its checks need the
  // scene worker, which a page with no hike hasn't started
  await cdp.evaluate(`localStorage.setItem('isotrail.settings', ${JSON.stringify(JSON.stringify({
    version: 1, remember: true, options: { season: 'winter', 'credit-extra': 'example.com' }, skip: [],
  }))})`);
  await open(OPTIONS, { keep: true });
  const started = () => cdp.evaluate('window.__scenes.started');
  const waiting = await cdp.evaluate("({ credit: window.__controls.value('credit-extra'), notice: document.getElementById('kept-text').textContent })");
  check('kept: a visit with kept settings starts no scene worker before a hike', !(await started()) && waiting.credit === 'example.com' &&
    waiting.notice === 'Your settings from last time are back: Season and Your own credit line.', JSON.stringify(waiting));
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  const withKept = await ready();
  const checked = await cdp.evaluate("({ credit: window.__controls.value('credit-extra'), season: window.__controls.value('season'), attribute: document.getElementById('hike').getAttribute('credit-extra') })");
  check('kept: the first hike starts it, and shows with the kept settings', withKept && (await started()) &&
    JSON.stringify(checked) === JSON.stringify({ credit: 'example.com', season: 'winter', attribute: 'example.com' }), JSON.stringify(checked));
  await cdp.evaluate('window.__controls.reset()');
  await reducedMotion(false);

  // The theme: the system's until the button picks one, which is kept apart
  // from the settings
  await reducedMotion(true);
  await colourScheme('light');
  await open();
  const DARK = 'rgb(16, 20, 31)';
  const LIGHT = 'rgb(199, 207, 204)';
  const theme = () => cdp.evaluate(`({
    background: getComputedStyle(document.documentElement).backgroundColor,
    stored: localStorage.getItem('isotrail.theme'),
    label: document.getElementById('theme').getAttribute('aria-label'),
  })`);
  const light = await theme();
  check('theme: follows a light system', light.background === LIGHT && light.stored === null && light.label === 'Switch to the dark theme', JSON.stringify(light));
  await cdp.evaluate("document.getElementById('theme').click()");
  const switched = await theme();
  check('theme: the button switches to dark and keeps it', switched.background === DARK && switched.stored === 'dark' && switched.label === 'Switch to the light theme',
    JSON.stringify(switched));
  await set('season', 'winter');
  const keptWith = await cdp.evaluate('window.__controls.kept()');
  check('theme: kept apart from the settings', JSON.stringify(keptWith.options) === JSON.stringify({ season: 'winter' }) && !JSON.stringify(keptWith).includes('dark'),
    JSON.stringify(keptWith));
  await cdp.evaluate('window.__controls.reset()');
  check('theme: reset leaves it', (await theme()).stored === 'dark');
  await open(OPTIONS, { keep: true });
  const darkFirst = await firstFrame();
  check('theme: a kept theme shows from the first frame', darkFirst?.theme === 'dark' && darkFirst.background === DARK, JSON.stringify(darkFirst));
  await cdp.evaluate("document.getElementById('theme').click()");
  const followed = await theme();
  check('theme: choosing the system\'s own follows the system again', followed.background === LIGHT && followed.stored === null, JSON.stringify(followed));
  await colourScheme('dark');
  await cdp.evaluate("localStorage.setItem('isotrail.theme', 'light')");
  await open(OPTIONS, { keep: true });
  const lightFirst = await firstFrame();
  check('theme: a kept light theme beats a dark system from the first frame', lightFirst?.theme === 'light' && lightFirst.background === LIGHT,
    JSON.stringify(lightFirst));
  await reducedMotion(false);

  // Phone and desktop sizes, at the browser's own text size and at twice it
  await reducedMotion(true);
  const walks = {};
  for (const screen of [PHONE, DESKTOP]) {
    for (const text of [16, 32]) {
      const at = `${screen.width}px${text === 32 ? ', large text' : ''}`;
      await size(screen, text);
      await open();
      check(`${at}: no sideways scroll on the first screen`, (await sideways()) === 0, `${await sideways()}px`);
      check(`${at}: the first screen passes the accessibility scan`, ...scanned(await scan()));
      if (text === 16) check(`${at}: the first screen has enough contrast in the light theme`, ...(await lightContrast()));
      await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
      check(`${at}: the diorama shows`, await ready(), await cdp.evaluate(`JSON.stringify({
        state: document.getElementById('hike').dataset.state,
        frame: document.getElementById('frame').getBoundingClientRect(),
        scrolled: scrollY, height: innerHeight, focus: document.hasFocus(),
      })`));
      for (const tab of TAB_IDS) {
        await showTab(tab);
        check(`${at}, ${tab} tab: no sideways scroll with its fold open`, (await sideways()) === 0, `${await sideways()}px`);
        check(`${at}, ${tab} tab: passes the accessibility scan`, ...scanned(await scan()));
        if (text === 16) check(`${at}, ${tab} tab: enough contrast in the light theme`, ...(await lightContrast()));
        if (text === 16) check(`${at}, ${tab} tab: no flag names in its words`, ...(await flagless()));
        await cdp.evaluate(`[...document.querySelectorAll('#panel-${tab} [data-option]')].filter((control) => control.offsetParent).at(-1)
          .scrollIntoView({ block: 'end' })`);
        await sleepFor(300);
        const view = await cdp.evaluate(`(() => {
          const { top, bottom } = document.getElementById('frame').getBoundingClientRect();
          return { top, bottom, height: innerHeight, scrolled: scrollY };
        })()`);
        check(`${at}, ${tab} tab: the diorama stays in view at the last control`, view.scrolled > 0 && view.top >= 0 && view.bottom <= view.height,
          JSON.stringify(view));
        const bar = await cdp.evaluate(`(() => {
          const shown = document.getElementById('download-png');
          const button = shown.getBoundingClientRect();
          const save = document.getElementById('save').getBoundingClientRect();
          const last = [...document.querySelectorAll('#panel-${tab} [data-option]')].filter((control) => control.offsetParent).at(-1).getBoundingClientRect();
          const hit = document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2);
          return { button: [button.left, button.top, button.right, button.bottom], bar: save.top, last: last.bottom, uncovered: !!hit && shown.contains(hit),
            fixed: getComputedStyle(document.getElementById('save')).position === 'fixed', width: document.documentElement.clientWidth, height: innerHeight };
        })()`);
        check(`${at}, ${tab} tab: the download stays in view at the last control`, bar.uncovered && bar.button[0] >= 0 && bar.button[1] >= 0 &&
          bar.button[2] <= bar.width && bar.button[3] <= bar.height, JSON.stringify(bar));
        if (screen === PHONE) {
          check(`${at}, ${tab} tab: the save bar is fixed and covers no part of the last control`, bar.fixed && bar.last <= bar.bar + 0.5, JSON.stringify(bar));
        }
      }
      // The GIF's own controls too, in the Export tab
      await chooseFormat('gif');
      await showTab('export');
      check(`${at}: no sideways scroll with GIF chosen`, (await sideways()) === 0, `${await sideways()}px`);
      check(`${at}: the Export tab with GIF chosen passes the accessibility scan`, ...scanned(await scan()));
      if (text === 16) check(`${at}: the Export tab with GIF chosen has enough contrast in the light theme`, ...(await lightContrast()));
      if (text === 16) check(`${at}: no flag names with GIF chosen`, ...(await flagless()));
      await chooseFormat('png');
      await showTab('scene', false);
      await drop([files.photo]);
      await settled();
      check(`${at}: the error shows`, (await shown()).error?.text === 'photo.png is an image, not a GPX file.', JSON.stringify((await shown()).error));
      check(`${at}: no sideways scroll with an error`, (await sideways()) === 0, `${await sideways()}px`);
      if (text === 16) check(`${at}: no flag names with an error`, ...(await flagless()));
      check(`${at}: the page with an error passes the accessibility scan`, ...scanned(await scan()));
      if (text === 16) check(`${at}: the page with an error has enough contrast in the light theme`, ...(await lightContrast()));
      if (text === 16) {
        walks[screen.width] = await tabWalk(at);
        await colourScheme('light');
        await tabWalk(`${at}, GIF chosen, light theme`, { gif: true });
        await colourScheme('dark');
      }
    }
  }
  if (SHOTS) for (const [width, orders] of Object.entries(walks)) await writeFile(join(SHOTS, `walk-${width}.json`), `${JSON.stringify(orders, null, 1)}\n`);

  // A window zoomed to 400% is 320 by 256: nothing sticks there, so the
  // controls keep the screen and no focused control is covered
  await size(ZOOMED, 16);
  await tabWalk('zoomed to 400%');
  for (const tab of TAB_IDS) {
    await showTab(tab);
    await cdp.evaluate(`[...document.querySelectorAll('#panel-${tab} [data-option]')].filter((control) => control.offsetParent).at(-1)
      .scrollIntoView({ block: 'end' })`);
    await sleepFor(300);
    const zoomed = await cdp.evaluate(`(() => {
      const stuck = ['.view', '#tabs', '#save'].map((selector) => document.querySelector(selector))
        .filter((part) => ['sticky', 'fixed'].includes(getComputedStyle(part).position)).map((part) => part.id || part.className);
      return { stuck, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    })()`);
    check(`zoomed to 400%, ${tab} tab: nothing sticks, and no sideways scroll`, zoomed.stuck.length === 0 && zoomed.sideways === 0, JSON.stringify(zoomed));
  }
  await showTab('scene', false);

  // Forced colours take away the shadow that marks the focus of the
  // diorama's own buttons, so the page gives each an outline
  await size(DESKTOP, 16);
  await forcedColours(true);
  // Scrolled far off the screen, the diorama let its renderer go: it draws
  // again before its buttons take focus
  await cdp.evaluate('document.activeElement?.blur(); window.scrollTo(0, 0)');
  await ready();
  const outlined = [];
  for (let i = 0; i < 40 && outlined.length < 5; i++) {
    await key('Tab', 'Tab', 9);
    const focused = await cdp.evaluate(`(() => {
      const inner = document.getElementById('hike').shadowRoot.activeElement;
      const part = inner?.getAttribute('part');
      if (!part || document.activeElement.id !== 'hike') return null;
      const style = getComputedStyle(inner);
      return { part, outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 };
    })()`);
    if (focused && !['canvas', 'credit'].includes(focused.part)) outlined.push(focused);
  }
  check('forced colours: each of the diorama\'s buttons and its scrubber shows an outline with focus',
    outlined.length === 5 && outlined.every(({ outline }) => outline), JSON.stringify(outlined));
  await forcedColours(false);
  await size(VIEWPORT, 16);

  // Touch on a phone: a swipe up the diorama scrolls the page, a swipe across
  // turns the diorama
  await reducedMotion(true);
  await size(PHONE, 16);
  await open();
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  await ready();
  await cdp.evaluate("window.scrollTo(0, document.getElementById('controls').offsetTop - 600)");
  await sleepFor(300);
  const centre = () => cdp.evaluate(`(() => {
    const { x, y, width, height } = document.getElementById('frame').getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2, scrolled: scrollY };
  })()`);
  const start = await centre();
  await swipe(start, 0, -150);
  const up = await cdp.evaluate("({ scrolled: scrollY, turn: window.__controls.value('turn') ?? null })");
  check('touch: a swipe up the diorama scrolls the page', up.scrolled > start.scrolled + 50 && up.turn === null, JSON.stringify({ before: start.scrolled, ...up }));
  const across = await centre();
  await swipe({ x: across.x - 80, y: across.y }, 160, 0);
  await sleepFor(500);
  const turned = await cdp.evaluate("({ scrolled: scrollY, turn: window.__controls.value('turn') ?? null })");
  check('touch: a swipe across turns the diorama and leaves the page', Math.abs(turned.scrolled - across.scrolled) <= 2 && turned.turn !== null,
    JSON.stringify({ before: across.scrolled, ...turned }));
  await size(VIEWPORT, 16);
  await reducedMotion(false);

  // Memory: a worker grown by a build is replaced, and the page goes on
  await open();
  await cdp.evaluate('window.__recycle = 0; window.__scenes.first = true');
  await drop([files.walk]);
  await settled();
  check('memory: a worker grown past the bar is replaced', await cdp.evaluate('window.__scene.recycled === true && !window.__scenes.first'));
  await set('block-height', 2);
  check('memory: the fresh worker checks options', (await cdp.evaluate("window.__controls.problem('block-height')")) === '');
  await drop([files.walk]);
  await settled();
  check('memory: and builds again', (await cdp.evaluate('window.__scene.state')) === 'built' && (await scene()).equals(walk) && (await ready()));
  await cdp.evaluate('window.__recycle = undefined');

  // Each change of scene starts a renderer of its own, and frees the last
  const devicesCounted = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__devices = { made: 0, destroyed: 0 };
      if (window.GPUAdapter) {
        const request = GPUAdapter.prototype.requestDevice;
        GPUAdapter.prototype.requestDevice = function (...args) { window.__devices.made++; return request.apply(this, args); };
        const destroy = GPUDevice.prototype.destroy;
        GPUDevice.prototype.destroy = function (...args) { window.__devices.destroyed++; return destroy.apply(this, args); };
      }`,
  });
  await reducedMotion(true);
  await open();
  await cdp.evaluate(`document.querySelector('[data-sample="${samples[0].slug}"]').click()`);
  await ready();
  for (let i = 0; i < 20; i++) await set('season', i % 2 ? 'summer' : 'winter');
  check('memory: twenty changes in a row still show', await ready());
  const devices = await cdp.evaluate('window.__devices');
  if (!WEBGL) check('memory: one renderer is left after twenty changes', devices.made > 20 && devices.made - devices.destroyed === 1, JSON.stringify(devices));
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: devicesCounted.identifier });
  await reducedMotion(false);

  // What the page refuses, and what fails on the way
  await open();
  const failing = async (name, run, expect) => {
    await run();
    await settled();
    const seen = await shown();
    check(`${name}: says what happened`, seen.error?.lead === expect.lead && expect.text(seen.error?.text ?? ''), JSON.stringify(seen.error));
    // A screen reader hears it once, from the page's status, so the card is no alert of its own
    const said = await cdp.evaluate("({ status: document.getElementById('status').textContent, role: document.getElementById('error').getAttribute('role') })");
    check(`${name}: is announced once`, said.role === null && said.status === `${seen.error?.lead} ${seen.error?.text}`, JSON.stringify(said));
    return seen;
  };

  await failing('a picture', () => drop([files.photo]), {
    lead: "That file won't work.",
    text: (text) => text === 'photo.png is an image, not a GPX file.',
  });
  await shot('5-error');
  const several = await (async () => {
    await drop([files.walk, files.untimed]);
    await sleepFor(300);
    return shown();
  })();
  check('several files: one at a time', several.error?.text === 'Drop one GPX file at a time.', JSON.stringify(several.error));
  const folder = await (async () => {
    await drop([files.folder]);
    await sleepFor(300);
    return shown();
  })();
  check('a folder: named as one', folder.error?.text === 'Hikes is a folder, not a GPX file.', JSON.stringify(folder.error));

  await cdp.evaluate(`window.__options = ${JSON.stringify({ ...OPTIONS, padding: '0,0' })}`);
  await failing('one spot', () => drop([files.spot]), {
    lead: "There's no ground to draw.",
    text: (text) => text.startsWith('The route stays on one spot'),
  });

  await cdp.evaluate(`window.__options = ${JSON.stringify(OPTIONS)}`);
  const large = await failing('too large', () => drop([files.long]), {
    lead: 'This route covers too much ground to fetch map data in a browser.',
    text: (text) => text.includes('without lakes, woods and paths'),
  });
  check('too large: offers a build without map data', large.noMapData);
  state.seen.length = 0;
  await cdp.evaluate("document.getElementById('no-map-data').click()");
  await settled();
  const kinds = services_asked().map(({ url }) => url.split('/')[1]);
  check('too large: that build asks no map data', kinds.includes('terrain') && !kinds.includes('overpass'), kinds.join(', '));

  // A fresh page, as that button left map data out of the page's options
  await open();
  const { 'overpass-url': _, ...BUILT_IN } = OPTIONS;
  await cdp.evaluate("window.__skip = ['dresel', 'vk-maps', 'overpass-api']");
  await cdp.evaluate(`window.__options = ${JSON.stringify(BUILT_IN)}`);
  const none = await failing('no server', () => drop([files.walk]), {
    lead: "There's no map data server left to ask.",
    text: (text) => text.includes('without lakes, woods and paths'),
  });
  check('no server: offers a build without map data', none.noMapData);
  await cdp.evaluate('window.__skip = undefined');

  await cdp.evaluate(`window.__options = ${JSON.stringify({ ...OPTIONS, 'overpass-url': `http://127.0.0.1:${CLOSED}/api/interpreter` })}`);
  const away = await failing('unreachable', () => drop([files.walk]), {
    lead: "One of the data services can't be reached.",
    text: (text) => text.startsWith(`Could not reach http://127.0.0.1:${CLOSED}`),
  });
  check('unreachable: offers another try', away.retry);
  await cdp.evaluate(`window.__options = ${JSON.stringify(OPTIONS)}`);
  await cdp.evaluate("document.getElementById('retry').click()");
  await settled();
  check('unreachable: another try builds once the server answers', (await cdp.evaluate('window.__scene.state')) === 'built');

  await cdp.evaluate('window.__scenes.clearCache()');
  await setOffline(true);
  const cut = await failing('offline', () => drop([files.walk]), {
    lead: "You're offline.",
    text: (text) => text.startsWith("There's no network connection"),
  });
  check('offline: offers another try', cut.retry);
  await setOffline(false);

  // A busy map data server, with the countdown
  state.mode.overpass = 'busy';
  await drop([files.walk]);
  const counting = await cdp.waitFor("!document.getElementById('wait').hidden && document.getElementById('wait').textContent.includes('Trying again in')", 10000);
  check('busy: the wait is counted down', counting, await cdp.evaluate("document.getElementById('wait').textContent"));
  await shot('6-waiting');
  await settled();
  check('busy: then the scene is built', (await cdp.evaluate('window.__scene.state')) === 'built');

  // Cancel while Overpass holds its answer back
  await cdp.evaluate('window.__scenes.clearCache()');
  state.mode.overpass = 'hold';
  await drop([files.walk]);
  for (let i = 0; i < 100 && state.held === 0; i++) await sleepFor(100);
  await shot('7-building');
  await cdp.evaluate("document.getElementById('cancel').click()");
  await settled();
  state.mode.overpass = 'normal';
  const cancelled = await shown();
  check('cancel: the build stops without an error', (await cdp.evaluate('window.__scene.state')) === 'cancelled' && !cancelled.error && !cancelled.building);
  for (let i = 0; i < 50 && state.open > 0; i++) await sleepFor(100);
  check('cancel: no request is left running', state.held === 0);

  // After all that, the page still works
  await drop([files.walk]);
  await settled();
  check('after them all: a dropped file still builds', (await cdp.evaluate('window.__scene.state')) === 'built' && (await scene()).equals(walk));
  check('after them all: and shows', await ready());

  // What a link preview and a browser tab read from the page
  const head = await cdp.evaluate(`(async () => {
    const meta = (name) => document.querySelector('meta[property="' + name + '"], meta[name="' + name + '"]')?.content;
    const fetched = async (address) => {
      const response = await fetch(address);
      return { status: response.status, type: response.headers.get('content-type'), bytes: (await response.arrayBuffer()).byteLength };
    };
    return {
      title: document.title,
      image: meta('og:image'),
      card: meta('twitter:card'),
      canonical: document.querySelector('link[rel=canonical]')?.href,
      beacon: !!document.querySelector('script[src*="cloudflareinsights"]'),
      files: Object.fromEntries(await Promise.all(['/social.png', '/favicon.ico', '/favicon.svg', '/apple-touch-icon.png']
        .map(async (address) => [address, await fetched(address)]))),
      footer: document.querySelector('footer').textContent.replace(/\\s+/g, ' '),
      about: document.querySelector('footer a[href="/about"]')?.textContent,
    };
  })()`);
  check('head: a title, a large picture for link previews and the public address', head.title.startsWith('isotrail') && head.card === 'summary_large_image' &&
    head.image === 'https://isotrail.erykmajoch.com/social.png' && head.canonical === 'https://isotrail.erykmajoch.com/', JSON.stringify(head));
  check('head: no visit counter in a build without its token', !head.beacon);
  check('head: the picture and the icons are served', Object.values(head.files).every(({ status, bytes }) => status === 200 && bytes > 0) &&
    head.files['/social.png'].type === 'image/png', JSON.stringify(head.files));
  const social = decodePng(await readFile(join(SITE, 'social.png')));
  check('head: the picture is 1200 by 630', social.width === 1200 && social.height === 630, `${social.width}x${social.height}`);
  check('footer: free, no adverts, and a link to the about page', head.footer.includes('isotrail is free and has no adverts.') && head.about === 'About, privacy and credits', head.footer);

  // The about, licences and missing pages
  const visit = async (path) => {
    await cdp.send('Page.navigate', { url: `${ORIGIN}${path}` });
    await cdp.waitFor("document.readyState === 'complete'");
    return cdp.evaluate(`(async () => ({
      status: (await fetch(location.href)).status,
      heading: document.querySelector('h1')?.textContent,
      text: document.querySelector('main').textContent.replace(/\\s+/g, ' '),
      links: [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')),
      home: !!document.querySelector('header a[href="/"]'),
      theme: !!document.getElementById('theme'),
      icon: !!document.querySelector('link[rel=icon]'),
    }))()`);
  };
  const about = await visit('/about');
  check('about: the page is found at /about, with its heading', about.status === 200 && about.heading === 'About isotrail', JSON.stringify(about.heading));
  check('about: it says the file is never uploaded, and what each service learns', ['Your GPX file is never uploaded.', 'Terrain Tiles',
    'dresel.systems', 'VK Maps', 'overpass-api.de', 'Open-Meteo', 'the days you walked', 'None of them gets your file'].every((words) => about.text.includes(words)));
  check('about: it names the visit counter and says it sets no cookies', about.text.includes('Cloudflare Web Analytics') && about.text.includes('It sets no cookies'));
  check('about: free, no adverts, and the credits', about.text.includes('isotrail is free and has no adverts') && about.text.includes('OpenStreetMap contributors') &&
    about.text.includes('CC BY 4.0'));
  check('about: links home, to the licences, and the header leads back', about.links.includes('/') && about.links.includes('/notices') && about.home && about.theme && about.icon);
  check('about: the accessibility scan finds nothing serious', ...scanned(await scan()));
  check('about: no flag names in its words', ...(await flagless()));
  await shot('8-about');
  const notices = await visit('/notices');
  check('licences: the page lists the crates, the icons and the bundler', notices.status === 200 && notices.heading === 'Licences' &&
    /include \d{2,} crates/.test(notices.text) && notices.text.includes('Lucide') && notices.text.includes('VoidZero Inc. and Vite contributors') &&
    notices.text.includes('wgpu'), notices.text.slice(0, 200));
  check('licences: the accessibility scan finds nothing serious', ...scanned(await scan()));
  const lost = await visit('/no/such/page');
  check('missing: an unknown address answers 404 with a page that leads home', lost.status === 404 && lost.heading === "There's nothing here" &&
    lost.links.includes('/') && lost.home, JSON.stringify(lost));
  check('missing: the accessibility scan finds nothing serious', ...scanned(await scan()));
  await shot('9-missing');
  check('no script error on the page', cdp.exceptions.length === 0, cdp.exceptions.join(' | '));
  check('no Content-Security-Policy violation on any screen', violations.length === 0, [...new Set(violations)].join(' | '));
} catch (error) {
  check('the check ran to the end', false, error.stack ?? String(error));
} finally {
  await quit(browser, cdp);
  services.close();
  await sleepFor(500);
  await rm(browser.profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  await rm(temp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`\n${passed} passed, ${failures.length} failed (${BROWSER}${WEBGL ? ', WebGL2' : ''})`);
for (const failure of failures) console.log(`  ${failure}`);
process.exit(failures.length ? 1 : 0);
