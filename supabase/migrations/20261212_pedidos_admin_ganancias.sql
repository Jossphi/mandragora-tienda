-- ==============================================
-- Panel de pedidos y ganancias
-- - Costo de cada producto y costo congelado en cada venta (para ganancias)
-- - Historial de estados de cada pedido (visible para el cliente)
-- - admin_set_order_status(): cambio de estado seguro, con seguimiento,
--   nota y devolución automática de stock al cancelar
-- ==============================================

-- Costs and internal notes live in separate admin-only tables, so customers
-- (who can read products, their order items and their orders) never see them.
CREATE TABLE IF NOT EXISTS product_costs (
  product_id UUID PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  cost_price DECIMAL(10, 2) NOT NULL CHECK (cost_price >= 0),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);
CREATE TABLE IF NOT EXISTS order_item_costs (
  order_item_id UUID PRIMARY KEY REFERENCES order_items(id) ON DELETE CASCADE,
  unit_cost DECIMAL(10, 2) NOT NULL
);
CREATE TABLE IF NOT EXISTS order_admin_notes (
  order_id UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  notes TEXT,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);
ALTER TABLE product_costs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_item_costs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_admin_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admin_all" ON product_costs;
DROP POLICY IF EXISTS "admin_all" ON order_item_costs;
DROP POLICY IF EXISTS "admin_all" ON order_admin_notes;
CREATE POLICY "admin_all" ON product_costs     FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "admin_all" ON order_item_costs  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "admin_all" ON order_admin_notes FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
REVOKE ALL ON product_costs, order_item_costs, order_admin_notes FROM anon;

CREATE TABLE IF NOT EXISTS order_status_history (
  id BIGSERIAL PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status_id INTEGER NOT NULL REFERENCES order_statuses(id),
  note TEXT,
  changed_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS order_status_history_order_idx ON order_status_history (order_id, created_at);

ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "history_select_own" ON order_status_history;
CREATE POLICY "history_select_own" ON order_status_history FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.is_admin())));
REVOKE INSERT, UPDATE, DELETE ON order_status_history FROM anon, authenticated;

-- Existing orders: start their history with the current status.
INSERT INTO order_status_history (order_id, status_id, note, created_at)
SELECT o.id, o.status_id, 'Pedido registrado', o.created_at
  FROM orders o
 WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id);


-- ---------- place_order: also stores unit_cost and the first history entry ----------
CREATE OR REPLACE FUNCTION public.place_order(p_payment_method text, p_shipping jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_dept departments%ROWTYPE;
  v_subtotal numeric := 0;
  v_order_id uuid;
  v_order_number int;
  v_count int;
  v_bad text;
  v_status int := (SELECT id FROM order_statuses WHERE code = 'pending_payment');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para comprar';
  END IF;
  IF p_payment_method NOT IN ('yape', 'plin') THEN
    RAISE EXCEPTION 'Método de pago no válido';
  END IF;
  IF coalesce(trim(p_shipping->>'full_name'), '') = ''
     OR coalesce(trim(p_shipping->>'phone'), '') = ''
     OR coalesce(trim(p_shipping->>'district'), '') = ''
     OR coalesce(trim(p_shipping->>'address'), '') = '' THEN
    RAISE EXCEPTION 'Completa tus datos de envío';
  END IF;

  SELECT * INTO v_dept FROM departments
   WHERE id = (p_shipping->>'department_id')::int AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selecciona un departamento válido';
  END IF;

  SELECT count(*) INTO v_count FROM cart_items WHERE user_id = v_uid;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'Tu carrito está vacío';
  END IF;

  SELECT p.name INTO v_bad
    FROM cart_items c
    JOIN product_variants v ON v.id = c.variant_id
    JOIN products p ON p.id = v.product_id
   WHERE c.user_id = v_uid AND (NOT p.is_active OR v.stock < c.quantity)
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'No hay stock suficiente de %', v_bad;
  END IF;

  SELECT sum((p.base_price + coalesce(v.price_modifier, 0)) * c.quantity) INTO v_subtotal
    FROM cart_items c
    JOIN product_variants v ON v.id = c.variant_id
    JOIN products p ON p.id = v.product_id
   WHERE c.user_id = v_uid;

  INSERT INTO orders (user_id, status_id, payment_method, subtotal, shipping_cost, total_amount, shipping_address)
  VALUES (
    v_uid, v_status, p_payment_method, v_subtotal, v_dept.shipping_cost, v_subtotal + v_dept.shipping_cost,
    jsonb_build_object(
      'full_name', trim(p_shipping->>'full_name'),
      'phone', trim(p_shipping->>'phone'),
      'department_id', v_dept.id,
      'department', v_dept.name,
      'district', trim(p_shipping->>'district'),
      'address', trim(p_shipping->>'address'),
      'reference', coalesce(trim(p_shipping->>'reference'), '')
    )
  )
  RETURNING id, order_number INTO v_order_id, v_order_number;

  INSERT INTO order_items (order_id, variant_id, quantity, unit_price)
  SELECT v_order_id, c.variant_id, c.quantity, p.base_price + coalesce(v.price_modifier, 0)
    FROM cart_items c
    JOIN product_variants v ON v.id = c.variant_id
    JOIN products p ON p.id = v.product_id
   WHERE c.user_id = v_uid;

  -- Freeze today's cost for the profit report.
  INSERT INTO order_item_costs (order_item_id, unit_cost)
  SELECT oi.id, pc.cost_price
    FROM order_items oi
    JOIN product_variants v ON v.id = oi.variant_id
    JOIN product_costs pc ON pc.product_id = v.product_id
   WHERE oi.order_id = v_order_id;

  UPDATE product_variants v SET stock = v.stock - c.quantity
    FROM cart_items c
   WHERE c.user_id = v_uid AND c.variant_id = v.id;

  DELETE FROM cart_items WHERE user_id = v_uid;

  INSERT INTO order_status_history (order_id, status_id, note, changed_by)
  VALUES (v_order_id, v_status, 'Pedido registrado', v_uid);

  UPDATE profiles SET
    full_name = trim(p_shipping->>'full_name'),
    phone = trim(p_shipping->>'phone'),
    department_id = v_dept.id,
    district = trim(p_shipping->>'district'),
    address = trim(p_shipping->>'address'),
    reference = coalesce(trim(p_shipping->>'reference'), '')
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_subtotal,
    'shipping_cost', v_dept.shipping_cost,
    'total', v_subtotal + v_dept.shipping_cost
  );
