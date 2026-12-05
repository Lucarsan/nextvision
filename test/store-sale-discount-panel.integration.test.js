import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Caixa da loja: campo "Desconto" acima do pagamento, valor livre (R$ ou %), para a venda toda.
// Vale também em venda só de serviço e em valor digitado (Alê Pet's, 05/12/2026).
test('caixa: desconto livre na venda toda (serviço, valor digitado e erros)', {
  skip: process.env.TEST_DATABASE_URL && process.env.BROWSER_EXECUTABLE ? false : 'Set TEST_DATABASE_URL and BROWSER_EXECUTABLE', timeout: 180000
}, async () => {
  const f = await createStoreFixture(); let browser;
  const shot = name => ({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/' + name + '.png' : undefined });
  try {
    const require = createRequire(import.meta.url);
    let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
    browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } }); await context.addInitScript(value => sessionStorage.setItem('nv_token', value), f.ownerToken);
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    const { api } = f;
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { sales_enabled: true } });
    await page.goto(f.base + '/loja.html');
    await page.locator('.nv-sidebar [data-view="cash"]').click();
    await page.locator('#fsOpen [name="opening"]').fill('0');
    await page.getByRole('button', { name: 'Abrir caixa' }).click();
    await page.waitForSelector('#fsSale');
    const feedback = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('panelFeedback')?.textContent || ''), re.source);

    // Venda vazia: sem campo de desconto.
    assert.equal(await page.locator('#fsDiscBox').isVisible(), false);

    // 1) Só serviço, desconto em R$ com centavos: 85 − 7,50 = 77,50.
    await page.getByRole('button', { name: 'Serviço', exact: true }).click();
    await page.locator('#fsSvcName').fill('Banho e tosa'); await page.locator('#fsSvcPrice').fill('85');
    await page.waitForSelector('#fsDiscBox:not([hidden])');
    await page.locator('#fsDiscount').fill('7,50');
    await page.waitForFunction(() => /−\s*R\$\s?7,50[\s\S]*total\s*R\$\s?77,50/.test(document.getElementById('fsDiscOut').textContent));
    await page.getByRole('button', { name: 'Não quis se identificar' }).click();
    await page.locator('#fsSale [name=method][value=cash]').check({ force: true });
    await page.locator('#fsSale [name=received]').fill('100');
    await page.waitForFunction(() => /Troco:\s*R\$\s?22,50/.test(document.getElementById('fsChangeOut').textContent));
    await page.locator('.fs-newsale').screenshot(shot('desconto-servico'));
    await page.getByRole('button', { name: 'Registrar serviço' }).click();
    await feedback(/Serviço #1 registrado: R\$\s?77,50/);
    let sale = (await api('/store/cash')).sales[0];
    const disc = async id => (await f.db.query('SELECT discount_cents FROM sales WHERE id=$1', [id])).rows[0].discount_cents;
    assert.equal(sale.total_cents, 7750); assert.equal(await disc(sale.id), 750);
    assert.equal(sale.items.reduce((a, i) => a + i.total_cents, 0), 7750);
    assert.equal(await page.locator('#fsDiscount').inputValue(), '', 'campo limpo para a próxima venda');

    // 2) Valor digitado (sem produtos), desconto em %: 200 − 10% = 180.
    await page.getByRole('button', { name: 'Produto', exact: true }).click();
    await page.locator('#fsSale [name="total"]').fill('200');
    await page.locator('#fsDiscount').fill('10%');
    await page.waitForFunction(() => /total\s*R\$\s?180,00/.test(document.getElementById('fsDiscOut').textContent));
    await page.getByRole('button', { name: 'Não quis se identificar' }).click();
    await page.getByRole('button', { name: 'Registrar venda' }).click();
    await feedback(/Venda #2 registrada: R\$\s?180,00/);
    sale = (await api('/store/cash')).sales[0];
    assert.equal(sale.total_cents, 18000); assert.equal(await disc(sale.id), 2000);

    // 3) Desconto inválido ou maior que a venda: avisa e não registra.
    await page.locator('#fsSale [name="total"]').fill('50');
    await page.locator('#fsDiscount').fill('abc');
    await page.waitForFunction(() => /Desconto inválido/.test(document.getElementById('fsDiscOut').textContent));
    await page.getByRole('button', { name: 'Não quis se identificar' }).click();
    await page.getByRole('button', { name: 'Registrar venda' }).click();
    await page.waitForFunction(() => /Desconto inválido/.test(document.getElementById('fsSaleStatus').textContent));
    await page.locator('#fsDiscount').fill('50');
    await page.waitForFunction(() => /igual ou maior/.test(document.getElementById('fsDiscOut').textContent));
    await page.getByRole('button', { name: 'Registrar venda' }).click();
    await page.waitForFunction(() => /igual ou maior/.test(document.getElementById('fsSaleStatus').textContent));
    assert.equal((await api('/store/cash')).sales.length, 2, 'não registrou');
    // Corrige e passa: 50 − 49,99 = 0,01.
    await page.locator('#fsDiscount').fill('49,99');
    await page.getByRole('button', { name: 'Registrar venda' }).click();
    await feedback(/Venda #3 registrada: R\$\s?0,01/);

    // 4) Venda a receber com desconto (pagar depois): guarda já com o desconto.
    await page.getByRole('button', { name: 'Serviço', exact: true }).click();
    await page.locator('#fsSvcName').fill('Hidratação'); await page.locator('#fsSvcPrice').fill('60');
    await page.locator('#fsDiscount').fill('5');
    await page.locator('#fsNew').click(); await page.locator('#fsNewName').fill('Maria Teste');
    await page.locator('#fsLaterBtn').click();
    await feedback(/A receber[\s\S]*R\$\s?55,00/);

    // 5) Desconto na hora de receber (janela "Receber #"): 55 − 10% (5,50) = 49,50, com troco.
    await page.locator('[data-pend-pay]').first().click();
    await page.waitForSelector('#fsPayForm');
    await page.locator('#fsPayForm [name=disc]').fill('999');
    await page.waitForFunction(() => /igual ou maior/.test(document.querySelector('[data-pay-disc]').textContent));
    await page.locator('#fsPayForm [name=disc]').fill('10%');
    await page.waitForFunction(() => /49,50/.test(document.getElementById('fsPayTotal').textContent) && /5,50/.test(document.querySelector('[data-pay-disc]').textContent));
    await page.locator('#fsPayForm [name=disc]').press('Enter');
    assert.ok(await page.locator('#fsPayForm').isVisible(), 'Enter no desconto não confirma');
    await page.locator('#fsPayForm [name=method][value=cash]').check({ force: true });
    await page.locator('#fsPayForm [name=received]').fill('50');
    await page.waitForFunction(() => /Troco:\s*R\$\s?0,50/.test(document.querySelector('[data-pay-change]').textContent));
    await page.locator('#fsPayForm').screenshot(shot('desconto-receber'));
    await page.getByRole('button', { name: 'Confirmar recebimento' }).click();
    await feedback(/Recebido: venda #\d+ de R\$\s?49,50/);
    sale = (await api('/store/cash')).sales[0];
    assert.equal(sale.total_cents, 4950); assert.equal(await disc(sale.id), 1050, 'desconto guardado (5) + desconto ao receber (5,50)');

    // 6) Venda a receber só com valor (sem itens): desconto ao receber pela API também vale.
    const pend = await api('/store/sales/pending', { method: 'POST', body: { new_customer: { name: 'João Teste' }, total_cents: 3000, description: 'Banho de cheiro' } }, 201);
    const paid = await api(`/store/sales/pending/${pend.id}/pay`, { method: 'POST', body: { payment_method: 'pix', discount_cents: 500 } }, 201);
    assert.equal(paid.sale.total_cents, 2500); assert.equal(await disc(paid.sale.id), 500);
    await api(`/store/sales/pending/${(await api('/store/sales/pending', { method: 'POST', body: { new_customer: { name: 'Ana Teste' }, total_cents: 1000 } }, 201)).id}/pay`, { method: 'POST', body: { payment_method: 'pix', discount_cents: 1000 } }, 400);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await f.cleanup(); }
});
