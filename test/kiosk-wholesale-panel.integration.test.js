import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Quiosque: "Aplicar desconto para lojista" → CNPJ consultado na hora → desconto por categoria (tabela da Audace).
const RULES = readFileSync(new URL('../sql/110_wholesale_discount.sql', import.meta.url), 'utf8').match(/wholesale_rules = '(\[[\s\S]*?\])'::jsonb/)[1];
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace-ws.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});

test('quiosque: desconto lojista com CNPJ consultado na Receita', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  // Receita de mentira (formato da BrasilAPI): um CNPJ ativo, um baixado; o resto não existe.
  const COMPANIES = {
    '11222333000181': { cnpj: '11222333000181', razao_social: 'BRILHO REVENDA DE JOIAS LTDA', nome_fantasia: 'BRILHO', descricao_situacao_cadastral: 'ATIVA', municipio: 'FORTALEZA', uf: 'CE' },
    '19131243000197': { cnpj: '19131243000197', razao_social: 'EMPRESA ENCERRADA ME', nome_fantasia: '', descricao_situacao_cadastral: 'BAIXADA', municipio: 'SOBRAL', uf: 'CE' }
  };
  let receitaUp = true;
  const receita = http.createServer((req, res) => {
    const c = req.url.split('/').pop();
    if (!receitaUp) { res.writeHead(503); return res.end('{}'); }
    res.writeHead(COMPANIES[c] ? 200 : 404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(COMPANIES[c] || { message: 'CNPJ não encontrado' }));
  });
  receita.listen(0, '127.0.0.1'); await once(receita, 'listening');
  const rbase = 'http://127.0.0.1:' + receita.address().port;
  const f = await createStoreFixture({ env: { CNPJ_BRASILAPI_URL: rbase + '/brasilapi/', CNPJ_WS_URL: rbase + '/cnpjws/', RECEITAWS_URL: rbase + '/receitaws/', CNPJ_LOOKUP_TIMEOUT_MS: '2000' } });
  let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, masterToken, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-ws', hostname: 'audace-ws.example.test' } }, 201);
    await f.db.query('UPDATE store_networks SET wholesale_rules=$2::jsonb WHERE id=$1', [net.id, RULES]);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Messejana' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-messejana' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    // Aço 20%, Prata 10%, Relógio 5%, semijoia (sem material no nome) 20%.
    await f.db.query(`INSERT INTO products(tenant_id,name,family,barcode,code,price_cents,stock_qty) VALUES
      ($1,'ARGOLA AÇO CRAVEJADA G','BRINCOS','101','101',5000,5),($1,'BRINCO PRATA MÃO DE FÁTIMA','BRINCOS','102','102',8990,5),
      ($1,'RELOGIO CHELSEA GOLD 32MM SG','GERAL','103','103',29900,5),($1,'COLAR RÓDIO PONTO DE LUZ','COLAR','104','104',12000,5)`, [tenant]);
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-messejana' })).token; assert.ok(kt);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1100 } });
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
    for (const [n, code] of ['101', '102', '103', '104'].entries()) {
      await page.fill('#scan', code); await page.press('#scan', 'Enter');
      await page.waitForFunction(k => document.querySelectorAll('#items tr').length === k, n + 1);
    }
    await page.click('#pay [data-m="cash"]');
    await page.locator('#sellers [data-s]').first().click();
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForFunction(() => !document.getElementById('pinDlg').open);
    // Um desconto manual antes: some quando o desconto lojista entra (não somam).
    await page.fill('#discPct', '5'); await page.dispatchEvent('#discPct', 'input');

    // Botão no caixa → pop-up. CNPJ com dígito errado: avisa sem consultar.
    assert.equal(await page.isVisible('#wsBtn'), true);
    await page.click('#wsBtn'); await page.waitForFunction(() => document.getElementById('wsDlg').open);
    assert.match(await page.textContent('#wsRates'), /Aço\s*20%[\s\S]*Relógios\s*5%/);
    assert.match(await page.textContent('#wsNote'), /descontos manuais desta venda serão tirados/);
    await page.type('#wsCnpj', '11222333000182');
    await page.waitForFunction(() => /dígitos finais não batem/.test(document.getElementById('wsMsg').textContent));
    assert.equal(await page.isDisabled('#wsApply'), true);
    // CNPJ existente, mas BAIXADO: não libera.
    await page.fill('#wsCnpj', ''); await page.type('#wsCnpj', '19131243000197');
    await page.waitForFunction(() => /BAIXADA/.test(document.getElementById('wsRes').textContent));
    assert.equal(await page.isDisabled('#wsApply'), true);
    // CNPJ que não existe na Receita.
    await page.fill('#wsCnpj', ''); await page.type('#wsCnpj', '11444777000161');
    await page.waitForFunction(() => /não encontrado/.test(document.getElementById('wsMsg').textContent));
    // CNPJ ativo: mostra razão social e situação; a máscara formata.
    await page.fill('#wsCnpj', ''); await page.type('#wsCnpj', '11222333000181');
    await page.waitForFunction(() => /ATIVA/.test(document.getElementById('wsRes').textContent));
    assert.equal(await page.inputValue('#wsCnpj'), '11.222.333/0001-81');
    assert.match(await page.textContent('#wsRes'), /BRILHO REVENDA DE JOIAS LTDA/);
    await page.screenshot(shot('lojista-popup'));
    await page.click('#wsApply');

    // Peças: 50,00−10,00 (aço 20%) + 89,90−8,99 (prata 10%) + 299,00−14,95 (relógio 5%) + 120,00−24,00 (semijoia 20%) = 500,96.
    await page.waitForFunction(() => /R\$\s*500,96/.test(document.getElementById('total').textContent));
    const itemsTxt = await page.textContent('#items');
    assert.match(itemsTxt, /Lojista · Aço 20% · − R\$\s*10,00/); assert.match(itemsTxt, /Lojista · Prata 10% · − R\$\s*8,99/);
    assert.match(itemsTxt, /Lojista · Relógios 5% · − R\$\s*14,95/); assert.match(itemsTxt, /Lojista · Semijoias 20% · − R\$\s*24,00/);
    assert.equal(await page.isVisible('#discRow'), false, 'desconto manual fica escondido');
    assert.match(await page.textContent('#wsBox'), /BRILHO REVENDA DE JOIAS LTDA[\s\S]*11\.222\.333\/0001-81/);
    assert.match(await page.textContent('#sumBox'), /Desconto lojista\s*− R\$\s*57,94/);
    await page.screenshot(shot('lojista-caixa'));

    await page.click('#finish');
    await page.waitForFunction(() => document.getElementById('rvDlg').open);
    const rv = await page.textContent('#rvBody');
    assert.match(rv, /lojista Aço 20%: − R\$\s*10,00/); assert.match(rv, /Desconto lojista: BRILHO REVENDA/); assert.match(rv, /4 peças\s*R\$\s*500,96/);
    assert.doesNotMatch(rv, /Desconto da venda/);
    await page.click('#rvOk');
    await page.waitForFunction(() => /registrada/.test(document.getElementById('doneBox').textContent), null, { timeout: 15000 });
    assert.match(await page.textContent('#doneBox'), /desconto lojista: BRILHO REVENDA/);

    const sale = (await f.db.query('SELECT id,total_cents,discount_cents,wholesale_cnpj,wholesale_name FROM sales WHERE tenant_id=$1', [tenant])).rows[0];
    assert.deepEqual([sale.total_cents, sale.discount_cents, sale.wholesale_cnpj, sale.wholesale_name], [50096, 5794, '11222333000181', 'BRILHO REVENDA DE JOIAS LTDA']);

    // "Nova venda" tira o lojista.
    await page.click('#newSale');
    assert.equal(await page.isVisible('#wsBox'), false); assert.equal(await page.isVisible('#discRow'), true);

    // Servidor: calcula sozinho (ignora a tela), recusa CNPJ não consultado, baixado, e desconto manual junto.
    const seller = (await f.db.query("SELECT id FROM users WHERE tenant_id=$1 AND name='Bia Souza'", [tenant])).rows[0].id;
    const ids = Object.fromEntries((await f.db.query('SELECT barcode,id FROM products WHERE tenant_id=$1', [tenant])).rows.map(x => [x.barcode, x.id]));
    const post = (path, body) => page.evaluate(async ([p, b]) => { const r = await fetch('/api' + p, { method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('fp_kiosk_token'), 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, [path, body]);
    const b0 = { payment_method: 'cash', seller_id: seller, seller_pin: '4321', anonymous: true, items: [{ product_id: ids['102'], quantity: 2 }] };
    let r = await post('/store/sales', { ...b0, wholesale_cnpj: '11.444.777/0001-61' });
    assert.equal(r.status, 409); assert.match(r.body.error, /Consulte o CNPJ/);
    r = await post('/store/sales', { ...b0, wholesale_cnpj: '19131243000197' });
    assert.equal(r.status, 403); assert.match(r.body.error, /não está ativo/);
    r = await post('/store/sales', { ...b0, wholesale_cnpj: '11222333000181', discount_cents: 100 });
    assert.equal(r.status, 400); assert.match(r.body.error, /não soma/);
    r = await post('/store/sales', { ...b0, wholesale_cnpj: '11222333000181' });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.sale.total_cents, 17980 - 1798);

    // Receita fora do ar: vale a consulta ATIVA guardada (avisando a data); CNPJ nunca consultado não passa.
    receitaUp = false;
    r = await post('/store/wholesale/cnpj', { cnpj: '11222333000181' });
    assert.equal(r.status, 200); assert.equal(r.body.active, true); assert.ok(r.body.cached_at);
    r = await post('/store/wholesale/cnpj', { cnpj: '11444777000161' });
    assert.equal(r.status, 503);

    // Loja fora de rede com tabela: sem botão e sem consulta.
    await f.db.query('UPDATE store_networks SET wholesale_rules=NULL WHERE id=$1', [net.id]);
    r = await post('/store/wholesale/cnpj', { cnpj: '11222333000181' });
    assert.equal(r.status, 403);
    await page.reload(); await page.waitForSelector('#cashBox:not([hidden])');
    assert.equal(await page.isVisible('#wsBtn'), false);
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await f.cleanup(); receita.close(); }
});
