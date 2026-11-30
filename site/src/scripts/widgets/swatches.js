// Colours to pick from: a card for each palette, or a row of route colours
// with one of your own

import palettes from '../../palettes.json';
import { choice, element, group } from './dom.js';

// The value of the card that holds a palette file
export const PALETTE_FILE = 'file';

function cells(colours) {
  return element('span', { className: 'cells' }, colours.map((colour) => {
    const cell = element('i');
    cell.style.setProperty('--colour', colour);
    return cell;
  }));
}

// A card per built-in palette, a card with no palette, and one for a
// palette file once one is chosen, named after it
export function paletteCards(context, choices) {
  const made = choices.map((name) => {
    const face = name === 'none'
      ? [element('span', { className: 'cells plain', textContent: 'Full colour' })]
      : [cells(palettes[name] ?? [])];
    return choice('radio', context.id, name, [element('span', { className: 'name', textContent: context.word(name) }), ...face], 'swatch-card');
  });
  const file = choice('radio', context.id, PALETTE_FILE, [element('span', { className: 'name' }), cells([])], 'swatch-card');
  file.label.hidden = true;
  made.push(file);
  made[0].input.id = context.id;
  const set = group(context, 'cards', [element('div', { className: 'boxes' }, made.map(({ label }) => label))]);
  for (const { input } of made) input.addEventListener('change', () => context.commit());
  return {
    element: set,
    get: () => made.find(({ input }) => input.checked)?.input.value,
    set(value) {
      const wanted = value === PALETTE_FILE && file.label.hidden ? undefined : value;
      for (const { input } of made) input.checked = input.value === wanted;
      // A palette that isn't here leaves the default ticked
      if (!made.some(({ input }) => input.checked)) made[0].input.checked = true;
    },
    // Shows the visitor's palette file on its own card, or takes it away
    useFile(name, colours) {
      file.label.hidden = !name;
      file.label.querySelector('.name').textContent = name ?? '';
      file.label.querySelector('.cells').replaceWith(cells(colours ?? []));
      if (!name && file.input.checked) made[0].input.checked = true;
    },
  };
}

// Route colours from the page's palette, the route's own red first
const ROUTE_COLOURS = [
  ['#d64834', 'Red'], ['#da863e', 'Orange'], ['#e8c170', 'Yellow'], ['#a8ca58', 'Green'],
  ['#73bed3', 'Blue'], ['#c65197', 'Pink'], ['#ebede9', 'White'], ['#151d28', 'Black'],
];

export function colours(context) {
  const made = ROUTE_COLOURS.map(([value, name]) => {
    const swatch = element('i');
    swatch.style.setProperty('--colour', value);
    const made = choice('radio', context.id, value, [swatch], 'colour');
    made.input.setAttribute('aria-label', name);
    return made;
  });
  made[0].input.id = context.id;
  const picker = element('input', { type: 'color', value: '#00ff00' });
  picker.setAttribute('aria-label', 'Your own colour');
  const own = choice('radio', context.id, 'own', [element('span', { textContent: 'Your own' })], 'colour own');
  own.input.setAttribute('aria-label', 'Your own colour, as chosen beside it');
  const set = group(context, 'colours', [element('div', { className: 'boxes' }, [...made.map(({ label }) => label), own.label, picker])]);
  for (const { input } of [...made, own]) input.addEventListener('change', () => context.commit());
  picker.addEventListener('input', () => {
    own.input.checked = true;
  });
  picker.addEventListener('change', () => context.commit());
  return {
    element: set,
    get() {
      const picked = [...made, own].find(({ input }) => input.checked)?.input.value;
      return picked === 'own' ? picker.value.toLowerCase() : picked;
    },
    set(value) {
      const shown = String(value ?? '').toLowerCase();
      const listed = made.some(({ input }) => input.value === shown);
      if (!listed && /^#[0-9a-f]{6}$/.test(shown)) picker.value = shown;
      for (const { input } of made) input.checked = input.value === shown;
      own.input.checked = !listed && /^#[0-9a-f]{6}$/.test(shown);
    },
  };
}
