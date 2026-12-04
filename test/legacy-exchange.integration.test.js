import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createStoreFixture } from './helpers/store-fixture.js';

// Troca de compra feita antes do sistema: fotos no armazenamento privado (S3 falso aqui), crédito, estoque e painel da rede.
async function fakeS3() {
  const objects = new Map(), seen = [];
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); seen.push(req.method + ' ' + u.pathname);
    const signed = u.searchParams.get('X-Amz-Signature') && u.searchParams.get('X-Amz-Credential')?.startsWith('AKTEST/');
    if (!signed) { res.writeHead(403); return res.end('no signature'); }
    if (req.method === 'PUT') { const ch = []; for await (const c of req) ch.push(c); objects.set(u.pathname, { type: req.headers['content-type'], body: Buffer.concat(ch) }); res.writeHead(200); return res.end(); }
    const o = objects.get(u.pathname); if (!o) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': o.type }); res.end(o.body);
  });
  srv.listen(0, '127.0.0.1'); await once(srv, 'listening');
  return { url: 'http://127.0.0.1:' + srv.address().port, objects, seen, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}
const unitLogin = (base, body) => new Promise((resolve, reject) => {
  const u = new URL(base + '/api/auth/unit');
  const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { Host: 'audace.example.test', 'Content-Type': 'application/json' } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve(JSON.parse(b || '{}'))); });
  r.on('error', reject); r.write(JSON.stringify(body)); r.end();
});
// JPEG mínimo válido (1×1).
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

