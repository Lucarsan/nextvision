-- Painel "Maquininhas" da rede (Audace, 05/12/2026): o caixa de cada unidade informa o estado do pinpad Stone
-- (vigia do tef-client.js) a cada mudança e a cada minuto. Sem sinal há alguns minutos = caixa fechado no PC.
CREATE TABLE IF NOT EXISTS tef_pinpad_status (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- ok: pinpad ativado (carga de tabelas feita); reconnecting: refazendo a ativação; off: o PC não encontra/ativa o pinpad;
  -- slim_off: o programa AutoTEF não responde no PC.
  status text NOT NULL CHECK (status IN ('ok', 'reconnecting', 'off', 'slim_off')),
  serial text CHECK (serial IS NULL OR length(serial) <= 40),
  port text CHECK (port IS NULL OR length(port) <= 40),
  message text CHECK (message IS NULL OR length(message) <= 300),
  changed_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);
