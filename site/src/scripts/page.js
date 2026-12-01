// The page: a GPX file dropped or chosen is built into a scene in the scene
// worker, and the scene or a sample walk shows in the <isotrail-hike>
// element. The controls below it change the diorama as they change
//
// The browser checks read and drive the page through `window.__scenes`,
// `window.__scene`, `window.__controls`, `window.__stills` and
// `window.__gifs`. They may set `window.__options`
// to options added to every build, `window.__servers` to their own Overpass
// servers, `window.__skip` to the names of built-in ones to leave out,
// `window.__recycle` to the worker memory a build may leave behind,
// `window.__maxPixels` to the most pixels a still may have, and
// `window.__gifWarnBytes` and `window.__gifMaxBytes` to the GIF sizes that
// ask first and that are refused

import {
  ADJUST, CAMERA, Control, GIF_ONLY, LEFT_OUT, OPTIONS, PIXELS, REBUILD, SHAPES, TABS, label, place, plainMessage, route,
  scalesFor, serverBoxes, typed,
} from './controls.js';
import { TEXT_OF } from './layout.js';
import { routeLength } from './length.js';
import { LOOKS, LOOK_OPTIONS, matches } from './looks.js';
import { Scenes } from './scenes.js';
import { Settings } from './settings.js';
import { Tabs } from './tabs.js';
import { element } from './widgets/dom.js';
import { PALETTE_FILE } from './widgets/swatches.js';

// The scene worker starts with the first hike, never before
let scenes = new Scenes(document.body.dataset.runtime);
const $ = (id) => document.getElementById(id);
// A reload starts with no hike, so the place it was scrolled to means nothing
history.scrollRestoration = 'manual';
const hike = $('hike');

const STEPS = {
  elevation: 'Downloading the terrain',
  'map-data': 'Downloading the map data',
  weather: 'Checking the weather',
  building: 'Building the diorama',
};
const KINDS = { elevation: 'terrain', 'map-data': 'map data', weather: 'weather' };

// What went wrong, in a line above the message
const LEADS = {
  input: "That file won't work.",
  usage: "One of the options isn't right.",
  'no-ground': "There's no ground to draw.",
  'too-large': 'This route covers too much ground to fetch map data in a browser.',
  'no-server': "There's no map data server left to ask.",
  busy: 'One of the data services is busy.',
  unreachable: "One of the data services can't be reached.",
  network: 'A download failed.',
  offline: "You're offline.",
  other: 'Something went wrong building the diorama.',
};
// Failures that may go away on another try
const RETRY = ['busy', 'unreachable', 'network', 'offline', 'other'];
// Messages that offer a build without map data end with this
const WITHOUT_MAP_DATA = 'without lakes, woods and paths';
// Options never kept between visits: the camera follows each hike, and the
// title, subtitle and date are its own words
const NOT_KEPT = [...CAMERA, 'theme', 'title', 'subtitle', 'date'];
// Lists with at least one box to keep ticked, and what a control says
const AT_LEAST_ONE = {
  stats: 'tick at least one stat, or untick Stats under Text on the picture',
};
// The shell the command is shown for at first
const SHELL = /win/i.test(navigator.userAgentData?.platform ?? navigator.platform) ? 'powershell' : 'sh';
// The scene worker's WebAssembly memory never shrinks, so a worker that
// grew past this for a large route is replaced by a fresh one
const RECYCLE_BYTES = 96 * 1024 * 1024;
// The most pixels a still may have. A still is held in memory three times
// over while it is finished, so phones and small devices get less
const MAX_PIXELS = 2 ** 25;
const MAX_PIXELS_SMALL = 2 ** 23;
// Options that only build or change the scene, which a still is drawn from
const SCENE_ONLY = [...REBUILD, 'season', 'no-weather'];
// A GIF estimated over this asks before it is made
const GIF_WARN_BYTES = 20e6;
// A small device refuses a GIF estimated over this
const GIF_MAX_BYTES_SMALL = 100e6;
// What the format switch is kept as, beside the options
const FORMAT = 'format';

let build;
let last;
let countdown;
let step;
// The scene shown: `original` is the scene as built or as the sample ships,
// `built` the options it was built with, `bytes` and `src` what shows now
let current;
let shownUrl;
let paletteFile;
let themeFile;
let themeUrl;
let showing = 'live';
let lastShapes;
let previews = 0;
let stillUrl;
let adjusting = 0;
let work = Promise.resolve();
// The controls with a change waiting its turn
const queued = new Set();
// `png` or `gif`, as the switch says
let format = 'png';
// The GIFs being made: `{ cancelled, done }`
let making;
// The last value of each list in AT_LEAST_ONE that had a box ticked
const ticked = new Map();

window.__scenes = scenes;
window.__scene = { state: 'idle', events: [] };
window.__stills = { previews: 0, saved: [] };
window.__gifs = { saved: [] };

// A message as a sentence, keeping the case of a file name that starts
// it. A flag in it is named by its control's label
function sentence(message, name) {
  const text = plainMessage(message);
  const start = name && text.startsWith(name) ? text : text.charAt(0).toUpperCase() + text.slice(1);
  return /[.?!]$/.test(start) ? start : `${start}.`;
}

function announce(text) {
  $('status').textContent = text;
}

function showError(reason, text) {
  $('error-lead').textContent = LEADS[reason] ?? LEADS.other;
  $('error-text').textContent = text;
  $('retry').hidden = !(last && RETRY.includes(reason));
  $('no-map-data').hidden = !(last && text.includes(WITHOUT_MAP_DATA));
  $('error').hidden = false;
  reveal();
}

function hideError() {
  $('error').hidden = true;
}

// Scrolls the frame into view when less than half of it shows, as the start
// column or large text can push it down
function reveal() {
  const { top, bottom } = $('frame').getBoundingClientRect();
  if (Math.min(bottom, innerHeight) - Math.max(top, 0) < (bottom - top) / 2) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('frame').scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }
}

// The drop zone and the samples, in the controls' place while a hike shows
function choosing(on) {
  const shown = $('workspace').classList.contains('shown');
  const open = on || !shown;
  const inside = $('start').contains(document.activeElement);
  $('start').hidden = !open;
  $('controls').hidden = open;
  $('about').hidden = open;
  $('save').hidden = open;
  $('another').setAttribute('aria-expanded', String(open && shown));
  if (open && shown) {
    $('file').focus();
  } else if (shown) {
    hideError();
    // Focus left in the hidden column goes to the hike's name
    if (inside) $('shown').focus({ preventScroll: true });
  }
}

$('another').addEventListener('click', () => choosing($('another').getAttribute('aria-expanded') !== 'true'));

function setStep(name, count) {
  for (const item of document.querySelectorAll('.steps li')) {
    const order = Object.keys(STEPS);
    const mine = order.indexOf(item.dataset.step);
    const now = order.indexOf(name);
    item.dataset.state = mine < now ? 'done' : mine === now ? 'now' : 'next';
    if (item.dataset.step === name && count !== undefined) item.querySelector('.step-count').textContent = count;
  }
  if (name !== step) {
    step = name;
    announce(`${STEPS[name]}…`);
  }
}

