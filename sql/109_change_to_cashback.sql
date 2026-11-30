-- Troco que vira cashback: na venda em dinheiro, o cliente pede para deixar o troco no saldo de cashback.
-- - sales.change_cashback_cents: quanto do troco ficou na loja como saldo (o dinheiro fica na gaveta).
-- - O saldo entra num lote de cashback próprio, ligado à venda por change_sale_id (sale_id é o do cashback ganho).
-- - Cancelar a venda anula esse lote (o cliente recebe o troco de volta junto com o dinheiro da venda).
ALTER TABLE sales ADD COLUMN IF NOT EXISTS change_cashback_cents integer NOT NULL DEFAULT 0
  CHECK (change_cashback_cents BETWEEN 0 AND 100000000);
ALTER TABLE cashback_lots ADD COLUMN IF NOT EXISTS change_sale_id uuid UNIQUE REFERENCES sales(id);
