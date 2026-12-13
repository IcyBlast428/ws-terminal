import { appearance } from './state.js';

export function effectiveTheme() {
  const { theme } = appearance.preferences;
  if (theme !== 'system') return theme;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function terminalTheme() {
  const light = effectiveTheme() === 'light';
  return {
    background: light ? '#ffffff' : '#101418',
    foreground: light ? '#252b2f' : '#e7edf4',
    cursor: light ? '#21684f' : '#63d7aa',
    selectionBackground: light ? '#c8e5d9' : '#364c44',
    black: light ? '#24282b' : '#191d22',
    red: light ? '#b82844' : '#fb7185',
    green: light ? '#236b45' : '#6ee7b7',
    yellow: light ? '#87620c' : '#facc15',
    blue: light ? '#245b9b' : '#93c5fd',
    magenta: light ? '#874780' : '#c4b5fd',
    cyan: light ? '#126d73' : '#67e8f9',
    white: light ? '#707a80' : '#e5e7eb',
    brightBlack: '#6b757d',
    brightRed: light ? '#ca3650' : '#fda4af',
    brightGreen: light ? '#1a7a48' : '#86efac',
    brightYellow: light ? '#896b0a' : '#fde68a',
    brightBlue: light ? '#246aa7' : '#bfdbfe',
    brightMagenta: light ? '#865192' : '#ddd6fe',
    brightCyan: light ? '#08797d' : '#a5f3fc',
    brightWhite: light ? '#252b2f' : '#f8fafc'
  };
}
