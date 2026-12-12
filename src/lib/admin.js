// Data helpers for the admin panel. Every write goes through Supabase with the
// signed-in user's session; the database only allows it for admins (RLS +
// is_admin()), so these functions are safe even if someone calls them by hand.
import { supabase } from './supabase';
import { slugify } from './routes';

export const PRODUCT_BUCKET = 'products';
const PUBLIC_PREFIX = `/storage/v1/object/public/${PRODUCT_BUCKET}/`;

export async function fetchCategories() {
  const { data, error } = await supabase.from('categories').select('id, name, slug, display_order').order('display_order');
  if (error) throw error;
  return data;
}

export async function fetchAdminProducts() {
  const { data, error } = await supabase
    .from('products')
    .select(`
      id, name, slug, base_price, compare_at_price, is_active, is_novios, collection, created_at,
      categories ( id, name ),
      product_variants ( id, stock ),
      product_images ( image_url, is_primary, display_order )
    `)
    .not('slug', 'like', 'demo-%') // old template demo products, kept hidden in the DB
    .order('name');
  if (error) throw error;
  return data.map((p) => {
    const imgs = [...(p.product_images || [])].sort((a, b) => (b.is_primary - a.is_primary) || (a.display_order - b.display_order));
    return {
      ...p,
      image: imgs[0]?.image_url || '',
      imageCount: imgs.length,
      variantCount: p.product_variants.length,
      stock: p.product_variants.reduce((s, v) => s + (v.stock || 0), 0),
    };
  });
}

export async function fetchProductForEdit(id) {
  const { data, error } = await supabase
    .from('products')
    .select(`
      id, name, slug, description, base_price, compare_at_price, is_active, is_novios, collection, category_id,
      product_variants ( id, sku, label, color, size, material, price_modifier, stock ),
      product_images ( id, image_url, is_primary, display_order, variant_id )
    `)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  data.product_variants.sort((a, b) => (a.sku || '').localeCompare(b.sku || ''));
  data.product_images.sort((a, b) => (b.is_primary - a.is_primary) || (a.display_order - b.display_order));
  return data;
}

export async function isSlugTaken(slug, exceptId) {
  let q = supabase.from('products').select('id').eq('slug', slug);
  if (exceptId) q = q.neq('id', exceptId);
  const { data } = await q;
  return (data || []).length > 0;
}

export async function uniqueSlug(name, exceptId) {
  const base = slugify(name) || 'producto';
  let slug = base;
  for (let i = 2; await isSlugTaken(slug, exceptId); i++) slug = `${base}-${i}`;
  return slug;
}

const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

// Saves product fields and variants. `variants` items without `id` are new;
// `removedVariantIds` are deleted (or, if they already have orders, left at stock 0).
export async function saveProduct(product, variants, removedVariantIds = []) {
  const fields = {
    name: product.name.trim(),
    slug: product.slug.trim(),
    description: product.description?.trim() || null,
    base_price: Number(product.base_price),
    compare_at_price: numOrNull(product.compare_at_price),
    category_id: numOrNull(product.category_id),
    collection: product.collection?.trim() || null,
    is_active: !!product.is_active,
    is_novios: !!product.is_novios,
  };

  let productId = product.id;
  if (productId) {
    const { error } = await supabase.from('products').update(fields).eq('id', productId);
    if (error) throw error;
  } else {
    const { data, error } = await supabase.from('products').insert(fields).select('id').single();
    if (error) throw error;
    productId = data.id;
  }

  const warnings = [];
  for (const vid of removedVariantIds) {
    const { error } = await supabase.from('product_variants').delete().eq('id', vid);
    if (error) {
      // Variant already used in an order: keep it for the order history, just empty its stock.
      await supabase.from('product_variants').update({ stock: 0 }).eq('id', vid);
      warnings.push('Una opción no se pudo eliminar porque ya tiene pedidos; quedó con stock 0.');
    }
  }

  for (const v of variants) {
    const row = {
      label: v.label?.trim() || 'Estándar',
      color: v.color?.trim() || null,
      price_modifier: Number(v.price_modifier) || 0,
      stock: Math.max(0, parseInt(v.stock, 10) || 0),
    };
    if (v.id) {
      const { error } = await supabase.from('product_variants').update(row).eq('id', v.id);
      if (error) throw error;
    } else {
      const sku = `${fields.slug}-${Math.random().toString(36).slice(2, 7)}`;
      const { error } = await supabase.from('product_variants').insert({ ...row, sku, product_id: productId });
      if (error) throw error;
    }
  }

  return { id: productId, warnings };
}

export async function deleteProduct(id) {
  const { data: imgs } = await supabase.from('product_images').select('image_url').eq('product_id', id);
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error('Este producto ya tiene pedidos y no se puede eliminar. Puedes ocultarlo de la tienda.');
    }
    throw error;
  }
  const paths = (imgs || []).map((i) => storagePath(i.image_url)).filter(Boolean);
  if (paths.length) await supabase.storage.from(PRODUCT_BUCKET).remove(paths);
}

// ---------- Images ----------

export function storagePath(url) {
  const i = url ? url.indexOf(PUBLIC_PREFIX) : -1;
  return i >= 0 ? decodeURIComponent(url.slice(i + PUBLIC_PREFIX.length)) : null;
}

// Resizes to max 1400px and converts to WebP in the browser before upload.
async function toWebp(file, max = 1400, quality = 0.82) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', quality));
  return blob || file;
}

export async function uploadProductImage(productId, slug, file, nextOrder) {
  if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen.');
  const blob = await toWebp(file);
  const path = `${slug}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}.webp`;
  const { error: upErr } = await supabase.storage.from(PRODUCT_BUCKET).upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000' });
  if (upErr) throw upErr;
  const url = supabase.storage.from(PRODUCT_BUCKET).getPublicUrl(path).data.publicUrl;
  const { data, error } = await supabase
    .from('product_images')
    .insert({ product_id: productId, image_url: url, display_order: nextOrder, is_primary: nextOrder === 0 })
    .select('id, image_url, is_primary, display_order, variant_id')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteProductImage(img) {
  const { error } = await supabase.from('product_images').delete().eq('id', img.id);
  if (error) throw error;
  const path = storagePath(img.image_url);
  if (path) await supabase.storage.from(PRODUCT_BUCKET).remove([path]);
}

// Persists order (array position), primary (first) and variant links.
export async function saveImageOrder(images) {
  for (let i = 0; i < images.length; i++) {
    const { error } = await supabase
      .from('product_images')
      .update({ display_order: i, is_primary: i === 0, variant_id: images[i].variant_id || null })
      .eq('id', images[i].id);
    if (error) throw error;
  }
}
