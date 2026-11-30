// Words to type, and a file to choose: the places where typing or a file is
// what's wanted

import { contain, element, labelFor } from './dom.js';

export function text(context, { placeholder = '' } = {}) {
  const input = element('input', { type: 'text', id: context.id, spellcheck: false, autocomplete: 'off', className: 'field', placeholder });
  input.setAttribute('aria-describedby', context.describedBy);
  input.addEventListener('change', () => context.commit());
  return {
    element: contain(element('div', { className: 'text' }, [labelFor(context), input])),
    input,
    get: () => input.value.trim() || undefined,
    set(value) {
      input.value = value ?? '';
    },
  };
}

// The browser's own file button. The page reads the file when it changes,
// so the widget has no value of its own
export function file(context, accept) {
  const input = element('input', { type: 'file', id: context.id, accept, className: 'file' });
  input.setAttribute('aria-describedby', context.describedBy);
  return {
    element: element('div', { className: 'text' }, [labelFor(context), input]),
    input,
    get: () => undefined,
    set() {
      input.value = '';
    },
  };
}
