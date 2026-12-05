-- Leva e traz com taxa automática (Alê Pet's, 05/12/2026): distância de carro da loja até o tutor.
-- O ponto do tutor vem do GPS do celular, do pin do WhatsApp ou do endereço (mapa gratuito OpenStreetMap)
-- e fica guardado no cadastro: da segunda vez a taxa sai sem consultar nada.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS geo_lat double precision;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS geo_lng double precision;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS geo_address text;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS geo_km numeric(6,2);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS geo_source text CHECK (geo_source IS NULL OR geo_source IN ('gps', 'pin', 'address'));
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS transport_km numeric(6,2);
