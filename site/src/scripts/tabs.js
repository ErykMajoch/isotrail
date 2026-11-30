// The tabs over the controls. Only the chosen tab is a stop for the Tab
// key. The arrow keys, Home and End move between tabs and show each one at
// once. Every panel stays in the page, hidden until its tab is chosen

export class Tabs {
  constructor(list, onShow) {
    this.buttons = [...list.querySelectorAll('[role="tab"]')];
    this.onShow = onShow;
    for (const button of this.buttons) button.addEventListener('click', () => this.select(button.dataset.tab));
    list.addEventListener('keydown', (event) => {
      const at = this.buttons.indexOf(document.activeElement);
      if (at < 0) return;
      const last = this.buttons.length - 1;
      const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      this.select(this.buttons[to].dataset.tab, true);
    });
  }

  get selected() {
    return this.buttons.find((button) => button.getAttribute('aria-selected') === 'true')?.dataset.tab;
  }

  // The tab whose panel holds this element
  of(inside) {
    return inside.closest('[role="tabpanel"]')?.dataset.tab;
  }

  select(id, focus = false) {
    for (const button of this.buttons) {
      const on = button.dataset.tab === id;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')).hidden = !on;
      if (on && focus) button.focus();
    }
    this.onShow?.(id);
  }
}
