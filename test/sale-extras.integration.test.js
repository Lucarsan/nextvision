import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStoreFixture } from './helpers/store-fixture.js';
import { buildNfce } from '../src/nfce.js';
import { toAcbr } from '../src/acbr.js';

// Acréscimo e frete na venda (Audace, 30/11/2026): valores livres somados ao total, como o desconto ao contrário.
const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';
const hostRequest = (base, path, host, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base + path);
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method, headers: { Host: host, ...(body ? { 'Content-Type': 'application/json' } : {}) } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(b || '{}') }));
  });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});

const tenant = { cnpj: '46383376000123', state_registration: '069999999', legal_name: 'GRK JOIAS E ACESSORIOS LTDA', unit_label: 'Grand Shopping', tax_regime: 1, nfce_series: 10, fiscal_env: 'homologacao', tef_mode: 'off' };
const address = { street: 'Av. Frei Cirilo', number: '3840', district: 'Messejana', city_code: '2304400', city: 'Fortaleza', cep: '60840-285' };
const money = v => Math.round(v * 100);

test('NFC-e: frete (vFrete) e acréscimo (vOutro) rateados nos itens e somados ao total', () => {
  const products = new Map([['p1', { id: 'p1', code: '0277', ncm: '71171900' }], ['p2', { id: 'p2', code: '62', ncm: '71131100' }]]);
  // Peças 9.000 + 3.000 (já com desconto); acréscimo 10,00 e frete 15,00 → total 145,00.
  const items = [
    { product_id: 'p1', name: 'Colar', quantity: 2, unit_price_cents: 5000, total_cents: 9000 },
    { product_id: 'p2', name: 'Anel', quantity: 1, unit_price_cents: 3000, total_cents: 3000 },
  ];
  const sale = { id: 's1', sale_number: 9, total_cents: 14500, surcharge_cents: 1000, shipping_cents: 1500, payment_method: 'cash', payments: null };
  const { doc, problems } = buildNfce({ tenant, sale, items, products, number: 3 });
  assert.deepEqual(problems, [], 'soma dos itens bate com o total');
  assert.deepEqual(doc.items.map(d => [d.freight_cents, d.other_cents, d.total_cents]), [[1125, 750, 10875], [375, 250, 3625]]);
  assert.deepEqual(doc.totals, { gross_cents: 13000, discount_cents: 1000, freight_cents: 1500, other_cents: 1000, total_cents: 14500 });
  assert.equal(doc.presence, 4, 'com frete: entrega a domicílio'); assert.equal(doc.freight_mode, 0);
  const j = toAcbr(doc, { address }).infNFe;
  assert.equal(j.ide.indPres, 4); assert.equal(j.transp.modFrete, 0);
  assert.deepEqual([j.det[0].prod.vFrete, j.det[0].prod.vOutro, j.det[0].prod.vDesc], [11.25, 7.5, 10]);
  const t = j.total.ICMSTot;
  assert.deepEqual([t.vProd, t.vDesc, t.vFrete, t.vOutro, t.vNF], [130, 10, 15, 10, 145]);
  assert.equal(money(t.vProd) - money(t.vDesc) + money(t.vFrete) + money(t.vOutro), money(t.vNF), 'vNF = vProd − vDesc + vFrete + vOutro');
  assert.equal(money(j.det.reduce((a, d) => a + (d.prod.vFrete || 0), 0)), money(t.vFrete));

  // Só acréscimo: continua presencial e sem frete (modFrete 9); sem nenhum dos dois, nada muda.
  const only = buildNfce({ tenant, sale: { ...sale, total_cents: 13000, shipping_cents: 0 }, items, products, number: 4 });
  assert.deepEqual(only.problems, []); assert.equal(only.doc.presence, 1); assert.equal(only.doc.freight_mode, 9);
  const oj = toAcbr(only.doc, { address }).infNFe;
  assert.equal(oj.transp.modFrete, 9); assert.equal(oj.total.ICMSTot.vFrete, 0); assert.equal(oj.total.ICMSTot.vOutro, 10); assert.equal(oj.det[0].prod.vFrete, undefined);
  const plain = toAcbr(buildNfce({ tenant, sale: { ...sale, total_cents: 12000, surcharge_cents: 0, shipping_cents: 0 }, items, products, number: 5 }).doc, { address }).infNFe;
  assert.deepEqual([plain.ide.indPres, plain.transp.modFrete, plain.total.ICMSTot.vOutro, plain.det[0].prod.vOutro], [1, 9, 0, undefined]);
});

