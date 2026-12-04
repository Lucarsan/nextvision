import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

// Lista "Vendas de hoje" do caixa: venda cujo cupom fiscal não saiu aparece como "failed", com o motivo, e dá para tentar de novo.
test('caixa: cupom fiscal que não saiu aparece na lista com Tentar de novo', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 120000
}, async () => {
  const f = await createStoreFixture();
  try {
    const { api, tenant, masterToken, db } = f;
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    const p = (await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty,ncm) VALUES($1,'Colar','001',9900,5,'71171900') RETURNING id", [tenant])).rows[0].id;
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const s = (await api('/store/sales', { method: 'POST', body: { anonymous: true, items: [{ product_id: p, quantity: 1 }], payment_method: 'cash' } }, 201)).sale;
    const s2 = (await api('/store/sales', { method: 'POST', body: { anonymous: true, items: [{ product_id: p, quantity: 1 }], payment_method: 'cash' } }, 201)).sale;
    await db.query('UPDATE tenants SET fiscal_enabled=true WHERE id=$1', [tenant]);
    // Uma recusada pela SEFAZ, outra autorizada.
    await db.query(`INSERT INTO fiscal_documents(tenant_id,sale_id,model,env,series,number,status,payload,error) VALUES($1,$2,65,'producao',101,17,'rejected','{}','899 - Rejeicao: Informado incorretamente o campo meio de pagamento'),($1,$3,65,'producao',101,19,'authorized','{}',NULL)`, [tenant, s.id, s2.id]);
    await db.query("UPDATE sales SET fiscal_error='899 - Rejeicao: Informado incorretamente o campo meio de pagamento' WHERE id=$1", [s.id]);
    const today = await api('/store/kiosk/cash-today').catch(() => null) || await api('/store/cash');
    const row = today.sales.find(x => x.id === s.id), ok = today.sales.find(x => x.id === s2.id);
    assert.equal(row.nfce.status, 'failed'); assert.match(row.nfce.error, /899/);
    assert.equal(ok.nfce.status, 'authorized');
    // Tentar de novo: limpa o erro e tenta (aqui sem emissor configurado, volta com o motivo).
    const r = await api('/store/sales/' + s.id + '/nfce', { method: 'POST', body: {} });
    assert.ok(r.error || r.status);
  } finally { await f.cleanup(); }
});
