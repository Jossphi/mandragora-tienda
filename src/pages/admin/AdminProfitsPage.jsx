import { useEffect, useMemo, useState } from 'react';
import AdminGuard from './AdminGuard';
import AdminNav from './AdminNav';
import { fetchProfitData, PAID_STATUSES } from '../../lib/admin';
import { formatPrice } from '../../hooks/useProducts';
import { alertStyle } from '../../components/ui/formStyles';

export default function AdminProfitsPage({ onNavigate }) {
  return (
    <AdminGuard onNavigate={onNavigate} next="admin/profits">
      <Profits onNavigate={onNavigate} />
    </AdminGuard>
  );
}

const PERIODS = [
  { id: 'month', label: 'Este mes' },
  { id: 'last_month', label: 'Mes pasado' },
  { id: '30d', label: 'Últimos 30 días' },
  { id: 'year', label: 'Este año' },
  { id: 'all', label: 'Todo' },
];

function periodRange(id) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (id) {
    case 'month': return [new Date(y, m, 1), null];
    case 'last_month': return [new Date(y, m - 1, 1), new Date(y, m, 1)];
    case '30d': return [new Date(now.getTime() - 30 * 864e5), null];
    case 'year': return [new Date(y, 0, 1), null];
    default: return [null, null];
  }
}

const money = (n) => formatPrice(Math.round(n * 100) / 100);
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function summarize(orders) {
  let sales = 0, shipping = 0, cost = 0, salesWithCost = 0, salesNoCost = 0, units = 0;
  const byProduct = new Map();
  orders.forEach((o) => {
    sales += Number(o.subtotal ?? o.total_amount);
    shipping += Number(o.shipping_cost ?? 0);
    o.order_items.forEach((i) => {
      const revenue = i.unit_price * i.quantity;
      units += i.quantity;
      if (i.unit_cost !== null) {
        cost += i.unit_cost * i.quantity;
        salesWithCost += revenue;
      } else {
        salesNoCost += revenue;
      }
      const p = i.product_variants?.products;
      const key = p?.id || 'x';
      const cur = byProduct.get(key) || { id: p?.id, name: p?.name || '—', units: 0, revenue: 0, profit: 0, hasCost: true };
      cur.units += i.quantity;
      cur.revenue += revenue;
      if (i.unit_cost !== null) cur.profit += revenue - i.unit_cost * i.quantity;
      else cur.hasCost = false;
      byProduct.set(key, cur);
    });
  });
  const profit = salesWithCost - cost;
  return {
    sales, shipping, cost, profit, salesWithCost, salesNoCost, units,
    margin: salesWithCost > 0 ? profit / salesWithCost : null,
    count: orders.length,
    avg: orders.length ? (sales + shipping) / orders.length : 0,
    top: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
  };
}

