// Aba "Caixas" do painel da rede (Audace, 01/12/2026): supervisor (ou dono) corrige qualquer caixa das unidades dele,
// aberto ou fechado, de qualquer dia:
// - valor de abertura e valor contado no fechamento (caixa fechado errado);
// - fechar pela supervisão um caixa que ficou aberto (com o valor contado);
// - adicionar sangria ou suprimento de ajuste, mudar o valor ou cancelar um lançamento;
// - forma de pagamento de uma venda (inclusive dividida em duas ou mais formas).
// O dinheiro esperado do caixa fechado é recalculado com a mesma conta do fechamento (cashSummaryFor).
// Toda alteração exige motivo e fica em cash_corrections (antes → depois e efeito no esperado);
// o dono da rede vê tudo nos Relatórios e no "Precisa de atenção" até marcar como visto.
import { z } from 'zod';
import { cashSummaryFor, payParts } from './store-sales.js';

const TZ = 'America/Fortaleza';
const METHODS = ['cash', 'pix', 'debit', 'credit', 'other'];
const METHOD_PT = { cash: 'dinheiro', pix: 'Pix', debit: 'débito', credit: 'crédito', other: 'outros' };
const KIND_PT = { withdrawal: 'sangria', deposit: 'suprimento', expense: 'saída' };
const money = c => 'R$ ' + (Number(c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = z.number().int().min(0).max(100000000);
const reason = z.string().trim().min(3, 'Escreva o motivo da correção').max(300);
const dayRe = /^\d{4}-\d{2}-\d{2}$/;
export const payLabel = parts => parts.length === 1 ? METHOD_PT[parts[0].method] || parts[0].method
  : parts.map(p => (METHOD_PT[p.method] || p.method) + ' ' + money(p.amount_cents)).join(' + ');

// Registro de uma correção no caixa (usado também pela correção de venda do Painel da loja).
export async function recordCashCorrection(c, { tenantId, sessionId, action, saleId = null, movementId = null, oldValue = null, newValue = null, before = null, after = null, reason: why, user }) {
  const owner = user.network_access !== 'supervisor';
  await c.query(`INSERT INTO cash_corrections(tenant_id,session_id,action,sale_id,movement_id,old_value,new_value,expected_before_cents,expected_after_cents,reason,created_by,seen_at,seen_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,${owner ? 'now(),$11' : 'NULL,NULL'})`,
  [tenantId, sessionId, action, saleId, movementId, oldValue, newValue, before, after, why, user.id]);
}

// Recalcula o dinheiro esperado de um caixa já fechado (caixa aberto é sempre calculado na hora).
export async function refreshClosedExpected(c, tenantId, sessionId) {
  const s = (await c.query('SELECT status, expected_cash_cents FROM cash_sessions WHERE id=$1', [sessionId])).rows[0];
  const now = (await cashSummaryFor(tenantId, sessionId, c)).expected_cash_cents;
  if (s?.status === 'closed' && s.expected_cash_cents !== now) await c.query('UPDATE cash_sessions SET expected_cash_cents=$2 WHERE id=$1', [sessionId, now]);
  return now;
}

export function registerCashCorrections(app, { q, db, auth, roles, route, bad, valid, audit, uuid }) {
  const network = [auth, roles('network')];
  const scope = req => req.user.network_access === 'supervisor' ? (req.user.network_unit_ids || []) : null;
  const inScope = (req, tenantId) => req.user.network_access !== 'supervisor' || (req.user.network_unit_ids || []).includes(tenantId);

  // Abre uma transação com o caixa travado (e conferido: da rede e das unidades do supervisor).
  async function withSession(req, res, sessionId, fn) {
    if (!uuid.safeParse(sessionId).success) return bad(res, 400, 'Caixa inválido');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const s = (await c.query(`SELECT cs.*, t.network_id FROM cash_sessions cs JOIN tenants t ON t.id=cs.tenant_id WHERE cs.id=$1 FOR UPDATE OF cs`, [sessionId])).rows[0];
      if (!s || s.network_id !== req.user.network_id || !inScope(req, s.tenant_id)) { await c.query('ROLLBACK'); return bad(res, 404, 'Caixa não encontrado'); }
      const before = s.status === 'closed' ? s.expected_cash_cents : (await cashSummaryFor(s.tenant_id, s.id, c)).expected_cash_cents;
      const fail = async (status, msg) => { await c.query('ROLLBACK'); bad(res, status, msg); return 'failed'; };
      const out = await fn(c, s, before, fail);
      if (out === 'failed') return;
      await c.query('COMMIT');
      await audit(req, 'correct', 'cash_session', s.id, s.tenant_id).catch(() => {});
      res.json({ ok: true, ...(out || {}) });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const log = (c, s, req, fields) => recordCashCorrection(c, { tenantId: s.tenant_id, sessionId: s.id, user: req.user, ...fields });

  // ---- Lista de caixas (período pela data de abertura; caixa ainda aberto sempre aparece) ----
  app.get('/api/network/cash/sessions', ...network, route(async (req, res) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const to = dayRe.test(req.query.to || '') ? req.query.to : today;
    const from = dayRe.test(req.query.from || '') ? req.query.from : new Date(Date.parse(to + 'T12:00:00Z') - 13 * 86400000).toISOString().slice(0, 10);
    const unit = uuid.safeParse(req.query.unit).success ? req.query.unit : null;
    if (unit && !inScope(req, unit)) return bad(res, 404, 'Unidade não encontrada');
    const r = await q(`SELECT cs.id, cs.tenant_id, coalesce(t.unit_label,t.name) unit, cs.status, cs.opened_at, cs.closed_at, cs.opening_cents, cs.expected_cash_cents, cs.counted_cash_cents,
        cs.close_note, cs.closed_by_supervision, ob.name opened_by, cb.name closed_by, cs.reviewed_at IS NOT NULL reviewed,
        (SELECT count(*)::int FROM sales x WHERE x.session_id=cs.id AND x.canceled_at IS NULL) sales_count,
        (SELECT count(*)::int FROM cash_corrections k WHERE k.session_id=cs.id) corrections,
        stone.count stone_count, stone.cents stone_cents
      FROM cash_sessions cs
      LEFT JOIN LATERAL (SELECT count(*)::int count, coalesce(sum(x.amount_cents),0)::int cents FROM tef_transactions x
        WHERE x.tenant_id=cs.tenant_id AND x.status='approved' AND x.created_at >= cs.opened_at AND (cs.closed_at IS NULL OR x.created_at <= cs.closed_at)) stone ON true JOIN tenants t ON t.id=cs.tenant_id LEFT JOIN users ob ON ob.id=cs.opened_by LEFT JOIN users cb ON cb.id=cs.closed_by
      WHERE t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id=ANY($2)) AND ($3::uuid IS NULL OR t.id=$3)
        AND (cs.status='open' OR ((cs.opened_at AT TIME ZONE $6)::date BETWEEN $4::date AND $5::date))
      ORDER BY cs.status='open' DESC, cs.opened_at DESC LIMIT 400`, [req.user.network_id, scope(req), unit, from, to, TZ]);
    // Caixa aberto: esperado calculado agora.
    for (const s of r.rows) if (s.status === 'open') s.expected_cash_cents = (await cashSummaryFor(s.tenant_id, s.id, { query: q })).expected_cash_cents;
    res.set('Cache-Control', 'no-store').json({ from, to, sessions: r.rows.map(s => ({ ...s, difference_cents: s.status === 'closed' && s.counted_cash_cents != null ? s.counted_cash_cents - s.expected_cash_cents : null })) });
  }));

  // ---- Um caixa: resumo, vendas, lançamentos e histórico de alterações ----
  app.get('/api/network/cash/sessions/:id', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Caixa inválido');
    const s = (await q(`SELECT cs.*, t.network_id, coalesce(t.unit_label,t.name) unit, ob.name opened_by_name, cb.name closed_by_name, rv.name reviewed_by_name
      FROM cash_sessions cs JOIN tenants t ON t.id=cs.tenant_id LEFT JOIN users ob ON ob.id=cs.opened_by LEFT JOIN users cb ON cb.id=cs.closed_by LEFT JOIN users rv ON rv.id=cs.reviewed_by WHERE cs.id=$1`, [req.params.id])).rows[0];
    if (!s || s.network_id !== req.user.network_id || !inScope(req, s.tenant_id)) return bad(res, 404, 'Caixa não encontrado');
    const summary = await cashSummaryFor(s.tenant_id, s.id, { query: q });
    const sales = (await q(`SELECT x.id, x.sale_number, x.created_at, x.total_cents, x.payment_method, x.payments, x.change_cashback_cents, x.canceled_at, x.cancel_reason,
        x.offline_payment, x.offline_auth, (x.tef IS NOT NULL AND CASE jsonb_typeof(x.tef) WHEN 'array' THEN jsonb_array_length(x.tef) > 0 WHEN 'object' THEN true ELSE false END) stone,
        coalesce(sl.name, u.name) seller, x.customer_id, c.name customer,
        (SELECT f.status FROM fiscal_documents f WHERE f.sale_id=x.id ORDER BY f.created_at DESC LIMIT 1) fiscal_status
      FROM sales x LEFT JOIN users sl ON sl.id=x.seller_id LEFT JOIN users u ON u.id=x.created_by LEFT JOIN customers c ON c.id=x.customer_id
      WHERE x.session_id=$1 ORDER BY x.created_at DESC`, [s.id])).rows;
    const movements = (await q(`SELECT m.id, m.kind, m.method, m.category, m.amount_cents, m.note, m.created_at, m.canceled_at, m.cancel_reason, m.by_supervision,
        coalesce(pu.name, u.name) by_name, uc.name canceled_by_name
      FROM cash_movements m LEFT JOIN users u ON u.id=m.created_by LEFT JOIN users pu ON pu.id=m.performed_by LEFT JOIN users uc ON uc.id=m.canceled_by
      WHERE m.session_id=$1 ORDER BY m.created_at DESC`, [s.id])).rows;
    const history = (await q(`SELECT k.id, k.action, k.old_value, k.new_value, k.expected_before_cents, k.expected_after_cents, k.reason, k.created_at, u.name by_name, x.sale_number
      FROM cash_corrections k JOIN users u ON u.id=k.created_by LEFT JOIN sales x ON x.id=k.sale_id WHERE k.session_id=$1 ORDER BY k.created_at DESC`, [s.id])).rows;
    // Cobranças no pinpad Stone (TEF) no período do caixa, para conferir com o app da Stone no fim do dia.
    // Só as que mexem em dinheiro: aprovadas, estornadas e sem resposta (recusadas/erros não entram).
    const stone = (await q(`SELECT x.id, x.created_at, x.mode, x.method, x.amount_cents, x.installments, x.status, x.auth_code, x.provider_tx, x.e2e_id, x.brand_name, x.card_mask,
        x.stone_code, x.reversed_at, x.resolved_note, v.sale_number, v.canceled_at sale_canceled_at
      FROM tef_transactions x LEFT JOIN sales v ON v.id=x.sale_id
      WHERE x.tenant_id=$1 AND x.status IN ('approved','reversed','pending','unknown')
        AND ((x.created_at >= $2 AND ($3::timestamptz IS NULL OR x.created_at <= $3)) OR v.session_id=$4)
      ORDER BY x.created_at`, [s.tenant_id, s.opened_at, s.closed_at, s.id])).rows;
    const expected = s.status === 'closed' ? s.expected_cash_cents : summary.expected_cash_cents;
    res.set('Cache-Control', 'no-store').json({
      session: { id: s.id, tenant_id: s.tenant_id, unit: s.unit, status: s.status, opened_at: s.opened_at, closed_at: s.closed_at, opened_by: s.opened_by_name, closed_by: s.closed_by_name,
        opening_cents: s.opening_cents, expected_cash_cents: expected, counted_cash_cents: s.counted_cash_cents, difference_cents: s.status === 'closed' && s.counted_cash_cents != null ? s.counted_cash_cents - expected : null,
        close_note: s.close_note, closed_by_supervision: s.closed_by_supervision, reviewed_at: s.reviewed_at, reviewed_by: s.reviewed_by_name, review_note: s.review_note },
      summary: { opening_cents: summary.opening_cents, cash_sales_cents: summary.by_method.cash?.total_cents || 0, change_cashback_cents: summary.change_cashback_cents,
        deposits_cents: summary.deposits_cents, withdrawals_cents: summary.withdrawals_cents, cash_expenses_cents: summary.expenses_by_method.cash?.total_cents || 0,
        by_method: Object.fromEntries(METHODS.map(m => [m, summary.by_method[m]?.total_cents || 0])), sales_count: summary.sales_count, sales_total_cents: summary.sales_total_cents },
      sales: sales.map(x => ({ ...x, parts: payParts(x) })), movements, history, stone
    });
  }));

  // ---- Abertura e valor contado ----
  app.post('/api/network/cash/sessions/:id/fix', ...network, route(async (req, res) => {
    const v = valid(z.object({ opening_cents: cents.optional(), counted_cash_cents: cents.optional(), reason }).strict()
      .refine(x => x.opening_cents != null || x.counted_cash_cents != null, 'Nada para corrigir'), req, res); if (!v) return;
    await withSession(req, res, req.params.id, async (c, s, before, fail) => {
      let changed = false;
      if (v.counted_cash_cents != null && s.status !== 'closed') return fail(409, 'O caixa ainda está aberto: para informar o valor contado, feche o caixa');
      if (v.opening_cents != null && v.opening_cents !== s.opening_cents) {
        await c.query('UPDATE cash_sessions SET opening_cents=$2 WHERE id=$1', [s.id, v.opening_cents]);
        const after = await refreshClosedExpected(c, s.tenant_id, s.id);
        await log(c, s, req, { action: 'opening', oldValue: money(s.opening_cents), newValue: money(v.opening_cents), before, after, reason: v.reason });
        before = after; changed = true;
      }
      if (v.counted_cash_cents != null && v.counted_cash_cents !== s.counted_cash_cents) {
        await c.query('UPDATE cash_sessions SET counted_cash_cents=$2 WHERE id=$1', [s.id, v.counted_cash_cents]);
        const after = await refreshClosedExpected(c, s.tenant_id, s.id);
        await log(c, s, req, { action: 'counted', oldValue: s.counted_cash_cents == null ? null : money(s.counted_cash_cents), newValue: money(v.counted_cash_cents), before, after, reason: v.reason });
        changed = true;
      }
      if (!changed) return fail(400, 'Os valores são os mesmos de antes');
    });
  }));

  // ---- Fechar pela supervisão um caixa que ficou aberto ----
  app.post('/api/network/cash/sessions/:id/close', ...network, route(async (req, res) => {
    const v = valid(z.object({ counted_cash_cents: cents, reason }).strict(), req, res); if (!v) return;
    await withSession(req, res, req.params.id, async (c, s, before, fail) => {
      if (s.status !== 'open') return fail(409, 'Este caixa já está fechado');
      const me = (await c.query('SELECT name FROM users WHERE id=$1', [req.user.id])).rows[0]?.name || 'supervisão';
      await c.query(`UPDATE cash_sessions SET status='closed', closed_at=now(), closed_by=$2, expected_cash_cents=$3, counted_cash_cents=$4, close_note=$5, closed_by_supervision=true WHERE id=$1`,
        [s.id, req.user.id, before, v.counted_cash_cents, ('Fechado pela supervisão (' + me + '): ' + v.reason).slice(0, 400)]);
      await log(c, s, req, { action: 'close', oldValue: 'aberto', newValue: 'fechado · contado ' + money(v.counted_cash_cents) + ' · esperado ' + money(before), before, after: before, reason: v.reason });
      return { difference_cents: v.counted_cash_cents - before };
    });
  }));

  // ---- Sangria ou suprimento de ajuste (em dinheiro) ----
  app.post('/api/network/cash/sessions/:id/movements', ...network, route(async (req, res) => {
    const v = valid(z.object({ kind: z.enum(['withdrawal', 'deposit']), amount_cents: cents.min(1), note: z.string().trim().max(150).default(''), reason }).strict(), req, res); if (!v) return;
    await withSession(req, res, req.params.id, async (c, s, before) => {
      const m = (await c.query(`INSERT INTO cash_movements(tenant_id,session_id,kind,method,amount_cents,note,created_by,performed_by,by_supervision)
        VALUES($1,$2,$3,'cash',$4,$5,$6,$6,true) RETURNING id`, [s.tenant_id, s.id, v.kind, v.amount_cents, (v.note || v.reason).slice(0, 200), req.user.id])).rows[0];
      const after = await refreshClosedExpected(c, s.tenant_id, s.id);
      await log(c, s, req, { action: 'add_movement', movementId: m.id, oldValue: null, newValue: KIND_PT[v.kind] + ' de ' + money(v.amount_cents), before, after, reason: v.reason });
      return { movement_id: m.id, expected_cash_cents: after };
    });
  }));

  // ---- Mudar o valor ou cancelar um lançamento (sangria, suprimento ou saída) ----
  app.post('/api/network/cash/movements/:id/fix', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Lançamento inválido');
    const v = valid(z.object({ amount_cents: cents.min(1).optional(), cancel: z.literal(true).optional(), reason }).strict()
      .refine(x => !!x.cancel !== (x.amount_cents != null), 'Escolha mudar o valor ou cancelar'), req, res); if (!v) return;
    const m = (await q('SELECT session_id FROM cash_movements WHERE id=$1', [req.params.id])).rows[0];
    if (!m) return bad(res, 404, 'Lançamento não encontrado');
    await withSession(req, res, m.session_id, async (c, s, before, fail) => {
      const mv = (await c.query('SELECT * FROM cash_movements WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (mv.canceled_at) return fail(409, 'Este lançamento já foi cancelado');
      const what = KIND_PT[mv.kind] + (mv.kind === 'expense' && mv.method !== 'cash' ? ' (' + METHOD_PT[mv.method] + ')' : '');
      if (v.cancel) await c.query('UPDATE cash_movements SET canceled_at=now(), canceled_by=$2, cancel_reason=$3 WHERE id=$1', [mv.id, req.user.id, ('Supervisão: ' + v.reason).slice(0, 200)]);
      else {
        if (v.amount_cents === mv.amount_cents) return fail(400, 'O valor é o mesmo de antes');
        await c.query('UPDATE cash_movements SET amount_cents=$2 WHERE id=$1', [mv.id, v.amount_cents]);
      }
      const after = await refreshClosedExpected(c, s.tenant_id, s.id);
      await log(c, s, req, { action: v.cancel ? 'cancel_movement' : 'edit_movement', movementId: mv.id, oldValue: what + ' de ' + money(mv.amount_cents),
        newValue: v.cancel ? 'cancelada' : what + ' de ' + money(v.amount_cents), before, after, reason: v.reason });
      return { expected_cash_cents: after };
    });
  }));

  // ---- Forma de pagamento de uma venda (uma forma ou dividida) ----
  app.post('/api/network/cash/sales/:id/payment', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({
      payment_method: z.enum(METHODS).optional(),
      payments: z.array(z.object({ method: z.enum(METHODS), amount_cents: cents.min(1) }).strict()).min(2).max(6).optional(),
      reason
    }).strict().refine(x => !x.payment_method !== !x.payments, 'Escolha a forma de pagamento'), req, res); if (!v) return;
    const x0 = (await q('SELECT session_id FROM sales WHERE id=$1', [req.params.id])).rows[0];
    if (!x0) return bad(res, 404, 'Venda não encontrada');
    await withSession(req, res, x0.session_id, async (c, s, before, fail) => {
      const x = (await c.query('SELECT * FROM sales WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (x.canceled_at) return fail(409, 'Venda cancelada não entra no caixa');
      let parts = v.payments ? v.payments.map(p => ({ method: p.method, amount_cents: p.amount_cents })) : [{ method: v.payment_method, amount_cents: x.total_cents }];
      // Junta formas repetidas (ex.: dinheiro + dinheiro).
      const merged = new Map(); for (const p of parts) merged.set(p.method, (merged.get(p.method) || 0) + p.amount_cents);
      parts = [...merged].map(([method, amount_cents]) => ({ method, amount_cents }));
      const paid = parts.reduce((a, p) => a + p.amount_cents, 0);
      if (paid !== x.total_cents) return fail(400, `As formas somam ${money(paid)}, mas a venda é de ${money(x.total_cents)}`);
      const oldParts = payParts(x);
      const same = oldParts.length === parts.length && parts.every(p => oldParts.some(o => o.method === p.method && Number(o.amount_cents) === p.amount_cents));
      if (same) return fail(400, 'A forma de pagamento é a mesma de antes');
      if (x.change_cashback_cents > 0 && !parts.some(p => p.method === 'cash')) return fail(409, 'Esta venda deixou troco no cashback: ela precisa ter uma parte em dinheiro');
      if ((await c.query("SELECT 1 FROM fiscal_documents WHERE sale_id=$1 AND status IN ('authorized','processing','contingency')", [x.id])).rowCount)
        return fail(409, 'O cupom fiscal desta venda já saiu com a forma de pagamento: cancele e refaça a venda');
      // Parcelas do crédito ficam (só faz sentido em crédito).
      const keepInst = oldParts.find(o => o.method === 'credit')?.installments || (x.payment_method === 'credit' ? x.installments : null);
      const newPayments = parts.length > 1 ? parts.map(p => p.method === 'credit' && keepInst > 1 ? { ...p, installments: keepInst } : p) : null;
      await c.query(`UPDATE sales SET payment_method=$2, payments=$3, installments=CASE WHEN $4 THEN installments ELSE 1 END WHERE id=$1`,
        [x.id, parts.length > 1 ? 'mixed' : parts[0].method, newPayments ? JSON.stringify(newPayments) : null, parts.some(p => p.method === 'credit')]);
      const oldLabel = payLabel(oldParts), newLabel = payLabel(parts);
      await c.query('INSERT INTO sale_corrections(sale_id,tenant_id,field,old_value,new_value,reason,corrected_by) VALUES($1,$2,$3,$4,$5,$6,$7)', [x.id, x.tenant_id, 'payment_method', oldLabel, newLabel, v.reason, req.user.id]);
      const after = await refreshClosedExpected(c, s.tenant_id, s.id);
      await log(c, s, req, { action: 'sale_payment', saleId: x.id, oldValue: 'venda nº ' + x.sale_number + ': ' + oldLabel, newValue: newLabel, before, after, reason: v.reason });
      return { expected_cash_cents: after };
    });
  }));

  // ---- Alterações nos caixas (dono vê todas; supervisor, as das unidades dele) ----
  app.get('/api/network/cash/corrections', ...network, route(async (req, res) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const to = dayRe.test(req.query.to || '') ? req.query.to : today;
    const from = dayRe.test(req.query.from || '') ? req.query.from : new Date(Date.parse(to + 'T12:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
    const unit = uuid.safeParse(req.query.unit).success ? req.query.unit : null;
    const r = await q(`SELECT k.id, k.action, k.old_value, k.new_value, k.expected_before_cents, k.expected_after_cents, k.reason, k.created_at, k.seen_at,
        u.name by_name, u.network_access by_access, coalesce(t.unit_label,t.name) unit, k.session_id, cs.opened_at session_opened_at, cs.status session_status, x.sale_number
      FROM cash_corrections k JOIN tenants t ON t.id=k.tenant_id JOIN users u ON u.id=k.created_by JOIN cash_sessions cs ON cs.id=k.session_id LEFT JOIN sales x ON x.id=k.sale_id
      WHERE t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id=ANY($2)) AND ($3::uuid IS NULL OR t.id=$3)
        AND (k.seen_at IS NULL OR (k.created_at AT TIME ZONE $6)::date BETWEEN $4::date AND $5::date)
      ORDER BY k.created_at DESC LIMIT 500`, [req.user.network_id, scope(req), unit, from, to, TZ]);
    res.set('Cache-Control', 'no-store').json({ from, to, can_mark_seen: req.user.network_access !== 'supervisor', unseen: r.rows.filter(x => !x.seen_at).length, items: r.rows });
  }));
  app.post('/api/network/cash/corrections/seen', ...network, route(async (req, res) => {
    if (req.user.network_access === 'supervisor') return bad(res, 403, 'Só o dono da rede marca como visto');
    const v = valid(z.object({ ids: z.array(uuid).max(500).optional() }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE cash_corrections k SET seen_at=now(), seen_by=$2 FROM tenants t
      WHERE t.id=k.tenant_id AND t.network_id=$1 AND k.seen_at IS NULL AND ($3::uuid[] IS NULL OR k.id=ANY($3)) RETURNING k.id`, [req.user.network_id, req.user.id, v.ids || null]);
    res.json({ marked: r.rowCount });
  }));
}

// Alerta do "Precisa de atenção" (só para o dono): alterações nos caixas ainda não vistas.
export async function unseenCashCorrections(q, networkId) {
  return (await q(`SELECT coalesce(t.unit_label,t.name) unit, count(*)::int n, max(k.created_at) last_at
    FROM cash_corrections k JOIN tenants t ON t.id=k.tenant_id WHERE t.network_id=$1 AND k.seen_at IS NULL GROUP BY 1 ORDER BY 1`, [networkId])).rows;
}
