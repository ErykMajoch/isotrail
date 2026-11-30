// Several choices, any of them ticked: checkboxes in a fieldset, as chips or
// as shape thumbnails. Nothing ticked is `none`

import { choice, element, group, icon } from './dom.js';

function boxes(context, className, made) {
  const set = group(context, className, [element('div', { className: 'boxes' }, made.map(({ label }) => label))]);
  for (const { input } of made) input.addEventListener('change', () => context.commit());
  return {
    element: set,
    inputs: made.map(({ input, label }) => ({ box: input, label })),
    get() {
      const picked = made.filter(({ input }) => input.checked).map(({ input }) => input.value);
      return picked.length ? picked.join(',') : 'none';
    },
    set(value) {
      const picked = String(value ?? '').split(',');
      for (const { input } of made) input.checked = picked.includes(input.value);
    },
  };
}

export function chips(context, choices) {
  return boxes(context, 'chips', choices.map((value) =>
    choice('checkbox', context.id, value, [icon('check'), element('span', { textContent: context.word(value) })], 'chip')));
}

// Each shape drawn at its own ratio, `ratios` as CSS ratios such as 9 / 16
export function shapes(context, ratios) {
  return boxes(context, 'shapes', Object.entries(ratios).map(([value, ratio]) => {
    const drawn = element('i');
    drawn.style.setProperty('--ratio', ratio);
    return choice('checkbox', context.id, value, [element('span', { className: 'well' }, [drawn]), element('span', { textContent: context.word(value) })], 'shape');
  }));
}
