-- Pedido de desconto à supervisão à distância (Audace, 04/12/2026): a vendedora pede pelo caixa
-- (desconto de funcionária ou livre, com o %), a supervisão logada no painel da rede vê uma janela,
-- confere e aprova ou recusa com o PIN dela. Aprovado vale para uma venda, por 30 minutos, até o % pedido.
CREATE TABLE IF NOT EXISTS discount_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('employee', 'supervisor')),
  employee_id uuid REFERENCES users(id),
  reason text CHECK (reason IS NULL OR length(reason) <= 120),
  pct integer NOT NULL CHECK (pct BETWEEN 1 AND 100),
  gross_cents integer NOT NULL CHECK (gross_cents > 0),
  items_summary text NOT NULL DEFAULT '' CHECK (length(items_summary) <= 300),
  requested_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'canceled')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  used_sale_id uuid REFERENCES sales(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX IF NOT EXISTS idx_discount_requests_pending ON discount_requests(tenant_id, created_at) WHERE status = 'pending';
ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_request_id uuid REFERENCES discount_requests(id);
