-- Troca/devolução de compra feita antes do sistema (Audace, 04/12/2026): sem código de venda, a vendedora registra
-- a cliente, a data da compra, as peças que voltaram e anexa a foto do certificado de garantia (obrigatória) e da
-- nota fiscal. Supervisores e gestão veem tudo no painel da rede, com as fotos e quem fez.
ALTER TABLE warranty_claims ALTER COLUMN sale_id DROP NOT NULL;
ALTER TABLE warranty_claims ADD COLUMN IF NOT EXISTS legacy_customer_id uuid REFERENCES customers(id);
ALTER TABLE warranty_claims ADD COLUMN IF NOT EXISTS legacy_purchased_on date;
ALTER TABLE warranty_claims ADD COLUMN IF NOT EXISTS legacy_unit_id uuid REFERENCES tenants(id);
ALTER TABLE warranty_claims ADD COLUMN IF NOT EXISTS legacy_ref text CHECK (legacy_ref IS NULL OR length(legacy_ref) <= 60);
ALTER TABLE warranty_claims DROP CONSTRAINT IF EXISTS warranty_claims_sale_or_legacy;
ALTER TABLE warranty_claims ADD CONSTRAINT warranty_claims_sale_or_legacy CHECK (sale_id IS NOT NULL OR (legacy_customer_id IS NOT NULL AND legacy_purchased_on IS NOT NULL));
ALTER TABLE warranty_returns ALTER COLUMN sale_item_id DROP NOT NULL;

-- Fotos (certificado e nota fiscal) no armazenamento de arquivos privado; aqui só a referência.
CREATE TABLE IF NOT EXISTS warranty_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  claim_id uuid REFERENCES warranty_claims(id),
  kind text NOT NULL CHECK (kind IN ('certificado', 'nota_fiscal')),
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_warranty_attachments_claim ON warranty_attachments(claim_id);
