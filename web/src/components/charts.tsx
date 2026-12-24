import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { fmt, type Unit } from "../lib/format.ts";

export interface Series {
  key: string; label: string; values: (string | null)[];
  /** Keyed by the later year: the join into it is not like for like. */
  breaks?: Record<string, { reason: string }>;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round axis steps. Chart geometry only; displayed figures come from the engine's strings. */
function scale(values: number[]) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min > 0 && min < max * 0.6) min = 0;
  if (max < 0 && max > min * 0.6) max = 0;
  if (min === max) { min -= Math.abs(min) || 1; max += Math.abs(max) || 1; }
  const raw = (max - min) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : Number(v.toPrecision(12)));
  return { lo, hi, ticks };
}

export function LineChart({ title, years, series, unit, currency }: {
  title: string; years: string[]; series: Series[]; unit: Unit; currency?: string;
}) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values).filter((v): v is string => v != null).map(Number);
  if (!all.length) return <p className="muted">There are no figures to chart.</p>;

  const multi = series.length > 1;
  const { lo, hi, ticks } = scale(all);
  const height = width < 480 ? 230 : 300;
  const axis = (v: number) => fmt(String(v), unit, currency, true).replace(/\.0(?=[TBMK%]|$)/, "");
  const left = Math.max(...ticks.map((t) => axis(t).length)) * 7.2 + 10;
  // Direct labels only for lines that reach the last year; the legend names every line.
  const reaches = (s: Series) => s.values[years.length - 1] != null;
  const right = multi ? 56 : 14;
  const top = 12;
  const bottom = 28;
  const w = Math.max(0, width - left - right);
  const h = height - top - bottom;
  const x = (i: number) => left + (years.length === 1 ? w / 2 : (i * w) / (years.length - 1));
  const y = (v: number) => top + h - ((v - lo) / (hi - lo)) * h;
  const every = Math.max(1, Math.ceil((years.length * 56) / Math.max(w, 1)));
  const shown = at ?? years.length - 1;

  // End labels, nudged apart so they never overlap.
  const ends = series
    .filter(reaches)
    .map((s) => ({ label: s.label, x: x(years.length - 1), y: y(Number(s.values[years.length - 1])) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);

  const path = ({ values, breaks }: Series) => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen && !breaks?.[years[i]] ? "L" : "M"}${x(i).toFixed(1)} ${y(Number(v)).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const notes = series.flatMap((s) =>
    years.filter((year) => s.breaks?.[year]).map((year) => ({ key: `${s.key}-${year}`, year, text: `${multi ? `${s.label}: ` : ""}${s.breaks![year].reason}` })),
  );
  // The readout repeats a note when either of its two years is selected.
  const shownNotes = notes.filter((n) => n.year === years[shown] || n.year === years[shown + 1]);

  const onKey = (e: KeyboardEvent) => {
    const last = years.length - 1;
    const next =
      e.key === "ArrowLeft" ? Math.max(0, shown - 1)
      : e.key === "ArrowRight" ? Math.min(last, shown + 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    setAt(next);
  };

  const summary = series
    .map((s) => `${s.label}: ${s.values.map((v, i) => `${years[i]} ${v == null ? "not reported" : fmt(v, unit, currency)}${s.breaks?.[years[i]] ? " (not like for like with the year before)" : ""}`).join(", ")}`)
    .join(". ");

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {multi && (
        <ul className="legend">
          {series.map((s, i) => {
            const last = s.values.reduce<number>((acc, v, j) => (v != null ? j : acc), -1);
            return (
              <li key={s.key} className={`s${i + 1}`}>
                <i className="swatch" aria-hidden="true" />
                {s.label}{last >= 0 && !reaches(s) ? `, no figure after ${years[last]}` : ""}
              </li>
            );
          })}
        </ul>
      )}
      <div
        ref={ref}
        className="chart-plot"
        tabIndex={0}
        role="group"
        aria-label={`Line chart. ${title}. Use left and right arrow keys to read each year.`}
        onKeyDown={onKey}
        onFocus={() => setAt((v) => v ?? years.length - 1)}
        onBlur={() => setAt(null)}
        onPointerMove={(e) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          const i = Math.round(((px - left) / Math.max(w, 1)) * (years.length - 1));
          setAt(Math.max(0, Math.min(years.length - 1, i)));
        }}
        onPointerLeave={(e) => { if (document.activeElement !== e.currentTarget) setAt(null); }}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={summary}>
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? "axis" : "grid"} x1={left} x2={left + w} y1={y(t)} y2={y(t)} />
                <text className="tick-label" x={left - 8} y={y(t) + 4} textAnchor="end">{axis(t)}</text>
              </g>
            ))}
            {years.map((label, i) =>
              (years.length - 1 - i) % every === 0 ? (
                <text key={label} className="tick-label" x={x(i)} y={height - 8} textAnchor={i === years.length - 1 && !multi ? "end" : "middle"}>{label}</text>
              ) : null,
            )}
            {at !== null && <line className="crosshair" x1={x(at)} x2={x(at)} y1={top} y2={top + h} />}
            {series.map((s, i) => (
              <g key={s.key} className={`s${i + 1}`}>
                <path className="line" d={path(s)} pathLength={1} />
                {years.map((year, j) => {
                  if (!s.breaks?.[year] || s.values[j] == null || s.values[j - 1] == null) return null;
                  const [x1, y1, x2, y2] = [x(j - 1), y(Number(s.values[j - 1])), x(j), y(Number(s.values[j]))];
                  const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
                  return (
                    <g key={year}>
                      <line className="unlike" x1={x1} y1={y1} x2={x2} y2={y2} />
                      {/* Two short strokes across the gap: the break mark. */}
                      <path className="break-mark" d={`M${mx - 5} ${my + 6}l4 -12M${mx + 1} ${my + 6}l4 -12`} />
                    </g>
                  );
                })}
                {s.values.map((v, j) =>
                  v == null ? null : <circle key={j} className="dot" cx={x(j)} cy={y(Number(v))} r={j === at ? 5.5 : 3.5} />,
                )}
              </g>
            ))}
            {multi && ends.map((e) => (
              <text key={e.label} className="end-label" x={e.x + 9} y={e.y + 4}>{e.label}</text>
            ))}
          </svg>
        )}
      </div>
      <p className="readout" aria-live="polite">
        <strong>{years[shown]}</strong>
        {series.map((s, i) => (
          <span key={s.key} className={`s${i + 1}`}>
            {multi && <i className="swatch" aria-hidden="true" />}
            {multi ? `${s.label} ` : ""}
            {s.values[shown] == null ? "not reported" : fmt(s.values[shown]!, unit, currency)}
          </span>
        ))}
      </p>
      {shownNotes.length > 0 && <p className="sr-only" aria-live="polite">{shownNotes.map((n) => n.text).join(" ")}</p>}
      {notes.length > 0 && (
        <ul className="chart-notes">
          {notes.map((n) => <li key={n.key} className={shownNotes.includes(n) && at !== null ? "current" : undefined}>{n.text}</li>)}
        </ul>
      )}
    </figure>
  );
}

/** Ranked or side-by-side values as labelled horizontal bars. */
export function BarChart({ title, bars, unit, currency }: {
  title: string; bars: { key: string; label: string; value: string }[]; unit: Unit; currency?: string;
}) {
  const nums = bars.map((b) => Number(b.value));
  const min = Math.min(0, ...nums);
  const max = Math.max(0, ...nums);
  const span = max - min || 1;
  const zero = (-min / span) * 100;
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <ul className="bars">
        {bars.map((b) => {
          const v = Number(b.value);
          return (
            <li key={b.key} title={`${b.label}: ${fmt(b.value, unit, currency, false)}`}>
              <span className="bar-label">{b.label}</span>
              <span className="bar-track">
                <span
                  className={`bar ${v < 0 ? "bar-neg" : ""}`}
                  style={{ left: `${v < 0 ? zero - (-v / span) * 100 : zero}%`, width: `${(Math.abs(v) / span) * 100}%` }}
                />
              </span>
              <span className={`bar-value ${v < 0 ? "neg" : ""}`}>{fmt(b.value, unit, currency)}</span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
