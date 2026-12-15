import { Archive, BarChart3, ChevronDown, ChevronLeft, ChevronRight, Download, Settings, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, InlineMessage } from './ui.jsx';
import { dateTime, money } from '../utils/format.js';

// Tamaños de página permitidos (el backend rechaza cualquier otro).
export const PAGE_SIZES = [5, 10, 30];

export const REPORT_DEFINITIONS = [
  { type: 'ventas', name: 'Reporte de ventas', description: 'Transacciones, unidades y montos por fecha', Icon: BarChart3, dateFilters: true },
  { type: 'productos', name: 'Reporte de productos', description: 'Unidades y monto por producto', Icon: Archive, dateFilters: false },
  { type: 'inventario', name: 'Reporte de inventario', description: 'Stock, mínimos y valorización', Icon: Settings, dateFilters: false },
  { type: 'caja', name: 'Reporte de caja', description: 'Turnos, esperados y diferencias', Icon: ShieldCheck, dateFilters: true },
];

const COLUMN_LABELS = {
  date: 'Fecha', transactions: 'Transacciones', units: 'Unidades', total: 'Total', id: 'ID', product: 'Producto',
  category: 'Categoría', stock: 'Stock', minimumStock: 'Stock mínimo', price: 'Precio', value: 'Valorización',
  cashRegister: 'Caja', cashier: 'Cajero', openedAt: 'Apertura', closedAt: 'Cierre', initialAmount: 'Monto inicial',
  expectedAmount: 'Esperado', countedAmount: 'Contado', diferencia: 'Diferencia', cashPayments: 'Efectivo',
  cardPayments: 'Tarjeta', yapePayments: 'Yape', plinPayments: 'Plin', refunds: 'Devoluciones',
};
const MONEY_COLUMNS = new Set(['total', 'price', 'value', 'initialAmount', 'expectedAmount', 'countedAmount', 'diferencia',
  'cashPayments', 'cardPayments', 'yapePayments', 'plinPayments', 'refunds']);
const DATE_TIME_COLUMNS = new Set(['openedAt', 'closedAt']);

function formatCell(column, value) {
  if (value == null || value === '') return '—';
  if (MONEY_COLUMNS.has(column)) return money(Number(value));
  if (DATE_TIME_COLUMNS.has(column)) return dateTime(value);
  return String(value);
}

function emptyState() {
  return { filters: { from: '', to: '' }, page: 1, pageSize: PAGE_SIZES[0], data: null, error: '' };
}

/**
 * Los cuatro reportes base como acordeón exclusivo: un único estado `openType`
 * decide cuál está expandido. Cada reporte guarda su propia página, tamaño,
 * filtros y resultado, así que nunca se mezclan registros entre reportes.
 */
