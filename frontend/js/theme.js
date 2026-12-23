/* Light or dark. Loaded in <head> so the right colours show from the first paint. */
(() => {
  'use strict';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => {
    const saved = localStorage.getItem('wizdesk-theme');
    return saved === 'dark' || (saved !== 'light' && system.matches);
  };
  const paint = () => {document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';};
  paint();
  system.addEventListener('change', paint);
  window.WizDeskTheme = {isDark, toggle() {localStorage.setItem('wizdesk-theme', isDark() ? 'light' : 'dark'); paint();}};
})();
