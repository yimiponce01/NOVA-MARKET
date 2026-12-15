import { AlertTriangle, Check, Minus, Plus, Search, ShoppingCart, Trash2, WalletCards } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, InlineMessage, Modal, PageState, Toast } from '../components/ui.jsx';
import ReceiptPrintAnimation, { playReceiptPrintSound } from '../components/ReceiptPrintAnimation.jsx';
import { useAuth } from '../context/useAuth.js';
import { useAmbientMusicHold } from '../context/useAmbientMusic.js';
import { useApi } from '../hooks/useApi.js';
import { money } from '../utils/format.js';
import BirthdayCelebration from '../components/BirthdayCelebration.jsx';
import LoyaltyCelebration from '../components/LoyaltyCelebration.jsx';
import SaleSuccessCelebration, { playSaleChime, primeSaleAudio } from '../components/SaleSuccessCelebration.jsx';
import { notifyDataChanged } from '../services/dataEvents.js';

const prefersReducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ACTIVE_SALE_KEY = 'nova-market-pos-active-sale';
const PENDING_CREATION_KEY = 'nova-market-pos-pending-creation';
const pendingCreationKeyFor = (userId) => `${PENDING_CREATION_KEY}-${userId}`;
const paymentKeyFor = (saleId) => `nova-market-pos-payment-${saleId}`;
// Comprobantes ya animados: evita repetir la animación al recuperar la misma venta tras recargar.
const ANIMATED_RECEIPTS_KEY = 'nova-market-pos-animated-receipts';
const ANIMATED_RECEIPTS_LIMIT = 50;

