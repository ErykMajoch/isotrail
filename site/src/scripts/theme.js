// The header's button that switches between the dark and the light
// theme. The choice is kept apart from the remembered settings, and
// choosing the system's own theme goes back to following the system

const KEY = 'isotrail.theme';
const root = document.documentElement;
const button = document.getElementById('theme');
const system = matchMedia('(prefers-color-scheme: dark)');

const systemTheme = () => (system.matches ? 'dark' : 'light');
const shownTheme = () => root.dataset.theme ?? systemTheme();

function label() {
  const other = shownTheme() === 'dark' ? 'light' : 'dark';
  button.setAttribute('aria-label', `Switch to the ${other} theme`);
  button.querySelector('use').setAttribute('href', other === 'light' ? '#i-sun' : '#i-moon');
}

button.addEventListener('click', () => {
  const next = shownTheme() === 'dark' ? 'light' : 'dark';
  try {
    if (next === systemTheme()) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Kept for this visit only
  }
  if (next === systemTheme()) delete root.dataset.theme;
  else root.dataset.theme = next;
  label();
});

system.addEventListener('change', label);
label();
