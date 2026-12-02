-- Fechamento automático do caixa (Geração Imports, 02/12/2026): no horário definido (hora de Brasília),
-- todo dia, o caixa que ficou aberto é fechado pelo sistema com o dinheiro esperado calculado.
-- O dinheiro da gaveta não é contado (counted_cash_cents fica vazio). Desligado por padrão (NULL).
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS cash_auto_close_time time;
-- Caixa fechado pelo sistema, e não por uma pessoa.
ALTER TABLE cash_sessions ADD COLUMN IF NOT EXISTS closed_automatically boolean NOT NULL DEFAULT false;
