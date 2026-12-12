import { useCallback, useEffect, useState } from 'react';
import AdminGuard from './AdminGuard';
import AdminNav from './AdminNav';
import { fetchAdminOrder, fetchOrderStatuses, setOrderStatus, receiptSignedUrl } from '../../lib/admin';
import { formatPrice } from '../../hooks/useProducts';
import { getPaymentMethod } from '../../config/store';
import { StatusBadge } from '../OrderPage';
import { labelStyle, inputStyle, primaryButton, alertStyle } from '../../components/ui/formStyles';

export default function AdminOrderDetail({ orderId, onNavigate }) {
  return (
    <AdminGuard onNavigate={onNavigate} next={`admin/order/${orderId}`}>
      <Detail key={orderId} orderId={orderId} onNavigate={onNavigate} />
    </AdminGuard>
  );
}

const fmt = (d) => new Date(d).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' });
const waLink = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits.length === 9 ? `51${digits}` : digits}`;
};

// Suggested next step for each status.
const NEXT = {
  pending_payment: 'confirmed',
  payment_uploaded: 'confirmed',
  confirmed: 'shipped',
  shipped: 'delivered',
};

function Detail({ orderId, onNavigate }) {
  const [order, setOrder] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [statuses, setStatuses] = useState([]);
  const [receipt, setReceipt] = useState(null);
  const [form, setForm] = useState({ status: '', note: '', tracking: '', adminNotes: '' });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    const o = await fetchAdminOrder(orderId);
    if (!o) { setNotFound(true); return; }
    setOrder(o);
    setForm({ status: o.order_statuses.code, note: '', tracking: o.tracking_number || '', adminNotes: o.admin_notes || '' });
    setReceipt(o.payment_receipt_url ? await receiptSignedUrl(o.payment_receipt_url) : null);
  }, [orderId]);

  useEffect(() => {
    load().catch((e) => setMsg({ type: 'error', text: e.message }));
    fetchOrderStatuses().then(setStatuses).catch(() => {});
  }, [load]);

  const save = async (statusOverride) => {
    const status = statusOverride || form.status;
    if (status === 'cancelled' && order.order_statuses.code !== 'cancelled'
      && !window.confirm(`¿Cancelar el pedido #${order.order_number}? El stock de sus productos volverá a la tienda.`)) return;
    setSaving(true);
    setMsg(null);
    try {
      await setOrderStatus(order.id, status, { note: form.note, tracking: form.tracking, adminNotes: form.adminNotes });
      await load();
      setMsg({ type: 'success', text: 'Pedido actualizado.' });
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setSaving(false);
    }
  };

  if (notFound) {
    return (
      <main className="admin-wrap">
        <AdminNav active="admin/orders" onNavigate={onNavigate} />
        <p>Pedido no encontrado.</p>
      </main>
    );
  }
  if (!order) return <main style={{ padding: '100px 20px', textAlign: 'center', color: '#8a7280' }}>Cargando pedido...</main>;

  const a = order.shipping_address || {};
  const method = getPaymentMethod(order.payment_method);
  const code = order.order_statuses.code;
  const nextCode = NEXT[code];
  const nextLabel = statuses.find((s) => s.code === nextCode)?.label;
  const itemsCost = order.order_items.every((i) => i.unit_cost !== null)
    ? order.order_items.reduce((s, i) => s + i.unit_cost * i.quantity, 0)
    : null;
  const profit = itemsCost !== null ? Number(order.subtotal) - itemsCost : null;
  const wa = waLink(a.phone);
  const isPdf = /\.pdf($|\?)/i.test(order.payment_receipt_url || '');

  return (
    <main className="page-enter admin-wrap" style={{ paddingBottom: 60 }}>
      <AdminNav active="admin/orders" onNavigate={onNavigate} />
      <a href="/admin/pedidos" onClick={(e) => { e.preventDefault(); onNavigate('admin/orders'); }} style={{ fontSize: 11, letterSpacing: '0.2em', color: '#8a5f73' }}>
        ← PEDIDOS
      </a>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', margin: '10px 0 26px' }}>
        <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 'clamp(34px, 5vw, 48px)', margin: 0 }}>Pedido #{order.order_number}</h1>
        <StatusBadge status={order.order_statuses} />
        <span style={{ fontSize: 12.5, color: '#8a7280' }}>{fmt(order.created_at)}</span>
      </div>

      <div className="admin-editor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          {/* Status */}
          <section className="admin-card">
            <h2 style={h2}>Estado y seguimiento</h2>
            {nextCode && (
              <button onClick={() => save(nextCode)} disabled={saving} style={{ ...primaryButton(saving), marginBottom: 18 }}>
                {code === 'payment_uploaded' || code === 'pending_payment' ? '✓ CONFIRMAR PAGO' : `MARCAR COMO ${nextLabel?.toUpperCase()}`}
              </button>
            )}
            <div className="form-grid">
              <div>
                <label style={labelStyle}>ESTADO</label>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} style={inputStyle}>
                  {statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Nº DE SEGUIMIENTO / AGENCIA</label>
                <input value={form.tracking} onChange={(e) => setForm({ ...form, tracking: e.target.value })} style={inputStyle} placeholder="Ej. Shalom 123456" />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>MENSAJE PARA EL CLIENTE (OPCIONAL, SE VE EN SU PEDIDO)</label>
                <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} style={inputStyle} placeholder="Ej. Tu pedido sale mañana por Shalom" />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>NOTAS INTERNAS (SOLO ADMIN)</label>
                <textarea value={form.adminNotes} onChange={(e) => setForm({ ...form, adminNotes: e.target.value })} rows={3} style={{ ...inputStyle, resize: 'vertical' }} placeholder="Ej. Pidió empaque de regalo" />
              </div>
            </div>
            {msg && <div style={{ ...alertStyle(msg.type), marginTop: 14 }}>{msg.text}</div>}
            <button onClick={() => save()} disabled={saving} style={{ ...primaryButton(saving), marginTop: 16, background: '#5a4450' }}>
              {saving ? 'GUARDANDO...' : 'GUARDAR CAMBIOS'}
            </button>
          </section>

          {/* Items */}
          <section className="admin-card">
            <h2 style={h2}>Productos</h2>
            {order.order_items.map((i) => {
              const p = i.product_variants?.products;
              const label = i.product_variants?.label;
              return (
                <div key={i.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 14, padding: '10px 0', borderBottom: '1px solid #f0dde5', alignItems: 'center' }}>
                  <div style={{ fontSize: 13.5 }}>
                    <a href={`/admin/producto/${p?.id}`} onClick={(e) => { e.preventDefault(); onNavigate(`admin/product/${p?.id}`); }} style={{ color: '#23161c' }}>{p?.name}</a>
                    {label && label !== 'Estándar' ? ` · ${label}` : ''}
                    <div style={{ fontSize: 12, color: '#8a7280' }}>
                      {i.quantity} x {formatPrice(i.unit_price)}
                      {i.unit_cost !== null ? ` · costo ${formatPrice(i.unit_cost)}` : ' · sin costo registrado'}
                    </div>
                  </div>
                  <div style={{ fontSize: 14 }}>{formatPrice(i.unit_price * i.quantity)}</div>
                  <div style={{ fontSize: 12.5, color: i.unit_cost !== null ? '#137a4b' : '#8a7280', minWidth: 80, textAlign: 'right' }}>
                    {i.unit_cost !== null ? `+${formatPrice((i.unit_price - i.unit_cost) * i.quantity)}` : '—'}
                  </div>
                </div>
              );
            })}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14, fontSize: 13.5 }}>
              <Row label="Productos" value={formatPrice(order.subtotal)} />
              <Row label={`Envío (${a.department || '—'})`} value={formatPrice(order.shipping_cost ?? 0)} />
              <Row label={<strong>Total cobrado</strong>} value={<strong>{formatPrice(order.total_amount)}</strong>} />
              {profit !== null ? (
                <Row label="Ganancia en productos" value={<span style={{ color: '#137a4b' }}>{formatPrice(profit)}</span>} />
              ) : (
                <div style={{ fontSize: 12, color: '#8a7280' }}>Registra el costo de los productos para ver la ganancia de este pedido.</div>
              )}
            </div>
          </section>

          {/* History */}
          <section className="admin-card">
            <h2 style={h2}>Historial</h2>
            <ol className="timeline">
              {order.order_status_history.map((h) => (
                <li key={h.id}>
                  <span className="timeline__dot" style={{ background: h.order_statuses?.color_hex || '#aaa' }} />
                  <div>
                    <div style={{ fontSize: 13.5 }}>{h.order_statuses?.label}</div>
                    {h.note && <div style={{ fontSize: 13, color: '#5a4450' }}>{h.note}</div>}
                    <div style={{ fontSize: 11.5, color: '#8a7280' }}>{fmt(h.created_at)}{h.profiles?.full_name ? ` · ${h.profiles.full_name}` : ''}</div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="admin-card">
            <div style={kicker}>CLIENTE</div>
            <div style={{ fontSize: 14.5 }}>{a.full_name}</div>
            <div style={{ fontSize: 13, color: '#5a4450', lineHeight: 1.7 }}>
              {order.profiles?.email}<br />Cel.: {a.phone}
            </div>
            {wa && (
              <a href={wa} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginTop: 10, background: '#25d366', color: '#fff', padding: '8px 12px', fontSize: 11, letterSpacing: '0.12em' }}>
                ESCRIBIR POR WHATSAPP
              </a>
            )}
            <div style={{ ...kicker, marginTop: 18 }}>ENVÍO</div>
            <div style={{ fontSize: 13, color: '#5a4450', lineHeight: 1.7 }}>
              {a.address}<br />{a.district}, {a.department}{a.reference ? <><br />Ref.: {a.reference}</> : null}
            </div>
          </div>
          <div className="admin-card">
            <div style={kicker}>PAGO · {method?.label?.toUpperCase()}</div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 26, marginBottom: 10 }}>{formatPrice(order.total_amount)}</div>
            {receipt ? (
              isPdf ? (
                <a href={receipt} target="_blank" rel="noopener noreferrer" style={{ color: '#aa2159', fontSize: 13 }}>Ver comprobante (PDF) ↗</a>
              ) : (
                <a href={receipt} target="_blank" rel="noopener noreferrer" title="Abrir en grande">
                  <img src={receipt} alt="Comprobante de pago" style={{ width: '100%', border: '1px solid #ead7e0', display: 'block' }} />
                </a>
              )
            ) : (
              <p style={{ fontSize: 13, color: '#8a7280', margin: 0 }}>El cliente todavía no subió su comprobante.</p>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}

const h2 = { fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 26, margin: '0 0 16px' };
const kicker = { fontSize: 10.5, letterSpacing: '0.2em', color: '#8a7280', marginBottom: 8 };

function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ color: '#5a4450' }}>{label}</span><span>{value}</span>
    </div>
  );
}
