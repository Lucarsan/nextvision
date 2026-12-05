-- Ofertas no link (Alê Pet's, 05/12/2026): a loja escolhe o que oferecer ao tutor (petisco, hidratação, tag NFC…)
-- no link de agendamento e na página de acompanhamento ao vivo. O tutor pede; a atendente lança no caixa.
CREATE TABLE IF NOT EXISTS link_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 60),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 140),
  price_cents integer NOT NULL CHECK (price_cents BETWEEN 0 AND 10000000),
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  catalog_id uuid REFERENCES service_catalog(id) ON DELETE SET NULL,
  photo bytea, photo_type text CHECK (photo_type IS NULL OR photo_type IN ('image/jpeg', 'image/png', 'image/webp')),
  show_booking boolean NOT NULL DEFAULT true,
  show_live boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_link_offers_tenant ON link_offers(tenant_id, active, position);

-- Pedido do tutor na página do acompanhamento (pet já na loja).
CREATE TABLE IF NOT EXISTS offer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  offer_id uuid REFERENCES link_offers(id) ON DELETE SET NULL,
  title text NOT NULL, price_cents integer NOT NULL, qty integer NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 20),
  product_id uuid, catalog_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'added', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz, handled_by uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_offer_requests_pending ON offer_requests(tenant_id, status, created_at);

-- Banho + tosa no mesmo cadastro: os agendamentos do mesmo atendimento ficam num grupo e
-- dividem o mesmo pedido quando o pet chega (um "Chegou" só, um caixa só).
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS group_id uuid;
CREATE INDEX IF NOT EXISTS idx_appointments_group ON appointments(tenant_id, group_id) WHERE group_id IS NOT NULL;
DROP INDEX IF EXISTS uq_appointments_order;
CREATE INDEX IF NOT EXISTS idx_appointments_order ON appointments(order_id) WHERE order_id IS NOT NULL;