test('venda com acréscimo e frete: total, cashback só nas peças, crédito de troca, comprovantes e NFC-e', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant: tid, masterToken, db } = f;
    await api('/master/tenants/' + tid, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api('/store/sales/cashback', { method: 'PATCH', body: { cashback_enabled: true, cashback_percent: 10, cashback_max_use_percent: 30, cashback_valid_days: 90 } });
    const p = (await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty,ncm,code) VALUES($1,'Colar',  '001',5000,10,'71171900','0277') RETURNING id", [tid])).rows[0].id;
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);

    // Sem produtos (valor digitado) não aceita acréscimo/frete: o valor final já é o digitado.
    assert.equal((await request('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 1000, shipping_cents: 500, payment_method: 'cash' } })).status, 400);
    assert.equal((await request('/store/sales', { method: 'POST', body: { anonymous: true, items: [{ product_id: p, quantity: 1 }], surcharge_cents: -1, payment_method: 'cash' } })).status, 400);

    // 2 colares (100,00) − desconto 10,00 + acréscimo 7,50 + frete 12,00 = 109,50.
    const s = await api('/store/sales', { method: 'POST', body: { new_customer: { name: 'Maria Frete', phone: '85988887777' }, items: [{ product_id: p, quantity: 2 }], discount_cents: 1000, surcharge_cents: 750, shipping_cents: 1200, payment_method: 'cash' } }, 201);
    assert.equal(s.sale.total_cents, 10950); assert.equal(s.sale.surcharge_cents, 750); assert.equal(s.sale.shipping_cents, 1200); assert.equal(s.sale.discount_cents, 1000);
    assert.equal(s.sale.cashback_earned_cents, 900, 'cashback de 10% só sobre as peças (90,00), não sobre frete e acréscimo');
    const row = (await db.query('SELECT total_cents,surcharge_cents,shipping_cents,(SELECT sum(total_cents) FROM sale_items WHERE sale_id=$1)::int items FROM sales WHERE id=$1', [s.sale.id])).rows[0];
    assert.deepEqual(row, { total_cents: 10950, surcharge_cents: 750, shipping_cents: 1200, items: 9000 });
    const cust = s.sale.customer_id;

    // Comprovante impresso, comprovante digital (/g/) e recibo mostram os dois valores.
    const pr = await api(`/store/sales/${s.sale.id}/print`);
    assert.deepEqual([pr.subtotal_cents, pr.discount_cents, pr.surcharge_cents, pr.shipping_cents, pr.total_cents], [10000, 1000, 750, 1200, 10950]);
    const rc = await api(`/store/sales/${s.sale.id}/receipt`);
    assert.deepEqual([rc.surcharge_cents, rc.shipping_cents], [750, 1200]);
    const g = await api(`/public/receipt/${s.sale.receipt_code}`, { token: null });
    assert.deepEqual([g.surcharge_cents, g.shipping_cents, g.total_cents], [750, 1200, 10950]);

    // Pagamento dividido tem que fechar com o total já com acréscimo e frete.
    const body = { anonymous: true, items: [{ product_id: p, quantity: 1 }], shipping_cents: 1000 };
    const wrong = await request('/store/sales', { method: 'POST', body: { ...body, payments: [{ method: 'cash', amount_cents: 2000 }, { method: 'pix', amount_cents: 3000 }] } });
    assert.equal(wrong.status, 400); assert.match(wrong.data.error, /R\$\s?60,00/);
    const split = await api('/store/sales', { method: 'POST', body: { ...body, payments: [{ method: 'cash', amount_cents: 2000 }, { method: 'pix', amount_cents: 4000 }] } }, 201);
    assert.equal(split.sale.total_cents, 6000);

    // Crédito de troca paga as peças; o frete continua a pagar (não vira "pago com crédito").
    await db.query("INSERT INTO cashback_lots(tenant_id,customer_id,amount_cents,remaining_cents,percent_snapshot,expires_on,kind) VALUES($1,$2,20000,20000,0,current_date+30,'credit')", [tid, cust]);
    const cr = await api('/store/sales', { method: 'POST', body: { customer_id: cust, items: [{ product_id: p, quantity: 1 }], credit_use_cents: 5000, shipping_cents: 800, payment_method: 'pix' } }, 201);
    assert.equal(cr.sale.total_cents, 800); assert.equal(cr.sale.credit_used_cents, 5000); assert.equal(cr.sale.payment_method, 'pix');
    assert.equal((await request('/store/sales', { method: 'POST', body: { customer_id: cust, items: [{ product_id: p, quantity: 1 }], credit_use_cents: 5001, shipping_cents: 800, payment_method: 'pix' } })).status, 400, 'crédito não passa do valor das peças (não paga o frete)');

    // Prévia da NFC-e da venda real: itens somam o total, frete e acréscimo nos campos próprios.
    await db.query("UPDATE tenants SET cnpj='46383376000123',legal_name='GRK JOIAS',state_registration='069999999' WHERE id=$1", [tid]);
    const pv = await api(`/master/sales/${s.sale.id}/nfce-preview`, { token: masterToken });
    assert.deepEqual(pv.problems, []);
    assert.deepEqual([pv.doc.totals.freight_cents, pv.doc.totals.other_cents, pv.doc.totals.total_cents, pv.doc.presence], [1200, 750, 10950, 4]);

    // Cancelar a venda: some do caixa normalmente.
    assert.equal((await request(`/store/sales/${s.sale.id}/cancel`, { method: 'POST', body: { reason: 'teste de cancelamento' } })).status, 200);
  } finally { await f.cleanup(); }
});