export default function ReportsAccordion({ api, canExport, onError }) {
  const [openType, setOpenType] = useState(null);
  const [states, setStates] = useState(() => Object.fromEntries(REPORT_DEFINITIONS.map(({ type }) => [type, emptyState()])));
  const [loading, setLoading] = useState('');

  const update = (type, patch) => setStates((current) => ({ ...current, [type]: { ...current[type], ...patch } }));

  const query = (filters, page, pageSize, history) => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (!history) params.set('historial', 'false');
    return params.toString();
  };

  // history=true solo al generar: cambiar de página o de tamaño no es una generación nueva.
  const load = async (type, { page, pageSize, filters, history }) => {
    setLoading(type);
    try {
      const data = await api(`/reportes/${type}?${query(filters, page, pageSize, history)}`);
      update(type, { data, page: data.pagination.page, pageSize: data.pagination.pageSize, filters, error: '' });
    } catch (error) {
      update(type, { error: error.message });
    } finally {
      setLoading('');
    }
  };

  const generate = (type) => {
    setOpenType(type);
    const state = states[type];
    return load(type, { page: 1, pageSize: state.pageSize, filters: state.filters, history: true });
  };

  const toggle = (type) => setOpenType((current) => (current === type ? null : type));

  const exportReport = async (type) => {
    const state = states[type];
    const params = new URLSearchParams();
    if (state.filters.from) params.set('from', state.filters.from);
    if (state.filters.to) params.set('to', state.filters.to);
    const suffix = params.toString() ? `?${params}` : '';
    setLoading(`export-${type}`);
    try {
      const { blob, filename } = await api(`/reportes/${type}/export${suffix}`, { responseType: 'file' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      onError?.(error.message);
    } finally {
      setLoading('');
    }
  };

  return <div className="report-accordion">{REPORT_DEFINITIONS.map(({ type, name, description, Icon, dateFilters }) => {
    const state = states[type];
    const open = openType === type;
    const busy = loading === type || loading === `export-${type}`;
    const pagination = state.data?.pagination;
    const columns = state.data?.rows?.length ? Object.keys(state.data.rows[0]) : [];
    const panelId = `reporte-${type}`;
    return <article className={`panel report-item${open ? ' open' : ''}`} key={type} data-report={type}>
      <header className="report-item-header">
        <button type="button" className="report-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => toggle(type)}>
          <span className="report-icon"><Icon /></span>
          <span className="report-title"><h3>{name}</h3><p>{description}</p></span>
          {pagination && <Badge>{pagination.total} registros</Badge>}
          <ChevronDown className="report-chevron" aria-hidden="true" />
        </button>
        <div className="report-actions">
          <Button disabled={busy} onClick={() => generate(type)}>{loading === type && !state.data ? 'Generando…' : 'Generar reporte'}</Button>
          {canExport && <Button variant="secondary" disabled={busy} onClick={() => exportReport(type)}><Download />{loading === `export-${type}` ? 'Exportando…' : 'Exportar CSV'}</Button>}
        </div>
      </header>
      {open && <div className="report-body" id={panelId}>
        {dateFilters && <div className="report-filters">
          <label>Desde<input type="date" value={state.filters.from} onChange={(event) => update(type, { filters: { ...state.filters, from: event.target.value } })} /></label>
          <label>Hasta<input type="date" value={state.filters.to} onChange={(event) => update(type, { filters: { ...state.filters, to: event.target.value } })} /></label>
          <Button variant="secondary" disabled={busy} onClick={() => generate(type)}>Aplicar filtros</Button>
        </div>}
        {state.error && <InlineMessage type="error">{state.error}</InlineMessage>}
        {!state.data && !state.error && <p className="report-hint">Genera el reporte para ver sus registros.</p>}
        {state.data && <>
          <p className="report-meta">Generado {dateTime(state.data.generatedAt)}{state.data.filters?.from || state.data.filters?.to ? ` · Filtro: ${state.data.filters.from || 'inicio'} a ${state.data.filters.to || 'hoy'}` : ''}</p>
          {pagination.total === 0 ? <p className="report-hint">No hay registros para los filtros seleccionados.</p> : <div className="table-scroll"><table>
            <thead><tr>{columns.map((column) => <th key={column}>{COLUMN_LABELS[column] || column}</th>)}</tr></thead>
            <tbody>{state.data.rows.map((row, index) => <tr key={`${pagination.page}-${index}`}>{columns.map((column) => <td key={column}>{formatCell(column, row[column])}</td>)}</tr>)}</tbody>
            {Object.keys(state.data.totals || {}).length > 0 && <tfoot><tr>{columns.map((column, index) => <td key={column}>{column in state.data.totals ? <strong>{formatCell(column, state.data.totals[column])}</strong> : index === 0 ? <strong>Totales</strong> : ''}</td>)}</tr></tfoot>}
          </table></div>}
          <div className="report-pagination">
            <label>Registros por página<select aria-label="Registros por página" value={pagination.pageSize} disabled={busy} onChange={(event) => load(type, { page: 1, pageSize: Number(event.target.value), filters: state.data.filters ? { from: state.data.filters.from || '', to: state.data.filters.to || '' } : state.filters, history: false })}>{PAGE_SIZES.map((size) => <option key={size} value={size}>{size} registros</option>)}</select></label>
            <span className="report-range">Mostrando {pagination.from}–{pagination.to} de {pagination.total} registros</span>
            <span className="report-page">Página {pagination.page} de {pagination.totalPages}</span>
            <div className="report-nav">
              <Button variant="secondary" disabled={busy || pagination.page <= 1} onClick={() => load(type, { page: pagination.page - 1, pageSize: pagination.pageSize, filters: { from: state.data.filters?.from || '', to: state.data.filters?.to || '' }, history: false })}><ChevronLeft />Anterior</Button>
              <Button variant="secondary" disabled={busy || pagination.page >= pagination.totalPages} onClick={() => load(type, { page: pagination.page + 1, pageSize: pagination.pageSize, filters: { from: state.data.filters?.from || '', to: state.data.filters?.to || '' }, history: false })}>Siguiente<ChevronRight /></Button>
            </div>
          </div>
        </>}
      </div>}
    </article>;
  })}</div>;
}
