// Where every option sits on the page and what it is called there: five
// tabs, each with its everyday controls first and the rest in a fold, and
// for each option its label, its hint and the words on its choices. The
// page reads nothing about an option's place or wording from anywhere else
//
// An entry is an option's name, one of the page's own parts (`looks`,
// `servers`, `still-note`, `gif-note`), or `{ gif: [...] }` for options
// shown only while a GIF is chosen

export const TABS = [
  {
    id: 'scene',
    title: 'Scene',
    icon: 'cloud-sun',
    everyday: ['looks', 'season', 'weather', 'time', 'palette'],
    more: ['sun', 'shadows', 'soft-shadows', 'occlusion', 'god-rays', 'night-sky', 'weather-effects', 'no-weather', 'theme'],
  },
  {
    id: 'land',
    title: 'Land',
    icon: 'mountain',
    everyday: ['mesher', 'exaggeration', 'prop-density'],
    more: [
      'block-height', 'outlines', 'paths', 'streams', 'strata', 'base-blocks', 'detail', 'padding', 'footprint', 'no-map-data', 'servers',
    ],
  },
  {
    id: 'route',
    title: 'Route',
    icon: 'route',
    everyday: ['route-colour', 'route-width', 'markers'],
    more: ['route-hidden', 'trim-start', 'trim-end', 'times'],
  },
  {
    id: 'text',
    title: 'Text',
    icon: 'type',
    everyday: ['still-note', 'overlay', 'title', 'stats', 'units'],
    more: ['subtitle', 'title-size', 'date', 'date-format', 'layout', 'panel', 'credit-extra', 'no-attribution', 'safe-area'],
  },
  {
    id: 'export',
    title: 'Export',
    icon: 'download',
    everyday: ['aspect', 'pitch', 'gif-note', { gif: ['duration', 'orbit', 'loop-back'] }],
    more: ['scale', 'size', 'background', 'turn', 'zoom', { gif: ['intro', 'hold', 'pace', 'fps', 'step-fps', 'gif-scale', 'loop'] }],
  },
];

// The page's own parts, which aren't options
export const PARTS = ['looks', 'servers', 'still-note', 'gif-note'];

const STILL = 'Shows on the still';

