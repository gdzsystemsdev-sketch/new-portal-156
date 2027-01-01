/* Interactive Revenue Over Time charts — Gross / Agency / Models' take as
   three equal-width line charts in one horizontal row (scrolls on narrow
   screens). Dynamic precision Y-axes, crosshair hover with glowing active
   dot, in-bounds tooltip with exact 2-decimal values and change vs the
   previous point, and smooth morphing when filters or data change.
   Derived-only: renders whatever the Statistics filters produce. */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { isoToDdMmYyyy } from '@/lib/payouts';

export interface RevenueTrendPoint {
  date: string;
  gross: number;
  agency: number;
  model: number;
}

interface SeriesPoint {
  label: string;
  value: number;
}

const SERIES: { key: 'gross' | 'agency' | 'model'; label: string; color: string }[] = [
  { key: 'gross', label: 'Gross Revenue', color: '#FFFFFF' },
  { key: 'agency', label: 'Agency Earnings', color: '#FF1493' },
  { key: 'model', label: "Models' Earnings", color: '#888888' },
];

function fmtUsd2(value: number): string {
  return (
    '$' +
    (Number.isFinite(value) ? value : 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/* Axis ticks go compact above 10k so the gutter stays slim; everything
   smaller keeps full 2-decimal precision. */
function fmtTick(value: number, maxAbs: number): string {
  if (maxAbs >= 1000000) return '$' + (value / 1000000).toFixed(2) + 'M';
  if (maxAbs >= 10000) return '$' + (value / 1000).toFixed(1) + 'k';
  return fmtUsd2(value);
}

/* Eases the plotted values toward their new targets so lines morph fluidly
   whenever the timeframe / model / platform filters or the data change. */
function useAnimatedSeries(target: number[]): number[] {
  const [display, setDisplay] = useState<number[]>(target);
  const displayRef = useRef<number[]>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = displayRef.current;
    const same =
      from === target ||
      (from.length === target.length && from.every((v, i) => v === target[i]));
    if (same) return;
    if (from.length !== target.length || from.length === 0) {
      displayRef.current = target;
      setDisplay(target);
      return;
    }
    const start = performance.now();
    const duration = 450;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const next = target.map((v, i) => from[i] + (v - from[i]) * ease);
      displayRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        displayRef.current = target;
        setDisplay(target);
      }
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target]);

  return display;
}

