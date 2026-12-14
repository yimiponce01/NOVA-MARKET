import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Badge, Button, InlineMessage } from '../ui.jsx';
import { money } from '../../utils/format.js';
import { BarList, ColumnChart, LineChart, Meter, SERIES_COLORS } from './Charts.jsx';
import YearOverYear from './YearOverYear.jsx';
import { useAutoRefresh } from '../../hooks/useAutoRefresh.js';

export const ANALYTICS_TABS = [
  ['resumen', 'Resumen y proyección'],
  ['temporal', 'Análisis temporal'],
  ['categorias', 'Categorías'],
  ['productos-analisis', 'Productos'],
  ['demanda-inventario', 'Demanda e inventario'],
];
const GRANULARITIES = [['day', 'Día'], ['week', 'Semana'], ['month', 'Mes'], ['year', 'Año']];
const STATUS = {
  AGOTADO: ['danger', 'Agotado'], BAJO_MINIMO: ['danger', 'Bajo mínimo'], RIESGO_QUIEBRE: ['warning', 'Riesgo de quiebre'],
  EXCESO: ['info', 'Exceso'], SIN_DEMANDA: ['neutral', 'Sin demanda'], SIN_INVENTARIO: ['neutral', 'Sin inventario'], OK: ['success', 'Cobertura OK'],
};

const number = (value, digits = 0) => (value === null || value === undefined ? '—' : new Intl.NumberFormat('es-PE', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value));
const percent = (value) => (value === null || value === undefined ? '—' : `${value > 0 ? '+' : ''}${number(value, 1)} %`);
const share = (value) => (value === null || value === undefined ? '—' : `${number(value, 1)} %`);
const dateLabel = (value) => (value ? value.split('-').reverse().join('/') : '—');

function Stat({ label, value, detail }) {
  return <div className="analytics-stat"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

function DataTable({ caption, columns, rows, empty = 'Sin datos para los filtros elegidos.' }) {
  if (!rows?.length) return <p className="analytics-empty">{empty}</p>;
  return <div className="table-scroll"><table className="analytics-table"><caption>{caption}</caption>
    <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={row.id ?? row.period ?? row.metric ?? index}>{columns.map(([key, , render]) => <td key={key}>{render ? render(row) : row[key] ?? '—'}</td>)}</tr>)}</tbody>
  </table></div>;
}

function Projection({ projection }) {
  if (!projection) return null;
  const revenue = projection.revenue;
  return <section className="panel analytics-card">
    <div className="panel-heading"><div><h3>Proyección (estimación estadística)</h3><p>Base: todas las ventas registradas hasta el {dateLabel(projection.anchor)}</p></div><Badge tone="neutral">No son ventas registradas</Badge></div>
    {revenue.status !== 'ok'
      ? <InlineMessage type="info">Sin proyección: {revenue.reason}</InlineMessage>
      : <div className="analytics-stats">
        <Stat label="Próximos 30 días" value={money(revenue.next30Days.expected)} detail={`80 %: ${money(revenue.next30Days.low)} – ${money(revenue.next30Days.high)}`} />
        <Stat label={`Cierre de mes ${revenue.monthEnd.to.slice(0, 7)}`} value={money(revenue.monthEnd.projectedTotal.expected)} detail={`Registrado ${money(revenue.monthEnd.actualToDate)} + proyectado ${money(revenue.monthEnd.projectedRemaining.expected)}`} />
        <Stat label={`Cierre de año ${revenue.yearEnd.to.slice(0, 4)}`} value={money(revenue.yearEnd.projectedTotal.expected)} detail={`80 %: ${money(revenue.yearEnd.projectedTotal.low)} – ${money(revenue.yearEnd.projectedTotal.high)}`} />
        <Stat label="Error del modelo (últimos 14 días)" value={revenue.backtest?.wape === null || revenue.backtest?.wape === undefined ? '—' : `${number(revenue.backtest.wape, 1)} %`} detail="WAPE diario; menor es mejor" />
      </div>}
    <p className="analytics-method">{projection.method}</p>
    <details className="analytics-limitations"><summary>Limitaciones</summary><ul>{projection.limitations.map((text) => <li key={text}>{text}</li>)}</ul></details>
  </section>;
}

