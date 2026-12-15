import { formatMoney } from '../lib/logic.mjs';

/*
 * Charts.
 *
 * Every chart here is a reading instrument, not a poster: the number a doctor or an owner came for
 * is either written out or one glance away, and no value is encoded by colour alone. The shared
 * shape is the same in all five — a hairline grid, one accent, labels that stay upright at every
 * width, and a screen-reader table underneath.
 *
 * The geometry is drawn in a stretched SVG (`preserveAspectRatio="none"`) and **no text lives inside
 * it**. That is deliberate: the previous version stretched its own labels, so at 1440 px the month
 * names were twice as wide as at 390 px and the round data points were ellipses. Text belongs in
 * HTML, where the browser shapes it.
 */

/** Round a maximum up to a tick a person would choose: 1, 2, 2.5 or 5 × 10ⁿ. */
function niceMax(value) {
  const v = Math.max(1, Number(value) || 0);
  const magnitude = 10 ** Math.floor(Math.log10(v));
  const scaled = v / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}

const compact = (value) => formatMoney(value, { compact: true });

/* ------------------------------------------------------------------ area + line trend */
export function TrendChart({
  series,
  height = 180,
  valueKey = 'collected',
  secondaryKey = 'billed',
  format,
  palette = ['var(--brand-600)', 'var(--chart-secondary)'],
}) {
  const displayFormat = format ?? compact;
  const tableFormat = format ?? formatMoney;
  const rows = Array.isArray(series) ? series : [];
  const w = 560;
  const h = 100; // geometry only; the box height is CSS
  const max = niceMax(Math.max(1, ...rows.map((d) => Math.max(Number(d[valueKey] ?? 0), Number(d[secondaryKey] ?? 0)))));
  const stepX = rows.length > 1 ? w / (rows.length - 1) : w;
  const x = (i) => (rows.length > 1 ? i * stepX : w / 2);
  const y = (v) => h - (Math.max(0, Number(v ?? 0)) / max) * h;

  const path = (key) => rows.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(' ');
  const area = rows.length ? `${path(valueKey)} L${x(rows.length - 1).toFixed(1)},${h} L${x(0).toFixed(1)},${h} Z` : '';

  const primaryLabel = valueKey.charAt(0).toUpperCase() + valueKey.slice(1);
  const secondaryLabel = secondaryKey ? secondaryKey.charAt(0).toUpperCase() + secondaryKey.slice(1) : null;
  const latest = rows.at(-1);
  const peakIndex = rows.reduce((best, d, i) => (Number(d[valueKey] ?? 0) > Number(rows[best]?.[valueKey] ?? -1) ? i : best), 0);
  const ticks = [1, 0.5, 0];

  return (
    <div className="chart-wrap" style={{ '--chart-h': `${height}px` }}>
      <div className="chart-meta">
        <span className="chart-key"><i style={{ background: palette[0] }} />{primaryLabel}</span>
        {secondaryLabel
          ? <span className="chart-key"><i className="dash" style={{ borderColor: palette[1] }} />{secondaryLabel}</span>
          : null}
        <span className="spacer" />
        {latest ? (
          <span className="chart-latest">
            {latest.label} <strong>{displayFormat(latest[valueKey] ?? 0)}</strong>
          </span>
        ) : null}
      </div>

      <div className="chart-body">
        <div className="chart-y" aria-hidden="true">
          {ticks.map((t) => <span key={t}>{displayFormat(max * t)}</span>)}
        </div>
        <div className="chart-plot">
          <svg
            className="chart"
            viewBox={`0 0 ${w} ${h}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`${primaryLabel}${secondaryLabel ? ` and ${secondaryLabel.toLowerCase()}` : ''} trend chart. Data table follows.`}
          >
            {rows.length ? null : <title>No data for this period.</title>}
            {ticks.map((t) => (
              <line key={t} className="chart-grid" x1="0" x2={w} y1={h - h * t + 0.5} y2={h - h * t + 0.5} />
            ))}
            {secondaryKey && rows.length > 1 ? (
              <path d={path(secondaryKey)} className="chart-line-2" fill="none" stroke={palette[1]} vectorEffect="non-scaling-stroke" />
            ) : null}
            {rows.length ? <path d={area} fill={palette[0]} fillOpacity="0.10" /> : null}
            {rows.length > 1 ? (
              <path d={path(valueKey)} className="chart-line" fill="none" stroke={palette[0]} vectorEffect="non-scaling-stroke" />
            ) : null}
          </svg>
          {/* Markers live in HTML, not in the stretched SVG: a circle in a chart whose aspect ratio is
              forced is an ellipse, and the last point is the one a reader looks for. */}
          <div className="chart-markers" aria-hidden="true">
            {rows.map((d, i) => (i === peakIndex || i === rows.length - 1 ? (
              <span
                key={d.month ?? `${d.label}-${i}`}
                className={`chart-marker${i === rows.length - 1 ? ' now' : ''}`}
                style={{ left: `${(x(i) / w) * 100}%`, top: `${(y(d[valueKey]) / h) * 100}%`, borderColor: palette[0] }}
                title={`${d.label}: ${tableFormat(d[valueKey] ?? 0)}`}
              />
            ) : null))}
          </div>
          <div className="chart-x" aria-hidden="true">
            {rows.map((d, i) => (
              <span key={d.month ?? `${d.label}-${i}`} className={i === rows.length - 1 ? 'now' : undefined}>{d.label}</span>
            ))}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{`${primaryLabel}${secondaryLabel ? ` and ${secondaryLabel.toLowerCase()}` : ''} trend by month`}</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">{primaryLabel}</th>{secondaryLabel ? <th scope="col">{secondaryLabel}</th> : null}</tr></thead>
        <tbody>
          {rows.length ? rows.map((d, i) => (
            <tr key={d.month ?? `${d.label}-${i}`}>
              <th scope="row">{d.label}{d.month ? ` ${String(d.month).slice(0, 4)}` : ''}</th>
              <td>{tableFormat(d[valueKey] ?? 0)}</td>
              {secondaryKey ? <td>{tableFormat(d[secondaryKey] ?? 0)}</td> : null}
            </tr>
          )) : <tr><td colSpan={secondaryKey ? 3 : 2}>No data for this period.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ ranked horizontal bars */
export function BarList({ items, format = compact, color = 'var(--brand-500)', unit }) {
  const rows = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!rows.length) return <p className="small muted">No data for this period.</p>;
  const max = Math.max(1, ...rows.map((i) => Number(i.value ?? 0)));
  const total = rows.reduce((t, i) => t + Number(i.value ?? 0), 0);

  return (
    <ol className="bar-list" aria-label="Ranked values, largest first">
      {rows.map((item, index) => {
        const value = Number(item.value ?? 0);
        return (
          <li key={item.label} className="bar-row">
            <span className="bar-rank" aria-hidden="true">{index + 1}</span>
            <div className="bar-main">
              <div className="bar-head">
                <span className="bar-label" title={item.label}>{item.label}</span>
                <span className="bar-value mono">
                  {format(value)}{unit ? <span className="bar-unit"> {unit}</span> : null}
                </span>
              </div>
              <div className="bar-track" aria-hidden="true">
                <span style={{ width: `${Math.max(2, (value / max) * 100)}%`, background: item.color ?? color }} />
              </div>
            </div>
            <span className="bar-share mono" aria-hidden="true">{total ? `${Math.round((value / total) * 100)}%` : '0%'}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ donut */
export function Donut({ items, size = 150, thickness = 18, centerLabel, centerValue, format = compact }) {
  const rows = Array.isArray(items) ? items.filter(Boolean) : [];
  const total = rows.reduce((t, i) => t + Number(i.value ?? 0), 0);
  const radius = (size - thickness) / 2;
  const circ = 2 * Math.PI * radius;
  const gap = rows.length > 1 ? 3 : 0; // in path units; keeps neighbours from fusing into one arc
  const colors = ['var(--brand-500)', 'var(--secondary)', 'var(--violet)', 'var(--amber)', 'var(--sky)', 'var(--rose)'];
  let offset = 0;

  return (
    <div className="donut">
      <div className="donut-figure">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
          aria-label={`Distribution chart${centerValue ? `. ${centerLabel || 'Total'}: ${centerValue}` : ''}; breakdown follows.`}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--surface-3)" strokeWidth={thickness} />
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
            {rows.map((item, i) => {
              const frac = total ? Number(item.value ?? 0) / total : 0;
              const len = Math.max(0, frac * circ - gap);
              const el = (
                <circle
                  key={item.label} cx={size / 2} cy={size / 2} r={radius} fill="none"
                  stroke={item.color ?? colors[i % colors.length]} strokeWidth={thickness}
                  strokeDasharray={`${len} ${circ - len}`} strokeDashoffset={-offset} strokeLinecap="butt"
                >
                  <title>{`${item.label}: ${format(Number(item.value ?? 0))}`}</title>
                </circle>
              );
              offset += frac * circ;
              return el;
            })}
          </g>
        </svg>
        {centerValue || centerLabel ? (
          <div className="donut-center" aria-hidden="true">
            {centerValue ? <strong>{centerValue}</strong> : null}
            {centerLabel ? <span>{centerLabel}</span> : null}
          </div>
        ) : null}
      </div>
      <ul className="donut-legend">
        {rows.map((item, i) => (
          <li key={item.label}>
            <i style={{ background: item.color ?? colors[i % colors.length] }} />
            <span className="donut-name">{item.label}</span>
            <span className="donut-value mono">{format(Number(item.value ?? 0))}</span>
            <span className="donut-share mono">{total ? `${Math.round((Number(item.value ?? 0) / total) * 100)}%` : '0%'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ columns over a track */
export function Columns({ series, height = 120, valueKey = 'visits' }) {
  const rows = Array.isArray(series) ? series : [];
  const values = rows.map((d) => Number(d[valueKey] ?? 0));
  const max = niceMax(Math.max(1, ...values));
  const mean = rows.length ? values.reduce((a, b) => a + b, 0) / rows.length : 0;
  const lastIndex = rows.length - 1;
  const peakLabel = rows[values.indexOf(Math.max(...values, 0))];

  return (
    <div className="cols" style={{ '--cols-h': `${height}px` }}>
      <div className="cols-plot" role="list" aria-label="Values by period">
        <span className="cols-mean" style={{ bottom: `${(mean / max) * 100}%` }} aria-hidden="true" />
        {rows.map((d, i) => {
          const value = Number(d[valueKey] ?? 0);
          return (
            <div className="col" key={d.month ?? `${d.label}-${i}`} role="listitem"
              aria-label={`${d.label}${d.month ? ` ${String(d.month).slice(0, 4)}` : ''}: ${value} ${valueKey}`}>
              <span className="col-value mono" aria-hidden="true">{value}</span>
              <span className="col-track" aria-hidden="true">
                <span className={`col-fill${i === lastIndex ? ' now' : ''}`} style={{ height: `${Math.max(2, (value / max) * 100)}%` }} />
              </span>
              <span className="col-label" aria-hidden="true">{d.label}</span>
            </div>
          );
        })}
      </div>
      <div className="cols-note">
        <span>avg <b>{Math.round(mean)}</b></span>
        <span>peak <b>{Math.max(...values, 0)}</b>{peakLabel ? ` · ${peakLabel.label}` : ''}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 7-day heat strip */
export function WeekStrip({ days }) {
  const rows = Array.isArray(days) ? days : [];
  const max = Math.max(1, ...rows.map((d) => Number(d.value ?? 0)));
  return (
    <div className="week-strip">
      {rows.map((d, i) => {
        const value = Number(d.value ?? 0);
        const intensity = value / max;
        return (
          <div key={`${d.label}-${i}`} className={`wk${d.today ? ' today' : ''}`}
            role="img" aria-label={`${d.dateLabel ?? d.label}: ${value} booked appointment${value === 1 ? '' : 's'}${d.today ? ', today' : ''}`}>
            <span
              className="wk-cell"
              aria-hidden="true"
              style={{ background: value ? `color-mix(in srgb, var(--brand-500) ${Math.max(8, intensity * 26)}%, var(--surface-2))` : 'var(--surface-2)' }}
            >
              {value || '·'}
            </span>
            <span className="wk-day" aria-hidden="true">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}
