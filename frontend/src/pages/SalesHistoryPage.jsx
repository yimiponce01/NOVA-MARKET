import { Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, InlineMessage, Modal, PageState } from '../components/ui.jsx';
import { useApi, useQuery } from '../hooks/useApi.js';
import { notifyDataChanged } from '../services/dataEvents.js';
import { dateTime, money } from '../utils/format.js';

const PAGE = 50;
const STATUS_TONE = { PAGADA: 'success', ANULADA: 'danger', EN_PROCESO: 'warning' };

// Errores tras los que el botón no debe volver a ofrecerse.
const FINAL_DELETION_ERRORS = new Set(['SALE_DELETION_EXPIRED', 'SALE_ALREADY_DELETED', 'SALE_NOT_DELETABLE', 'CASH_SHIFT_CLOSED', 'SALE_NOT_FOUND']);
const formatRemaining = (seconds) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  return [hours, minutes, secs]
    .map(value => String(value).padStart(2, '0'))
    .join(':');
};
/**
 * «Eliminar venta»: solo administrador y durante los 5 minutos posteriores a la
 * confirmación; el tiempo restante lo informa el backend (secondsLeft). Al llegar a 0, el botón desaparece.
 */

function SaleDeletion({ sale, onDeleted }) {
  const api = useApi();
  const deletion = sale.deletion;
  const [left, setLeft] = useState(
    () => Math.max(0, Number(deletion?.secondsLeft) || 0)
  );
  const [endsAt] = useState(
    () => Date.now() + Math.max(0, Number(deletion?.secondsLeft) || 0) * 1000
  );
  const [closed, setClosed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

 const active =
  Boolean(deletion?.allowed) &&
  left > 0 &&
  !closed;

  useEffect(() => {
    if (!active) return undefined;

    const timer = setInterval(() => {
      const next = Math.max(
        0,
        Math.ceil((endsAt - Date.now()) / 1000)
      );

      setLeft(next);

      if (next === 0) {
        setClosed(true);
        setConfirming(false);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [active, endsAt]);

 if (!deletion) return null;

  if (!active) {
    return error ? <InlineMessage type="error">{error}</InlineMessage> : null;
  }

  const remove = async () => {
    if (busy) return;

    setBusy(true);
    setError('');

    try {
      const result = await api(`/ventas/historial/${sale.id}`, {
        method: 'DELETE'
      });

      onDeleted(result);
    } catch (failure) {
      setError(failure.message || 'No se pudo eliminar la venta.');
      setConfirming(false);

      if (FINAL_DELETION_ERRORS.has(failure.code)) {
        setClosed(true);
      }

      setBusy(false);
    }
  };

  return (
    <section className="sale-deletion" aria-label="Eliminar venta">
      <div className="sale-deletion-head">
        <span>
          Puedes eliminar esta venta durante{' '}
          <strong
            className="sale-deletion-timer"
            role="timer"
            aria-live="off"
            aria-label={`Tiempo restante ${formatRemaining(left)}`}
          >
            {formatRemaining(left)}
          </strong>
        </span>

        {!confirming && (
          <Button
            variant="danger-ghost"
            onClick={() => setConfirming(true)}
          >
            <Trash2 /> Eliminar venta
          </Button>
        )}
      </div>

      {error && <InlineMessage type="error">{error}</InlineMessage>}

      {confirming && (
        <div
          className="sale-deletion-confirm"
          role="alertdialog"
          aria-label="Confirmar eliminación"
        >
          <p>
            <strong>
              ¿Eliminar la venta V-{sale.id} por {money(sale.total)}?
            </strong>{' '}
            Dejará de aparecer en el historial, en las estadísticas y en las
            compras del cliente, y el stock vendido vuelve al inventario.
            El comprobante y el pago se conservan anulados para la trazabilidad
            contable. No se puede deshacer.
          </p>

          <div className="modal-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Cancelar
            </Button>

            <Button
              variant="danger"
              disabled={busy}
              onClick={remove}
            >
              {busy ? 'Eliminando…' : 'Sí, eliminar venta'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}


function SaleDetail({ sale, onDeleted }) {
  return <div className="customer-detail">
    <SaleDeletion key={sale.id} sale={sale} onDeleted={onDeleted} />
    {sale.demo && <InlineMessage type="info">Venta del lote DEMO: dato ficticio de demostración, no es una venta real.</InlineMessage>}
    <dl className="detail-list"><div><dt>Fecha (Lima)</dt><dd>{dateTime(sale.date)}</dd></div><div><dt>Cliente</dt><dd>{sale.customer ? `${sale.customer.name}${sale.customer.dni ? ` · DNI ${sale.customer.dni}` : ''}` : 'Cliente general'}</dd></div><div><dt>Cajero / caja</dt><dd>{sale.cashier} · {sale.cashRegister}</dd></div><div><dt>Estado</dt><dd>{sale.status}</dd></div><div><dt>Comprobante</dt><dd>{sale.receipt ? `${sale.receipt.type} ${sale.receipt.serie}-${sale.receipt.numero}` : '—'}</dd></div><div><dt>Op. gravada / IGV</dt><dd>{money(sale.taxable)} / {money(sale.tax)}</dd></div></dl>
    <div className="table-scroll"><table className="analytics-table"><caption>Detalle</caption><thead><tr><th>Producto</th><th>Cantidad</th><th>Precio</th><th>Subtotal</th></tr></thead>
      <tbody>{sale.items.map((item) => <tr key={item.id}><td>{item.nombre} <small className="mono">{item.code}</small></td><td>{item.quantity}</td><td>{money(item.price)}</td><td>{money(item.subtotal)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={3}>Total</th><th>{money(sale.total)}</th></tr></tfoot></table></div>
    <div className="table-scroll"><table className="analytics-table"><caption>Pagos</caption><thead><tr><th>Método</th><th>Monto</th><th>Recibido</th><th>Estado</th></tr></thead>
      <tbody>{sale.payments.length ? sale.payments.map((payment) => <tr key={payment.id}><td>{payment.method}</td><td>{money(payment.monto)}</td><td>{payment.receivedAmount ? money(payment.receivedAmount) : '—'}</td><td>{payment.status}</td></tr>) : <tr><td colSpan={4}>Sin pagos.</td></tr>}</tbody></table></div>
  </div>;
}

export default function SalesHistoryPage() {
  const api = useApi();
  const [searchParams] = useSearchParams();
  const customerId = searchParams.get('cliente') || '';
  const [filters, setFilters] = useState({ q: '', from: '', to: '', status: '', dataset: searchParams.get('dataset') || 'real' });
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (customerId) params.set('customerId', customerId);
  const list = useQuery(`/ventas/historial?${params}`, [], { topics: ['ventas'], refreshOnFocus: true });
  const data = list.data;
  const set = (key) => (event) => { setFilters({ ...filters, [key]: event.target.value }); setPage(0); };
  const open = async (id) => {
    setError(''); setNotice('');
    try { setDetail(await api(`/ventas/historial/${id}`)); } catch (failure) { setError(failure.message); }
  };
  const customerName = data?.rows?.[0]?.customer?.name;
  const deleted = (result) => {
    setDetail(null);
    setNotice(`Venta V-${result.id} eliminada. El stock vendido volvió al inventario; el comprobante y el pago se conservan anulados.`);
    // Historial, panel, reportes, caja, clientes y alertas se vuelven a consultar.
    notifyDataChanged('ventas', 'inventario', 'caja', 'clientes', 'alertas');
    list.reload();
  };

  return <div className="page-stack"><section className="section-heading"><div><span className="eyebrow">CAJA · VENTAS</span><h2>Historial de ventas</h2><p>Ventas registradas en PostgreSQL con su detalle, pagos y comprobante. El cajero ve las ventas que registró.</p></div></section>
    {customerId && <InlineMessage type="info">Mostrando las ventas del cliente {customerName || `#${customerId}`}.</InlineMessage>}
    {error && <InlineMessage type="error">{error}</InlineMessage>}
    {notice && <InlineMessage type="success">{notice}</InlineMessage>}
    <section className="panel">
      <div className="filter-row sales-filters">
        <div className="input-icon grow"><Search /><input value={filters.q} onChange={set('q')} placeholder="N.º de venta, cliente, DNI o comprobante" aria-label="Buscar venta" /></div>
        <label>Desde<input type="date" value={filters.from} onChange={set('from')} /></label>
        <label>Hasta<input type="date" value={filters.to} onChange={set('to')} /></label>
        <label>Estado<select value={filters.status} onChange={set('status')}><option value="">Todos</option><option value="PAGADA">Pagada</option><option value="ANULADA">Anulada</option><option value="EN_PROCESO">En proceso</option></select></label>
        <label>Datos<select value={filters.dataset} onChange={set('dataset')}><option value="real">Reales</option><option value="demo">DEMO</option><option value="all">Reales + DEMO</option></select></label>
      </div>
      {data && <div className="sales-totals"><span>Ventas: <strong>{data.total}</strong></span><span>Pagadas: <strong>{data.paid}</strong></span><span>Importe pagado: <strong>{money(data.amount)}</strong></span>{data.dataset !== 'real' && <Badge tone="warning">{data.dataset === 'demo' ? 'Datos DEMO' : 'Incluye datos DEMO'}</Badge>}</div>}
      <PageState loading={list.loading} error={list.error} empty={!data?.rows?.length} emptyTitle="Sin ventas" emptyMessage="No hay ventas para los filtros elegidos." onRetry={list.reload}>
        <div className="table-scroll"><table><thead><tr><th>Venta</th><th>Fecha (Lima)</th><th>Cliente</th><th>Cajero</th><th>Ítems</th><th>Total</th><th>Pago</th><th>Comprobante</th><th>Estado</th><th /></tr></thead>
          <tbody>{data?.rows?.map((row) => <tr key={row.id}><td className="mono"><strong>V-{row.id}</strong> {row.demo && <Badge tone="warning">DEMO</Badge>}</td><td>{dateTime(row.date)}</td><td>{row.customer ? row.customer.name : 'Cliente general'}</td><td>{row.cashier}</td><td>{row.items} ({row.units} u.)</td><td><strong>{money(row.total)}</strong></td><td>{row.paymentMethods || '—'}</td><td className="mono">{row.receipt ? `${row.receipt.serie}-${row.receipt.numero}` : '—'}</td><td><Badge tone={STATUS_TONE[row.status] || 'neutral'}>{row.status}</Badge></td><td><Button variant="small" onClick={() => open(row.id)}>Ver detalle</Button></td></tr>)}</tbody></table></div>
        {data && data.total > PAGE && <div className="pager"><span>{data.total} ventas</span><Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><span>Página {page + 1} de {Math.ceil(data.total / PAGE)}</span><Button variant="secondary" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Siguiente</Button></div>}
      </PageState>
    </section>
    {detail && <Modal title={`Venta V-${detail.id}`} subtitle="Detalle registrado en PostgreSQL" onClose={() => setDetail(null)} wide><SaleDetail sale={detail} onDeleted={deleted} /></Modal>}
  </div>;
}
