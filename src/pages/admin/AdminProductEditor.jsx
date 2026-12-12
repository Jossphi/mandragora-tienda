import { useEffect, useRef, useState } from 'react';
import AdminGuard from './AdminGuard';
import {
  fetchCategories, fetchProductForEdit, saveProduct, deleteProduct, uniqueSlug, isSlugTaken,
  uploadProductImage, deleteProductImage, saveImageOrder, fetchProductCost, saveProductCost,
} from '../../lib/admin';
import { slugify } from '../../lib/routes';
import { formatPrice } from '../../hooks/useProducts';
import { COLLECTIONS } from '../../data/collections';
import { labelStyle, inputStyle, primaryButton, secondaryButton, alertStyle } from '../../components/ui/formStyles';

const EMPTY = {
  name: '', slug: '', description: '', base_price: '', compare_at_price: '', category_id: '',
  collection: '', is_active: true, is_novios: false,
};
const COLLECTION_OPTIONS = COLLECTIONS.filter((c) => c.page?.startsWith('coleccion/')).map((c) => c.label);

export default function AdminProductEditor({ productId, onNavigate }) {
  return (
    <AdminGuard onNavigate={onNavigate} next={`admin/product/${productId}`}>
      <Editor key={productId} productId={productId} onNavigate={onNavigate} />
    </AdminGuard>
  );
}

