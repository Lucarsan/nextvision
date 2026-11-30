-- Comprovante de sangria (Audace, 30/11/2026): quem fez (PIN) fica guardado no lançamento, para imprimir e enviar.
-- Lançamentos antigos têm o nome só no texto ("motivo · por Fulana"); o comprovante usa os dois.
ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS performed_by uuid REFERENCES users(id) ON DELETE SET NULL;
