-- Regra de desconto por forma de pagamento (Audace, 04/12/2026): cliente comum até 10% no dinheiro e 5% no Pix
-- (débito/crédito sem desconto); funcionária até 50% (com o PIN dela); desconto livre com o PIN da supervisão
-- (ex.: peça com avaria), com motivo. Lojista (CNPJ) segue a tabela por categoria.
-- NULL = regra antiga do quiosque (até 50% em qualquer forma).
-- Ex.: {"by_method":{"cash":10,"pix":5},"employee_max":50,"supervisor_free":true}
ALTER TABLE store_networks ADD COLUMN IF NOT EXISTS discount_policy jsonb;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_auth text CHECK (discount_auth IS NULL OR discount_auth IN ('employee', 'supervisor'));
ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_auth_by uuid REFERENCES users(id);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_reason text CHECK (discount_reason IS NULL OR length(discount_reason) <= 120);
