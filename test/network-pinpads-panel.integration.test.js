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

// Painel "Maquininhas" da rede (Audace, 05/12/2026): o caixa aberto informa o pinpad; dono e supervisora veem por unidade.
test('rede: aba Maquininhas mostra pinpad pronto, desconectado e sem sinal', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 240000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const { api, tenant, foreignTenant, masterToken, base, db, request } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-pp', hostname: 'aud-pp.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api(`/master/tenants/${foreignTenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Sobral' } });
    for (const t of [tenant, foreignTenant]) await api('/master/tenants/' + t, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/tenants/${tenant}/tef`, { method: 'PATCH', token: masterToken, body: { mode: 'simulator' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-mara' } });
    const people = `/master/networks/${net.id}/people`;
    const bia = await api(people, { method: 'POST', token: masterToken, body: { name: 'Bianca Lima', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel Mota', email: 'g@aud-pp.test', function: 'dono', password: 'senha-do-gabriel-123', pin: '4321' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Maria Daniela', email: 'd@aud-pp.test', function: 'supervisor', unit_ids: [foreignTenant], password: 'senha-da-dani-1234', pin: '5555' } }, 201);
    const login = async (email, password) => (await request('/auth/login', { method: 'POST', token: null, body: { email, password } })).data.token;
    const dono = await login('g@aud-pp.test', 'senha-do-gabriel-123'), sup = await login('d@aud-pp.test', 'senha-da-dani-1234');
    const kt = (await hostPost(base, '/api/auth/unit', 'aud-pp.example.test', { unit_id: tenant, password: 'senha-mara' })).token; assert.ok(kt);
    await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: bia.id, seller_pin: '1234' } }, 201);

    // Antes de abrir o caixa: sem sinal.
    let d = await api('/network/pinpads', { token: dono });
    assert.deepEqual(d.units.map(u => [u.unit, u.tef_mode, u.status]), [['Maracanaú', 'simulator', null], ['Sobral', 'off', null]]);
    // Supervisora só vê as unidades dela.
    assert.deepEqual((await api('/network/pinpads', { token: sup })).units.map(u => u.unit), ['Sobral']);

    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    // Caixa aberto no PC da unidade: a vigia ativa o pinpad e informa "ok".
    const kctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    await kctx.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    const kp = await kctx.newPage(); const errors = []; kp.on('pageerror', e => errors.push(e.message));
    await kp.goto(base + '/caixa.html');
    await kp.waitForFunction(() => /simulador/.test(document.getElementById('chipStone').textContent) && document.getElementById('chipStone').classList.contains('ok'), null, { timeout: 20000 });
    for (let i = 0; i < 50 && !(await db.query('SELECT 1 FROM tef_pinpad_status WHERE tenant_id=$1', [tenant])).rowCount; i++) await new Promise(r => setTimeout(r, 200));
    d = await api('/network/pinpads', { token: dono });
    assert.equal(d.units[0].status, 'ok'); assert.equal(d.units[0].serial, 'SIM-PPC930'); assert.equal(d.units[0].live, true);

    const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    await ctx.addInitScript(v => sessionStorage.setItem('nv_token', v), dono);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/rede.html#maquininhas');
    await page.waitForSelector('#ppRows tr td .pps');
    let rows = await page.locator('#ppRows tr').allInnerTexts();
    assert.match(rows[0], /Maracanaú\s+simulador\s+Pronto\s+nº SIM-PPC930\s+Reconhece/);
    assert.match(rows[1], /Sobral\s+TEF desligado/);
    await page.screenshot(shot('maquininhas-pronto'));

    // Pinpad cai (cabo tirado): o caixa informa e o painel mostra em vermelho, com selo no menu.
    await api('/store/tef/status', { method: 'POST', token: kt, body: { status: 'off', message: 'Pinpad não encontrado em nenhuma porta. Confira se o pinpad está no USB.' } });
    await db.query(`INSERT INTO tef_transactions(tenant_id,mode,method,amount_cents,status,message) VALUES ($1,'simulator','credit',56500,'error','O pinpad não estava pronto (G999)')`, [tenant]);
    await page.click('#ppGo');
    await page.waitForFunction(() => /Desconectado/.test(document.getElementById('ppRows').textContent));
    rows = await page.locator('#ppRows tr').allInnerTexts();
    assert.match(rows[0], /Desconectado[\s\S]*Não reconhece o pinpad[\s\S]*Crédito R\$ 565,00 · erro/);
    assert.equal(await page.locator('#ppNav').textContent(), '1');
    await page.screenshot(shot('maquininhas-desconectado'));

    // Caixa fechado no PC (sem sinal há mais de 3 minutos).
    await kp.close();
    await db.query("UPDATE tef_pinpad_status SET seen_at=now()-interval '10 minutes' WHERE tenant_id=$1", [tenant]);
    await page.click('#ppGo');
    await page.waitForFunction(() => /Sem sinal do caixa/.test(document.getElementById('ppRows').textContent));
    assert.match((await page.locator('#ppRows tr').allInnerTexts())[0], /Último sinal há 10 min/);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
