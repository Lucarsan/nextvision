import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Quiosque: sangria fica na tela Caixa, com motivo obrigatório e comprovante (imprimir e WhatsApp).
// "Vendas e caixa" não tem mais sangria nem "Fechar o caixa" (fecha só pelo botão do topo do Caixa).
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace-sg.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});

test('quiosque: sangria na tela Caixa com motivo, comprovante impresso e WhatsApp', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-sg', hostname: 'audace-sg.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-maracanau' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Maria Beatriz Rodrigues', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-maracanau' })).token; assert.ok(kt);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1300 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    await context.route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'wa' }));
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('#closedBox:not([hidden])');
    await page.fill('#openCash', '300'); await page.click('#openBtn');
    await page.locator('#openWho [data-w]').first().click();
    await page.waitForSelector('#pinDlg[open]');
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForSelector('#topClose:not([hidden])');

    // Painel de sangria dentro do Caixa, com o dinheiro esperado na gaveta.
    await page.waitForFunction(() => /R\$\s*300,00/.test(document.getElementById('sgExp').textContent));
    assert.equal(await page.isVisible('#sgCard'), true);

    // Sem motivo: não pede o PIN.
    await page.fill('#sgVal', '100');
    await page.locator('#sgWho [data-w]').first().click();
    assert.match(await page.textContent('#sgMsg'), /motivo da sangria/);
    assert.equal(await page.evaluate(() => document.getElementById('pinDlg').open), false);
    // Motivo rápido + PIN → registrada, com botões de comprovante.
    await page.click('#sgQuick button:has-text("Meta do dia")');
    assert.equal(await page.inputValue('#sgNote'), 'Meta do dia');
    await page.fill('#sgNote', 'Meta do dia (Bianca e Beatriz)');
    await page.locator('#sgWho [data-w]').first().click();
    await page.waitForSelector('#pinDlg[open]');
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForSelector('#sgDone:not([hidden])');
    assert.match(await page.textContent('#sgDone'), /Sangria de R\$\s*100,00 registrada · feita por Maria/);
    await page.waitForFunction(() => /R\$\s*200,00/.test(document.getElementById('sgExp').textContent));
    assert.match(await page.textContent('#tMoves'), /Sangria[\s\S]*Meta do dia \(Bianca e Beatriz\) · por Maria Beatriz Rodrigues[\s\S]*R\$\s*100,00/);
    await page.screenshot(shot('sangria-caixa'));

    // Comprovante impresso (80 mm).
    await page.click('#sgPr');
    await page.waitForFunction(() => !!window.FPLastMoveReceipt);
    const rc = await page.evaluate(() => window.FPLastMoveReceipt);
    assert.match(rc, /COMPROVANTE DE SANGRIA Nº 1/); assert.match(rc, /Maracanaú/); assert.match(rc, /R\$\s*100,00/);
    assert.match(rc, /Motivo:<\/b> Meta do dia \(Bianca e Beatriz\)</); assert.match(rc, /Feita por:<\/b> Maria Beatriz Rodrigues</);
    assert.match(rc, /Assinatura de quem retirou/);
    const shotPage = await context.newPage(); await shotPage.setContent(rc); await shotPage.screenshot({ ...shot('sangria-comprovante'), fullPage: true }); await shotPage.close();

    // WhatsApp com o comprovante em texto.
    const [wa] = await Promise.all([context.waitForEvent('page'), page.click('#sgWa')]);
    await wa.waitForURL(/wa\.me/);
    const text = new URL(wa.url()).searchParams.get('text');
    assert.match(text, /Comprovante de sangria nº 1/); assert.match(text, /Valor: \*R\$\s*100,00\*/); assert.match(text, /Motivo: Meta do dia \(Bianca e Beatriz\)/); assert.match(text, /Feita por: Maria Beatriz Rodrigues/);
    await wa.close();

    // Sangria antiga (feita antes desta versão, só com "motivo · por Nome" no texto): reimprime pela lista.
    await f.db.query(`INSERT INTO cash_movements(tenant_id,session_id,kind,method,amount_cents,note,created_by)
      SELECT $1,s.id,'withdrawal','cash',5000,'Meta diária batida (Bianca e Beatrx) · por Maria Beatriz da Costa Rodrigues',s.opened_by FROM cash_sessions s WHERE s.tenant_id=$1 AND s.status='open'`, [tenant]);
    await page.click('.nav [data-view="day"]'); await page.click('.nav [data-view="cash"]');
    await page.waitForFunction(() => document.querySelectorAll('#tMoves [data-mp]').length === 2);
    await page.evaluate(() => { window.FPLastMoveReceipt = null; });
    await page.locator('#tMoves [data-mp]').first().click();
    await page.waitForFunction(() => !!window.FPLastMoveReceipt);
    const old = await page.evaluate(() => window.FPLastMoveReceipt);
    assert.match(old, /SANGRIA Nº 2/); assert.match(old, /Motivo:<\/b> Meta diária batida \(Bianca e Beatrx\)</); assert.match(old, /Feita por:<\/b> Maria Beatriz da Costa Rodrigues</);

    // Servidor: sangria do quiosque sem motivo é recusada.
    const seller = (await f.db.query("SELECT id FROM users WHERE tenant_id=$1 AND login_kind='pin'", [tenant])).rows[0].id;
    const r = await page.evaluate(async s => { const x = await fetch('/api/store/cash/movements', { method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('fp_kiosk_token'), 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'withdrawal', amount_cents: 100, seller_id: s, seller_pin: '4321' }) }); return { status: x.status, body: await x.json() }; }, seller);
    assert.equal(r.status, 400); assert.match(r.body.error, /motivo/);

    // Vendas e caixa: sem sangria e sem "Fechar o caixa"; o caixa fecha pelo botão do topo do Caixa.
    await page.click('.nav [data-view="sales"]');
    await page.waitForSelector('#viewSales:not([hidden])');
    const salesTxt = await page.textContent('#viewSales');
    assert.doesNotMatch(salesTxt, /Sangria|Fechar o caixa/);
    await page.click('.nav [data-view="cash"]');
    assert.equal(await page.isVisible('#topClose'), true);
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await f.cleanup(); }
});
