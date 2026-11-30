-- Nome de exibição: como a pessoa prefere ser chamada no caixa (botões, PIN, listas, cupom).
-- O nome completo (users.name) nunca muda por aqui; a vendedora escolhe o dela em "Meu dia", confirmando com o próprio PIN.
-- Vazio (NULL) = mostra o primeiro nome do cadastro, como antes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 30);