function heard(event) {
  window.__scene.events.push({ ...event, at: Date.now() });
  clearInterval(countdown);
  $('wait').hidden = true;
  if (event.type === 'progress') {
    if (event.step === 'building') {
      setStep('building', '');
    } else {
      const from = event.server ? ` from ${event.server}` : '';
      setStep(event.step, `${event.done} of ${event.total}${from}`);
    }
  } else if (event.type === 'slow') {
    $('wait').textContent = `Still waiting on the ${KINDS[event.kind]} after ${event.seconds}s. Big areas can take a minute.`;
    $('wait').hidden = false;
  } else if (event.type === 'wait') {
    setStep(event.kind);
    const server = event.why === 'busy' ? 'is busy' : "can't be reached";
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((event.until - Date.now()) / 1000));
      $('wait').textContent = `The ${KINDS[event.kind]} server ${server}. Trying again in ${seconds}s (try ${event.attempt} of ${event.attempts}).`;
    };
    tick();
    $('wait').hidden = false;
    announce(`The ${KINDS[event.kind]} server ${server}. Trying again soon.`);
    countdown = setInterval(tick, 250);
  }
}

function resetSteps() {
  step = undefined;
  for (const item of document.querySelectorAll('.steps li')) {
    item.dataset.state = 'next';
    item.querySelector('.step-count').textContent = '';
  }
}

// --- The controls

const controls = new Map();
const servers = serverBoxes();

const tabs = new Tabs($('tabs'), shownTab);
const lookButtons = [];

// Each tab's controls, its everyday ones first and the rest in its fold
function makeControls() {
  for (const tab of TABS) {
    for (const tier of ['everyday', 'more']) {
      const box = document.querySelector(`[data-tier="${tier}"][data-tab="${tab.id}"]`);
      for (const entry of tab[tier]) box.append(part(entry, tier));
    }
  }
  controls.get('palette').element.append($('palette-file'));
  controls.get('theme').element.append($('theme-remove'));
  const routeMore = document.querySelector('details.more[data-more="route"]');
  routeMore.addEventListener('toggle', () => routeMore.open && measure());
  for (const details of document.querySelectorAll('details.more')) count(details);
}

// What a layout entry puts on the page
function part(entry, tier) {
  if (typeof entry === 'object') {
    const section = element('div', { className: 'gif-only', hidden: format !== 'gif' }, [
      element('h3', { className: 'pixel section-title', textContent: 'Animation' }),
      ...entry.gif.map((name) => add(OPTIONS.get(name))),
    ]);
    section.dataset.gifOnly = '';
    section.dataset.section = tier === 'everyday' ? 'animation' : 'animation-more';
    return section;
  }
  switch (entry) {
    case 'looks':
      return looks();
    case 'servers':
      return servers.set;
    case 'still-note':
      return note('still-note', 'The text shows on the still and its downloads. The live diorama has none.', 'show-still', 'Show the still', () => {
        const input = document.querySelector('input[name="showing"][value="still"]');
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        // The note hides with its button, so focus goes on to the text's controls
        controls.get('overlay').element.querySelector('input').focus();
      });
    case 'gif-note':
      return note('gif-note', 'An animation draws the route while the camera turns.', 'make-gif', 'Make a GIF instead', () => {
        const input = document.querySelector('input[name="format"][value="gif"]');
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        // The note hides with its button, so focus goes on to the GIF's settings
        controls.get('duration').element.querySelector('input').focus();
        announce("The GIF's own settings are below.");
      });
    default:
      return add(OPTIONS.get(entry));
  }
}

// A line of words with a button beside it
function note(id, text, buttonId, words, onPress) {
  const button = element('button', { type: 'button', id: buttonId, textContent: words });
  button.addEventListener('click', onPress);
  return element('div', { className: 'note-box', id }, [element('p', { textContent: text }), button]);
}

// "N more" on a fold, counting what shows in it
function count(details) {
  const shown = [...details.querySelectorAll('.inside > .control, .inside > .servers, .inside > .gif-only:not([hidden]) > .control, .inside > .way:not([hidden])')];
  details.querySelector('.count').textContent = `${shown.length} more`;
}

// The looks, each a button with a small picture that loads once a hike shows
function looks() {
  const hint = element('p', { className: 'hint', id: 'looks-hint', textContent: 'A look sets the season, the weather and the light. You can change each one after.' });
  const buttons = LOOKS.map((look) => {
    const picture = element('img', { alt: '', width: 216, height: 144 });
    picture.dataset.src = `/looks/${look.id}.png`;
    const button = element('button', { type: 'button', className: 'look' }, [picture, element('span', { textContent: look.name })]);
    button.dataset.look = look.id;
    button.setAttribute('aria-describedby', hint.id);
    button.addEventListener('click', () => queue(() => applyLook(look)));
    lookButtons.push({ look, button });
    return button;
  });
  const set = element('div', { className: 'looks-set' }, [
    element('h3', { className: 'name', id: 'looks-title', textContent: 'Start from a look' }),
    element('div', { className: 'looks' }, buttons),
    hint,
  ]);
  set.setAttribute('role', 'group');
  set.setAttribute('aria-labelledby', 'looks-title');
  return set;
}

// A look's values on its four controls, shown as a hand change would be
async function applyLook(look) {
  for (const name of LOOK_OPTIONS) {
    const control = controls.get(name);
    control.value = look.values[name];
    control.say();
  }
  for (const name of LOOK_OPTIONS) if (route(name) === 'live') setLive(name);
  pressLooks();
  announce(`${look.name} sets the season, the weather and the light.`);
  await refresh();
  save();
}

function pressLooks() {
  for (const { look, button } of lookButtons) button.setAttribute('aria-pressed', String(matches(look, valueOf)));
}

// The looks' pictures, once a hike shows
function loadLooks() {
  for (const { button } of lookButtons) {
    const picture = button.querySelector('img');
    if (!picture.src) picture.src = picture.dataset.src;
  }
}

// How much of the screen the diorama and the tabs cover while they stick,
// for the styles: the tabs stick under the diorama, and a focused control
// scrolls clear of both
function measureSticky() {
  const view = document.querySelector('.view');
  const stuck = (shown) => getComputedStyle(shown).position === 'sticky';
  const viewHeight = stuck(view) ? view.offsetHeight : 0;
  const tabsHeight = stuck($('tabs')) ? $('tabs').offsetHeight : 0;
  const root = document.documentElement.style;
  root.setProperty('--view-height', `${viewHeight}px`);
  root.setProperty('--sticky-height', `${viewHeight + tabsHeight}px`);
  // The save bar is fixed at the bottom of a phone's screen, and controls
  // scroll clear of it. Beside the controls, the frame leaves room for it
  const bar = $('save');
  const fixed = !bar.hidden && getComputedStyle(bar).position === 'fixed';
  root.setProperty('--bar-height', `${fixed ? bar.offsetHeight : 0}px`);
  const stage = document.querySelector('.stage');
  if (stuck(stage)) root.setProperty('--stage-rest', `${Math.ceil(stage.offsetHeight - $('frame').offsetHeight)}px`);
}

