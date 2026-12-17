import { getTheme } from './storage.js';

export function applyTheme(theme) {
  const root = document.documentElement;
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const resolve = (t) => t === 'auto' ? (mql.matches ? 'dark' : 'light') : t;

  const set = (t) => {
    const resolved = resolve(t);
    root.dataset.theme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolved === 'dark' ? '#0b1120' : '#f97316');
    }
  };

  set(theme);

  if (!window.__themeMqlHandler) {
    window.__themeMqlHandler = () => {
      if (getTheme() === 'auto') set('auto');
    };
    mql.addEventListener('change', window.__themeMqlHandler);
  }
}