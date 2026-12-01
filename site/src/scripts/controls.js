// The page's controls, made from the description of every option that
// `isotrail render` takes: site/src/options.json, written by the build from
// the tool's own definitions. Where each one sits and what it is called are
// in layout.js. This file says which widget each one gets, and how a change
// reaches the diorama

import description from '../options.json';
import { TABS, TEXT_OF, label, plain, unplaced } from './layout.js';
import { chips, shapes } from './widgets/chips.js';
import { element, word } from './widgets/dom.js';
import { margins, pair } from './widgets/pair.js';
import { colourChoice, numberChoice, segmented, textChoice } from './widgets/segmented.js';
import { sizes } from './widgets/sizes.js';
import { scales, slider } from './widgets/slider.js';
import { colours, paletteCards } from './widgets/swatches.js';
import { file, text } from './widgets/text.js';
import { toggle } from './widgets/toggle.js';

export const OPTIONS = new Map(description.map((option) => [option.name, option]));
export { TABS, label };

// Options shown only while a GIF is chosen
export const GIF_ONLY = TABS.flatMap((tab) => [...tab.everyday, ...tab.more]).filter((entry) => typeof entry === 'object')
  .flatMap((entry) => entry.gif);
// Change a finished scene, with no download
export const ADJUST = ['exaggeration', 'season', 'no-weather'];
// Need the scene built again from the GPX file
export const REBUILD = ['detail', 'no-map-data', 'padding', 'footprint', 'times', 'trim-start', 'trim-end'];
// Set by turning and zooming the diorama
export const CAMERA = ['turn', 'pitch', 'zoom'];
// Text on the stills, which the live view doesn't draw. The extra credit
// line shows live too
export const TEXT = [
  'overlay', 'no-attribution', 'panel', 'title', 'title-size', 'subtitle', 'date', 'date-format', 'stats', 'units', 'layout',
];
// Change only the stills
export const STILL = ['scale', 'size', 'safe-area', ...TEXT];
// Change only the GIFs. The other animation options also change how the
// diorama plays, but a GIF that loops doesn't make the play button loop
export const CLIP = ['fps', 'step-fps', 'gif-scale', 'loop'];
// Left out of the page, and why
export const LEFT_OUT = {
  offline: 'a page has no cache folder to build from',
  'cache-dir': 'a page has no cache folder',
  'overpass-url': 'the map data servers are chosen with their boxes',
  'terrain-url': 'the page asks the built-in elevation service',
  'weather-url': 'the page asks the built-in weather service',
  heading: 'the turn gives the same view',
  ffmpeg: 'a page runs no programs',
};
// Where the page starts when it differs from the tool's default
export const PAGE_DEFAULTS = { aspect: 'wide' };

export const SHAPES = {
  story: '9 / 16',
  video: '9 / 16',
  portrait: '3 / 4',
  feed: '4 / 5',
  square: '1 / 1',
  wide: '16 / 9',
};
// Each shape's size in pixels
export const PIXELS = {
  story: [1080, 1920],
  video: [1080, 1920],
  portrait: [1080, 1440],
  feed: [1080, 1350],
  square: [1080, 1080],
  wide: [1920, 1080],
};

// The scales that divide every one of these sides, as the tool needs
export function scalesFor(sides) {
  const fit = Array.from({ length: 16 }, (_, at) => at + 1).filter((scale) => sides.every((side) => side % scale === 0));
  return fit.length ? fit : [1];
}

// The page refuses to start when an option has no place
{
  const later = description.filter((option) => place(option) === 'later').map((option) => option.name);
  const found = unplaced([...OPTIONS.keys()], Object.keys(LEFT_OUT), later);
  const wrong = Object.entries(found).filter(([, names]) => names.length);
  if (wrong.length) throw new Error(`the page's layout doesn't fit the options: ${wrong.map(([what, names]) => `${what} ${names.join(', ')}`).join('; ')}`);
}

const ALIASES = Object.fromEntries(description.flatMap((option) => option.aliases.map((alias) => [alias, option.name])));

// A message of the tool's, with each flag named by its control's label
export function plainMessage(message) {
  return plain(message, ALIASES);
}

// Examples in fields that start empty
const EXAMPLES = { 'credit-extra': 'example.com' };
// Number fields that take whole numbers
const WHOLE = ['N', 'PX'];
// Steps of the sliders for numbers with a fraction. Angles move a degree at
// a time, so an arrow key is worth pressing, and a finer one can be typed
const STEPS = {
  'block-height': 0.05, occlusion: 0.05, 'soft-shadows': 0.1, 'prop-density': 0.05, outlines: 0.1, zoom: 0.05, pitch: 1, turn: 1, orbit: 1,
};
// Units in what a slider says as it moves
const UNITS = { DEG: '°', SECONDS: 's', X: 'x' };
const SEASON_ICONS = { auto: 'calendar', spring: 'sprout', summer: 'sun', autumn: 'leaf', winter: 'snowflake' };
const WEATHER_ICONS = { clear: 'sun', cloudy: 'cloud-sun', overcast: 'cloud', rain: 'cloud-rain', snow: 'cloud-snow', fog: 'cloud-fog' };

