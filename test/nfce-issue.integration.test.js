import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStoreFixture } from './helpers/store-fixture.js';

// NFC-e nas vendas do caixa (ACBr falsa): emite sozinha ao finalizar, sem segurar o caixa; dado faltando não gasta número;
// ACBr fora do ar → a rotina consulta e reenvia o mesmo documento; cancelar a venda cancela o cupom; produção conta crédito.
const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';
const ADDRESS = { street: 'Av. Frei Cirilo', number: '3840', complement: 'QUIOSQUE Q009', district: 'Messejana', city_code: '2304400', city: 'Fortaleza', cep: '60840285' };

async function fakeAcbr() {
  const seen = []; const state = { mode: 'ok', docs: new Map(), n: 0 };
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => { raw += c; }); req.on('end', () => {
      const body = raw && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : raw;
      seen.push({ method: req.method, url: req.url, body });
      const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.url === '/token') return send(200, { access_token: 'tk', expires_in: 2592000 });
      if (state.mode === 'down' && req.url.startsWith('/nfce')) return send(503, { error: { message: 'SEFAZ fora do ar' } });
      if (req.method === 'POST' && req.url === '/nfce') {
        const id = 'nfc_' + (++state.n), amb = body.ambiente;
        const doc = { id, status: 'autorizado', ambiente: amb, referencia: body.referencia, chave: '23' + String(body.infNFe.ide.nNF).padStart(42, '0'), autorizacao: { codigo_status: 100, motivo_status: 'Autorizado o uso da NF-e', numero_protocolo: '3232600000' + state.n } };
        state.docs.set(id, doc); return send(200, doc);
      }
      if (req.method === 'GET' && req.url.startsWith('/nfce?')) {
        const ref = new URL('http://x' + req.url).searchParams.get('referencia');
        return send(200, { data: [...state.docs.values()].filter(d => d.referencia === ref) });
      }
      if (req.method === 'GET' && /^\/nfce\/nfc_\d+\/pdf$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4 cupom'); }
      if (req.method === 'PUT' && /^\/empresas\/\d{14}\/nfce$/.test(req.url)) return send(200, body);
      if (req.method === 'POST' && /\/cancelamento$/.test(req.url)) return send(200, { status: 'registrado', codigo_status: 135, numero_protocolo: '999' });
      send(404, { error: { message: 'não' } });
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: 'http://127.0.0.1:' + srv.address().port, seen, state, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}

const waitDoc = async (db, saleId, statuses = ['authorized'], ms = 15000) => {
  const until = Date.now() + ms;
  for (;;) {
    const r = (await db.query('SELECT * FROM fiscal_documents WHERE sale_id=$1 ORDER BY created_at DESC LIMIT 1', [saleId])).rows[0];
    if (r && statuses.includes(r.status)) return r;
    if (Date.now() > until) return r || null;
    await new Promise(x => setTimeout(x, 200));
  }
};

async function setup(f) {
  const { api, tenant, masterToken, db } = f;
  const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'audace-nf' + Date.now(), hostname: 'nf' + Date.now() + '.example.test' } }, 201);
  await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
  await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
  await db.query(`UPDATE tenants SET cnpj='46383376000123', legal_name='GRK JOIAS E ACESSORIOS LTDA', state_registration='070622671', tax_regime=1,
    fiscal_address=$2, nfce_series=10, nfce_next_number=1, nfce_hom_next_number=1 WHERE id=$1`, [tenant, ADDRESS]);
  const prod = (await db.query("INSERT INTO products(tenant_id,name,barcode,code,price_cents,stock_qty,ncm) VALUES($1,'Brinco Gota','003622','003622',10000,5,'71171900') RETURNING id", [tenant])).rows[0].id;
  const noNcm = (await db.query("INSERT INTO products(tenant_id,name,barcode,code,price_cents,stock_qty) VALUES($1,'Peça sem NCM','009999','009999',5000,5) RETURNING id", [tenant])).rows[0].id;
  await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
  return { net, prod, noNcm };
}

