import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';
import { methodLimit, parsePolicy } from '../src/discount-policy.js';

const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace.example.test', 'Content-Type': 'application/json' } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}'))); });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});
const AUDACE = { by_method: { cash: 10, pix: 5 }, employee_max: 50, supervisor_free: true };

test('limite pela forma de pagamento: menor % entre as formas; forma fora da lista = 0; sem regra = 50%', () => {
  const p = parsePolicy(AUDACE);
  assert.equal(methodLimit(p, ['cash']), 10); assert.equal(methodLimit(p, ['pix']), 5); assert.equal(methodLimit(p, ['debit']), 0);
  assert.equal(methodLimit(p, ['cash', 'pix']), 5); assert.equal(methodLimit(p, ['cash', 'credit']), 0); assert.equal(methodLimit(null, ['credit']), 50);
});

test('Audace: 10% no dinheiro, 5% no Pix, cartão sem desconto; funcionária 50%; supervisão livre com motivo; painel mostra quem liberou', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 240000
}, async () => {
  const f = await createStoreFixture(); let browser;
  try {
    const { api, request, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Aquiraz' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-aquiraz' } });
    const people = `/master/networks/${net.id}/people`;
    const aline = await api(people, { method: 'POST', token: masterToken, body: { name: 'Aline Souza', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    const emanuely = await api(people, { method: 'POST', token: masterToken, body: { name: 'Emanuely Lima', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel Mota', email: 'g@audace.test', function: 'dono', password: 'senha-do-gabriel-1', pin: '9999' } }, 201);
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-aquiraz' })).token;
    const owner = (await unitLogin(base, { unit_id: tenant, password: 'senha-do-gabriel-1' })).token;
    const prod = (await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty) VALUES($1,'Colar Prata','0101',10000,50) RETURNING id", [tenant])).rows[0].id;
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: aline.id, seller_pin: '1234' } }, 201);
    const sale = (pay, discount_cents, extra = {}) => request('/store/sales', { method: 'POST', token: kt, body: { anonymous: true, items: [{ product_id: prod, quantity: 1 }], ...pay, ...(discount_cents ? { discount_cents } : {}), seller_id: aline.id, seller_pin: '1234', offline_payment: !!(pay.payment_method && pay.payment_method !== 'cash' || pay.payments), ...extra } });

    // Sem regra ainda: até 50% no débito (como antes).
    assert.equal((await sale({ payment_method: 'debit' }, 3000)).status, 201);
    await db.query("UPDATE store_networks SET discount_policy=$2 WHERE id=$1", [net.id, JSON.stringify(AUDACE)]);
    assert.deepEqual((await api('/store/sales/config', { token: kt })).discount_policy, AUDACE);

    assert.equal((await sale({ payment_method: 'cash' }, 1000)).status, 201);
    assert.match((await sale({ payment_method: 'cash' }, 1100)).data.error, /até 10% da venda \(dinheiro 10%/);
    assert.equal((await sale({ payment_method: 'pix' }, 500)).status, 201);
    assert.match((await sale({ payment_method: 'pix' }, 600)).data.error, /até 5%/);
    assert.match((await sale({ payment_method: 'debit' }, 100)).data.error, /até 0%.*débito 0%/);
    assert.match((await sale({ payment_method: 'credit' }, 100)).data.error, /até 0%/);
    assert.match((await sale({ payments: [{ method: 'cash', amount_cents: 5000 }, { method: 'debit', amount_cents: 4500 }] }, 500)).data.error, /até 0%/, 'dividido: vale a forma de menor limite');
    assert.equal((await sale({ payment_method: 'debit' }, 0)).status, 201, 'sem desconto, qualquer forma');

    // Funcionária: só com a supervisão (PIN de supervisor/dono, não o da funcionária), até 50% em qualquer forma.
    const emp = pin => ({ discount_auth: { kind: 'employee', person_id: emanuely.id, pin } });
    assert.equal((await sale({ payment_method: 'credit' }, 5000, emp('4321'))).status, 401, 'PIN da própria funcionária não libera');
    assert.equal((await request('/store/discount-auth/check', { method: 'POST', token: kt, body: { kind: 'employee', person_id: emanuely.id, pin: '9999' } })).data.max_pct, 50);
    const se = await sale({ payment_method: 'credit' }, 5000, emp('9999')); assert.equal(se.status, 201, se.data.error);
    assert.match((await sale({ payment_method: 'credit' }, 5100, emp('9999'))).data.error, /até 50%/);

    // À distância: a vendedora pede 30% de funcionária; a supervisão aprova no painel com o PIN dela; vale uma venda, até 30%.
    const ask = body => request('/store/discount-requests', { method: 'POST', token: kt, body: { kind: 'employee', person_id: emanuely.id, pct: 30, gross_cents: 10000, items_summary: 'Colar Prata', seller_id: aline.id, seller_pin: '1234', ...body } });
    assert.equal((await ask({ seller_pin: '0000' })).status, 401);
    assert.match((await ask({ pct: 60 })).data.error, /até 50%/);
    const rq = await ask({}); assert.equal(rq.status, 201, rq.data.error);
    assert.equal((await api('/store/discount-requests/' + rq.data.id, { token: kt })).status, 'pending');
    const pend = await api('/network/discount-requests', { token: owner });
    assert.deepEqual(pend.items.map(i => [i.unit, i.kind, i.employee, i.seller, i.pct, i.discount_cents]), [['Aquiraz', 'employee', 'Emanuely Lima', 'Aline Souza', 30, 3000]]);
    const reqAuth = { discount_auth: { kind: 'employee', request_id: rq.data.id } };
    assert.equal((await sale({ payment_method: 'credit' }, 3000, reqAuth)).status, 403, 'antes de aprovar não vale');
    assert.equal((await request('/network/discount-requests/' + rq.data.id + '/decide', { method: 'POST', token: owner, body: { approve: true, pin: '1111' } })).status, 403);
    await api('/network/discount-requests/' + rq.data.id + '/decide', { method: 'POST', token: owner, body: { approve: true, pin: '9999' } });
    const st = await api('/store/discount-requests/' + rq.data.id, { token: kt }); assert.equal(st.status, 'approved'); assert.equal(st.decided_by, 'Gabriel Mota');
    assert.equal((await api('/network/discount-requests', { token: owner })).items.length, 0);
    assert.match((await sale({ payment_method: 'credit' }, 3100, reqAuth)).data.error, /até 30%/, 'só até o % aprovado');
    const sr = await sale({ payment_method: 'credit' }, 3000, reqAuth); assert.equal(sr.status, 201, sr.data.error);
    assert.equal((await sale({ payment_method: 'credit' }, 3000, reqAuth)).status, 409, 'aprovação vale uma venda só');
    const rd = await ask({ kind: 'supervisor', person_id: undefined, reason: 'peça com avaria', pct: 70 });
    await api('/network/discount-requests/' + rd.data.id + '/decide', { method: 'POST', token: owner, body: { approve: false, pin: '9999' } });
    assert.equal((await api('/store/discount-requests/' + rd.data.id, { token: kt })).status, 'denied');
    assert.equal((await sale({ payment_method: 'debit' }, 7000, { discount_auth: { kind: 'supervisor', request_id: rd.data.id } })).status, 403);

    // Supervisão: PIN de supervisor/dono + motivo; livre (peça com avaria).
    const sup = (pin, reason) => ({ discount_auth: { kind: 'supervisor', pin, ...(reason ? { reason } : {}) } });
    assert.match((await sale({ payment_method: 'debit' }, 7000, sup('9999'))).data.error, /motivo/);
    assert.equal((await sale({ payment_method: 'debit' }, 7000, sup('1234', 'peça com avaria'))).status, 401, 'PIN de vendedora não libera');
    const ss = await sale({ payment_method: 'debit' }, 7000, sup('9999', 'peça com avaria')); assert.equal(ss.status, 201, ss.data.error);
    const row = (await db.query('SELECT discount_auth, discount_reason FROM sales WHERE id=$1', [ss.data.sale.id])).rows[0];
    assert.deepEqual(row, { discount_auth: 'supervisor', discount_reason: 'peça com avaria' });

    const ov = await api('/network/overview', { token: owner });
    const d = ov.alerts.discounted;
    assert.ok(d.some(x => x.auth === 'supervisor' && x.auth_by === 'Gabriel Mota' && x.reason === 'peça com avaria' && x.pct === 70));
    assert.ok(d.some(x => x.auth === 'employee' && x.auth_by === 'Gabriel Mota' && x.reason === 'Funcionária: Emanuely Lima'));

    // Tela: débito mostra máximo de 0%; dinheiro aceita 10%; funcionária libera 50%.
    if (process.env.BROWSER_EXECUTABLE) {
      const require = createRequire(import.meta.url); let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
      browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'] });
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
      await page.addInitScript(t => { localStorage.setItem('fp_kiosk_token', t); sessionStorage.setItem('nv_token', t); }, kt);
      await page.goto(base + '/caixa');
      await page.fill('#scan', '0101'); await page.press('#scan', 'Enter');
      await page.locator('#finishWhy').getByText('Falta escolher em "Quem está vendendo?" e digitar o PIN.').waitFor();
      assert.ok(await page.isDisabled('#finish'));
      await page.locator('#discRule').getByText('Cliente: 10% no dinheiro, 5% no Pix; cartão sem desconto.').waitFor();
      await page.locator('#pay [data-m="debit"]').click();
      await page.locator('#discQuick [data-p="10"]').click();
      await page.locator('#discInfo').getByText('Máximo de 0% no débito').waitFor();
      await page.locator('#pay [data-m="cash"]').click();
      await page.locator('#discInfo').getByText('− R$ 10,00').waitFor();
      await page.locator('#discQuick [data-p="50"]').click();
      await page.locator('#discInfo').getByText('Máximo de 10% no dinheiro').waitFor();
      // Funcionária à distância: escolhe quem compra, pede; o painel da rede abre a janela, Gabriel aprova com o PIN.
      await page.locator('#sellers [data-s]').filter({ hasText: 'Aline' }).click(); for (const k of '1234') await page.locator('#keys [data-k="' + k + '"]').click();
      await page.waitForFunction(() => !document.getElementById('pinDlg').open);
      await page.locator('#discQuick [data-p="30"]').click();
      await page.locator('#daEmp').click();
      await page.locator('#discRule [data-de]').filter({ hasText: 'Emanuely' }).click();
      await page.locator('#daRemote').click();
      await page.locator('#discRule').getByText('Esperando a supervisão aprovar 30%').waitFor();
      const panel = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await panel.addInitScript(t => sessionStorage.setItem('nv_token', t), owner);
      await panel.goto(base + '/rede');
      await panel.locator('#drDlg[open]').waitFor();
      assert.match(await panel.locator('#drList').textContent(), /Aquiraz · Aline Souza.*funcionária para Emanuely Lima.*30% · − R\$ 30,00/s);
      if (process.env.SHOT_DIR) await panel.locator('#drDlg').screenshot({ path: process.env.SHOT_DIR + '/pedido-desconto-painel.png' });
      await panel.fill('#drList input', '9999'); await panel.locator('#drList .ok').click();
      await panel.locator('#drList').getByText('Aprovado.').waitFor();
      await page.locator('#discRule').getByText('Funcionária: Emanuely Lima: até 30%, liberado por Gabriel').waitFor({ timeout: 10000 });
      await page.locator('#discInfo').getByText('− R$ 30,00').waitFor();
      if (process.env.SHOT_DIR) await page.locator('#discRow').screenshot({ path: process.env.SHOT_DIR + '/desconto-funcionaria.png' });
      await page.locator('#discRule #daOff').click();
      await page.locator('#daSup').click(); await page.fill('#daWhy', 'peça com avaria'); await page.locator('#daWhyGo').click();
      await page.locator('#daHere').click();
      for (const k of '9999') await page.locator('#keys [data-k="' + k + '"]').click();
      await page.locator('#discRule').getByText('Desconto livre: peça com avaria, liberado por Gabriel').waitFor();
      if (process.env.SHOT_DIR) await page.locator('#discRow').screenshot({ path: process.env.SHOT_DIR + '/desconto-supervisao.png' });
    }
  } finally { await browser?.close(); await f.cleanup(); }
});
