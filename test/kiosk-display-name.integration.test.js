import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Nome de exibição: a vendedora escolhe em "Meu dia" (com o PIN dela) como quer ser chamada.
// O nome completo do cadastro não muda; botões, PIN, vendas, cupom e tela de entrar passam a mostrar o nome escolhido.
const HOST = 'audace-dn.example.test';
const call = (base, path, { method = 'GET', body, token } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base + path);
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method, headers: { Host: HOST, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b || '{}') }));
  });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});

test('quiosque: nome de exibição escolhido em Meu dia, sem mudar o cadastro', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-dn', hostname: HOST } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-maracanau' } });
    const bea = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Maria Beatriz da Costa Rodrigues', function: 'vendedora', unit_id: tenant, pin: '1357' } }, 201);
    const bia = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bianca Oliveira da Silva', function: 'vendedora', unit_id: tenant, pin: '2468' } }, 201);
    await f.db.query("INSERT INTO products(tenant_id,name,barcode,code,price_cents,stock_qty) VALUES($1,'Brinco Gota','003622','003622',5000,5)", [tenant]);
    const kt = (await call(base, '/api/auth/unit', { method: 'POST', body: { unit_id: tenant, password: 'senha-maracanau' } })).body.token; assert.ok(kt);

    // API: PIN de outra pessoa não troca o nome; nome inválido é recusado.
    let r = await call(base, '/api/store/kiosk/display-name', { method: 'POST', token: kt, body: { seller_id: bea.id, pin: '2468', display_name: 'Outra' } });
    assert.equal(r.status, 401);
    r = await call(base, '/api/store/kiosk/display-name', { method: 'POST', token: kt, body: { seller_id: bea.id, pin: '1357', display_name: '<b>x</b>' } });
    assert.equal(r.status, 400);
    assert.equal((await f.db.query('SELECT display_name FROM users WHERE id=$1', [bea.id])).rows[0].display_name, null);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('#closedBox:not([hidden])');
    const pin = async p => { await page.waitForSelector('#pinDlg[open]'); for (const k of p) await page.click(`#keys [data-k="${k}"]`); await page.waitForSelector('#pinDlg[open]', { state: 'detached' }).catch(() => {}); await page.waitForFunction(() => !document.getElementById('pinDlg').open); };

    // Antes: aparece o primeiro nome do cadastro.
    await page.click('[data-view="day"]');
    await page.waitForSelector('#daySellers [data-d]');
    assert.deepEqual(await page.locator('#daySellers [data-d]').allTextContents(), ['Bianca', 'Maria']);

    // Meu dia da Maria Beatriz: muda para Beatriz.
    await page.click(`#daySellers [data-d="${bea.id}"]`);
    assert.equal(await page.textContent('#pinTitle'), 'Maria');
    await pin('1357');
    await page.waitForSelector('#dayBox:not([hidden])');
    assert.equal(await page.textContent('#dnFull'), 'Maria Beatriz da Costa Rodrigues');
    await page.fill('#dnInput', '  Beatriz ');
    await page.click('#dnSave');
    await page.waitForFunction(() => /Beatriz/.test(document.getElementById('dnMsg').textContent));
    assert.match(await page.textContent('#daySub'), /^Beatriz · Maracanaú/);
    await page.screenshot(shot('display-name-meu-dia'));
    const row = (await f.db.query('SELECT name, display_name FROM users WHERE id=$1', [bea.id])).rows[0];
    assert.deepEqual(row, { name: 'Maria Beatriz da Costa Rodrigues', display_name: 'Beatriz' });
    assert.equal((await f.db.query('SELECT display_name FROM users WHERE id=$1', [bia.id])).rows[0].display_name, null);

    // Sai do Meu dia: o botão já mostra Beatriz, e o PIN também.
    await page.click('#dayLock');
    assert.deepEqual(await page.locator('#daySellers [data-d]').allTextContents(), ['Bianca', 'Beatriz']);
    await page.click(`#daySellers [data-d="${bea.id}"]`);
    assert.equal(await page.textContent('#pinTitle'), 'Beatriz');
    await page.keyboard.press('Escape');

    // Recarrega o caixa: abre com Beatriz e a vende; a venda mostra Beatriz.
    await page.reload();
    await page.waitForSelector('#closedBox:not([hidden])');
    await page.fill('#openCash', '0'); await page.click('#openBtn');
    assert.deepEqual(await page.locator('#openWho [data-w]').allTextContents(), ['Bianca', 'Beatriz']);
    await page.click(`#openWho [data-w="${bea.id}"]`); await pin('1357');
    await page.waitForSelector('#topClose:not([hidden])');
    await page.waitForSelector('#sellers [data-s]');
    assert.deepEqual(await page.locator('#sellers [data-s]').allTextContents(), ['Bianca', 'Beatriz']);
    await page.screenshot(shot('display-name-caixa'));

    // Lista de vendas e cupom: nome de exibição; tela de entrar na unidade também.
    const sellersApi = (await call(base, '/api/store/kiosk/sellers', { token: kt })).body;
    assert.equal(sellersApi.names['Maria Beatriz da Costa Rodrigues'], 'Beatriz');
    const units = (await call(base, '/api/public/units')).body;
    assert.deepEqual(units.units[0].sellers, ['Bianca', 'Beatriz']);

    // Voltar ao primeiro nome.
    await page.click('[data-view="day"]');
    await page.click(`#daySellers [data-d="${bea.id}"]`); await pin('1357');
    await page.waitForSelector('#dayBox:not([hidden])');
    assert.equal(await page.inputValue('#dnInput'), 'Beatriz');
    await page.click('#dnReset');
    await page.waitForFunction(() => /Maria/.test(document.getElementById('dnMsg').textContent));
    assert.equal((await f.db.query('SELECT display_name FROM users WHERE id=$1', [bea.id])).rows[0].display_name, null);
    await page.click('#dayLock');
    assert.deepEqual(await page.locator('#daySellers [data-d]').allTextContents(), ['Bianca', 'Maria']);

    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
