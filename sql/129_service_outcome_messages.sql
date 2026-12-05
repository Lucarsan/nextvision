-- Retorno da OS (Audace, 05/12/2026): a mensagem de "peça pronta" depende do resultado.
-- outcome: reparada (conserto feito), credito (troca liberada, vira crédito), sem_reparo (não foi possível recuperar),
-- troca_negada (troca não autorizada por marcas de uso). credit_cents: valor do crédito liberado.
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS outcome text;
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS credit_cents integer;
ALTER TABLE jewelry_services DROP CONSTRAINT IF EXISTS jewelry_services_outcome_check;
ALTER TABLE jewelry_services ADD CONSTRAINT jewelry_services_outcome_check CHECK (outcome IS NULL OR outcome IN ('reparada', 'credito', 'sem_reparo', 'troca_negada'));
ALTER TABLE jewelry_services DROP CONSTRAINT IF EXISTS jewelry_services_credit_check;
ALTER TABLE jewelry_services ADD CONSTRAINT jewelry_services_credit_check CHECK (credit_cents IS NULL OR credit_cents >= 0);
-- Onde a cliente retira a peça, como aparece nas mensagens (ex.: "Shopping Brisa").
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS store_place text;
