import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Quiosque (/caixa) → Mensagens no mesmo modelo do painel da loja: lista com "Ver mensagem",
// Copiar / Já enviei / Enviar, contador "X de N enviadas" e o botão "Enviar próximo".
// O pedido de avaliação vai no fim do obrigado (uma mensagem só), com o link do próprio Google da unidade.
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'aud-mp.example.test', 'Content-Type': 'application/json' } }, res => {
    let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}')));
  });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});
const GOOGLE = 'https://search.google.com/local/writereview?placeid=ChIJv02biM1PxwcRAi4QcS32JJI';

test('quiosque: mensagens com Enviar próximo, contador, Já enviei e avaliação do Google no obrigado', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined, fullPage: true });
  try {
    const { api, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-mp', hostname: 'aud-mp.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await db.query('UPDATE tenants SET google_review_url=$2 WHERE id=$1', [tenant, GOOGLE]);
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-grand' } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);

    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const names = [['Daniela Silva', '85988880001'], ['Geison Barros', '85988880002'], ['Jonas Henrique', '85988880003']];
    for (const [name, phone] of names) await api('/store/sales', { method: 'POST', body: { new_customer: { name, phone }, total_cents: 10000, payment_method: 'pix' } }, 201);
    // Cliente sem WhatsApp válido não entra; uma 4ª com WhatsApp.
    await api('/store/sales', { method: 'POST', body: { new_customer: { name: 'Paulo Henrique', phone: '85988880004' }, total_cents: 5000, payment_method: 'pix' } }, 201);

    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-grand' })).token; assert.ok(kt);
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(v => localStorage.setItem('fp_kiosk_token', v), kt);
    await context.route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'ok' }));
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    // Cada "Enviar" abre o wa.me numa aba nova: guarda o endereço e fecha.
    const opened = [];
    context.on('page', async p => { await p.waitForLoadState('domcontentloaded').catch(() => {}); opened.push(p.url()); p.close().catch(() => {}); });
    page.on('dialog', d => d.accept());
    await page.goto(base + '/caixa');
    await page.waitForSelector('[data-view="msgs"]');
    await page.click('[data-view="msgs"]');
    // Cada consultora entra com nome + PIN (vendas sem vendedora aparecem para todas).
    await page.waitForSelector('#mgPick:not([hidden]) #mgSellers [data-m]');
    assert.match(await page.textContent('#mgNone'), /4 mensagens de clientes sem vendedora/);
    await page.click('#mgSellers [data-m]');
    await page.waitForSelector('#pinDlg[open]');
    for (const k of '4321') await page.click(`#keys [data-k="${k}"]`);
    await page.waitForSelector('#mgList .mg');
    assert.match(await page.textContent('#mgWho'), /Mensagens de Bia Souza/);
    assert.equal(await page.locator('#mgList .mgtag.none').count(), 4);

    assert.equal(await page.locator('#mgList .mg').count(), 4);
    assert.equal((await page.textContent('#mgCount')).trim(), '0 de 4 enviadas');
    assert.ok(await page.isVisible('#mgNext'));
    // Mensagem fica recolhida em "Ver mensagem", como no painel da loja.
    assert.equal(await page.isVisible('#mgList .mg .mgText'), false);
    await page.screenshot(shot('kiosk-messages'));

    // Enviar próximo abre o WhatsApp da primeira e marca como enviada.
    await page.click('#mgNext');
    await page.waitForFunction(() => document.getElementById('mgCount').textContent.trim() === '1 de 4 enviadas');
    await page.waitForTimeout(300);
    assert.equal(opened.length, 1); assert.match(decodeURIComponent(opened[0]), /wa\.me\/5585988880004\?text=Olá, Paulo!/);
    assert.equal(await page.locator('#mgList .mg.sent').count(), 1);

    // Já enviei: marca sem abrir o WhatsApp.
    await page.locator('#mgList .mg:not(.sent) .mgDone').first().click();
    await page.waitForFunction(() => document.getElementById('mgCount').textContent.trim() === '2 de 4 enviadas');
    assert.equal(opened.length, 1);
    assert.equal((await db.query("SELECT count(*)::int n FROM customer_messages WHERE tenant_id=$1 AND campaign='thanks'", [tenant])).rows[0].n, 2);

    // Uma mensagem só: obrigado + comprovante + pedido de avaliação com o link do Google (não o do FicouPronto).
    assert.equal(await page.locator('#mgTabs [data-t="review"]').count(), 0);
    const last = page.locator('#mgList .mg:not(.sent)').first();
    await last.locator('summary').click();
    const txt = await last.locator('.mgText').inputValue();
    assert.ok(txt.includes(GOOGLE), txt); assert.match(txt, /Obrigada pela compra[\s\S]*Nossas lojas:[\s\S]*avalie .* no Google/); assert.doesNotMatch(txt, /\/a\/[0-9a-f]{10}/);
    await last.locator('.mgText').fill(txt + ' Obrigada!');
    await page.screenshot(shot('kiosk-messages-open'));
    await page.click('#mgNext');
    await page.waitForFunction(() => document.getElementById('mgCount').textContent.trim() === '3 de 4 enviadas');
    await page.waitForTimeout(300);
    assert.match(decodeURIComponent(opened[1]), /Obrigada!$/);
    assert.ok(decodeURIComponent(opened[1]).includes(GOOGLE));
    assert.equal((await db.query("SELECT count(*)::int n FROM customer_messages WHERE tenant_id=$1 AND campaign='thanks' AND review_link", [tenant])).rows[0].n, 3);

    // Todas: as enviadas continuam na lista, apagadas, e o contador soma.
    await page.click('#mgNext');
    await page.waitForFunction(() => document.getElementById('mgCount').textContent.trim() === '4 de 4 enviadas');
    assert.equal(await page.isVisible('#mgNext'), false);
    assert.equal(await page.locator('#mgList .mg.sent').count(), 4);
    await page.screenshot(shot('kiosk-messages-after'));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await f.cleanup();
  }
});