const sticky = new ResizeObserver(measureSticky);
sticky.observe(document.querySelector('.view'));
sticky.observe($('tabs'));
sticky.observe($('save'));
sticky.observe(document.querySelector('.stage'));
addEventListener('resize', measureSticky);

// A tab shown: Route's fold may need the route's length
function shownTab(id) {
  if (id === 'route') measure();
}

function add(option) {
  const control = new Control(option);
  controls.set(option.name, control);
  control.element.addEventListener('commit', () => queue(() => changed(control), option.name));
  return control.element;
}

function valueOf(name) {
  return controls.get(name)?.value;
}

function valuesOf(names) {
  return Object.fromEntries(names.map((name) => [name, valueOf(name)]).filter(([, value]) => value !== undefined));
}

// One change at a time, in order. A control has at most one change waiting,
// which reads the control when its turn comes, so a held key or a quick
// drag can't stack builds
function queue(job, key) {
  if (key !== undefined) {
    if (queued.has(key)) return work;
    queued.add(key);
  }
  work = work.then(() => {
    queued.delete(key);
    return job();
  }).catch((error) => console.error(error));
  return work;
}

async function changed(control) {
  const { name } = control;
  control.say();
  if (name === 'aspect' && control.value === 'none') {
    control.value = lastShapes;
    control.say('tick at least one shape');
    return;
  }
  if (AT_LEAST_ONE[name] && control.value === 'none') {
    control.value = ticked.get(name);
    control.say(AT_LEAST_ONE[name]);
    return;
  }
  const value = control.value;
  if (AT_LEAST_ONE[name]) ticked.set(name, value);
  if (typed(control.option) && value !== undefined) {
    try {
      await scenes.check('options', { [name]: value });
    } catch (error) {
      // Under its own control, the option needn't be named
      control.say(error.message.replace(`${name} in the options: `, ''));
      return;
    }
  }
  // sun and time can't both be set: the one set last wins
  const other = { sun: 'time', time: 'sun' }[name];
  if (other && value !== undefined && valueOf(other) !== undefined) {
    controls.get(other).value = undefined;
    setLive(other);
  }
  if (LOOK_OPTIONS.includes(name)) pressLooks();
  await apply(name);
  save();
}

async function apply(name) {
  switch (route(name)) {
    case 'camera':
      setCamera();
      break;
    case 'adjust':
    case 'rebuild':
      await refresh();
      break;
    case 'still':
      if (name === 'size') setLive('aspect');
      bounds();
      break;
    case 'clip':
      break;
    default:
      setLive(name);
  }
  if (['aspect', 'size', 'scale', 'gif-scale', 'duration', 'fps'].includes(name)) nameDownload();
  if (['aspect', 'duration', 'fps'].includes(name)) bounds();
  await showChanges();
}

// The still, the GIF's settings and the command, after a change
async function showChanges() {
  await preview();
  await checkGifs();
  await showCommand();
}

// An attribute of <isotrail-hike>, removed at the default. The animation's
// attributes only apply while a GIF is chosen, as they only show then
function setLive(name) {
  const value = format === 'gif' || !GIF_ONLY.includes(name) ? valueOf(name) : undefined;
  if (name === 'aspect') {
    const [width, height] = sizes()[0] ?? [];
    const shape = width ? `${width}:${height}` : shapes()[0];
    hike.setAttribute('aspect', shape);
    $('frame').style.setProperty('--shape', width ? `${width} / ${height}` : SHAPES[shape] ?? SHAPES.wide);
    for (const { box } of controls.get('aspect').inputs) box.disabled = Boolean(width);
    lastShapes = value;
    return;
  }
  const text = name === 'palette' && value === PALETTE_FILE ? paletteFile?.text : value;
  if (text === undefined) hike.removeAttribute(name);
  else hike.setAttribute(name, String(text));
}

// The sliders whose ends follow other settings: the scales that divide every
// image, a GIF's scale up to the scale, the pauses up to the length, and the
// steps a second up to the frames a second
function bounds() {
  const sides = sizes().length ? sizes().flat() : shapes().flatMap((shape) => PIXELS[shape] ?? []);
  controls.get('scale').widget.track.stops(scalesFor(sides));
  const scale = Math.max(1, Math.min(16, Math.floor(valueOf('scale') ?? controls.get('scale').default)));
  controls.get('gif-scale').widget.track.stops(Array.from({ length: scale }, (_, at) => at + 1));
  const length = valueOf('duration') ?? controls.get('duration').default;
  for (const name of ['intro', 'hold']) controls.get(name).widget.track.limits(0, length);
  controls.get('step-fps').widget.track.limits(1, valueOf('fps') ?? controls.get('fps').default);
}

// The route's length bounds the trim sliders. It is summed from the GPX file
// at once for a dropped file, and for a sample once its options are opened
const lengths = new Map();
const TRIMS = ['trim-start', 'trim-end'];

async function measure() {
  const scene = current;
  const opened = document.querySelector('details.more[data-more="route"]').open;
  if (!scene || (!scene.file && !opened)) {
    for (const name of TRIMS) controls.get(name).widget.track.length(undefined);
    return;
  }
  const key = scene.meta.gpx ?? scene.file;
  if (!lengths.has(key)) lengths.set(key, gpxOf(scene).then(routeLength).catch(() => undefined));
  const metres = await lengths.get(key);
  if (scene !== current && (current?.meta.gpx ?? current?.file) !== key) return;
  for (const name of TRIMS) controls.get(name).widget.track.length(metres);
}

// The camera fields set the starting view, and the view starts again there
function setCamera() {
  for (const name of CAMERA) setLive(name);
  hike.reset();
}

hike.addEventListener('isotrail-view', ({ detail }) => {
  for (const name of CAMERA) {
    const control = controls.get(name);
    control.value = detail[name];
    control.say();
  }
  if ($('command-set').open) queue(showCommand);
});

// --- Stills

// The shapes ticked, in the order the tool lists them
function shapes() {
  return (valueOf('aspect') ?? controls.get('aspect').default).split(',');
}

// The sizes typed in place of the shapes, as [width, height], or none
function sizes() {
  const typed = valueOf('size');
  if (!typed) return [];
  const read = typed.split(',').map((size) => /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(size)?.slice(1, 3).map(Number));
  return read.every(Boolean) ? read : [];
}

