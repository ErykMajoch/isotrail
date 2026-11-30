// A slider with a field to type the value in. The value is kept apart from
// the slider's position, since a range rounds and clamps its own: a value
// typed past the slider's ends, or between its stops, stays as typed and the
// tool's checks judge it. Moving the slider shows the value as it goes, and
// it is used once the slider stops: at the pointer's release, or when a held
// key comes up. An option with no default has an Auto button, so the slider
// never sets a value by itself

import { contain, element, labelFor } from './dom.js';

const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];

const decimals = (step) => (String(step).split('.')[1] ?? '').length;
const shortest = (number) => String(Number(number.toFixed(3)));

// How a slider's position maps to a value, and back
export const scales = {
  linear: ({ min, max, step = 1 }) => ({
    numeric: true,
    range: { min, max, step },
    value: (position) => Number(Number(position).toFixed(decimals(step))),
    position: (value) => value,
  }),
  // Equal moves multiply the value by the same amount
  log: ({ min, max, whole = false }) => ({
    numeric: true,
    range: { min: 0, max: 1000, step: 1 },
    limits: { min, max },
    value(position) {
      const value = min * (max / min) ** (position / 1000);
      return whole ? Math.round(value) : Number(value.toPrecision(2));
    },
    position: (value) => (1000 * Math.log(value / min)) / Math.log(max / min),
  }),
  // Only the values in `list`
  stops: (list) => ({
    numeric: true,
    list,
    range: { min: 0, max: list.length - 1, step: 1 },
    limits: { min: 1, max: 16 },
    value(position) {
      return this.list[Math.round(position)];
    },
    position(value) {
      let best = 0;
      this.list.forEach((stop, at) => {
        if (Math.abs(stop - value) < Math.abs(this.list[best] - value)) best = at;
      });
      return best;
    },
  }),
  // A time of day as HH:MM, in 5 minute steps
  day: () => ({
    range: { min: 0, max: 1435, step: 5 },
    value(position) {
      const minutes = Number(position);
      return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    },
    position(value) {
      const found = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(value);
      return found ? Number(found[1]) * 60 + Number(found[2]) : 720;
    },
  }),
  // A distance along the route as the tool takes it, 300m or 1.5km, up to
  // the route's length once it is known
  distance: () => ({
    range: { min: 0, max: 0, step: 10 },
    value(position) {
      const metres = Number(position);
      return metres < 1000 ? `${metres}m` : `${Number((metres / 1000).toFixed(2))}km`;
    },
    position(value) {
      const found = /^\s*(\d+(?:\.\d+)?)\s*(m|km)?\s*$/i.exec(value);
      if (!found) return 0;
      return Number(found[1]) * (found[2]?.toLowerCase() === 'km' ? 1000 : 1);
    },
  }),
};

// The slider and its field
export class Track {
  constructor({ id, name, scale, unit = '', describedBy, rest, onMove, onCommit }) {
    this.scale = scale;
    this.unit = unit;
    this.rest = rest;
    this.autoText = '';
    this.onMove = onMove;
    this.onCommit = onCommit;
    this.range = element('input', { type: 'range', id, ...scale.range });
    if (describedBy) this.range.setAttribute('aria-describedby', describedBy);
    this.field = element('input', scale.numeric
      ? { type: 'number', step: 'any', inputMode: 'decimal', className: 'field' }
      : { type: 'text', spellcheck: false, autocomplete: 'off', className: 'field' });
    this.field.setAttribute('aria-label', `${name}, typed`);
    this.#fieldLimits();
    this.element = contain(element('span', { className: 'track' }, [this.range, this.field]));
    let held = false;
    let waiting = false;
    const finish = () => {
      held = false;
      if (!waiting) return;
      waiting = false;
      this.onCommit(this.value);
    };
    this.range.addEventListener('keydown', (event) => {
      if (KEYS.includes(event.key)) held = true;
    });
    this.range.addEventListener('keyup', finish);
    this.range.addEventListener('blur', finish);
    this.range.addEventListener('input', () => {
      this.value = this.scale.value(Number(this.range.value));
      this.#showValue();
      this.onMove?.(this.value);
    });
    this.range.addEventListener('change', () => {
      if (held) waiting = true;
      else this.onCommit(this.value);
    });
    this.field.addEventListener('change', () => {
      const text = this.field.value.trim();
      this.value = text === '' ? undefined : this.scale.numeric ? Number(text) : text;
      this.show(this.value);
      this.onCommit(this.value);
    });
    this.value = undefined;
  }

  #fieldLimits() {
    const limits = this.scale.limits ?? (this.scale.numeric ? this.scale.range : undefined);
    if (!limits) return;
    this.field.min = limits.min;
    this.field.max = limits.max;
  }

  #showValue() {
    const { min, max } = this.range;
    const share = Number(max) > Number(min) ? (Number(this.range.value) - min) / (max - min) : 0;
    this.element.style.setProperty('--fill', `${Math.round(share * 1000) / 10}%`);
    const auto = this.value === undefined;
    this.element.classList.toggle('auto', auto);
    this.field.value = auto ? '' : this.scale.numeric ? shortest(this.value) : this.value;
    this.range.setAttribute('aria-valuetext', auto ? this.autoText : `${this.field.value}${this.unit}`);
  }

  // Shows a value, or the Auto look for none
  show(value) {
    this.value = value;
    const position = value === undefined ? this.rest ?? this.scale.range.min : this.scale.position(value);
    this.range.value = String(position);
    this.#showValue();
  }

  // New ends for a linear slider
  limits(min, max) {
    Object.assign(this.scale.range, { min, max });
    Object.assign(this.range, { min, max });
    this.#fieldLimits();
    this.show(this.value);
  }

  // New stops for a stepped slider
  stops(list) {
    this.scale.list = list;
    this.scale.range.max = list.length - 1;
    this.range.max = list.length - 1;
    this.show(this.value);
  }

  // The route's length for a distance, or none to type it only
  length(metres) {
    this.range.hidden = !metres;
    if (!metres) return;
    const step = metres <= 2000 ? 10 : metres <= 20000 ? 50 : 100;
    Object.assign(this.scale.range, { max: Math.floor(metres / step) * step, step });
    Object.assign(this.range, { max: this.scale.range.max, step });
    this.show(this.value);
  }
}

// The Auto button of an option with no default
export function autoButton(text, onPress) {
  const button = element('button', { type: 'button', className: 'auto', textContent: text });
  button.addEventListener('click', onPress);
  return {
    element: button,
    show(on) {
      button.setAttribute('aria-pressed', String(on));
    },
  };
}

// One value on one slider
export function slider(context, scale, { unit, rest } = {}) {
  let auto;
  const track = new Track({
    id: context.id,
    name: context.name,
    scale,
    unit,
    rest,
    describedBy: context.describedBy,
    onMove: () => auto?.show(false),
    onCommit: () => {
      auto?.show(track.value === undefined);
      context.commit();
    },
  });
  const row = element('span', { className: 'slider' }, [track.element]);
  if (context.auto) {
    track.autoText = context.auto;
    auto = autoButton(context.auto, () => {
      track.show(undefined);
      auto.show(true);
      context.commit();
    });
    row.append(auto.element);
  }
  return {
    element: element('div', { className: 'slider-set' }, [labelFor(context), row]),
    track,
    get: () => track.value,
    set(value) {
      track.show(value === undefined ? undefined : scale.numeric ? Number(value) : String(value));
      auto?.show(track.value === undefined);
    },
  };
}
