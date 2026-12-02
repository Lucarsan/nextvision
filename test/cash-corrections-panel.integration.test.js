import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Painel da rede: aba "Caixas" (supervisora corrige caixa fechado errado, venda na forma errada e fecha o caixa aberto)
// e, no login do dono, o alerta em "Precisa de atenção" e o bloco "Alterações nos caixas" dos Relatórios.
test('rede: aba Caixas da supervisão e alterações para o dono', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 240000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined, fullPage: true });
  try {
    const { api, request, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-cxp', hostname: 'aud-cxp.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    const people = `/master/networks/${net.id}/people`;
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel Mota', email: 'g@aud-cxp.test', function: 'dono', password: 'senha-do-gabriel-123', pin: '1234' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Maria Daniela', email: 'd@aud-cxp.test', function: 'supervisor', unit_ids: [tenant], password: 'senha-da-dani-1234', pin: '5555' } }, 201);
    const login = async (email, password) => (await request('/auth/login', { method: 'POST', token: null, body: { email, password } })).data.token;
    const dono = await login('g@aud-cxp.test', 'senha-do-gabriel-123'), sup = await login('d@aud-cxp.test', 'senha-da-dani-1234');

    // Caixa de ontem fechado com 0,00 (esperado 563,50 + 120,00 − 50,00 = 633,50) e caixa de hoje aberto, com venda lançada em dinheiro.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 56350 } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 12000, payment_method: 'cash' } }, 201);
    await api('/store/cash/movements', { method: 'POST', body: { kind: 'withdrawal', amount_cents: 5000, note: 'pagamento do lanche' } }, 201);
    const c1 = (await api('/store/cash/close', { method: 'POST', body: { counted_cash_cents: 0 } })).session.id;
    await db.query("UPDATE cash_sessions SET opened_at = opened_at - interval '1 day', closed_at = closed_at - interval '1 day' WHERE id=$1", [c1]);
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 63350 } }, 201);
    const wrong = await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 29540, payment_method: 'cash' } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 4000, payment_method: 'cash' } }, 201);
    // Venda no débito cobrada no pinpad Stone + uma cobrança de teste estornada (conferência com a Stone).
    const deb = await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 27800, payment_method: 'debit' } }, 201);
    await db.query(`UPDATE sales SET tef='[{"auth":"210477","nsu":"43662100457455","brand":"02","method":"debit"}]'::jsonb WHERE id=$1`, [deb.id || deb.sale?.id]);
    await db.query(`INSERT INTO tef_transactions(tenant_id,sale_id,mode,method,amount_cents,status,auth_code,provider_tx,brand_name,card_mask,stone_code,reversed_at)
      VALUES ($1,$2,'production','debit',27800,'approved','210477','43662100457455','MASTER DEBITO','549743*********8705','100532137',NULL),
             ($1,NULL,'production','credit',130,'reversed','0FPRXY','43662100459999','VISA CREDITO','407267*********2998','100532137',now())`, [tenant, deb.id || deb.sale?.id]);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    await ctx.addInitScript(v => sessionStorage.setItem('nv_token', v), sup);
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(base + '/rede.html#caixas');
    await page.waitForSelector('#cxRows tr.cxr');
    assert.equal(await page.locator('#cxRows tr.cxr').count(), 2);
    assert.match(await page.locator('#cxRows tr.cxr').first().innerText(), /R\$ 278,00\s*1 cobrança/);
    const firstRow = await page.locator('#cxRows tr.cxr').first().innerText();
    assert.match(firstRow, /Aberto/); assert.match(firstRow, /R\$ 968,90/, 'esperado do caixa aberto: 633,50 + 295,40 + 40,00');
    assert.match(await page.locator('#cxRows tr.cxr').nth(1).innerText(), /− R\$ 633,50/);
    await page.screenshot(shot('caixas-lista'));

    // Caixa de ontem: valor contado errado.
    await page.locator('#cxRows tr.cxr').nth(1).click();
    await page.waitForSelector('#cxDlg[open] #cxCount');
    await page.fill('#cxCount', '633,50');
    await page.click('#cxSave');
    assert.equal(await page.textContent('#cxSaveMsg'), 'Escreva o motivo da correção.');
    await page.fill('#cxWhy', 'Fechou digitando zero; o dinheiro estava certo');
    await page.click('#cxSave');
    await page.waitForSelector('#cxDlg .cxmsg.ok');
    assert.match(await page.locator('#cxDlg').innerText(), /Valor contado no fechamento[\s\S]*R\$ 0,00 → R\$ 633,50/);
    assert.match(await page.locator('#cxDlg .cxk:not(.cxsk)').innerText(), /sem diferença/);
    await page.screenshot(shot('caixa-fechado-corrigido'));
    await page.click('#cxClose');

    // Caixa aberto: venda de 295,40 era no crédito; depois fecha com 673,50 contados.
    await page.locator('#cxRows tr.cxr').first().click();
    await page.waitForSelector('#cxDlg[open] #cxClCount');
    const stoneTxt = await page.locator('#cxDlg .cxstone').innerText();
    assert.match(stoneTxt, /Aprovadas na Stone\s*1 · R\$ 278,00/); assert.match(stoneTxt, /Estornadas\s*1 · R\$ 1,30/);
    assert.match(stoneTxt, /210477[\s\S]*43662100457455/); assert.match(stoneTxt, /Stone Code 100532137/);
    assert.match(await page.locator('#cxDlg').innerText(), /Débito\s*Stone/);
    await page.screenshot(shot('caixa-conferencia-stone'));
    const saleId = wrong.id || wrong.sale?.id;
    await page.click(`.slEd[data-id="${saleId}"]`);
    const ed = page.locator(`tr.cxedit[data-for="${saleId}"]`);
    await ed.locator('.slOne').selectOption('credit');
    await ed.locator('.slW').fill('Cliente pagou no cartão de crédito');
    await ed.locator('.slGo').click();
    await page.waitForSelector('#cxDlg .cxmsg.ok');
    assert.match(await page.locator('#cxDlg .cxk:not(.cxsk)').innerText(), /Dinheiro esperado\s*R\$ 673,50/);
    await page.screenshot(shot('caixa-aberto-venda-corrigida'));
    await page.fill('#cxClCount', '673,50'); await page.fill('#cxClWhy', 'Caixa ficou aberto; contei a gaveta');
    await page.click('#cxCl');
    await page.waitForFunction(() => /Caixa fechado/.test(document.querySelector('#cxDlg')?.innerText || ''));
    const s = (await db.query("SELECT status, closed_by_supervision, counted_cash_cents, expected_cash_cents FROM cash_sessions WHERE tenant_id=$1 ORDER BY opened_at DESC LIMIT 1", [tenant])).rows[0];
    assert.deepEqual(s, { status: 'closed', closed_by_supervision: true, counted_cash_cents: 67350, expected_cash_cents: 67350 });
    await page.click('#cxClose');
    // Supervisor não tem botão de marcar como visto.
    await page.click('#nav a[data-page="relatorios"]');
    await page.waitForSelector('#cxlRows tr.cxr');
    assert.equal(await page.locator('#cxlRows tr.cxr').count(), 3);
    assert.ok(await page.locator('#cxlSeen').isHidden());

    // Dono: alerta na Visão geral e alterações nos Relatórios.
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    await ctx2.addInitScript(v => sessionStorage.setItem('nv_token', v), dono);
    const g = await ctx2.newPage(); g.on('pageerror', e => errors.push(e.message)); g.on('dialog', d => d.accept());
    await g.goto(base + '/rede.html#overview');
    await g.waitForSelector('#alerts .cxGo');
    assert.match(await g.locator('#alerts').innerText(), /3 alterações nos caixas feitas pela supervisão[\s\S]*Grand Shopping: 3/);
    assert.equal(await g.textContent('#cxNav'), '3');
    await g.screenshot(shot('dono-alerta'));
    await g.click('#alerts .cxGo');
    await g.waitForSelector('#cxlRows tr.cxunseen');
    const log = await g.locator('#cxlRows').innerText();
    assert.match(log, /Maria Daniela/); assert.match(log, /Forma de pagamento da venda/); assert.match(log, /dinheiro → crédito/); assert.match(log, /Cliente pagou no cartão de crédito/);
    assert.match(log, /R\$ 968,90 → R\$ 673,50/);
    assert.match(log, /Caixa fechado pela supervisão/);
    await g.screenshot(shot('dono-relatorio'));
    await g.click('#cxlSeen');
    await g.waitForFunction(() => !document.querySelector('#cxlRows tr.cxunseen'));
    assert.ok(await g.locator('#cxlSeen').isHidden());
    // Abrir o caixa a partir do relatório (o dono também consegue ver/corrigir).
    await g.locator('#cxlRows tr.cxr').first().click();
    await g.waitForSelector('#cxDlg[open] .cxsec');
    assert.match(await g.locator('#cxDlg').innerText(), /Histórico de alterações[\s\S]*Maria Daniela/);
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await f.cleanup(); }
});