// The settings a still is drawn with, as `isotrail render` takes them. The
// scene is already built and changed, so its options are left out, and so
// are the animation's unless a GIF is chosen. `first` keeps only the first
// shape or size
function stillOptions(first) {
  const options = {};
  for (const [name, control] of controls) {
    const value = control.value;
    if (value === undefined || SCENE_ONLY.includes(name) || name === 'aspect') continue;
    if (format !== 'gif' && GIF_ONLY.includes(name)) continue;
    options[name] = value;
  }
  if (options.size) {
    if (first) options.size = options.size.split(',')[0];
  } else {
    options.aspect = first ? shapes().slice(0, 1) : shapes();
  }
  if (options.palette === PALETTE_FILE) {
    if (paletteFile) options.palette = paletteFile.name;
    else delete options.palette;
  }
  if (themeFile) options.theme = themeFile.name;
  return options;
}

// A phone or a device with little memory
function small() {
  return matchMedia('(pointer: coarse)').matches || (navigator.deviceMemory ?? 8) <= 4;
}

function maxPixels() {
  if (window.__maxPixels) return window.__maxPixels;
  return small() ? MAX_PIXELS_SMALL : MAX_PIXELS;
}

// The stills for these settings, drawn by the diorama's own renderer
async function stills(options) {
  await hike.ready;
  window.__stills.options = options;
  return hike.stills(JSON.stringify(options), paletteFile?.text, themeFile?.text, maxPixels());
}

// What the tool would warn about, and the credit for a caption, under the
// download button
function said(job) {
  const list = $('still-notes');
  list.replaceChildren(...job.warnings.map((warning) => Object.assign(document.createElement('li'), { textContent: sentence(warning) })));
  list.hidden = job.warnings.length === 0;
  $('caption-text').textContent = job.caption ?? '';
  $('caption').hidden = !job.caption;
  window.__stills.warnings = job.warnings;
  window.__stills.caption = job.caption;
}

function stillProblem(error) {
  const problem = $('still-problem');
  problem.textContent = error ? sentence(error.message) : '';
  problem.hidden = !error;
  window.__stills.problem = error ? { reason: error.reason, message: error.message } : undefined;
}

// The finished still of the first shape, in place of the live view while the
// switch says so
async function preview() {
  if (showing !== 'still' || !current) return;
  const ticket = ++previews;
  $('frame').dataset.drawing = '';
  try {
    const job = await stills(stillOptions(true));
    let png;
    try {
      png = await job.next();
      if (ticket === previews) said(job);
    } finally {
      job.free();
    }
    if (ticket !== previews) return;
    const old = stillUrl;
    stillUrl = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
    $('still').src = stillUrl;
    $('still').hidden = false;
    $('still-failed').hidden = true;
    if (old) URL.revokeObjectURL(old);
    stillProblem();
    window.__stills.previews++;
  } catch (error) {
    if (ticket !== previews) return;
    $('still').hidden = true;
    $('still-failed').textContent = sentence(error.message);
    $('still-failed').hidden = false;
    stillProblem(error);
  } finally {
    if (ticket === previews) delete $('frame').dataset.drawing;
  }
}

function showStill(mode) {
  showing = mode;
  $('frame').dataset.showing = mode;
  $('still-note').hidden = mode === 'still';
  if (mode === 'live') {
    previews++;
    $('still').hidden = true;
    $('still-failed').hidden = true;
  }
  announce(mode === 'still' ? 'Showing the still with its text.' : 'Showing the live diorama.');
}

for (const input of document.querySelectorAll('input[name="showing"]')) {
  input.addEventListener('change', () => {
    if (!input.checked) return;
    showStill(input.value);
    queue(preview);
  });
}

// The button's words, and a line on what it saves. A phone's short words
// leave out "the"
function nameDownload() {
  const count = sizes().length || shapes().length;
  for (const [id, kind] of [['download-png', 'PNG'], ['download-gif', 'GIF']]) {
    const what = count > 1 ? `${count} ${kind}s` : kind;
    $(id).querySelector('.words').replaceChildren('Download', element('span', { className: 'long', textContent: ' the' }), ` ${what}`);
  }
  $('save-what').textContent = saveWhat();
}

// `Wide 1920 x 1080`, or `Story 1080 x 1920 and Wide 1920 x 1080`, with a
// GIF's length and frames a second
function saveWhat() {
  const scale = valueOf('scale') ?? controls.get('scale').default;
  const gifScale = format === 'gif' ? valueOf('gif-scale') : undefined;
  const pixels = ([width, height]) => {
    const shrink = gifScale ? gifScale / scale : 1;
    return `${Math.round(width * shrink)} x ${Math.round(height * shrink)}`;
  };
  const typed = sizes();
  const each = typed.length
    ? typed.map(pixels)
    : shapes().filter((shape) => PIXELS[shape]).map((shape) => `${TEXT_OF.aspect.words[shape]} ${pixels(PIXELS[shape])}`);
  const files = list(each);
  if (format !== 'gif') return files;
  const seconds = valueOf('duration') ?? controls.get('duration').default;
  const fps = valueOf('fps') ?? controls.get('fps').default;
  return `${files}, ${seconds}s at ${fps} frames a second`;
}

// Each still saved as a file, named as the tool names them
async function downloadStills() {
  const button = $('download-png');
  // Not `disabled`, which would take the focus off the button
  button.setAttribute('aria-disabled', 'true');
  stillProblem();
  announce('Drawing the PNG…');
  const stem = current.meta.download.replace(/\.itb$/, '');
  const saved = [];
  try {
    const job = await stills(stillOptions(false));
    try {
      const several = job.names.length > 1;
      for (const part of job.names) {
        const png = await job.next();
        const name = several ? `${stem}-${part}.png` : `${stem}.png`;
        saveFile(png, name);
        const digest = await crypto.subtle.digest('SHA-256', png);
        saved.push({ name, bytes: png.length, sha256: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('') });
      }
      said(job);
    } finally {
      job.free();
    }
    announce(saved.length > 1 ? `Saved ${saved.length} PNG files.` : `Saved ${saved[0].name}.`);
  } catch (error) {
    stillProblem(error);
    announce(sentence(error.message));
  } finally {
    window.__stills.saved = saved;
    button.removeAttribute('aria-disabled');
  }
}