test('NFC-e no caixa: homologação, sem TEF, falta de NCM, ACBr fora e cancelamento', { skip, timeout: 120000 }, async () => {
  const fake = await fakeAcbr();
  const f = await createStoreFixture({ env: { ACBR_CLIENT_ID: 'cid', ACBR_CLIENT_SECRET: 'csec', ACBR_AMBIENTE: 'sandbox', ACBR_API_URL: fake.url, ACBR_AUTH_URL: fake.url + '/token' } });
  try {
    const { api, request, tenant, masterToken, db } = f;
    const { prod, noNcm } = await setup(f);
    const sale = body => api('/store/sales', { method: 'POST', body: { anonymous: true, ...body } }, 201);

    // Desligada (padrão): a venda não emite nada.
    const off = await sale({ items: [{ product_id: prod, quantity: 1 }], payment_method: 'cash' });
    assert.equal(off.sale.nfce, undefined);
    assert.deepEqual(await api(`/store/sales/${off.sale.id}/nfce`), { enabled: false, status: 'off', error: null });

    // Liga pela central (homologação): o caixa mostra e a próxima venda emite sozinha.
    await api(`/master/tenants/${tenant}/fiscal`, { method: 'PATCH', token: masterToken, body: { fiscal_enabled: true } });
    const cfg = await api('/store/sales/config'); assert.equal(cfg.fiscal_enabled, true); assert.equal(cfg.fiscal_env, 'homologacao');
    const s1 = await sale({ items: [{ product_id: prod, quantity: 1 }], payment_method: 'credit', installments: 2 });
    assert.deepEqual(s1.sale.nfce, { status: 'waiting' }, 'o caixa responde antes do cupom');
    const d1 = await waitDoc(db, s1.sale.id);
    assert.equal(d1.status, 'authorized'); assert.equal(d1.env, 'homologacao'); assert.equal(d1.number, 1);
    const sent = fake.seen.find(x => x.method === 'POST' && x.url === '/nfce').body;
    assert.equal(sent.ambiente, 'homologacao'); assert.equal(sent.infNFe.ide.tpAmb, 2); assert.equal(sent.referencia, d1.id);
    assert.equal(sent.infNFe.emit.enderEmit.xCpl, 'QUIOSQUE Q009');
    // Sem pinpad (maquininha avulsa): cartão não integrado.
    assert.deepEqual(sent.infNFe.pag.detPag, [{ indPag: 0, tPag: '03', vPag: 100, card: { tpIntegra: 2, CNPJReceb: '46383376000123' } }]);
    const st1 = await api(`/store/sales/${s1.sale.id}/nfce`);
    assert.equal(st1.status, 'authorized'); assert.equal(st1.number, 1); assert.equal(st1.danfe, true); assert.ok(st1.cancel_until);
    const pdf = await fetch(f.base + `/api/store/sales/${s1.sale.id}/nfce/danfe`, { headers: { Authorization: 'Bearer ' + f.ownerToken } });
    assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.match(await pdf.text(), /%PDF/);
    // Homologação não gasta crédito.
    assert.equal((await db.query('SELECT count(*)::int n FROM fiscal_operations')).rows[0].n, 0);

    // Peça sem NCM: não transmite nem gasta número; o caixa mostra o motivo e "tentar de novo" funciona depois de corrigir.
    const s2 = await sale({ items: [{ product_id: noNcm, quantity: 1 }], payment_method: 'cash' });
    let st2; for (let i = 0; i < 50 && (!st2 || st2.status === 'waiting'); i++) { await new Promise(r => setTimeout(r, 200)); st2 = await api(`/store/sales/${s2.sale.id}/nfce`); }
    assert.equal(st2.status, 'blocked'); assert.match(st2.error, /sem NCM/);
    assert.equal((await db.query('SELECT nfce_hom_next_number n FROM tenants WHERE id=$1', [tenant])).rows[0].n, 2, 'número não foi gasto');
    await db.query("UPDATE products SET ncm='71171900' WHERE id=$1", [noNcm]);
    const retry = await api(`/store/sales/${s2.sale.id}/nfce`, { method: 'POST' });
    assert.equal(retry.status, 'authorized'); assert.equal(retry.number, 2);

    // ACBr/SEFAZ fora: a venda grava normalmente, o cupom fica "processing" e a rotina reenvia o MESMO documento.
    fake.state.mode = 'down';
    const s3 = await sale({ items: [{ product_id: prod, quantity: 1 }], payment_method: 'cash' });
    const d3 = await waitDoc(db, s3.sale.id, ['processing'], 8000);
    await new Promise(r => setTimeout(r, 500));
    assert.equal((await db.query('SELECT status FROM fiscal_documents WHERE id=$1', [d3.id])).rows[0].status, 'processing');
    fake.state.mode = 'ok';
    await db.query("UPDATE fiscal_documents SET updated_at=now()-interval '5 minutes' WHERE id=$1", [d3.id]);
    const again = await api(`/store/sales/${s3.sale.id}/nfce`, { method: 'POST' });
    assert.equal(again.status, 'processing', 'documento já existe: não cria outro');
    const posts = () => fake.seen.filter(x => x.method === 'POST' && x.url === '/nfce' && x.body.referencia === d3.id).length;
    assert.equal(posts(), 1);
    await api('/master/nfce/retry', { method: 'POST', token: masterToken }, 200);
    const d3b = await waitDoc(db, s3.sale.id);
    assert.equal(d3b.status, 'authorized'); assert.equal(d3b.number, d3.number, 'mesmo número'); assert.equal(posts(), 2);

    // Cancelar a venda cancela o cupom (até 30 min).
    await api(`/store/sales/${s1.sale.id}/cancel`, { method: 'POST', body: { reason: 'lançada errada' } });
    assert.ok(fake.seen.some(x => x.url === `/nfce/${d1.provider_ref}/cancelamento`));
    assert.equal((await db.query('SELECT status FROM fiscal_documents WHERE id=$1', [d1.id])).rows[0].status, 'canceled');

    // Produção com o servidor ainda em sandbox: a central recusa.
    assert.equal((await request(`/master/tenants/${tenant}/acbr/nfce-config`, { method: 'PUT', token: masterToken, body: { ambiente: 'producao' } })).status, 409);
  } finally { await f.cleanup(); await fake.close(); }
});