END;
$$;

-- ---------- attach_payment_receipt: also logs history ----------
CREATE OR REPLACE FUNCTION public.attach_payment_receipt(p_order_id uuid, p_path text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_status int := (SELECT id FROM order_statuses WHERE code = 'payment_uploaded');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión';
  END IF;
  IF split_part(p_path, '/', 1) <> auth.uid()::text THEN
    RAISE EXCEPTION 'Archivo no válido';
  END IF;
  UPDATE orders SET
    payment_receipt_url = p_path,
    status_id = v_status,
    updated_at = timezone('utc', now())
  WHERE id = p_order_id
    AND user_id = auth.uid()
    AND status_id IN (SELECT id FROM order_statuses WHERE code IN ('pending_payment', 'payment_uploaded'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  INSERT INTO order_status_history (order_id, status_id, note, changed_by)
  VALUES (p_order_id, v_status, 'Comprobante de pago subido', auth.uid());
END;
$$;

-- ---------- admin_set_order_status ----------
-- Changes status, tracking number and internal notes. Cancelling returns the
-- stock; un-cancelling takes it again (fails if there is not enough).
CREATE OR REPLACE FUNCTION public.admin_set_order_status(
  p_order_id uuid,
  p_status_code text,
  p_note text DEFAULT NULL,
  p_tracking text DEFAULT NULL,
  p_admin_notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_old_code text;
  v_new_status int;
  v_cancel int := (SELECT id FROM order_statuses WHERE code = 'cancelled');
  v_bad text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  SELECT code INTO v_old_code FROM order_statuses WHERE id = v_order.status_id;

  SELECT id INTO v_new_status FROM order_statuses WHERE code = p_status_code;
  IF v_new_status IS NULL THEN
    RAISE EXCEPTION 'Estado no válido';
  END IF;

  IF v_new_status = v_cancel AND v_order.status_id <> v_cancel THEN
    UPDATE product_variants v SET stock = v.stock + oi.quantity
      FROM order_items oi WHERE oi.order_id = p_order_id AND oi.variant_id = v.id;
  ELSIF v_order.status_id = v_cancel AND v_new_status <> v_cancel THEN
    SELECT p.name INTO v_bad
      FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id
     WHERE oi.order_id = p_order_id AND v.stock < oi.quantity LIMIT 1;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'No hay stock suficiente de % para reactivar el pedido', v_bad;
    END IF;
    UPDATE product_variants v SET stock = v.stock - oi.quantity
      FROM order_items oi WHERE oi.order_id = p_order_id AND oi.variant_id = v.id;
  END IF;

  UPDATE orders SET
    status_id = v_new_status,
    tracking_number = CASE WHEN p_tracking IS NULL THEN tracking_number ELSE nullif(trim(p_tracking), '') END,
    updated_at = timezone('utc', now())
  WHERE id = p_order_id;

  IF p_admin_notes IS NOT NULL THEN
    INSERT INTO order_admin_notes (order_id, notes, updated_at)
    VALUES (p_order_id, nullif(trim(p_admin_notes), ''), timezone('utc', now()))
    ON CONFLICT (order_id) DO UPDATE SET notes = excluded.notes, updated_at = excluded.updated_at;
  END IF;

  IF v_new_status <> v_order.status_id OR coalesce(trim(p_note), '') <> '' THEN
    INSERT INTO order_status_history (order_id, status_id, note, changed_by)
    VALUES (p_order_id, v_new_status, nullif(trim(p_note), ''), auth.uid());
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_order_status(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_order_status(uuid, text, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.place_order(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.attach_payment_receipt(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_order(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attach_payment_receipt(uuid, text) TO authenticated;