const linear = (min, max, step = 1) => scales.linear({ min, max, step });

// A choice's words on the page, from the layout or the value itself
export function wordFor(name, value) {
  return TEXT_OF[name]?.words?.[value] ?? word(value);
}

const words = (name, values) => values.map((value) => ({ value, text: wordFor(name, value) }));

// The widget of each option that needs its own. A GIF's length and speed
// end at a GIF's limits, which are lower than an MP4's
const WIDGETS = {
  aspect: (context) => shapes(context, SHAPES),
  palette: (context, option) => paletteCards(context, option.choices),
  season: (context, option) => segmented(context,
    option.choices.map((value) => ({ value, text: wordFor('season', value), icon: SEASON_ICONS[value] })), { className: 'icons' }),
  weather: (context, option) => segmented(context, [{ value: '', text: 'As recorded', icon: 'history' },
    ...option.choices.map((value) => ({ value, text: wordFor('weather', value), icon: WEATHER_ICONS[value] }))], { className: 'icons' }),
  time: (context) => slider(context, scales.day(), { rest: 720 }),
  sun: (context) => pair(context, [
    { name: 'Direction', scale: linear(0, 360), unit: '°', usual: 150 },
    { name: 'Height', scale: linear(-90, 90), unit: '°', usual: 40 },
  ]),
  padding: (context) => pair(context, [
    { name: 'Share', scale: linear(0, 100), unit: '%', usual: 15 },
    { name: 'At least', scale: linear(0, 10000, 50), unit: 'm', usual: 500 },
  ]),
  'safe-area': (context) => margins(context),
  background: (context, option) => segmented(context, words('background', option.choices),
    { extra: colourChoice('A colour', 'Behind the diorama, your own colour') }),
  loop: (context, option) => segmented(context, words('loop', option.choices),
    { extra: numberChoice('A number', 'Plays, a number', option.range) }),
  subtitle: (context) => segmented(context, [{ value: '', text: "The hike's own" }, { value: 'none', text: 'None' }],
    { extra: textChoice('Your own', 'Line under the title, your own words', ['none']) }),
  'route-colour': (context) => colours(context),
  'route-width': (context) => segmented(context, [1, 2, 3, 4].map((value) => ({ value, text: String(value) }))),
  size: (context, option) => sizes(context, option.range),
  theme: (context) => file(context, '.toml,text/plain'),
  'trim-start': (context) => slider(context, scales.distance()),
  'trim-end': (context) => slider(context, scales.distance()),
  detail: (context) => slider(context, scales.log({ min: 8, max: 1024, whole: true })),
  exaggeration: (context) => slider(context, scales.log({ min: 0.1, max: 100 }), { unit: 'x', rest: 500 }),
  scale: (context) => slider(context, scales.stops(scalesFor(PIXELS.wide)), { unit: 'x' }),
  'gif-scale': (context) => slider(context, scales.stops([1, 2, 3]), { unit: 'x', rest: 2 }),
  duration: (context) => slider(context, linear(1, 60, 0.5), { unit: 's' }),
  fps: (context) => slider(context, linear(1, 50)),
  'step-fps': (context) => slider(context, linear(1, 30), { rest: 30 }),
  intro: (context) => slider(context, linear(0, 10, 0.1), { unit: 's', rest: 0.5 }),
  hold: (context) => slider(context, linear(0, 10, 0.1), { unit: 's', rest: 1.5 }),
};

function widgetFor(context, option) {
  const own = WIDGETS[option.name];
  if (own) return { name: option.name, made: own(context, option) };
  const { kind, choices = [], range = [] } = option;
  if (kind === 'switch') return { name: 'toggle', made: toggle(context) };
  if (kind === 'choice' && choices.length === 2 && choices.includes('on') && choices.includes('off')) {
    return { name: 'toggle', made: toggle(context, { on: 'on', off: 'off' }) };
  }
  if (kind === 'choice') return { name: 'segmented', made: segmented(context, words(option.name, choices)) };
  if (kind === 'list') return { name: 'chips', made: chips(context, choices.filter((choice) => choice !== 'none')) };
  if (kind === 'number') {
    const step = WHOLE.includes(option.value_name) ? 1 : STEPS[option.name] ?? 0.01;
    return { name: 'slider', made: slider(context, linear(range[0], range[1], step), { unit: UNITS[option.value_name] }) };
  }
  return { name: 'text', made: text(context, { placeholder: EXAMPLES[option.name] ?? '' }) };
}

// Whether the tool checks a value before it is used: numbers and words that
// can be typed. A palette file is checked when it is chosen
export function typed(option) {
  return option.name !== 'palette' && (['number', 'text'].includes(option.kind) || Boolean(option.open));
}

