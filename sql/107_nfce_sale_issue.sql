-- NFC-e das vendas do caixa: o que impediu a emissão (dados faltando) e quantas vezes o envio foi tentado.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS fiscal_error text CHECK (fiscal_error IS NULL OR length(fiscal_error) <= 1000);
ALTER TABLE fiscal_documents ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_fiscal_documents_open ON fiscal_documents(status, created_at) WHERE status IN ('pending', 'processing');