test('NFC-e no caixa em produção: conta 1 crédito por cupom e 1 por cancelamento', { skip, timeout: 120000 }, async () => {
  const fake = await fakeAcbr();
  const f = await createStoreFixture({ env: { ACBR_CLIENT_ID: 'cid', ACBR_CLIENT_SECRET: 'csec', ACBR_AMBIENTE: 'producao', ACBR_API_URL: fake.url, ACBR_AUTH_URL: fake.url + '/token' } });
  try {
    const { api, tenant, masterToken, db } = f;
    const { prod } = await setup(f);
    await api(`/master/tenants/${tenant}/acbr/nfce-config`, { method: 'PUT', token: masterToken, body: { ambiente: 'producao' } });
    await api(`/master/tenants/${tenant}/fiscal`, { method: 'PATCH', token: masterToken, body: { fiscal_enabled: true } });
    const s = await api('/store/sales', { method: 'POST', body: { anonymous: true, items: [{ product_id: prod, quantity: 1 }], payment_method: 'pix' } }, 201);
    const d = await waitDoc(db, s.sale.id);
    assert.equal(d.env, 'producao'); assert.equal(d.number, 1, 'numeração de produção');
    const sent = fake.seen.find(x => x.method === 'POST' && x.url === '/nfce').body;
    assert.equal(sent.infNFe.ide.tpAmb, 1); assert.notEqual(sent.infNFe.det[0].prod.xProd, 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
    assert.equal(sent.infNFe.pag.detPag[0].tPag, '20', 'Pix sem pinpad = estático');
    assert.equal(sent.infNFe.pag.detPag[0].card, undefined, 'Pix estático sem grupo de cartão (rejeição 963)');
    await api(`/store/sales/${s.sale.id}/cancel`, { method: 'POST', body: { reason: 'lançada errada' } });
    const ops = (await db.query('SELECT kind, quantity FROM fiscal_operations ORDER BY created_at')).rows;
    assert.deepEqual(ops, [{ kind: 'emissao', quantity: 1 }, { kind: 'cancelamento', quantity: 1 }]);
  } finally { await f.cleanup(); await fake.close(); }
});
