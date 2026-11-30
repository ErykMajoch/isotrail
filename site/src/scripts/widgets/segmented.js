// One choice of a few, as a row of buttons: radios in a fieldset. An empty
// value is the unset choice. `extra` adds a choice that reads its own field,
// such as a colour or a number of plays

import { choice, element, group, icon } from './dom.js';

export function segmented(context, choices, { className = '', extra } = {}) {
  const numbers = choices.every(({ value }) => typeof value === 'number');
  const all = extra ? [...choices, { value: extra.value, text: extra.text }] : choices;
  const made = all.map(({ value, text, icon: name }) =>
    choice('radio', context.id, value, [...(name ? [icon(name)] : []), element('span', { textContent: text })], 'segment'));
  const radios = made.map(({ input }) => input);
  radios[0].id = context.id;
  const set = group(context, `segmented ${className}`.trim(), [
    element('div', { className: 'segments' }, made.map(({ label }) => label)),
    ...(extra ? [extra.field] : []),
  ]);
  const picked = () => radios.find((radio) => radio.checked);
  const showExtra = () => {
    if (extra) extra.field.hidden = picked()?.value !== extra.value;
  };
  for (const radio of radios) {
    radio.addEventListener('change', () => {
      showExtra();
      context.commit();
    });
  }
  if (extra) {
    extra.field.addEventListener('input', () => {
      const own = radios.at(-1);
      if (!own.checked) {
        own.checked = true;
        showExtra();
      }
    });
    extra.field.addEventListener('change', () => context.commit());
  }
  return {
    element: set,
    get() {
      const value = picked()?.value;
      if (value === undefined || value === '') return undefined;
      if (extra && value === extra.value) return extra.read();
      return numbers ? Number(value) : value;
    },
    set(value) {
      const own = extra?.accepts(value);
      if (own) extra.write(value);
      const wanted = own ? extra.value : String(value ?? '');
      for (const radio of radios) radio.checked = radio.value === wanted;
      showExtra();
    },
  };
}

// A last choice with a field of its own, labelled by `name`
function extraChoice(value, text, input, name, { read, accepts, write }) {
  input.setAttribute('aria-label', name);
  return { value, text, field: element('span', { className: 'extra' }, [input]), read, accepts, write };
}

// A colour of your own, as #rrggbb
export function colourChoice(text, name) {
  const input = element('input', { type: 'color', value: '#1e2a33' });
  return extraChoice('colour', text, input, name, {
    read: () => input.value.toLowerCase(),
    accepts: (value) => /^#[0-9a-f]{6}$/i.test(value ?? ''),
    write: (value) => (input.value = value.toLowerCase()),
  });
}

// A whole number of your own, kept as text like the option's other words
export function numberChoice(text, name, [min, max]) {
  const input = element('input', { type: 'number', min, max, step: 1, value: 2, className: 'field' });
  return extraChoice('number', text, input, name, {
    read: () => input.value.trim() || undefined,
    accepts: (value) => /^\d+$/.test(String(value ?? '')),
    write: (value) => (input.value = String(value)),
  });
}

// Words of your own, where the other choices are set words
export function textChoice(text, name, taken) {
  const input = element('input', { type: 'text', spellcheck: false, autocomplete: 'off', className: 'field' });
  return extraChoice('text', text, input, name, {
    read: () => input.value.trim() || undefined,
    accepts: (value) => value !== undefined && !taken.includes(value),
    write: (value) => (input.value = value),
  });
}