function Editor({ productId, onNavigate }) {
  const isNew = productId === 'nuevo';
  const [loading, setLoading] = useState(!isNew);
  const [notFound, setNotFound] = useState(false);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [optionType, setOptionType] = useState('none'); // none | color | version
  const [variants, setVariants] = useState([{ key: 'n0', label: 'Estándar', price_modifier: 0, stock: 10 }]);
  const [removedVariants, setRemovedVariants] = useState([]);
  const [cost, setCost] = useState('');
  const [images, setImages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [msg, setMsg] = useState(null);
  const [dirty, setDirty] = useState(false);
  const originalSlug = useRef('');
  const fileInput = useRef(null);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
    if (isNew) return;
    fetchProductForEdit(productId)
      .then((p) => {
        if (!p) { setNotFound(true); return; }
        setForm({
          id: p.id,
          name: p.name || '',
          slug: p.slug || '',
          description: p.description || '',
          base_price: p.base_price ?? '',
          compare_at_price: p.compare_at_price ?? '',
          category_id: p.category_id ? String(p.category_id) : '',
          collection: p.collection || '',
          is_active: p.is_active,
          is_novios: p.is_novios,
        });
        originalSlug.current = p.slug;
        const vs = p.product_variants.map((v) => ({ ...v, key: v.id }));
        setVariants(vs.length ? vs : [{ key: 'n0', label: 'Estándar', price_modifier: 0, stock: 0 }]);
        setOptionType(vs.some((v) => v.color) ? 'color' : vs.length > 1 ? 'version' : 'none');
        setImages(p.product_images);
        return fetchProductCost(p.id).then((c) => setCost(c === null ? '' : String(c)));
      })
      .catch((e) => setMsg({ type: 'error', text: e.message }))
      .finally(() => setLoading(false));
  }, [productId, isNew]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const set = (k) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: value, ...(k === 'name' && isNew ? { slug: slugify(value) } : {}) }));
    setDirty(true);
  };

  const setVariant = (key, field, value) => {
    setVariants((vs) => vs.map((v) => (v.key === key ? { ...v, [field]: value } : v)));
    setDirty(true);
  };
  const addVariant = () => {
    setVariants((vs) => [...vs, { key: `n${Date.now()}`, label: '', price_modifier: 0, stock: 10 }]);
    if (optionType === 'none') setOptionType('color');
    setDirty(true);
  };
  const removeVariant = (v) => {
    if (variants.length <= 1) { setMsg({ type: 'error', text: 'El producto necesita al menos una opción.' }); return; }
    setVariants((vs) => vs.filter((x) => x.key !== v.key));
    if (v.id) setRemovedVariants((r) => [...r, v.id]);
    setDirty(true);
  };
  const allOutOfStock = () => {
    setVariants((vs) => vs.map((v) => ({ ...v, stock: 0 })));
    setDirty(true);
  };

  const save = async () => {
    setMsg(null);
    if (!form.name.trim()) return setMsg({ type: 'error', text: 'Escribe el nombre del producto.' });
    if (!(Number(form.base_price) > 0)) return setMsg({ type: 'error', text: 'Escribe un precio válido.' });
    if (form.compare_at_price !== '' && Number(form.compare_at_price) <= Number(form.base_price)) {
      return setMsg({ type: 'error', text: 'El "precio antes" debe ser mayor que el precio actual (o déjalo vacío si no está en oferta).' });
    }
    if (optionType !== 'none' && variants.some((v) => !String(v.label || '').trim())) {
      return setMsg({ type: 'error', text: 'Ponle nombre a cada opción (ej. Dorado, Rojo, Versión A).' });
    }

    setSaving(true);
    try {
      let slug = form.slug.trim() || slugify(form.name);
      if (isNew || slug !== originalSlug.current) {
        if (await isSlugTaken(slug, form.id)) slug = await uniqueSlug(slug, form.id);
      }
      const vs = variants.map((v) => ({
        ...v,
        label: optionType === 'none' ? 'Estándar' : v.label,
        color: optionType === 'color' ? v.label : null,
      }));
      const { id, warnings } = await saveProduct({ ...form, slug }, vs, removedVariants);
      await saveProductCost(id, cost === '' ? '' : Number(cost));
      setDirty(false);
      if (isNew) {
        onNavigate(`admin/product/${id}`, { replace: true });
        return;
      }
      // Reload to get ids of new variants.
      const fresh = await fetchProductForEdit(id);
      setVariants(fresh.product_variants.map((v) => ({ ...v, key: v.id })));
      setRemovedVariants([]);
      setForm((f) => ({ ...f, slug }));
      originalSlug.current = slug;
      setMsg({ type: 'success', text: ['Cambios guardados. Ya se ven en la tienda.', ...warnings].join(' ') });
    } catch (e) {
      setMsg({ type: 'error', text: e.message || 'No se pudo guardar.' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`¿Eliminar "${form.name}" definitivamente? Se borrarán también sus fotos. Si solo quieres que no se vea, mejor ocúltalo.`)) return;
    try {
      await deleteProduct(form.id);
      setDirty(false);
      onNavigate('admin');
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    }
  };

  // ---------- Images (saved immediately) ----------
  const onFiles = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    setMsg(null);
    setUploading(files.length);
    let list = images;
    for (const f of files) {
      try {
        const img = await uploadProductImage(form.id, originalSlug.current || form.slug, f, list.length);
        list = [...list, img];
        setImages(list);
      } catch (err) {
        setMsg({ type: 'error', text: `No se pudo subir ${f.name}: ${err.message}` });
      }
      setUploading((n) => n - 1);
    }
  };

  const persistImages = async (list) => {
    setImages(list);
    try { await saveImageOrder(list); } catch (e) { setMsg({ type: 'error', text: e.message }); }
  };
  const moveImage = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= images.length) return;
    const list = [...images];
    [list[i], list[j]] = [list[j], list[i]];
    persistImages(list);
  };
  const makePrimary = (i) => {
    const list = [...images];
    const [img] = list.splice(i, 1);
    persistImages([img, ...list]);
  };
  const linkImage = (i, variantId) => {
    const list = images.map((img, k) => (k === i ? { ...img, variant_id: variantId || null } : img));
    persistImages(list);
  };
  const removeImage = async (img) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try {
      await deleteProductImage(img);
      const list = images.filter((x) => x.id !== img.id);
      await persistImages(list);
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    }
  };

  if (loading) return <main style={{ padding: '100px 20px', textAlign: 'center', color: '#8a7280' }}>Cargando producto...</main>;
  if (notFound) {
    return (
      <main style={{ padding: '100px 20px', textAlign: 'center' }}>
        <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400 }}>Producto no encontrado</h1>
        <button style={secondaryButton} onClick={() => onNavigate('admin')}>VOLVER AL PANEL</button>
      </main>
    );
  }

  const totalStock = variants.reduce((s, v) => s + (parseInt(v.stock, 10) || 0), 0);
  const savedVariants = variants.filter((v) => v.id);

  return (
    <main className="page-enter admin-wrap" style={{ paddingBottom: 120 }}>
      <a href="/admin" onClick={(e) => { e.preventDefault(); onNavigate('admin'); }} style={{ fontSize: 11, letterSpacing: '0.2em', color: '#8a5f73' }}>
        ← PRODUCTOS
      </a>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', margin: '12px 0 28px' }}>
        <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 'clamp(32px, 5vw, 46px)', margin: 0 }}>
          {isNew ? 'Nuevo producto' : form.name || 'Producto'}
        </h1>
        {!isNew && (
          <span className={`admin-badge ${form.is_active ? 'admin-badge--green' : ''}`}>
            {form.is_active ? 'VISIBLE EN LA TIENDA' : 'OCULTO'}
          </span>
        )}
      </div>

      <div className="admin-editor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          {/* Información */}
          <Card title="Información">
            <div className="form-grid">
              <Field label="NOMBRE" full>
                <input value={form.name} onChange={set('name')} style={inputStyle} placeholder="Ej. Aretes Cataleya" />
              </Field>
              <Field label="CATEGORÍA">
                <select value={form.category_id} onChange={set('category_id')} style={inputStyle}>
                  <option value="">Sin categoría</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="COLECCIÓN (OPCIONAL)">
                <select value={form.collection} onChange={set('collection')} style={inputStyle}>
                  <option value="">Ninguna</option>
                  {[...new Set([...COLLECTION_OPTIONS, ...(form.collection ? [form.collection] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="DESCRIPCIÓN" full>
                <textarea value={form.description} onChange={set('description')} rows={5} style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.6 }} placeholder="Materiales, medidas, si es personalizable, si incluye estuche..." />
              </Field>
              <Field label="ENLACE DEL PRODUCTO" full>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 13, color: '#8a7280', whiteSpace: 'nowrap' }}>/producto/</span>
                  <input value={form.slug} onChange={(e) => { setForm((f) => ({ ...f, slug: slugify(e.target.value) })); setDirty(true); }} style={inputStyle} />
                </div>
                {!isNew && form.slug !== originalSlug.current && (
                  <div style={{ fontSize: 12, color: '#aa2159', marginTop: 6 }}>
                    Si cambias el enlace, los enlaces que ya compartiste de este producto dejarán de funcionar.
                  </div>
                )}
              </Field>
            </div>
            <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 16 }}>
              <Check checked={form.is_active} onChange={set('is_active')} label="Visible en la tienda" />
              <Check checked={form.is_novios} onChange={set('is_novios')} label="Mostrar en Bride (novias)" />
            </div>
          </Card>

          {/* Precio */}
          <Card title="Precio">
            <div className="form-grid">
              <Field label="PRECIO (S/)">
                <input type="number" min="0" step="0.1" value={form.base_price} onChange={set('base_price')} style={inputStyle} />
              </Field>
              <Field label="PRECIO ANTES — SOLO SI ESTÁ EN OFERTA">
                <input type="number" min="0" step="0.1" value={form.compare_at_price} onChange={set('compare_at_price')} style={inputStyle} placeholder="Vacío = sin oferta" />
              </Field>
            </div>
            <div className="form-grid" style={{ marginTop: 16 }}>
              <Field label="COSTO (S/) — SOLO LO VES TÚ">
                <input type="number" min="0" step="0.1" value={cost} onChange={(e) => { setCost(e.target.value); setDirty(true); }} style={inputStyle} placeholder="Lo que te cuesta hacerlo" />
              </Field>
              <div style={{ alignSelf: 'end', fontSize: 13, paddingBottom: 12 }}>
                {cost !== '' && Number(form.base_price) > 0 ? (
                  <span style={{ color: Number(form.base_price) - Number(cost) >= 0 ? '#137a4b' : '#b3123f' }}>
                    Ganas {formatPrice(Number(form.base_price) - Number(cost))} por pieza ({Math.round(((Number(form.base_price) - Number(cost)) / Number(form.base_price)) * 100)}%)
                  </span>
                ) : (
                  <span style={{ color: '#8a7280' }}>Con el costo se calculan tus ganancias.</span>
                )}
              </div>
            </div>
            {form.compare_at_price !== '' && Number(form.compare_at_price) > Number(form.base_price) && (
              <div style={{ fontSize: 12.5, color: '#137a4b', marginTop: 10 }}>
                Se mostrará en SALE: <s>{formatPrice(form.compare_at_price)}</s> → {formatPrice(form.base_price)} (−{Math.round((1 - form.base_price / form.compare_at_price) * 100)}%)
              </div>
            )}
          </Card>

          {/* Opciones y stock */}
          <Card
            title="Opciones y stock"
            action={<button onClick={allOutOfStock} style={smallBtn}>PONER TODO SIN STOCK</button>}
          >
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 16, fontSize: 13 }}>
              {[['none', 'Sin opciones'], ['color', 'Por color'], ['version', 'Por versión/modelo']].map(([id, label]) => (
                <label key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={optionType === id}
                    onChange={() => {
                      if (id === 'none' && variants.length > 1) {
                        setMsg({ type: 'error', text: 'Para dejarlo sin opciones, primero elimina las opciones extra.' });
                        return;
                      }
                      setOptionType(id);
                      setDirty(true);
                    }}
                    style={{ accentColor: '#aa2159' }}
                  />
                  {label}
                </label>
              ))}
            </div>

            <div className="admin-variants">
              <div className="admin-vrow admin-vrow--head">
                <span>{optionType === 'none' ? '' : optionType === 'color' ? 'COLOR' : 'VERSIÓN'}</span>
                <span>PRECIO EXTRA (S/)</span>
                <span>STOCK</span>
                <span />
              </div>
              {variants.map((v) => {
                const out = (parseInt(v.stock, 10) || 0) <= 0;
                return (
                  <div key={v.key} className="admin-vrow">
                    {optionType === 'none' ? (
                      <span style={{ fontSize: 13, color: '#8a7280' }}>Único</span>
                    ) : (
                      <input value={v.label || ''} onChange={(e) => setVariant(v.key, 'label', e.target.value)} style={inputStyle} placeholder={optionType === 'color' ? 'Ej. Dorado' : 'Ej. Versión A'} />
                    )}
                    <input type="number" step="0.1" value={v.price_modifier ?? 0} onChange={(e) => setVariant(v.key, 'price_modifier', e.target.value)} style={inputStyle} disabled={optionType === 'none'} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input type="number" min="0" step="1" value={v.stock ?? 0} onChange={(e) => setVariant(v.key, 'stock', e.target.value)} style={{ ...inputStyle, width: 90 }} />
                      {out ? (
                        <span className="admin-badge admin-badge--red">SIN STOCK</span>
                      ) : (
                        <button onClick={() => setVariant(v.key, 'stock', 0)} style={smallBtn} title="Marcar como sin stock">AGOTAR</button>
                      )}
                    </div>
                    <button onClick={() => removeVariant(v)} style={{ ...smallBtn, border: 'none', color: '#aa2159' }} aria-label="Eliminar opción" disabled={optionType === 'none'}>
                      {optionType === 'none' ? '' : 'ELIMINAR'}
                    </button>
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, flexWrap: 'wrap', gap: 10 }}>
              <button onClick={addVariant} style={smallBtn}>+ AGREGAR {optionType === 'version' ? 'VERSIÓN' : 'COLOR / OPCIÓN'}</button>
              <span style={{ fontSize: 13, color: totalStock > 0 ? '#5a4450' : '#aa2159' }}>
                {totalStock > 0 ? `Stock total: ${totalStock}` : 'Sin stock: la tienda lo mostrará como agotado'}
              </span>
            </div>
            <p style={{ fontSize: 12, color: '#8a7280', marginTop: 12, lineHeight: 1.6 }}>
              El "precio extra" se suma al precio del producto solo para esa opción (ej. Choker Ariel con cristales +S/ 10).
            </p>
          </Card>

          {/* Fotos */}
          <Card title="Fotos">
            {isNew ? (
              <p style={{ fontSize: 13.5, color: '#8a7280', margin: 0 }}>Guarda el producto primero para poder subir sus fotos.</p>
            ) : (
              <>
                <p style={{ fontSize: 12.5, color: '#8a7280', margin: '0 0 14px', lineHeight: 1.6 }}>
                  La primera foto es la principal. Los cambios de fotos se guardan al instante. Si el producto tiene colores, puedes indicar a qué color corresponde cada foto.
                </p>
                <div className="admin-images">
                  {images.map((img, i) => (
                    <div key={img.id} className="admin-image">
                      <div className="admin-image__pic">
                        <img src={img.image_url} alt="" loading="lazy" />
                        {i === 0 && <span className="admin-image__tag">PRINCIPAL</span>}
                      </div>
                      <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                        <button onClick={() => moveImage(i, -1)} disabled={i === 0} style={iconBtn} aria-label="Mover antes">←</button>
                        <button onClick={() => moveImage(i, 1)} disabled={i === images.length - 1} style={iconBtn} aria-label="Mover después">→</button>
                        {i !== 0 && <button onClick={() => makePrimary(i)} style={{ ...iconBtn, flex: 1, fontSize: 10 }}>PRINCIPAL</button>}
                        <button onClick={() => removeImage(img)} style={{ ...iconBtn, color: '#aa2159', marginLeft: 'auto' }} aria-label="Eliminar foto">✕</button>
                      </div>
                      {optionType !== 'none' && savedVariants.length > 1 && (
                        <select value={img.variant_id || ''} onChange={(e) => linkImage(i, e.target.value)} style={{ ...inputStyle, padding: '6px 8px', fontSize: 12, marginTop: 6 }}>
                          <option value="">Todas las opciones</option>
                          {savedVariants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}
                    </div>
                  ))}
                  <button className="admin-image admin-image--add" onClick={() => fileInput.current?.click()} disabled={uploading > 0}>
                    {uploading > 0 ? `Subiendo ${uploading}...` : '+ SUBIR FOTOS'}
                  </button>
                </div>
                <input ref={fileInput} type="file" accept="image/*" multiple onChange={onFiles} style={{ display: 'none' }} />
              </>
            )}
          </Card>
        </div>

        {/* Side: preview */}
        <aside className="cart-summary">
          <div style={{ fontSize: 11, letterSpacing: '0.2em', marginBottom: 14 }}>VISTA PREVIA</div>
          <div style={{ aspectRatio: '3/4', background: '#efe2e9', overflow: 'hidden', marginBottom: 12 }}>
            {images[0] && <img src={images[0].image_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
          </div>
          <div style={{ fontSize: 13, letterSpacing: '0.1em' }}>{form.name || 'Nombre del producto'}</div>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: 20, color: '#aa2159', marginTop: 4 }}>
            {form.base_price ? formatPrice(form.base_price) : 'S/ —'}
            {form.compare_at_price && Number(form.compare_at_price) > Number(form.base_price) && (
              <s style={{ fontSize: 14, color: '#8a7280', marginLeft: 8 }}>{formatPrice(form.compare_at_price)}</s>
            )}
          </div>
          {totalStock <= 0 && <div className="admin-badge admin-badge--red" style={{ marginTop: 8, display: 'inline-block' }}>AGOTADO</div>}
          {!isNew && (
            <a href={`/producto/${originalSlug.current}`} target="_blank" rel="noopener noreferrer" style={{ display: 'block', marginTop: 16, fontSize: 11, letterSpacing: '0.18em', color: '#8a5f73' }}>
              VER EN LA TIENDA ↗
            </a>
          )}
        </aside>
      </div>

      {/* Sticky save bar */}
      <div className="admin-savebar">
        <div className="admin-savebar__inner">
          <div style={{ flex: 1, minWidth: 0 }}>
            {msg ? (
              <div style={{ ...alertStyle(msg.type), padding: '8px 12px' }}>{msg.text}</div>
            ) : (
              <span style={{ fontSize: 12.5, color: '#8a7280' }}>{dirty ? 'Tienes cambios sin guardar.' : 'Todo guardado.'}</span>
            )}
          </div>
          {!isNew && (
            <button onClick={remove} style={{ ...secondaryButton, borderColor: '#aa2159', color: '#aa2159' }}>ELIMINAR</button>
          )}
          <button onClick={save} disabled={saving} style={primaryButton(saving)}>
            {saving ? 'GUARDANDO...' : isNew ? 'CREAR PRODUCTO' : 'GUARDAR CAMBIOS'}
          </button>
        </div>
      </div>
    </main>
  );
}

const smallBtn = {
  background: '#fff', border: '1px solid #e0c9d3', padding: '8px 12px', fontSize: 10.5, letterSpacing: '0.12em',
  cursor: 'pointer', fontFamily: 'var(--font-sans)', color: '#23161c', whiteSpace: 'nowrap',
};
const iconBtn = {
  background: '#fff', border: '1px solid #e0c9d3', padding: '4px 8px', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font-sans)', color: '#23161c',
};

function Card({ title, action, children }) {
  return (
    <section className="admin-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 18 }}>
        <h2 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 26, margin: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children, full }) {
  return (
    <div style={{ gridColumn: full ? '1 / -1' : undefined }}>
      <label style={labelStyle}>{label}</label>
      {children}
    </div>
  );
}

function Check({ checked, onChange, label }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, cursor: 'pointer' }}>
      <input type="checkbox" checked={!!checked} onChange={onChange} style={{ width: 16, height: 16, accentColor: '#aa2159' }} />
      {label}
    </label>
  );
}
