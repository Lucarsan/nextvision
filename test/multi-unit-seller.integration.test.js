import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStoreFixture } from './helpers/store-fixture.js';

const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';
const hostRequest = (base, path, host, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base + path), data = body ? JSON.stringify(body) : null;
  const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method, headers: { Host: host, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => { let d = b; try { d = JSON.parse(b); } catch { } resolve({ status: res.statusCode, data: d }); });
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});

// Vendedora da venda online (ex.: Emanuely na Audace): cadastrada numa unidade, lança vendas com o mesmo PIN em outras.
test('vendedora em várias unidades: aparece e vende com o mesmo PIN nas unidades marcadas', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    const solares = await api('/master/tenants', { method: 'POST', token: masterToken, body: { name: 'Audace Solares', slug: 'audace-solares' } }, 201);
    const sobral = await api('/master/tenants', { method: 'POST', token: masterToken, body: { name: 'Audace Sobral', slug: 'audace-sobral' } }, 201);
    for (const [id, label] of [[tenant, 'Grand Shopping'], [solares.id, 'Solares'], [sobral.id, 'Sobral']]) {
      await api(`/master/tenants/${id}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: label } });
      await api('/master/tenants/' + id, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
      await api(`/master/tenants/${id}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-' + label.replace(' ', '') } });
    }
    const people = `/master/networks/${net.id}/people`;
    const ana = await api(people, { method: 'POST', token: masterToken, body: { name: 'Ana Paula', function: 'vendedora', unit_id: solares.id, pin: '1111' } }, 201);
    // Unidade extra de fora da rede: recusada.
    assert.equal((await request(people, { method: 'POST', token: masterToken, body: { name: 'X', function: 'vendedora', unit_id: tenant, unit_ids: [f.foreignTenant] } })).status, 400);
    const emy = await api(people, { method: 'POST', token: masterToken, body: { name: 'Emanuely Lima', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    assert.deepEqual(emy.unit_ids, []);

    // Pela central: marca Solares (e a própria unidade de casa, que é ignorada).
    const upd = await api('/master/network-people/' + emy.id, { method: 'PATCH', token: masterToken, body: { unit_ids: [solares.id, tenant] } });
    assert.deepEqual(upd.unit_ids, [solares.id]); assert.equal(upd.unit_id, tenant); assert.equal(upd.function, 'vendedora');

    // Pelo painel da rede (dono): adiciona Sobral.
    const dono = await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel', email: 'g@audace.test', function: 'dono', password: 'senha-do-gabriel-1' } }, 201);
    const gt = (await api('/auth/login', { method: 'POST', token: null, body: { email: 'g@audace.test', password: 'senha-do-gabriel-1' } })).token;
    const viaNet = await api('/network/people/' + emy.id, { method: 'PATCH', token: gt, body: { unit_ids: [solares.id, sobral.id] } });
    assert.deepEqual(viaNet.unit_ids.sort(), [solares.id, sobral.id].sort());
    assert.ok(dono.id);

    // Tela de entrada mostra a Emanuely nas três unidades.
    const units = (await hostRequest(base, '/api/public/units', 'audace.example.test')).data.units;
    for (const u of units) assert.ok(u.sellers.includes('Emanuely'), u.label);
    assert.deepEqual(units.find(u => u.label === 'Solares').sellers, ['Ana', 'Emanuely']);

    // Caixa de Solares: ela aparece, confere o PIN e grava venda com o PIN dela.
    const kt = (await hostRequest(base, '/api/auth/unit', 'audace.example.test', { method: 'POST', body: { unit_id: solares.id, password: 'senha-Solares' } })).data.token;
    assert.deepEqual((await api('/store/kiosk/sellers', { token: kt })).sellers.map(s => s.name), ['Ana Paula', 'Emanuely Lima']);
    assert.equal((await api('/store/kiosk/check-pin', { method: 'POST', token: kt, body: { seller_id: emy.id, pin: '4321' } })).name, 'Emanuely Lima');
    assert.equal((await request('/store/kiosk/check-pin', { method: 'POST', token: kt, body: { seller_id: emy.id, pin: '0000' } })).status, 401);
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: ana.id, seller_pin: '1111' } }, 201);
    const prod = (await f.db.query("INSERT INTO products(tenant_id, name, barcode, price_cents, stock_qty) VALUES($1, 'Brinco', '777', 5000, 5) RETURNING id", [solares.id])).rows[0].id;
    const sale = await api('/store/sales', { method: 'POST', token: kt, body: { items: [{ product_id: prod, quantity: 1 }], anonymous: true, payment_method: 'pix', seller_id: emy.id, seller_pin: '4321' } }, 201);
    assert.equal(sale.sale.seller_id, emy.id);
    const my = await api('/store/kiosk/my-day', { method: 'POST', token: kt, body: { seller_id: emy.id, pin: '4321' } });
    assert.equal(my.today.count, 1);

    // Ana (só Solares) não aparece nem vende no Grand Shopping.
    const kg = (await hostRequest(base, '/api/auth/unit', 'audace.example.test', { method: 'POST', body: { unit_id: tenant, password: 'senha-GrandShopping' } })).data.token;
    assert.deepEqual((await api('/store/kiosk/sellers', { token: kg })).sellers.map(s => s.name), ['Emanuely Lima']);
    assert.equal((await request('/store/kiosk/check-pin', { method: 'POST', token: kg, body: { seller_id: ana.id, pin: '1111' } })).status, 401);

    // Tirando as unidades extras, ela some de Solares.
    await api('/network/people/' + emy.id, { method: 'PATCH', token: gt, body: { unit_ids: [] } });
    assert.deepEqual((await api('/store/kiosk/sellers', { token: kt })).sellers.map(s => s.name), ['Ana Paula']);
    // Trocar a função na central não leva as unidades extras junto.
    const sup = await api('/master/network-people/' + emy.id, { method: 'PATCH', token: masterToken, body: { unit_ids: [sobral.id] } });
    assert.deepEqual(sup.unit_ids, [sobral.id]);
    const asResp = await api('/master/network-people/' + emy.id, { method: 'PATCH', token: masterToken, body: { function: 'responsavel', email: 'emy@audace.test' } });
    assert.deepEqual(asResp.unit_ids, []);
  } finally { await f.cleanup(); }
});