function SummaryView({ data }) {
  const s = data.summary;
  const previous = s.previousPeriod;
  return <>
    <div className="analytics-stats">
      <Stat label="Importe" value={money(s.revenue)} detail={previous ? `${percent(previous.change.revenue)} vs. periodo anterior` : 'Sin periodo anterior comparable'} />
      <Stat label="Transacciones" value={number(s.transactions)} detail={previous ? `${percent(previous.change.transactions)} vs. periodo anterior` : null} />
      <Stat label="Ticket promedio" value={s.averageTicket === null ? '—' : money(s.averageTicket)} detail={previous ? `${percent(previous.change.averageTicket)} vs. periodo anterior` : null} />
      <Stat label="Unidades" value={number(s.units)} />
      <Stat label="Días sin ventas" value={`${number(s.emptyDays)} de ${number(s.days)}`} detail={s.longestEmptyStreak ? `Racha más larga: ${s.longestEmptyStreak.days} días (${dateLabel(s.longestEmptyStreak.from)} – ${dateLabel(s.longestEmptyStreak.to)})` : null} />
      <Stat label="Clientes identificados" value={number(s.identifiedCustomers)} detail={`${number(s.identifiedTransactions)} compras con cliente`} />
    </div>
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Comparación con el periodo anterior</h3><p>Periodo seleccionado frente al periodo inmediatamente anterior de igual duración.</p></div></div>
      <DataTable caption="Comparación del periodo" rows={data.rows.slice(0, 4)} columns={[
        ['metric', 'Indicador'],
        ['value', 'Periodo seleccionado', (row) => (/S\//.test(row.metric) ? money(row.value) : number(row.value))],
        ['previousPeriod', 'Periodo anterior', (row) => (row.previousPeriod === null ? '—' : /S\//.test(row.metric) ? money(row.previousPeriod) : number(row.previousPeriod))],
      ]} />
    </section>
    <Projection projection={data.projection} />
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Contador anual de fidelización {data.loyalty.year}</h3><p>Compras pagadas por cliente; meta {data.loyalty.goal}. Sin felicitaciones ni recompensas.</p></div></div>
      <DataTable caption="Clientes con más compras en el año" rows={data.loyalty.customers} empty="Ningún cliente identificado tiene compras pagadas en el año." columns={[
        ['name', 'Cliente'],
        ['dni', 'DNI'],
        ['purchases', 'Compras', (row) => <span className="loyalty-cell"><Meter value={row.purchases} max={row.goal} label={`${row.purchases} de ${row.goal}`} /><b>{row.purchases}/{row.goal}</b></span>],
        ['remaining', 'Faltan', (row) => number(row.remaining)],
      ]} />
    </section>
  </>;
}

function TemporalView({ data }) {
  const labels = data.series.map((period) => period.label);
  const series = [{ id: 'revenue', name: 'Importe', color: SERIES_COLORS.primary, values: data.series.map((period) => period.revenue) }];
  const indexOf = new Map(data.series.map((period, index) => [period.period, index]));
  const forecast = data.forecast.map((period) => ({ label: period.label, index: indexOf.get(period.period), expected: period.expected, low: period.low, high: period.high }));
  return <>
    <div className="analytics-stats">
      <Stat label="Periodos" value={number(data.summary.periods)} detail={`${data.summary.partialPeriods} parciales por el filtro`} />
      <Stat label="Periodos sin ventas" value={number(data.summary.emptyPeriods)} />
      <Stat label="Mejor periodo completo" value={data.summary.best ? money(data.summary.best.revenue) : '—'} detail={data.summary.best?.label} />
      <Stat label="Peor periodo completo" value={data.summary.worst ? money(data.summary.worst.revenue) : '—'} detail={data.summary.worst?.label} />
    </div>
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Importe por periodo</h3><p>{data.projection.revenue.status === 'ok' && forecast.length ? 'La línea punteada es la parte proyectada de cada periodo.' : data.projection.revenue.reason || 'Proyección no disponible.'}</p></div></div>
      <LineChart title="Importe por periodo" labels={labels} series={series} forecast={forecast} format={money} />
    </section>
    <div className="analytics-two">
      <section className="panel analytics-card"><div className="panel-heading"><div><h3>Promedio por día de la semana</h3><p>Incluye los días sin ventas</p></div></div>
        <ColumnChart title="Importe promedio por día de la semana" format={money} items={data.weekdayProfile.map((day) => ({ id: day.day, label: day.name.slice(0, 3), value: day.averageRevenue || 0, note: `${money(day.averageRevenue || 0)} promedio · ${number(day.averageTransactions, 1)} ventas/día` }))} />
      </section>
      <section className="panel analytics-card"><div className="panel-heading"><div><h3>Transacciones por hora (Lima)</h3><p>Total del periodo</p></div></div>
        <ColumnChart title="Transacciones por hora" format={(value) => number(value)} items={data.hourlyProfile.filter((hour) => hour.hour >= 6 && hour.hour <= 23).map((hour) => ({ id: hour.hour, label: `${hour.hour}h`, value: hour.transactions, note: `${number(hour.transactions)} ventas · ${money(hour.revenue)}` }))} />
      </section>
    </div>
    <section className="panel analytics-card"><DataTable caption="Tabla de periodos" rows={[...data.series].reverse()} columns={[
      ['label', 'Periodo', (row) => <span className="cell-flex">{row.label}{row.partial && <Badge tone="neutral">Parcial</Badge>}{row.empty && <Badge tone="neutral">Sin ventas</Badge>}</span>],
      ['transactions', 'Transacciones', (row) => number(row.transactions)],
      ['revenue', 'Importe', (row) => money(row.revenue)],
      ['averageTicket', 'Ticket', (row) => (row.averageTicket === null ? '—' : money(row.averageTicket))],
      ['units', 'Unidades', (row) => number(row.units)],
    ]} /></section>
  </>;
}

function CategoryView({ data }) {
  return <>
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Participación por categoría</h3><p>Importe del periodo; crecimiento frente al periodo anterior</p></div></div>
      <BarList title="Importe por categoría" format={money} items={data.rows.filter((row) => row.revenue > 0).map((row) => ({ id: row.id, label: row.category, value: row.revenue, note: `${share(row.share)} del total · ${percent(row.growth)}` }))} />
    </section>
    {data.series?.length > 0 && <section className="panel analytics-card"><DataTable caption="Evolución por periodo (importe; principales categorías)" rows={[...data.series[0].points].reverse().map((point, index, list) => {
      const position = list.length - 1 - index;
      return { period: point.period, label: point.label, partial: point.partial, ...Object.fromEntries(data.series.map((serie) => [`c${serie.id ?? 'otras'}`, serie.points[position]?.revenue ?? 0])) };
    })} columns={[
      ['label', 'Periodo', (row) => <span className="cell-flex">{row.label}{row.partial && <Badge tone="neutral">Parcial</Badge>}</span>],
      ...data.series.map((serie) => [`c${serie.id ?? 'otras'}`, serie.category, (row) => money(row[`c${serie.id ?? 'otras'}`])]),
    ]} /></section>}
    <section className="panel analytics-card"><DataTable caption="Detalle por categoría" rows={data.rows} columns={[
      ['category', 'Categoría'],
      ['revenue', 'Importe', (row) => money(row.revenue)], ['share', 'Participación', (row) => share(row.share)],
      ['units', 'Unidades', (row) => number(row.units)], ['transactions', 'Ventas', (row) => number(row.transactions)],
      ['growth', 'Crecimiento', (row) => percent(row.growth)],
    ]} /></section>
  </>;
}

function ProductView({ data }) {
  const productColumns = [
    ['rank', '#'],
    ['product', 'Producto'],
    ['category', 'Categoría'],
    ['revenue', 'Importe', (row) => money(row.revenue)], ['units', 'Unidades', (row) => number(row.units)],
    ['share', 'Part.', (row) => share(row.share)], ['abc', 'ABC', (row) => row.abc || '—'],
    ['growth', 'Crec.', (row) => percent(row.growth)], ['lastSale', 'Última venta', (row) => dateLabel(row.lastSale)],
  ];
  return <>
    <div className="analytics-stats">
      <Stat label="Productos con ventas" value={`${number(data.summary.productsWithSales)} de ${number(data.summary.products)}`} />
      <Stat label="Clase A / B / C" value={`${data.summary.abc.A} / ${data.summary.abc.B} / ${data.summary.abc.C}`} detail="A: hasta 80 % del importe; B: hasta 95 %" />
      <Stat label="Pareto" value={share(data.summary.pareto.topShare)} detail={`del importe lo aportan ${data.summary.pareto.topProducts} productos (20 % superior)`} />
      <Stat label="Sin ventas en el periodo" value={number(data.summary.productsWithoutSales)} />
    </div>
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Productos con mayor importe</h3></div></div>
      <BarList title="Productos con mayor importe" format={money} items={data.top.slice(0, 10).map((row) => ({ id: row.id, label: row.product, value: row.revenue, note: `${number(row.units)} u. · clase ${row.abc}` }))} />
    </section>
    <div className="analytics-two">
      <section className="panel analytics-card"><DataTable caption="Mayor crecimiento" rows={data.growing} columns={productColumns.filter(([key]) => ['product', 'revenue', 'growth'].includes(key))} empty="Sin periodo anterior comparable." /></section>
      <section className="panel analytics-card"><DataTable caption="En descenso" rows={data.declining} columns={productColumns.filter(([key]) => ['product', 'revenue', 'growth'].includes(key))} empty="Ningún producto en descenso." /></section>
    </div>
    <section className="panel analytics-card"><DataTable caption="Ranking completo" rows={data.rows} columns={productColumns} /></section>
  </>;
}

function DemandView({ data }) {
  const s = data.summary;
  return <>
    <div className="analytics-stats">
      <Stat label="Riesgo de quiebre" value={number(s.atRisk)} detail="Cobertura menor a 7 días" />
      <Stat label="Agotados / bajo mínimo" value={`${number(s.outOfStock)} / ${number(s.belowMinimum)}`} />
      <Stat label="Exceso de stock" value={number(s.excess)} detail="Cobertura mayor a 120 días" />
      <Stat label="Reposición sugerida" value={`${number(s.suggestedOrderUnits)} u.`} detail="Consultiva; no crea órdenes" />
      <Stat label="Unidades en riesgo de vencer" value={number(s.unitsAtRiskOfExpiry)} detail="Lotes que vencen en 60 días" />
    </div>
    <section className="panel analytics-card"><div className="panel-heading"><div><h3>Demanda semanal (unidades)</h3><p>{dateLabel(data.window.history.from)} – {dateLabel(data.window.history.to)}</p></div></div>
      <ColumnChart title="Unidades vendidas por semana" format={(value) => `${number(value)} u.`} items={data.weeklyDemand.map((week) => ({ id: week.period, label: week.label.replace('Sem. ', '').slice(0, 5), value: week.units, note: `${week.label}: ${number(week.units)} u.${week.partial ? ' (semana parcial)' : ''}` }))} />
    </section>
    <section className="panel analytics-card"><DataTable caption="Cobertura por producto (menor cobertura primero)" rows={data.rows} columns={[
      ['product', 'Producto'],
      ['status', 'Estado', (row) => { const [tone, label] = STATUS[row.status] || ['neutral', row.status]; return <Badge tone={tone}>{label}</Badge>; }],
      ['stock', 'Stock', (row) => number(row.stock)], ['averageDailyDemand', 'Demanda/día (28 d)', (row) => number(row.averageDailyDemand, 2)],
      ['coverageDays', 'Cobertura (días)', (row) => number(row.coverageDays, 1)], ['estimatedStockout', 'Quiebre estimado', (row) => dateLabel(row.estimatedStockout)],
      ['reorderPoint', 'Punto de pedido', (row) => number(row.reorderPoint)], ['suggestedOrder', 'Sugerido', (row) => number(row.suggestedOrder)],
      ['nextExpiry', 'Próximo vencimiento', (row) => (row.nextExpiry ? `${dateLabel(row.nextExpiry)}${row.unitsAtRiskOfExpiry ? ` · ${row.unitsAtRiskOfExpiry} u. en riesgo` : ''}` : '—')],
    ]} /></section>
    <details className="analytics-limitations"><summary>Supuestos y limitaciones</summary><ul>{data.limitations.map((text) => <li key={text}>{text}</li>)}</ul></details>
  </>;
}

/** Panel de inteligencia comercial: cinco bloques sobre /api/reportes/:tipo con filtros comunes. */
export default function AnalyticsPanel({ api, canExport, onError }) {
  const [tab, setTab] = useState('resumen');
  const [filters, setFilters] = useState({ from: '', to: '', granularity: 'month', categoryId: '' });
  const [categories, setCategories] = useState([]);
  const [state, setState] = useState({ data: null, key: '', loading: false, refreshing: false, error: '', updatedAt: null });
  const sequence = useRef(0);

  const query = useCallback(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return params.toString();
  }, [filters]);

  const key = `${tab}?${query()}`;
  // Solo cuenta la respuesta más reciente; con la misma pestaña y filtros se conservan los datos mientras se recalcula.
  const load = useCallback(async () => {
    const id = ++sequence.current;
    setState((current) => (current.key === key && current.data
      ? { ...current, refreshing: true, error: '' }
      : { ...current, loading: true, error: '' }));
    try {
      const data = await api(`/reportes/${key}`);
      if (id !== sequence.current) return;
      setState({ data: data && Array.isArray(data.rows) ? data : null, key, loading: false, refreshing: false, error: '', updatedAt: new Date() });
    } catch (error) {
      if (id !== sequence.current) return;
      setState((current) => ({ ...current, loading: false, refreshing: false, error: error?.message || 'No se pudo generar el análisis.', data: current.key === key ? current.data : null }));
    }
  }, [api, key]);

  useEffect(() => { load(); }, [load]);
  // Nuevas ventas, stock o clientes recalculan el análisis visible sin perder la pestaña ni los filtros.
  useAutoRefresh(load, { topics: ['ventas', 'inventario', 'clientes', 'alertas'], interval: 120_000, staleMs: 60_000, lastLoadedAt: () => state.updatedAt?.getTime() || 0 });
  useEffect(() => {
    let active = true;
    Promise.resolve(api('/categorias')).then((rows) => { if (active && Array.isArray(rows)) setCategories(rows); }).catch(() => {});
    return () => { active = false; };
  }, [api]);

  const exportCsv = async () => {
    try {
      const { blob, filename } = await api(`/reportes/${tab}/export?${query()}`, { responseType: 'file' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) { onError?.(error.message); }
  };
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));
  const data = state.key === key ? state.data : null;
  const showGranularity = tab === 'temporal' || tab === 'categorias';

  return <section className="analytics" aria-label="Inteligencia comercial">
    <div className="panel analytics-header">
      <div className="panel-heading"><div><h3>Inteligencia comercial</h3><p>Todas las ventas registradas, en fechas comerciales de Lima, desde el 01/01/2025 hasta hoy. Las consultas no se guardan en el historial de reportes.</p></div></div>
      <div className="analytics-tabs" role="tablist">{ANALYTICS_TABS.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>
      <div className="analytics-filters">
        <label>Desde<input type="date" min="2025-01-01" value={filters.from} onChange={set('from')} /></label>
        <label>Hasta<input type="date" min="2025-01-01" value={filters.to} onChange={set('to')} /></label>
        {showGranularity && <label>Agrupar por<select value={filters.granularity} onChange={set('granularity')}>{GRANULARITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        {tab !== 'categorias' && <label>Categoría<select value={filters.categoryId} onChange={set('categoryId')}><option value="">Todas</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>}
        <Button variant="secondary" type="button" onClick={load} disabled={state.loading || state.refreshing}><RefreshCw className={state.refreshing ? 'spin' : ''} />{state.loading ? 'Calculando…' : state.refreshing ? 'Actualizando…' : 'Actualizar'}</Button>
        {state.updatedAt && <span className="data-freshness" role="status">Calculado a las {state.updatedAt.toLocaleTimeString('es-PE', { timeZone: 'America/Lima' })}</span>}
        {canExport && <Button variant="secondary" type="button" onClick={exportCsv} disabled={state.loading || !data}><Download />Descargar CSV</Button>}
      </div>
    </div>
    {state.error && <InlineMessage type="error">{state.error}</InlineMessage>}
    {state.loading && !data && <p className="analytics-empty">Calculando…</p>}
    {data && <div className="analytics-body" aria-busy={state.loading || state.refreshing}>
      {tab === 'resumen' && data.summary && <SummaryView data={data} />}
      {tab === 'temporal' && data.series && <TemporalView data={data} />}
      {tab === 'categorias' && data.summary && <CategoryView data={data} />}
      {tab === 'productos-analisis' && data.summary && <ProductView data={data} />}
      {tab === 'demanda-inventario' && data.summary && <DemandView data={data} />}
    </div>}
  </section>;
}
