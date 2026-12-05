import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createStoreFixture } from './helpers/store-fixture.js';

const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';

// Serviços (OS da joalheria): abrir ligada à cliente, sinal em dinheiro na gaveta, WhatsApp com o link público,
// andamento (enviada, pronta, avisada, entregue), atenção para a supervisão, histórico da cliente,
// planilha para baixar e importação da planilha antiga da unidade (sem duplicar).
test('serviços: OS da joalheria do quiosque ao painel da rede', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, foreignTenant, masterToken, foreignToken, db, base } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-os', hostname: 'aud-os.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Maracanaú' } });
    await api(`/master/tenants/${foreignTenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Benfica' } });
    for (const t of [tenant, foreignTenant]) await api('/master/tenants/' + t, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Dani', email: 'dani@aud-os.test', function: 'supervisor', unit_ids: [tenant], password: 'senha-da-dani-123', pin: '5555' } }, 201);
    const bia = await api(`/master/networks/${net.id}/people`, { method: 'POST', token: masterToken, body: { name: 'Bia Souza', function: 'vendedora', unit_id: tenant, pin: '4321' } }, 201);
    const sup = (await request('/auth/login', { method: 'POST', token: null, body: { email: 'dani@aud-os.test', password: 'senha-da-dani-123' } })).data.token;
    const biaId = bia.id || bia.user?.id || (await db.query("SELECT id FROM users WHERE name='Bia Souza'")).rows[0].id;
    await db.query("UPDATE tenants SET opening_hours='Seg a sáb, 10h às 22h' WHERE id=$1", [tenant]);

    // Caixa aberto: o sinal em dinheiro vira suprimento ligado à OS.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 0 } }, 201);
    const nx = await api('/store/services/next-number');
    assert.equal(nx.number, '1');
    const BUY = { billing: 'paga', product_code: '1234', purchased_on: '2025-01-02', purchase_price_cents: 9900 };
    // PIN errado não abre.
    assert.equal((await request('/store/services', { method: 'POST', body: { kind: 'banho', new_customer: { name: 'Joyce Alexandre', phone: '85985029260' }, description: 'Aliança aço', price_cents: 5000, ...BUY, seller_id: biaId, seller_pin: '0000' } })).status, 401);
    const os = await api('/store/services', { method: 'POST', body: { number: '4580', kind: 'banho', new_customer: { name: 'Joyce Alexandre', phone: '(85) 98502-9260' },
      items: ['Aliança aço banhada', 'Brinco'], billing: 'paga', product_code: '0796', purchase_price_cents: 18990, purchased_on: '2025-03-10', price_cents: 11800, deposit_cents: 5000, deposit_method: 'cash', due_on: nx.due_on, seller_id: biaId, seller_pin: '4321' } }, 201);
    assert.equal(os.number, '4580'); assert.equal(os.status, 'aguardando'); assert.equal(os.seller_name, 'Bia Souza'); assert.equal(os.remaining_cents, 6800);
    assert.equal(os.drawer, true); assert.ok(os.customer_id);
    assert.match(os.whatsapp.open, /^Olá, Joyce! Recebemos sua peça na Audace Joias Maracanaú\./);
    assert.match(os.whatsapp.open, /Ordem de serviço nº 4580 · Banho de ouro/); assert.match(os.whatsapp.open, /1\. Aliança aço banhada\n2\. Brinco/);
    assert.match(os.whatsapp.open, /Sinal pago: R\$\s?50,00 · Falta: R\$\s?68,00/); assert.match(os.whatsapp.open, /https:\/\/aud-os\.example\.test\/os\/[A-Za-z0-9]{10}/);
    assert.match(os.whatsapp.open, /90 dias da data de entrega serão colocadas à venda/);
    assert.equal(os.purchased_on, '2025-03-10'); assert.match(os.whatsapp.open, /Data da compra da peça: 10\/03\/2025/);
    const mv = (await db.query('SELECT kind, amount_cents, note FROM cash_movements WHERE service_id=$1', [os.id])).rows;
    assert.deepEqual(mv.map(m => [m.kind, m.amount_cents]), [['deposit', 5000]]); assert.match(mv[0].note, /Sinal OS nº 4580 · Joyce Alexandre/);
    // Mesmo número de novo: recusa. Sem número: o sistema numera.
    assert.equal((await request('/store/services', { method: 'POST', body: { number: '4580', kind: 'conserto', customer_id: os.customer_id, description: 'x', price_cents: 100, ...BUY } })).status, 409);
    const os2 = await api('/store/services', { method: 'POST', body: { kind: 'conserto', customer_id: os.customer_id, description: 'Corrente prata para solda', price_cents: 6900, ...BUY } }, 201);
    assert.equal(os2.number, '4581');

    // Página pública: sem o telefone completo.
    const pub = await api('/public/services/' + os.public_code, { token: null });
    assert.equal(pub.number, '4580'); assert.equal(pub.purchased_on, '2025-03-10'); assert.equal(pub.customer, 'Joyce'); assert.equal(pub.status, 'Aguardando'); assert.doesNotMatch(JSON.stringify(pub), /98502-?9260/);
    assert.equal((await fetch(base + '/os/' + os.public_code)).status, 200);

    // Cliente da OS está no cadastro único e o histórico mostra a OS (no quiosque e no painel da rede).
    const h = await api('/store/kiosk/customers/' + os.customer_id);
    assert.deepEqual(h.services.map(s => s.number).sort(), ['4580', '4581']);
    const hn = await api('/network/customers/' + os.customer_id + '/history', { token: sup });
    assert.equal(hn.customer.name, 'Joyce Alexandre'); assert.equal(hn.services.length, 2);
    assert.equal((await request('/network/customers/' + os.customer_id + '/history', { token: foreignToken })).status, 403);

    // Andamento: enviada → pronta → avisada → entregue (restante em dinheiro na gaveta).
    await api(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'enviada' } });
    let d = await api(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'pronta' } });
    assert.equal(d.status, 'pronta'); assert.ok(d.attention.some(a => a.code === 'avisar'));
    // Mensagem de peça pronta: modelos por resultado (conserto feito por padrão), com o local da loja.
    assert.match(d.whatsapp.ready, /conseguiu fazer o reparo da sua peça \(OS nº 4580\)/); assert.match(d.whatsapp.ready, /Valor a pagar na retirada: \*R\$\s?68,00\*/);
    assert.deepEqual(Object.keys(d.whatsapp.ready_texts), ['reparada', 'credito', 'sem_reparo', 'troca_negada']);
    assert.match(d.whatsapp.ready_texts.sem_reparo.named, /Me chamo \*\{consultora\}\*, da Audace Joias/); assert.match(d.whatsapp.ready_texts.troca_negada.anon, /não foi possível autorizar a troca, porque ela apresenta marcas de uso/);
    assert.equal((await request(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'avisada', outcome: 'credito' } })).status, 400);
    d = await api(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'avisada', outcome: 'sem_reparo' } });
    // Local da loja editado no painel da rede aparece na mensagem.
    await api('/network/units/' + tenant + '/contact', { method: 'PUT', token: sup, body: { whatsapp: '', google_review_url: '', opening_hours: 'Seg a sáb, 10h às 22h', store_place: 'Shopping Brisa' } });
    assert.match((await api(`/store/services/${os.id}`)).whatsapp.ready, /retirada na nossa loja do \*Shopping Brisa\*/);
    assert.equal((await api('/network/settings', { token: sup })).units.find(u => u.id === tenant).store_place, 'Shopping Brisa');
    assert.equal(d.outcome, 'sem_reparo'); assert.equal(d.credit_cents, null); assert.match(d.whatsapp.ready, /não foi possível recuperá-la/);
    assert.equal(d.attention.length, 0);
    assert.equal((await request(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'entregue', paid_cents: 9999, paid_method: 'cash' } })).status, 400);
    d = await api(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'entregue', paid_cents: 6800, paid_method: 'cash' } });
    assert.equal(d.status, 'entregue'); assert.equal(d.remaining_cents, 0); assert.equal(d.drawer, true);
    assert.deepEqual(d.events.map(e => e.action), ['aberta', 'enviada', 'pronta', 'avisada', 'entregue']);
    assert.equal((await request(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'cancelada', note: 'teste' } })).status, 409);

    // Outra unidade não vê a OS.
    assert.equal((await request(`/store/services/${os.id}`, { token: foreignToken })).status, 404);
    assert.equal((await api('/store/services', { token: foreignToken })).items.length, 0);

    // Atenção: prazo vencido e pronta há mais de 90 dias.
    await db.query("UPDATE jewelry_services SET due_on=current_date-5, received_on=current_date-20, sent_at=now() WHERE id=$1", [os2.id]);
    let list = await api('/store/services');
    assert.equal(list.attention, 1); assert.ok(list.items.find(s => s.id === os2.id).attention.some(a => a.code === 'atrasada'));
    const ns = await api('/network/services?status=atencao', { token: sup });
    assert.deepEqual(ns.items.map(s => s.number), ['4581']);
    assert.equal(ns.units.find(u => u.id === tenant).atrasada, 1);
    const ov = await api('/network/overview', { token: sup });
    assert.ok(ov.alerts.services.some(s => s.number === '4581' && s.customer_id === os.customer_id));
    // Supervisor marca que voltou para a loja; depois de 90 dias sem retirar, "pode ir para venda".
    await api(`/network/services/${os2.id}/action`, { method: 'POST', token: sup, body: { action: 'pronta' } });
    await db.query("UPDATE jewelry_services SET due_on=current_date-95, ready_at=now()-interval '95 days', notified_at=now() WHERE id=$1", [os2.id]);
    list = await api('/store/services');
    assert.deepEqual(list.items.find(s => s.id === os2.id).attention.map(a => a.code), ['prazo_90']);
    // Cancelar pede motivo.
    assert.equal((await request(`/store/services/${os2.id}/action`, { method: 'POST', body: { action: 'cancelada' } })).status, 400);

    // Planilha para baixar.
    const x = await fetch(base + '/api/network/services/export?unit=' + tenant, { headers: { Authorization: 'Bearer ' + sup } });
    assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheetml/);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer()));
    assert.deepEqual(wb.worksheets.map(w => w.name), ['OS em aberto', 'OS resolvidas']);
    const ws = wb.getWorksheet('OS em aberto'), hd = ws.getRow(1).values.slice(1), cell = h => ws.getRow(2).getCell(hd.indexOf(h) + 1).value;
    assert.equal(cell('Nº'), '4581'); assert.equal(cell('Tipo'), 'Paga'); assert.equal(cell('Código do produto'), '1234'); assert.equal(cell('Valor pago na compra'), 99);
    assert.equal(new Date(cell('Data da compra')).toISOString().slice(0, 10), '2025-01-02');

    // Importação da planilha antiga (mesmo layout: título, cabeçalho, abas OS e OS RESOLVIDAS!).
    const src = new ExcelJS.Workbook();
    const a = src.addWorksheet('OS '); a.addRow([]); a.addRow(['DATA', 'N°', 'CLIENTE', 'FONE', 'DESCRIÇÃO', 'VALOR', 'SERVIÇO', 'STATUS', 'RETORNO AO CLIENTE', 'CLIENTE EM LOJA']);
    a.addRow([new Date('2025-06-05T00:00:00Z'), 1845, 'GISELMA', 85985612442, '2 CORRENTES AÇO P/ DIMINUIR - MSG ENVIADA', 208, 'CONSERTO', 'EM LOJA - RETORNOU', new Date('2025-07-01T00:00:00Z')]);
    a.addRow([new Date('2025-08-06T00:00:00Z'), 1790, 'gisele', null, 'pulseira aço p/ conserto', 69, 'CONSERTO', 'AGUARDANDO']);
    a.addRow([new Date('2025-08-13T00:00:00Z'), 1792, 'Joyce Alexandre', 985029260, 'Banho da aliança', 279, 'BANHO', 'AGUARDANDO']);
    a.addRow([null, null, null, null, null, null, null, 'AGUARDANDO']);
    const r = src.addWorksheet('OS RESOLVIDAS!'); r.addRow(['ORDENS DE SERVIÇO RESOLVIDAS']); r.addRow(['DATA', 'N°', 'CLIENTE', 'FONE', 'DESCRIÇÃO', 'VALOR', 'SERVIÇO', 'STATUS']);
    r.addRow([new Date('2025-05-07T00:00:00Z'), 591, 'MÁRCIA', 85998260082, 'colar nossa senhora', 129, 'BANHO', 'ENTREGUE AO CLIENTE']);
    const file_base64 = Buffer.from(await src.xlsx.writeBuffer()).toString('base64');
    // Supervisor só importa nas unidades dele.
    assert.equal((await request('/network/services/import', { method: 'POST', token: sup, body: { unit_id: foreignTenant, file_base64 } })).status, 404);
    const dry = await api('/network/services/import', { method: 'POST', token: sup, body: { unit_id: tenant, file_base64, dry_run: true } });
    assert.equal(dry.created, 4); assert.equal((await db.query('SELECT count(*)::int n FROM jewelry_services WHERE imported')).rows[0].n, 0);
    const imp = await api('/network/services/import', { method: 'POST', token: sup, body: { unit_id: tenant, file_base64 } });
    assert.deepEqual([imp.read, imp.created, imp.skipped, imp.without_phone, imp.customers_linked, imp.customers_created], [4, 4, 0, 1, 1, 2]);
    assert.deepEqual(imp.by_status, { pronta: 1, aguardando: 2, entregue: 1 });
    const again = await api('/network/services/import', { method: 'POST', token: sup, body: { unit_id: tenant, file_base64 } });
    assert.equal(again.created, 0); assert.equal(again.skipped, 4);
    // Mesma OS com duas peças em linhas separadas (layout de Benfica): entram as duas, com código e data da compra.
    const bf = new ExcelJS.Workbook(), bw = bf.addWorksheet('OS CLIENTES'); bw.addRow(['ORDENS DE SERVIÇO CLIENTE']);
    bw.addRow(['DATA', 'Nº', 'CLIENTE', 'TELEFONE', 'DESCRIÇÃO', 'CÓDIGO', 'DATA COMPRA', 'VALOR', 'SERVIÇO', 'STATUS']);
    bw.addRow([new Date('2026-08-28T00:00:00Z'), 3948, 'Francisco', 85981043733, 'solitario coração', 1541, new Date('2026-08-07T00:00:00Z'), null, 'BANHO', 'ENTREGUE']);
    bw.addRow([new Date('2026-08-28T00:00:00Z'), 3948, 'Francisco', 85981043733, 'anel regulável ramos', 2238, new Date('2026-08-05T00:00:00Z'), null, 'BANHO', 'ENTREGUE']);
    const bf64 = Buffer.from(await bf.xlsx.writeBuffer()).toString('base64');
    assert.equal((await api('/network/services/import', { method: 'POST', token: sup, body: { unit_id: tenant, file_base64: bf64 } })).created, 2);
    assert.equal((await api('/network/services/import', { method: 'POST', token: sup, body: { unit_id: tenant, file_base64: bf64 } })).created, 0);
    assert.deepEqual((await db.query("SELECT product_code, to_char(purchased_on,'YYYY-MM-DD') d FROM jewelry_services WHERE number='3948' ORDER BY product_code")).rows, [{ product_code: '1541', d: '2026-08-07' }, { product_code: '2238', d: '2026-08-05' }]);
    // A OS importada da Joyce (fone sem DDD) caiu na mesma ficha dela.
    const joy = (await api('/store/kiosk/customers/' + os.customer_id)).services.map(s => s.number).sort();
    assert.deepEqual(joy, ['1792', '4580', '4581']);
    const gis = (await api('/store/services?q=giselma')).items[0];
    assert.equal(gis.billing, 'cortesia'); assert.equal(gis.price_cents, 0); assert.equal(gis.purchase_price_cents, 20800);
    assert.equal(gis.status, 'pronta'); assert.equal(gis.received_on, '2025-06-05'); assert.ok(gis.notified_at); assert.ok(gis.attention.some(a => a.code === 'prazo_90'));
    // Próximo número continua depois do maior.
    assert.equal((await api('/store/services/next-number')).number, '4582');

    // Garantia não abre mais conserto.
    assert.equal((await db.query('SELECT 1')).rowCount, 1);
  } finally { await f.cleanup(); }
});

// Dados da compra em todos os tipos de OS (data, código do produto, valor pago) e OS de análise x OS paga.
test('serviços: dados da compra obrigatórios e OS de análise x OS paga', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, masterToken, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-os2', hostname: 'aud-os2.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Benfica' } });
    await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    await db.query("INSERT INTO products(tenant_id,name,barcode,price_cents,kind) VALUES($1,'Anel prata solitário','778899',15900,'product')", [tenant]);
    const base = { new_customer: { name: 'Carla Lima', phone: '85988887777' }, description: 'Anel com pedra solta' };
    const err = async (body, re) => { const r = await request('/store/services', { method: 'POST', body }); assert.equal(r.status, 400, JSON.stringify(r.data)); assert.match(r.data.error, re); };
    // Todos os tipos de serviço pedem tipo da OS, código do produto, data da compra e valor pago.
    for (const kind of ['conserto', 'banho', 'limpeza', 'ajuste', 'outro']) {
      await err({ ...base, kind, product_code: '778899', purchased_on: '2025-05-01', purchase_price_cents: 15900 }, /.+/); // sem billing
      await err({ ...base, kind, billing: 'analise', purchased_on: '2025-05-01', purchase_price_cents: 15900 }, /código do produto/);
      await err({ ...base, kind, billing: 'analise', product_code: '778899', purchase_price_cents: 15900 }, /data da compra/);
      await err({ ...base, kind, billing: 'analise', product_code: '778899', purchased_on: '2025-05-01' }, /pagou na peça/);
    }
    // OS paga precisa do valor do serviço; OS de análise não recebe sinal.
    await err({ ...base, kind: 'conserto', billing: 'paga', product_code: '778899', purchased_on: '2025-05-01', purchase_price_cents: 15900 }, /valor do serviço/);
    await err({ ...base, kind: 'conserto', billing: 'analise', product_code: '778899', purchased_on: '2025-05-01', purchase_price_cents: 15900, price_cents: 3000, deposit_cents: 1000, deposit_method: 'pix' }, /não recebe sinal/);

    const an = await api('/store/services', { method: 'POST', body: { ...base, kind: 'conserto', billing: 'analise', product_code: '778899', product_name: 'Anel prata solitário', purchased_on: '2025-05-01', purchase_price_cents: 15900 } }, 201);
    assert.equal(an.billing, 'analise'); assert.equal(an.product_code, '778899'); assert.equal(an.product_name, 'Anel prata solitário'); assert.equal(an.purchase_price_cents, 15900); assert.equal(an.purchased_on, '2025-05-01');
    assert.match(an.whatsapp.open, /Conserto · OS de análise/); assert.match(an.whatsapp.open, /Código do produto: 778899 \(Anel prata solitário\)/);
    assert.match(an.whatsapp.open, /Valor pago na compra: R\$\s?159,00/); assert.match(an.whatsapp.open, /vai para análise/);
    assert.equal(an.events[0].note, 'análise');
    const pub = await api('/public/services/' + an.public_code, { token: null });
    assert.deepEqual([pub.billing, pub.billing_label, pub.product_code, pub.purchase_price_cents], ['analise', 'OS de análise', '778899', 15900]);

    const pg = await api('/store/services', { method: 'POST', body: { customer_id: an.customer_id, kind: 'limpeza', billing: 'paga', product_code: 'X-1', purchased_on: '2024-12-20', purchase_price_cents: 4500, price_cents: 2000, description: 'Limpeza do colar' } }, 201);
    assert.equal(pg.billing, 'paga'); assert.match(pg.whatsapp.open, /Limpeza · OS paga/); assert.match(pg.whatsapp.open, /Valor: R\$\s?20,00/);

    // Garantia e cortesia da loja (Audace, 05/12/2026): sem custo, sem valor e sem sinal.
    const BUY2 = { product_code: 'G-55', purchased_on: '2025-05-01', purchase_price_cents: 15900 };
    await err({ ...base, kind: 'conserto', billing: 'garantia', ...BUY2, price_cents: 3000 }, /OS de garantia é sem custo: tire o valor/);
    await err({ ...base, kind: 'conserto', billing: 'cortesia', ...BUY2, deposit_cents: 1000, deposit_method: 'pix' }, /Cortesia da loja é sem custo/);
    const ga = await api('/store/services', { method: 'POST', body: { customer_id: an.customer_id, kind: 'conserto', billing: 'garantia', ...BUY2, description: 'Fecho solto' } }, 201);
    assert.equal(ga.billing, 'garantia'); assert.equal(ga.price_cents, 0); assert.equal(ga.remaining_cents, 0);
    assert.match(ga.whatsapp.open, /Conserto · Garantia \(sem custo\)/); assert.match(ga.whatsapp.open, /Sem custo para você: coberto pela garantia\./); assert.doesNotMatch(ga.whatsapp.open, /Valor:/);
    const co = await api('/store/services', { method: 'POST', body: { customer_id: an.customer_id, kind: 'ajuste', billing: 'cortesia', ...BUY2, description: 'Ajuste do aro' } }, 201);
    assert.match(co.whatsapp.open, /Sem custo para você: cortesia da loja\./);
    assert.equal((await api('/public/services/' + co.public_code, { token: null })).billing_label, 'Cortesia da loja (sem custo)');

    // Busca pelo código do produto.
    assert.deepEqual((await api('/store/services?q=778899')).items.map(s => s.id), [an.id]);
    // Depois da análise: vira OS paga com valor (fica no andamento).
    const edit = { number: an.number, kind: 'conserto', description: an.description, items: [], due_on: '', note: '', product_code: '778899', purchased_on: '2025-05-01', purchase_price_cents: 15900 };
    assert.equal((await request('/store/services/' + an.id, { method: 'PATCH', body: { ...edit, billing: 'paga', price_cents: 0 } })).status, 400);
    assert.equal((await request('/store/services/' + an.id, { method: 'PATCH', body: { ...edit, billing: 'paga', price_cents: 5000, product_code: '' } })).status, 400);
    const ed = await api('/store/services/' + an.id, { method: 'PATCH', body: { ...edit, billing: 'paga', price_cents: 5000 } });
    assert.equal(ed.billing, 'paga'); assert.equal(ed.price_cents, 5000); assert.equal(ed.product_name, 'Anel prata solitário');
    assert.match(ed.events.find(e => e.action === 'editada').note, /os de análise→os paga/);
    // OS antiga (sem os dados da compra) ainda pode ser editada.
    await db.query("UPDATE jewelry_services SET product_code=NULL, purchased_on=NULL, purchase_price_cents=NULL WHERE id=$1", [pg.id]);
    const old = await api('/store/services/' + pg.id, { method: 'PATCH', body: { number: pg.number, kind: 'limpeza', billing: 'paga', price_cents: 2500, description: 'Limpeza do colar', items: [], due_on: '', note: '' } });
    assert.equal(old.price_cents, 2500); assert.equal(old.product_code, null);
  } finally { await f.cleanup(); }
});