test('troca sem código: foto do certificado obrigatória, peça volta ao estoque, crédito e painel da rede com as fotos', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 240000
}, async () => {
  const s3 = await fakeS3();
  const f = await createStoreFixture({ env: { STORAGE_S3_ENDPOINT: s3.url, STORAGE_S3_REGION: 'us-east-2', STORAGE_S3_ACCESS_KEY_ID: 'AKTEST', STORAGE_S3_SECRET_ACCESS_KEY: 'sk', STORAGE_PRIVATE_BUCKET: 'comprovantes' } });
  let browser;
  try {
    const { api, request, tenant, masterToken, base, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace', hostname: 'audace.example.test' } }, 201);
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    const solares = await api('/master/tenants', { method: 'POST', token: masterToken, body: { name: 'Audace Solares', slug: 'audace-solares' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Aquiraz' } });
    await api(`/master/tenants/${solares.id}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Solares' } });
    await api(`/master/tenants/${tenant}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-aquiraz' } });
    const people = `/master/networks/${net.id}/people`;
    const ana = await api(people, { method: 'POST', token: masterToken, body: { name: 'Aline Souza', function: 'vendedora', unit_id: tenant, pin: '1234' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel Mota', email: 'g@audace.test', function: 'dono', password: 'senha-do-gabriel-1', pin: '9999' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Sup Solares', email: 's@audace.test', function: 'supervisor', unit_ids: [solares.id], password: 'senha-do-supervisor', pin: '5555' } }, 201);
    await api(`/master/tenants/${solares.id}/kiosk-password`, { method: 'POST', token: masterToken, body: { password: 'senha-solares' } });
    const kt = (await unitLogin(base, { unit_id: tenant, password: 'senha-aquiraz' })).token;
    const owner = (await unitLogin(base, { unit_id: tenant, password: 'senha-do-gabriel-1' })).token;
    const sup = (await unitLogin(base, { unit_id: solares.id, password: 'senha-do-supervisor' })).token;
    const prod = (await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty) VALUES($1,'ALIANÇA TUNGSTENIO BLACK 6MM','0796',25900,2) RETURNING id", [tenant])).rows[0].id;
    // Aquiraz começou a vender pelo sistema há 3 dias.
    await db.query("INSERT INTO sales(tenant_id,total_cents,payment_method,created_at) VALUES($1,1000,'cash',now() - interval '3 days')", [tenant]).catch(async () => {
      await api('/store/cash/open', { method: 'POST', token: kt, body: { opening_cents: 0, seller_id: ana.id, seller_pin: '1234' } }, 201);
      const s = await api('/store/sales', { method: 'POST', token: kt, body: { anonymous: true, items: [{ product_id: prod, quantity: 1 }], payment_method: 'cash', seller_id: ana.id, seller_pin: '1234' } }, 201);
      await db.query("UPDATE sales SET created_at = now() - interval '3 days' WHERE id=$1", [s.sale.id]);
      await db.query('UPDATE products SET stock_qty=2 WHERE id=$1', [prod]);
    });
    const day = n => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });

    assert.deepEqual(await api('/store/legacy-exchange/ready', { token: kt }), { ready: true });
    // Fotos: só imagem de verdade; vão para o armazenamento privado com assinatura.
    const upload = (kind, body, type = 'image/jpeg', token = kt) => fetch(base + '/api/store/warranty/attachments?kind=' + kind, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': type }, body });
    assert.equal((await upload('certificado', Buffer.from('não é foto'.repeat(20)))).status, 400);
    assert.equal((await upload('outro', JPEG)).status, 400);
    const nf = await (await upload('nota_fiscal', JPEG)).json(); assert.ok(nf.id);
    const cert = await (await upload('certificado', JPEG)).json(); assert.ok(cert.id);
    assert.equal(s3.objects.size, 2); assert.ok([...s3.objects.keys()].every(k => k.startsWith('/comprovantes/trocas/' + tenant + '/')));

    const body = { kind: 'troca', customer: { name: 'Maria Lúcia', phone: '(85) 98888-7777' }, purchased_on: day(10), ref: 'CG 1234', note: 'trocou por colar',
      items: [{ product_id: prod, quantity: 1 }], amount_cents: 25900, attachments: [nf.id], seller_id: ana.id, seller_pin: '1234' };
    const post = (b, token = kt) => request('/store/warranty/legacy', { method: 'POST', token, body: b });
    assert.match((await post(body)).data.error, /certificado/, 'sem a foto do certificado não grava');
    assert.equal((await post({ ...body, attachments: [cert.id], seller_pin: '0000' })).status, 401);
    assert.match((await post({ ...body, attachments: [cert.id], amount_cents: 26000 })).data.error, /preço das peças/);
    assert.match((await post({ ...body, attachments: [cert.id], purchased_on: day(1) })).data.error, /já vendia pelo sistema/, 'compra depois que a unidade já usava o sistema tem código');
    assert.match((await post({ ...body, attachments: [cert.id, nf.id] }, f.foreignToken)).data.error, /Foto não encontrada/, 'outra loja não usa as fotos daqui');

    const ok = await post({ ...body, attachments: [cert.id, nf.id], purchased_on: day(40) });
    assert.equal(ok.status, 201, ok.data.error); assert.equal(ok.data.credit_cents, 25900); assert.equal(ok.data.returned_pieces, 1); assert.equal(ok.data.out_of_window, true);
    assert.equal((await post({ ...body, attachments: [cert.id] })).status, 400, 'a mesma foto não serve para outra troca');
    // Estoque +1, movimento "return", crédito da cliente, atendimento já resolvido (não fica em aberto).
    assert.equal((await db.query('SELECT stock_qty FROM products WHERE id=$1', [prod])).rows[0].stock_qty, 3);
    assert.match((await db.query("SELECT note FROM stock_movements WHERE product_id=$1 AND kind='return'", [prod])).rows[0].note, /Troca sem código · compra de/);
    const lot = (await db.query("SELECT l.amount_cents, c.name, c.phone FROM cashback_lots l JOIN customers c ON c.id=l.customer_id WHERE l.warranty_claim_id=$1", [ok.data.id])).rows[0];
    assert.deepEqual([lot.amount_cents, lot.name, lot.phone], [25900, 'Maria Lúcia', '85988887777']);

    // Painel da rede: dono vê com fotos e quem fez; supervisor de outra unidade não vê nem abre a foto.
    const ov = await api('/network/overview', { token: owner });
    const e = ov.alerts.exchanges.find(x => x.legacy);
    assert.equal(e.unit, 'Aquiraz'); assert.equal(e.by_name, 'Aline Souza'); assert.equal(e.ref, 'CG 1234'); assert.equal(e.out_of_window, true);
    assert.deepEqual(e.legacy_items, [{ name: 'ALIANÇA TUNGSTENIO BLACK 6MM', quantity: 1 }]);
    assert.deepEqual(e.photos.map(p => p.kind), ['certificado', 'nota_fiscal']);
    assert.equal(ov.alerts.warranty_open.length, 0);
    const link = await api('/network/warranty-attachments/' + cert.id, { token: owner });
    const img = await fetch(link.url); assert.equal(img.status, 200); assert.deepEqual(Buffer.from(await img.arrayBuffer()), JPEG);
    assert.equal((await request('/network/warranty-attachments/' + cert.id, { token: sup })).status, 404);
    assert.equal((await api("/network/overview", { token: sup })).alerts.exchanges.filter(x => x.legacy).length, 0);

    // Tela do caixa: preenche, anexa o certificado e grava com o PIN.
    if (process.env.BROWSER_EXECUTABLE) {
      const require = createRequire(import.meta.url); let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
      browser = await pw.chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'] });
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.addInitScript(t => { localStorage.setItem('fp_kiosk_token', t); sessionStorage.setItem('nv_token', t); }, kt);
      await page.goto(base + '/caixa');
      await page.locator('[data-view="warranty"]').click();
      await page.locator('#lgOpen').waitFor(); await page.locator('#lgOpen').click();
      await db.query("INSERT INTO customers(tenant_id,name,phone,cpf) VALUES($1,'JOANA PRADO','85977776666','52998224725')", [solares.id]);
      await db.query(`UPDATE store_networks SET discount_policy='{"by_method":{"cash":10,"pix":5},"employee_max":50,"supervisor_free":true}' WHERE id=$1`, [net.id]);
      await page.fill('#lgName', 'Joana Prado'); await page.fill('#lgPhone', '85977776666'); await page.fill('#lgDate', day(8));
      await page.fill('#lgScan', '0796'); await page.press('#lgScan', 'Enter');
      await page.getByText('preço hoje R$', { exact: false }).waitFor();
      assert.equal(await page.inputValue('#lgVal'), '259,00');
      await page.locator('#lgWho button').first().click();
      await page.getByText('Anexe a foto do certificado').waitFor();
      await page.setInputFiles('#lgCert', { name: 'certificado.jpg', mimeType: 'image/jpeg', buffer: JPEG });
      await page.getByText('Foto anexada').waitFor();
      if (process.env.SHOT_DIR) await page.locator('#lgCard').screenshot({ path: process.env.SHOT_DIR + '/troca-sem-codigo.png' });
      await page.locator('#lgWho button').first().click();
      for (const d of '1234') await page.locator('#keys [data-k="' + d + '"]').click();
      await page.getByText('Troca registrada: crédito de R$ 259,00 para Joana').waitFor();
      assert.equal((await db.query('SELECT stock_qty FROM products WHERE id=$1', [prod])).rows[0].stock_qty, 4);
      // Usa o crédito numa venda: peça mais barata que o crédito (paga só com crédito) e mais cara (diferença no cartão).
      await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,stock_qty) VALUES($1,'Brinco Prata','0202',10000,5),($1,'Colar Ouro','0303',30000,5)", [tenant]);

      for (const [code, label] of [['0202', 'mais barata'], ['0303', 'mais cara']]) {
        await page.goto(base + '/caixa'); await page.waitForTimeout(800);
        if (await page.isVisible('#openBtn')) { await page.fill('#openCash', '0'); await page.click('#openBtn'); await page.locator('#openWho [data-w]').first().click(); for (const k of '1234') await page.click(`#keys [data-k="${k}"]`); await page.waitForSelector('#topClose:not([hidden])'); }
        await page.fill('#scan', code); await page.press('#scan', 'Enter');
        await page.fill('#custQ', 'Joana'); await page.locator('#custResults [data-c], #custResults button').first().click();
        await page.locator('#crBox').waitFor();
        if (!(await page.isChecked('#crUse'))) await page.check('#crUse');
        await page.locator('#pay [data-m="credit"]').click();
        await page.locator('#sellers [data-s]').first().click(); for (const k of '1234') await page.click(`#keys [data-k="${k}"]`);
        await page.waitForFunction(() => !document.getElementById('pinDlg').open);
        await page.waitForTimeout(500);
        // Com a regra de desconto da rede ligada e o crédito marcado, o caixa travava (laço infinito) e "esquecia" a vendedora.
        assert.equal(await page.isDisabled('#finish'), false, 'peça ' + label + ' que o crédito: dá para finalizar (' + await page.textContent('#finishWhy') + ')');
        if (code === '0202') {
          await page.click('#finish'); await page.waitForTimeout(800);
          if (await page.isVisible('#rvOk')) await page.click('#rvOk');
          let ok = false; for (let i = 0; i < 30 && !ok; i++) { ok = (await db.query('SELECT 1 FROM sales WHERE credit_used_cents > 0')).rowCount > 0; if (!ok) await page.waitForTimeout(300); }
          assert.ok(ok, 'venda não gravou: ' + await page.textContent('#saleMsg'));
          const sv = (await db.query("SELECT total_cents, credit_used_cents, payment_method FROM sales WHERE credit_used_cents > 0 ORDER BY created_at DESC LIMIT 1")).rows[0];
          assert.deepEqual(sv, { total_cents: 0, credit_used_cents: 10000, payment_method: 'other' }, 'venda paga inteira com o crédito gravou');
        }
      }
    }
  } finally { await browser?.close(); await f.cleanup(); await s3.close(); }
});
