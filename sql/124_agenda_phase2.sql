-- Agenda, fase 2 (Alê Pet's, 05/12/2026):
-- 1. Repetir: agendamentos da mesma série (toda semana, a cada 15 dias, a cada 4 semanas).
-- 2. Pacotes: o tutor compra N banhos; cada atendimento pelo pacote gasta 1 quando o pet chega.
-- 3. Leva e traz: buscar e/ou entregar o pet, com horário, endereço e corrida feita.
-- 4. Pedido pelo link: o tutor pede o horário numa página da loja; fica "pedido" até a atendente aceitar.
CREATE TABLE IF NOT EXISTS pet_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  pet_id uuid REFERENCES customer_pets(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  total_uses integer NOT NULL CHECK (total_uses BETWEEN 1 AND 100),
  price_cents integer CHECK (price_cents IS NULL OR price_cents BETWEEN 0 AND 100000000),
  expires_on date,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 300),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  canceled_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_pet_packages_customer ON pet_packages(tenant_id, customer_id) WHERE canceled_at IS NULL;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS series_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS package_id uuid REFERENCES pet_packages(id) ON DELETE SET NULL;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS transport text NOT NULL DEFAULT 'none' CHECK (transport IN ('none', 'pickup', 'dropoff', 'both'));
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS pickup_time time;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS dropoff_time time;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS address text NOT NULL DEFAULT '' CHECK (length(address) <= 300);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS pickup_done_at timestamptz;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS dropoff_done_at timestamptz;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online'));
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_status_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_status_check CHECK (status IN ('requested', 'scheduled', 'confirmed', 'arrived', 'no_show', 'canceled'));
CREATE INDEX IF NOT EXISTS idx_appointments_series ON appointments(tenant_id, series_id) WHERE series_id IS NOT NULL;

-- Uso do pacote: um por atendimento (o pet chegou) ou lançado à mão.
CREATE TABLE IF NOT EXISTS package_uses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES pet_packages(id) ON DELETE CASCADE,
  appointment_id uuid UNIQUE REFERENCES appointments(id) ON DELETE SET NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_package_uses ON package_uses(tenant_id, package_id);
