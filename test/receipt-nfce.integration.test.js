import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Link do comprovante (/g/<código>): mostra o cupom fiscal (NFC-e) e abre o PDF (DANFE) da ACBr.
async function fakeAcbr() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/token') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ access_token: 'tk', expires_in: 2592000 })); }
    if (req.url === '/nfce/n77/pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4 cupom falso'); }
    res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}');
  });
  srv.listen(0, '127.0.0.1'); await once(srv, 'listening');
  return { url: 'http://127.0.0.1:' + srv.address().port, seen, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}

test('comprovante da cliente: cupom fiscal autorizado, em emissão, de teste e cancelado', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 180000
}, async () => {
  const fake = await fakeAcbr();
  const f = await createStoreFixture({ env: { ACBR_CLIENT_ID: 'cid', ACBR_CLIENT_SECRET: 'csec', ACBR_AMBIENTE: 'producao', ACBR_API_URL: fake.url, ACBR_AUTH_URL: fake.url + '/token' } });
  let browser;
  try {
    const { api, tenant, masterToken, db, base } = f;
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    const p = (await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty) VALUES($1,'Brinco','001',25900,10) RETURNING id", [tenant])).rows[0].id;
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const sell = async () => (await api('/store/sales', { method: 'POST', body: { anonymous: true, items: [{ product_id: p, quantity: 1 }], payment_method: 'cash' } }, 201)).sale;
    const doc = (sale, { env = 'producao', status = 'authorized', ref = 'n77', number = 12, test = false } = {}) => db.query(
      `INSERT INTO fiscal_documents(tenant_id,sale_id,env,series,number,status,provider,provider_ref,access_key,payload,is_test) VALUES($1,$2,$3,101,$4,$5,'acbr',$6,$7,'{}',$8)`,
      [tenant, sale.id, env, number, status, ref, status === 'authorized' ? '23261256097147000104651010000000121000000127' : null, test]);
    const receipt = code => api('/public/receipt/' + code, { token: null });

    // Sem cupom: nada no comprovante e o link do cupom dá 404.
    const s0 = await sell();
    assert.equal((await receipt(s0.receipt_code)).nfce, null);
    assert.equal((await fetch(base + '/g/' + s0.receipt_code + '/cupom')).status, 404);

    // Autorizado em produção: número, série, chave e o PDF vindo da ACBr (a 2ª abertura sai da memória).
    const s1 = await sell(); await doc(s1);
    const r1 = await receipt(s1.receipt_code);
    assert.deepEqual(r1.nfce, { status: 'authorized', series: 101, number: 12, access_key: '23261256097147000104651010000000121000000127', url: '/g/' + s1.receipt_code + '/cupom' });
    for (let i = 0; i < 2; i++) {
      const pdf = await fetch(base + r1.nfce.url);
      assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.match(await pdf.text(), /^%PDF/);
    }
    assert.equal(fake.seen.filter(u => u === '/nfce/n77/pdf').length, 1);

    // Em emissão: avisa sem link. Cupom de teste ou de homologação: nunca aparece para a cliente.
    const s2 = await sell(); await doc(s2, { status: 'processing', ref: null, number: 13 });
    assert.deepEqual((await receipt(s2.receipt_code)).nfce, { status: 'pending' });
    assert.equal((await fetch(base + '/g/' + s2.receipt_code + '/cupom')).status, 404);
    const s3 = await sell(); await doc(s3, { env: 'homologacao', number: 14, ref: 'h1' });
    assert.equal((await receipt(s3.receipt_code)).nfce, null);
    const s4 = await sell(); await doc(s4, { test: true, number: 15, ref: 't1' });
    assert.equal((await receipt(s4.receipt_code)).nfce, null);

    // Venda cancelada: sem cupom no comprovante.
    await db.query('UPDATE sales SET canceled_at=now() WHERE id=$1', [s1.id]);
    assert.equal((await receipt(s1.receipt_code)).nfce, null);
    assert.equal((await fetch(base + '/g/' + s1.receipt_code + '/cupom')).status, 404);
    await db.query('UPDATE sales SET canceled_at=NULL WHERE id=$1', [s1.id]);

    // Página no celular: cartão "Cupom fiscal" com o botão.
    if (process.env.BROWSER_EXECUTABLE) {
      const require = createRequire(import.meta.url); let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); } const { chromium } = pw;
      browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'] });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(base + '/g/' + s1.receipt_code);
      await page.getByRole('link', { name: 'Ver cupom fiscal' }).waitFor();
      assert.match(await page.locator('body').textContent(), /NFC-e nº 12 · série 101/);
      assert.equal(await page.getByRole('link', { name: 'Ver cupom fiscal' }).getAttribute('href'), '/g/' + s1.receipt_code + '/cupom');
      if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/comprovante-cupom.png', fullPage: true });
      await page.goto(base + '/g/' + s2.receipt_code);
      await page.getByText('O cupom fiscal está sendo emitido').waitFor();
    }
  } finally { await browser?.close(); await f.cleanup(); await fake.close(); }
});
