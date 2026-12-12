import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { fetchAdminProducts, fetchCategories } from '../../lib/admin';
import { formatPrice } from '../../hooks/useProducts';
import { inputStyle, primaryButton, alertStyle } from '../../components/ui/formStyles';
import AdminGuard from './AdminGuard';

const FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'visible', label: 'Visibles' },
  { id: 'hidden', label: 'Ocultos' },
  { id: 'nostock', label: 'Sin stock' },
  { id: 'sale', label: 'En oferta' },
];

export default function AdminProductsPage({ onNavigate }) {
  return (
    <AdminGuard onNavigate={onNavigate}>
      <ProductsList onNavigate={onNavigate} />
    </AdminGuard>
  );
}

function ProductsList({ onNavigate }) {
  const [products, setProducts] = useState(null);
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(null);

  const load = () =>
    fetchAdminProducts().then(setProducts).catch((e) => setError(e.message));

  useEffect(() => {
    load();
    fetchCategories().then(setCategories).catch(() => {});
  }, []);

  const visibleList = useMemo(() => {
    if (!products) return [];
    const term = q.trim().toLowerCase();
    return products.filter((p) => {
      if (term && !p.name.toLowerCase().includes(term) && !p.slug.includes(term)) return false;
      if (cat && String(p.categories?.id) !== cat) return false;
      if (filter === 'visible' && !p.is_active) return false;
      if (filter === 'hidden' && p.is_active) return false;
      if (filter === 'nostock' && p.stock > 0) return false;
      if (filter === 'sale' && !p.compare_at_price) return false;
      return true;
    });
  }, [products, q, cat, filter]);

  // Quick stock actions: all options to 0, or restock every option.
  const setAllStock = async (p, qty) => {
    setBusy(p.id);
    setError(null);
    const ids = p.product_variants.map((v) => v.id);
    const { error: err } = await supabase.from('product_variants').update({ stock: qty }).in('id', ids);
    setBusy(null);
    if (err) { setError(err.message); return; }
    setProducts((list) => list.map((x) => (x.id === p.id
      ? { ...x, stock: qty * ids.length, product_variants: x.product_variants.map((v) => ({ ...v, stock: qty })) }
      : x)));
  };
  const markOutOfStock = (p) => {
    if (window.confirm(`¿Marcar "${p.name}" como fuera de stock? En la tienda se verá AGOTADO.`)) setAllStock(p, 0);
  };
  const restock = (p) => {
    const answer = window.prompt(
      `¿Cuántas unidades hay de "${p.name}"${p.variantCount > 1 ? ' (por cada opción)' : ''}?`,
      '10'
    );
    if (answer === null) return;
    const qty = parseInt(answer, 10);
    if (!(qty > 0)) { setError('Escribe una cantidad mayor a 0.'); return; }
    setAllStock(p, qty);
  };

  const toggleVisible = async (p) => {
    setBusy(p.id);
    const { error: err } = await supabase.from('products').update({ is_active: !p.is_active }).eq('id', p.id);
    setBusy(null);
    if (err) { setError(err.message); return; }
    setProducts((list) => list.map((x) => (x.id === p.id ? { ...x, is_active: !p.is_active } : x)));
  };

  const counts = products ? {
    total: products.length,
    hidden: products.filter((p) => !p.is_active).length,
    nostock: products.filter((p) => p.stock <= 0).length,
  } : null;

  return (
    <main className="page-enter admin-wrap">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginBottom: 26 }}>
        <div>
          <div style={{ fontSize: '10.5px', letterSpacing: '0.3em', color: '#aa2159' }}>PANEL DE ADMINISTRACIÓN</div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 'clamp(36px, 5vw, 50px)', margin: '8px 0 4px' }}>Productos</h1>
          {counts && (
            <div style={{ fontSize: 13, color: '#8a7280' }}>
              {counts.total} productos · {counts.hidden} ocultos · {counts.nostock} sin stock
            </div>
          )}
        </div>
        <button style={primaryButton()} onClick={() => onNavigate('admin/product/nuevo')}>+ NUEVO PRODUCTO</button>
      </div>

      <div className="admin-toolbar">
        <input placeholder="Buscar por nombre..." value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inputStyle, flex: '1 1 220px' }} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ ...inputStyle, flex: '0 1 200px' }}>
          <option value="">Todas las categorías</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              style={{
                padding: '10px 14px', fontSize: 11, letterSpacing: '0.1em', cursor: 'pointer', fontFamily: 'var(--font-sans)',
                border: `1px solid ${filter === f.id ? '#aa2159' : '#e0c9d3'}`,
                background: filter === f.id ? '#aa2159' : '#fff',
                color: filter === f.id ? '#fff' : '#23161c',
              }}
            >
              {f.label.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {error && <div style={{ ...alertStyle('error'), margin: '12px 0' }}>{error}</div>}

      {!products ? (
        <p style={{ color: '#8a7280', fontSize: 14 }}>Cargando productos...</p>
      ) : (
        <>
          <div style={{ fontSize: 12, color: '#8a7280', margin: '6px 0 10px' }}>{visibleList.length} resultados</div>
          <div className="admin-table">
            <div className="admin-row admin-row--head">
              <span />
              <span>PRODUCTO</span>
              <span>PRECIO</span>
              <span>STOCK</span>
              <span>TIENDA</span>
              <span />
            </div>
            {visibleList.map((p) => (
              <div key={p.id} className="admin-row">
                <div className="admin-thumb">
                  {p.image ? <img src={p.image} alt="" loading="lazy" /> : <span>sin foto</span>}
                </div>
                <div style={{ minWidth: 0 }}>
                  <a
                    href={`/admin/producto/${p.id}`}
                    onClick={(e) => { e.preventDefault(); onNavigate(`admin/product/${p.id}`); }}
                    style={{ color: '#23161c', fontSize: 14, fontWeight: 500 }}
                  >
                    {p.name}
                  </a>
                  <div style={{ fontSize: 12, color: '#8a7280', marginTop: 2 }}>
                    {p.categories?.name || 'Sin categoría'}
                    {p.variantCount > 1 ? ` · ${p.variantCount} opciones` : ''}
                    {` · ${p.imageCount} ${p.imageCount === 1 ? 'foto' : 'fotos'}`}
                    {p.collection ? ` · ${p.collection}` : ''}
                    {p.is_novios ? ' · Bride' : ''}
                  </div>
                </div>
                <div style={{ fontSize: 14 }}>
                  {formatPrice(p.base_price)}
                  {p.compare_at_price && <div style={{ fontSize: 11.5, color: '#8a7280', textDecoration: 'line-through' }}>{formatPrice(p.compare_at_price)}</div>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                  {p.stock > 0 ? (
                    <>
                      <span style={{ fontSize: 13 }}>{p.stock}</span>
                      <button onClick={() => markOutOfStock(p)} disabled={busy === p.id} className="admin-quick admin-quick--out">
                        FUERA DE STOCK
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="admin-badge admin-badge--red">SIN STOCK</span>
                      <button onClick={() => restock(p)} disabled={busy === p.id} className="admin-quick">
                        REPONER
                      </button>
                    </>
                  )}
                </div>
                <div>
                  <button
                    onClick={() => toggleVisible(p)}
                    disabled={busy === p.id}
                    className={`admin-switch${p.is_active ? ' is-on' : ''}`}
                    aria-label={p.is_active ? 'Ocultar de la tienda' : 'Mostrar en la tienda'}
                    title={p.is_active ? 'Visible en la tienda (clic para ocultar)' : 'Oculto (clic para mostrar)'}
                  >
                    <span />
                  </button>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <button
                    onClick={() => onNavigate(`admin/product/${p.id}`)}
                    style={{ background: 'none', border: '1px solid #23161c', padding: '8px 14px', fontSize: 11, letterSpacing: '0.12em', cursor: 'pointer', fontFamily: 'var(--font-sans)' }}
                  >
                    EDITAR
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