function saveFile(bytes, name, type = 'image/png') {
  saveBlob(new Blob([bytes], { type }), name);
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('download-png').addEventListener('click', () => {
  if ($('download-png').getAttribute('aria-disabled') !== 'true') queue(downloadStills);
});
$('caption-copy').addEventListener('click', () => copy($('caption-text'), 'The credit'));

// --- GIFs

// PNG stills or GIF animations, from the switch
function showFormat(chosen) {
  format = chosen;
  for (const input of document.querySelectorAll('input[name="format"]')) input.checked = input.value === chosen;
  for (const section of document.querySelectorAll('[data-gif-only]')) section.hidden = chosen !== 'gif';
  $('gif-note').hidden = chosen === 'gif';
  for (const details of document.querySelectorAll('details.more')) count(details);
  nameDownload();
  $('download-png').hidden = chosen === 'gif';
  $('download-gif').hidden = chosen !== 'gif' || Boolean(making);
  const word = chosen === 'gif' ? 'GIF' : 'PNG';
  $('caption-hint').textContent = `The ${word} doesn't include the data credit, so add it to your post.`;
  $('command-what').textContent = `You'll get the same ${word} from`;
  $('still-notes').setAttribute('aria-label', `Notes on the ${word}`);
  for (const name of GIF_ONLY) if (route(name) === 'live') setLive(name);
}

for (const input of document.querySelectorAll('input[name="format"]')) {
  input.addEventListener('change', () => {
    if (!input.checked) return;
    showFormat(input.value);
    if (input.value === 'gif' && tabs.selected !== 'export') announce("The GIF's own settings are in the Export tab.");
    save();
    stillProblem();
    queue(showChanges);
  });
}

// The GIFs for these settings, drawn by the diorama's own renderer
async function gifs(options) {
  await hike.ready;
  window.__gifs.options = options;
  return hike.gifs(JSON.stringify(options), paletteFile?.text, themeFile?.text, maxPixels());
}

// The tool's checks and warnings for a GIF, as soon as its settings change
async function checkGifs() {
  if (format !== 'gif' || !current || making) return;
  try {
    const job = await gifs(stillOptions(false));
    said(job);
    job.free();
    stillProblem();
  } catch (error) {
    stillProblem(error);
  }
}

// `640KB`, `4.2MB` or `38MB`
function bytesText(bytes) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))}KB`;
  return bytes < 10e6 ? `${(bytes / 1e6).toFixed(1)}MB` : `${Math.round(bytes / 1e6)}MB`;
}

// Resolves in a later task: a message isn't slowed down in a hidden tab, as
// a timer or an animation frame is. One channel serves every wait
const pauses = new MessageChannel();
const waiting = [];
pauses.port1.onmessage = () => waiting.shift()?.();
function nextTask() {
  return new Promise((resolve) => {
    waiting.push(resolve);
    pauses.port2.postMessage(undefined);
  });
}

// Whether to make GIFs of this size after all, as the visitor answers
function confirmSize(bytes, count) {
  const these = count > 1 ? `These ${count} GIFs will be about ${bytesText(bytes)} in all.` : `This GIF will be about ${bytesText(bytes)}.`;
  $('gif-size-text').textContent = these;
  $('gif-making').hidden = true;
  $('gif-confirm').hidden = false;
  $('gif-anyway').focus();
  return new Promise((resolve) => {
    const answer = (yes) => {
      // Focus on a button of the question goes to what takes its place
      const inside = $('gif-confirm').contains(document.activeElement);
      $('gif-confirm').hidden = true;
      $('gif-making').hidden = !yes;
      $('gif-anyway').onclick = null;
      $('gif-stop').onclick = null;
      making.answer = undefined;
      if (inside && yes) $('gif-cancel').focus();
      making.refocus = inside && !yes;
      resolve(yes);
    };
    making.answer = answer;
    $('gif-anyway').onclick = () => answer(true);
    $('gif-stop').onclick = () => answer(false);
  });
}

function showMaking(text, share) {
  $('gif-count').textContent = text;
  if (share === undefined) $('gif-bar').removeAttribute('value');
  else $('gif-bar').value = share;
}

// Each GIF made a frame at a time and saved as a file, named as the tool
// names them. The page holds each file once, as it is written, and stays
// usable meanwhile
async function downloadGifs() {
  if (making || !current) return;
  let finished;
  const state = { cancelled: false, done: new Promise((resolve) => { finished = resolve; }) };
  making = state;
  const started = performance.now();
  window.__gifs = { saved: [], state: 'estimating' };
  $('download-gif').hidden = true;
  $('gif-making').hidden = false;
  $('gif-cancel').focus();
  stillProblem();
  showMaking('Working out the size…');
  announce('Working out the size of the GIF…');
  const stem = current.meta.download.replace(/\.itb$/, '');
  const saved = [];
  let job;
  try {
    job = await gifs(stillOptions(false));
    said(job);
    const estimates = [...await job.estimate()];
    const total = estimates.reduce((sum, bytes) => sum + bytes, 0);
    window.__gifs.estimate = estimates;
    const max = window.__gifMaxBytes ?? (small() ? GIF_MAX_BYTES_SMALL : Infinity);
    if (total > max) {
      throw Object.assign(new Error(`the GIF would be about ${bytesText(total)}, more than this device can hold, which is ${bytesText(max)}; try a shorter length, fewer frames a second or a GIF pixel size of 1`), { reason: 'memory' });
    }
    if (!state.cancelled && total > (window.__gifWarnBytes ?? GIF_WARN_BYTES)) {
      window.__gifs.state = 'asking';
      if (!(await confirmSize(total, estimates.length))) state.cancelled = true;
    }
    window.__gifs.state = 'making';
    const several = job.names.length > 1;
    const frames = job.frames;
    const all = frames * job.names.length;
    let parts = [];
    while (!state.cancelled) {
      const step = await job.next();
      if (!step) break;
      // Each part becomes a Blob at once, so the bytes are held once
      if (step.bytes) parts.push(new Blob([step.bytes]));
      const part = job.names[step.file];
      const which = several ? ` of the ${part} GIF` : '';
      showMaking(`Frame ${step.frame} of ${frames}${which}`, (step.file * frames + step.frame) / all);
      window.__gifs.frame = step.file * frames + step.frame;
      if (step.done) {
        const name = several ? `${stem}-${part}.gif` : `${stem}.gif`;
        const blob = new Blob(parts, { type: 'image/gif' });
        parts = [];
        saveBlob(blob, name);
        saved.push({ name, bytes: blob.size });
      }
      await nextTask();
    }
    if (state.cancelled) {
      parts = [];
      window.__gifs.state = 'cancelled';
      announce(state.why ? `${state.why}, so the GIF was stopped.` : 'The GIF was cancelled.');
    } else {
      window.__gifs.state = 'saved';
      announce(saved.length > 1 ? `Saved ${saved.length} GIF files.` : `Saved ${saved[0].name}.`);
    }
  } catch (error) {
    window.__gifs.state = 'failed';
    stillProblem(error);
    announce(sentence(error.message));
  } finally {
    job?.free();
    window.__gifs.saved = saved;
    window.__gifs.ms = performance.now() - started;
    window.__gifs.cancelled = state.cancelled;
    making = undefined;
    // Focus on the Cancel button, which hides, goes back to the download button
    const refocus = state.refocus || $('gif-making').contains(document.activeElement) || $('gif-confirm').contains(document.activeElement);
    $('gif-confirm').hidden = true;
    $('gif-making').hidden = true;
    $('download-gif').hidden = format !== 'gif';
    if (refocus) $(format === 'gif' ? 'download-gif' : 'download-png').focus();
    finished();
  }
}

// Stops the GIFs being made, and waits until their memory is freed
async function stopGifs(why) {
  const state = making;
  if (!state) return;
  state.cancelled = true;
  state.why = why;
  state.answer?.(false);
  await state.done;
}

$('download-gif').addEventListener('click', () => downloadGifs());
$('gif-cancel').addEventListener('click', () => stopGifs());

// --- The way back to the command line

// The name of the GPX file the scene is built from
function gpxName() {
  return current.file?.name ?? current.meta.gpx?.split('/').pop() ?? '';
}

// The settings of the stills, with the scene's own
function commandOptions() {
  return { ...stillOptions(false), ...valuesOf(SCENE_ONLY) };
}

function shell() {
  return document.querySelector('input[name="shell"]:checked')?.value ?? SHELL;
}

function commandFiles(input) {
  const names = [input, paletteFile && valueOf('palette') === PALETTE_FILE ? paletteFile.name : undefined, themeFile?.name];
  const files = names.filter(Boolean);
  const holds = files.length > 1 ? `${files.slice(0, -1).join(', ')} and ${files.at(-1)}` : files[0];
  return `Run it from the folder with ${holds} in it.`;
}

// The command for the settings shown, while its part of the page is open
async function showCommand() {
  if (!$('command-set').open || !current) return;
  const input = gpxName();
  const problem = $('command-problem');
  try {
    const stem = input.replace(/(.)\.[^.]*$/, '$1');
    const made = await scenes.command(commandOptions(), input, format === 'gif' ? `${stem}.gif` : undefined);
    window.__command = { ...made, input };
    const chosen = shell();
    $('command').textContent = made.lines[chosen];
    $('command-config').textContent = made.withConfig[chosen];
    $('command-files').textContent = commandFiles(input);
    $('command-note').hidden = chosen !== 'powershell' || made.windowsPowerShell;
    problem.hidden = true;
  } catch (error) {
    window.__command = { error: error.message };
    problem.textContent = sentence(error.message);
    problem.hidden = false;
  }
}

// Copies the text of `field`, or selects it where the browser won't copy
async function copy(field, what) {
  try {
    await navigator.clipboard.writeText(field.textContent);
    announce(`${what} is copied.`);
  } catch {
    getSelection().selectAllChildren(field);
    announce(`${what} is selected. Copy it from there.`);
  }
}

document.querySelector(`input[name="shell"][value="${SHELL}"]`).checked = true;
$('command-set').addEventListener('toggle', () => queue(showCommand));
for (const input of document.querySelectorAll('input[name="shell"]')) {
  input.addEventListener('change', () => queue(showCommand));
}
$('command-copy').addEventListener('click', () => copy($('command'), 'The command'));
$('config-copy').addEventListener('click', () => copy($('command-config'), 'The command'));
$('config-save').addEventListener('click', () => {
  const { config, configFile } = window.__command ?? {};
  if (!config) return;
  saveFile(new TextEncoder().encode(config), configFile, 'application/toml');
  announce(`Saved ${configFile}.`);
});

// --- Building and changing the scene

function skipped() {
  return [...(window.__skip ?? []), ...unticked()];
}

function buildKey() {
  return JSON.stringify(valuesOf(REBUILD));
}

function buildOptions() {
  const options = { ...(window.__options ?? {}), ...valuesOf(REBUILD) };
  if (valueOf('no-weather')) options['no-weather'] = true;
  return options;
}

// The GPX file the scene is made from: the visitor's, or a sample's
async function gpxOf(scene) {
  if (scene.file) return scene.file;
  const { gpx } = scene.meta;
  const response = await fetch(gpx);
  if (!response.ok) throw Object.assign(new Error(`can't fetch ${gpx}: HTTP ${response.status}`), { reason: 'other' });
  scene.file = new File([await response.blob()], gpx.split('/').pop(), { type: 'application/gpx+xml' });
  return scene.file;
}

