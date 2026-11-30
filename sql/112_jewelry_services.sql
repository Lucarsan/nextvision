-- Serviços da joalheria (Audace): ordens de serviço de conserto, banho de ouro, limpeza e ajuste.
-- Substitui a planilha de OS de cada unidade. A OS fica ligada à cliente (cadastro da rede), à unidade
-- e a quem abriu (PIN). Situações: aguardando (peça no conserto) → pronta (voltou para a loja) →
-- entregue (cliente retirou). cancelada: lançada errado ou desistência.
-- A cliente recebe a OS pelo WhatsApp do quiosque (link público /os/<código>) como prova de que deixou a peça.
-- Mercadoria não retirada em 90 dias da data de entrega pode ser colocada à venda (regra impressa na OS).
CREATE TABLE IF NOT EXISTS jewelry_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  number text NOT NULL CHECK (length(number) BETWEEN 1 AND 20),
  public_code text NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'conserto' CHECK (kind IN ('conserto', 'banho', 'limpeza', 'ajuste', 'outro')),
  customer_id uuid REFERENCES customers(id),
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 120),
  customer_phone text,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  items jsonb NOT NULL DEFAULT '[]',
  price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents BETWEEN 0 AND 100000000),
  deposit_cents integer NOT NULL DEFAULT 0 CHECK (deposit_cents BETWEEN 0 AND 100000000),
  deposit_method text CHECK (deposit_method IN ('cash', 'pix', 'debit', 'credit', 'other')),
  paid_cents integer NOT NULL DEFAULT 0 CHECK (paid_cents BETWEEN 0 AND 100000000),
  paid_method text CHECK (paid_method IN ('cash', 'pix', 'debit', 'credit', 'other')),
  received_on date NOT NULL,
  due_on date,
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando', 'pronta', 'entregue', 'cancelada')),
  sent_at timestamptz,
  ready_at timestamptz,
  notified_at timestamptz,
  delivered_at timestamptz,
  canceled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  seller_id uuid REFERENCES users(id),
  created_by uuid REFERENCES users(id),
  imported boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jewelry_services_tenant ON jewelry_services(tenant_id, status, received_on DESC);
CREATE INDEX IF NOT EXISTS idx_jewelry_services_customer ON jewelry_services(customer_id) WHERE customer_id IS NOT NULL;
-- Linha do tempo da OS (quem fez o quê): abertura, envio, retorno, aviso, entrega, edição, cancelamento.
CREATE TABLE IF NOT EXISTS jewelry_service_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES jewelry_services(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (length(action) <= 40),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jewelry_service_events ON jewelry_service_events(service_id, created_at);
-- O sinal e o restante pagos em dinheiro entram na gaveta como suprimento (cash_movements), ligados à OS.
ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES jewelry_services(id);
