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

// Maracanaú, 05/12/2026: venda dividida com o pinpad ligado. Cada parte em cartão/Pix vai ao pinpad, uma depois da outra;
// parte recusada não perde as já aprovadas (o Finalizar cobra só o que falta).
test('caixa: dividido no pinpad (simulador) — crédito + Pix + dinheiro, e parte recusada', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 240000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-mara' } });
    const bia = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bianca Lima', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(`/master/tenants/${tenant}/tef`, { method: 'PATCH', token: masterToken, body: { mode: 'simulator' } });
    const kt = (await hostPost(base, '/api/auth/unit', 'audace.example.test', { unit_id: tenant, password: 'senha-mara' })).token;
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: bia.id, seller_pin: '1234' } }, 201);
    await db.query(`INSERT INTO products(tenant_id, name, barcode, price_cents, stock_qty) VALUES ($1,'Anel Prata','100',67800,9), ($1,'Brinco','200',30000,9)`, [tenant]);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa.html');
    await page.waitForFunction(() => /SIMULADOR/.test(document.getElementById('st1').textContent));
    await page.waitForSelector('#cashBox:not([hidden])');

    const setRow = async (i, m, v) => { await page.selectOption(`[data-sm="${i}"]`, m); await page.fill(`[data-sv="${i}"]`, v); await page.dispatchEvent(`[data-sv="${i}"]`, 'change'); };
    const start = async code => {
      await page.locator('#scan').fill(code); await page.locator('#scan').press('Enter');
      await page.waitForFunction(c => document.getElementById('items').textContent.includes(c), code);
      await page.click('#pay [data-m="split"]');
      await page.waitForSelector('#splitBox:not([hidden]) [data-sv="1"]');
      await page.locator('#sellers button', { hasText: 'Bianca' }).click();
      for (const k of '1234') await page.keyboard.press(k);
      await page.waitForSelector('#pinOk:not([hidden])');
    };

    // 1) R$ 678: crédito 400 em 3x + Pix 200 + dinheiro 78. O botão não trava mais.
    await start('100');
    await page.click('#splitAdd');
    await setRow(0, 'credit', '400'); await page.selectOption('[data-si="0"]', '3');
    await setRow(1, 'pix', '200'); await setRow(2, 'cash', '78');
    assert.equal(await page.locator('#finish').isDisabled(), false);
    assert.match(await page.locator('#st1').textContent(), /cada parte em cartão ou Pix vai para o pinpad/);
    await page.locator('#finish').click(); await page.locator('#rvOk').click();
    await page.waitForFunction(() => /Parte 2 de 2/.test(document.getElementById('tefBox').textContent), null, { timeout: 20000 });
    await page.screenshot(shot('split-pix'));
    await page.waitForSelector('#doneBox:not([hidden])', { timeout: 30000 });
    assert.match(await page.locator('#doneBox').textContent(), /R\$ 678,00/);
    assert.match(await page.locator('#doneBox').textContent(), /Aprovado no pinpad Stone: Pix R\$ 200,00 \+ Crédito R\$ 400,00 \(aut\. \d+\)/);
    let sale = (await db.query('SELECT id,payment_method,payments,tef,installments FROM sales WHERE tenant_id=$1', [tenant])).rows[0];
    assert.equal(sale.payment_method, 'mixed'); assert.equal(sale.tef.length, 2); assert.equal(sale.installments, 3);
    let tx = (await db.query('SELECT method,amount_cents,installments,sale_id FROM tef_transactions WHERE tenant_id=$1 ORDER BY created_at', [tenant])).rows;
    assert.deepEqual(tx.map(t => [t.method, t.amount_cents, t.sale_id === sale.id]), [['pix', 20000, true], ['credit', 40000, true]]);
    assert.equal(Number(tx[1].installments), 3);
    await page.screenshot(shot('split-ok'));
    await page.locator('#newSale').click();

    // 2) R$ 300: débito 149,49 aprovado, crédito 150,51 recusado (simulador: ,51). A venda não grava; o débito fica guardado.
    await start('200');
    await setRow(0, 'debit', '149,49'); await setRow(1, 'credit', '150,51');
    await page.locator('#finish').click(); await page.locator('#rvOk').click();
    await page.waitForFunction(() => /recusado/.test(document.getElementById('saleMsg').textContent), null, { timeout: 30000 });
    assert.match(await page.locator('#saleMsg').textContent(), /partes já aprovadas ficam guardadas/);
    assert.match(await page.locator('#st1').textContent(), /Já cobrado no pinpad: Débito R\$ 149,49/);
    assert.equal((await db.query('SELECT count(*)::int n FROM sales WHERE tenant_id=$1', [tenant])).rows[0].n, 1);
    // Troca a parte recusada para Pix: cobra só o Pix, não o débito de novo.
    await page.selectOption('[data-sm="1"]', 'pix');
    await page.locator('#finish').click(); await page.locator('#rvOk').click();
    await page.waitForSelector('#doneBox:not([hidden])', { timeout: 30000 });
    tx = (await db.query("SELECT method,amount_cents,status FROM tef_transactions WHERE tenant_id=$1 AND created_at > now() - interval '5 minutes' ORDER BY created_at", [tenant])).rows;
    assert.deepEqual(tx.slice(2).map(t => [t.method, t.amount_cents, t.status]), [['debit', 14949, 'approved'], ['credit', 15051, 'declined'], ['pix', 15051, 'approved']]);
    sale = (await db.query('SELECT tef FROM sales WHERE tenant_id=$1 ORDER BY sale_number DESC LIMIT 1', [tenant])).rows[0];
    assert.equal(sale.tef.length, 2);
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await f.cleanup(); }
});