// What the shown scene's controls ask for, built or changed as they need
async function refresh() {
  if (!current) return;
  const key = buildKey();
  const weatherBack = current.built.noWeather && !valueOf('no-weather');
  if (current.sample && key === '{}' && current.built.key !== '{}') {
    current = sampleScene(current.meta);
  } else if (key !== current.built.key || weatherBack) {
    await buildScene(await gpxOf(current), { ...current.meta, fresh: false });
    return;
  }
  await showAdjusted(false);
}

// The scene with the options that change a finished scene applied
async function showAdjusted(fresh) {
  const ticket = ++adjusting;
  const options = valuesOf(ADJUST);
  let bytes = current.original;
  try {
    if (Object.keys(options).length) {
      current.original ??= new Uint8Array(await (await fetch(current.meta.src)).arrayBuffer());
      bytes = await scenes.adjust(current.original, options);
    }
  } catch (error) {
    showError(error.reason ?? 'other', sentence(error.message));
    announce(`${LEADS[error.reason] ?? LEADS.other} ${sentence(error.message)}`);
    return;
  }
  if (ticket !== adjusting) return;
  hideError();
  await swap(bytes, fresh);
  await showChanges();
}

function same(a, b) {
  return a === b || (a && b && a.length === b.length && a.every((byte, at) => byte === b[at]));
}

// Shows these bytes, or the sample file as it ships when there are none
async function swap(bytes, fresh) {
  if (!fresh && current.src && same(bytes, current.bytes)) return;
  await stopGifs('The scene changed');
  const old = shownUrl;
  shownUrl = bytes ? URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })) : undefined;
  current.bytes = bytes;
  current.src = shownUrl ?? current.meta.src;
  window.__scene.shown = bytes;
  // A change of option shows the finished hike; a new hike plays
  if (fresh) hike.setAttribute('autoplay', '');
  else hike.removeAttribute('autoplay');
  if (hike.getAttribute('src') !== current.src) hike.setAttribute('src', current.src);
  $('download').href = current.src;
  if (old) URL.revokeObjectURL(old);
}

// Shows a scene's name, notes and files below the element
function show({ name, download, gpx, notes = [] }) {
  $('empty').hidden = true;
  hike.hidden = false;
  $('shown').textContent = name;
  const list = $('notes');
  list.replaceChildren(...notes.map((note) => Object.assign(document.createElement('li'), { textContent: note })));
  list.hidden = notes.length === 0;
  $('download').download = download;
  $('gpx').hidden = !gpx;
  $('way-gpx').hidden = !gpx;
  count($('command-set'));
  if (gpx) {
    $('gpx').href = gpx;
    $('gpx').download = gpx.split('/').pop();
  }
  $('hike-row').hidden = false;
  $('showing').hidden = false;
  $('workspace').classList.add('shown');
  loadLooks();
  choosing(false);
  reveal();
  measure();
}

// The downloads stay in the browser's cache, so a fresh worker loses none
function recycle() {
  scenes.terminate();
  scenes = new Scenes(document.body.dataset.runtime);
  window.__scenes = scenes;
  window.__scene.recycled = true;
}

