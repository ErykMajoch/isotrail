// A switch: a checkbox with the switch role. `on` and `off` are the values of
// an on/off choice; a plain switch is `true` when on

import { contain, element } from './dom.js';

export function toggle(context, { on = true, off } = {}) {
  const input = element('input', { type: 'checkbox', id: context.id });
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-describedby', context.describedBy);
  input.addEventListener('change', () => context.commit());
  return {
    element: contain(element('label', { className: 'switch' }, [input, element('span', { className: 'name' }, context.title)])),
    input,
    get: () => (input.checked ? on : off),
    set(value) {
      input.checked = value === on;
    },
  };
}
