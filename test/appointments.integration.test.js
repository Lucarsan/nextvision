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

// Fase 2: repetir, pacotes, leva e traz e pedido pelo link.
test('agenda fase 2: série, pacote com saldo, leva e traz e pedido pelo link', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 90000
}, async () => {
  const f = await createStoreFixture(); const { api, request, base } = f;
  try {
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { niche: 'pet' } });
    const ana = await api('/customers', { method: 'POST', body: { name: 'Ana Lima', phone: '85988887777' } }, 201);
    const thor = await api('/customers/' + ana.id + '/pets', { method: 'POST', body: { name: 'Thor', species: 'Cão' } }, 201);

    // Pacote de 3 banhos; série de 4 semanas com o pacote: 3 usam o pacote, o 4º não.
    const pk = await api('/packages', { method: 'POST', body: { customer_id: ana.id, pet_id: thor.id, name: 'Banho de cheiro Nv3', total_uses: 3, price_cents: 15000 } }, 201);
    assert.equal(pk.used, 0); assert.equal(pk.reserved, 0);
    const s = await api('/appointments', { method: 'POST', body: { customer_id: ana.id, pet_id: thor.id, column_key: 'banho', date: local(1), time: '09:00', package_id: pk.id,
      services: [{ name: 'Banho de cheiro', price_cents: 5000, pkg: true }, { name: 'Tosa higiênica', price_cents: 2000 }], repeat: { every_days: 7, count: 4 },
      transport: 'both', pickup_time: '08:30', dropoff_time: '12:00', address: 'Rua A, 10' } }, 201);
    assert.equal(s.series_count, 4); assert.ok(s.series_id); assert.equal(s.total_cents, 2000); assert.equal(s.transport, 'both'); assert.equal(s.pickup_time, '08:30');
    const all = await api(`/appointments?from=${local(1)}&to=${local(22)}`);
    assert.equal(all.length, 4); assert.deepEqual(all.map(a => !!a.package_id), [true, true, true, false]);
    assert.equal(all[3].total_cents, 7000);
    let pkgs = await api('/packages?customer_id=' + ana.id); assert.equal(pkgs[0].reserved, 3);
    // Sem saldo: novo agendamento com o pacote é recusado.
    assert.equal((await request('/appointments', { method: 'POST', body: { customer_id: ana.id, column_key: 'banho', date: local(2), time: '10:00', package_id: pk.id } })).status, 400);

    // Pet chegou (pedido criado direto, sem caixa): gasta 1; pagamento "pacote".
    const proc = await api('/processes', { method: 'POST', body: { name: 'Banho', steps: ['Banho', 'Pronto'] } }, 201);
    const o = await api('/orders', { method: 'POST', body: { customer_id: ana.id, process_id: proc.id, details: { item_type: 'pet', pet_name: 'Thor' } } }, 201);
    const ci = await api(`/appointments/${all[0].id}/checkin`, { method: 'POST', body: { order_id: o.id } });
    assert.equal(ci.payment, 'package'); assert.equal(ci.package_used, 1);
    pkgs = await api('/packages?customer_id=' + ana.id); assert.equal(pkgs[0].used, 1); assert.equal(pkgs[0].reserved, 2);

    // Leva e traz: busca feita / desfeita.
    const t1 = await api(`/appointments/${all[1].id}/transport`, { method: 'POST', body: { leg: 'pickup', done: true } }); assert.ok(t1.pickup_done_at);
    assert.equal((await api(`/appointments/${all[1].id}/transport`, { method: 'POST', body: { leg: 'pickup', done: false } })).pickup_done_at, null);

    // Cancelar os próximos da série (a partir do 2º): libera a reserva do pacote.
    assert.equal((await api(`/appointments/${all[1].id}/cancel-series`, { method: 'POST' })).canceled, 3);
    pkgs = await api('/packages?customer_id=' + ana.id); assert.equal(pkgs[0].reserved, 0);
    // Uso à mão e desfazer.
    const used = await api(`/packages/${pk.id}/uses`, { method: 'POST', body: { note: 'banho sem agenda' } }, 201); assert.equal(used.used, 2);
    const uses = await api(`/packages/${pk.id}/uses`); const manual = uses.find(u => !u.appointment_id);
    assert.equal((await fetch(base + '/api/package-uses/' + manual.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + f.ownerToken } })).status, 204);
    assert.equal((await request(`/packages/${pk.id}/uses`, { method: 'POST', body: {}, token: f.foreignToken })).status, 404);

    // Pedido pelo link: desligado por padrão; ligado mostra horários e cria pedido pendente.
    const slug = (await api('/agenda/settings')).slug; assert.ok(slug);
    assert.equal((await (await fetch(base + '/api/public/agenda/' + slug)).json()).enabled, false);
    const st = await api('/agenda/settings');
    await api('/agenda/settings', { method: 'PATCH', body: { columns: st.columns, open: '08:00', close: '18:00', slot: 30, closed_weekdays: [], default_duration: 60,
      online: { enabled: true, columns: ['banho'], capacity: 1, notice_hours: 0, days: 7, until: '16:00', auto: false } } });
    const pub = await (await fetch(base + '/api/public/agenda/' + slug)).json();
    assert.equal(pub.enabled, true); assert.deepEqual(pub.columns.map(c => c.key), ['banho']);
    const d3 = local(3); assert.ok(pub.slots[d3].banho.includes('08:00')); assert.ok(!pub.slots[d3].banho.includes('16:30'));
    const post = body => fetch(base + '/api/public/agenda/' + slug + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const req1 = { name: 'Ana', phone: '(85) 98888-7777', pet_name: 'thor', column_key: 'banho', date: d3, time: '08:00' };
    assert.equal((await post(req1)).status, 201);
    assert.equal((await post({ ...req1, name: 'Outra', phone: '85911112222', pet_name: 'Rex' })).status, 409); // vaga única ocupada
    assert.equal((await post({ ...req1, column_key: 'vet' })).status, 400);
    const reqs = await api('/appointments/requests');
    assert.equal(reqs.length, 1); assert.equal(reqs[0].customer_id, ana.id); assert.equal(reqs[0].pet_id, thor.id); assert.equal(reqs[0].source, 'online');
    // Aceitar: vira agendado.
    assert.equal((await api(`/appointments/${reqs[0].id}/status`, { method: 'POST', body: { status: 'scheduled' } })).status, 'scheduled');
    assert.equal((await api('/appointments/requests')).length, 0);
    // Tutor novo pelo link: cria cliente e pet.
    assert.equal((await post({ name: 'Bia Nova', phone: '85977776666', pet_name: 'Mel', column_key: 'banho', date: d3, time: '09:00' })).status, 201);
    const bia = (await api('/agenda/customers?q=bia nova'))[0]; assert.equal(bia.pets[0].name, 'Mel');
    // Entra direto na agenda (padrão): já fica agendado, sem pedido pendente.
    await api('/agenda/settings', { method: 'PATCH', body: { columns: st.columns, open: '08:00', close: '18:00', slot: 30, closed_weekdays: [], default_duration: 60,
      online: { enabled: true, columns: ['banho'], capacity: 1, notice_hours: 0, days: 7, until: '16:00', auto: true } } });
    const r3 = await (await post({ name: 'Caio', phone: '85955554444', pet_name: 'Rex', column_key: 'banho', date: d3, time: '10:00' })).json();
    assert.equal(r3.confirmed, true); assert.deepEqual((await api('/appointments/requests')).map(a => a.pet_name), ['Mel']);
    assert.equal((await api(`/appointments?from=${d3}`)).find(a => a.pet_name === 'Rex').status, 'scheduled');
  } finally { await f.cleanup(); }
});

