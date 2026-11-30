// What every widget builds with. A widget is made by `make(context)`, where
// the context holds the option, the id of its main input, the label's nodes,
// the ids that describe it, the Auto words for an option with no default,
// `word(value)` for the words on a choice and `commit()`, called once a
// change is finished. A widget returns
// `{ element, get(), set(value) }` and may add more. Native inputs sit under
// every face, so the keyboard, screen readers and focus rings work as the
// browser makes them, and none of their own change events leave the widget

export function element(tag, properties = {}, children = []) {
  const made = Object.assign(document.createElement(tag), properties);
  made.append(...children);
  return made;
}

const SVG = 'http://www.w3.org/2000/svg';

// An icon from the page's sprite
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// A word as a choice shows it
export function word(text) {
  const shown = String(text);
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}

// Keeps the native change events of these inputs inside the widget
export function contain(root) {
  root.addEventListener('change', (event) => event.stopPropagation());
  return root;
}

// A set of choices under one legend
export function group(context, className, children) {
  const set = element('fieldset', { className }, [element('legend', {}, context.title), ...children]);
  set.setAttribute('aria-describedby', context.describedBy);
  return contain(set);
}

// A label above the widget, for its main input
export function labelFor(context) {
  return element('label', { className: 'name', htmlFor: context.id }, context.title);
}

// A choice whose native input covers its whole face
export function choice(type, name, value, face, className) {
  const input = element('input', { type, name, value: String(value) });
  return { input, label: element('label', { className }, [input, ...face]) };
}
