import type { CSSProperties } from 'react';

export const CHART_COLORS = {
  grid: 'rgba(148, 163, 184, 0.12)',
  polarGrid: 'rgba(148, 163, 184, 0.2)',
  axis: '#8fa0b8',
  axisLabel: '#cbd5e1',
  primary: '#38bdf8',
  success: '#22c55e',
  warning: '#f59e0b',
} as const;

export const CHART_TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-surface-solid)',
  border: '1px solid var(--border-strong)',
  borderRadius: '8px',
  fontSize: '12px',
  color: 'var(--text-primary)',
};
