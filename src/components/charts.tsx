import { useMemo, useState, type ReactNode } from 'react';
import type { SeriesPoint } from '@/services/reports';

/* 自作の軽量インタラクティブチャート（外部チャートライブラリを同梱せず CSS テーマトークンでダークモードに自動追従する）。 */

export function BarChart({
  data,
  height = 190,
  format,
  color = 'var(--c-brand)',
}: {
  data: SeriesPoint[];
  height?: number;
  format: (v: number) => string;
  color?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => Math.max(1, ...data.map((d) => d.value)), [data]);
  const peakIdx = useMemo(() => {
    let best = -1;
    let bestVal = 0;
    data.forEach((d, i) => {
      if (d.value > bestVal) {
        bestVal = d.value;
        best = i;
      }
    });
    return best;
  }, [data]);
  const plotH = Math.max(120, height - 28);
  const isCustomColor = color !== 'var(--c-brand)';

  return (
    <div className="barchart">
      <div className="barchart-y" aria-hidden="true">
        <span>{format(max)}</span>
        <span>{format(Math.round(max / 2))}</span>
        <span>{format(0)}</span>
      </div>
      <div className="barchart-plot">
        <div className="barchart-bars" style={{ height: plotH }}>
          <div className="barchart-guides" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          {data.map((d, i) => {
            const pct = d.value > 0 ? Math.max(2, (d.value / max) * 100) : 0;
            const isActive = hover === i;
            const dimmed = hover !== null && hover !== i;
            return (
              <button
                key={d.key}
                type="button"
                className={`barchart-col ${isActive ? 'active' : ''} ${dimmed ? 'dimmed' : ''}`}
                aria-label={`${d.label}: ${format(d.value)}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                {isActive && (
                  <div className="barchart-tip">
                    {d.label} · {format(d.value)}
                  </div>
                )}
                <div
                  className={`barchart-bar ${i === peakIdx && d.value > 0 ? 'is-peak' : ''}`}
                  style={{
                    height: `${pct}%`,
                    background: isCustomColor ? color : undefined,
                  }}
                />
              </button>
            );
          })}
        </div>
        <div className="barchart-x">
          {data.map((d, i) => (
            <span key={d.key} className={hover === i ? 'active' : ''}>
              {data.length > 16 && i % 2 ? '' : d.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface HBarRow {
  key: string;
  label: string;
  value: number;
  meta?: string;
  color?: string;
  thumb?: ReactNode;
}

export function HBarList({
  rows,
  format,
  emptyLabel,
}: {
  rows: HBarRow[];
  format: (v: number) => string;
  emptyLabel: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <div className="empty small">{emptyLabel}</div>;
  return (
    <div className="col gap-12">
      {rows.map((r) => (
        <div key={r.key} className="row gap-10" style={{ alignItems: 'center' }}>
          {r.thumb}
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="row between small" style={{ marginBottom: 4 }}>
              <span className="truncate" style={{ maxWidth: '62%' }}>
                {r.label}
              </span>
              <span className="num strong">
                {format(r.value)}
                {r.meta ? <span className="dim" style={{ fontWeight: 400 }}> · {r.meta}</span> : null}
              </span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? 'var(--c-brand)' }}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function DonutChart({
  slices,
  size = 152,
  centerLabel,
  centerValue,
}: {
  slices: { key: string; label: string; value: number; color: string }[];
  size?: number;
  centerLabel?: string;
  centerValue?: string;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const radius = 60;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const activeSlice = activeKey ? slices.find((s) => s.key === activeKey) : undefined;
  const displayVal = activeSlice && total ? `${((activeSlice.value / total) * 100).toFixed(0)}%` : centerValue;
  const displayLabel = activeSlice ? activeSlice.label : centerLabel;

  return (
    <div className="row gap-16 wrap">
      <svg width={size} height={size} viewBox="0 0 160 160" style={{ flex: 'none' }}>
        <g transform="translate(80,80) rotate(-90)">
          <circle r={radius} fill="none" stroke="var(--c-surface-3)" strokeWidth="22" />
          {total > 0 &&
            slices.map((s) => {
              const len = (s.value / total) * circumference;
              const isAct = activeKey === s.key;
              const dimmed = activeKey !== null && !isAct;
              const el = (
                <circle
                  key={s.key}
                  r={radius}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={isAct ? 26 : 22}
                  strokeDasharray={`${len} ${circumference - len}`}
                  strokeDashoffset={-offset}
                  opacity={dimmed ? 0.42 : 1}
                  style={{ transition: 'stroke-width 0.14s ease-out, opacity 0.14s ease-out', cursor: 'pointer' }}
                  onMouseEnter={() => setActiveKey(s.key)}
                  onMouseLeave={() => setActiveKey(null)}
                />
              );
              offset += len;
              return el;
            })}
        </g>
        {displayVal && (
          <>
            <text x="80" y="76" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--c-text)">
              {displayVal}
            </text>
            <text x="80" y="94" textAnchor="middle" fontSize="10" fill="var(--c-text-3)">
              {displayLabel}
            </text>
          </>
        )}
      </svg>
      <div className="col gap-4 grow">
        {slices.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`donut-row row between small ${activeKey === s.key ? 'active' : ''}`}
            onMouseEnter={() => setActiveKey(s.key)}
            onMouseLeave={() => setActiveKey(null)}
            onFocus={() => setActiveKey(s.key)}
            onBlur={() => setActiveKey(null)}
          >
            <span className="row gap-4">
              <span className="color-dot" style={{ background: s.color }} />
              {s.label}
            </span>
            <span className="num muted">{total ? ((s.value / total) * 100).toFixed(0) : 0}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Sparkline({ values, height = 34 }: { values: number[]; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${height - ((v - min) / span) * height}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ width: '100%', height }}>
      <polyline
        points={pts}
        fill="none"
        stroke="var(--c-brand)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
    </svg>
  );
}
