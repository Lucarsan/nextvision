-- Metas por tipo: serviços, produtos ou tudo (total vendido). Antes só havia meta de serviços.
-- Lojas de rede: a meta lançada pelo painel da rede e lida no quiosque sempre foi sobre o total vendido,
-- então as metas que já existem nessas lojas passam a ser do tipo "all".
ALTER TABLE store_goals ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'services'
  CHECK (kind IN ('services', 'products', 'all'));
UPDATE store_goals g SET kind = 'all' FROM tenants t WHERE t.id = g.tenant_id AND t.network_id IS NOT NULL AND g.kind = 'services';
DROP INDEX IF EXISTS ux_store_goals;
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_goals ON store_goals(tenant_id, month, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), kind);
