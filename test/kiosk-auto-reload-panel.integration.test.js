import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

const hostPost = (base, path, host, body) => new Promise((resolve, reject) => {
  const u = new URL(base + path);
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: host, 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});

// Audace, 05/12/2026: saiu versão nova, o caixa se atualiza sozinho, mas nunca no meio de uma venda.
test('caixa: atualiza sozinho com versão nova só em tela segura', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  try {
    const { api, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-rl', hostname: 'aud-rl.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Solares' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-sol' } });
    const ana = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Ana Paula', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    const kt = (await hostPost(base, '/api/auth/unit', 'aud-rl.example.test', { unit_id: tenant, password: 'senha-sol' })).token;
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: ana.id, seller_pin: '1234' } }, 201);
    await db.query("INSERT INTO products(tenant_id, name, barcode, price_cents, stock_qty) VALUES ($1,'Anel','300',10000,9)", [tenant]);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    await ctx.addInitScript(v => { localStorage.setItem('fp_kiosk_token', v); localStorage.setItem('fp_test_reload', JSON.stringify({ idle: 1500, every: 500 })); }, kt);
    let build = 'versao-a';
    await ctx.route('**/api/**', async route => { const r = await route.fetch(); await route.fulfill({ response: r, headers: { ...r.headers(), 'x-fp-build': build } }); });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    let loads = 0; page.on('load', () => { loads++; });
    await page.goto(base + '/caixa.html');
    await page.waitForSelector('#cashBox:not([hidden])');
    // Venda em andamento (peça bipada): versão nova chega, mas não recarrega.
    await page.fill('#scan', '300'); await page.press('#scan', 'Enter');
    await page.waitForFunction(() => document.getElementById('items').textContent.includes('Anel'));
    build = 'versao-b';
    await page.evaluate(() => fetch('/api/store/tef/config', { headers: { Authorization: 'Bearer ' + localStorage.getItem('fp_kiosk_token') } }));
    await page.evaluate(async () => { const t = localStorage.getItem('fp_kiosk_token'); await fetch('/api/store/kiosk/sellers', { headers: { Authorization: 'Bearer ' + t } }); });
    // As chamadas do próprio caixa passam pelo api(): força uma.
    await page.locator('#custQ').fill('zz'); await new Promise(r => setTimeout(r, 4000));
    assert.equal(loads, 1, 'não recarrega com peça na venda');
    assert.ok(await page.locator('#items').textContent().then(t => t.includes('Anel')));
    // Tira a peça e limpa a busca: tela segura, parado → recarrega sozinho.
    await page.locator('#custQ').fill(''); await page.locator('[data-del="0"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#items tr').length === 0);
    await page.waitForEvent('load', { timeout: 20000 });
    assert.equal(loads, 2);
    await page.waitForSelector('#cashBox:not([hidden])');
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
