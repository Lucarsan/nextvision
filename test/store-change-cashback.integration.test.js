import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';

test('troco no cashback: soma ao saldo, entra na gaveta, cancela e tem regras', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, masterToken } = f;
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 5000 } }, 201);

    // Cashback desligado: recusa.
    const first = await api('/store/sales', { method: 'POST', body: { new_customer: { name: 'Djanira Gomes', phone: '85 98888-0001' }, total_cents: 1000, payment_method: 'pix' } }, 201);
    const dj = first.customer.id;
    assert.equal((await request('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 2100, payment_method: 'cash', change_to_cashback_cents: 400 } })).status, 409);

    await api('/store/sales/cashback', { method: 'PATCH', body: { cashback_enabled: true, cashback_percent: 5, cashback_max_use_percent: 30, cashback_valid_days: 90 } });
    // Já tem saldo de cashback (5% de R$ 30,00 = R$ 1,50).
    await api('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 3000, payment_method: 'pix' } }, 201);
    assert.equal((await api(`/store/sales/customers/${dj}`)).cashback.balance_cents, 150);

    // Caso real: venda de R$ 21,00, pagou com R$ 25,00 e deixou os R$ 4,00 no saldo.
    const s = await api('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 2100, payment_method: 'cash', change_to_cashback_cents: 400 } }, 201);
    assert.equal(s.sale.total_cents, 2100);
    assert.equal(s.sale.change_cashback_cents, 400);
    assert.equal(s.cashback.change_cents, 400);
    assert.equal(s.cashback.earned_cents, 105, 'cashback normal da venda continua');
    assert.equal(s.cashback.balance_cents, 150 + 105 + 400);
    assert.equal((await api(`/store/sales/${s.sale.id}/receipt`)).change_cashback_cents, 400);

    // Gaveta: R$ 50 de abertura + R$ 21 da venda + R$ 4 do troco que ficou.
    let cash = await api('/store/cash');
    assert.equal(cash.summary.change_cashback_cents, 400);
    assert.equal(cash.summary.expected_cash_cents, 5000 + 2100 + 400);
    assert.equal(cash.summary.cashback_earned_cents, 150 + 105, 'troco não conta como cashback gerado');

    // Regras: precisa de cliente, de dinheiro na venda e não vale em venda de outro dia.
    assert.equal((await request('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 2100, payment_method: 'cash', change_to_cashback_cents: 400 } })).status, 400);
    assert.equal((await request('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 2100, payment_method: 'pix', change_to_cashback_cents: 400 } })).status, 400);
    const yesterday = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    assert.equal((await request('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 2100, payment_method: 'cash', sold_on: yesterday, change_to_cashback_cents: 400 } })).status, 400);
    // Pagamento dividido com parte em dinheiro: vale.
    const sp = await api('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 3000, payments: [{ method: 'cash', amount_cents: 1000 }, { method: 'pix', amount_cents: 2000 }], change_to_cashback_cents: 50 } }, 201);
    assert.equal(sp.sale.change_cashback_cents, 50);
    // Cliente novo também pode.
    const nw = await api('/store/sales', { method: 'POST', body: { new_customer: { name: 'Cliente Novo', phone: '85 98888-0002' }, total_cents: 900, payment_method: 'cash', change_to_cashback_cents: 100 } }, 201);
    assert.equal(nw.cashback.change_cents, 100); assert.equal(nw.cashback.balance_cents, 100 + 45);

    // O saldo do troco pode ser usado na compra seguinte (dentro do limite por compra).
    const before = (await api(`/store/sales/customers/${dj}`)).cashback.balance_cents;
    const use = await api('/store/sales', { method: 'POST', body: { customer_id: dj, total_cents: 1000, payment_method: 'pix', cashback_use_cents: 300 } }, 201);
    assert.equal(use.sale.total_cents, 700);
    assert.equal((await api(`/store/sales/customers/${dj}`)).cashback.balance_cents, before - 300 + use.sale.cashback_earned_cents);

    // Cancelar a venda: o troco sai do saldo (vai de volta em dinheiro) e sai da gaveta esperada.
    const nc = await api(`/store/sales/${nw.sale.id}/cancel`, { method: 'POST', body: { reason: 'Lançada errada' } });
    assert.equal(nc.change_cashback_removed_cents, 100); assert.equal(nc.cashback_removed_cents, 45);
    assert.equal((await api(`/store/sales/customers/${nw.customer.id}`)).cashback.balance_cents, 0);
    cash = await api('/store/cash');
    assert.equal(cash.summary.change_cashback_cents, 400 + 50);
  } finally { await f.cleanup(); }
});

test('reposição: em ordem natural e agrupada por tipo (sem diferenciar maiúscula/acento)', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, tenant, masterToken } = f;
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const sup = await api('/store/products', { method: 'POST', body: { name: 'Carregador', barcode: 'CAR', price_cents: 3000, stock_qty: 10, supplier: 'Fornecedor X' } }, 201);
    const p3d = await api('/store/products', { method: 'POST', body: { name: 'Película 3D', barcode: 'P3D', price_cents: 2000, ask_variant: true, variant_stock: 'total', stock_qty: 50 } }, 201);
    const priv = await api('/store/products', { method: 'POST', body: { name: 'PELICULA PRIVACY', barcode: 'PPR', price_cents: 3000, ask_variant: true, variant_stock: 'total', stock_qty: 50 } }, 201);
    const capa = await api('/store/products', { method: 'POST', body: { name: 'capa modelos comuns', barcode: 'CMC', price_cents: 2000, ask_variant: true, variant_stock: 'total', stock_qty: 50 } }, 201);
    const it = (p, v) => ({ product_id: p.id, quantity: 1, variant_name: v });
    await api('/store/sales', { method: 'POST', body: { anonymous: true, payment_method: 'pix', items: [
      it(p3d, 'REDMI 12S'), it(p3d, 'G17'), it(p3d, 'A13'), it(p3d, 'A5'), it(p3d, 'g04s'), it(p3d, 'A17'),
      it(priv, 'IP 14 PRO MAX'), it(priv, 'IP 11'), it(capa, 'G53'), it(capa, 'A05'), { product_id: sup.id, quantity: 1 }] } }, 201);
    const rows = await api('/store/stock/restock?kind=product');
    assert.deepEqual(rows.map(r => `${r.name} · ${r.variant || ''}`), [
      'capa modelos comuns · A05', 'capa modelos comuns · G53', 'Carregador · ',
      'Película 3D · A5', 'Película 3D · A13', 'Película 3D · A17', 'Película 3D · g04s', 'Película 3D · G17', 'Película 3D · REDMI 12S',
      'PELICULA PRIVACY · IP 11', 'PELICULA PRIVACY · IP 14 PRO MAX']);
  } finally { await f.cleanup(); }
});
