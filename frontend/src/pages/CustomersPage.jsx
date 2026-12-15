import { Pencil, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, InlineMessage, Modal, PageState, Toast } from '../components/ui.jsx';
import { Meter } from '../components/analytics/Charts.jsx';
import { useApi, useQuery } from '../hooks/useApi.js';
import { dateOnly, dateTime, money } from '../utils/format.js';
import { notifyDataChanged } from '../services/dataEvents.js';

const PAGE = 25;
const EMPTY_FORM = { name: '', surname: '', dni: '', ruc: '', phone: '', email: '', address: '', birthDate: '', status: 'ACTIVO', consent: false };

function DemoBadge({ demo }) {
  return demo ? <Badge tone="warning">DEMO</Badge> : null;
}

// Ajuste ficticio incluido en el contador anual: siempre visible junto al total.
function DemoAdjustment({ stats }) {
  if (!stats.yearDemoAdjustment) return null;
  return <Badge tone="warning">{stats.yearRegisteredPurchases} reales + {stats.yearDemoAdjustment} DEMO</Badge>;
}

function CustomerForm({ initial, onCancel, onSave, busy }) {
  const [form, setForm] = useState(initial || EMPTY_FORM);
  const editing = Boolean(initial?.id);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value });
  const digits = (key, max) => (event) => setForm({ ...form, [key]: event.target.value.replace(/\D/g, '').slice(0, max) });
  const submit = (event) => {
    event.preventDefault();
    const body = Object.fromEntries(Object.entries(form).filter(([key]) => key !== 'id' && (editing ? key !== 'consent' : key !== 'status')));
    onSave(body);
  };
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-grid two">
      <label>Nombres<input required minLength={2} maxLength={100} value={form.name} onChange={set('name')} /></label>
      <label>Apellidos<input maxLength={60} value={form.surname || ''} onChange={set('surname')} /></label>
      <label>DNI (8 dígitos)<input inputMode="numeric" value={form.dni || ''} onChange={digits('dni', 8)} pattern="\d{8}" /></label>
      <label>RUC (11 dígitos)<input inputMode="numeric" value={form.ruc || ''} onChange={digits('ruc', 11)} pattern="\d{11}" /></label>
      <label>Teléfono<input maxLength={15} value={form.phone || ''} onChange={set('phone')} /></label>
      <label>Correo<input type="email" maxLength={100} value={form.email || ''} onChange={set('email')} /></label>
      <label>Dirección<input maxLength={150} value={form.address || ''} onChange={set('address')} /></label>
      <label>Fecha de nacimiento<input type="date" value={form.birthDate || ''} onChange={set('birthDate')} /></label>
      {editing && <label>Estado<select value={form.status} onChange={set('status')}><option value="ACTIVO">Activo</option><option value="INACTIVO">Inactivo</option></select></label>}
    </div>
    {!editing && <label className="consent-check"><input type="checkbox" checked={form.consent} onChange={set('consent')} /><span>El cliente autoriza guardar estos datos en NOVA MARKET para identificarlo en sus compras.</span></label>}
    <div className="modal-actions"><Button type="button" variant="secondary" onClick={onCancel}>Cancelar</Button><Button disabled={busy || (!editing && !form.consent)}>{busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Registrar cliente'}</Button></div>
  </form>;
}

