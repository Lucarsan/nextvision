import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Tela do quiosque: acréscimo e frete (qualquer valor) somados ao total antes de finalizar.
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace-ex.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});

test('tela do quiosque: acréscimo e frete somam ao valor da venda, aparecem na conferência e no comprovante', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-ex', hostname: 'audace-ex.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Messejana' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-messejana' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    await f.db.query("INSERT INTO products(tenant_id,name,barcode,code,price_cents,stock_qty) VALUES($1,'Colar Elos','777','777',21000,3)", [tenant]);
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-messejana' })).token; assert.ok(kt);
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('#closedBox:not([hidden])');
    await page.fill('#openCash', '0'); await page.click('#openBtn');
    await page.locator('#openWho [data-w]').first().click();
    await page.waitForSelector('#pinDlg[open]');
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForSelector('#topClose:not([hidden])');
    await page.fill('#scan', '777'); await page.press('#scan', 'Enter');
    await page.waitForFunction(() => !/Nenhuma/.test(document.getElementById('itemsInfo').textContent));
    await page.locator('#sellers [data-s]').first().click();
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForFunction(() => !document.getElementById('pinDlg').open);

    // 210,00 − 10% (21,00) = 189,00; + acréscimo 15,50 + frete 25,00 = 229,50.
    await page.click('#discQuick [data-p="10"]');
    await page.waitForFunction(() => /R\$\s*189,00/.test(document.getElementById('total').textContent));
    await page.fill('#addBrl', '15,50');
    await page.fill('#shipBrl', '25');
    await page.waitForFunction(() => /R\$\s*229,50/.test(document.getElementById('total').textContent));
    // Resumo da conta: cada valor numa linha, total com a forma de pagamento.
    const sum = await page.textContent('#sumBox');
    assert.match(sum, /Peças \(1\)\s*R\$\s*210,00/); assert.match(sum, /Desconto da venda \(10%\)\s*− R\$\s*21,00/);
    assert.match(sum, /Acréscimo\s*\+ R\$\s*15,50/); assert.match(sum, /Frete\s*\+ R\$\s*25,00/);
    await page.click('#pay [data-m="pix"]');
    assert.equal(await page.textContent('#totalLabel'), 'Total · Pix');
    // Tocar de novo no atalho marcado tira o desconto; tocar outra vez põe de volta.
    await page.click('#discQuick [data-p="10"]');
    await page.waitForFunction(() => /R\$\s*250,50/.test(document.getElementById('total').textContent));
    assert.ok(await page.isHidden('#sumDiscR'));
    await page.click('#discQuick [data-p="10"]');
    await page.waitForFunction(() => /R\$\s*229,50/.test(document.getElementById('total').textContent));
    await page.screenshot(shot('quiosque-acrescimo-frete'));

    // Conferência: linhas de acréscimo e frete e o total com os dois.
    await page.click('#finish');
    await page.waitForSelector('#rvDlg[open]');
    const rv = await page.textContent('#rvBody');
    assert.match(rv, /Acréscimo\s*\+ R\$\s*15,50/i); assert.match(rv, /Frete\s*\+ R\$\s*25,00/i); assert.match(rv, /R\$\s*229,50/);
    await page.screenshot(shot('quiosque-conferencia-frete'));
    await page.click('#rvOk');
    await page.waitForFunction(() => /registrada/.test(document.getElementById('doneBox').textContent), null, { timeout: 15000 });
    const sale = (await f.db.query('SELECT total_cents,discount_cents,surcharge_cents,shipping_cents,payment_method,receipt_code FROM sales WHERE tenant_id=$1', [tenant])).rows[0];
    assert.deepEqual([sale.total_cents, sale.discount_cents, sale.surcharge_cents, sale.shipping_cents, sale.payment_method], [22950, 2100, 1550, 2500, 'pix']);
    // Depois de finalizar, os campos voltam vazios para a próxima venda.
    assert.equal(await page.inputValue('#addBrl'), ''); assert.equal(await page.inputValue('#shipBrl'), '');

    // Comprovante digital (/g/): acréscimo e frete antes do total pago.
    const g = await context.newPage(); await g.goto(base + '/g/' + sale.receipt_code);
    await g.waitForFunction(() => /não é documento fiscal/i.test(document.body.innerText));
    const txt = await g.evaluate(() => document.body.innerText);
    assert.match(txt, /Acréscimo\s*\+ R\$\s*15,50/); assert.match(txt, /Frete\s*\+ R\$\s*25,00/); assert.match(txt, /Total pago\s*R\$\s*229,50/);
    await g.screenshot({ ...shot('comprovante-frete'), fullPage: true });
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await f.cleanup(); }
});