async function buildScene(file, meta) {
  build?.abort();
  const controller = new AbortController();
  build = controller;
  last = { file, meta };
  window.__scene = { state: 'building', events: [] };
  hideError();
  resetSteps();
  $('build-name').textContent = meta.name;
  $('build').hidden = false;
  $('cancel').disabled = false;
  reveal();
  announce(`Building ${meta.name}…`);
  const key = buildKey();
  const options = buildOptions();
  try {
    const built = await scenes.build(file, {
      name: file.name,
      options,
      servers: window.__servers,
      skip: skipped(),
      onProgress: heard,
      signal: controller.signal,
    });
    if (build !== controller) return;
    const notes = built.notes.map((note) => sentence(note, file.name));
    window.__scene = { ...window.__scene, ...built, state: 'built' };
    if (built.memory > (window.__recycle ?? RECYCLE_BYTES)) recycle();
    $('build').hidden = true;
    announce(`Built ${meta.name}.`);
    current = {
      meta,
      file,
      sample: meta.sample,
      original: built.scene,
      built: { key, noWeather: Boolean(options['no-weather']) },
    };
    show({ ...meta, notes });
    await showAdjusted(meta.fresh);
  } catch (error) {
    if (build !== controller) return;
    const state = error.reason === 'cancelled' ? 'cancelled' : 'failed';
    window.__scene = { ...window.__scene, state, reason: error.reason, error: error.message };
    $('build').hidden = true;
    if (state === 'cancelled') {
      announce('Cancelled.');
    } else {
      showError(error.reason, sentence(error.message, file.name));
      announce(`${LEADS[error.reason] ?? LEADS.other} ${sentence(error.message, file.name)}`);
    }
  } finally {
    clearInterval(countdown);
    if (build === controller) $('cancel').disabled = true;
    showCache();
  }
}

async function buildFile(file) {
  await checkKept();
  const name = file.name;
  // The tool names its files after the GPX file's name without its extension
  const stem = name.replace(/(.)\.[^.]*$/, '$1');
  return buildScene(file, { name, download: `${stem}.itb`, fresh: true });
}

function sampleScene(meta) {
  return { meta, sample: meta.sample, file: undefined, original: undefined, built: { key: '{}', noWeather: false } };
}

async function showSample(button) {
  await checkKept();
  build?.abort();
  build = undefined;
  last = undefined;
  hideError();
  $('build').hidden = true;
  const slug = button.dataset.sample;
  window.__scene = { state: 'sample', sample: slug, events: [] };
  announce(`Showing the sample walk ${button.dataset.name}.`);
  const meta = {
    sample: slug,
    name: `Sample walk: ${button.dataset.name}`,
    download: `${slug}.itb`,
    gpx: `/samples/${slug}.gpx`,
    src: `/samples/${slug}.itb`,
    fresh: true,
  };
  if (buildKey() !== '{}') {
    current = sampleScene(meta);
    await buildScene(await gpxOf(current), meta);
    return;
  }
  current = sampleScene(meta);
  show(meta);
  await showAdjusted(true);
}

// A page refuses what it can tell from the drop itself, the way the worker
// refuses a file that isn't a GPX file
function refuse(text) {
  build?.abort();
  last = undefined;
  window.__scene = { state: 'failed', reason: 'input', error: text, events: [] };
  $('build').hidden = true;
  showError('input', sentence(text));
  announce(`${LEADS.input} ${sentence(text)}`);
}

function dropped(transfer) {
  const items = [...(transfer.items ?? [])].filter((item) => item.kind === 'file');
  const files = [...transfer.files];
  if (files.length === 0) return;
  if (files.length > 1) {
    refuse('drop one GPX file at a time');
    return;
  }
  if (items[0]?.webkitGetAsEntry?.()?.isDirectory) {
    refuse(`${files[0].name} is a folder, not a GPX file`);
    return;
  }
  build?.abort();
  queue(() => buildFile(files[0]));
}

$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  build?.abort();
  queue(() => buildFile(file));
});

// The scene worker's downloads get a head start once a visitor reaches for
// a file or a control, unless they asked the browser to save data
function headStart() {
  if (!navigator.connection?.saveData) scenes.start();
}

$('file').addEventListener('click', headStart);
window.addEventListener('dragenter', (event) => event.dataTransfer?.types.includes('Files') && headStart());
for (const type of ['pointerdown', 'focusin']) $('controls').addEventListener(type, headStart);

// Dropping a file anywhere else would open it in place of the page
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());
for (const zone of [$('drop'), $('frame')]) {
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    $('drop').classList.add('over');
  });
  zone.addEventListener('dragleave', () => $('drop').classList.remove('over'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    $('drop').classList.remove('over');
    dropped(event.dataTransfer);
  });
}

for (const button of document.querySelectorAll('[data-sample]')) {
  button.addEventListener('click', () => {
    build?.abort();
    queue(() => showSample(button));
  });
}

$('cancel').addEventListener('click', () => build?.abort());
$('retry').addEventListener('click', () => last && queue(() => buildScene(last.file, last.meta)));
$('no-map-data').addEventListener('click', () => {
  if (!last) return;
  controls.get('no-map-data').value = true;
  save();
  queue(() => buildScene(last.file, last.meta));
});

// --- Files: a palette from Lospec and a theme

$('palette-choose').addEventListener('click', () => $('palette-input').click());
$('palette-input').addEventListener('change', () => {
  const file = $('palette-input').files[0];
  $('palette-input').value = '';
  if (file) queue(() => choosePalette(file));
});

async function choosePalette(file) {
  const control = controls.get('palette');
  control.say();
  const text = await file.text();
  try {
    await scenes.check('palette', text, file.name);
  } catch (error) {
    control.say(error.message);
    return;
  }
  paletteFile = { name: file.name, text };
  const colours = text.split('\n').map((line) => line.trim()).filter((line) => /^[0-9a-f]{6}$/i.test(line)).map((line) => `#${line}`);
  control.widget.useFile(file.name, colours);
  control.value = PALETTE_FILE;
  setLive('palette');
  await showChanges();
}


async function chooseTheme(file) {
  const control = controls.get('theme');
  control.say();
  const text = await file.text();
  try {
    await scenes.check('theme', text, file.name);
  } catch (error) {
    control.input.value = '';
    control.say(error.message);
    return;
  }
  themeFile = { name: file.name, text };
  setTheme(URL.createObjectURL(new Blob([text], { type: 'text/plain' })));
  await showChanges();
}

// The element keeps each address it read, so every file gets a fresh one
function setTheme(url) {
  const old = themeUrl;
  themeUrl = url;
  if (url) hike.setAttribute('theme', url);
  else hike.removeAttribute('theme');
  $('theme-remove').hidden = !url;
  if (old) URL.revokeObjectURL(old);
}

$('theme-remove').addEventListener('click', () => {
  controls.get('theme').value = undefined;
  themeFile = undefined;
  setTheme(undefined);
  queue(showChanges);
});

// --- Map data servers

for (const { box } of servers.boxes) {
  box.addEventListener('change', () => {
    save();
    queue(checkServers);
  });
}

// None left that can serve this slab is said at once, before any build
async function checkServers() {
  servers.problem.hidden = true;
  if (!current) return;
  try {
    await scenes.checkServers(await gpxOf(current), { options: buildOptions(), skip: skipped() });
  } catch (error) {
    servers.problem.textContent = sentence(error.message);
    servers.problem.hidden = false;
  }
}

