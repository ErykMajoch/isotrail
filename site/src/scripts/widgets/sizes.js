// Exact sizes in pixels, a row of width and height each, written as the tool
// takes them: 1200x900,600x450. A row with a side left empty is skipped

import { element, group, icon } from './dom.js';

export function sizes(context, [min, max]) {
  const list = element('div', { className: 'rows' });
  const add = element('button', { type: 'button', className: 'add' }, [icon('plus'), 'Add a size']);
  const set = group(context, 'sizes', [list, add]);
  const rows = [];
  const number = (name) => element('input', { type: 'number', min, max, step: 1, inputMode: 'numeric', className: 'field', placeholder: name });

  const renumber = () => rows.forEach((row, at) => {
    row.width.setAttribute('aria-label', `Size ${at + 1}, width in pixels`);
    row.height.setAttribute('aria-label', `Size ${at + 1}, height in pixels`);
    row.remove.setAttribute('aria-label', `Remove size ${at + 1}`);
  });
  const addRow = (width = '', height = '') => {
    const row = { width: number('Width'), height: number('Height') };
    row.width.value = String(width);
    row.height.value = String(height);
    row.remove = element('button', { type: 'button', className: 'square' }, [icon('x')]);
    const by = element('span', { textContent: 'x' });
    by.setAttribute('aria-hidden', 'true');
    row.element = element('span', { className: 'size' }, [row.width, by, row.height, row.remove]);
    row.remove.addEventListener('click', () => {
      rows.splice(rows.indexOf(row), 1);
      row.element.remove();
      if (rows.length === 0) addRow();
      renumber();
      rows.at(-1).width.focus();
      context.commit();
    });
    for (const side of [row.width, row.height]) side.addEventListener('change', () => context.commit());
    rows.push(row);
    list.append(row.element);
    renumber();
    return row;
  };
  addRow();
  rows[0].width.id = context.id;
  add.addEventListener('click', () => addRow().width.focus());

  return {
    element: set,
    get() {
      const typed = rows.filter((row) => row.width.value && row.height.value).map((row) => `${row.width.value}x${row.height.value}`);
      return typed.length ? typed.join(',') : undefined;
    },
    set(value) {
      const read = String(value ?? '').split(',').map((size) => /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(size)).filter(Boolean);
      for (const row of rows.splice(0)) row.element.remove();
      for (const found of read) addRow(found[1], found[2]);
      if (rows.length === 0) addRow();
      rows[0].width.id = context.id;
    },
  };
}
