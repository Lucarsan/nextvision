import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';

// Aba "Caixas" (Audace, 01/12/2026): supervisor corrige qualquer caixa (aberto ou fechado, de qualquer dia),
// o esperado é recalculado com a conta do fechamento e o dono vê cada alteração até marcar como vista.
test('rede: correções nos caixas pela supervisão, com registro para o dono', { skip }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, request, tenant, foreignTenant, masterToken, foreignToken, db } = f;
    const net = await api('/master/networks', { method: 'POST', token: masterToken, body: { name: 'Audace Joias', slug: 'aud-cx', hostname: 'aud-cx.example.test' } }, 201);
    await api(`/master/tenants/${tenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Grand Shopping' } });
    await api(`/master/tenants/${foreignTenant}/network`, { method: 'PATCH', token: masterToken, body: { network_id: net.id, unit_label: 'Benfica' } });
    for (const t of [tenant, foreignTenant]) await api('/master/tenants/' + t, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });
    const people = `/master/networks/${net.id}/people`;
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Gabriel', email: 'g@aud-cx.test', function: 'dono', password: 'senha-do-gabriel-123', pin: '1234' } }, 201);
    await api(people, { method: 'POST', token: masterToken, body: { name: 'Dani', email: 'd@aud-cx.test', function: 'supervisor', unit_ids: [tenant], password: 'senha-da-dani-1234', pin: '5555' } }, 201);
    const login = async (email, password) => (await request('/auth/login', { method: 'POST', token: null, body: { email, password } })).data.token;
    const dono = await login('g@aud-cx.test', 'senha-do-gabriel-123'), sup = await login('d@aud-cx.test', 'senha-da-dani-1234');

    // Caixa do dia: abertura 100,00; venda 50,00 em dinheiro (era Pix); venda 30,00 no Pix; sangria 20,00. Fechado errado com 0,00.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 10000 } }, 201);
    const s1 = await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 5000, payment_method: 'cash' } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 3000, payment_method: 'pix' } }, 201);
    const sg = await api('/store/cash/movements', { method: 'POST', body: { kind: 'withdrawal', amount_cents: 2000, note: 'depósito no banco' } }, 201);
    const closed = await api('/store/cash/close', { method: 'POST', body: { counted_cash_cents: 0 } });
    const sid = closed.session.id, sale1 = s1.id || s1.sale?.id;
    assert.equal(closed.summary.expected_cash_cents, 13000);

    let list = await api('/network/cash/sessions', { token: sup });
    let row = list.sessions.find(s => s.id === sid);
    assert.equal(row.unit, 'Grand Shopping'); assert.equal(row.difference_cents, -13000); assert.equal(row.corrections, 0);

    // Conferência com a Stone: cobranças do pinpad no período do caixa (aprovada, estornada; recusada não entra).
    await db.query(`INSERT INTO tef_transactions(tenant_id,mode,method,amount_cents,status,auth_code,provider_tx,brand_name,card_mask,created_at)
      SELECT $1,'production',m,v,st,'AUT'||v,'ATK'||v,'VISA DEBITO','407267*********2998',cs.opened_at
      FROM cash_sessions cs, (VALUES ('debit',7000,'approved'),('credit',1300,'reversed'),('credit',999,'declined')) x(m,v,st) WHERE cs.id=$2`, [tenant, sid]);
    list = await api('/network/cash/sessions', { token: sup });
    row = list.sessions.find(s => s.id === sid);
    assert.equal(row.stone_count, 1); assert.equal(row.stone_cents, 7000);
    const st = (await api(`/network/cash/sessions/${sid}`, { token: sup })).stone;
    assert.deepEqual(st.map(t => [t.method, t.amount_cents, t.status, t.auth_code, t.sale_number]).sort((a, b) => b[1] - a[1]), [['debit', 7000, 'approved', 'AUT7000', null], ['credit', 1300, 'reversed', 'AUT1300', null]]);
    await db.query(`DELETE FROM tef_transactions WHERE tenant_id=$1`, [tenant]);

    // Motivo obrigatório; valor contado só em caixa fechado.
    assert.equal((await request(`/network/cash/sessions/${sid}/fix`, { method: 'POST', token: sup, body: { counted_cash_cents: 13000 } })).status, 400);
    await api(`/network/cash/sessions/${sid}/fix`, { method: 'POST', token: sup, body: { counted_cash_cents: 13000, reason: 'Fechou digitando zero; contei 130,00' } });
    let d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.counted_cash_cents, 13000); assert.equal(d.session.difference_cents, 0);
    assert.equal(d.history.length, 1); assert.equal(d.history[0].action, 'counted'); assert.equal(d.history[0].old_value, 'R$ 0,00'); assert.equal(d.history[0].by_name, 'Dani');

    // Venda lançada em dinheiro que era Pix: o esperado do caixa fechado cai 50,00.
    await api(`/network/cash/sales/${sale1}/payment`, { method: 'POST', token: sup, body: { payment_method: 'pix', reason: 'Cliente pagou no Pix' } });
    d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.expected_cash_cents, 8000); assert.equal(d.session.difference_cents, 5000);
    // Dividida: 20,00 em dinheiro + 30,00 no Pix (soma tem que bater).
    assert.equal((await request(`/network/cash/sales/${sale1}/payment`, { method: 'POST', token: sup, body: { payments: [{ method: 'cash', amount_cents: 2000 }, { method: 'pix', amount_cents: 2000 }], reason: 'dividido' } })).status, 400);
    await api(`/network/cash/sales/${sale1}/payment`, { method: 'POST', token: sup, body: { payments: [{ method: 'cash', amount_cents: 2000 }, { method: 'pix', amount_cents: 3000 }], reason: 'Parte em dinheiro, parte no Pix' } });
    const sale = (await db.query('SELECT payment_method, payments FROM sales WHERE id=$1', [sale1])).rows[0];
    assert.equal(sale.payment_method, 'mixed'); assert.deepEqual(sale.payments.map(p => [p.method, p.amount_cents]), [['cash', 2000], ['pix', 3000]]);
    d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.expected_cash_cents, 10000);

    // Suprimento de ajuste, sangria com valor errado e sangria cancelada.
    await api(`/network/cash/sessions/${sid}/movements`, { method: 'POST', token: sup, body: { kind: 'deposit', amount_cents: 1000, note: 'troco trazido', reason: 'Suprimento não lançado' } });
    await api(`/network/cash/movements/${sg.id}/fix`, { method: 'POST', token: sup, body: { amount_cents: 1500, reason: 'Sangria foi de 15,00' } });
    d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.expected_cash_cents, 10000 + 1000 + 500);
    assert.ok(d.movements.find(m => m.kind === 'deposit').by_supervision);
    await api(`/network/cash/movements/${sg.id}/fix`, { method: 'POST', token: sup, body: { cancel: true, reason: 'Sangria lançada em dobro' } });
    assert.equal((await request(`/network/cash/movements/${sg.id}/fix`, { method: 'POST', token: sup, body: { cancel: true, reason: 'de novo' } })).status, 409);
    d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.expected_cash_cents, 13000);
    // O esperado guardado é o mesmo que o relatório do caixa (conta do fechamento) calcula.
    const rep = await api(`/store/cash/sessions/${sid}/report`);
    assert.equal(rep.summary.expected_cash_cents, d.session.expected_cash_cents);
    assert.equal((await db.query('SELECT expected_cash_cents FROM cash_sessions WHERE id=$1', [sid])).rows[0].expected_cash_cents, 13000);

    // Abertura errada.
    await api(`/network/cash/sessions/${sid}/fix`, { method: 'POST', token: sup, body: { opening_cents: 9000, reason: 'Abriu com 90,00' } });
    d = await api(`/network/cash/sessions/${sid}`, { token: sup });
    assert.equal(d.session.expected_cash_cents, 12000); assert.equal(d.history.length, 7);
    assert.deepEqual(d.history.map(h => h.action).reverse(), ['counted', 'sale_payment', 'sale_payment', 'add_movement', 'edit_movement', 'cancel_movement', 'opening']);
    assert.equal(d.history[0].expected_before_cents, 13000); assert.equal(d.history[0].expected_after_cents, 12000);

    // Caixa que ficou aberto: a supervisão fecha com o valor contado.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 12000 } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 4000, payment_method: 'cash' } }, 201);
    list = await api('/network/cash/sessions', { token: sup });
    const open = list.sessions.find(s => s.status === 'open');
    assert.equal(open.expected_cash_cents, 16000);
    assert.equal((await request(`/network/cash/sessions/${open.id}/fix`, { method: 'POST', token: sup, body: { counted_cash_cents: 1, reason: 'teste' } })).status, 409);
    const cl = await api(`/network/cash/sessions/${open.id}/close`, { method: 'POST', token: sup, body: { counted_cash_cents: 15000, reason: 'Ficou aberto desde sábado' } });
    assert.equal(cl.difference_cents, -1000);
    const cs = (await db.query('SELECT status, closed_by_supervision, close_note FROM cash_sessions WHERE id=$1', [open.id])).rows[0];
    assert.equal(cs.status, 'closed'); assert.ok(cs.closed_by_supervision); assert.match(cs.close_note, /Fechado pela supervisão \(Dani\): Ficou aberto/);
    assert.equal((await request(`/network/cash/sessions/${open.id}/close`, { method: 'POST', token: sup, body: { counted_cash_cents: 1, reason: 'de novo' } })).status, 409);
    // A unidade abre o caixa de novo normalmente.
    await api('/store/cash/open', { method: 'POST', body: { opening_cents: 15000 } }, 201);

    // Correção de venda pelo Painel da loja também entra no registro.
    const s3 = await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 700, payment_method: 'cash' } }, 201);
    await api(`/network/sales/${s3.id || s3.sale?.id}/correct`, { method: 'POST', token: sup, body: { payment_method: 'debit', reason: 'Foi no débito' } });

    // Supervisor não mexe em unidade que não acompanha.
    await api('/store/cash/open', { method: 'POST', token: foreignToken, body: { opening_cents: 0 } }, 201);
    const other = (await db.query("SELECT id FROM cash_sessions WHERE tenant_id=$1 AND status='open'", [foreignTenant])).rows[0].id;
    assert.equal((await request(`/network/cash/sessions/${other}`, { token: sup })).status, 404);
    assert.equal((await request(`/network/cash/sessions/${other}/close`, { method: 'POST', token: sup, body: { counted_cash_cents: 0, reason: 'fora' } })).status, 404);
    assert.ok(!(await api('/network/cash/sessions', { token: sup })).sessions.some(s => s.id === other));
    assert.ok((await api('/network/cash/sessions', { token: dono })).sessions.some(s => s.id === other));

    // Dono: vê tudo, com alerta até marcar como visto; a correção do próprio dono já nasce vista.
    let cor = await api('/network/cash/corrections', { token: dono });
    assert.equal(cor.unseen, 9); assert.ok(cor.can_mark_seen); assert.equal(cor.items[0].unit, 'Grand Shopping');
    assert.ok(cor.items.every(i => i.by_name === 'Dani'));
    let ov = await api('/network/overview', { token: dono });
    assert.deepEqual(ov.alerts.cash_corrections.map(x => [x.unit, x.n]), [['Grand Shopping', 9]]);
    assert.deepEqual((await api('/network/overview', { token: sup })).alerts.cash_corrections, []);
    assert.equal((await request('/network/cash/corrections/seen', { method: 'POST', token: sup, body: {} })).status, 403);
    await api(`/network/cash/sessions/${other}/fix`, { method: 'POST', token: dono, body: { opening_cents: 500, reason: 'Abertura de Benfica' } });
    cor = await api('/network/cash/corrections', { token: dono });
    assert.equal(cor.unseen, 9);
    assert.equal((await api('/network/cash/corrections/seen', { method: 'POST', token: dono, body: {} })).marked, 9);
    ov = await api('/network/overview', { token: dono });
    assert.deepEqual(ov.alerts.cash_corrections, []);
    cor = await api('/network/cash/corrections', { token: dono });
    assert.equal(cor.unseen, 0); assert.equal(cor.items.length, 10, 'as vistas continuam no histórico do período');
  } finally { await f.cleanup(); }
});
