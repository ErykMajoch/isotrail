// Applies a theme chosen on an earlier visit before the page is first
// drawn. Without one, the page follows the system
try {
  const theme = localStorage.getItem('isotrail.theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {
  // Storage can be refused, and the system's theme then holds
}