// --- Back to the defaults

$('reset-all').addEventListener('click', () => queue(resetAll));

async function resetAll() {
  showFormat('png');
  for (const control of controls.values()) {
    control.value = undefined;
    control.say();
  }
  ticked.clear();
  paletteFile = undefined;
  controls.get('palette').widget.useFile(undefined);
  themeFile = undefined;
  setTheme(undefined);
  for (const { box } of servers.boxes) box.checked = true;
  servers.problem.hidden = true;
  for (const [name] of controls) if (['live', 'camera'].includes(route(name))) setLive(name);
  setLive('aspect');
  nameDownload();
  bounds();
  pressLooks();
  hike.reset();
  save();
  back = [];
  unchecked = [];
  keptGif = false;
  $('kept').hidden = true;
  announce('Everything is back to its default.');
  await refresh();
}

// --- Settings kept between visits

const settings = new Settings();

function unticked() {
  return servers.boxes.filter(({ box }) => !box.checked).map(({ box }) => box.value);
}

function save() {
  const options = {};
  for (const [name, control] of controls) {
    const value = control.value;
    if (value === undefined || NOT_KEPT.includes(name) || (name === 'palette' && value === PALETTE_FILE)) continue;
    options[name] = value;
  }
  if (format === 'gif') options[FORMAT] = format;
  settings.save(options, unticked());
}

// The kept settings that are back on the controls, and those among them the
// tool has yet to check
let back = [];
let unchecked = [];
let keptGif = false;

// Whether a number lies in the range the tool gives for its option. A
// slider keeps a number typed past its ends, so the range is asked here
function inRange(option, value) {
  if (option.kind !== 'number' || !option.range || typeof value !== 'number') return true;
  return value >= option.range[0] && value <= option.range[1];
}

// The kept settings back on the controls. A value the controls no longer
// take, or a number outside its option's range, is dropped
function restore() {
  $('remember-set').hidden = !settings.store;
  const { options, skip } = settings.load();
  $('remember').checked = settings.remember;
  keptGif = options[FORMAT] === 'gif';
  if (keptGif) showFormat('gif');
  for (const [name, value] of Object.entries(options)) {
    const control = controls.get(name);
    if (!control || NOT_KEPT.includes(name)) continue;
    control.value = value;
    if (control.value === value && inRange(control.option, value)) back.push(name);
    else control.value = undefined;
  }
  unchecked = back.filter((name) => typed(controls.get(name).option));
  for (const { box } of servers.boxes) box.checked = !skip.includes(box.value);
  showKept();
}

// The kept values on the diorama and the sliders, and named on the first
// screen in the order the page shows them
function showKept() {
  for (const name of back) if (route(name) === 'live') setLive(name);
  if (back.includes('size')) setLive('aspect');
  nameDownload();
  bounds();
  pressLooks();
  save();
  const names = [...document.querySelectorAll('#controls [data-option], #controls .servers')].flatMap((shown) => {
    if (shown.dataset.option) return back.includes(shown.dataset.option) ? [label(shown.dataset.option)] : [];
    return unticked().length ? ['Map data servers'] : [];
  });
  if (keptGif) names.unshift('GIF animation');
  $('kept-text').textContent = names.length ? `Your settings from last time are back: ${list(names)}.` : '';
  $('kept').hidden = names.length === 0;
}

// The tool checks the kept values with the first hike, as its checks need
// the scene worker, which a page with no hike hasn't started. A value the
// tool no longer takes is dropped
async function checkKept() {
  const names = unchecked;
  unchecked = [];
  if (names.length === 0) return;
  try {
    await scenes.check('options', valuesOf(names));
    return;
  } catch {
    // One of them is wrong, or the worker didn't start: each is tried alone
  }
  const dropped = [];
  for (const name of names) {
    try {
      await scenes.check('options', { [name]: valueOf(name) });
    } catch (error) {
      // A worker that failed to start says nothing about the value
      if (error.reason === 'usage') dropped.push(name);
    }
  }
  if (dropped.length === 0) return;
  for (const name of dropped) controls.get(name).value = undefined;
  back = back.filter((name) => !dropped.includes(name));
  for (const name of dropped) if (route(name) === 'live') setLive(name);
  showKept();
}

function list(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

$('remember').addEventListener('change', () => {
  settings.remember = $('remember').checked;
  save();
  announce(settings.remember ? 'Your settings are kept in this browser.' : 'Your settings are no longer kept in this browser.');
});
$('kept-reset').addEventListener('click', () => {
  // The notice hides with its button, so focus goes on to the file field
  $('file').focus();
  queue(resetAll);
});

// --- The cache

async function showCache() {
  const { bytes, entries } = await scenes.cacheSize();
  window.__scene.cache = { bytes, entries };
  $('cache').textContent = entries
    ? `Your browser has saved ${(bytes / 1e6).toFixed(1)}MB of downloads from the data services, so the same hike builds again without downloading anything.`
    : 'Downloads from the data services are saved in your browser, so the same hike builds again without downloading anything.';
  $('clear').hidden = entries === 0;
}

$('clear').addEventListener('click', async () => {
  await scenes.clearCache();
  showCache();
});

makeControls();
controls.get('theme').input.addEventListener('change', () => {
  const file = controls.get('theme').input.files[0];
  if (file) queue(() => chooseTheme(file));
});
setLive('aspect');
nameDownload();
pressLooks();
restore();

window.__controls = {
  shown: [...document.querySelectorAll('[data-option]')].map((element) => element.dataset.option),
  leftOut: Object.keys(LEFT_OUT),
  later: [...OPTIONS.values()].filter((option) => place(option) === 'later').map((option) => option.name),
  // Sets a control as a visitor would, and settles once the change shows
  set(name, value) {
    const control = controls.get(name);
    control.value = value;
    control.commit();
    return this.settled();
  },
  value: valueOf,
  // Chooses PNG stills or GIF animations
  format(chosen) {
    const input = document.querySelector(`input[name="format"][value="${chosen}"]`);
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return this.settled();
  },
  // What this browser keeps, as stored
  kept: () => settings.kept(),
  // The message shown under a control, or under the servers
  problem(name) {
    const shown = name === 'servers' ? servers.problem : controls.get(name).problem;
    return shown.hidden ? '' : shown.textContent;
  },
  reset() {
    $('reset-all').click();
    return this.settled();
  },
  // Shows a tab
  tab(id) {
    tabs.select(id);
  },
  // Shows a control: its tab, and its fold opened
  reveal(name) {
    const shown = controls.get(name)?.element ?? (name === 'servers' ? servers.set : undefined);
    tabs.select(tabs.of(shown));
    const fold = shown.closest('details.more');
    if (fold) fold.open = true;
  },
  // Waits for every change asked so far
  async settled() {
    let seen;
    do {
      seen = work;
      await work;
    } while (seen !== work);
  },
};
showCache();
