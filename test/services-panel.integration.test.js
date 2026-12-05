import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Quiosque (/caixa) e painel da rede (/rede.html):
// - Mensagens: cada consultora entra com nome + PIN e vê só as mensagens das vendas dela.
// - Nome da cliente clicável fora da aba Clientes (Vendas e caixa, Serviços) abre o histórico.
// - Serviços: nova OS ligada à cliente, mandada no WhatsApp, voltou para a loja, cliente avisada.
// - Rede: aba Serviços com o que precisa de atenção e a ficha da cliente pelo nome.
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'aud-sv.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});
const pin = async (page, p) => { await page.waitForSelector('#pinDlg[open]'); for (const k of p) await page.click(`#keys [data-k="${k}"]`); await page.waitForFunction(() => !document.getElementById('pinDlg').open); };

test('quiosque e rede: mensagens por consultora, nome clicável e aba Serviços', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 240000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined, fullPage: true });
  try {
    const { api, request, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-sv', hostname: 'aud-sv.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-maracanau' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Ana Lima', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Dani', email: 'dani@aud-sv.test', function: 'supervisor', unit_ids: [tenant], password: 'senha-da-dani-123', pin: '5555' } }, 201);
    const ids = Object.fromEntries((await db.query("SELECT name, id FROM users WHERE tenant_id=$1 AND login_kind='pin'", [tenant])).rows.map(r => [r.name, r.id]));
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-maracanau' })).token; assert.ok(kt);
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    // Uma venda de cada consultora.
    await api('/store/sales', { method: 'POST', token: kt, body: { new_customer: { name: 'Joyce Alexandre', phone: '85985029260' }, total_cents: 10000, payment_method: 'pix', seller_id: ids['Bia Souza'], seller_pin: '4321' } }, 201);
    await api('/store/sales', { method: 'POST', token: kt, body: { new_customer: { name: 'Carla Costa', phone: '85992327205' }, total_cents: 8000, payment_method: 'pix', seller_id: ids['Ana Lima'], seller_pin: '1234' } }, 201);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    await context.route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'ok' }));
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    const opened = []; context.on('page', async p => { await p.waitForLoadState('domcontentloaded').catch(() => {}); opened.push(decodeURIComponent(p.url())); p.close().catch(() => {}); });
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('[data-view="services"]');

    // Mensagens: Ana entra e só vê a da Carla (venda dela).
    await page.click('[data-view="msgs"]');
    await page.waitForSelector('#mgPick:not([hidden])');
    assert.equal(await page.locator('#mgSellers [data-m]').count(), 2);
    await page.screenshot(shot('msgs-pick'));
    await page.click(`#mgSellers [data-m="${ids['Ana Lima']}"]`); await pin(page, '1234');
    await page.waitForSelector('#mgList .mg');
    assert.deepEqual(await page.locator('#mgList .mgname').allTextContents(), ['Carla Costa']);
    await page.screenshot(shot('msgs-ana'));
    await page.click('#mgList .mgSend');
    await page.waitForFunction(() => document.getElementById('mgCount').textContent.includes('1 de 1'));
    assert.equal((await db.query("SELECT u.name FROM customer_messages m JOIN users u ON u.id=m.created_by WHERE m.campaign='thanks'")).rows[0].name, 'Ana Lima');
    // Trocar pessoa: Bia vê a da Joyce.
    await page.click('#mgSwap'); await page.waitForSelector('#mgPick:not([hidden])');
    await page.click(`#mgSellers [data-m="${ids['Bia Souza']}"]`); await pin(page, '4321');
    await page.waitForSelector('#mgList .mg');
    assert.deepEqual(await page.locator('#mgList .mgname').allTextContents(), ['Joyce Alexandre']);
    // Nome clicável na lista de mensagens abre o histórico.
    await page.click('#mgList .mgname .cl');
    await page.waitForSelector('#chDlg[open]');
    assert.match(await page.textContent('#chBody h2'), /Joyce Alexandre/);
    await page.click('#chX');

    // Vendas e caixa: nome clicável.
    await page.click('[data-view="sales"]');
    await page.waitForSelector('#tSales .cl');
    await page.locator('#tSales .cl', { hasText: 'Carla Costa' }).click();
    await page.waitForSelector('#chDlg[open]'); assert.match(await page.textContent('#chBody h2'), /Carla Costa/); await page.click('#chX');

    // Serviços: nova OS para a Joyce (busca pelo telefone), sinal em dinheiro, aberta com o PIN da Bia.
    await page.click('[data-view="services"]');
    await page.waitForSelector('#svTabs [data-t]');
    await page.click('#svNew'); await page.waitForSelector('#snDlg[open]');
    await page.click('#snKind [data-k="banho"]');
    await page.fill('#snCustQ', '98502');
    await page.waitForSelector('#snCustRes [data-c]'); await page.click('#snCustRes [data-c]');
    await page.fill('#snNum', '4580'); await page.fill('#snBuy', '2025-03-10');
    await page.fill('#snItems', '1. Aliança aço banhada\n2. Brinco semijoia');
    // Sem o tipo da OS (análise ou paga) e sem os dados da compra: avisa antes de pedir o PIN.
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`);
    assert.match(await page.textContent('#snMsg'), /tipo da OS/);
    // Análise: sem sinal (os campos somem). Paga: valor obrigatório.
    await page.click('#snBill [data-b="analise"]');
    assert.equal(await page.isVisible('#snDep'), false); assert.match(await page.textContent('#snPriceL'), /se já souber/);
    // Garantia e cortesia: sem custo (valor e sinal somem).
    await page.click('#snBill [data-b="garantia"]');
    assert.equal(await page.isVisible('#snPrice'), false); assert.equal(await page.isVisible('#snDep'), false);
    await page.click('#snBill [data-b="cortesia"]'); assert.equal(await page.isVisible('#snPrice'), false);
    await page.click('#snBill [data-b="paga"]'); assert.equal(await page.isVisible('#snDep'), true);
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`);
    assert.match(await page.textContent('#snMsg'), /código do produto/);
    await page.fill('#snProd', '0796'); await page.press('#snProd', 'Enter');
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`);
    assert.match(await page.textContent('#snMsg'), /pagou na peça/);
    await page.fill('#snBuyPrice', '189,90');
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`);
    assert.match(await page.textContent('#snMsg'), /OS paga: informe o valor/);
    await page.fill('#snPrice', '118,00'); await page.fill('#snDep', '50,00');
    // Sem a forma do sinal: avisa antes de pedir o PIN.
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`);
    assert.match(await page.textContent('#snMsg'), /forma do sinal/); assert.equal(await page.evaluate(() => document.getElementById('pinDlg').open), false);
    await page.selectOption('#snDepM', 'cash');
    await page.screenshot(shot('service-new'));
    await page.click(`#snWho [data-w="${ids['Bia Souza']}"]`); await pin(page, '4321');
    await page.waitForSelector('#snDone:not([hidden])');
    assert.match(await page.textContent('#snDone'), /OS nº 4580 aberta para Joyce Alexandre/); assert.match(await page.textContent('#snDone'), /entrou na gaveta/);
    await page.screenshot(shot('service-done'));
    await page.click('#snWa'); await page.waitForTimeout(400);
    assert.equal(opened.length, 2);
    assert.match(opened[1], /wa\.me\/5585985029260\?text=Olá, Joyce! Recebemos sua peça na Audace Joias Maracanaú/); assert.match(opened[1], /\/os\/[A-Za-z0-9]{10}/);
    await page.click('#snSee'); await page.waitForSelector('#svDlg[open] [data-a="pronta"]');
    assert.match(await page.textContent('#svBody'), /Data da compra10\/03\/2025/); assert.match(await page.textContent('#svBody'), /Código do produto0796/);
    assert.match(await page.textContent('#svBody'), /Valor que pagou na compraR\$\s?189,90/); assert.match(await page.textContent('#svBody h2'), /PAGA/);
    await page.screenshot(shot('service-detail'));
    // Voltou para a loja (PIN da Ana) → pronta, pede para avisar a cliente.
    await page.click('#svDlg [data-a="pronta"]');
    await page.click(`#svWhoBox [data-w="${ids['Ana Lima']}"]`); await pin(page, '1234');
    await page.waitForSelector('#svDlg [data-a="avisar"]');
    assert.match(await page.textContent('#svBody'), /a cliente ainda não foi avisada/);
    await page.click('#svDlg [data-a="avisar"]'); await page.waitForTimeout(300);
    // Sem escolher como a peça voltou, não abre o WhatsApp.
    await page.click(`#svWhoBox [data-w="${ids['Ana Lima']}"]`); await page.waitForTimeout(200);
    assert.equal(opened.length, 2); assert.match(await page.textContent('#svMsg'), /Escolha como a peça voltou/);
    // Troca liberada: pede o valor do crédito; a mensagem sai assinada pela Ana com o valor.
    await page.click('#svExtra [data-o="credito"]'); await page.fill('#svCred', '139,90');
    await page.click(`#svWhoBox [data-w="${ids['Ana Lima']}"]`); await page.waitForTimeout(300);
    const msg = decodeURIComponent(opened[2].split('?text=')[1]);
    assert.match(msg, /^Olá, \*Joyce\*! Tudo bem\?/); assert.match(msg, /Sou a \*Ana\*, consultora da Audace Joias \*Maracanaú\*\./);
    assert.match(msg, /liberou a troca da peça que você trouxe \(OS nº 4580\), e você tem \*R\$\s?139,90\* de crédito/); assert.match(msg, /via branca entregue na abertura/);
    await page.screenshot(shot('service-notify-outcome'));
    await pin(page, '1234');
    await page.waitForFunction(() => /Cliente avisada no WhatsApp · Ana Lima · Troca liberada \(crédito\) R\$\s?139,90/.test(document.getElementById('svBody').textContent));
    assert.match(await page.textContent('#svBody'), /ResultadoTroca liberada \(crédito\) · R\$\s?139,90/);
    // Nome da cliente dentro da OS abre o histórico, com a OS listada.
    await page.click('#svBody .cl'); await page.waitForSelector('#chDlg[open] .svhist');
    assert.match(await page.textContent('#chBody'), /OS nº 4580 · Banho de ouro/);
    await page.screenshot(shot('customer-history-os'));
    await page.click('#chX');
    if (await page.evaluate(() => document.getElementById('svDlg').open)) await page.click('#svX');
    await page.waitForSelector('#svRows .svrow');
    assert.match(await page.textContent('#svRows'), /Pronta na loja/);
    await page.screenshot(shot('services-list'));
    assert.equal((await db.query("SELECT count(*)::int n FROM cash_movements WHERE kind='deposit' AND service_id IS NOT NULL")).rows[0].n, 1);
    // Garantia não tem mais "Conserto".
    await page.click('[data-view="warranty"]'); assert.match(await page.textContent('#viewWarranty .sub'), /aba Serviços/);
    assert.deepEqual(errors, []);

    // Painel da rede: OS com prazo vencido aparece em atenção; nome da cliente abre a ficha.
    await db.query("UPDATE jewelry_services SET status='aguardando', ready_at=NULL, notified_at=NULL, due_on=current_date-3, sent_at=now()");
    const sup = (await request('/auth/login', { method: 'POST', token: null, body: { email: 'dani@aud-sv.test', password: 'senha-da-dani-123' } })).data.token;
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx2.addInitScript(v => sessionStorage.setItem('nv_token', v), sup);
    const rp = await ctx2.newPage(); const errs2 = []; rp.on('pageerror', e => errs2.push(e.message));
    await rp.goto(base + '/rede.html#overview');
    await rp.waitForSelector('#alerts .svOpen', { state: 'attached' });
    assert.match(await rp.textContent('#alerts'), /1 ordem de serviço precisa de atenção/);
    await rp.click('[data-page="servicos"]');
    await rp.waitForSelector('#nsvRows .svr');
    assert.match(await rp.textContent('#nsvUnits'), /Maracanaú/);
    await rp.click('#nsvTabs [data-t="atencao"]'); await rp.waitForFunction(() => /Prazo de entrega vencido/.test(document.getElementById('nsvRows').textContent));
    await rp.screenshot(shot('network-services'));
    await rp.click('#nsvRows .cl'); await rp.waitForSelector('#fpCust[open] h2');
    assert.match(await rp.textContent('#fpCust'), /Joyce Alexandre[\s\S]*OS nº 4580/);
    await rp.screenshot(shot('network-customer'));
    await rp.click('#fpCust [data-x]');
    await rp.click('#nsvRows .svr td:first-child'); await rp.waitForSelector('#fpSv[open] h2');
    assert.match(await rp.textContent('#fpSv'), /OS nº 4580/);
    assert.deepEqual(errs2, []);
  } finally {
    await browser?.close();
    await f.cleanup();
  }
});