// Each option's label, hint, Auto words, choice words and tag
export const TEXT_OF = {
  season: {
    label: 'Season',
    hint: "The hike's own season follows the day you walked.",
    words: { auto: "The hike's own" },
  },
  weather: {
    label: 'Weather',
    hint: 'Draws this sky in place of the weather on the day.',
  },
  time: {
    label: 'Time of day',
    hint: 'Lights the scene as at this time on the day of the hike.',
    auto: 'As walked',
  },
  palette: {
    label: 'Colours',
    hint: 'Every pixel is drawn in one of these colours.',
    words: { apollo: 'Apollo', 'resurrect-64': 'Resurrect 64', 'aap-64': 'AAP-64', none: 'None' },
  },
  sun: {
    label: 'Sun by hand',
    hint: 'Places the sun yourself, in place of the time of day.',
    auto: 'From the time',
  },
  shadows: { label: 'Shadows', hint: 'Shadows cast by the land, trees and boulders.' },
  'soft-shadows': { label: 'Shadow edges', hint: 'From hard edges at 0 to soft ones at 4.' },
  occlusion: { label: 'Shade in hollows', hint: 'How much hollows and valley floors darken. 0 leaves them as they are.' },
  'god-rays': {
    label: 'Sunbeams',
    hint: 'Auto shows them through a partly cloudy sky.',
    words: { auto: 'Auto', on: 'Always', off: 'Never' },
  },
  'night-sky': { label: 'Stars and moon', hint: 'They come out after dusk.' },
  'weather-effects': {
    label: 'Weather drawn',
    hint: 'What the weather adds to the picture.',
    words: { clouds: 'Clouds', shade: 'Cloud shade', rain: 'Rain', snow: 'Snow', haze: 'Haze' },
  },
  'no-weather': { label: 'Leave out the weather', hint: 'This also leaves out the snow and ice it brings.' },
  theme: { label: 'Theme file', hint: 'Your own colours and words, from a theme file made with the command-line tool.' },

  mesher: {
    label: 'Terrain style',
    hint: 'Blocks stack the land in steps. Smooth draws it as slopes.',
    words: { voxel: 'Blocks', smooth: 'Smooth' },
  },
  exaggeration: { label: 'Height', hint: 'How many times taller than life the land is drawn.', auto: 'Automatic' },
  'prop-density': { label: 'Trees and boulders', hint: 'From none at 0 to twice the usual number at 2.' },
  'block-height': { label: 'Block height', hint: 'How tall each block is beside its width.' },
  outlines: { label: 'Outlines', hint: 'From no outlines at 0 to strong ones at 2.' },
  paths: { label: 'Paths', hint: 'Paths and roads from the map, as lighter ground.' },
  streams: { label: 'Streams', hint: 'Streams from the map.' },
  strata: { label: 'Rock layers on the sides', hint: "Soil and rock on the slab's cut sides. Off draws plain stone." },
  'base-blocks': { label: 'Base depth', hint: 'How many blocks the slab goes below the lowest ground.' },
  detail: { label: 'Detail', hint: "Squares along the slab's long side. More shows finer ground and takes longer to build." },
  padding: { label: 'Ground around the route', hint: "A share of the route's size on each side, and at least this many metres." },
  footprint: {
    label: 'Slab sides',
    hint: "Which way the slab's sides run.",
    words: { route: 'Along the route', north: 'North up' },
  },
  'no-map-data': { label: 'Leave out map data', hint: 'Builds from the elevation alone, without lakes, woods and paths.' },

  'route-colour': { label: 'Route colour', hint: 'The height profile follows it too.' },
  'route-width': { label: 'Route width', hint: 'In drawn pixels.' },
  markers: {
    label: 'Markers',
    hint: 'The moving dot leads the route in animations.',
    words: { start: 'Start', finish: 'Finish', head: 'Moving dot' },
  },
  'route-hidden': {
    label: 'Behind ridges',
    hint: 'How the route shows where a ridge hides it.',
    words: { dashed: 'Dashed', dim: 'Faded', solid: 'Solid', off: 'Hidden' },
  },
  'trim-start': { label: 'Trim the start', hint: 'Cuts this far off the start, to keep where you set out private.', auto: 'None' },
  'trim-end': { label: 'Trim the end', hint: 'Cuts this far off the end, to keep where you finished private.', auto: 'None' },
  times: {
    label: 'Times kept',
    hint: 'The times stored in the scene file. Rounded keeps your start to the nearest half hour.',
    words: { recorded: 'As recorded', coarse: 'Rounded', none: 'None' },
  },

  overlay: {
    label: 'Text on the picture',
    hint: 'What is printed over the diorama.',
    words: { title: 'Title', date: 'Date', stats: 'Stats', profile: 'Height profile' },
  },
  title: { label: 'Title', hint: "Leave it empty for the hike's name." },
  stats: {
    label: 'Stats',
    hint: "They're printed in the order of the boxes.",
    words: {
      distance: 'Distance', gain: 'Climb', loss: 'Descent', time: 'Moving time', elapsed: 'Total time',
      high: 'High point', low: 'Low point', speed: 'Speed', pace: 'Pace',
    },
  },
  units: { label: 'Units', words: { metric: 'Metric', imperial: 'Imperial' } },
  subtitle: { label: 'Line under the title', hint: 'None keeps a long title in one piece.' },
  'title-size': { label: 'Title size', words: { large: 'Large', small: 'Small' } },
  date: { label: 'Date text', hint: "Leave it empty for the hike's date." },
  'date-format': {
    label: 'Date style',
    words: { long: 'Saturday 14 June 2025', short: '14 Jun 2025', iso: '2025-06-14' },
  },
  layout: {
    label: 'Text layout',
    hint: 'Auto follows the shape of the picture.',
    words: { auto: 'Auto', stacked: 'Stacked', column: 'Side column' },
  },
  panel: { label: 'Behind the text', words: { frosted: 'Frosted panels', none: 'Outline only' } },
  'credit-extra': {
    label: 'Your own credit line',
    hint: 'A line under the data credit, such as your name or site. It shows on the live diorama too.',
  },
  'no-attribution': { label: 'Leave out the data credit', hint: "You'll get the credit to add to your post instead." },
  'safe-area': {
    label: 'Margins kept clear',
    hint: 'Room left at the edges for what an app draws over a post.',
    auto: "The shape's own",
  },

  aspect: {
    label: 'Shape',
    hint: 'Each shape you tick gives a picture. The diorama shows the first.',
    words: { story: 'Story', video: 'Video', portrait: 'Tall post', feed: 'Post', square: 'Square', wide: 'Wide' },
  },
  pitch: { label: 'Tilt', hint: 'How far the camera looks down. Drag the diorama to turn it.' },
  duration: { label: 'Length', hint: 'The whole GIF, from 1 to 60 seconds.' },
  orbit: { label: 'Camera turn', hint: 'How far the camera turns while the route draws. 0 keeps it still.' },
  'loop-back': { label: 'Loop back', hint: 'Undraws the route at the end, so the loop has no jump.' },
  scale: {
    label: 'Pixel size',
    hint: 'How large each drawn pixel is in the file. Smaller pixels show more detail.',
    tag: STILL,
  },
  size: { label: 'Exact sizes', hint: 'Sizes in pixels, in place of the shapes. Each one gives a picture.', tag: STILL },
  background: { label: 'Behind the diorama', words: { sky: 'Sky', transparent: 'Transparent' } },
  turn: { label: 'Turn', hint: 'This follows the diorama as you drag it.' },
  zoom: { label: 'Zoom', hint: 'This follows the diorama as you zoom. Above 1 crops it.' },
  intro: { label: 'Pause before the route', auto: '5% of the clip' },
  hold: { label: 'Pause at the end', auto: '15% of the clip' },
  pace: {
    label: 'Route speed',
    hint: 'As walked follows the times you recorded.',
    words: { distance: 'Even', time: 'As walked' },
  },
  fps: { label: 'Frames a second', hint: 'From 1 to 50. Fewer makes a smaller file.' },
  'step-fps': { label: 'Choppy motion', hint: 'Fewer different pictures a second, for game-like motion.', auto: 'Every frame' },
  'gif-scale': { label: 'GIF pixel size', hint: 'A GIF pixel size of 1 is about a quarter of the bytes.', auto: 'As the still' },
  loop: { label: 'Plays', hint: 'How many times the GIF plays.', words: { forever: 'Forever', once: 'Once' } },
};

