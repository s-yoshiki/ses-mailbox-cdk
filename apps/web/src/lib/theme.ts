export const themes = { system: 'システム', light: 'ライト', dark: 'ダーク' };
export type Theme = keyof typeof themes;
export function currentTheme(): Theme {
  const saved = localStorage.getItem('mailbox.theme');
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}
const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
function followSystem() {
  document.documentElement.dataset.theme = darkMode.matches ? 'dark' : 'light';
}
export function applyTheme(theme: Theme) {
  darkMode.removeEventListener('change', followSystem);
  if (theme === 'system') {
    followSystem();
    darkMode.addEventListener('change', followSystem);
  } else document.documentElement.dataset.theme = theme;
}
