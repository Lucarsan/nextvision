import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createStoreFixture, FIXTURE_ADMIN } from './helpers/store-fixture.js';

// Assistência técnica: a tela de metas não fala de banho e aceita meta de serviços, de produtos e do total.
test('metas da assistência: sem banhos, metas de serviços, produtos e total (loja e pessoa)', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined, fullPage: true });
  try {
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 950 } }); await context.addInitScript(value => sessionStorage.setItem('nv_token', value), f.ownerToken);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await f.api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { sales_enabled: true, niche: 'electronics' } });
    const ana = await f.addOperator(f.tenant, 'full', 'Ana');
    await f.api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    await f.api('/store/sales', { method: 'POST', token: ana.token, body: { anonymous: true, payment_method: 'pix', items: [{ service: 'Troca de tela', unit_price_cents: 35000 }] } }, 201);
    await f.api('/store/sales', { method: 'POST', token: ana.token, body: { anonymous: true, payment_method: 'pix', total_cents: 12000 } }, 201);

    await page.goto(f.base + '/loja.html');
    await page.locator('.nv-sidebar [data-view="goals"]').click();
    await page.locator('#fsGoalsUnlock').click();
    await page.locator('#fsAdminF [name=login]').fill(FIXTURE_ADMIN.login); await page.locator('#fsAdminF [name=password]').fill(FIXTURE_ADMIN.password);
    await page.locator('#fsAdminF button.nv-button').first().click();
    await page.waitForSelector('#fsGoalForm');
    const card = () => page.locator('.nv-card').filter({ has: page.locator('#fsGoalForm') }).innerText();
    assert.doesNotMatch(await card(), /banho/i, 'assistência não vê banhos');
    assert.doesNotMatch(await card(), /adiciona/i, 'nem adicionais, se não vendeu nenhum');
    const store = await page.locator('.fs-goal-store').innerText();
    assert.match(store, /Serviços · 1 vendido\s*R\$\s*350,00/); assert.match(store, /Produtos\s*R\$\s*120,00/); assert.match(store, /Tudo \(total vendido\)\s*R\$\s*470,00/);
    await page.screenshot(shot('assistencia-metas-vazio'));

    await page.locator('#fsGoalForm [name="goal_services"]').fill('10.000');
    await page.locator('#fsGoalForm [name="goal_products"]').fill('5.000');
    await page.locator('#fsGoalForm [name="goal_all"]').fill('15.000,00');
    await page.getByRole('button', { name: 'Salvar metas' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.fs-goal-store .fs-goal-bar').length === 3);
    assert.match(await page.locator('.fs-goal-store').innerText(), /R\$\s*120,00 de R\$\s*5\.000,00/);
    const p = await f.api('/store/sales/performance', { admin: true });
    assert.deepEqual(p.store.goals, { services: 1000000, products: 500000, all: 1500000 });

    // Meta pessoal só de produtos para a Ana.
    const row = page.locator(`[data-user="${ana.id}"]`);
    await row.locator('[data-goal-edit]').click();
    await row.locator('[name="goal_products"]').fill('1.000');
    await row.getByRole('button', { name: 'Salvar' }).click();
    await page.waitForSelector(`[data-user="${ana.id}"] .fs-goal-bar`);
    assert.match(await page.locator(`[data-user="${ana.id}"]`).innerText(), /Produtos\s*R\$\s*120,00 de R\$\s*1\.000,00/);
    assert.equal(await page.locator(`[data-user="${ana.id}"] .fs-goal-bar`).count(), 1, 'só a meta que foi definida aparece com barra');
    assert.deepEqual((await f.api('/store/sales/performance', { admin: true })).people.find(x => x.user_id === ana.id).goals, { services: null, products: 100000, all: null });
    await page.screenshot(shot('assistencia-metas'));

    // Tirar só a meta de produtos da loja.
    await page.locator('#fsGoalForm [name="goal_products"]').fill('');
    await page.getByRole('button', { name: 'Salvar metas' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.fs-goal-store .fs-goal-bar').length === 2);

    // Serviços do dia também sem banhos.
    await page.locator('.nv-sidebar [data-view="dayservices"]').click();
    await page.waitForSelector('#fsDsKind');
    assert.doesNotMatch(await page.locator('.fs-goal-stats').innerText(), /banho/i);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
