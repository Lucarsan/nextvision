-- OS da joalheria (Audace): dados da compra da peça em todos os tipos de OS e o tipo da OS.
-- product_code: código da etiqueta do produto (o nome vem do catálogo, quando a peça está cadastrada).
-- purchase_price_cents: quanto a cliente pagou na peça quando comprou.
-- billing: 'analise' = a peça vai para análise (garantia; o valor, se houver, sai depois);
--          'paga'    = serviço cobrado da cliente.
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS product_code text CHECK (product_code IS NULL OR length(product_code) <= 64);
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS product_name text CHECK (product_name IS NULL OR length(product_name) <= 200);
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS purchase_price_cents integer CHECK (purchase_price_cents IS NULL OR purchase_price_cents BETWEEN 0 AND 100000000);
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS billing text NOT NULL DEFAULT 'paga' CHECK (billing IN ('analise', 'paga'));
