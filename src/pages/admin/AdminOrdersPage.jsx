import { useEffect, useMemo, useState } from 'react';
import AdminGuard from './AdminGuard';
import AdminNav from './AdminNav';
import { fetchAdminOrders, fetchOrderStatuses } from '../../lib/admin';
import { formatPrice } from '../../hooks/useProducts';
import { getPaymentMethod } from '../../config/store';
import { StatusBadge } from '../OrderPage';
import { inputStyle, alertStyle } from '../../components/ui/formStyles';

export default function AdminOrdersPage({ onNavigate }) {
  return (
    <AdminGuard onNavigate={onNavigate} next="admin/orders">
      <OrdersList onNavigate={onNavigate} />
    </AdminGuard>
  );
}

const fmtDate = (d) => new Date(d).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function OrdersList({ onNavigate }) {
  const [orders, setOrders] = useState(null);
  const [statuses, setStatuses] = useState([]);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('active');
  const [q, setQ] = useState('');

  useEffect(() => {
    fetchAdminOrders().then(setOrders).catch((e) => setError(e.message));
    fetchOrderStatuses().then(setStatuses).catch(() => {});
  }, []);

  const counts = useMemo(() => {
    const c = {};
    (orders || []).forEach((o) => { const k = o.order_statuses?.code; c[k] = (c[k] || 0) + 1; });
    return c;
  }, [orders]);
  const toReview = (counts.payment_uploaded || 0);

  const list = useMemo(() => {
    if (!orders) return [];
    const term = q.trim().toLowerCase();
    return orders.filter((o) => {
      const code = o.order_statuses?.code;
      if (status === 'active' && ['delivered', 'cancelled'].includes(code)) return false;
      if (status !== 'active' && status !== 'all' && code !== status) return false;
      if (!term) return true;
      const a = o.shipping_address || {};
      return [String(o.order_number), a.full_name, a.phone, o.profiles?.email, o.tracking_number]
        .some((v) => v && String(v).toLowerCase().includes(term));
    });
  }, [orders, status, q]);

  const chips = [
    { id: 'active', label: 'En curso', n: orders ? orders.filter((o) => !['delivered', 'cancelled'].includes(o.order_statuses?.code)).length : 0 },
    ...statuses.map((s) => ({ id: s.code, label: s.label, n: counts[s.code] || 0, color: s.color_hex })),
    { id: 'all', label: 'Todos', n: orders?.length || 0 },
  ];

  return (
    <main className="page-enter admin-wrap">
      <AdminNav active="admin/orders" onNavigate={onNavigate} badge={{ 'admin/orders': toReview }} />
      <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 'clamp(36px, 5vw, 50px)', margin: '0 0 6px' }}>Pedidos</h1>
      <p style={{ fontSize: 13, color: '#8a7280', margin: '0 0 22px' }}>
        {toReview > 0 ? `${toReview} ${toReview === 1 ? 'comprobante espera' : 'comprobantes esperan'} tu revisión.` : 'No hay comprobantes pendientes de revisión.'}
      </p>

      <div className="admin-toolbar">
        <input placeholder="Buscar por nº de pedido, nombre, celular o correo..." value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inputStyle, flex: '1 1 300px' }} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 16px' }}>
        {chips.map((c) => (
          <button
            key={c.id}
            onClick={() => setStatus(c.id)}
            style={{
              padding: '8px 12px', fontSize: 11, letterSpacing: '0.06em', cursor: 'pointer', fontFamily: 'var(--font-sans)',
              border: `1px solid ${status === c.id ? '#aa2159' : '#e0c9d3'}`,
              background: status === c.id ? '#aa2159' : '#fff',
              color: status === c.id ? '#fff' : '#23161c',
              display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            {c.color && <span style={{ width: 8, height: 8, borderRadius: 99, background: c.color }} />}
            {c.label} <span style={{ opacity: 0.7 }}>({c.n})</span>
          </button>
        ))}
      </div>

      {error && <div style={alertStyle('error')}>{error}</div>}
      {!orders ? (
        <p style={{ color: '#8a7280', fontSize: 14 }}>Cargando pedidos...</p>
      ) : list.length === 0 ? (
        <p style={{ color: '#8a7280', fontSize: 14, padding: '30px 0' }}>No hay pedidos con este filtro.</p>
      ) : (
        <div className="admin-table">
          <div className="admin-orow admin-row--head">
            <span>PEDIDO</span><span>CLIENTE</span><span>PRODUCTOS</span><span>TOTAL</span><span>ESTADO</span><span />
          </div>
          {list.map((o) => {
            const a = o.shipping_address || {};
            const pieces = o.order_items.reduce((s, i) => s + i.quantity, 0);
            const names = o.order_items.map((i) => i.product_variants?.products?.name).filter(Boolean);
            return (
              <a
                key={o.id}
                href={`/admin/pedido/${o.id}`}
                onClick={(e) => { e.preventDefault(); onNavigate(`admin/order/${o.id}`); }}
                className="admin-orow"
              >
                <div>
                  <div style={{ fontSize: 15, color: '#23161c', fontWeight: 500 }}>#{o.order_number}</div>
                  <div style={{ fontSize: 12, color: '#8a7280' }}>{fmtDate(o.created_at)}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, color: '#23161c' }}>{a.full_name || o.profiles?.full_name || '—'}</div>
                  <div style={{ fontSize: 12, color: '#8a7280' }}>{a.phone} · {a.district}, {a.department}</div>
                </div>
                <div style={{ fontSize: 12.5, color: '#5a4450', minWidth: 0 }}>
                  {pieces} {pieces === 1 ? 'pieza' : 'piezas'}
                  <div style={{ color: '#8a7280', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{names.join(', ')}</div>
                </div>
                <div>
                  <div style={{ fontSize: 14, color: '#23161c' }}>{formatPrice(o.total_amount)}</div>
                  <div style={{ fontSize: 11.5, color: '#8a7280' }}>{getPaymentMethod(o.payment_method)?.label}{o.payment_receipt_url ? ' · ✓ comprobante' : ''}</div>
                </div>
                <div><StatusBadge status={o.order_statuses || {}} /></div>
                <span style={{ color: '#aa2159', fontSize: 18, textAlign: 'right' }}>›</span>
              </a>
            );
          })}
        </div>
      )}
    </main>
  );
}
