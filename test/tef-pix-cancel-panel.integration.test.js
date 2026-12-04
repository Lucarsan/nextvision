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

// Venda paga em Pix no pinpad e cancelada (caso da venda nº 41 de Benfica, 04/12/2026): o Pix não volta sozinho.
// O caixa avisa que a devolução é pelo app da Stone, a pendência explica o que fazer e o "Resolvido" já vem preenchido.
test('caixa: Pix de venda cancelada orienta a devolução pelo app da Stone', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Benfica' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-benfica' } });
    const ana = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Ana Paula', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(`/master/tenants/${tenant}/tef`, { method: 'PATCH', token: masterToken, body: { mode: 'simulator' } });
    const kt = (await hostPost(base, '/api/auth/unit', 'audace.example.test', { unit_id: tenant, password: 'senha-benfica' })).token;
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: ana.id, seller_pin: '1234' } }, 201);
    await db.query(`INSERT INTO products(tenant_id, name, barcode, price_cents, stock_qty) VALUES ($1,'Pulseira Pix','000077',130,9)`, [tenant]);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    const dialogs = [];
    page.on('dialog', d => { dialogs.push({ type: d.type(), msg: d.message(), def: d.defaultValue() }); d.accept(d.type() === 'prompt' ? (/Motivo/.test(d.message()) ? 'teste do pix' : d.defaultValue()) : undefined); });
    await page.goto(base + '/caixa.html');
    await page.waitForFunction(() => /SIMULADOR/.test(document.getElementById('st1').textContent));
    await page.waitForSelector('#cashBox:not([hidden])');

    // Venda em Pix, paga no pinpad simulado.
    await page.locator('#scan').fill('000077'); await page.locator('#scan').press('Enter');
    await page.waitForFunction(() => document.getElementById('items').textContent.includes('000077'));
    await page.locator('#pay button', { hasText: 'Pix' }).click();
    await page.locator('#sellers button', { hasText: 'Ana' }).click();
    for (const k of '1234') await page.keyboard.press(k);
    await page.waitForSelector('#pinOk:not([hidden])');
    await page.locator('#finish').click(); await page.locator('#rvOk').click();
    await page.waitForSelector('#doneBox:not([hidden])', { timeout: 20000 });
    await page.locator('#newSale').click();
    const tx = (await db.query("SELECT id,status FROM tef_transactions WHERE tenant_id=$1 AND method='pix'", [tenant])).rows[0];
    assert.equal(tx.status, 'approved');

    // Cancela a venda: o caixa avisa que o Pix NÃO volta sozinho e mostra a pendência na hora.
    await page.click('[data-view="sales"]');
    await page.waitForSelector('#tSales [data-cx]');
    await page.click('#tSales [data-cx]');
    await page.waitForSelector('#pinDlg[open]');
    for (const k of '1234') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForSelector('#tSales tr.canceled');
    await page.waitForFunction(() => /devolva pelo app da Stone/i.test(document.getElementById('tefPend')?.textContent || ''), null, { timeout: 15000 });
    const warn = dialogs.find(d => d.type === 'alert' && /NÃO volta sozinho/.test(d.msg));
    assert.ok(warn, 'aviso de devolução do Pix no cancelamento');
    assert.match(warn.msg, /R\$ 1,30[\s\S]*app da Stone[\s\S]*Devolver[\s\S]*Resolvido/);

    // Pendência: dica própria do Pix, sem a dica de "sem resposta" e sem botão de estorno no pinpad.
    const pend = await page.locator('#tefPend').textContent();
    assert.match(pend, /R\$ 1,30 · Pix · de venda cancelada \(venda nº \d+\)/);
    assert.match(pend, /O Pix não volta sozinho: devolva pelo app da Stone/);
    assert.doesNotMatch(pend, /Sem resposta|cobrar de novo/i);
    assert.equal(await page.locator('#tefPend [data-rv]').count(), 0);
    await page.click('[data-view="cash"]'); await page.locator('#tefPend').scrollIntoViewIfNeeded();
    await page.screenshot(shot('pix-cancelado-pendencia'));

    // Resolvido: pergunta se já devolveu e já vem com a nota preenchida.
    await page.locator('#tefPend [data-rs]').click();
    await page.waitForSelector('#tefPend', { state: 'hidden' });
    const ask = dialogs.find(d => d.type === 'prompt' && /já foi devolvido/.test(d.msg));
    assert.ok(ask); assert.equal(ask.def, 'Pix devolvido pelo app da Stone');
    assert.equal((await db.query('SELECT resolved_note FROM tef_transactions WHERE id=$1', [tx.id])).rows[0].resolved_note, 'Pix devolvido pelo app da Stone');

    // Cobrança sem resposta continua com a dica de conferir antes de cobrar de novo.
    await db.query(`INSERT INTO tef_transactions(tenant_id,mode,method,amount_cents,status,created_at) VALUES($1,'simulator','debit',1053,'unknown',now()-interval '5 minutes')`, [tenant]);
    const pendApi = await api('/store/tef/pending', { token: kt });
    assert.equal(pendApi.items.length, 1, JSON.stringify(pendApi));
    await page.reload(); await page.waitForSelector('#cashBox:not([hidden])');
    await page.waitForFunction(() => /sem resposta do pinpad/.test(document.getElementById('tefPend')?.textContent || ''), null, { timeout: 15000 });
    assert.match(await page.locator('#tefPend').textContent(), /sem resposta do pinpad[\s\S]*Confira no app da Stone se a cobrança passou antes de cobrar de novo/);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