// Leva e traz: distância e taxa por trecho (GEO_FAKE: pontos e rotas sem rede).
test('agenda: taxa do leva e traz pela distância, no balcão e pelo link', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 90000
}, async () => {
  const f = await createStoreFixture({ env: { GEO_FAKE: '1' } }); const { api, request, base } = f;
  try {
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { niche: 'pet' } });
    // Sem endereço da loja: pede para cadastrar.
    const ana = await api('/customers', { method: 'POST', body: { name: 'Ana Lima', phone: '85988887777' } }, 201);
    assert.equal((await request('/agenda/transport-quote', { method: 'POST', body: { customer_id: ana.id, address: 'Rua A, 10' } })).status, 422);
    await api('/store/location', { method: 'PATCH', body: { address: 'Rua Santa Efigênia, 224 - Messejana', city: 'Fortaleza', state: 'CE' } });
    // Pelo GPS: ponto exato; distância = linha reta × 1,3; taxa da faixa.
    const st = await api('/agenda/settings');
    assert.deepEqual(st.transport_fees.tiers.map(t => t.cents), [500, 1500, 2500, 4000]);
    await api('/agenda/transport-quote', { method: 'POST', body: { lat: -3.83, lng: -38.49 } });
    const s2 = await api('/agenda/settings'); assert.ok(s2.store_geo, 'loja localizada pelo endereço e guardada');
    const g = await api('/agenda/transport-quote', { method: 'POST', body: { lat: s2.store_geo.lat + 0.012, lng: s2.store_geo.lng } }); // ~1,33 km reta → ~1,73 km
    assert.ok(g.km > 1 && g.km <= 2, 'faixa 1–2 km: ' + g.km); assert.equal(g.per_leg_cents, 1500); assert.equal(g.source, 'gps');
    assert.equal((await api('/agenda/transport-quote', { method: 'POST', body: { lat: s2.store_geo.lat, lng: s2.store_geo.lng } })).km, 0);
    // Pin do WhatsApp; endereço do cliente guardado no cadastro (2ª vez sai do cadastro).
    const p = await api('/agenda/transport-quote', { method: 'POST', body: { customer_id: ana.id, pin: `https://maps.google.com/?q=${s2.store_geo.lat + 0.05},${s2.store_geo.lng}` } });
    assert.equal(p.source, 'pin'); assert.ok(p.km > 4, 'acima de 4 km: ' + p.km); assert.equal(p.per_leg_cents, 4000 + Math.round((p.km - 4) * 1000 / 100) * 100); assert.equal(p.per_leg, false);
    const again = await api('/agenda/transport-quote', { method: 'POST', body: { customer_id: ana.id } }); assert.equal(again.cached, true); assert.equal(again.km, p.km);
    // Tabela editada pelo dono.
    await api('/agenda/settings', { method: 'PATCH', body: { columns: st.columns, open: '08:00', close: '18:00', slot: 30, closed_weekdays: [], default_duration: 60,
      transport_fees: { tiers: [{ up_to_km: 2, cents: 1000 }], per_km_cents: 0, per_leg: true }, online: { enabled: true, columns: ['banho'], capacity: 3, notice_hours: 0, days: 7, auto: true } } });
    assert.equal((await api('/agenda/transport-quote', { method: 'POST', body: { lat: s2.store_geo.lat + 0.012, lng: s2.store_geo.lng } })).per_leg_cents, 1000);
    // Link: cotação e pedido com buscar e entregar = 2 trechos como serviços.
    const slug = st.slug, d = (() => { const x = new Date(Date.now() - 3 * 3600000); x.setUTCDate(x.getUTCDate() + 2); return x.toISOString().slice(0, 10); })();
    const pq = await (await fetch(base + '/api/public/agenda/' + slug + '/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: s2.store_geo.lat + 0.012, lng: s2.store_geo.lng }) })).json();
    assert.equal(pq.per_leg_cents, 1000);
    const r = await (await fetch(base + '/api/public/agenda/' + slug + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bia', phone: '85977776666', pet_name: 'Mel', column_key: 'banho', date: d, time: '09:00', transport: 'both', address: 'Rua B, 45', lat: s2.store_geo.lat + 0.012, lng: s2.store_geo.lng }) })).json();
    assert.equal(r.transport_fee_cents, 2000); assert.ok(r.transport_km > 1);
    const ap = (await api(`/appointments?from=${d}`))[0];
    assert.deepEqual(ap.services.map(x => x.price_cents), [1000, 1000]); assert.equal(ap.total_cents, 2000); assert.equal(ap.transport, 'both'); assert.ok(ap.transport_km > 1);
    // Uma taxa por atendimento (padrão) e teto.
    await api('/agenda/settings', { method: 'PATCH', body: { columns: st.columns, open: '08:00', close: '18:00', slot: 30, closed_weekdays: [], default_duration: 60,
      transport_fees: { tiers: [{ up_to_km: 1, cents: 500 }, { up_to_km: 4, cents: 4000 }], per_km_cents: 1000, per_leg: false, max_cents: 5000 }, online: { enabled: true, columns: ['banho'], capacity: 3, notice_hours: 0, days: 7, auto: true } } });
    const far = await api('/agenda/transport-quote', { method: 'POST', body: { lat: s2.store_geo.lat + 0.1, lng: s2.store_geo.lng } });
    assert.ok(far.km > 10); assert.equal(far.per_leg_cents, 5000); assert.equal(far.per_leg, false);
    const r2 = await (await fetch(base + '/api/public/agenda/' + slug + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Caio', phone: '85955554444', pet_name: 'Rex', column_key: 'banho', date: d, time: '10:00', transport: 'both', lat: s2.store_geo.lat + 0.1, lng: s2.store_geo.lng }) })).json();
    assert.equal(r2.transport_fee_cents, 5000);
    const ap2 = (await api(`/appointments?from=${d}`)).find(a => a.pet_name === 'Rex'); assert.equal(ap2.services.length, 1); assert.match(ap2.services[0].name, /buscar e entregar/);
  } finally { await f.cleanup(); }
});

// Banho + tosa no mesmo cadastro; ofertas no link de agendamento e no acompanhamento ao vivo.
test('agenda: banho e tosa juntos (um Chegou só) e ofertas no link', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL', timeout: 90000
}, async () => {
  const f = await createStoreFixture(); const { api, request, base } = f;
  try {
    await api('/master/tenants/' + f.tenant, { method: 'PATCH', token: f.masterToken, body: { niche: 'pet' } });
    const ana = await api('/customers', { method: 'POST', body: { name: 'Ana Lima', phone: '85988887777' } }, 201);
    const thor = await api('/customers/' + ana.id + '/pets', { method: 'POST', body: { name: 'Thor' } }, 201);
    // Banho 09:00 + tosa 10:00 no mesmo cadastro.
    const a = await api('/appointments', { method: 'POST', body: { customer_id: ana.id, pet_id: thor.id, column_key: 'banho', date: local(0), time: '09:00', services: [{ name: 'Banho', price_cents: 5000 }],
      also: { column_key: 'tosa', time: '10:00', duration_min: 60, services: [{ name: 'Tosa na tesoura', price_cents: 7000 }] } } }, 201);
    assert.equal((await request('/appointments', { method: 'POST', body: { customer_id: ana.id, column_key: 'banho', date: local(0), time: '09:00', also: { column_key: 'banho', time: '10:00' } } })).status, 400);
    let day = await api('/appointments?from=' + local(0));
    assert.equal(day.length, 2); assert.ok(a.group_id); assert.deepEqual(day.map(x => [x.column_key, x.time, x.group_id === a.group_id]), [['banho', '09:00', true], ['tosa', '10:00', true]]);
    // Chegou (um pedido): os dois ficam ligados ao mesmo pedido.
    const proc = await api('/processes', { method: 'POST', body: { name: 'Banho', steps: ['Banho', 'Pronto'] } }, 201);
    const o = await api('/orders', { method: 'POST', body: { customer_id: ana.id, process_id: proc.id, details: { item_type: 'pet', pet_name: 'Thor' } } }, 201);
    await api(`/appointments/${a.id}/checkin`, { method: 'POST', body: { order_id: o.id } });
    day = await api('/appointments?from=' + local(0));
    assert.deepEqual(day.map(x => [x.status, x.order_id]), [['arrived', o.id], ['arrived', o.id]]);

    // Ofertas: cadastro, foto, pedido no link de agendamento e durante o atendimento.
    const of1 = await api('/link-offers', { method: 'POST', body: { title: 'Petisco natural', description: 'Bifinho de frango', price_cents: 500, show_booking: true, show_live: true } }, 201);
    const of2 = await api('/link-offers', { method: 'POST', body: { title: 'Tag NFC', price_cents: 3500, show_booking: true, show_live: false } }, 201);
    const png = Buffer.from('89504E470D0A1A0A0000000D4948445200000001000000010806000000', 'hex').toString('base64');
    const ph = await api(`/link-offers/${of1.id}/photo`, { method: 'PUT', body: { mime_type: 'image/png', base64: png } }); assert.ok(ph.photo);
    assert.equal((await fetch(base + ph.photo)).status, 200);
    assert.equal((await request('/link-offers', { token: f.foreignToken })).data.length, 0);
    const st = await api('/agenda/settings'); const slug = st.slug;
    await api('/agenda/settings', { method: 'PATCH', body: { columns: st.columns, open: '08:00', close: '18:00', slot: 30, closed_weekdays: [], default_duration: 60,
      online: { enabled: true, columns: ['banho', 'tosa', 'vet'], capacity: 2, notice_hours: 0, days: 7, auto: true } } });
    const pub = await (await fetch(base + '/api/public/agenda/' + slug)).json();
    assert.deepEqual(pub.offers.map(x => x.title), ['Petisco natural', 'Tag NFC']);
    // Página do link: título e prévia do WhatsApp com o nome da loja; logo pelo mesmo endereço.
    const png1 = Buffer.from('89504E470D0A1A0A0000000D4948445200000001000000010806000000', 'hex').toString('base64');
    await api('/store/logo', { method: 'PUT', body: { mime_type: 'image/png', base64: png1 } });
    const html = await (await fetch(base + '/agendar/' + slug)).text();
    assert.match(html, /<meta property="og:title" content="Agende na /); assert.match(html, /og:image" content="http[^"]+\/api\/public\/store-logo\//);
    assert.equal((await (await fetch(base + '/api/public/agenda/' + slug)).json()).store.logo_url, '/api/public/store-logo/' + f.tenant);
    const d = local(2);
    const r = await (await fetch(base + '/api/public/agenda/' + slug + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bia', phone: '85977776666', pet_name: 'Mel', column_key: 'banho', date: d, time: '09:00', offers: [{ id: of1.id, qty: 2 }, { id: of2.id }], also: [{ column_key: 'tosa' }, { column_key: 'vet' }] }) })).json();
    assert.equal(r.ok, true); assert.deepEqual(r.also.map(x => [x.column_key, x.time]), [['tosa', '10:00'], ['vet', '11:00']]);
    const mel = (await api('/appointments?from=' + d));
    assert.equal(mel.length, 3); assert.equal(mel[0].group_id, mel[1].group_id); assert.equal(mel[2].group_id, mel[0].group_id);
    assert.deepEqual(mel[0].services.map(x => [x.name, x.price_cents]), [['Petisco natural (2x)', 1000], ['Tag NFC', 3500]]);
    // Acompanhamento ao vivo: só ofertas "ao vivo"; pedir soma a quantidade; painel lança ou recusa.
    const token = new URL(o.tracking_url).pathname.split('/').pop();
    const live = await (await fetch(base + `/api/public/orders/${token}/offers`)).json();
    assert.equal(live.open, true); assert.deepEqual(live.offers.map(x => x.title), ['Petisco natural']);
    const ask = body => fetch(base + `/api/public/orders/${token}/offers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await ask({ offer_id: of1.id })).status, 201); assert.equal((await ask({ offer_id: of1.id })).status, 201);
    assert.equal((await ask({ offer_id: of2.id })).status, 404);
    let pend = await api('/offer-requests'); assert.equal(pend.length, 1); assert.equal(pend[0].qty, 2); assert.equal(pend[0].pet_name, 'Thor');
    await api(`/offer-requests/${pend[0].id}/status`, { method: 'POST', body: { status: 'added' } });
    assert.equal((await api('/offer-requests')).length, 0);
    assert.equal((await (await fetch(base + `/api/public/orders/${token}/offers`)).json()).asked[0].status, 'added');
  } finally { await f.cleanup(); }
});
