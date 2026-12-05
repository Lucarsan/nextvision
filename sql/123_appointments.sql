-- Agenda de serviços (Alê Pet's, 05/12/2026): o tutor chama no WhatsApp e a atendente marca na agenda.
-- Colunas por tipo de serviço (banho, tosa, veterinário…), configuráveis em tenants.agenda_settings.
-- O agendamento vira pedido quando o pet chega (pelo caixa) e o pagamento é lido do pedido (venda ou "a receber").
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS agenda_settings jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(agenda_settings) = 'object');

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  pet_id uuid REFERENCES customer_pets(id) ON DELETE SET NULL,
  pet_name text NOT NULL DEFAULT '' CHECK (length(pet_name) <= 80),
  column_key text NOT NULL CHECK (length(column_key) BETWEEN 1 AND 30),
  starts_at timestamptz NOT NULL,
  duration_min integer NOT NULL DEFAULT 60 CHECK (duration_min BETWEEN 10 AND 720),
  services jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(services) = 'array'),
  total_cents integer CHECK (total_cents IS NULL OR total_cents BETWEEN 0 AND 100000000),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'confirmed', 'arrived', 'no_show', 'canceled')),
  order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  confirm_sent_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appointments_day ON appointments(tenant_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_customer ON appointments(tenant_id, customer_id, starts_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_order ON appointments(order_id) WHERE order_id IS NOT NULL;
