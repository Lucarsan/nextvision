import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Quiosque (/caixa): a vendedora esqueceu de mandar o comprovante.
// - Abrir o WhatsApp na tela final não tira a mensagem da fila: só "Já enviei" tira.
// - "Vendas de hoje" e o histórico da cliente (qualquer dia) têm o botão de reenviar o comprovante.
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace-r.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});

test('quiosque: reenviar comprovante (tela final, vendas de hoje e histórico da cliente)', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-r', hostname: 'audace-r.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-grand' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    await f.db.query("INSERT INTO products(tenant_id,name,barcode,code,price_cents,stock_qty) VALUES($1,'Brinco Gota','003622','003622',5000,5)", [tenant]);

    // Venda antiga (5 dias atrás) da Maria: já saiu da fila de Mensagens.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const old = await api('/store/sales', { method: 'POST', body: { new_customer: { name: 'Maria Souza', phone: '85988881234' }, total_cents: 12000, payment_method: 'pix' } }, 201);
    await f.db.query("UPDATE sales SET created_at = now() - interval '5 days' WHERE id=$1", [old.sale.id]);
    const oldCode = (await f.db.query('SELECT receipt_code FROM sales WHERE id=$1', [old.sale.id])).rows[0].receipt_code;
    assert.match(oldCode, /^[A-Za-z0-9]{8}$/);

    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-grand' })).token; assert.ok(kt);
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    await context.route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'ok' }));
    const opened = [];
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    context.on('page', async p => { if (p === page) return; await p.waitForLoadState('domcontentloaded').catch(() => {}); opened.push(p.url()); p.close().catch(() => {}); });
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('#scan');

    // Venda nova da Carla pelo caixa.
    await page.fill('#scan', '003622'); await page.press('#scan', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('#items tr').length === 1);
    await page.click('#newCustBtn');
    await page.fill('#nc_name', 'Carla Dias'); await page.fill('#nc_phone', '(85) 97777-0000');
    await page.locator('#sellers [data-s]').first().click();
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForFunction(() => !document.getElementById('pinDlg').open);
    await page.click('#finish'); await page.click('#rvOk');
    await page.waitForSelector('#doneBox:not([hidden]) a[href^="https://wa.me"]');
    const sale = (await f.db.query("SELECT s.id,s.sale_number,s.receipt_code FROM sales s JOIN customers c ON c.id=s.customer_id WHERE c.name='Carla Dias'")).rows[0];
    // Espera o link ganhar o texto da loja (vem da fila de Mensagens).
    await page.waitForFunction(() => /avalia|Obrigad|comprovante/i.test(decodeURIComponent(document.querySelector('#doneBox a[href^="https://wa.me"]').href)));
    await page.click('#doneBox a[href^="https://wa.me"]');
    await page.waitForSelector('#doneBox .waSent');
    await page.screenshot(shot('resend-done-ja-enviei'));
    // Só abriu o WhatsApp: continua na fila.
    const queue = async () => (await api('/store/kiosk/messages')).items.filter(i => i.type === 'thanks').map(i => i.sale_id);
    assert.ok((await queue()).includes(sale.id), 'abrir o WhatsApp não tira a mensagem da fila');
    await page.click('#doneBox .waSent');
    await page.waitForFunction(() => /Marcada como enviada/.test(document.querySelector('#doneBox .waSent').textContent));
    assert.ok(!(await queue()).includes(sale.id), '"Já enviei" tira a mensagem da fila');
    await page.click('#newSale');

    // Vendas de hoje: botão WhatsApp com o link do comprovante (só na venda com cliente e WhatsApp).
    await page.click('[data-view="sales"]');
    await page.waitForSelector('#tSales [data-rw]');
    assert.equal(await page.locator('#tSales [data-rw]').count(), 2);
    await page.screenshot(shot('resend-vendas-hoje'));
    await page.click(`#tSales [data-rw="${sale.id}"]`);
    await new Promise(r => setTimeout(r, 800));
    const last = new URL(opened.at(-1));
    assert.equal(last.pathname, '/5585977770000');
    assert.match(last.searchParams.get('text'), new RegExp('Carla! Segue o comprovante e a garantia da sua compra na .+ \\(venda nº ' + sale.sale_number + '\\): .*/g/' + sale.receipt_code + '$'));

    // Histórico da Maria (venda de 5 dias atrás): reenviar comprovante.
    await page.click('[data-view="clients"]');
    await page.waitForSelector('#clRows tr.clrow');
    await page.locator('#clRows tr.clrow', { hasText: 'Maria Souza' }).click();
    await page.waitForSelector('#chDlg[open] [data-hrw]');
    await page.screenshot(shot('resend-historico'));
    const before = opened.length;
    await page.click('#chBody [data-hrw]');
    await page.waitForFunction(() => /WhatsApp aberto/.test(document.querySelector('#chBody [data-hrw]').textContent));
    await new Promise(r => setTimeout(r, 800));
    assert.equal(opened.length, before + 1);
    const h = new URL(opened.at(-1));
    assert.equal(h.pathname, '/5585988881234');
    assert.match(h.searchParams.get('text'), new RegExp('^Olá, Maria! .*venda nº ' + old.sale.sale_number + '\\): .*/g/' + oldCode + '$'));

    // Venda cancelada não oferece reenvio.
    await f.db.query("UPDATE sales SET canceled_at=now(), cancel_reason='teste' WHERE id=$1", [old.sale.id]);
    await page.click('#chX');
    await page.locator('#clRows tr.clrow', { hasText: 'Maria Souza' }).click();
    await page.waitForSelector('#chDlg[open] .hsale');
    assert.equal(await page.locator('#chBody [data-hrw]').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
