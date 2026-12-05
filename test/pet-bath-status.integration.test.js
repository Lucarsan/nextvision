import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

// Banho em dia: dias desde o último banho de cada animal, pelo histórico de pedidos da loja.
test('banho em dia: último banho por animal, faixas de dias e isolamento', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 90000
}, async () => {
  const f = await createStoreFixture(); const { api, request, db } = f;
  try {
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { niche: 'pet' } });
    const ana = await api('/customers', { method: 'POST', body: { name: 'Ana Lima', phone: '85988887777' } }, 201);
    const bia = await api('/customers', { method: 'POST', body: { name: 'Bia Souza', phone: '85977776666' } }, 201);
    const proc = await api('/processes', { method: 'POST', body: { name: 'Banho', steps: ['Banho', 'Pronto'] } }, 201);
    const order = async (customer_id, pet_name, service, daysAgo) => {
      const o = await api('/orders', { method: 'POST', body: { customer_id, process_id: proc.id, details: { item_type: 'pet', pet_name, species: 'Cão', service } } }, 201);
      await db.query(`UPDATE orders SET created_at=now()-($2::int*interval '1 day'), completed_at=now()-($2::int*interval '1 day'), status='completed' WHERE id=$1`, [o.id, daysAgo]);
    };
    await order(ana.id, 'Thor', 'BANHO DE CHEIRO', 40);
    await order(ana.id, 'thor', 'BANHO DE CHEIRO + Tosa', 22);   // mesmo animal (nome sem maiúscula)
    await order(ana.id, 'Thor', 'CORTE DE UNHAS', 2);             // não é banho: não conta
    await order(bia.id, 'Mel', 'Banho medicinal', 16);
    await order(bia.id, 'Luna', 'BANHO DE CHEIRO', 3);

    const r = await api('/pets/bath-status');
    assert.deepEqual(r.pets.map(p => [p.pet_name, p.days, p.baths]), [['Thor', 22, 2], ['Mel', 16, 1], ['Luna', 3, 1]]);
    assert.equal(r.pets[0].customer_name, 'Ana Lima'); assert.equal(r.pets[0].customer_phone, '85988887777');
    assert.ok(r.pets[0].pet_id, 'liga à ficha do pet criada pelo pedido');
    assert.ok(r.registered >= 3);
    // Aviso enviado: aparece como "avisado" até o próximo banho; validação e isolamento.
    assert.equal(r.pets[0].warned_at, null);
    await api('/pets/bath-status/sent', { method: 'POST', body: { customer_id: ana.id, pet_name: 'Thor' } }, 201);
    assert.ok((await api('/pets/bath-status')).pets.find(p => p.pet_name === 'Thor').warned_at);
    assert.equal((await api('/pets/bath-status')).pets.find(p => p.pet_name === 'Mel').warned_at, null);
    assert.equal((await request('/pets/bath-status/sent', { method: 'POST', body: { customer_id: ana.id } })).status, 400);
    assert.equal((await request('/pets/bath-status/sent', { method: 'POST', body: { customer_id: ana.id, pet_name: 'Thor' }, token: f.foreignToken })).status, 404);
    await order(ana.id, 'Thor', 'BANHO DE CHEIRO', 0);
    const t = (await api('/pets/bath-status')).pets.find(p => p.pet_name === 'Thor'); assert.equal(t.days, 0); assert.equal(t.warned_at, null);
    // Agendado na agenda: aparece no "Banho em dia".
    const d1 = new Date(Date.now() - 3 * 3600000); d1.setUTCDate(d1.getUTCDate() + 2);
    await api('/appointments', { method: 'POST', body: { customer_id: bia.id, pet_name: 'Mel', column_key: 'banho', date: d1.toISOString().slice(0, 10), time: '09:00' } }, 201);
    assert.equal((await api('/pets/bath-status')).pets.find(p => p.pet_name === 'Mel').next_appt, d1.toISOString().slice(0, 10) + 'T09:00');
    // A rota não é confundida com /pets/:id e outra loja não vê nada.
    assert.equal((await request('/pets/bath-status', { token: f.foreignToken })).data.pets.length, 0);
  } finally { await f.cleanup(); }
});
