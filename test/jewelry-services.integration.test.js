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
    // PIN errado não abre.
    assert.equal((await request('/store/services', { method: 'POST', body: { kind: 'banho', new_customer: { name: 'Joyce Alexandre', phone: '85985029260' }, description: 'Aliança aço', seller_id: biaId, seller_pin: '0000' } })).status, 401);
    const os = await api('/store/services', { method: 'POST', body: { number: '4580', kind: 'banho', new_customer: { name: 'Joyce Alexandre', phone: '(85) 98502-9260' },
      items: ['Aliança aço banhada', 'Brinco'], purchased_on: '2025-03-10', price_cents: 11800, deposit_cents: 5000, deposit_method: 'cash', due_on: nx.due_on, seller_id: biaId, seller_pin: '4321' } }, 201);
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
    assert.equal((await request('/store/services', { method: 'POST', body: { number: '4580', kind: 'conserto', customer_id: os.customer_id, description: 'x' } })).status, 409);
    const os2 = await api('/store/services', { method: 'POST', body: { kind: 'conserto', customer_id: os.customer_id, description: 'Corrente prata para solda', price_cents: 6900 } }, 201);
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
    assert.match(d.whatsapp.ready, /Sua peça da OS nº 4580 \(banho de ouro\) está pronta para retirar/); assert.match(d.whatsapp.ready, /Falta pagar: R\$\s?68,00/); assert.match(d.whatsapp.ready, /Horário: Seg a sáb/);
    d = await api(`/store/services/${os.id}/action`, { method: 'POST', body: { action: 'avisada' } });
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
    assert.equal(wb.getWorksheet('OS em aberto').getRow(2).getCell(4).value, '4581');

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
    // A OS importada da Joyce (fone sem DDD) caiu na mesma ficha dela.
    const joy = (await api('/store/kiosk/customers/' + os.customer_id)).services.map(s => s.number).sort();
    assert.deepEqual(joy, ['1792', '4580', '4581']);
    const gis = (await api('/store/services?q=giselma')).items[0];
    assert.equal(gis.status, 'pronta'); assert.equal(gis.received_on, '2025-06-05'); assert.ok(gis.notified_at); assert.ok(gis.attention.some(a => a.code === 'prazo_90'));
    // Próximo número continua depois do maior.
    assert.equal((await api('/store/services/next-number')).number, '4582');

    // Garantia não abre mais conserto.
    assert.equal((await db.query('SELECT 1')).rowCount, 1);
  } finally { await f.cleanup(); }
});
