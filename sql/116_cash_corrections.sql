-- Aba "Caixas" da supervisão (Audace, 01/12/2026): correções em qualquer caixa, aberto ou fechado, de qualquer dia.
-- Cada alteração fica registrada (quem, quando, o quê, antes → depois, efeito no dinheiro esperado e motivo)
-- e aparece para o dono da rede nos Relatórios, até ele marcar como vista.
CREATE TABLE IF NOT EXISTS cash_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES cash_sessions(id),
  action text NOT NULL CHECK (action IN ('opening', 'counted', 'close', 'add_movement', 'edit_movement', 'cancel_movement', 'sale_payment')),
  sale_id uuid REFERENCES sales(id),
  movement_id uuid REFERENCES cash_movements(id),
  old_value text,
  new_value text,
  expected_before_cents integer,
  expected_after_cents integer,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  seen_by uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_cash_corrections_session ON cash_corrections(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cash_corrections_tenant ON cash_corrections(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cash_corrections_unseen ON cash_corrections(tenant_id) WHERE seen_at IS NULL;
-- Lançamento feito pela supervisão (ajuste), para aparecer marcado no caixa e no quiosque.
ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS by_supervision boolean NOT NULL DEFAULT false;
-- Caixa fechado pela supervisão (pela aba Caixas), e não no quiosque.
ALTER TABLE cash_sessions ADD COLUMN IF NOT EXISTS closed_by_supervision boolean NOT NULL DEFAULT false;
