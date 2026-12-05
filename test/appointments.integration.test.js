import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

const local = n => { const d = new Date(Date.now() - 3 * 3600000); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Agenda: marcar, remarcar, confirmar, faltar, chegar (pedido) e pagamento lido do pedido.
test('agenda: agendamentos, configurações, busca, vínculo com pedido e pagamento', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 90000
}, async () => {
  const f = await createStoreFixture(); const { api, request, db } = f;
  try {
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { niche: 'pet' } });
    const s0 = await api('/agenda/settings');
    assert.deepEqual(s0.columns.map(c => c.key), ['banho', 'tosa', 'vet']);
    const ana = await api('/customers', { method: 'POST', body: { name: 'Ana Lima', phone: '85988887777' } }, 201);
    const thor = await api('/customers/' + ana.id + '/pets', { method: 'POST', body: { name: 'Thor', species: 'Cão', temperament: 'Morde', notes: 'Alergia a shampoo X' } }, 201);
    const bia = await api('/customers', { method: 'POST', body: { name: 'Bia Souza', phone: '85977776666' } }, 201);

    // Busca pelo nome do pet traz o tutor com os pets.
    const found = await api('/agenda/customers?q=tho');
    assert.equal(found[0].id, ana.id); assert.equal(found[0].pets[0].name, 'Thor');
    assert.equal((await api('/agenda/customers?q=9888')).length, 1);

    // Marcar: preço total quando todos os serviços têm preço; ficha do pet vem junto.
    const body = { customer_id: ana.id, pet_id: thor.id, column_key: 'banho', date: local(0), time: '09:00', duration_min: 90,
      services: [{ name: 'Banho de cheiro', price_cents: 5000 }, { name: 'Tosa higiênica', price_cents: 2000 }], notes: 'busca às 12h' };
    const a = await api('/appointments', { method: 'POST', body }, 201);
    assert.equal(a.pet_name, 'Thor'); assert.equal(a.total_cents, 7000); assert.equal(a.time, '09:00'); assert.equal(a.date, local(0));
    assert.equal(a.pet_temperament, 'Morde'); assert.equal(a.status, 'scheduled'); assert.equal(a.payment, null);
    // Validação: coluna inexistente, pet de outro tutor, outra loja.
    assert.equal((await request('/appointments', { method: 'POST', body: { ...body, column_key: 'xyz' } })).status, 400);
    assert.equal((await request('/appointments', { method: 'POST', body: { ...body, customer_id: bia.id } })).status, 400);
    assert.equal((await request('/appointments', { method: 'POST', body, token: f.foreignToken })).status, 400);
    assert.equal((await request('/appointments?from=' + local(0), { token: f.foreignToken })).data.length, 0);

    // Outro no dia seguinte, sem preço num serviço (total fica em aberto); contagem por dia.
    const b = await api('/appointments', { method: 'POST', body: { customer_id: bia.id, pet_name: 'Mel', column_key: 'tosa', date: local(1), time: '14:30', services: [{ name: 'Tosa' }] } }, 201);
    assert.equal(b.total_cents, null);
    assert.deepEqual(await api(`/appointments/counts?from=${local(0)}&to=${local(1)}`), { [local(0)]: 1, [local(1)]: 1 });

    // Confirmar, mensagem enviada, remarcar (zera confirmação), faltou, cancelar não conta.
    assert.equal((await api(`/appointments/${b.id}/status`, { method: 'POST', body: { status: 'confirmed' } })).status, 'confirmed');
    assert.ok((await api(`/appointments/${b.id}/confirm-sent`, { method: 'POST' })).confirm_sent_at);
    const moved = await api('/appointments/' + b.id, { method: 'PATCH', body: { customer_id: bia.id, pet_name: 'Mel', column_key: 'tosa', date: local(2), time: '10:00', services: [{ name: 'Tosa', price_cents: 6000 }] } });
    assert.equal(moved.date, local(2)); assert.equal(moved.status, 'scheduled'); assert.equal(moved.confirm_sent_at, null); assert.equal(moved.total_cents, 6000);
    await api(`/appointments/${b.id}/status`, { method: 'POST', body: { status: 'canceled' } });
    assert.deepEqual(await api(`/appointments/counts?from=${local(0)}&to=${local(2)}`), { [local(0)]: 1 });

    // Chegou: venda "a receber" com pedido ao vivo → ligado pelo check-in; pagamento "a receber".
    const proc = await api('/processes', { method: 'POST', body: { name: 'Banho', steps: ['Banho', 'Pronto'] } }, 201);
    const order = await api('/orders', { method: 'POST', body: { customer_id: ana.id, process_id: proc.id, details: { item_type: 'pet', pet_name: 'Thor', service: 'Banho de cheiro' } } }, 201);
    assert.equal((await request(`/appointments/${a.id}/checkin`, { method: 'POST', body: { order_id: order.id }, token: f.foreignToken })).status, 404);
    const ci = await api(`/appointments/${a.id}/checkin`, { method: 'POST', body: { order_id: order.id } });
    assert.equal(ci.status, 'arrived'); assert.equal(ci.order_status, 'queued'); assert.equal(ci.payment, 'none');
    await db.query(`INSERT INTO pending_sales(tenant_id,number,customer_id,order_id,payload,total_cents) VALUES($1,1,$2,$3,'{}',7000)`, [f.tenant, ana.id, order.id]);
    assert.equal((await api('/appointments?from=' + local(0)))[0].payment, 'pending');
    // Depois que chegou, não dá para marcar falta.
    assert.equal((await request(`/appointments/${a.id}/status`, { method: 'POST', body: { status: 'no_show' } })).status, 400);

    // Lançou direto no caixa (sem passar pela agenda): o pedido do mesmo pet no mesmo dia é ligado sozinho.
    const c2 = await api('/appointments', { method: 'POST', body: { customer_id: bia.id, pet_name: 'Luna', column_key: 'banho', date: local(0), time: '11:00' } }, 201);
    await api('/orders', { method: 'POST', body: { customer_id: bia.id, process_id: proc.id, details: { item_type: 'pet', pet_name: 'luna' } } }, 201);
    const list = await api('/appointments?from=' + local(0));
    const luna = list.find(x => x.id === c2.id); assert.equal(luna.status, 'arrived'); assert.ok(luna.order_id);

    // Configurações: só o dono, colunas válidas.
    const s1 = await api('/agenda/settings', { method: 'PATCH', body: { columns: [{ key: 'banho', name: 'Banho e tosa', capacity: 4 }, { key: 'vet', name: 'Vet' }], open: '08:00', close: '18:00', slot: 30, closed_weekdays: [0], default_duration: 60 } });
    assert.equal(s1.columns[0].capacity, 4); assert.equal(s1.open, '08:00');
    assert.equal((await request('/agenda/settings', { method: 'PATCH', body: { ...s1, open: '19:00' } })).status, 400);
    const op = await f.addOperator(f.tenant);
    assert.equal((await request('/agenda/settings', { method: 'PATCH', body: s1, token: op.token })).status, 403);
  } finally { await f.cleanup(); }
});
