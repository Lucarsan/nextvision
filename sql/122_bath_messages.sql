-- Banho em dia (Alê Pet's, 05/12/2026): aviso "faz X dias do último banho" enviado pelo WhatsApp da loja.
-- Fica em customer_messages com kind 'bath' e campaign 'bath:<nome do pet>' para mostrar "avisado em" em qualquer aparelho.
ALTER TABLE customer_messages DROP CONSTRAINT IF EXISTS customer_messages_kind_check;
ALTER TABLE customer_messages ADD CONSTRAINT customer_messages_kind_check CHECK (kind IN ('status', 'offer', 'cashback', 'bath'));