test('quiosque: acréscimo e frete com PIN; frete fora da comissão e da meta da vendedora', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Messejana' } });
    const kp = await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: {} });
    const ana = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Ana Paula', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Gabriel Mota', email: 'gabriel@audace.test', function: 'dono', password: 'senha-do-gabriel-1', pin: '9999' } }, 201);
    await api(`/master/networks/${net.id}/commission-tiers`, { method: 'PUT', token: masterToken, body: { tiers: [{ min_cents: 0, percent: 10 }] } });
    const k = await hostRequest(base, '/api/auth/unit', 'audace.example.test', { method: 'POST', body: { unit_id: tenant, password: kp.password } });
    const kt = k.data.token;
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: ana.id, seller_pin: '1234' } }, 201);
    const prod = (await f.db.query("INSERT INTO products(tenant_id, name, barcode, price_cents, stock_qty) VALUES($1, 'Corrente', '003622', 10000, 5) RETURNING id", [tenant])).rows[0].id;
    const sale = { items: [{ product_id: prod, quantity: 1 }], anonymous: true, payment_method: 'cash', seller_id: ana.id };
    assert.equal((await request('/store/sales', { method: 'POST', token: kt, body: { ...sale, shipping_cents: 2000, seller_pin: '0000' } })).status, 401);
    // Desconto de 50% continua no limite (sobre as peças); acréscimo e frete somam por cima.
    const s = await api('/store/sales', { method: 'POST', token: kt, body: { ...sale, discount_cents: 5000, surcharge_cents: 500, shipping_cents: 2000, seller_pin: '1234' } }, 201);
    assert.equal(s.sale.total_cents, 7500);
    assert.equal((await request('/store/sales', { method: 'POST', token: kt, body: { ...sale, discount_cents: 5001, shipping_cents: 2000, seller_pin: '1234' } })).status, 403, 'frete não aumenta o limite do desconto');

    // Meu dia: faturamento com frete; comissão só sobre 55,00 (sem o frete de 20,00).
    const md = await api('/store/kiosk/my-day', { method: 'POST', token: kt, body: { seller_id: ana.id, pin: '1234' } });
    assert.equal(md.today.total_cents, 7500);
    assert.equal(md.commission.estimated_cents, 550, 'comissão de 10% sobre 55,00');
    const g = await hostRequest(base, '/api/auth/unit', 'audace.example.test', { method: 'POST', body: { unit_id: tenant, password: 'senha-do-gabriel-1' } });
    const cm = await api('/network/commissions', { token: g.data.token });
    const row = cm.sellers.find(x => x.id === ana.id);
    assert.equal(row.total_cents, 5500); assert.equal(row.commission_cents, 550);
  } finally { await f.cleanup(); }
});