function CustomerDetail({ id, api, onEdit }) {
  const [detail, setDetail] = useState(null);
  const [year, setYear] = useState('');
  const [page, setPage] = useState(0);
  const [purchases, setPurchases] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api(`/clientes/${id}`).then((data) => { if (active) setDetail(data); }).catch((failure) => active && setError(failure.message));
    return () => { active = false; };
  }, [api, id]);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
    if (year) params.set('year', year);
    api(`/clientes/${id}/compras?${params}`).then((data) => { if (active) setPurchases(data); }).catch((failure) => active && setError(failure.message));
    return () => { active = false; };
  }, [api, id, year, page]);
  if (error) return <InlineMessage type="error">{error}</InlineMessage>;
  if (!detail) return <p className="analytics-empty">Cargando ficha…</p>;
  const s = detail.stats;
  return <div className="customer-detail">
    {detail.demo && <InlineMessage type="info">Cliente ficticio del lote DEMO: sus compras son datos de demostración, no ventas reales. Es de solo lectura.</InlineMessage>}
    <div className="analytics-stats">
      <div className="analytics-stat"><span>Compras totales</span><strong>{s.purchases}</strong><small>Ventas pagadas, todos los años</small></div>
      <div className="analytics-stat"><span>Importe acumulado</span><strong>{money(s.amount)}</strong><small>Ticket promedio {detail.averageTicket === null ? '—' : money(detail.averageTicket)}</small></div>
      <div className="analytics-stat"><span>Última compra</span><strong className="small-strong">{s.lastPurchase ? dateTime(s.lastPurchase) : '—'}</strong><small>Primera: {s.firstPurchase ? dateTime(s.firstPurchase) : '—'}</small></div>
      <div className="analytics-stat"><span>Contador {detail.loyalty.year}</span><strong>{detail.loyalty.purchases}/{detail.loyalty.goal}</strong><Meter value={detail.loyalty.purchases} max={detail.loyalty.goal} label={`${detail.loyalty.purchases} de ${detail.loyalty.goal} compras en ${detail.loyalty.year}`} /><DemoAdjustment stats={s} /><small>Se reinicia cada 1 de enero; el historial se conserva.</small></div>
    </div>
    {s.yearDemoAdjustment > 0 && <InlineMessage type="info">El contador {detail.loyalty.year} incluye {s.yearDemoAdjustment} compras ficticias de demostración. No son ventas: los totales, los importes y el historial muestran solo las registradas.</InlineMessage>}
    <dl className="detail-list"><div><dt>DNI</dt><dd>{detail.dni || '—'}</dd></div><div><dt>RUC</dt><dd>{detail.ruc || '—'}</dd></div><div><dt>Nacimiento</dt><dd>{detail.birthDate ? dateOnly(detail.birthDate) : '—'}</dd></div><div><dt>Teléfono</dt><dd>{detail.phone || '—'}</dd></div><div><dt>Correo</dt><dd>{detail.email || '—'}</dd></div><div><dt>Estado</dt><dd>{detail.status}</dd></div></dl>
    {!detail.demo && <Button variant="secondary" onClick={() => onEdit(detail)}><Pencil />Editar datos</Button>}
    <div className="table-scroll"><table className="analytics-table"><caption>Compras por año</caption><thead><tr><th>Año</th><th>Compras</th><th>Importe</th><th>Reales / DEMO</th></tr></thead>
      <tbody>{detail.years.map((entry) => <tr key={entry.year}><td>{entry.year}{entry.year === detail.loyalty.year && <> <Badge tone="info">Año en curso</Badge></>}</td><td>{entry.purchases}</td><td>{money(entry.amount)}</td><td>{entry.realPurchases} / {entry.demoPurchases}</td></tr>)}</tbody></table></div>
    <div className="filter-row">
      <label>Historial<select value={year} onChange={(event) => { setYear(event.target.value); setPage(0); }}><option value="">Todos los años</option>{detail.years.map((entry) => <option key={entry.year} value={entry.year}>{entry.year}</option>)}</select></label>
      {purchases && <span className="muted-note">{purchases.total} ventas · {purchases.paid} pagadas · {money(purchases.amount)}</span>}
      <Link className="btn btn-secondary" to={`/historial-ventas?cliente=${detail.id}&dataset=${detail.demo ? 'demo' : 'all'}`}>Abrir en historial de ventas</Link>
    </div>
    {purchases && <div className="table-scroll"><table className="analytics-table"><caption>Compras del cliente</caption><thead><tr><th>Venta</th><th>Fecha (Lima)</th><th>Ítems</th><th>Total</th><th>Pago</th><th>Comprobante</th><th>Estado</th></tr></thead>
      <tbody>{purchases.rows.length ? purchases.rows.map((row) => <tr key={row.id}><td className="mono">V-{row.id} <DemoBadge demo={row.demo} /></td><td>{dateTime(row.date)}</td><td>{row.items} ({row.units} u.)</td><td><strong>{money(row.total)}</strong></td><td>{row.paymentMethods || '—'}</td><td className="mono">{row.receipt ? `${row.receipt.serie}-${row.receipt.numero}` : '—'}</td><td><Badge tone={row.status === 'PAGADA' ? 'success' : 'neutral'}>{row.status}</Badge></td></tr>)
        : <tr><td colSpan={7}>Sin compras en el periodo.</td></tr>}</tbody></table></div>}
    {purchases && purchases.total > PAGE && <div className="pager"><Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><span>Página {page + 1} de {Math.ceil(purchases.total / PAGE)}</span><Button variant="secondary" disabled={(page + 1) * PAGE >= purchases.total} onClick={() => setPage(page + 1)}>Siguiente</Button></div>}
  </div>;
}