test('painel da rede: dono marca as unidades extras da vendedora pelo botão "Unidades"', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 120000
}, async () => {
  const f = await createStoreFixture(); let browser;
  try {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace' } }, 201);
    const solares = await api('/master/tenants', { method: 'POST', token: masterToken, body: { name: 'Audace Solares', slug: 'audace-solares' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
    await api(`/master/tenants/${solares.id}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Solares' } });
    const people = `/master/networks/${net.id}/people`;
    const emy = await api(people, { method: 'POST', token: masterToken, body: { name: 'Emanuely Lima', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel', email: 'g@audace.test', function: 'dono', password: 'senha-do-gabriel-1' } }, 201);
    const gt = (await api('/auth/login', { method: 'POST', token: null, body: { email: 'g@audace.test', password: 'senha-do-gabriel-1' } })).token;

    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await ctx.addInitScript(v => sessionStorage.setItem('nv_token', v), gt);
    const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
    await p.goto(base + '/rede.html#pessoas');
    await p.click('#nav a[data-page="pessoas"]');
    await p.waitForSelector('.pcUnits');
    await p.click('.pcUnits');
    await p.waitForSelector('#puDlg[open]');
    assert.equal(await p.textContent('#puHome'), 'Grand Shopping');
    await p.check('#puUnits input[value="' + solares.id + '"]');
    await p.click('#puSave');
    await p.waitForFunction(() => document.getElementById('pcMsg').textContent.includes('salvas'));
    assert.match(await p.textContent('#pcRows'), /Grand Shopping, Solares/);
    const saved = (await api('/network/people', { token: gt })).find(x => x.id === emy.id);
    assert.deepEqual(saved.unit_ids, [solares.id]);

    // Cadastro novo já com "Também vende em".
    await p.fill('#pnName', 'Vendedora Online'); await p.selectOption('#pnUnit', solares.id);
    await p.check('#pnUnits input[value="' + tenant + '"]');
    await p.click('#pnSave');
    await p.waitForFunction(() => document.getElementById('pcRows').textContent.includes('Vendedora Online'));
    const nova = (await api('/network/people', { token: gt })).find(x => x.name === 'Vendedora Online');
    assert.equal(nova.unit_id, solares.id); assert.deepEqual(nova.unit_ids, [tenant]);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