function TrendChart({ label, color, points }: { label: string; color: string; points: SeriesPoint[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId().replace(/:/g, '');

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      setWidth(Math.round(entries[0]?.contentRect.width ?? 0));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const target = useMemo(() => points.map((p) => p.value), [points]);
  const animated = useAnimatedSeries(target);

  const n = points.length;
  const H = 200;
  const padTop = 14;
  const innerH = H - padTop - 10;

  /* Tight auto-scale around the real data range — never hard-anchored at 0,
     so small moves stay visible. */
  let min = Infinity;
  let max = -Infinity;
  for (const v of animated) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }
  if (max - min < 1e-9) {
    const pad = Math.abs(max) * 0.2 || 1;
    min -= pad;
    max += pad;
  } else {
    const pad = (max - min) * 0.18;
    min -= pad;
    max += pad;
  }

  const w = width > 0 ? width : 320;
  const tickValues = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3);
  const tickTexts = tickValues.map((v) => fmtTick(v, Math.max(Math.abs(min), Math.abs(max))));
  const padLeft = Math.ceil(Math.max(...tickTexts.map((t) => t.length)) * 6.6) + 10;
  const padRight = 10;
  const innerW = Math.max(10, w - padLeft - padRight);
  const xAt = (i: number) => (n <= 1 ? padLeft + innerW / 2 : padLeft + (i * innerW) / (n - 1));
  const yAt = (v: number) => padTop + (1 - (v - min) / (max - min)) * innerH;

  const hasLine = n >= 2;
  const linePath = animated
    .map((v, i) => (i === 0 ? 'M' : 'L') + xAt(i).toFixed(2) + ',' + yAt(v).toFixed(2))
    .join(' ');
  const areaPath = hasLine
    ? linePath +
      ' L' + xAt(n - 1).toFixed(2) + ',' + (padTop + innerH).toFixed(2) +
      ' L' + xAt(0).toFixed(2) + ',' + (padTop + innerH).toFixed(2) +
      ' Z'
    : '';

  const lastValue = n > 0 ? points[n - 1].value : null;
  const prevValue = n > 1 ? points[n - 2].value : null;
  const delta = lastValue !== null && prevValue !== null ? lastValue - prevValue : null;
  const deltaPct = delta !== null && prevValue ? (delta / Math.abs(prevValue)) * 100 : null;

  const hover = hoverIdx === null ? null : Math.min(hoverIdx, n - 1);
  const hoverPoint = hover !== null ? points[hover] ?? null : null;
  const hoverPrev = hover !== null && hover > 0 ? points[hover - 1].value : null;
  const hoverX = hover !== null ? xAt(hover) : 0;
  const hoverY = hover !== null ? yAt(animated[hover] ?? min) : 0;

  const handleMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = event.clientX - rect.left - padLeft;
    const idx = n <= 1 ? 0 : Math.round((relX / innerW) * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  };

  return (
    <div className="min-w-[280px] flex-1 rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          <p className="truncate text-xs font-semibold uppercase tracking-wide text-[#888888]">{label}</p>
        </div>
        {delta !== null && (
          <span
            className={
              'inline-flex shrink-0 items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ' +
              (delta >= 0
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                : 'border-rose-400/30 bg-rose-400/10 text-rose-300')
            }
          >
            {delta >= 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
            {(delta >= 0 ? '+' : '-') + fmtUsd2(Math.abs(delta))}
            {deltaPct !== null ? ' (' + (deltaPct >= 0 ? '+' : '') + deltaPct.toFixed(1) + '%)' : ''}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-xl font-bold text-white">{lastValue !== null ? fmtUsd2(lastValue) : '—'}</p>

      <div ref={wrapRef} className="relative mt-2" onMouseMove={handleMove} onMouseLeave={() => setHoverIdx(null)}>
        <svg width="100%" height={H} viewBox={'0 0 ' + w + ' ' + H} className="block">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>

          {tickValues.map((v, k) => (
            <g key={k}>
              <line
                x1={padLeft}
                x2={w - padRight}
                y1={yAt(v)}
                y2={yAt(v)}
                stroke="rgba(255,255,255,0.07)"
                strokeWidth={1}
              />
              <text x={4} y={yAt(v) + 3.5} fill="#666666" fontSize={9.5} fontWeight={600}>
                {tickTexts[k]}
              </text>
            </g>
          ))}

          {hasLine && <path d={areaPath} fill={'url(#' + gradId + ')'} />}
          {hasLine && (
            <path d={linePath} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          )}

          {n > 0 && (
            <circle
              cx={xAt(n - 1)}
              cy={yAt(animated[n - 1] ?? min)}
              r={3}
              fill={color}
              stroke="#0A0A0A"
              strokeWidth={1.5}
            />
          )}

          {hover !== null && (
            <g>
              <line
                x1={hoverX}
                x2={hoverX}
                y1={padTop}
                y2={padTop + innerH}
                stroke="rgba(255,255,255,0.35)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <circle cx={hoverX} cy={hoverY} r={14} fill={color} opacity={0.12} />
              <circle cx={hoverX} cy={hoverY} r={8} fill={color} opacity={0.28} />
              <circle cx={hoverX} cy={hoverY} r={4} fill={color} stroke="#0A0A0A" strokeWidth={1.5} />
            </g>
          )}
        </svg>

        {hoverPoint && (
          <div
            className="pointer-events-none absolute z-20 rounded-xl border border-white/15 bg-[#0A0A0A]/95 px-3 py-2 shadow-2xl"
            style={{
              left: Math.min(Math.max(hoverX - 88, 4), Math.max(4, w - 180)),
              top: Math.max(2, hoverY - 96),
              width: 176,
            }}
          >
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-[#888888]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              {isoToDdMmYyyy(hoverPoint.label)}
            </p>
            <p className="mt-1 text-sm font-bold text-white">{fmtUsd2(hoverPoint.value)}</p>
            {hoverPrev !== null ? (
              (() => {
                const diff = hoverPoint.value - hoverPrev;
                const pct = hoverPrev !== 0 ? (diff / Math.abs(hoverPrev)) * 100 : null;
                return (
                  <p
                    className={
                      'mt-0.5 text-[11px] font-semibold ' + (diff >= 0 ? 'text-emerald-300' : 'text-rose-300')
                    }
                  >
                    {(diff >= 0 ? '+' : '-') + fmtUsd2(Math.abs(diff))}
                    {pct !== null ? ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%)' : ''}
                    <span className="font-normal text-[#666666]"> vs prev</span>
                  </p>
                );
              })()
            ) : (
              <p className="mt-0.5 text-[11px] text-[#666666]">First point in range</p>
            )}
          </div>
        )}
      </div>

      {n > 0 && (
        <div className="mt-1 flex items-center justify-between text-[10px] text-[#666666]">
          <span>{isoToDdMmYyyy(points[0].label)}</span>
          {n > 1 && <span>{isoToDdMmYyyy(points[n - 1].label)}</span>}
        </div>
      )}
    </div>
  );
}

export default function RevenueTrendRow({ data }: { data: RevenueTrendPoint[] }) {
  const series = useMemo(
    () =>
      SERIES.map((entry) => ({
        ...entry,
        points: data.map((point) => ({ label: point.date, value: Number(point[entry.key]) || 0 })),
      })),
    [data]
  );

  if (data.length === 0) {
    return (
      <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-white/5 bg-[#111111]">
        <p className="text-sm text-[#666666]">No entries recorded yet</p>
      </div>
    );
  }

  return (
    <div className="flex gap-4 overflow-x-auto pb-1">
      {series.map((entry) => (
        <TrendChart key={entry.key} label={entry.label} color={entry.color} points={entry.points} />
      ))}
    </div>
  );
}