export default function PosPage() {
  const api = useApi();
  const { session } = useAuth();
  const actorId = session?.user?.id_usuario;
  const [cash, setCash] = useState({ loading: true, data: null, error: '' });
  const [products, setProducts] = useState([]);
  const [query, setQuery] = useState('');
  const [sale, setSale] = useState(null);
  const [payment, setPayment] = useState(false);
  const [refund, setRefund] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [received, setReceived] = useState('');
  const [receiptType, setReceiptType] = useState('BOLETA');
  const [client, setClient] = useState({ name: '', dni: '', ruc: '' });
  const [clientConsent, setClientConsent] = useState(false);
  // Cliente identificado por DNI en el POS; se asocia a la venta al confirmarla si el DNI no cambió.
  const [identified, setIdentified] = useState(null);
  const [busy, setBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [toast, setToast] = useState({ message: '', type: 'success' });
  const [lookupDni, setLookupDni] = useState('');
  const [lookupConsent, setLookupConsent] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [customerMessage, setCustomerMessage] = useState('');
  const [birthdayName, setBirthdayName] = useState('');
  // Celebración de fidelidad: { name, purchases, milestone }. Nunca coincide con la de cumpleaños.
  const [loyaltyCelebration, setLoyaltyCelebration] = useState(null);
  // Animación de comprobante generado: { receipt, total, key }. Solo una vez por comprobante.
  const [receiptPrint, setReceiptPrint] = useState(null);
  const animatedReceiptIds = useRef(new Set());
  // Celebración de venta completada: { receiptType, receiptNumber, total }. Se abre con el comprobante
  // devuelto por la API al cobrar en el POS (no al recuperar una venta al cargar la página).
  const [saleCelebration, setSaleCelebration] = useState(null);
  const saleAudioCtxRef = useRef(null);
  const soundedReceiptKeys = useRef(new Set());

  const count = (value) => new Intl.NumberFormat('es-PE').format(value);

  const notify = (message, type = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => setToast({ message: '', type }), 3000);
  };

  const saveSale = (value) => {
    setSale(value);
    if (value) localStorage.setItem(ACTIVE_SALE_KEY, String(value.id));
  };

  const clearSale = (saleId) => {
    localStorage.removeItem(ACTIVE_SALE_KEY);
    if (saleId != null) localStorage.removeItem(paymentKeyFor(saleId));
    setSale(null);
    setPayment(false);
  };

  // Solo se llama con un comprobante ya devuelto por la API; nunca bloquea ni altera la venta.
  const showReceiptPrint = (receipt, total, { celebrate = false } = {}) => {
    const receiptId = receipt?.id ?? receipt?.id_comprobante;
    const series = receipt?.serie || receipt?.series;
    const number = receipt?.numero || receipt?.number;
    const key = receiptId != null ? String(receiptId) : (series && number ? `${receipt?.type || receipt?.tipo}:${series}-${number}` : '');
    if (!key || animatedReceiptIds.current.has(key)) return;
    animatedReceiptIds.current.add(key);
    try {
      const stored = JSON.parse(localStorage.getItem(ANIMATED_RECEIPTS_KEY) || '[]');
      const animated = Array.isArray(stored) ? stored : [];
      if (animated.includes(key)) return;
      localStorage.setItem(ANIMATED_RECEIPTS_KEY, JSON.stringify([...animated, key].slice(-ANIMATED_RECEIPTS_LIMIT)));
    } catch {
      // Sin almacenamiento disponible, el registro en memoria sigue evitando repeticiones.
    }
    setReceiptPrint({ receipt, total, key });
    if (celebrate) {
      setSaleCelebration({ receiptType: receipt.type || receipt.tipo || 'BOLETA', receiptNumber: `${series}-${number}`, total: Number(total) });
      if (!prefersReducedMotion()) void playSaleChime(saleAudioCtxRef);
    }
  };

  // Una sola capa a pantalla completa a la vez: cumpleaños > venta completada > fidelidad. La tarjeta de
  // impresión del comprobante aparece al cerrarse esas capas y su sonido suena entonces, una vez por
  // comprobante, para no solaparse con el timbre de la venta ni con la música de fidelidad.
  const receiptVisible = Boolean(receiptPrint) && !birthdayName && !saleCelebration && !loyaltyCelebration;
  // La música ambiental se pausa mientras haya una celebración con sonido propio.
  useAmbientMusicHold(Boolean(birthdayName || saleCelebration || loyaltyCelebration));
  useEffect(() => {
    if (!receiptVisible || soundedReceiptKeys.current.has(receiptPrint.key)) return;
    soundedReceiptKeys.current.add(receiptPrint.key);
    playReceiptPrintSound();
  }, [receiptVisible, receiptPrint]);

  const load = async () => {
    setCash({ loading: true, data: null, error: '' });
    try {
      const [cashState, catalog] = await Promise.all([api('/caja/estado'), api('/productos')]);
      setCash({ loading: false, data: cashState, error: '' });
      setProducts(catalog);
      const savedSaleId = localStorage.getItem(ACTIVE_SALE_KEY);
      if (!savedSaleId) {
        const pendingStorageKey = pendingCreationKeyFor(actorId);
        const pendingRaw = localStorage.getItem(pendingStorageKey);
        if (pendingRaw) {
          try {
            const pending = JSON.parse(pendingRaw);
            if (pending?.actorId !== actorId || !pending?.idempotencyKey || !Number.isInteger(pending.cashRegisterId) || pending.cashRegisterId <= 0) {
              throw new Error('La solicitud de venta pendiente no es válida.');
            }
            const recoveredCreation = await api('/ventas', {
              method: 'POST',
              headers: { 'Idempotency-Key': pending.idempotencyKey },
              body: { cashRegisterId: pending.cashRegisterId },
            });
            setSale(recoveredCreation);
            localStorage.setItem(ACTIVE_SALE_KEY, String(recoveredCreation.id));
            localStorage.removeItem(pendingStorageKey);
          } catch {
            setRecoveryError('Hay una solicitud de venta sin respuesta confirmada. Reintenta la recuperación antes de iniciar otra.');
          }
        }
      }
      if (savedSaleId) {
        try {
          if (!/^\d+$/.test(savedSaleId) || Number(savedSaleId) <= 0) throw new Error('ID de venta local inválido.');
          const recovered = await api(`/ventas/${savedSaleId}`);
          // Sale ID is durable; discard a stale marker left between the two localStorage writes.
          localStorage.removeItem(pendingCreationKeyFor(actorId));
          if (recovered.receipt) {
            showReceiptPrint(recovered.receipt, recovered.total);
            clearSale(recovered.id);
            notify(`La venta ${recovered.id} ya está completada con comprobante ${recovered.receipt.serie}-${recovered.receipt.numero}.`);
          } else if (recovered.status === 'ANULADA') {
            clearSale(recovered.id);
            notify(`La venta ${recovered.id} estaba anulada.`, 'error');
          } else {
            saveSale(recovered);
            if (recovered.status === 'PAGADA') notify('La venta está pagada; falta emitir su comprobante.', 'error');
          }
          setRecoveryError('');
        } catch (error) {
          if (error.status === 404 || error.message === 'ID de venta local inválido.') {
            clearSale(savedSaleId);
            setRecoveryError('');
          } else {
            setRecoveryError(`No se pudo recuperar la venta ${savedSaleId}. Reintenta la consulta antes de iniciar otra venta.`);
          }
        }
      }
    } catch (error) { setCash({ loading: false, data: null, error: error.message }); }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => products.filter((product) =>
    product.name.toLowerCase().includes(query.toLowerCase()) || product.code.includes(query)).slice(0, 6), [products, query]);
  const hasClient = Boolean(client.name.trim() || client.dni.trim() || client.ruc.trim());
  const validDocument = receiptType === 'FACTURA'
    ? Boolean(client.name.trim().length >= 2 && /^\d{11}$/.test(client.ruc))
    : (!hasClient || client.name.trim().length >= 2) && (!client.dni || /^\d{8}$/.test(client.dni));

  const ensureSale = async () => {
    if (sale) return sale;
    if (recoveryError) throw new Error('Recupera la venta pendiente antes de iniciar otra.');
    if (!cash.data) throw new Error('Debes abrir la caja antes de iniciar una venta.');
    if (!actorId) throw new Error('No se pudo identificar al usuario autenticado para recuperar la venta.');
    const pendingStorageKey = pendingCreationKeyFor(actorId);
    let pending;
    try { pending = JSON.parse(localStorage.getItem(pendingStorageKey) || 'null'); } catch { pending = null; }
    if (!pending || pending.actorId !== actorId || !pending.idempotencyKey || !Number.isInteger(pending.cashRegisterId)) {
      pending = { actorId, idempotencyKey: crypto.randomUUID(), cashRegisterId: cash.data.cashRegisterId };
      localStorage.setItem(pendingStorageKey, JSON.stringify(pending));
    }
    const created = await api('/ventas', {
      method: 'POST',
      headers: { 'Idempotency-Key': pending.idempotencyKey },
      body: { cashRegisterId: pending.cashRegisterId },
    });
    saveSale(created);
    localStorage.removeItem(pendingStorageKey);
    return created;
  };

  const setItem = async (product, quantity) => {
    if (quantity < 1) return;
    setBusy(true);
    try {
      const current = await ensureSale();
      const updated = await api(`/ventas/${current.id}/items`, { method: 'POST', body: { productId: product.id, quantity } });
      saveSale(updated); setQuery(''); notify(`${product.name} actualizado.`);
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(false); }
  };

  const remove = async (item) => {
    try {
      const updated = await api(`/ventas/${sale.id}/items/${item.id}`, { method: 'DELETE' });
      saveSale(updated);
    } catch (error) { notify(error.message, 'error'); }
  };

  const cancel = async () => {
    if (!sale) return;
    try { await api(`/ventas/${sale.id}/anular`, { method: 'POST' }); clearSale(sale.id); notify('Venta anulada sin afectar inventario.'); notifyDataChanged('ventas'); }
    catch (error) { notify(error.message, 'error'); }
  };

  // Venta cobrada que no puede confirmarse (p. ej., otra venta se llevó el stock): se anula
  // devolviendo el efectivo; el backend registra la devolución y conserva el pago original.
  const refundSale = async (event) => {
    event.preventDefault();
    if (!sale || refundReason.trim().length < 3) return;
    setBusy(true);
    try {
      const result = await api(`/ventas/${sale.id}/devolucion`, { method: 'POST', body: { reason: refundReason.trim() } });
      clearSale(sale.id); setRefund(false); setRefundReason('');
      notify(`Venta ${result.id} anulada. Devuelve ${money(result.refundedAmount)} en efectivo al cliente.`);
      notifyDataChanged('ventas', 'caja');
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(false); }
  };

  const payAndConfirm = async () => {
    if (!validDocument) return;
    // Desbloquea el audio dentro del gesto del usuario para el timbre posterior a los await.
    if (!prefersReducedMotion()) primeSaleAudio(saleAudioCtxRef);
    setBusy(true);
    let loyaltyChecked = false; // una sola comprobación de fidelidad por cobro
    try {
      let current = sale;
      if (current.status === 'EN_PROCESO' && current.pending > 0.001) {
        const storageKey = paymentKeyFor(current.id);
        let idempotencyKey = localStorage.getItem(storageKey);
        if (!idempotencyKey) {
          idempotencyKey = crypto.randomUUID();
          localStorage.setItem(storageKey, idempotencyKey);
        }
        const amount = current.pending;
        await api(`/ventas/${current.id}/pagos`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { method: 'EFECTIVO', amount, receivedAmount: Number(received) },
        });
        current = await api(`/ventas/${current.id}`);
        saveSale(current);
      }
      if (current.status === 'EN_PROCESO') {
        const customerId = identified && identified.dni === client.dni ? identified.id : null;
        current = await api(`/ventas/${current.id}/confirmar`, customerId ? { method: 'POST', body: { customerId } } : { method: 'POST' });
        saveSale(current);
      }
      if (current.status !== 'PAGADA') throw new Error('La venta no quedó confirmada. Consulta su estado antes de continuar.');
      // Venta pagada: ventas, stock, caja, cliente y alertas cambiaron.
      notifyDataChanged('ventas', 'inventario', 'caja', 'clientes', 'alertas');
      const clientData = hasClient
        ? { name: client.name.trim(), consent: clientConsent, ...(receiptType === 'FACTURA' ? { ruc: client.ruc } : client.dni ? { dni: client.dni } : {}) }
        : null;
      const receipt = current.receipt || await api('/comprobantes', {
        method: 'POST', body: { saleId: current.id, type: receiptType, client: clientData },
      });
      const associatedDni = identified && identified.dni === client.dni ? identified.dni : null;
      showReceiptPrint(receipt, current.total, { celebrate: true });
      clearSale(current.id); setReceived(''); setReceiptType('BOLETA'); setClient({ name: '', dni: '', ruc: '' }); setClientConsent(false); setIdentified(null);
      const issuedType = receipt.type || receipt.tipo || receiptType;
      notify(`Venta confirmada. ${issuedType === 'FACTURA' ? 'Factura' : 'Boleta'} ${receipt.serie}-${receipt.numero} generada localmente.`);
      notifyDataChanged('ventas');
      // La venta pagada puede completar un nuevo hito de fidelidad. Se comprueba antes de recargar
      // el catálogo: un fallo de esa recarga no debe impedir la celebración.
      if (associatedDni) { loyaltyChecked = true; checkLoyaltyAfterSale(associatedDni); }
      const catalog = await api('/productos'); setProducts(catalog);
      setRecoveryError('');
    } catch (error) {
      try {
        const current = await api(`/ventas/${sale.id}`);
        saveSale(current);
      if (current.receipt) {
          const recoveredDni = identified && identified.dni === client.dni ? identified.dni : null;
          showReceiptPrint(current.receipt, current.total, { celebrate: true });
          // La respuesta se perdió, pero la venta quedó pagada: también puede completar un hito.
          if (recoveredDni && !loyaltyChecked) checkLoyaltyAfterSale(recoveredDni);
          clearSale(current.id);
          setReceived(''); setReceiptType('BOLETA'); setClient({ name: '', dni: '', ruc: '' }); setClientConsent(false); setIdentified(null);
          notify(`La venta ya estaba completada con comprobante ${current.receipt.serie}-${current.receipt.numero}.`);
          notifyDataChanged('ventas', 'inventario', 'caja', 'clientes', 'alertas');
          return;
        }
        if (current.status === 'PAGADA') setPayment(true);
      } catch {
        setRecoveryError(`No se pudo confirmar el estado de la venta ${sale.id}. Conservamos su identificador para reintentar la recuperación.`);
      }
      notify(error.message, 'error');
    }
    finally { setBusy(false); }
  };

  // Prioridad: 1) cumpleaños (solo su celebración), 2) hito de fidelidad, 3) cliente normal.
  // birthday/celebrated: cumpleaños de hoy y registro de la felicitación del día.
  // loyalty.celebrated: esta consulta registró un hito nuevo (el backend no lo hace el día del cumpleaños).
  const showCelebration = (result) => {
    if (result.birthday) {
      // La animación de cumpleaños solo se muestra una vez por cliente y día.
      if (result.celebrated) setBirthdayName(result.customer.name);
      return;
    }
    const loyalty = result.loyalty;
    if (loyalty?.celebrated && loyalty.milestone) {
      setLoyaltyCelebration({ name: result.customer.name, purchases: loyalty.purchases, registeredPurchases: loyalty.registeredPurchases, demoAdjustment: loyalty.demoAdjustment, milestone: loyalty.milestone });
    }
  };

  const loyaltyNote = (result) => {
    const loyalty = result.loyalty;
    if (!loyalty) return '';
    const demo = loyalty.demoAdjustment ? ` (${count(loyalty.registeredPurchases)} reales + ${count(loyalty.demoAdjustment)} DEMO)` : '';
    const purchases = ` Compras acumuladas: ${count(loyalty.purchases)}${demo}.`;
    if (result.birthday || loyalty.celebrated) return purchases;
    if (loyalty.milestone && loyalty.recognitionUnavailable) return `${purchases} Alcanzó el hito «${loyalty.milestone.title}»; su celebración se activará cuando se habilite el registro de reconocimientos.`;
    if (loyalty.milestone && loyalty.recognized) return `${purchases} ${loyalty.milestone.title}: reconocimiento ya entregado.`;
    if (!loyalty.milestone && loyalty.nextMilestone) return `${purchases} Faltan ${count(loyalty.nextMilestone.remaining)} para «${loyalty.nextMilestone.title}».`;
    return purchases;
  };

  const identifyCustomer = async () => {
    if (!/^\d{8}$/.test(lookupDni)) { setCustomerMessage('Ingresa un DNI válido de 8 dígitos.'); return; }
    setLookupBusy(true); setCustomerMessage('');
    try {
      const result = await api('/clientes/identificar', { method: 'POST', body: { dni: lookupDni, consent: lookupConsent } });
      if (result.customer) {
        setClient((current) => ({ ...current, name: result.customer.name, dni: result.customer.dni }));
        setIdentified(result.customer.id ? { id: result.customer.id, dni: result.customer.dni } : null);
        setClientConsent(true);
        setLookupConsent(false);
        const birthdayNote = result.birthday && !result.celebrated && !result.greetingError ? ' ¡Hoy es su cumpleaños! Ya fue felicitado hoy.' : '';
        setCustomerMessage(`Cliente identificado: ${result.customer.name}.${birthdayNote}${loyaltyNote(result)}${result.message ? ` ${result.message}` : ''}`);
        showCelebration(result);
      } else setCustomerMessage(result.message || 'No fue posible identificar al cliente. Puedes continuar la venta.');
    } catch (error) { setCustomerMessage(`${error.message} Puedes continuar la venta.`); }
    finally { setLookupBusy(false); }
  };

  // Tras una venta pagada con cliente: misma consulta, sin consentimiento (nunca llega a Scrall
  // para un cliente ya registrado). Solo puede lanzar la celebración de un hito nuevo.
  const checkLoyaltyAfterSale = async (dni) => {
    try {
      const result = await api('/clientes/identificar', { method: 'POST', body: { dni, consent: false } });
      if (result.customer && !result.birthday && result.loyalty?.celebrated && result.loyalty.milestone) showCelebration(result);
    } catch { /* la venta ya terminó: un fallo aquí no la afecta */ }
  };

  return <PageState loading={cash.loading} error={cash.error} onRetry={load}><div className="pos-layout">
    <section className="pos-main">
      {recoveryError && <InlineMessage type="error">{recoveryError}<Button variant="secondary" onClick={load}>Retry recovery</Button></InlineMessage>}
      {!cash.data && <InlineMessage type="error">La caja está cerrada. Abre un turno desde “Apertura / cierre” antes de vender.</InlineMessage>}
      <section className="panel product-search"><label>Buscar por código o nombre<div className="input-icon"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Escanea o escribe un producto" /></div></label>
        {query && <div className="search-results">{filtered.length ? filtered.map((product) => <button key={product.id} disabled={product.status === 'AGOTADO' || busy || Boolean(recoveryError) || sale?.paid > 0} onClick={() => setItem(product, 1)}><span><strong>{product.name}</strong><small>{product.code} · Stock {product.stock}</small></span><b>{money(product.price)}</b></button>) : <p>El producto no se encuentra registrado.</p>}</div>}
      </section>
      <section className="panel cart-panel">{sale?.status === 'EN_PROCESO' && sale.paid > 0 && <InlineMessage type="info">La venta tiene un pago aprobado. Confírmala; si no puede completarse (por ejemplo, sin stock), anúlala devolviendo el efectivo.<Button variant="small" disabled={busy} onClick={() => setRefund(true)}>Anular con devolución</Button></InlineMessage>}<div className="panel-heading"><div><h3>{sale?.status === 'PAGADA' ? 'Venta pagada' : 'Venta en curso'}</h3><p>{sale ? `Venta N.º ${sale.id}` : 'Agrega el primer producto para iniciar'}</p></div>{sale?.status === 'EN_PROCESO' && <Button variant="danger-ghost" disabled={busy || sale.paid > 0} onClick={cancel}><Trash2 />Cancelar venta</Button>}</div>
        <div className="table-scroll"><table><thead><tr><th>Producto</th><th>Código</th><th>Cantidad</th><th>P. unit.</th><th>Subtotal</th><th /></tr></thead><tbody>{sale?.items?.map((item) => {
          const product = products.find((entry) => entry.id === item.productId) || item;
          return <tr key={item.id}><td><strong>{item.nombre}</strong><small>{product.category}</small></td><td className="mono">{item.code}</td><td><div className="stepper"><button disabled={busy || sale.status !== 'EN_PROCESO' || sale.paid > 0} onClick={() => setItem(product, item.quantity - 1)}><Minus /></button><span>{item.quantity}</span><button disabled={busy || sale.status !== 'EN_PROCESO' || sale.paid > 0} onClick={() => setItem(product, item.quantity + 1)}><Plus /></button></div></td><td>{money(item.price)}</td><td><strong>{money(item.subtotal)}</strong></td><td>{sale.status === 'EN_PROCESO' && sale.paid <= 0 && <button className="icon-btn danger" disabled={busy} onClick={() => remove(item)}><Trash2 /></button>}</td></tr>;
        })}</tbody></table></div>
        {!sale?.items?.length && <div className="empty-state"><ShoppingCart /><h3>La venta está vacía</h3><p>Busca un producto para comenzar.</p></div>}
      </section>
    </section>
    <aside className="pos-summary"><section className="panel customer-panel"><h3>Cliente y cumpleaños</h3><p>Identifica al cliente sin cambiar el total ni confirmar la venta.</p><label>DNI del cliente<input inputMode="numeric" value={lookupDni} maxLength={8} onChange={(event) => setLookupDni(event.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="8 dígitos" /></label><label className="consent-check"><input type="checkbox" checked={lookupConsent} onChange={(event) => setLookupConsent(event.target.checked)} /><span>Autorizo consultar el DNI en Scrall y guardar nombre y fecha de nacimiento para identificar al cliente y celebrar su cumpleaños.</span></label><Button variant="secondary" disabled={lookupBusy || lookupDni.length !== 8} onClick={identifyCustomer}>{lookupBusy ? 'Consultando…' : 'Consultar cliente'}</Button>{customerMessage && <InlineMessage type="info">{customerMessage}</InlineMessage>}</section><section className="panel total-card"><div className="panel-heading"><div><h3>Resumen de venta</h3><p>IGV configurado: 18%</p></div>{sale && <Badge tone="info">V-{sale.id}</Badge>}</div><dl><div><dt>Ítems</dt><dd>{sale?.items?.reduce((sum, item) => sum + item.quantity, 0) || 0}</dd></div><div><dt>Op. gravada</dt><dd>{money(sale?.taxable)}</dd></div><div><dt>IGV</dt><dd>{money(sale?.tax)}</dd></div></dl><div className="grand-total"><span>{sale?.status === 'PAGADA' ? 'Total pagado' : 'Total a cobrar'}</span><strong>{money(sale?.total)}</strong></div>{sale?.status === 'EN_PROCESO' && <Button className="btn-full btn-large" disabled={!sale.items?.length || (!cash.data && sale.paid <= 0) || busy} onClick={() => { setReceived(String(sale.pending.toFixed(2))); setPayment(true); }}><WalletCards />{sale.paid > 0 ? 'Continuar pago' : 'Cobrar ahora'}</Button>}{sale?.status === 'PAGADA' && !sale.receipt && <Button className="btn-full btn-large" disabled={busy} onClick={() => setPayment(true)}>Emitir comprobante pendiente</Button>}{sale?.status === 'PAGADA' && sale.receipt && <InlineMessage type="success">Comprobante {sale.receipt.serie}-{sale.receipt.numero} emitido.</InlineMessage>}
      <InlineMessage type="info">Tarjeta, Yape y Plin permanecen deshabilitados hasta configurar una integración financiera real.</InlineMessage></section></aside>
    {payment && sale && <Modal title={sale.status === 'PAGADA' ? 'Emitir comprobante pendiente' : 'Procesar pago'} subtitle={`Venta N.º ${sale.id}`} onClose={() => setPayment(false)}>
      {sale.status === 'EN_PROCESO' && <><div className="payment-total"><span>Saldo pendiente</span><strong>{money(sale.pending)}</strong></div>
      <div className="method-grid"><button className="selected"><span>EFECTIVO</span><Check /></button><button disabled>TARJETA</button><button disabled>YAPE</button><button disabled>PLIN</button></div></>}
      <label>Tipo de comprobante<select value={receiptType} onChange={(event) => setReceiptType(event.target.value)}><option value="BOLETA">Boleta</option><option value="FACTURA">Factura</option></select></label>
      <label>{receiptType === 'FACTURA' ? 'Razón social' : 'Nombre del cliente (opcional)'}<input value={client.name} onChange={(event) => setClient({ ...client, name: event.target.value })} maxLength={100} /></label>
      {client.name.trim() && <label className="consent-check"><input type="checkbox" checked={clientConsent} onChange={(event) => setClientConsent(event.target.checked)} /><span>Autorizo guardar estos datos del cliente en NOVA MARKET.</span></label>}
      {receiptType === 'FACTURA'
        ? <label>RUC (11 dígitos)<input inputMode="numeric" value={client.ruc} onChange={(event) => setClient({ ...client, ruc: event.target.value.replace(/\D/g, '').slice(0, 11) })} /></label>
        : <label>DNI (opcional, 8 dígitos)<input inputMode="numeric" value={client.dni} onChange={(event) => setClient({ ...client, dni: event.target.value.replace(/\D/g, '').slice(0, 8) })} /></label>}
      {receiptType === 'FACTURA' && !validDocument && <InlineMessage type="error">La factura requiere razón social y RUC de 11 dígitos.</InlineMessage>}
      {receiptType === 'BOLETA' && client.dni && client.dni.length !== 8 && <InlineMessage type="error">El DNI debe tener 8 dígitos.</InlineMessage>}
      {sale.status === 'EN_PROCESO' && <><label>Monto recibido<div className="money-input"><span>S/</span><input type="number" min={sale.pending} step=".1" value={received} onChange={(event) => setReceived(event.target.value)} /></div></label>
      {Number(received) < sale.pending && <InlineMessage type="error">Falta {money(sale.pending - Number(received || 0))} para cubrir la venta.</InlineMessage>}
      <div className="payment-result"><span>Vuelto a entregar</span><strong>{money(Math.max(0, Number(received || 0) - sale.pending))}</strong></div></>}
      <div className="modal-actions"><Button variant="secondary" onClick={() => setPayment(false)}>Cerrar</Button><Button disabled={busy || (sale.status === 'EN_PROCESO' && Number(received) < sale.pending) || !validDocument} onClick={payAndConfirm}>{sale.status === 'PAGADA' ? 'Emitir comprobante' : 'Confirmar y emitir'} {receiptType === 'FACTURA' ? 'factura' : 'boleta'}</Button></div>
    </Modal>}
    {refund && sale && <Modal title="Anular con devolución" subtitle={`Venta N.º ${sale.id} · se devolverán ${money(sale.paid)} en efectivo`} onClose={() => setRefund(false)}>
      <form className="form-stack" onSubmit={refundSale}>
        <label>Motivo de la devolución<textarea required minLength={3} maxLength={150} value={refundReason} onChange={(event) => setRefundReason(event.target.value)} placeholder="Ej.: sin stock para completar la venta" /></label>
        <div className="modal-actions"><Button variant="secondary" type="button" onClick={() => setRefund(false)}>Volver</Button><Button variant="danger" disabled={busy || refundReason.trim().length < 3}>Anular y devolver</Button></div>
      </form>
    </Modal>}
    <Toast {...toast} />
    {birthdayName && <BirthdayCelebration name={birthdayName} onClose={() => setBirthdayName('')} />}
    {!birthdayName && saleCelebration && <SaleSuccessCelebration {...saleCelebration} onClose={() => setSaleCelebration(null)} />}
    {!birthdayName && !saleCelebration && loyaltyCelebration && <LoyaltyCelebration {...loyaltyCelebration} onClose={() => setLoyaltyCelebration(null)} />}
    {receiptVisible && <ReceiptPrintAnimation
      key={receiptPrint.key}
      receipt={receiptPrint.receipt}
      total={receiptPrint.total}
      onClose={() => setReceiptPrint(null)}
    />}
  </div></PageState>;
}