// Every option the layout places, in page order
export function placed() {
  return TABS.flatMap((tab) => [...tab.everyday, ...tab.more])
    .flatMap((entry) => (typeof entry === 'object' ? entry.gif : [entry]))
    .filter((name) => !PARTS.includes(name));
}

// What is wrong with the layout for these options: options placed nowhere,
// names that aren't options, options placed twice, and placed options with
// no label
export function unplaced(names, leftOut, later) {
  const here = placed();
  const elsewhere = [...leftOut, ...later];
  return {
    missing: names.filter((name) => !here.includes(name) && !elsewhere.includes(name)),
    extra: here.filter((name) => !names.includes(name)),
    twice: [...here, ...elsewhere].filter((name, at, all) => all.indexOf(name) !== at),
    unlabelled: here.filter((name) => !TEXT_OF[name]?.label),
  };
}

// An option's label, as the page shows it
export function label(name) {
  return TEXT_OF[name]?.label ?? `${name.charAt(0).toUpperCase()}${name.slice(1).replaceAll('-', ' ')}`;
}

// A label inside a sentence: lower case, unless its first word is all
// capitals, as in GIF pixel size
function phrase(name) {
  const text = label(name);
  const first = text.split(' ')[0];
  return first.length > 1 && first === first.toUpperCase() ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

// A message of the tool's with each flag named by its control's label, so
// --scale 7 becomes pixel size 7. Only a flag that starts a word counts, so
// a file name such as walk--2.gpx stays. `aliases` maps other names to options
export function plain(message, aliases = {}) {
  return String(message).replace(/(^|[^\w-])--([a-z][a-z-]*)(=)?/g, (_, before, name, equals) => {
    const text = phrase(aliases[name] ?? name);
    return `${before}${text}${equals ? ' ' : ''}`;
  });
}