export default function CustomersPage() {
  const api = useApi();
  const [q, setQ] = useState('');
  const [dataset, setDataset] = useState('all');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ dataset, sort, limit: String(PAGE), offset: String(page * PAGE) });
  if (q.trim()) params.set('q', q.trim());
  const list = useQuery(`/clientes?${params}`, [], { topics: ['clientes', 'ventas'], refreshOnFocus: true });
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [detailKey, setDetailKey] = useState(0);
  const [toast, setToast] = useState({ message: '', type: 'success' });
  const notify = (message, type = 'success') => { setToast({ message, type }); window.setTimeout(() => setToast({ message: '', type: 'success' }), 3000); };
  const data = list.data;

  const save = async (body) => {
    setBusy(true);
    try {
      const saved = form.id
        ? await api(`/clientes/${form.id}`, { method: 'PUT', body })
        : await api('/clientes', { method: 'POST', body });
      setForm(null);
      notifyDataChanged('clientes');
      notify(form.id ? 'Cliente actualizado.' : 'Cliente registrado.');
      await list.reload();
      setSelected(saved.id);
      setDetailKey((key) => key + 1);
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const edit = (detail) => setForm({ id: detail.id, name: detail.name, surname: detail.surname || '', dni: detail.dni || '', ruc: detail.ruc || '', phone: detail.phone || '', email: detail.email || '', address: detail.address || '', birthDate: detail.birthDate || '', status: detail.status });

  return <div className="page-stack"><section className="section-heading"><div><span className="eyebrow">CAJA · CLIENTES</span><h2>Clientes</h2><p>Registro, historial de compras y contador anual, calculados desde las ventas pagadas en PostgreSQL.</p></div><Button onClick={() => setForm({ ...EMPTY_FORM })}><Plus />Registrar cliente</Button></section>
    <section className="panel">
      <div className="filter-row">
        <div className="input-icon grow"><Search /><input value={q} onChange={(event) => { setQ(event.target.value); setPage(0); }} placeholder="Buscar por nombre, DNI o RUC" aria-label="Buscar cliente" /></div>
        <select aria-label="Conjunto de clientes" value={dataset} onChange={(event) => { setDataset(event.target.value); setPage(0); }}><option value="all">Todos</option><option value="real">Solo reales</option><option value="demo">Solo DEMO</option></select>
        <select aria-label="Ordenar" value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}><option value="name">Nombre</option><option value="purchases">Más compras</option><option value="amount">Mayor importe</option><option value="recent">Compra más reciente</option><option value="year">Más compras en el año</option></select>
      </div>
      <PageState loading={list.loading} error={list.error} empty={!data?.rows?.length} emptyTitle="Sin clientes" emptyMessage="Registra un cliente o identifícalo por DNI en el punto de venta." onRetry={list.reload}>
        <div className="table-scroll"><table><thead><tr><th>Cliente</th><th>DNI / RUC</th><th>Compras</th><th>Importe acumulado</th><th>Última compra</th><th>Compras {data?.year}</th><th /></tr></thead>
          <tbody>{data?.rows?.map((row) => <tr key={row.id}><td><strong>{row.fullName}</strong> <DemoBadge demo={row.demo} />{row.status !== 'ACTIVO' && <> <Badge tone="neutral">{row.status}</Badge></>}</td><td className="mono">{row.dni || row.ruc || '—'}</td><td>{row.stats.purchases}</td><td><strong>{money(row.stats.amount)}</strong></td><td>{row.stats.lastPurchase ? dateTime(row.stats.lastPurchase) : '—'}</td><td><span className="loyalty-cell"><Meter value={row.stats.yearPurchases} max={data.goal} label={`${row.stats.yearPurchases} de ${data.goal}`} /><b>{row.stats.yearPurchases}/{data.goal}</b></span><DemoAdjustment stats={row.stats} /></td><td><Button variant="small" onClick={() => setSelected(row.id)}>Ver ficha</Button></td></tr>)}</tbody></table></div>
        {data && <div className="pager"><span>{data.total} clientes</span>{data.total > PAGE && <><Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><span>Página {page + 1} de {Math.ceil(data.total / PAGE)}</span><Button variant="secondary" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Siguiente</Button></>}</div>}
      </PageState>
    </section>
    {selected && !form && <Modal title="Ficha del cliente" subtitle={data?.rows?.find((row) => row.id === selected)?.fullName || `Cliente ${selected}`} onClose={() => setSelected(null)} wide><CustomerDetail key={`${selected}-${detailKey}`} id={selected} api={api} onEdit={edit} /></Modal>}
    {form && <Modal title={form.id ? 'Editar cliente' : 'Registrar cliente'} subtitle="Datos usados para identificar al cliente en sus compras" onClose={() => setForm(null)}><CustomerForm initial={form} busy={busy} onCancel={() => setForm(null)} onSave={save} /></Modal>}
    <Toast {...toast} />
  </div>;
}
