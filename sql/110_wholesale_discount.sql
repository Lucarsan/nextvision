-- Desconto lojista (Audace, 30/11/2026): no caixa, "Aplicar desconto para lojista" pede o CNPJ da empresa,
-- consulta na hora na Receita (BrasilAPI / CNPJ.ws / ReceitaWS) e, se estiver ATIVA, aplica o desconto por categoria.
-- - store_networks.wholesale_rules: categorias da rede (ordem = prioridade), cada uma com o % e as palavras do nome
--   da peça (ou a família) que a identificam. NULL = rede sem desconto lojista (o botão não aparece).
-- - cnpj_lookups: última consulta de cada CNPJ (situação, razão social), para conferir na hora de gravar a venda.
-- - sales.wholesale_cnpj / wholesale_name: a venda com desconto lojista guarda para qual empresa foi.
ALTER TABLE store_networks ADD COLUMN IF NOT EXISTS wholesale_rules jsonb;

CREATE TABLE IF NOT EXISTS cnpj_lookups (
  cnpj text PRIMARY KEY CHECK (cnpj ~ '^[0-9]{14}$'),
  name text,
  trade_name text,
  status text,
  active boolean NOT NULL DEFAULT false,
  city text,
  uf text,
  source text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  checked_by_tenant uuid REFERENCES tenants(id) ON DELETE SET NULL
);

ALTER TABLE sales ADD COLUMN IF NOT EXISTS wholesale_cnpj text CHECK (wholesale_cnpj IS NULL OR wholesale_cnpj ~ '^[0-9]{14}$');
ALTER TABLE sales ADD COLUMN IF NOT EXISTS wholesale_name text CHECK (wholesale_name IS NULL OR length(wholesale_name) <= 200);
CREATE INDEX IF NOT EXISTS idx_sales_wholesale ON sales(tenant_id, wholesale_cnpj) WHERE wholesale_cnpj IS NOT NULL;

-- Tabela da Audace (papel no quiosque): Aço 20%, Semijoias 20%, Prata 10%, Tungstênio 10%, Alianças 10%, Relógios 5%.
-- O material está no nome da peça (as famílias são tipo de peça: BRINCOS, COLAR...). Peça sem material no nome = semijoia.
UPDATE store_networks SET wholesale_rules = '[
  {"key":"none","label":"Vale-compra","percent":0,"match":"\\bVALE[ -]?(COMPRA|PRESENTE)\\b"},
  {"key":"relogio","label":"Relógios","percent":5,"match":"\\bRELOGIO"},
  {"key":"alianca","label":"Alianças","percent":10,"family":"ALIANCA","match":"\\bALIANCA"},
  {"key":"tungstenio","label":"Tungstênio","percent":10,"match":"\\bTUNGST"},
  {"key":"prata","label":"Prata","percent":10,"match":"\\b(PRATA|925)\\b"},
  {"key":"aco","label":"Aço","percent":20,"match":"\\b(ACO|INOX)\\b"},
  {"key":"semijoia","label":"Semijoias","percent":20,"default":true}
]'::jsonb
WHERE slug = 'audace' AND wholesale_rules IS NULL;
