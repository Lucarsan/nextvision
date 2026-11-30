-- Acréscimo e frete na venda (Audace, 30/11/2026): valores livres somados ao total, como o desconto ao contrário.
-- sales.total_cents já inclui os dois; os itens ficam com o valor das peças (frete e acréscimo não geram cashback).
ALTER TABLE sales ADD COLUMN IF NOT EXISTS surcharge_cents integer NOT NULL DEFAULT 0 CHECK (surcharge_cents BETWEEN 0 AND 100000000);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS shipping_cents integer NOT NULL DEFAULT 0 CHECK (shipping_cents BETWEEN 0 AND 100000000);
