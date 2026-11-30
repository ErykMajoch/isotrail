// One value made of several numbers, a slider each: the sun's direction and
// height, or the ground around the route. A part moved while the others are
// unset gives them their usual values

import { element, group } from './dom.js';
import { Track, autoButton, scales } from './slider.js';

// `parts`: [{ name, scale, unit, usual }]
export function pair(context, parts, { join = (values) => values.join(','), split = (value) => String(value).split(',').map(Number) } = {}) {
  let auto;
  let values;
  const tracks = parts.map((part, at) => {
    const track = new Track({
      id: at === 0 ? context.id : `${context.id}-${at}`,
      name: `${context.name}, ${part.name.toLowerCase()}`,
      scale: part.scale,
      unit: part.unit,
      rest: part.usual,
      onMove: (value) => {
        values ??= parts.map(({ usual }) => usual);
        values[at] = value ?? parts[at].usual;
        auto?.show(false);
      },
      onCommit: (value) => {
        values ??= parts.map(({ usual }) => usual);
        values[at] = value ?? parts[at].usual;
        show();
        context.commit();
      },
    });
    return { track, label: element('label', { className: 'part', htmlFor: track.range.id, textContent: part.name }) };
  });
  const show = () => {
    tracks.forEach(({ track }, at) => track.show(values?.[at]));
    auto?.show(values === undefined);
  };
  const rows = tracks.map(({ track, label }) => element('span', { className: 'slider' }, [label, track.element]));
  const set = group(context, 'pair', rows);
  if (context.auto) {
    for (const { track } of tracks) track.autoText = context.auto;
    auto = autoButton(context.auto, () => {
      values = undefined;
      show();
      context.commit();
    });
    set.append(auto.element);
  }
  return {
    element: set,
    get: () => (values ? join(values) : undefined),
    set(value) {
      const read = value === undefined ? undefined : split(value);
      values = read?.length === parts.length && read.every(Number.isFinite) ? read : undefined;
      show();
    },
  };
}

// The margins kept clear: one for every side, or one each, given as one
// number or as T,R,B,L. They are percentages of the picture
export function margins(context) {
  const SIDES = ['Every side', 'Top', 'Right', 'Bottom', 'Left'];
  const USUAL = 5;
  let values;
  let each = false;
  let auto;
  const tracks = SIDES.map((name, at) => {
    const track = new Track({
      id: at === 0 ? context.id : `${context.id}-${at}`,
      name: `${context.name}, ${name.toLowerCase()}`,
      scale: scales.linear({ min: 0, max: 45 }),
      unit: '%',
      rest: USUAL,
      onMove: () => auto.show(false),
      onCommit: (value) => {
        const filled = values ?? [USUAL, USUAL, USUAL, USUAL];
        if (at === 0) values = value === undefined ? undefined : [value, value, value, value];
        else values = filled.map((side, which) => (which === at - 1 ? value ?? USUAL : side));
        show();
        context.commit();
      },
    });
    track.autoText = context.auto;
    const row = element('span', { className: 'slider' }, [
      element('label', { className: 'part', htmlFor: track.range.id, textContent: name }), track.element]);
    return { track, row };
  });
  const toggle = element('button', { type: 'button', className: 'each', textContent: 'Each side' });
  const show = () => {
    toggle.setAttribute('aria-expanded', String(each));
    tracks.forEach(({ track, row }, at) => {
      row.hidden = each ? at === 0 : at > 0;
      track.show(at === 0 ? values?.[0] : values?.[at - 1]);
    });
    auto.show(values === undefined);
  };
  toggle.addEventListener('click', () => {
    each = !each;
    show();
  });
  auto = autoButton(context.auto, () => {
    values = undefined;
    show();
    context.commit();
  });
  const set = group(context, 'pair margins', [...tracks.map(({ row }) => row), element('span', { className: 'buttons' }, [toggle, auto.element])]);
  show();
  return {
    element: set,
    get() {
      if (!values) return undefined;
      return values.every((side) => side === values[0]) ? String(values[0]) : values.join(',');
    },
    set(value) {
      const read = value === undefined ? [] : String(value).split(',').map(Number);
      values = read.length === 1 ? [read[0], read[0], read[0], read[0]] : read.length === 4 ? read : undefined;
      if (values && !values.every(Number.isFinite)) values = undefined;
      each = Boolean(values?.some((side) => side !== values[0]));
      show();
    },
  };
}
