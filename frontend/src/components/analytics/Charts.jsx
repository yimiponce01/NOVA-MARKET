import { useMemo, useState } from 'react';

/*
 * Gráficos SVG sin dependencias para el análisis comercial.
 * Paleta validada (scripts/validate_palette.js, modo claro, superficie blanca):
 *   serie 1 #257de0 (importe), serie 2 #f47230 (serie adicional).
 * El naranja queda bajo 3:1 de contraste: cada gráfico va acompañado de su
 * tabla de datos y de etiquetas visibles (regla de alivio).
 */
export const SERIES_COLORS = { primary: '#257de0', secondary: '#f47230' };

const WIDTH = 760;
const PAD = { top: 16, right: 24, bottom: 30, left: 64 };

function niceTicks(max, count = 4) {
  if (!max || max <= 0) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= raw);
  const ticks = [];
  for (let value = 0; value <= max + step * 0.001; value += step) ticks.push(value);
  if (ticks.at(-1) < max) ticks.push(ticks.at(-1) + step);
  return ticks;
}

export const compact = (value) => new Intl.NumberFormat('es-PE', { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: value >= 10000 ? 1 : 0 }).format(value);

/**
 * Línea temporal con crosshair y tooltip. series: [{ id, name, color, values: number[] }].
 * forecast: [{ label, expected, low, high, index? }] se dibuja punteado con banda del 80 %.
 * index sitúa el punto sobre un periodo ya presente (el periodo en curso); sin index se añade al final.
 */
