import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, CheckCircle2, Clock, PauseCircle, Play, ShieldAlert} from 'lucide-react';

interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  interactive?: boolean;
  running?: boolean;
  thinking?: boolean;
  className?: string;
}

export function GlassCard({
  children,
  interactive = false,
  running = false,
  thinking = false,
  className = '',
  onMouseMove,
  ...rest
}: GlassCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (interactive && cardRef.current) {
      const rect = cardRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      cardRef.current.style.setProperty('--mx', `${x}px`);
      cardRef.current.style.setProperty('--my', `${y}px`);
    }
    onMouseMove?.(e);
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      className={[
        'liquid-glass-card rounded-xl overflow-hidden',
        interactive ? 'liquid-glass-interactive' : '',
        running ? 'liquid-glass-running' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {thinking && (
        <span
          aria-hidden="true"
          className="neural-shimmer-layer absolute inset-0 rounded-xl"
        />
      )}
      {children}
    </div>
  );
}

export type CapsuleTone =
  | 'running'
  | 'waiting'
  | 'parked'
  | 'verified'
  | 'unverified'
  | 'error'
  | 'neutral';

interface StatusCapsuleProps {
  tone: CapsuleTone;
  label: string;
  stale?: boolean;
  className?: string;
  wrap?: boolean;
}

export function StatusCapsule({tone, label, stale = false, className = '', wrap = false}: StatusCapsuleProps) {
  const toneStyles: Record<
    CapsuleTone,
    {dot: string; text: string; Icon: React.ComponentType<{className?: string}>}
  > = {
    running: {
      dot: 'bg-indigo-600 dark:bg-indigo-400',
      text: 'text-indigo-900 dark:text-indigo-100',
      Icon: Play,
    },
    waiting: {
      dot: 'bg-slate-500 dark:bg-slate-400',
      text: 'text-slate-800 dark:text-slate-200',
      Icon: Clock,
    },
    parked: {
      dot: 'bg-amber-600 dark:bg-amber-400',
      text: 'text-amber-900 dark:text-amber-100',
      Icon: PauseCircle,
    },
    verified: {
      dot: 'bg-emerald-700 dark:bg-emerald-400',
      text: 'text-emerald-900 dark:text-emerald-100',
      Icon: CheckCircle2,
    },
    unverified: {
      dot: 'bg-amber-600 dark:bg-amber-400',
      text: 'text-amber-900 dark:text-amber-100',
      Icon: AlertTriangle,
    },
    error: {
      dot: 'bg-red-700 dark:bg-red-400',
      text: 'text-red-900 dark:text-red-100',
      Icon: ShieldAlert,
    },
    neutral: {
      dot: 'bg-indigo-500 dark:bg-indigo-300',
      text: 'text-slate-800 dark:text-slate-200',
      Icon: CheckCircle2,
    },
  };

  const {dot, text, Icon} = toneStyles[tone];
  const shouldPulse = tone === 'running' && !stale;

  return (
    <span
      className={[
        'liquid-glass-capsule inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs leading-4 font-medium',
        wrap ? 'min-w-0 whitespace-normal text-start' : 'whitespace-nowrap shrink-0',
        text,
        className,
      ].join(' ')}
    >
      <span
        aria-hidden="true"
        className={[
          'h-2 w-2 rounded-full shrink-0',
          dot,
          shouldPulse ? 'live-indicator-pulse animate-pulse' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      />
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{label}</span>
    </span>
  );
}

interface LiquidProgressBarProps {
  value: number;
  max: number;
  tone?: 'indigo' | 'amber' | 'emerald' | 'cyan';
  ariaLabel: string;
}

export function LiquidProgressBar({
  value,
  max,
  tone = 'indigo',
  ariaLabel,
}: LiquidProgressBarProps) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const percent = Math.round(ratio * 100);

  const fillMap: Record<NonNullable<LiquidProgressBarProps['tone']>, string> = {
    indigo: 'bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500',
    amber: 'bg-gradient-to-r from-amber-600 via-amber-500 to-orange-400',
    emerald: 'bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-500',
    cyan: 'bg-gradient-to-r from-cyan-600 via-sky-500 to-indigo-500',
  };

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      className="liquid-fill-track h-2.5 w-full rounded-full"
    >
      <div
        className={`liquid-fill-bar h-full rounded-full ${fillMap[tone]}`}
        style={{width: `${percent}%`}}
      />
    </div>
  );
}

export function TokenStreamPulses({active}: {active: boolean}) {
  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative h-2 w-28 overflow-hidden rounded-full bg-indigo-500/10"
    >
      <span
        className="token-stream-particle absolute top-0.5 start-0 h-1.5 w-1.5 rounded-full bg-indigo-500 dark:bg-indigo-300"
        style={{animationDelay: '0s'}}
      />
      <span
        className="token-stream-particle absolute top-0.5 start-0 h-1.5 w-1.5 rounded-full bg-cyan-500 dark:bg-cyan-300"
        style={{animationDelay: '0.7s'}}
      />
      <span
        className="token-stream-particle absolute top-0.5 start-0 h-1.5 w-1.5 rounded-full bg-violet-500 dark:bg-violet-300"
        style={{animationDelay: '1.4s'}}
      />
    </div>
  );
}

interface AnimatedNumberProps {
  value: number;
  formatter?: (val: number) => string;
  className?: string;
}

export function AnimatedNumber({
  value,
  formatter = (v) => new Intl.NumberFormat('en-US').format(Math.round(v)),
  className = '',
}: AnimatedNumberProps) {
  const [displayValue, setDisplayValue] = useState(value);
  const [sheenKey, setSheenKey] = useState(0);
  const prevValueRef = useRef(value);

  useEffect(() => {
    const startValue = prevValueRef.current;
    if (startValue === value) return;

    setSheenKey((k) => k + 1);

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setDisplayValue(value);
      prevValueRef.current = value;
      return;
    }

    const duration = 380;
    const startTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayValue(startValue + (value - startValue) * eased);
      if (t < 1) {
        frameId = requestAnimationFrame(tick);
      } else {
        prevValueRef.current = value;
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [value]);

  return (
    <span
      key={sheenKey}
      className={`tabular-nums ${sheenKey > 0 ? 'number-tick-sheen' : ''} ${className}`}
    >
      {formatter(displayValue)}
    </span>
  );
}
