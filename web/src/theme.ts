// Dataviz palette (validated defaults). JS-side because SVG attrs can't use var().
import { useSyncExternalStore } from 'react';

const mq = window.matchMedia('(prefers-color-scheme: dark)');
export function useDark(): boolean {
  return useSyncExternalStore(
    (cb) => { mq.addEventListener('change', cb); return () => mq.removeEventListener('change', cb); },
    () => mq.matches,
  );
}

export const chartColors = (dark: boolean) => ({
  series1: dark ? '#3987e5' : '#2a78d6',
  series2: dark ? '#d95926' : '#eb6834',
  series3: dark ? '#199e70' : '#1baf7a',
  grid: dark ? '#2c2c2a' : '#e1e0d9',
  axis: '#898781',
  ink: dark ? '#ffffff' : '#0b0b0b',
  surface: dark ? '#1a1a19' : '#fcfcfb',
  band: dark ? 'rgba(57,135,229,0.10)' : 'rgba(42,120,214,0.08)',
});