export function LineChart({ labels, series, forecast = [], height = 260, format = String, title }) {
  const [hover, setHover] = useState(null);
  let appended = 0;
  const points = forecast.map((point) => ({ ...point, at: point.index ?? labels.length + appended++ }));
  const total = Math.max(labels.length, ...points.map((point) => point.at + 1));
  const max = Math.max(1, ...series.flatMap((item) => item.values), ...forecast.map((point) => point.high));
  const ticks = niceTicks(max);
  const top = ticks.at(-1);
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const x = (index) => PAD.left + (total <= 1 ? plotW / 2 : (index / (total - 1)) * plotW);
  const y = (value) => PAD.top + plotH - (value / top) * plotH;
  const path = (values, offset = 0) => values.map((value, index) => `${index ? 'L' : 'M'}${x(index + offset).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const allLabels = [...labels, ...points.filter((point) => point.at >= labels.length).map((point) => point.label)];
  const step = Math.max(1, Math.ceil(allLabels.length / 8));
  const primary = series[0];
  // Último periodo completamente registrado: de él parte la línea proyectada.
  const lastIndex = points.length ? points[0].at - 1 : labels.length - 1;
  const forecastAt = new Map(points.map((point) => [point.at, point]));
  const forecastPath = points.length && primary
    ? `${lastIndex >= 0 ? `M${x(lastIndex)},${y(primary.values[lastIndex] ?? 0)} ` : ''}${points.map((point, index) => `${index || lastIndex >= 0 ? 'L' : 'M'}${x(point.at)},${y(point.expected)}`).join(' ')}`
    : '';
  const band = points.length
    ? `${points.map((point, index) => `${index ? 'L' : 'M'}${x(point.at)},${y(point.high)}`).join(' ')} ${[...points].reverse().map((point) => `L${x(point.at)},${y(point.low)}`).join(' ')} Z`
    : '';

  const move = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const svgX = ratio * WIDTH;
    const index = Math.round(((svgX - PAD.left) / plotW) * (total - 1));
    setHover(Math.max(0, Math.min(total - 1, index)));
  };
  const keyboard = (event) => {
    if (event.key === 'ArrowRight') setHover((current) => Math.min(total - 1, (current ?? -1) + 1));
    if (event.key === 'ArrowLeft') setHover((current) => Math.max(0, (current ?? total) - 1));
    if (event.key === 'Escape') setHover(null);
  };
  const projected = hover === null ? null : forecastAt.get(hover);
  const tooltip = hover === null ? null : {
    label: projected && hover >= labels.length ? `${projected.label} (proyección)` : allLabels[hover],
    rows: [
      ...(hover < labels.length ? series.map((item) => ({ name: hover === lastIndex + 1 && projected ? `${item.name} registrado` : item.name, color: item.color, value: format(item.values[hover] ?? 0) })) : []),
      ...(projected ? [
        { name: 'Proyectado (total del periodo)', color: primary?.color, value: format(projected.expected) },
        { name: 'Intervalo 80 %', color: null, value: `${format(projected.low)} – ${format(projected.high)}` },
      ] : []),
    ],
  };

  return <figure className="viz-figure" aria-label={title}>
    <div className="viz-plot" tabIndex={0} onKeyDown={keyboard} onBlur={() => setHover(null)} role="img" aria-label={`${title}. Usa las flechas para recorrer los periodos.`}>
      <svg viewBox={`0 0 ${WIDTH} ${height}`} onMouseMove={move} onMouseLeave={() => setHover(null)}>
        {ticks.map((tick) => <g key={tick}><line className="viz-grid" x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} /><text className="viz-axis" x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">{compact(tick)}</text></g>)}
        {allLabels.map((label, index) => (index % step === 0 || index === allLabels.length - 1) && <text key={`${label}-${index}`} className="viz-axis" x={x(index)} y={height - 8} textAnchor="middle">{label}</text>)}
        {band && <path d={band} fill={primary?.color} opacity="0.1" />}
        {series.map((item) => <path key={item.id} d={path(item.values)} fill="none" stroke={item.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
        {forecastPath && <path d={forecastPath} fill="none" stroke={primary.color} strokeWidth="2" strokeDasharray="6 4" strokeLinecap="round" />}
        {points.length > 0 && lastIndex >= 0 && <line className="viz-divider" x1={x(lastIndex)} x2={x(lastIndex)} y1={PAD.top} y2={PAD.top + plotH} />}
        {hover !== null && <line className="viz-crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} />}
        {hover !== null && hover < labels.length && !(projected && hover > lastIndex) && series.map((item) => <circle key={item.id} cx={x(hover)} cy={y(item.values[hover] ?? 0)} r="4.5" fill={item.color} stroke="#fff" strokeWidth="2" />)}
        {projected && <circle cx={x(hover)} cy={y(projected.expected)} r="4.5" fill={primary?.color} stroke="#fff" strokeWidth="2" />}
      </svg>
      {tooltip && <div className="viz-tooltip" style={{ left: `${(x(hover) / WIDTH) * 100}%` }} role="status">
        <strong>{tooltip.label}</strong>
        {tooltip.rows.map((row) => <span key={row.name}>{row.color && <i style={{ background: row.color }} />}{row.name}: <b>{row.value}</b></span>)}
      </div>}
    </div>
    {(series.length > 1 || forecast.length > 0) && <figcaption className="viz-legend">
      {series.map((item) => <span key={item.id}><i style={{ background: item.color }} />{item.name}</span>)}
      {forecast.length > 0 && <span><i className="dashed" style={{ borderColor: primary?.color }} />Proyección (estimación, intervalo 80 %)</span>}
    </figcaption>}
  </figure>;
}

/** Barras horizontales con valor en la punta y tooltip por barra. items: [{ id, label, value, note, badge }]. */
export function BarList({ items, format = String, title, color = SERIES_COLORS.primary }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return <figure className="viz-figure" aria-label={title}>
    <ul className="viz-bars">
      {items.map((item) => <li key={item.id} title={`${item.label}: ${format(item.value)}${item.note ? ` · ${item.note}` : ''}`} tabIndex={0}>
        <span className="viz-bar-label">{item.label}{item.badge}</span>
        <span className="viz-bar-track"><span className="viz-bar" style={{ width: `${Math.max(0.5, (item.value / max) * 100)}%`, background: color }} /></span>
        <b className="viz-bar-value">{format(item.value)}</b>
      </li>)}
    </ul>
  </figure>;
}

/** Columnas verticales (perfil semanal u horario) con tooltip por columna. */
export function ColumnChart({ items, format = String, title, height = 180, color = SERIES_COLORS.primary }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...items.map((item) => item.value));
  const ticks = useMemo(() => niceTicks(max, 3), [max]);
  const top = ticks.at(-1);
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, items.length);
  const barW = Math.min(24, band * 0.6);
  const y = (value) => PAD.top + plotH - (value / top) * plotH;
  const columnPath = (left, value) => {
    const yTop = y(value);
    const bottom = PAD.top + plotH;
    const r = Math.min(4, (bottom - yTop) / 2, barW / 2);
    return `M${left},${bottom} L${left},${yTop + r} Q${left},${yTop} ${left + r},${yTop} L${left + barW - r},${yTop} Q${left + barW},${yTop} ${left + barW},${yTop + r} L${left + barW},${bottom} Z`;
  };
  const step = Math.max(1, Math.ceil(items.length / 12));
  return <figure className="viz-figure" aria-label={title}>
    <div className="viz-plot">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={title}>
        {ticks.map((tick) => <g key={tick}><line className="viz-grid" x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} /><text className="viz-axis" x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">{compact(tick)}</text></g>)}
        {items.map((item, index) => {
          const left = PAD.left + band * index + (band - barW) / 2;
          return <g key={item.id} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} tabIndex={0}>
            <rect x={PAD.left + band * index} y={PAD.top} width={band} height={plotH} fill="transparent" />
            {item.value > 0 && <path d={columnPath(left, item.value)} fill={color} opacity={hover === null || hover === index ? 1 : 0.55} />}
            {(index % step === 0) && <text className="viz-axis" x={left + barW / 2} y={height - 8} textAnchor="middle">{item.label}</text>}
          </g>;
        })}
      </svg>
      {hover !== null && <div className="viz-tooltip" style={{ left: `${((PAD.left + band * hover + band / 2) / WIDTH) * 100}%` }} role="status">
        <strong>{items[hover].label}</strong><span>{items[hover].note || format(items[hover].value)}</span>
      </div>}
    </div>
  </figure>;
}

/** Medidor simple (fidelización): relleno proporcional y texto con el valor. */
export function Meter({ value, max, label }) {
  const ratio = Math.min(1, max ? value / max : 0);
  return <span className="viz-meter" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
    <span style={{ width: `${ratio * 100}%` }} />
  </span>;
}