export const SERVERS = [
  { name: 'dresel', title: 'dresel.systems', runs: 'Run by Christian Dresel. It keeps no IP addresses or queries.' },
  { name: 'vk-maps', title: 'VK Maps', runs: 'Run by VK, in Russia.' },
  { name: 'overpass-api', title: 'overpass-api.de', runs: 'Run by FOSSGIS. It is often busy.' },
];

// Where an option goes on the page: `tab`, `later` (options only for MP4s)
// or `left-out`
export function place(option) {
  if (Object.hasOwn(LEFT_OUT, option.name)) return 'left-out';
  if (!option.outputs.some((output) => ['png', 'gif'].includes(output))) return 'later';
  return 'tab';
}

// How a change reaches the diorama: `camera`, `adjust`, `rebuild`, `file`,
// `still` (the stills only), `clip` (the GIFs only) or `live` (an attribute
// of <isotrail-hike>)
export function route(name) {
  if (CAMERA.includes(name)) return 'camera';
  if (STILL.includes(name)) return 'still';
  if (CLIP.includes(name)) return 'clip';
  if (ADJUST.includes(name)) return 'adjust';
  if (REBUILD.includes(name)) return 'rebuild';
  if (name === 'theme') return 'file';
  return 'live';
}

function sentence(text) {
  const plainText = plainMessage(text);
  const start = plainText.charAt(0).toUpperCase() + plainText.slice(1);
  return /[.?!]$/.test(start) ? start : `${start}.`;
}

// The default as a value: a number, from a written default such as 10s or
// "2, or the theme's", or the first colour of "#d64834, or the theme's"
// Words such as "5% of the clip" are no value: the control shows Auto
function defaultOf(option) {
  if (Object.hasOwn(PAGE_DEFAULTS, option.name)) return PAGE_DEFAULTS[option.name];
  const given = option.default;
  if (given === null || given === undefined) return undefined;
  if (option.kind === 'number') {
    const found = /^(-?\d+(?:\.\d+)?)(?:s|, or the theme's)?$/.exec(given);
    return found ? Number(found[1]) : undefined;
  }
  if (option.name === 'route-colour') return /#[0-9a-f]{6}/i.exec(given)?.[0];
  return given;
}

// One control: its element, and its value as the options JSON takes it,
// `undefined` at the default. A finished change fires `commit` on its element
export class Control {
  constructor(option) {
    this.option = option;
    this.name = option.name;
    this.default = defaultOf(option);
    const id = `option-${option.name}`;
    this.problem = element('p', { className: 'problem', id: `${id}-problem`, hidden: true });
    this.problem.setAttribute('role', 'alert');
    const text = TEXT_OF[option.name];
    const hint = element('p', { className: 'hint', id: `${id}-hint`, textContent: text.hint ?? '', hidden: !text.hint });
    this.element = element('div', { className: 'control' });
    this.element.dataset.option = option.name;
    const tag = route(option.name) === 'rebuild' ? 'Builds the scene again' : text.tag;
    const context = {
      option,
      id,
      name: text.label,
      title: [
        element('span', { className: 'label-text', textContent: text.label }),
        ...(tag ? [' ', element('span', { className: 'tag', textContent: tag })] : []),
      ],
      describedBy: `${hint.id} ${this.problem.id}`,
      auto: text.auto,
      word: (value) => wordFor(option.name, value),
      commit: () => this.commit(),
    };
    const { name, made } = widgetFor(context, option);
    this.widget = made;
    this.inputs = made.inputs;
    this.input = made.input;
    this.element.dataset.widget = name;
    // Boxes to tick, each one its own stop for the keyboard
    this.element.dataset.kind = made.inputs ? 'choices' : name;
    this.element.append(made.element, hint, this.problem);
    this.value = undefined;
  }

  get value() {
    const value = this.widget.get();
    return value === this.default ? undefined : value;
  }

  set value(value) {
    this.widget.set(value ?? this.default);
  }

  commit() {
    this.element.dispatchEvent(new Event('commit', { bubbles: true }));
  }

  // The tool's message under the control, or none
  say(message) {
    this.problem.textContent = message ? sentence(message) : '';
    this.problem.hidden = !message;
  }
}

// The boxes that leave out built-in Overpass servers
export function serverBoxes() {
  const boxes = SERVERS.map((server) => {
    const box = element('input', { type: 'checkbox', checked: true, value: server.name });
    box.dataset.server = server.name;
    const title = element('span', { className: 'label-text', textContent: server.title });
    const runs = element('span', { className: 'hint', textContent: ` ${server.runs}` });
    return { box, label: element('label', { className: 'server' }, [box, ' ', title, runs]) };
  });
  const problem = element('p', { className: 'problem', id: 'servers-problem', hidden: true });
  problem.setAttribute('role', 'alert');
  const set = element('fieldset', { className: 'servers' }, [
    element('legend', { textContent: 'Map data servers' }),
    element('p', { className: 'hint', textContent: 'The page asks these in turn for the map data. Each one left ticked may learn the area around the route.' }),
    ...boxes.map(({ label }) => label),
    problem,
  ]);
  return { set, boxes, problem };
}
