import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

const skip = !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Geração Imports (02/12/2026): o caixa que ficou aberto fecha sozinho todo dia no horário da loja (19h).
test('caixa: fechamento automático diário só na loja configurada', { skip, timeout: 90000 }, async () => {
  const f = await createStoreFixture({ env: { AUTO_CLOSE_INTERVAL_MS: '300' } });
  try {
    const { api, tenant, foreignTenant, masterToken, foreignToken, db } = f;
    for (const t of [tenant, foreignTenant]) await api('/master/tenants/' + t, { method: 'PATCH', token: masterToken, body: { sales_enabled: true } });

    // Caixa aberto de manhã: troco 100,00 + venda 50,00 em dinheiro + Pix 30,00 − sangria 20,00 → esperado 130,00.
    const s = await api('/store/cash/open', { method: 'POST', body: { opening_cents: 10000 } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 5000, payment_method: 'cash' } }, 201);
    await api('/store/sales', { method: 'POST', body: { anonymous: true, total_cents: 3000, payment_method: 'pix' } }, 201);
    await api('/store/cash/movements', { method: 'POST', body: { kind: 'withdrawal', amount_cents: 2000, note: 'banco' } }, 201);
    const other = await api('/store/cash/open', { method: 'POST', token: foreignToken, body: { opening_cents: 0 } }, 201);
    await db.query(`UPDATE cash_sessions SET opened_at=now()-interval '3 hours' WHERE id IN ($1,$2)`, [s.id, other.id]);

    // Horário ainda não chegou: nada fecha.
    await db.query(`UPDATE tenants SET cash_auto_close_time=((now() AT TIME ZONE 'America/Sao_Paulo') + interval '1 hour')::time WHERE id=$1`, [tenant]);
    await sleep(1500);
    // Se o "daqui a 1 hora" virou o dia, o horário de ontem já passou e o caixa (aberto há 3h) pode fechar; só checa no caso comum.
    const late = (await db.query(`SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::time >= '23:00' x`)).rows[0].x;
    if (!late) assert.equal((await db.query('SELECT status FROM cash_sessions WHERE id=$1', [s.id])).rows[0].status, 'open');

    // Passou do horário: fecha com o esperado calculado e sem valor contado.
    await db.query(`UPDATE tenants SET cash_auto_close_time=((now() AT TIME ZONE 'America/Sao_Paulo') - interval '1 minute')::time WHERE id=$1`, [tenant]);
    let row;
    for (let i = 0; i < 30; i++) { row = (await db.query('SELECT * FROM cash_sessions WHERE id=$1', [s.id])).rows[0]; if (row.status === 'closed') break; await sleep(300); }
    assert.equal(row.status, 'closed');
    assert.equal(row.expected_cash_cents, 13000);
    assert.equal(row.counted_cash_cents, null);
    assert.equal(row.closed_by, null);
    assert.equal(row.closed_automatically, true);
    assert.match(row.close_note, /Fechado automaticamente pelo sistema às \d\d:\d\d/);
    const cash = await api('/store/cash');
    assert.equal(cash.session, null); assert.equal(cash.last_closed.id, s.id);
    const hist = await api('/store/cash/sessions'); assert.equal(hist[0].status, 'closed');
    const rep = await api(`/store/cash/sessions/${s.id}/report`); assert.equal(rep.summary.sales_count, 2);
    assert.equal((await db.query(`SELECT count(*)::int n FROM audit_events WHERE action='auto_close' AND target_id=$1`, [s.id])).rows[0].n, 1);

    // Reabriu depois do horário: continua aberto (só fecha no dia seguinte).
    const again = await api('/store/cash/open', { method: 'POST', body: { opening_cents: 500 } }, 201);
    await sleep(1500);
    assert.equal((await db.query('SELECT status FROM cash_sessions WHERE id=$1', [again.id])).rows[0].status, 'open');

    // Loja sem o fechamento automático: caixa aberto há horas continua aberto.
    assert.equal((await db.query('SELECT status FROM cash_sessions WHERE id=$1', [other.id])).rows[0].status, 'open');
  } finally { await f.cleanup(); }
});
