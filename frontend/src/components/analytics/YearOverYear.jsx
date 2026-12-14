import { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { Badge, InlineMessage } from '../ui.jsx';
import { BUSINESS_TIME_ZONE, money } from '../../utils/format.js';
import { LineChart, SERIES_COLORS } from './Charts.jsx';
import { useAutoRefresh } from '../../hooks/useAutoRefresh.js';

const limaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateLabel = (value) => (value ? value.split('-').reverse().join('/') : '—');
const signedMoney = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${money(Math.abs(value))}`;
const signedPercent = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value))} %`;

const TREND = {
  up: { icon: TrendingUp, label: 'Crecimiento', className: 'up' },
  down: { icon: TrendingDown, label: 'Disminución', className: 'down' },
  flat: { icon: Minus, label: 'Sin variación', className: 'flat' },
  no_base: { icon: Minus, label: 'Sin base de comparación', className: 'flat' },
};

function dayStatus(day, historyStart) {
  if (day.status === 'in_progress') return 'Día en curso';
  if (day.status === 'no_history') return `Sin registros: anterior al inicio del historial (${dateLabel(historyStart)})`;
  if (day.status === 'no_sales') return 'Sin ventas registradas ese día';
  return `${day.transactions} ventas · ticket ${day.averageTicket === null ? '—' : money(day.averageTicket)}`;
}

/** Variación y tendencia; sin base cuando el año anterior es 0. */
function Change({ comparison, caption }) {
  const trend = TREND[comparison.trend] || TREND.flat;
  const Icon = trend.icon;
  return <div className={`yoy-change ${trend.className}`}>
    <span className="yoy-caption">{caption}</span>
    <strong aria-label="Diferencia en soles">{signedMoney(comparison.difference)}</strong>
    <span className="yoy-trend"><Icon aria-hidden="true" />{comparison.variation === null ? 'Sin base de comparación' : `${signedPercent(comparison.variation)} · ${trend.label}`}</span>
  </div>;
}

/** COMPARACIÓN INTERANUAL DE VENTAS: día seleccionado frente al mismo día del año anterior (todas las ventas). */
export default function YearOverYear({ api }) {
  const today = limaToday();
  const [date, setDate] = useState('');
  const [state, setState] = useState({ data: null, loading: false, error: '', updatedAt: 0 });
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const id = ++sequence.current;
    setState((current) => ({ ...current, loading: true, error: '' }));
    try {
      const data = await api(`/reportes/interanual${date ? `?date=${date}` : ''}`);
      if (id !== sequence.current) return;
      setState({ data: data?.current ? data : null, loading: false, error: '', updatedAt: Date.now() });
    } catch (error) {
      if (id !== sequence.current) return;
      setState({ data: null, loading: false, error: error?.message || 'No se pudo calcular la comparación interanual.', updatedAt: 0 });
    }
  }, [api, date]);
  useEffect(() => { load(); }, [load]);
  // El día en curso cambia con cada venta: se recalcula al registrar ventas y cada minuto mientras se mira hoy.
  const viewingToday = !date || date === today;
  useAutoRefresh(load, { topics: viewingToday ? ['ventas'] : [], interval: viewingToday ? 60_000 : 0, staleMs: 60_000, lastLoadedAt: () => state.updatedAt });

  const data = state.data;
  const partial = data?.comparison.partial;
  const lastHour = partial ? Number(data.sameTime.until.slice(0, 2)) : 23;
  const hours = data ? data.hourly.filter((row) => row.hour <= lastHour) : [];

  return <section className="panel analytics-card yoy" aria-labelledby="yoy-title">
    <div className="panel-heading">
      <div><h3 id="yoy-title">Comparación interanual de ventas</h3><p>Día seleccionado frente al mismo día del año anterior · todas las ventas pagadas · hora de Lima</p></div>
      <div className="yoy-controls">
        {partial && <Badge tone="warning">Comparación parcial</Badge>}
        <label>Fecha<input type="date" min="2025-01-01" max={today} value={date || data?.filters.date || ''} onChange={(event) => setDate(event.target.value)} /></label>
      </div>
    </div>
    {state.error && <InlineMessage type="error">{state.error}</InlineMessage>}
    {state.loading && !data && <p className="analytics-empty">Calculando…</p>}
    {data && <div className="yoy-body" aria-busy={state.loading}>
      <div className="yoy-grid">
        <div className="yoy-day current">
          <span className="yoy-caption">{data.current.date === today ? 'Hoy' : 'Día seleccionado'} · {data.current.weekday} {dateLabel(data.current.date)}</span>
          <strong>{money(data.current.revenue)}</strong>
          <small>{dayStatus(data.current, data.historyStart)}</small>
        </div>
        <div className="yoy-day">
          <span className="yoy-caption">Año pasado · {data.previous.weekday} {dateLabel(data.previous.date)}</span>
          <strong>{money(data.previous.revenue)}</strong>
          <small>{dayStatus(data.previous, data.historyStart)}{data.previous.adjustedFrom ? ' · 29/02 comparado con 28/02' : ''}</small>
        </div>
        {partial
          ? <>
            <Change comparison={data.sameTime} caption={`Hasta las ${data.sameTime.until} (año pasado ${money(data.sameTime.previousRevenue)})`} />
            <Change comparison={data.comparison} caption="Frente al día completo del año pasado" />
          </>
          : <Change comparison={data.comparison} caption="Diferencia y variación" />}
      </div>
      {partial && <InlineMessage type="info">El día seleccionado está en curso: el importe de hoy es parcial (registrado hasta las {data.sameTime.until}). La comparación justa es contra la misma hora del año anterior.</InlineMessage>}
      <LineChart title="Importe acumulado por hora" labels={hours.map((row) => `${row.hour}h`)} format={money} series={[
        { id: 'current', name: `${data.current.date.slice(0, 4)} · ${dateLabel(data.current.date)}`, color: SERIES_COLORS.primary, values: hours.map((row) => row.currentCumulative) },
        { id: 'previous', name: `${data.previous.date.slice(0, 4)} · ${dateLabel(data.previous.date)}`, color: SERIES_COLORS.secondary, values: hours.map((row) => row.previousCumulative) },
      ]} />
      <details className="analytics-limitations"><summary>Criterios de cálculo</summary><ul>{data.notes.map((text) => <li key={text}>{text}</li>)}</ul></details>
    </div>}
  </section>;
}
