import React, { useEffect, useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, X } from 'lucide-react';
import type { BookingStatus } from '../../../shared/types.ts';

export const MOTION_EASE = [0.16, 1, 0.3, 1] as const;

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-sm',
  }[size];

  const variants = {
    primary:
      'bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] font-semibold accent-glow',
    secondary:
      'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] border border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] font-medium',
    ghost:
      'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] font-medium',
    danger:
      'bg-[var(--status-cancelled-bg)] text-[var(--status-cancelled)] border border-[rgba(248,113,113,0.3)] hover:bg-[rgba(248,113,113,0.2)] font-medium',
  }[variant];

  return (
    <motion.button
      whileTap={{ scale: disabled || loading ? 1 : 0.98 }}
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizes} ${variants} ${className}`}
      {...(rest as Record<string, unknown>)}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </motion.button>
  );
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`glass-surface rounded-[var(--radius-lg)] p-5 sm:p-6 ${className}`}>
      {children}
    </div>
  );
}

export function Input({
  label,
  error,
  id,
  className = '',
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <label htmlFor={inputId} className="block space-y-1.5">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      <input
        id={inputId}
        className={`w-full rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)] transition-colors ${className}`}
        {...rest}
      />
      {error && <span className="block text-xs text-[var(--status-cancelled)]">{error}</span>}
    </label>
  );
}

export function Textarea({
  label,
  error,
  id,
  className = '',
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  error?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <label htmlFor={inputId} className="block space-y-1.5">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      <textarea
        id={inputId}
        className={`w-full rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)] transition-colors resize-y min-h-[88px] ${className}`}
        {...rest}
      />
      {error && <span className="block text-xs text-[var(--status-cancelled)]">{error}</span>}
    </label>
  );
}

export function Select({
  label,
  id,
  children,
  className = '',
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  children: React.ReactNode;
}) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  return (
    <label htmlFor={selectId} className="block space-y-1.5">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      <select
        id={selectId}
        className={`w-full rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--border-accent)] transition-colors ${className}`}
        {...rest}
      >
        {children}
      </select>
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.24, ease: MOTION_EASE }}
            className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto glass-surface rounded-[var(--radius-lg)] p-6"
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 id={titleId} className="text-lg font-semibold text-[var(--text-primary)]">{title}</h2>
                {description && (
                  <p className="mt-1 text-sm text-[var(--text-muted)]">{description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function StatusBadge({ status }: { status: BookingStatus }) {
  const styles: Record<BookingStatus, { bg: string; fg: string }> = {
    Pending: { bg: 'var(--status-pending-bg)', fg: 'var(--status-pending)' },
    Confirmed: { bg: 'var(--status-confirmed-bg)', fg: 'var(--status-confirmed)' },
    Completed: { bg: 'var(--status-completed-bg)', fg: 'var(--status-completed)' },
    Cancelled: { bg: 'var(--status-cancelled-bg)', fg: 'var(--status-cancelled)' },
  };
  const token = styles[status];
  return (
    <motion.span
      key={status}
      initial={{ opacity: 0.4, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.2, ease: MOTION_EASE }}
      style={{ backgroundColor: token.bg, color: token.fg }}
      className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0"
    >
      {status}
    </motion.span>
  );
}

export function Tabs<T extends string>({
  items,
  active,
  onChange,
}: {
  items: Array<{ value: T; label: string; count?: number }>;
  active: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)]">
      {items.map((item) => {
        const isActive = item.value === active;
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onChange(item.value)}
            className={`relative px-3.5 py-1.5 text-xs font-medium rounded-[6px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isActive
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {item.label}
            {typeof item.count === 'number' && (
              <span className="ml-1.5 font-mono tabular-nums opacity-80">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-[var(--radius-sm)] bg-[rgba(148,163,184,0.12)] ${className}`}
      aria-hidden="true"
    />
  );
}

export function ProgressBar({ value, max = 10, label }: { value: number; max?: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="space-y-1.5">
      {label && (
        <div className="flex items-center justify-between text-xs">
          <span className="text-[var(--text-secondary)] font-medium">{label}</span>
          <span className="font-mono tabular-nums text-[var(--text-primary)] font-semibold">
            {value}/{max}
          </span>
        </div>
      )}
      <div className="h-2 w-full rounded-full bg-[rgba(148,163,184,0.15)] overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.7, ease: MOTION_EASE }}
          className="h-full rounded-full bg-[var(--accent)]"
        />
      </div>
    </div>
  );
}

export function AnimatedCounter({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
}) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const start = 0;
    const duration = 550;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(start + (value - start) * eased);
      if (progress < 1) {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span className="font-mono tabular-nums">
      {prefix}
      {display.toFixed(decimals)}
      {suffix}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: MOTION_EASE }}
      className="glass-surface rounded-[var(--radius-lg)] py-12 px-6 text-center"
    >
      <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-2 text-sm text-[var(--text-muted)] max-w-md mx-auto">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </motion.div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  description = 'Something went wrong while fetching this view. Please try again.',
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: MOTION_EASE }}
      className="glass-surface rounded-[var(--radius-lg)] py-10 px-6 text-center border border-[rgba(248,113,113,0.28)]"
    >
      <h3 className="text-base font-semibold text-[var(--status-cancelled)]">{title}</h3>
      <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-md mx-auto">{description}</p>
      {onRetry && (
        <div className="mt-5 flex justify-center">
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </motion.div>
  );
}

export function Avatar({
  src,
  name,
  size = 40,
}: {
  src?: string | null;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className="rounded-full object-cover shrink-0 border border-[var(--border-subtle)]"
      />
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full shrink-0 bg-[var(--accent-muted)] text-[var(--accent)] border border-[var(--border-accent)] flex items-center justify-center text-xs font-semibold"
      aria-label={name}
    >
      {initials}
    </div>
  );
}
