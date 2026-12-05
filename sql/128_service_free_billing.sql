-- OS da joalheria (Audace, 05/12/2026): consertos normalmente não são cobrados (garantia ou cortesia da loja).
-- billing: 'garantia' e 'cortesia' = sem custo para a cliente (sem valor e sem sinal); 'analise' e 'paga' continuam.
ALTER TABLE jewelry_services DROP CONSTRAINT IF EXISTS jewelry_services_billing_check;
ALTER TABLE jewelry_services ADD CONSTRAINT jewelry_services_billing_check CHECK (billing IN ('garantia', 'cortesia', 'analise', 'paga'));
