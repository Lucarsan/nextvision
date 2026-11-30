-- Data da compra da peça na OS (para conferir garantia e histórico da joia).
ALTER TABLE jewelry_services ADD COLUMN IF NOT EXISTS purchased_on date;