function Profits({ onNavigate }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);
  const [period, setPeriod] = useState('month');

  useEffect(() => {
    fetchProfitData().then(setOrders).catch((e) => setError(e.message));
  }, []);

  const data = useMemo(() => {
    if (!orders) return null;
    const [from, to] = periodRange(period);
    const inPeriod = orders.filter((o) => {
      const d = new Date(o.created_at);
      return (!from || d >= from) && (!to || d < to);
    });
    const paid = inPeriod.filter((o) => PAID_STATUSES.includes(o.order_statuses?.code));
    const pending = inPeriod.filter((o) => ['pending_payment', 'payment_uploaded'].includes(o.order_statuses?.code));
    const cancelled = inPeriod.filter((o) => o.order_statuses?.code === 'cancelled');

    // Last 6 months (paid orders), regardless of the selected period.
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, k) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + k, 1);
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      const s = summarize(orders.filter((o) => PAID_STATUSES.includes(o.order_statuses?.code)
        && new Date(o.created_at) >= d && new Date(o.created_at) < end));
      return { label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, sales: s.sales, profit: s.profit };
    });

    return {
      paid: summarize(paid),
      pendingTotal: pending.reduce((s, o) => s + Number(o.total_amount), 0),
      pendingCount: pending.length,
      cancelledCount: cancelled.length,
      months,
    };
  }, [orders, period]);

  const maxMonth = data ? Math.max(1, ...data.months.map((m) => m.sales)) : 1;

  return (
    <main className="page-enter admin-wrap">
      <AdminNav active="admin/profits" onNavigate={onNavigate} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', marginBottom: 22 }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 'clamp(36px, 5vw, 50px)', margin: '0 0 4px' }}>Ganancias</h1>
          <div style={{ fontSize: 13, color: '#8a7280' }}>Cuentan los pedidos confirmados, enviados y entregados.</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {PERIODS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPeriod(p.id)}
              style={{
                padding: '9px 13px', fontSize: 11, letterSpacing: '0.08em', cursor: 'pointer', fontFamily: 'var(--font-sans)',
                border: `1px solid ${period === p.id ? '#aa2159' : '#e0c9d3'}`,
                background: period === p.id ? '#aa2159' : '#fff',
                color: period === p.id ? '#fff' : '#23161c',
              }}
            >
              {p.label.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {error && <div style={alertStyle('error')}>{error}</div>}
      {!data ? (
        <p style={{ color: '#8a7280', fontSize: 14 }}>Calculando...</p>
      ) : (
        <>
          <div className="kpi-grid">
            <Kpi label="Ventas de productos" value={money(data.paid.sales)} sub={`${data.paid.count} pedidos · ${data.paid.units} piezas`} />
            <Kpi label="Costo de productos" value={money(data.paid.cost)} sub={data.paid.salesNoCost > 0 ? `+ ${money(data.paid.salesNoCost)} vendidos sin costo registrado` : 'Todos con costo registrado'} />
            <Kpi label="Ganancia" value={money(data.paid.profit)} accent sub={data.paid.margin !== null ? `Margen ${Math.round(data.paid.margin * 100)}%` : 'Registra costos para calcularla'} />
            <Kpi label="Envíos cobrados" value={money(data.paid.shipping)} sub="Se cobran aparte del producto" />
            <Kpi label="Ticket promedio" value={money(data.paid.avg)} sub="Total cobrado por pedido" />
            <Kpi label="Por cobrar" value={money(data.pendingTotal)} sub={`${data.pendingCount} pedidos esperando pago o revisión${data.cancelledCount ? ` · ${data.cancelledCount} cancelados` : ''}`} />
          </div>

          {data.paid.salesNoCost > 0 && (
            <div style={{ ...alertStyle('info'), margin: '18px 0' }}>
              Algunos productos vendidos no tienen costo registrado, así que su ganancia no se cuenta.
              Agrégalo en <a href="/admin" onClick={(e) => { e.preventDefault(); onNavigate('admin'); }} style={{ color: '#aa2159' }}>Productos → Editar → Costo</a>.
            </div>
          )}

          <div className="admin-editor" style={{ marginTop: 26 }}>
            <section className="admin-card">
              <h2 style={h2}>Productos más vendidos</h2>
              {data.paid.top.length === 0 ? (
                <p style={{ fontSize: 13.5, color: '#8a7280' }}>Todavía no hay ventas confirmadas en este periodo.</p>
              ) : (
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 60px 100px 100px', gap: 10, fontSize: 10.5, letterSpacing: '0.14em', color: '#8a7280', paddingBottom: 8, borderBottom: '1px solid #ead7e0' }}>
                    <span>PRODUCTO</span><span>PIEZAS</span><span>VENTAS</span><span>GANANCIA</span>
                  </div>
                  {data.paid.top.map((p) => (
                    <div key={p.id || p.name} style={{ display: 'grid', gridTemplateColumns: '1fr 60px 100px 100px', gap: 10, fontSize: 13.5, padding: '9px 0', borderBottom: '1px solid #f0dde5' }}>
                      <span>{p.name}</span>
                      <span>{p.units}</span>
                      <span>{money(p.revenue)}</span>
                      <span style={{ color: p.hasCost ? '#137a4b' : '#8a7280' }}>{p.hasCost ? money(p.profit) : 'sin costo'}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="admin-card">
              <h2 style={h2}>Últimos 6 meses</h2>
              <div className="bars">
                {data.months.map((m) => (
                  <div key={m.label} className="bars__col" title={`Ventas ${money(m.sales)} · Ganancia ${money(m.profit)}`}>
                    <div className="bars__track">
                      <div className="bars__bar" style={{ height: `${(m.sales / maxMonth) * 100}%` }} />
                      <div className="bars__bar bars__bar--profit" style={{ height: `${(Math.max(0, m.profit) / maxMonth) * 100}%` }} />
                    </div>
                    <div style={{ fontSize: 10.5, color: '#8a7280', marginTop: 6 }}>{m.label}</div>
                    <div style={{ fontSize: 11, color: '#23161c' }}>{m.sales ? money(m.sales) : '—'}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 16, fontSize: 11.5, color: '#5a4450', marginTop: 12 }}>
                <span><span className="legend" style={{ background: '#ecc0d1' }} /> Ventas</span>
                <span><span className="legend" style={{ background: '#aa2159' }} /> Ganancia</span>
              </div>
            </section>
          </div>
        </>
      )}
    </main>
  );
}

const h2 = { fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 26, margin: '0 0 16px' };

function Kpi({ label, value, sub, accent }) {
  return (
    <div className="kpi" style={accent ? { background: '#23161c', color: '#fff', borderColor: '#23161c' } : undefined}>
      <div style={{ fontSize: 10.5, letterSpacing: '0.18em', color: accent ? '#ecc0d1' : '#8a7280' }}>{label.toUpperCase()}</div>
      <div style={{ fontFamily: 'var(--font-serif)', fontSize: 32, margin: '8px 0 4px' }}>{value}</div>
      <div style={{ fontSize: 12, color: accent ? '#d8c6cf' : '#8a7280', lineHeight: 1.5 }}>{sub}</div>
    </div>
  );
}
