import { tefForSale } from './tef.js';
// Caixa diário, vendas ligadas a clientes, fidelidade por venda e mensagens do dia.
// - Ligado por loja pela central (tenants.sales_enabled).
// - Cada venda fica num caixa aberto; ao fechar, o sistema calcula o dinheiro esperado.
// - Venda com cliente soma no mesmo cartão fidelidade dos pedidos concluídos.
// - O envio é feito pelo próprio WhatsApp da loja (link wa.me); aqui só registramos
//   quem já recebeu, para a lista do dia mostrar o que falta enviar.
import { codeEq } from './code-match.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { reviewLinkBase } from './review-links.js';
import { registerStockValue } from './stock-value.js';
import { registerStoreAdmin, newPrice } from './store-admin.js';
import { registerStorePerformance } from './store-performance.js';
import { loyaltyBlock, loyaltyUnit } from './loyalty-rules.js';
import { registerServiceOrders } from './service-orders.js';
import { matchParts, partKindFor, fold } from './part-match.js';
import { registerInfinitePay } from './infinitepay.js';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { pinOk, authorizerByPin } from './kiosk.js';
import { loadPolicy, checkDiscountAuth, methodLimit } from './discount-policy.js';
import { cancelSaleFiscal, salesFiscal } from './nfce-cancel.js';
import { issueInBackground } from './nfce-issue.js';
export const KIOSK_MAX_DISCOUNT_PCT = 50;
import { linkedIds, linkLocal, searchNetwork, adopt } from './network-customers.js';
import { newReceiptCode } from './warranty.js';
import { wholesaleForSale, classify, lineDiscount, networkRules } from './wholesale.js';
import { newCustomerSchema, saveNewCustomer, registerKioskCustomers } from './kiosk-customers.js';

const TZ = process.env.STORE_TIMEZONE || 'America/Fortaleza';
const cents = z.number().int().min(0).max(100000000);
// Dia da semana agora no fuso da loja (0=domingo … 6=sábado).
const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export const weekdayNow = (d = new Date()) => WEEKDAY[new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(d)];
const dayField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const phoneDigits = v => String(v || '').replace(/\D/g, '');
const METHOD = z.enum(['cash', 'pix', 'debit', 'credit', 'other']);
// Partes do pagamento de uma venda x (SQL): dividida = cada parte; senão, a forma única com o total.
export const PAY_PARTS = `SELECT x.payment_method method,x.total_cents::bigint amount WHERE x.payments IS NULL
  UNION ALL SELECT e->>'method',(e->>'amount_cents')::bigint FROM jsonb_array_elements(x.payments) e`;
// O mesmo em JS, para uma venda já lida.
export const payParts = x => Array.isArray(x.payments) && x.payments.length ? x.payments : [{ method: x.payment_method, amount_cents: x.total_cents }];

// Resumo do caixa (dinheiro esperado = abertura + dinheiro das vendas + troco no cashback + suprimentos − sangrias − saídas em dinheiro).
// Fora do registro para a aba "Caixas" da rede recalcular com a mesma conta do fechamento.
export async function cashSummaryFor(tenant, sessionId, client) {
  // Venda com pagamento dividido entra em cada forma com a sua parte (e conta 1 venda em cada forma).
  const totals = await client.query(`SELECT p.method payment_method,count(*)::int n,coalesce(sum(p.amount),0)::bigint total
    FROM sales x CROSS JOIN LATERAL (${PAY_PARTS}) p WHERE x.session_id=$1 AND x.tenant_id=$2 AND x.canceled_at IS NULL GROUP BY p.method`, [sessionId, tenant]);
  const nSales = (await client.query('SELECT count(*)::int n FROM sales WHERE session_id=$1 AND tenant_id=$2 AND canceled_at IS NULL', [sessionId, tenant])).rows[0].n;
  const moves = await client.query(`SELECT kind,method,count(*)::int n,coalesce(sum(amount_cents),0)::bigint total FROM cash_movements
    WHERE session_id=$1 AND tenant_id=$2 AND canceled_at IS NULL GROUP BY kind,method`, [sessionId, tenant]);
  const s = await client.query('SELECT opening_cents FROM cash_sessions WHERE id=$1', [sessionId]);
  const cb = (await client.query(`SELECT coalesce(sum(cashback_used_cents),0)::bigint used,coalesce(sum(cashback_earned_cents),0)::bigint earned,coalesce(sum(change_cashback_cents),0)::bigint change
    FROM sales WHERE session_id=$1 AND tenant_id=$2 AND canceled_at IS NULL`, [sessionId, tenant])).rows[0];
  // Troco deixado no cashback: o dinheiro entregue a mais ficou na gaveta.
  const changeCb = Number(cb.change);
  // Custos: preço de custo das mercadorias e peças vendidas (e brindes) — o que vai precisar ser reposto.
  const cost = (await client.query(`SELECT coalesce(sum(coalesce(i.unit_cost_cents*i.quantity,0)+coalesce(i.ride_cost_cents,0)),0)::bigint cost,count(*) FILTER (WHERE i.unit_cost_cents IS NULL AND (i.product_id IS NOT NULL OR NOT i.service))::int unknown
    FROM sale_items i JOIN sales x ON x.id=i.sale_id WHERE x.session_id=$1 AND x.tenant_id=$2 AND x.canceled_at IS NULL`, [sessionId, tenant])).rows[0];
  const by = Object.fromEntries(totals.rows.map(r => [r.payment_method, { count: r.n, total_cents: Number(r.total) }]));
  const sum = kind => moves.rows.filter(r => r.kind === kind).reduce((a, r) => a + Number(r.total), 0);
  const expensesBy = Object.fromEntries(moves.rows.filter(r => r.kind === 'expense').map(r => [r.method, { count: r.n, total_cents: Number(r.total) }]));
  const opening = s.rows[0]?.opening_cents || 0;
  const salesTotal = totals.rows.reduce((a, r) => a + Number(r.total), 0);
  const expenses = sum('expense');
  return {
    by_method: by,
    sales_count: nSales,
    sales_total_cents: salesTotal,
    expenses_by_method: expensesBy,
    expenses_count: moves.rows.filter(r => r.kind === 'expense').reduce((a, r) => a + r.n, 0),
    expenses_total_cents: expenses,
    balance_cents: salesTotal - expenses,
    costs_cents: Number(cost.cost), costs_unknown_items: cost.unknown, net_cents: salesTotal - Number(cost.cost) - expenses,
    opening_cents: opening, deposits_cents: sum('deposit'), withdrawals_cents: sum('withdrawal'),
    cashback_used_cents: Number(cb.used), cashback_earned_cents: Number(cb.earned), change_cashback_cents: changeCb,
    expected_cash_cents: opening + (by.cash?.total_cents || 0) + changeCb + sum('deposit') - sum('withdrawal') - (expensesBy.cash?.total_cents || 0)
  };
}

export function registerStoreSales(app, { q, db, auth, roles, route, bad, valid, audit, uuid, orderDetails, createLiveOrder, savePetFromOrder }) {
  const tid = req => req.user.tenant_id;
  const staff = [auth, roles('owner', 'operator')];
  const enabled = route(async (req, res, next) => {
    const r = await q('SELECT sales_enabled FROM tenants WHERE id=$1', [tid(req)]);
    if (!r.rows[0]?.sales_enabled) return bad(res, 403, 'Caixa e mensagens não estão habilitados para esta loja');
    next();
  });
  const guard = [...staff, enabled];
  const owner = [auth, roles('owner'), enabled];
  registerStockValue(app, { q, route, bad, valid, audit, guard, tid });
  registerStorePerformance(app, { q, route, bad, valid, audit, guard, owner, tid, uuid });
  const { adminOnly } = registerStoreAdmin(app, { q, db, route, bad, valid, audit, guard, tid, uuid });
  registerServiceOrders(app, { q, db, route, bad, valid, audit, guard, owner, tid, uuid });
  registerKioskCustomers(app, { q, db, route, bad, valid, audit, staff, network: [auth, roles('network')], tid, uuid, cashbackFor: (...a) => cashbackFor(...a) });
  // Operador novato (access_level 'basic') não cancela venda, não lança saídas/sangria/suprimento,
  // não fecha o caixa e não dá desconto nem muda preço.
  const fullOnly = (req, res, next) => req.user.access_level === 'basic' ? bad(res, 403, 'Seu acesso (operador novato) não permite esta ação. Peça a um operador livre ou ao dono.') : next();
  const full = [...guard, fullOnly];

  // Progresso do cartão: compras ainda não usadas em prêmio, meta e prêmio atuais.
  const progressSql = `SELECT c.id customer_id,
      (SELECT count(*)::int FROM loyalty_checkins l WHERE l.tenant_id=c.tenant_id AND l.customer_id=c.id AND l.redemption_id IS NULL) checkins,
      t.loyalty_enabled,t.loyalty_target,t.loyalty_reward
    FROM customers c JOIN tenants t ON t.id=c.tenant_id WHERE c.tenant_id=$1 AND c.id=ANY($2::uuid[])`;
  const shape = p => p && ({
    enabled: p.loyalty_enabled, checkins: p.checkins, target: p.loyalty_target, reward: p.loyalty_reward,
    remaining: Math.max(0, p.loyalty_target - p.checkins), complete: p.loyalty_enabled && p.checkins >= p.loyalty_target
  });
  async function progressFor(tenant, ids, client = { query: q }) {
    if (!ids.length) return new Map();
    const r = await client.query(progressSql, [tenant, ids]);
    return new Map(r.rows.map(p => [p.customer_id, shape(p)]));
  }

  // ---------- Cashback ----------
  // Saldo = lotes não estornados, com sobra e ainda dentro da validade (último dia válido = expires_on, no fuso da loja).
  // Datas saem como texto 'AAAA-MM-DD' para não mudarem de dia ao virar JSON.
  // Saldo de cashback e crédito de troca ficam na mesma tabela (cashback_lots), separados por kind.
  const CB_ACTIVE = `kind='cashback' AND reversed_at IS NULL AND cleared_at IS NULL AND remaining_cents>0 AND expires_on>=(now() AT TIME ZONE '${TZ.replace(/'/g, '')}')::date`;
  const CR_ACTIVE = `kind='credit' AND reversed_at IS NULL AND cleared_at IS NULL AND remaining_cents>0 AND expires_on>=(now() AT TIME ZONE '${TZ.replace(/'/g, '')}')::date`;
  const CB_CONFIG = 'cashback_enabled,cashback_percent,cashback_max_use_percent,cashback_valid_days,cashback_min_sale_cents,cashback_rules,cashback_reminder_message,cashback_off_weekdays';
  const cbShape = r => ({ balance_cents: r?.balance_cents || 0, next_expires_on: r?.next_on || null, next_expiring_cents: r?.next_cents || 0 });
  async function cashbackFor(tenant, ids, client = { query: q }) {
    if (!ids.length) return new Map();
    // Loja de rede: o saldo soma os lotes das fichas ligadas da mesma cliente nas outras unidades.
    const linked = await linkedIds(client, tenant, ids);
    const all = [...new Set([...linked.values()].flat())];
    const owner = new Map(); for (const [id, list] of linked) for (const x of list) owner.set(x, id);
    const r = await client.query(`SELECT customer_id,remaining_cents,to_char(expires_on,'YYYY-MM-DD') expires_on FROM cashback_lots WHERE customer_id=ANY($1::uuid[]) AND ${CB_ACTIVE}`, [all]);
    const agg = new Map();
    for (const l of r.rows) { const id = owner.get(l.customer_id); const a = agg.get(id) || { balance: 0, lots: [] }; a.balance += l.remaining_cents; a.lots.push(l); agg.set(id, a); }
    const by = new Map([...agg].map(([id, a]) => {
      const nextOn = a.lots.reduce((m, l) => (!m || l.expires_on < m ? l.expires_on : m), null);
      return [id, { balance_cents: a.balance, next_on: nextOn, next_cents: a.lots.filter(l => l.expires_on === nextOn).reduce((x, l) => x + l.remaining_cents, 0) }];
    }));
    // Crédito de troca (separado): vai junto no mesmo objeto, em credit_cents / credit_expires_on.
    const cr = await client.query(`SELECT customer_id,sum(remaining_cents)::int s,to_char(min(expires_on),'YYYY-MM-DD') e FROM cashback_lots WHERE customer_id=ANY($1::uuid[]) AND ${CR_ACTIVE} GROUP BY customer_id`, [all]);
    const crBy = new Map(); for (const l of cr.rows) { const id = owner.get(l.customer_id); const a = crBy.get(id) || { s: 0, e: null }; a.s += l.s; a.e = !a.e || l.e < a.e ? l.e : a.e; crBy.set(id, a); }
    return new Map(ids.map(id => [id, { ...cbShape(by.get(id)), credit_cents: crBy.get(id)?.s || 0, credit_expires_on: crBy.get(id)?.e || null }]));
  }
  // Percentual guardado como numeric(5,2): calcula em centésimos de ponto para não errar por arredondamento de ponto flutuante.
  const cbEarn = (paid, percent) => Math.floor(paid * Math.round(Number(percent) * 100) / 10000);
  const cbAllowed = (total, balance, maxPercent) => Math.max(0, Math.min(balance, Math.floor(total * maxPercent / 100), total - 1));
  const money = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
  // Distribui um abatimento entre os itens, proporcional ao valor de cada um, sem deixar item negativo.
  function spread(items, amount) {
    const base = items.reduce((a, x) => a + x.total_cents, 0); let left = amount;
    if (!amount || !base) return;
    items.forEach((x, i) => { const cut = Math.min(left, x.total_cents, i === items.length - 1 ? left : Math.round(amount * x.total_cents / base)); x.total_cents -= cut; left -= cut; });
    for (const x of items) { if (!left) break; const cut = Math.min(left, x.total_cents); x.total_cents -= cut; left -= cut; }
  }

  const cashSummary = (tenant, sessionId, client = { query: q }) => cashSummaryFor(tenant, sessionId, client);

  async function sessionDetail(tenant, sessionId) {
    const sales = await q(`SELECT x.id,x.sale_number,x.total_cents,x.cashback_used_cents,x.cashback_earned_cents,x.payment_method,x.payments,x.description,x.created_at,x.canceled_at,x.cancel_reason,
        x.customer_id,c.name customer_name,c.phone customer_phone,x.receipt_code,o.order_number,u.name created_by_name,uc.name canceled_by_name,COALESCE(sl.name,u.name) seller_name,
        COALESCE((SELECT json_agg(json_build_object('name',i.name || COALESCE(' ' || i.variant_name,''),'barcode',i.barcode,'quantity',i.quantity,'unit_price_cents',i.unit_price_cents,'total_cents',i.total_cents,
            'service',i.service,'gift',i.gift,'device_model',i.device_model,'supplier_name',i.supplier_name,'unit_cost_cents',i.unit_cost_cents,'ride_cost_cents',i.ride_cost_cents,'warranty_days',i.warranty_days) ORDER BY i.position)
          FROM sale_items i WHERE i.sale_id=x.id),'[]'::json) items
      FROM sales x LEFT JOIN customers c ON c.id=x.customer_id LEFT JOIN orders o ON o.id=x.order_id JOIN users u ON u.id=x.created_by LEFT JOIN users uc ON uc.id=x.canceled_by LEFT JOIN users sl ON sl.id=x.seller_id
      WHERE x.session_id=$1 AND x.tenant_id=$2 ORDER BY x.created_at DESC,x.sale_number DESC`, [sessionId, tenant]);
    const moves = await q(`SELECT m.id,m.kind,m.method,m.category,m.amount_cents,m.note,m.created_at,m.canceled_at,m.cancel_reason,u.name created_by_name,uc.name canceled_by_name
      FROM cash_movements m JOIN users u ON u.id=m.created_by LEFT JOIN users uc ON uc.id=m.canceled_by
      WHERE m.session_id=$1 AND m.tenant_id=$2 ORDER BY m.created_at DESC`, [sessionId, tenant]);
    // Vendas por vendedor (sem as canceladas).
    const bySeller = new Map();
    for (const x of sales.rows) if (!x.canceled_at) { const k = x.seller_name || '—'; const v = bySeller.get(k) || { name: k, count: 0, total_cents: 0 }; v.count++; v.total_cents += x.total_cents; bySeller.set(k, v); }
    const summary = await cashSummary(tenant, sessionId);
    summary.by_seller = [...bySeller.values()].sort((a, b) => b.total_cents - a.total_cents);
    return { sales: sales.rows, movements: moves.rows, summary };
  }

  // ---------- Configuração ----------
  app.get('/api/store/sales/config', ...staff, route(async (req, res) => {
    const r = await q(`SELECT sales_enabled,google_review_url,loyalty_enabled,loyalty_target,loyalty_reward,loyalty_rules,
      loyalty_min_sale_cents,status_message,offer_message,name,slug,niche,ride_cost_enabled,fiscal_enabled,fiscal_env,${CB_CONFIG} FROM tenants WHERE id=$1`, [tid(req)]);
    const t = r.rows[0] || {};
    if (!t.sales_enabled) return res.json({ enabled: false });
    const { sales_enabled, ...rest } = t;
    const loyalty_unit = await loyaltyUnit({ query: q }, tid(req));
    const wholesale_rules = await networkRules(q, tid(req));
    const discount_policy = await loadPolicy({ query: q }, tid(req));
    res.json({ enabled: true, wholesale_rules, discount_policy, infinitepay: await infinitePayOn(tid(req)), timezone: TZ, today_weekday: weekdayNow(), role: req.user.role, access_level: req.user.access_level, admin_free: !!req.user.admin_free, ...rest, loyalty_unit, cashback_percent: Number(rest.cashback_percent), review_link_base: reviewLinkBase() });
  }));
  // Cashback: só o dono liga e define as regras (percentual, validade, limite de uso por compra, valor mínimo).
  app.patch('/api/store/sales/cashback', ...owner, route(async (req, res) => {
    const v = valid(z.object({
      cashback_enabled: z.boolean().optional(),
      cashback_percent: z.number().gt(0).max(50).multipleOf(0.01).optional(),
      cashback_max_use_percent: z.number().int().min(1).max(100).optional(),
      cashback_valid_days: z.number().int().min(7).max(730).optional(),
      cashback_min_sale_cents: cents.optional(),
      cashback_rules: z.string().trim().max(400).optional(),
      cashback_reminder_message: z.string().trim().max(1000).optional(),
      // Dias da semana sem cashback (0=domingo … 6=sábado): nenhuma venda desses dias gera cashback.
      cashback_off_weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional()
    }).strict(), req, res); if (!v) return;
    if (v.cashback_off_weekdays) v.cashback_off_weekdays = [...new Set(v.cashback_off_weekdays)].sort();
    const keys = Object.keys(v); if (!keys.length) return bad(res, 400, 'Nada para salvar');
    const r = await q(`UPDATE tenants SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING ${CB_CONFIG}`, [...keys.map(k => v[k]), tid(req)]);
    await audit(req, 'update', 'cashback_settings', tid(req));
    res.json({ ...r.rows[0], cashback_percent: Number(r.rows[0].cashback_percent) });
  }));
  app.patch('/api/store/sales/config', ...owner, route(async (req, res) => {
    const v = valid(z.object({
      google_review_url: z.union([z.literal(''), z.string().trim().url().startsWith('https://').max(500)]).optional(),
      loyalty_rules: z.string().trim().max(600).optional(),
      loyalty_min_sale_cents: cents.optional(),
      status_message: z.string().trim().max(1000).optional(),
      offer_message: z.string().trim().max(1000).optional()
    }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE tenants SET google_review_url=CASE WHEN $1::text IS NULL THEN google_review_url ELSE NULLIF($1,'') END,
      loyalty_rules=COALESCE($2,loyalty_rules),loyalty_min_sale_cents=COALESCE($3,loyalty_min_sale_cents),
      status_message=COALESCE($4,status_message),offer_message=COALESCE($5,offer_message)
      WHERE id=$6 RETURNING google_review_url,loyalty_rules,loyalty_min_sale_cents,status_message,offer_message`,
      [v.google_review_url ?? null, v.loyalty_rules ?? null, v.loyalty_min_sale_cents ?? null, v.status_message ?? null, v.offer_message ?? null, tid(req)]);
    await audit(req, 'update', 'sales_settings', tid(req)); res.json(r.rows[0]);
  }));

  // ---------- Caixa ----------
  app.get('/api/store/cash', ...guard, route(async (req, res) => {
    const open = await q(`SELECT s.*,u.name opened_by_name FROM cash_sessions s JOIN users u ON u.id=s.opened_by WHERE s.tenant_id=$1 AND s.status='open'`, [tid(req)]);
    const last = await q(`SELECT s.id,s.opened_at,s.closed_at,s.opening_cents,s.expected_cash_cents,s.counted_cash_cents,s.close_note,u.name closed_by_name
      FROM cash_sessions s LEFT JOIN users u ON u.id=s.closed_by WHERE s.tenant_id=$1 AND s.status='closed' ORDER BY s.closed_at DESC LIMIT 1`, [tid(req)]);
    res.set('Cache-Control', 'no-store');
    if (!open.rowCount) return res.json({ session: null, last_closed: last.rows[0] || null });
    const s = open.rows[0];
    res.json({ session: s, ...(await sessionDetail(tid(req), s.id)), last_closed: last.rows[0] || null });
  }));

  app.post('/api/store/cash/open', ...guard, route(async (req, res) => {
    const v = valid(z.object({ opening_cents: cents.default(0), seller_id: uuid.optional(), seller_pin: z.string().regex(/^\d{4}$/).optional() }).strict(), req, res); if (!v) return;
    // Quiosque: quem abre o caixa confirma com o próprio PIN e fica registrado como responsável pela abertura.
    let openerId = req.user.id;
    if (req.user.kiosk) {
      const who = v.seller_id ? (await q("SELECT id FROM users WHERE id=$1 AND (tenant_id = $2 OR (login_kind = 'pin' AND $2 = ANY(network_unit_ids))) AND active", [v.seller_id, tid(req)])).rows[0] : null;
      if (!who || !(await pinOk({ query: q }, bcrypt, who.id, v.seller_pin))) return bad(res, 401, 'PIN incorreto');
      openerId = who.id;
    }
    try {
      const r = await q(`INSERT INTO cash_sessions(tenant_id,opening_cents,opened_by) VALUES($1,$2,$3) RETURNING *`, [tid(req), v.opening_cents, openerId]);
      await audit(req, 'open', 'cash_session', r.rows[0].id); res.status(201).json(r.rows[0]);
    } catch (e) { if (e.code === '23505') return bad(res, 409, 'O caixa já está aberto'); throw e; }
  }));

  app.post('/api/store/cash/movements', ...full, route(async (req, res) => {
    const v = valid(z.object({
      kind: z.enum(['withdrawal', 'deposit', 'expense']), amount_cents: cents.min(1),
      method: z.enum(['cash', 'pix', 'debit', 'credit', 'other']).default('cash'),
      category: z.string().trim().max(60).default(''), note: z.string().trim().max(200).default(''),
      seller_id: uuid.optional(), seller_pin: z.string().regex(/^\d{4}$/).optional()
    }).strict(), req, res); if (!v) return;
    if (v.kind !== 'expense' && v.method !== 'cash') return bad(res, 400, 'Sangria e suprimento são sempre em dinheiro');
    // Quiosque: sangria e saídas registradas com o PIN de quem fez. Sangria sempre com o motivo.
    let performedBy = req.user.id;
    if (req.user.kiosk) {
      if (v.kind === 'withdrawal' && v.note.length < 3) return bad(res, 400, 'Informe o motivo da sangria');
      const who = v.seller_id ? (await q("SELECT id,name FROM users WHERE id=$1 AND (tenant_id = $2 OR (login_kind = 'pin' AND $2 = ANY(network_unit_ids))) AND active",[v.seller_id, tid(req)])).rows[0] : null;
      if (!who || !(await pinOk({ query: q }, bcrypt, who.id, v.seller_pin))) return bad(res, 401, 'PIN incorreto');
      v.note = ((v.note ? v.note + ' · ' : '') + 'por ' + who.name).slice(0, 200);
      performedBy = who.id;
    }
    delete v.seller_id; delete v.seller_pin;
    if (v.kind === 'expense' && !v.note && !v.category) return bad(res, 400, 'Informe a categoria ou a descrição da saída');
    const r = await q(`INSERT INTO cash_movements(tenant_id,session_id,kind,method,category,amount_cents,note,created_by,performed_by)
      SELECT $1,s.id,$2,$3,$4,$5,$6,$7,$8 FROM cash_sessions s WHERE s.tenant_id=$1 AND s.status='open' RETURNING *`,
      [tid(req), v.kind, v.method, v.category, v.amount_cents, v.note, req.user.id, performedBy]);
    if (!r.rowCount) return bad(res, 409, 'Abra o caixa primeiro');
    await audit(req, v.kind, 'cash_movement', r.rows[0].id); res.status(201).json(r.rows[0]);
  }));

  app.post('/api/store/cash/movements/:id/cancel', ...full, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Lançamento inválido');
    const v = valid(z.object({ reason: z.string().trim().min(3).max(200) }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE cash_movements m SET canceled_at=now(),canceled_by=$1,cancel_reason=$2 FROM cash_sessions s
      WHERE m.id=$3 AND m.tenant_id=$4 AND m.canceled_at IS NULL AND s.id=m.session_id AND s.status='open' RETURNING m.id`, [req.user.id, v.reason, req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 409, 'Só é possível cancelar lançamentos do caixa aberto');
    await audit(req, 'cancel', 'cash_movement', req.params.id); res.json({ canceled: true });
  }));

  // Relatório do caixa (aberto ou fechado) para impressão.
  app.get('/api/store/cash/sessions/:id/report', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Caixa inválido');
    const s = await q(`SELECT s.*,uo.name opened_by_name,uc.name closed_by_name,t.name store_name,t.city,t.state
      FROM cash_sessions s JOIN users uo ON uo.id=s.opened_by LEFT JOIN users uc ON uc.id=s.closed_by JOIN tenants t ON t.id=s.tenant_id
      WHERE s.id=$1 AND s.tenant_id=$2`, [req.params.id, tid(req)]);
    if (!s.rowCount) return bad(res, 404, 'Caixa não encontrado');
    res.set('Cache-Control', 'no-store');
    res.json({ session: s.rows[0], ...(await sessionDetail(tid(req), req.params.id)), generated_at: new Date().toISOString(), timezone: TZ });
  }));

  // Quiosque: vendas e lançamentos do caixa aberto, sem custo das peças (para cancelar e conferir).
  // Vendas de outro dia lançadas na unidade (últimas 100), para conferir, imprimir ou cancelar.
  app.get('/api/store/sales/backdated', ...guard, route(async (req, res) => {
    const r = await q(`SELECT x.id, x.sale_number, x.total_cents, x.discount_cents, x.surcharge_cents, x.shipping_cents, x.wholesale_cnpj, x.wholesale_name, x.payment_method, x.installments, x.canceled_at, x.cancel_reason,
        to_char(x.created_at AT TIME ZONE $2, 'YYYY-MM-DD') sold_on, x.backdated_at, sl.name seller_name, x.customer_id, c.name customer_name, bu.name backdated_by_name,
        coalesce((SELECT sum(i.quantity) FROM sale_items i WHERE i.sale_id = x.id), 0)::int pieces
      FROM sales x LEFT JOIN users sl ON sl.id = x.seller_id LEFT JOIN customers c ON c.id = x.customer_id LEFT JOIN users bu ON bu.id = x.backdated_by
      WHERE x.tenant_id = $1 AND x.backdated_at IS NOT NULL ORDER BY x.backdated_at DESC LIMIT 100`, [tid(req), TZ]);
    res.set('Cache-Control', 'no-store').json({ items: r.rows });
  }));
  app.get('/api/store/kiosk/cash-today', ...guard, route(async (req, res) => {
    const s = (await q("SELECT id,opened_at,opening_cents FROM cash_sessions WHERE tenant_id=$1 AND status='open'", [tid(req)])).rows[0];
    if (!s) return res.json({ session: null, sales: [], movements: [] });
    const d = await sessionDetail(tid(req), s.id);
    const sales = d.sales.map(x => ({ id: x.id, sale_number: x.sale_number, total_cents: x.total_cents, payment_method: x.payment_method, created_at: x.created_at, canceled_at: x.canceled_at,
      cancel_reason: x.cancel_reason, customer_id: x.customer_id, customer_name: x.customer_name, customer_phone: x.customer_phone || null, receipt_code: x.receipt_code || null, seller_name: x.seller_name, items: (x.items || []).map(i => ({ name: i.name, barcode: i.barcode, quantity: i.quantity, total_cents: i.total_cents })) }));
    const off = (await q('SELECT id,offline_auth FROM sales WHERE session_id=$1 AND offline_payment', [s.id])).rows;
    const offMap = new Map(off.map(o => [o.id, o]));
    const fis = await salesFiscal(q, sales.map(x => x.id));
    res.set('Cache-Control', 'no-store').json({ session: s, now: new Date().toISOString(), sales: sales.map(x => ({ ...x, offline_payment: offMap.has(x.id), offline_auth: offMap.get(x.id)?.offline_auth || null, nfce: fis.get(x.id) || null })),
      movements: d.movements.map(m => ({ id: m.id, kind: m.kind, amount_cents: m.amount_cents, note: m.note, category: m.category, created_at: m.created_at, canceled_at: m.canceled_at })),
      expected_cash_cents: d.summary.expected_cash_cents });
  }));

  app.post('/api/store/cash/close', ...full, route(async (req, res) => {
    const v = valid(z.object({ counted_cash_cents: cents, note: z.string().trim().max(400).default(''), seller_id: uuid.optional(), seller_pin: z.string().regex(/^\d{4}$/).optional() }).strict(), req, res); if (!v) return;
    let closerId = req.user.id;
    if (req.user.kiosk) {
      const who = v.seller_id ? (await q("SELECT id,name FROM users WHERE id=$1 AND (tenant_id = $2 OR (login_kind = 'pin' AND $2 = ANY(network_unit_ids))) AND active", [v.seller_id, tid(req)])).rows[0] : null;
      if (!who || !(await pinOk({ query: q }, bcrypt, who.id, v.seller_pin))) return bad(res, 401, 'PIN incorreto');
      v.note = ((v.note ? v.note + ' · ' : '') + 'fechado por ' + who.name).slice(0, 400);
      closerId = who.id; // quem digitou o PIN fica como responsável pelo fechamento
    }
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const s = await c.query(`SELECT id FROM cash_sessions WHERE tenant_id=$1 AND status='open' FOR UPDATE`, [tid(req)]);
      if (!s.rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Não há caixa aberto'); }
      const summary = await cashSummary(tid(req), s.rows[0].id, c);
      const r = await c.query(`UPDATE cash_sessions SET status='closed',closed_at=now(),closed_by=$1,expected_cash_cents=$2,counted_cash_cents=$3,close_note=$4
        WHERE id=$5 RETURNING *`, [closerId, summary.expected_cash_cents, v.counted_cash_cents, v.note || null, s.rows[0].id]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'close', 'cash_session', s.rows[0].id]);
      await c.query('COMMIT');
      res.json({ session: r.rows[0], summary, difference_cents: v.counted_cash_cents - summary.expected_cash_cents });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));

  app.get('/api/store/cash/sessions', ...guard, route(async (req, res) => {
    const r = await q(`SELECT s.id,s.status,s.opened_at,s.closed_at,s.opening_cents,s.expected_cash_cents,s.counted_cash_cents,s.close_note,
        uo.name opened_by_name,uc.name closed_by_name,
        (SELECT count(*)::int FROM sales x WHERE x.session_id=s.id AND x.canceled_at IS NULL) sales_count,
        (SELECT coalesce(sum(total_cents),0)::bigint FROM sales x WHERE x.session_id=s.id AND x.canceled_at IS NULL) sales_total_cents,
        (SELECT count(*)::int FROM sales x WHERE x.session_id=s.id AND x.canceled_at IS NULL AND x.customer_id IS NOT NULL) linked_count,
        (SELECT coalesce(sum(amount_cents),0)::bigint FROM cash_movements m WHERE m.session_id=s.id AND m.kind='expense' AND m.canceled_at IS NULL) expenses_total_cents
      FROM cash_sessions s JOIN users uo ON uo.id=s.opened_by LEFT JOIN users uc ON uc.id=s.closed_by
      WHERE s.tenant_id=$1 ORDER BY s.opened_at DESC LIMIT 30`, [tid(req)]);
    res.json(r.rows.map(x => ({ ...x, sales_total_cents: Number(x.sales_total_cents), expenses_total_cents: Number(x.expenses_total_cents) })));
  }));

  // ---------- Clientes (busca rápida no caixa) ----------
  app.get('/api/store/sales/customers', ...guard, route(async (req, res) => {
    const term = String(req.query.q || '').trim().slice(0, 80);
    if (term.length < 2) return res.json([]);
    const digits = phoneDigits(term);
    const r = await q(`SELECT id,name,phone,offers_opt_out FROM customers WHERE tenant_id=$1 AND deleted_at IS NULL AND
        (fp_fold(name) LIKE '%'||fp_fold($2)||'%' OR ($3<>'' AND length($3)>=4 AND regexp_replace(coalesce(phone,''),'\\D','','g') LIKE '%'||$3||'%'))
      ORDER BY (fp_fold(name) LIKE fp_fold($2)||'%') DESC,name LIMIT 12`, [tid(req), term, digits]);
    // Pelo nome do pet: mostra o animal e o tutor (pet shop). Vem depois dos clientes achados pelo nome.
    const pets = await q(`SELECT c.id,c.name,c.phone,c.offers_opt_out,json_build_object('id',p.id,'name',p.name,'breed',p.breed,'size',p.size,'species',p.species) pet
      FROM customer_pets p JOIN customers c ON c.id=p.customer_id AND c.deleted_at IS NULL
      WHERE p.tenant_id=$1 AND p.deleted_at IS NULL AND fp_fold(p.name) LIKE '%'||fp_fold($2)||'%'
      ORDER BY (fp_fold(p.name) LIKE fp_fold($2)||'%') DESC,p.name,c.name LIMIT 12`, [tid(req), term]);
    const cpfHit = digits.length === 11 ? (await q('SELECT id,name,phone,offers_opt_out FROM customers WHERE tenant_id=$1 AND deleted_at IS NULL AND cpf=$2 LIMIT 3', [tid(req), digits])).rows : [];
    const rows = [...cpfHit, ...r.rows, ...pets.rows].filter((x, i, a) => x.pet || a.findIndex(y => y.id === x.id && !y.pet) === i), ids = [...new Set(rows.map(x => x.id))];
    const progress = await progressFor(tid(req), ids);
    const cashback = await cashbackFor(tid(req), ids);
    const local = rows.map(x => ({ ...x, loyalty: progress.get(x.id), cashback: cashback.get(x.id) }));
    // Caixa de loja de rede (?network=1): também mostra clientes cadastradas nas outras unidades.
    const remote = req.query.network === '1' ? (await searchNetwork({ query: q }, tid(req), term, digits)).map(x => ({ ...x, remote: true })) : [];
    res.json([...local, ...remote]);
  }));

  // Traz para esta unidade a cliente achada em outra unidade da rede (cria a ficha local ligada) e devolve como na busca.
  app.post('/api/store/sales/customers/adopt', ...guard, route(async (req, res) => {
    const v = valid(z.object({ id: uuid }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    let id;
    try { await c.query('BEGIN'); id = await adopt(c, tid(req), v.id); await c.query('COMMIT'); }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    if (!id) return bad(res, 404, 'Cliente não encontrada na rede');
    const x = (await q('SELECT id,name,phone,offers_opt_out FROM customers WHERE id=$1', [id])).rows[0];
    res.json({ ...x, loyalty: (await progressFor(tid(req), [id])).get(id), cashback: (await cashbackFor(tid(req), [id])).get(id) });
  }));

  app.get('/api/store/sales/customers/:id', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const c = await q('SELECT id,name,phone,offers_opt_out FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [req.params.id, tid(req)]);
    if (!c.rowCount) return bad(res, 404, 'Cliente não encontrado');
    const orders = await q(`SELECT o.id,o.order_number,o.status,o.created_at,o.process_snapshot->>'name' process,o.details
      FROM orders o WHERE o.tenant_id=$1 AND o.customer_id=$2 AND o.deleted_at IS NULL AND o.created_at>now()-interval '60 days'
      AND NOT EXISTS(SELECT 1 FROM sales s WHERE s.order_id=o.id AND s.canceled_at IS NULL) ORDER BY o.created_at DESC LIMIT 8`, [tid(req), req.params.id]);
    const recent = await q(`SELECT sale_number,total_cents,payment_method,description,created_at FROM sales WHERE tenant_id=$1 AND customer_id=$2 AND canceled_at IS NULL ORDER BY created_at DESC LIMIT 5`, [tid(req), req.params.id]);
    const progress = await progressFor(tid(req), [req.params.id]);
    const cashback = (await cashbackFor(tid(req), [req.params.id])).get(req.params.id);
    const clears = (await q(`SELECT k.amount_cents,k.reason,k.created_at,u.name created_by_name FROM cashback_clears k LEFT JOIN users u ON u.id=k.created_by
      WHERE k.tenant_id=$1 AND k.customer_id=$2 ORDER BY k.created_at DESC LIMIT 5`, [tid(req), req.params.id])).rows;
    res.json({ ...c.rows[0], loyalty: progress.get(req.params.id), cashback, cashback_clears: clears, orders: orders.rows, recent_sales: recent.rows });
  }));
  // Excluir o saldo de cashback do cliente (ex.: gerado numa troca de espécie por Pix). Pede a senha do admin e o motivo.
  // Zera todo o saldo válido; fica registrado (quem, quando, quanto e por quê). O saldo excluído não volta,
  // nem se uma venda que usou parte dele for cancelada depois.
  app.post('/api/store/sales/customers/:id/cashback/clear', ...guard, adminOnly, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const v = valid(z.object({ reason: z.string().trim().min(3, 'Escreva o motivo').max(200) }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('fp-sale:'||$1))", [tid(req)]); // mesma fila das vendas (saldo de cashback)
      if (!(await c.query('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [req.params.id, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 404, 'Cliente não encontrado'); }
      const lots = (await c.query(`SELECT id,remaining_cents FROM cashback_lots WHERE tenant_id=$1 AND customer_id=$2 AND ${CB_ACTIVE} FOR UPDATE`, [tid(req), req.params.id])).rows;
      const amount = lots.reduce((a, l) => a + l.remaining_cents, 0);
      if (!amount) { await c.query('ROLLBACK'); return bad(res, 409, 'Este cliente não tem saldo de cashback para excluir.'); }
      const k = (await c.query('INSERT INTO cashback_clears(tenant_id,customer_id,amount_cents,reason,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,amount_cents,reason,created_at', [tid(req), req.params.id, amount, v.reason, req.user.id])).rows[0];
      await c.query('UPDATE cashback_lots SET cleared_at=now(),clear_id=$1 WHERE id=ANY($2::uuid[])', [k.id, lots.map(l => l.id)]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'cashback_clear', 'customer', req.params.id]);
      await c.query('COMMIT');
      res.json({ cleared_cents: amount, clear: k, cashback: (await cashbackFor(tid(req), [req.params.id])).get(req.params.id) });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));

  // Histórico completo do cliente com a loja: compras, serviços (aparelho, peça, garantia), pagamentos e pedidos.
  // Aberto pela aba Clientes (não depende do caixa estar ligado). Custo e fornecedor só para o dono.
  app.get('/api/store/customers/:id/history', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const c = await q('SELECT id,name,phone,email,address,source,created_at,offers_opt_out FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [req.params.id, tid(req)]);
    if (!c.rowCount) return bad(res, 404, 'Cliente não encontrado');
    const isOwner = req.user.role === 'owner';
    const pets = (await q(`SELECT id,name,species,breed,sex,birth_date,color,weight_kg,size,coat,temperament,neutered,notes FROM customer_pets WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL ORDER BY lower(name)`, [tid(req), req.params.id])).rows;
    const [sales, orders, t] = await Promise.all([
      q(`SELECT x.id,x.sale_number,x.total_cents,x.discount_cents,x.surcharge_cents,x.shipping_cents,x.wholesale_cnpj,x.wholesale_name,x.cashback_used_cents,x.payment_method,x.payments,x.description,x.created_at,x.canceled_at,x.cancel_reason,
          COALESCE(sl.name,u.name) seller_name,o.order_number,
          COALESCE((SELECT json_agg(json_build_object('name',i.name,'variant',i.variant_name,'quantity',i.quantity,'total_cents',i.total_cents,'service',i.service,'gift',i.gift,
            'device_model',i.device_model,'warranty_days',i.warranty_days,
            'warranty_until',CASE WHEN i.warranty_days>0 THEN to_char((x.created_at AT TIME ZONE $3)::date+i.warranty_days,'YYYY-MM-DD') END,
            'supplier_name',CASE WHEN $4 THEN i.supplier_name END,'unit_cost_cents',CASE WHEN $4 THEN i.unit_cost_cents END) ORDER BY i.position) FROM sale_items i WHERE i.sale_id=x.id),'[]'::json) items
        FROM sales x JOIN users u ON u.id=x.created_by LEFT JOIN users sl ON sl.id=x.seller_id LEFT JOIN orders o ON o.id=x.order_id
        WHERE x.tenant_id=$1 AND x.customer_id=$2 ORDER BY x.created_at DESC LIMIT 500`, [tid(req), req.params.id, TZ, isOwner]),
      q(`SELECT o.id,o.order_number,o.status,o.created_at,o.started_at,o.completed_at,o.process_snapshot->>'name' process,o.details
        FROM orders o WHERE o.tenant_id=$1 AND o.customer_id=$2 AND o.deleted_at IS NULL ORDER BY o.created_at DESC LIMIT 300`, [tid(req), req.params.id]),
      q('SELECT sales_enabled FROM tenants WHERE id=$1', [tid(req)])
    ]);
    const ok = sales.rows.filter(x => !x.canceled_at);
    const byMethod = {};
    for (const x of ok) for (const p of payParts(x)) { const m = byMethod[p.method] ||= { count: 0, total_cents: 0 }; m.count++; m.total_cents += p.amount_cents; }
    const today = (await q(`SELECT to_char((now() AT TIME ZONE $1)::date,'YYYY-MM-DD') d`, [TZ])).rows[0].d;
    const warranties = [];
    for (const x of ok) for (const i of x.items) if (i.warranty_until && i.warranty_until >= today) warranties.push({ sale_number: x.sale_number, name: i.name, device_model: i.device_model, until: i.warranty_until });
    const salesOn = !!t.rows[0]?.sales_enabled;
    res.set('Cache-Control', 'no-store');
    res.json({ pets,
      customer: c.rows[0], today,
      totals: { spent_cents: ok.reduce((a, x) => a + x.total_cents, 0), sales: ok.length, services: ok.reduce((a, x) => a + x.items.filter(i => i.service).length, 0),
        orders: orders.rowCount, first_at: [...sales.rows.map(x => x.created_at), ...orders.rows.map(o => o.created_at)].sort()[0] || null,
        last_at: [...sales.rows.map(x => x.created_at), ...orders.rows.map(o => o.created_at)].sort().pop() || null, by_method: byMethod },
      warranties, sales: sales.rows, orders: orders.rows,
      loyalty: salesOn ? (await progressFor(tid(req), [req.params.id])).get(req.params.id) : null,
      cashback: salesOn ? (await cashbackFor(tid(req), [req.params.id])).get(req.params.id) || null : null,
      cashback_clears: salesOn ? (await q(`SELECT k.amount_cents,k.reason,k.created_at,u.name created_by_name FROM cashback_clears k LEFT JOIN users u ON u.id=k.created_by
        WHERE k.tenant_id=$1 AND k.customer_id=$2 ORDER BY k.created_at DESC LIMIT 10`, [tid(req), req.params.id])).rows : []
    });
  }));

  app.patch('/api/store/sales/customers/:id/offers', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const v = valid(z.object({ opt_out: z.boolean() }).strict(), req, res); if (!v) return;
    const r = await q('UPDATE customers SET offers_opt_out=$1 WHERE id=$2 AND tenant_id=$3 RETURNING id,offers_opt_out', [v.opt_out, req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Cliente não encontrado');
    await audit(req, v.opt_out ? 'offers_opt_out' : 'offers_opt_in', 'customer', req.params.id); res.json(r.rows[0]);
  }));

  // Resgate no balcão: usa as compras da meta e registra o prêmio como entregue.
  app.post('/api/store/sales/customers/:id/redeem', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const t = await c.query('SELECT loyalty_enabled,loyalty_target,loyalty_reward FROM tenants WHERE id=$1', [tid(req)]);
      if (!t.rows[0]?.loyalty_enabled) { await c.query('ROLLBACK'); return bad(res, 409, 'A fidelidade está desligada nas Configurações'); }
      const cust = await c.query('SELECT id FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL FOR UPDATE', [req.params.id, tid(req)]);
      if (!cust.rowCount) { await c.query('ROLLBACK'); return bad(res, 404, 'Cliente não encontrado'); }
      const { loyalty_target: target, loyalty_reward: reward } = t.rows[0];
      const eligible = await c.query('SELECT id FROM loyalty_checkins WHERE tenant_id=$1 AND customer_id=$2 AND redemption_id IS NULL ORDER BY created_at,id LIMIT $3', [tid(req), req.params.id, target]);
      if (eligible.rowCount < target) { await c.query('ROLLBACK'); return bad(res, 409, `Faltam ${target - eligible.rowCount} compra(s) para o prêmio`); }
      const codeHash = crypto.createHash('sha256').update('BALCAO-' + crypto.randomUUID()).digest('hex');
      const red = await c.query(`INSERT INTO loyalty_redemptions(tenant_id,customer_id,code_hash,status,target_snapshot,reward_snapshot,redeemed_at,redeemed_by)
        VALUES($1,$2,$3,'redeemed',$4,$5,now(),$6) RETURNING id,redeemed_at`, [tid(req), req.params.id, codeHash, target, reward, req.user.id]);
      await c.query('UPDATE loyalty_checkins SET redemption_id=$1 WHERE id=ANY($2::uuid[])', [red.rows[0].id, eligible.rows.map(x => x.id)]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'loyalty_redeem_counter', 'loyalty_redemption', red.rows[0].id]);
      await c.query('COMMIT');
      const progress = await progressFor(tid(req), [req.params.id]);
      res.status(201).json({ reward, redeemed_at: red.rows[0].redeemed_at, loyalty: progress.get(req.params.id) });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));

  // ---------- Produtos (código de barras) ----------
  // O leitor USB funciona como teclado: digita o código e Enter. O painel procura aqui.
  const productFields = 'id,name,family,barcode,price_cents,cost_cents,stock_qty,generated_barcode,ask_variant,variant_stock,restock_pending,labels_pending,active,updated_at,kind,cashback,restock,supplier_id,device_model,location,counted_at,(SELECT s.name FROM suppliers s WHERE s.id=products.supplier_id) supplier_name,(SELECT a.base_cents FROM price_rule_applied a WHERE a.product_id=products.id) seasonal_base_cents';
  // Fornecedor e modelo de aparelho: acha pelo nome (sem diferenciar maiúsculas) ou cria; cada uso sobe na lista de sugestões.
  const cleanName = v => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const touchName = async (cq, table, tenant, name, use = true) => {
    const n = cleanName(name); if (!n) return null;
    return (await cq(`INSERT INTO ${table}(tenant_id,name,uses,last_used_at) VALUES($1,$2,$3,CASE WHEN $3>0 THEN now() END)
      ON CONFLICT (tenant_id, lower(name)) DO UPDATE SET uses=${table}.uses+$3,last_used_at=CASE WHEN $3>0 THEN now() ELSE ${table}.last_used_at END,active=true RETURNING id,name`, [tenant, n, use ? 1 : 0])).rows[0];
  };
  // Log de estoque: toda mudança grava quantidade, custo (entradas, para o relatório de compras), quem fez e o saldo
  // antes e depois. Chamar DEPOIS de mudar o estoque: o saldo "depois" é lido do produto (ou do modelo).
  // opts.before: saldo anterior quando não dá para calcular (ex.: produto que não controlava estoque); opts.note: observação.
  // Produto com modelos contado no total (variant_stock='total'): o saldo é o do produto, mesmo com o modelo informado.
  const ledger = (cq, tenant, productId, variantId, kind, quantity, unitCost, saleId, userId, opts = {}) => cq(`WITH a AS (SELECT CASE WHEN $3::uuid IS NULL OR (SELECT variant_stock='total' FROM products WHERE id=$2)
      THEN (SELECT stock_qty FROM products WHERE id=$2) ELSE (SELECT stock_qty FROM product_variants WHERE id=$3) END s)
    INSERT INTO stock_movements(tenant_id,product_id,variant_id,kind,quantity,unit_cost_cents,sale_id,created_by,stock_after,stock_before,note)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,a.s,CASE WHEN $9 THEN $10::int ELSE a.s-$5 END,$11 FROM a`,
    [tenant, productId, variantId, kind, quantity, unitCost ?? null, saleId ?? null, userId ?? null, 'before' in opts, opts.before ?? null, opts.note ?? null]);
  // Peça: o "modelo" é o aparelho e o fornecedor vai junto, para a lista de compras.
  const restockRows = async tenant => (await q(`SELECT p.id product_id,NULL::uuid variant_id,p.name,p.device_model variant,p.restock_pending pending,p.stock_qty,p.cost_cents,p.barcode,p.kind,s.name supplier_name,p.location
      FROM products p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.tenant_id=$1 AND p.active AND p.restock AND NOT p.ask_variant AND p.restock_pending>0
    UNION ALL
    SELECT p.id,v.id,p.name,v.name,v.restock_pending,CASE WHEN p.variant_stock='total' THEN p.stock_qty ELSE v.stock_qty END,p.cost_cents,p.barcode,p.kind,NULL,p.location
      FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.tenant_id=$1 AND p.active AND p.restock AND v.active AND v.restock_pending>0
    `, [tenant])).rows.sort(restockOrder);
  // Reposição em ordem e agrupada por tipo: produto (sem diferenciar maiúscula/acento, "PELICULA PRIVACY" junto de "Película 3D"),
  // depois o modelo em ordem natural (A05, A13, A17… G06, G17… IP 11, IP 14; "g04s" junto dos G).
  const restockCollator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
  const restockOrder = (a, b) => (a.kind === b.kind ? 0 : a.kind === 'part' ? 1 : -1) || restockCollator.compare(a.name, b.name)
    || restockCollator.compare(a.variant || '', b.variant || '') || restockCollator.compare(a.supplier_name || '', b.supplier_name || '');
  // Modelo de um produto com modelos: acha pelo nome (sem diferenciar maiúsculas) ou cria.
  const upsertVariant = async (cq, tenant, productId, name) => (await cq(`INSERT INTO product_variants(tenant_id,product_id,name) VALUES($1,$2,$3)
    ON CONFLICT (product_id, lower(name)) DO UPDATE SET active=true RETURNING id,name,stock_qty,restock_pending`, [tenant, productId, name.trim().replace(/\s+/g, ' ')])).rows[0];
  const stockQty = z.number().int().min(-999999).max(999999);
  // Código interno EAN-13 começando com 2 (faixa reservada para uso dentro da loja; não colide com códigos de fábrica).
  const ean13 = body12 => { let sum = 0; for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 ? 3 : 1); return body12 + ((10 - (sum % 10)) % 10); };
  const productBody = z.object({
    name: z.string().trim().min(2).max(120),
    barcode: z.union([z.literal(''), z.string().trim().regex(/^[!-~]{1,64}$/, 'Código de barras inválido')]).optional(),
    price_cents: cents.optional(),
    cost_cents: cents.nullable().optional(),
    stock_qty: stockQty.nullable().optional(),
    ask_variant: z.boolean().optional(),
    // Com modelos: 'model' = estoque por modelo; 'total' = estoque no produto (capas e películas contadas juntas).
    variant_stock: z.enum(['model', 'total']).optional(),
    // Peça de serviço (tela, bateria…): fornecedor e modelo do aparelho; preço de venda é opcional (sugestão).
    kind: z.enum(['product', 'part']).optional(),
    supplier: z.string().trim().max(80).optional(),
    device_model: z.string().trim().max(80).optional(),
    // Onde a peça fica guardada na loja ("Caixa 01").
    location: z.string().trim().max(40).optional(),
    // Gera cashback ao vender (troca de espécie por Pix, crédito de celular: não) e entra na lista de reposição.
    cashback: z.boolean().optional(),
    restock: z.boolean().optional()
  }).strict();
  const dupBarcode = (e, res) => { if (e.code === '23505') { bad(res, 409, 'Já existe um produto com este código de barras'); return true; } return false; };

  // Busca por nome: cada palavra pode estar em qualquer parte ("cabo tipo c" acha "Cabo USB Tipo-C").
  // include_deleted=1 (com termo): traz também os excluídos, para reaproveitar o cadastro antigo na reposição.
  app.get('/api/store/products', ...guard, route(async (req, res) => {
    const term = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const kind = req.query.kind === 'part' ? 'part' : 'product';
    const words = term ? term.split(' ').filter(Boolean).slice(0, 8) : [];
    const deleted = !!term && req.query.include_deleted === '1';
    const r = await q(`SELECT ${productFields} FROM products WHERE tenant_id=$1 AND (active OR $5) AND kind=$3 AND
        ($2='' OR ${codeEq('barcode','$2')} OR fp_fold(name || ' ' || coalesce(device_model,'') || ' ' || coalesce(location,'')) LIKE ALL (SELECT '%'||fp_fold(w)||'%' FROM unnest($4::text[]) w))
      ORDER BY (barcode=$2) DESC NULLS LAST,${codeEq('barcode','$2')} DESC NULLS LAST,active DESC,(fp_fold(name) LIKE fp_fold($2)||'%') DESC,
        CASE WHEN $3='part' THEN coalesce(location,'~') END,CASE WHEN $3='part' THEN fp_fold(coalesce(device_model,'')) END,name,device_model,updated_at DESC LIMIT 500`, [tid(req), term, kind, words, deleted]);
    res.set('Cache-Control', 'no-store'); res.json(req.user.kiosk ? r.rows.map(({ cost_cents, ...x }) => x) : r.rows);
  }));
  // Produto excluído volta para a lista com o cadastro antigo (nome, código, preços); o estoque recomeça do zero.
  app.post('/api/store/products/:id/restore', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    try {
      const old = (await q('SELECT stock_qty FROM products WHERE id=$1 AND tenant_id=$2 AND NOT active', [req.params.id, tid(req)])).rows[0];
      const r = await q(`UPDATE products SET active=true,stock_qty=CASE WHEN stock_qty IS NULL THEN NULL ELSE 0 END,restock_pending=0,updated_at=now()
        WHERE id=$1 AND tenant_id=$2 AND NOT active RETURNING ${productFields}`, [req.params.id, tid(req)]);
      if (!r.rowCount) return bad(res, 404, 'Produto não encontrado');
      await ledger(q, tid(req), r.rows[0].id, null, 'restore', (r.rows[0].stock_qty ?? 0) - (old?.stock_qty ?? 0), null, null, req.user.id,
        { before: old?.stock_qty ?? null, note: old?.stock_qty ? `Produto reativado: estoque recomeça do zero (tinha ${old.stock_qty})` : 'Produto reativado' });
      await audit(req, 'restore', 'product', r.rows[0].id); res.json(r.rows[0]);
    } catch (e) { if (!dupBarcode(e, res)) throw e; }
  }));
  // Caixa: confere a autorização de desconto (funcionária ou supervisão) antes de liberar o limite maior na tela.
  // A venda manda a mesma autorização e o servidor confere de novo ao gravar.
  app.post('/api/store/discount-auth/check', ...guard, rateLimit({ windowMs: 300000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }), route(async (req, res) => {
    const v = valid(z.object({ kind: z.enum(['employee', 'supervisor']), person_id: uuid.optional(), pin: z.string().regex(/^\d{4}$/), reason: z.string().trim().max(120).optional() }).strict(), req, res); if (!v) return;
    const da = await checkDiscountAuth({ query: q }, bcrypt, tid(req), await loadPolicy({ query: q }, tid(req)), v);
    if (!da || da.error) return bad(res, da?.status || 400, da?.error || 'Autorização inválida');
    res.json({ kind: da.kind, name: da.name, max_pct: da.max_pct });
  }));
  app.get('/api/store/products/barcode/:code', ...guard, route(async (req, res) => {
    const code = String(req.params.code || '').trim();
    if (!/^[!-~]{1,64}$/.test(code)) return bad(res, 400, 'Código de barras inválido');
    // Exato primeiro. Sem os zeros à esquerda (etiqueta 000573 x cadastro 573) só quando sobra um produto:
    // na Audace "0796" e "796" são peças diferentes, e aí a vendedora escolhe pela lista.
    const r = await q(`SELECT ${productFields}, barcode=$2 exact FROM products WHERE tenant_id=$1 AND active AND ${codeEq('barcode','$2')} AND kind='product' ORDER BY (barcode=$2) DESC, name LIMIT 5`, [tid(req), code]);
    if (!r.rowCount) return bad(res, 404, 'Produto não cadastrado');
    if (!r.rows[0].exact && r.rowCount > 1) return bad(res, 409, `O código ${code} serve para mais de um produto (${r.rows.map(x => x.barcode + ' ' + x.name).join('; ')}). Busque pelo nome ou digite o código exato.`);
    delete r.rows[0].exact;
    const { cost_cents, ...noCost } = r.rows[0];
    res.set('Cache-Control', 'no-store'); res.json(req.user.kiosk ? noCost : r.rows[0]);
  }));
  app.post('/api/store/products', ...guard, route(async (req, res) => {
    const v = valid(productBody, req, res); if (!v) return;
    const part = v.kind === 'part';
    if (!part && v.price_cents == null) return bad(res, 400, 'Informe o preço de venda');
    if (part && v.ask_variant) return bad(res, 400, 'Peça não usa código geral com modelos: cadastre uma peça para cada modelo');
    try {
      const sup = part ? await touchName(q, 'suppliers', tid(req), v.supplier, false) : null;
      if (part && v.device_model) await touchName(q, 'device_models', tid(req), v.device_model, false);
      const perModel = v.ask_variant && v.variant_stock !== 'total';
      const r = await q(`INSERT INTO products(tenant_id,name,barcode,price_cents,cost_cents,stock_qty,ask_variant,created_by,kind,supplier_id,device_model,variant_stock,cashback,restock,location) VALUES($1,$2,NULLIF($3,''),$4,$5,$6,$7,$8,$9,$10,NULLIF($11,''),$12,$13,$14,NULLIF($15,'')) RETURNING ${productFields}`,
        [tid(req), v.name, v.barcode || '', v.price_cents ?? 0, v.cost_cents ?? null, perModel ? null : v.stock_qty ?? null, !!v.ask_variant, req.user.id, part ? 'part' : 'product', sup?.id || null, part ? cleanName(v.device_model) : '', v.variant_stock || 'model', v.cashback ?? true, v.restock ?? true, cleanName(v.location).slice(0, 40)]);
      if (!perModel && v.stock_qty > 0) await ledger(q, tid(req), r.rows[0].id, null, 'entry', v.stock_qty, v.cost_cents, null, req.user.id, { before: null, note: part ? 'Peça cadastrada' : 'Produto cadastrado' });
      await audit(req, 'create', 'product', r.rows[0].id); res.status(201).json(r.rows[0]);
    } catch (e) { if (!dupBarcode(e, res)) throw e; }
  }));
  // Editar produto já cadastrado pede a senha do admin.
  // Exceção: só pôr código de barras num produto que ainda não tinha (bipado na Entrada rápida) não pede a senha.
  const adminUnlessAttach = route(async (req, res, next) => {
    const keys = Object.keys(req.body || {});
    if (keys.length === 1 && keys[0] === 'barcode' && req.body.barcode && uuid.safeParse(req.params.id).success
      && (await q('SELECT 1 FROM products WHERE id=$1 AND tenant_id=$2 AND barcode IS NULL', [req.params.id, tid(req)])).rowCount) return next();
    adminOnly(req, res, next);
  });
  app.patch('/api/store/products/:id', ...guard, adminUnlessAttach, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const v = valid(productBody.partial().strict(), req, res); if (!v) return;
    if (v.kind) return bad(res, 400, 'O tipo (produto ou peça) não muda depois do cadastro');
    try {
      const sup = 'supplier' in v ? await touchName(q, 'suppliers', tid(req), v.supplier, false) : null;
      if (v.device_model) await touchName(q, 'device_models', tid(req), v.device_model, false);
      const old = 'stock_qty' in v ? (await q('SELECT stock_qty FROM products WHERE id=$1 AND tenant_id=$2 AND active', [req.params.id, tid(req)])).rows[0] : null;
      // Produto com preço de época ativo: o preço digitado é o preço normal; o de época é recalculado sobre ele.
      const season = v.price_cents != null ? (await q(`SELECT a.base_cents,r.percent,r.rounding FROM price_rule_applied a JOIN price_rules r ON r.id=a.rule_id
        JOIN products p ON p.id=a.product_id WHERE a.product_id=$1 AND p.tenant_id=$2`, [req.params.id, tid(req)])).rows[0] : null;
      if (season) { v.price_cents = newPrice(v.price_cents, season.percent, season.rounding); await q('UPDATE price_rule_applied SET base_cents=$1,applied_cents=$2 WHERE product_id=$3', [req.body.price_cents, v.price_cents, req.params.id]); }
      const r = await q(`UPDATE products SET name=COALESCE($1,name),
          supplier_id=CASE WHEN $11 THEN $12::uuid ELSE supplier_id END,
          device_model=CASE WHEN $13::text IS NULL THEN device_model ELSE NULLIF($13,'') END,
          barcode=CASE WHEN $2::text IS NULL THEN barcode ELSE NULLIF($2,'') END,
          price_cents=COALESCE($3,price_cents),
          cost_cents=CASE WHEN $6 THEN $7::int ELSE cost_cents END,
          stock_qty=CASE WHEN $8 THEN $9::int ELSE stock_qty END,
          ask_variant=COALESCE($10,ask_variant),variant_stock=COALESCE($14,variant_stock),
          cashback=COALESCE($15,cashback),restock=COALESCE($16,restock),
          restock_pending=CASE WHEN $16 IS FALSE THEN 0 ELSE restock_pending END,
          location=CASE WHEN $17::text IS NULL THEN location ELSE NULLIF($17,'') END,updated_at=now()
        WHERE id=$4 AND tenant_id=$5 AND active RETURNING ${productFields}`, [v.name ?? null, v.barcode ?? null, v.price_cents ?? null, req.params.id, tid(req),
        'cost_cents' in v, v.cost_cents ?? null, 'stock_qty' in v, v.stock_qty ?? null, v.ask_variant ?? null,
        'supplier' in v, sup?.id || null, 'device_model' in v ? cleanName(v.device_model) : null, v.variant_stock ?? null, v.cashback ?? null, v.restock ?? null,
        'location' in v ? cleanName(v.location).slice(0, 40) : null]);
      if (!r.rowCount) return bad(res, 404, 'Produto não encontrado');
      // Quantidade trocada direto no cadastro também entra no log.
      const before = old?.stock_qty ?? null, after = r.rows[0].stock_qty;
      if (old && before !== after) await ledger(q, tid(req), req.params.id, null, 'edit', (after ?? 0) - (before ?? 0), null, null, req.user.id,
        { before, note: before == null ? 'Passou a controlar estoque' : after == null ? 'Deixou de controlar estoque' : 'Quantidade corrigida no cadastro' });
      await audit(req, 'update', 'product', req.params.id); res.json(r.rows[0]);
    } catch (e) { if (!dupBarcode(e, res)) throw e; }
  }));
  // Produto sem código de barras: o sistema cria um código interno, cadastra o produto com o
  // estoque informado e o painel imprime uma etiqueta por unidade.
  app.post('/api/store/products/generate', ...guard, route(async (req, res) => {
    const v = valid(z.object({ name: z.string().trim().min(2).max(120), price_cents: cents, cost_cents: cents.nullable().optional(), quantity: z.number().int().min(1).max(500) }).strict(), req, res); if (!v) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const n = (await q("SELECT nextval('product_internal_code_seq') n")).rows[0].n;
      const code = ean13('2' + String(n).padStart(11, '0'));
      try {
        const r = await q(`INSERT INTO products(tenant_id,name,barcode,price_cents,cost_cents,stock_qty,generated_barcode,created_by) VALUES($1,$2,$3,$4,$5,$6,true,$7) RETURNING ${productFields}`,
          [tid(req), v.name, code, v.price_cents, v.cost_cents ?? null, v.quantity, req.user.id]);
        await ledger(q, tid(req), r.rows[0].id, null, 'entry', v.quantity, v.cost_cents, null, req.user.id, { before: null, note: 'Produto cadastrado com código gerado' });
        await audit(req, 'create', 'product', r.rows[0].id); return res.status(201).json(r.rows[0]);
      } catch (e) { if (e.code !== '23505') throw e; }
    }
    bad(res, 409, 'Não foi possível gerar um código livre. Tente de novo.');
  }));
  // Entrada (ou ajuste) de estoque: soma ao estoque atual; produto sem controle passa a controlar.
  // Produto com modelos: a entrada é por modelo. Entrada abate o que estava "vendido e não reposto".
  // Produto com modelos contado no total: a quantidade vai para o produto; o modelo (opcional) só abate a reposição dele.
  async function addStock(c, req, p, add, variantName, cost) {
    const cq = (sql, params) => c.query(sql, params);
    const total = p.ask_variant && p.variant_stock === 'total';
    let variant = null;
    if (p.ask_variant && variantName) {
      const vr = await upsertVariant(cq, tid(req), p.id, variantName);
      variant = (await c.query(`UPDATE product_variants SET stock_qty=CASE WHEN $3 THEN stock_qty ELSE LEAST(999999,GREATEST(-999999,coalesce(stock_qty,0)+$1)) END,
        restock_pending=CASE WHEN $1>0 THEN GREATEST(0,restock_pending-$1) ELSE restock_pending END WHERE id=$2 RETURNING id,name,stock_qty,restock_pending`, [add, vr.id, total])).rows[0];
    }
    const before = (await c.query('SELECT stock_qty FROM products WHERE id=$1', [p.id])).rows[0].stock_qty;
    if (!p.ask_variant || total) await c.query(`UPDATE products SET stock_qty=LEAST(999999,GREATEST(-999999,coalesce(stock_qty,0)+$1)),
        restock_pending=CASE WHEN $1>0 AND NOT ask_variant THEN GREATEST(0,restock_pending-$1) ELSE restock_pending END,updated_at=now() WHERE id=$2`, [add, p.id]);
    await ledger(cq, tid(req), p.id, variant?.id || null, add > 0 ? 'entry' : 'adjust', add, add > 0 ? cost : null, null, req.user.id,
      p.ask_variant && !total ? {} : { before, note: before == null ? 'Passou a controlar estoque' : undefined });
    return variant;
  }
  const stockLock = async (c, req) => (await c.query(`SELECT ${productFields} FROM products WHERE id=$1 AND tenant_id=$2 AND active FOR UPDATE`, [req.params.id, tid(req)])).rows[0];
  app.post('/api/store/products/:id/stock', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const v = valid(z.object({ add: z.number().int().min(-99999).max(99999).refine(n => n !== 0), variant_name: z.string().trim().min(1).max(80).optional(), unit_cost_cents: cents.nullable().optional() }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = await stockLock(c, req);
      if (!p) { await c.query('ROLLBACK'); return bad(res, 404, 'Produto não encontrado'); }
      if (p.ask_variant && p.variant_stock !== 'total' && !v.variant_name) { await c.query('ROLLBACK'); return bad(res, 400, 'Informe o modelo (ex.: Galaxy A12)'); }
      const variant = await addStock(c, req, p, v.add, v.variant_name, v.unit_cost_cents !== undefined ? v.unit_cost_cents : p.cost_cents);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'stock', 'product', p.id]);
      await c.query('COMMIT');
      const out = (await q(`SELECT ${productFields} FROM products WHERE id=$1`, [p.id])).rows[0];
      res.json({ ...out, variant });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // Vários modelos de uma vez (capas, películas): uma linha por modelo com a quantidade. Um custo para todos.
  app.post('/api/store/products/:id/stock/models', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const v = valid(z.object({ items: z.array(z.object({ variant_name: z.string().trim().min(1).max(80), add: z.number().int().min(-99999).max(99999).refine(n => n !== 0) }).strict()).min(1).max(300),
      unit_cost_cents: cents.nullable().optional() }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = await stockLock(c, req);
      if (!p) { await c.query('ROLLBACK'); return bad(res, 404, 'Produto não encontrado'); }
      if (!p.ask_variant) { await c.query('ROLLBACK'); return bad(res, 400, 'Este produto não usa modelos'); }
      const cost = v.unit_cost_cents !== undefined ? v.unit_cost_cents : p.cost_cents, variants = [];
      for (const it of v.items) variants.push(await addStock(c, req, p, it.add, it.variant_name, cost));
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'stock', 'product', p.id]);
      await c.query('COMMIT');
      const out = (await q(`SELECT ${productFields} FROM products WHERE id=$1`, [p.id])).rows[0];
      res.json({ ...out, variants, added: v.items.reduce((a, x) => a + x.add, 0) });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // Conferência: a pessoa contou e informa a quantidade que tem de verdade (não soma: substitui).
  // A diferença entra no log como ajuste e o item fica "conferido" com data e quem contou.
  app.post('/api/store/products/:id/count', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const v = valid(z.object({ qty: z.number().int().min(0).max(99999) }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = await stockLock(c, req);
      if (!p) { await c.query('ROLLBACK'); return bad(res, 404, 'Produto não encontrado'); }
      if (p.ask_variant && p.variant_stock !== 'total') { await c.query('ROLLBACK'); return bad(res, 400, 'Este produto conta o estoque por modelo'); }
      const before = p.stock_qty, diff = v.qty - (before ?? 0);
      await c.query('UPDATE products SET stock_qty=$1,counted_at=now(),counted_by=$2,updated_at=now() WHERE id=$3', [v.qty, req.user.id, p.id]);
      if (diff !== 0 || before == null) await ledger((sql, params) => c.query(sql, params), tid(req), p.id, null, 'adjust', diff, null, null, req.user.id,
        { before, note: `Conferência: contado ${v.qty}` + (before == null ? '' : diff > 0 ? ` (sobrava ${diff} a mais)` : diff < 0 ? ` (faltavam ${-diff})` : '') });
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'stock_count', 'product', p.id]);
      await c.query('COMMIT');
      res.json((await q(`SELECT ${productFields} FROM products WHERE id=$1`, [p.id])).rows[0]);
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // Peça para o aparelho digitado no serviço (caixa e OS): "A12" → Tela · Samsung A02/A12, com preço e custo.
  app.get('/api/store/parts/match', ...guard, route(async (req, res) => {
    const model = String(req.query.model || '').trim().slice(0, 120), service = String(req.query.service || '').trim().slice(0, 120);
    res.set('Cache-Control', 'no-store');
    if (model.length < 2) return res.json([]);
    const rows = (await q(`SELECT ${productFields} FROM products WHERE tenant_id=$1 AND active AND kind='part' AND device_model IS NOT NULL`, [tid(req)])).rows;
    res.json(matchParts(rows, model, service));
  }));
  // Reposição → Cotação: peças zeradas ou com reposição pendente, com o preço de cada fornecedor (mais barato primeiro).
  // A loja pode incluir ou tirar peças à mão (quote_override; volta ao automático quando o estoque sobe). in_quote=false
  // = tirada à mão (vem na resposta para poder voltar). Quantidade a pedir: o que saiu (reposição), no mínimo 1.
  const quoteRows = async (tenant, id = null) => (await q(`SELECT p.id,p.name,p.device_model,p.location,p.stock_qty,p.restock_pending,p.cost_cents,
      coalesce(p.quote_qty,greatest(p.restock_pending,1)) order_qty,p.quote_qty,p.quote_override,coalesce(p.quote_override,coalesce(p.stock_qty<=0,false) OR p.restock_pending>0) in_quote,
      coalesce((SELECT json_agg(json_build_object('supplier_id',s.id,'supplier_name',s.name,'phone',s.phone,'price_cents',x.price_cents,'updated_at',x.updated_at) ORDER BY x.price_cents,x.updated_at DESC)
        FROM part_quotes x JOIN suppliers s ON s.id=x.supplier_id WHERE x.product_id=p.id AND x.tenant_id=p.tenant_id),'[]'::json) quotes
    FROM products p WHERE p.tenant_id=$1 AND p.active AND p.kind='part' AND ($2::uuid IS NOT NULL AND p.id=$2 OR $2::uuid IS NULL AND (p.quote_override IS NOT NULL OR p.stock_qty<=0 OR p.restock_pending>0))
    ORDER BY coalesce(p.location,'~'),fp_fold(coalesce(p.device_model,'')),p.name`, [tenant, id])).rows;
  app.get('/api/store/stock/quote', ...guard, route(async (req, res) => { res.set('Cache-Control', 'no-store'); res.json(await quoteRows(tid(req))); }));
  // Incluir (true), tirar (false) ou deixar no automático (null).
  app.post('/api/store/stock/quote/:id/include', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Peça inválida');
    const v = valid(z.object({ include: z.boolean().nullable() }).strict(), req, res); if (!v) return;
    const r = await q("UPDATE products SET quote_override=$3 WHERE id=$1 AND tenant_id=$2 AND active AND kind='part' RETURNING id", [req.params.id, tid(req), v.include]);
    if (!r.rowCount) return bad(res, 404, 'Peça não encontrada');
    await audit(req, 'quote_include', 'product', req.params.id);
    res.json((await quoteRows(tid(req), req.params.id))[0]);
  }));
  // Quantidade a pedir (null = automático: o que saiu, no mínimo 1).
  app.post('/api/store/stock/quote/:id/qty', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Peça inválida');
    const v = valid(z.object({ qty: z.number().int().min(1).max(9999).nullable() }).strict(), req, res); if (!v) return;
    const r = await q("UPDATE products SET quote_qty=$3 WHERE id=$1 AND tenant_id=$2 AND active AND kind='part' RETURNING id", [req.params.id, tid(req), v.qty]);
    if (!r.rowCount) return bad(res, 404, 'Peça não encontrada');
    res.json((await quoteRows(tid(req), req.params.id))[0]);
  }));
  // Lança (ou atualiza) o preço da peça num fornecedor; price_cents null tira o preço daquele fornecedor.
  const quoteBody = z.object({ supplier: z.string().trim().min(1).max(80), price_cents: cents.nullable() }).strict();
  app.put('/api/store/stock/quote/:id', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Peça inválida');
    const v = valid(quoteBody, req, res); if (!v) return;
    const part = (await q("SELECT id FROM products WHERE id=$1 AND tenant_id=$2 AND active AND kind='part'", [req.params.id, tid(req)])).rows[0];
    if (!part) return bad(res, 404, 'Peça não encontrada');
    if (v.price_cents == null) {
      await q('DELETE FROM part_quotes WHERE product_id=$1 AND tenant_id=$2 AND supplier_id=(SELECT id FROM suppliers WHERE tenant_id=$2 AND lower(name)=lower($3))', [part.id, tid(req), cleanName(v.supplier)]);
    } else {
      const sup = await touchName(q, 'suppliers', tid(req), v.supplier, false);
      await q(`INSERT INTO part_quotes(tenant_id,product_id,supplier_id,price_cents,updated_by) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (product_id,supplier_id) DO UPDATE SET price_cents=EXCLUDED.price_cents,updated_by=EXCLUDED.updated_by,updated_at=now()`, [tid(req), part.id, sup.id, v.price_cents, req.user.id]);
    }
    await audit(req, 'quote', 'product', part.id);
    res.json((await quoteRows(tid(req), part.id))[0]);
  }));
  // Reposição → Serviços: peças que saíram em serviços (com os serviços que as usaram) e serviços feitos sem a
  // peça escolhida, com a peça sugerida pelo aparelho, para ligar com um toque (ou dizer que não usou peça).
  const SVC_SINCE = "now() - interval '120 days'";
  app.get('/api/store/stock/restock/services', ...guard, route(async (req, res) => {
    const parts = (await q(`SELECT ${productFields} FROM products WHERE tenant_id=$1 AND active AND kind='part' ORDER BY coalesce(location,'~'),fp_fold(coalesce(device_model,'')),name`, [tid(req)])).rows;
    const uses = (await q(`SELECT i.id,coalesce(i.product_id,i.restock_part_id) part_id,i.name,i.device_model,s.id sale_id,s.sale_number,s.created_at,i.restock_part_id IS NOT NULL linked_later,c.name customer_name
      FROM sale_items i JOIN sales s ON s.id=i.sale_id LEFT JOIN customers c ON c.id=s.customer_id
      WHERE s.tenant_id=$1 AND s.canceled_at IS NULL AND i.service AND coalesce(i.product_id,i.restock_part_id) IS NOT NULL AND s.created_at > ${SVC_SINCE}
      ORDER BY s.created_at DESC`, [tid(req)])).rows;
    const open = (await q(`SELECT i.id,i.name,i.device_model,i.unit_price_cents,s.id sale_id,s.sale_number,s.created_at,s.total_cents,s.description,s.customer_id,c.name customer_name
      FROM sale_items i JOIN sales s ON s.id=i.sale_id LEFT JOIN customers c ON c.id=s.customer_id
      WHERE s.tenant_id=$1 AND s.canceled_at IS NULL AND i.service AND i.product_id IS NULL AND i.restock_part_id IS NULL AND NOT i.part_none AND s.created_at > ${SVC_SINCE}
      ORDER BY s.created_at DESC LIMIT 300`, [tid(req)])).rows;
    // Só tipos de peça que a loja tem cadastrados (com telas cadastradas, "Troca de conector" não aparece).
    const kinds = new Set(parts.map(p => fold(p.name).trim().split(/\s+/)[0]));
    // "A receber" (OS e vendas para pagar depois): o serviço já foi feito, então a peça já conta para repor.
    // Peça escolhida (ou a única que serve pelo aparelho) entra na conta; a baixa no estoque continua no recebimento.
    const pend = (await q(`SELECT p.id,p.number,p.created_at,p.total_cents,p.description,p.payload,p.customer_id,c.name customer_name,c.phone customer_phone
      FROM pending_sales p JOIN customers c ON c.id=p.customer_id WHERE p.tenant_id=$1 AND p.paid_sale_id IS NULL AND p.canceled_at IS NULL ORDER BY p.created_at DESC`, [tid(req)])).rows;
    const byPart = new Map(), partIds = new Set(parts.map(p => p.id)), pendOpen = [];
    const add = (pid, u) => { if (!byPart.has(pid)) byPart.set(pid, { paid: [], due: [] }); byPart.get(pid)[u.due ? 'due' : 'paid'].push(u); };
    for (const u of uses) add(u.part_id, u);
    for (const p of pend) (p.payload.items || []).forEach((it, idx) => {
      if (!it.service || it.part_none || !kinds.has(partKindFor(it.service))) return;
      const base = { pending_id: p.id, idx, name: it.service, device_model: it.device_model || null, unit_price_cents: it.unit_price_cents, pending_number: p.number, created_at: p.created_at,
        total_cents: p.total_cents, description: p.description, customer_id: p.customer_id, customer_name: p.customer_name, customer_phone: p.customer_phone,
        items: (p.payload.items || []).map(i => ({ name: i.service || i.name || 'Item', device_model: i.device_model || null, total_cents: (i.unit_price_cents ?? 0) * (i.quantity || 1) })), due: true };
      const exact = !it.part_id && it.device_model ? matchParts(parts, it.device_model, it.service).filter(x => x.match === 'exact') : [];
      const pid = it.part_id && partIds.has(it.part_id) ? it.part_id : exact.length === 1 ? exact[0].id : null;
      if (pid) add(pid, { ...base, auto: !it.part_id });
      else pendOpen.push({ ...base, suggestions: it.device_model ? matchParts(parts, it.device_model, it.service).slice(0, 6) : [] });
    });
    res.set('Cache-Control', 'no-store');
    res.json({
      parts: parts.map(p => { const g = byPart.get(p.id) || { paid: [], due: [] }; return { ...p, due_count: g.due.length, uses: [...g.due, ...g.paid.slice(0, p.restock_pending)] }; })
        .filter(p => p.restock_pending > 0 || p.due_count > 0),
      unidentified: [...pendOpen, ...open.filter(x => kinds.has(partKindFor(x.name))).map(x => ({ ...x, suggestions: x.device_model ? matchParts(parts, x.device_model, x.name).slice(0, 6) : [] }))]
    });
  }));
  // Liga um serviço já feito à peça que ele usou (entra na reposição; o estoque não muda) ou marca "não usou peça".
  app.post('/api/store/sale-items/:id/part', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Serviço inválido');
    const v = valid(z.object({ part_id: uuid.optional(), none: z.literal(true).optional() }).strict().refine(x => !!x.part_id !== !!x.none, 'Informe a peça ou "não usou peça"'), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const it = (await c.query(`SELECT i.id FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.id=$1 AND s.tenant_id=$2 AND s.canceled_at IS NULL AND i.service
        AND i.product_id IS NULL AND i.restock_part_id IS NULL AND NOT i.part_none FOR UPDATE OF i`, [req.params.id, tid(req)])).rows[0];
      if (!it) { await c.query('ROLLBACK'); return bad(res, 409, 'Este serviço já foi ligado a uma peça (ou foi cancelado). Atualize a lista.'); }
      if (v.none) await c.query('UPDATE sale_items SET part_none=true WHERE id=$1', [it.id]);
      else {
        const p = await c.query(`UPDATE products SET restock_pending=restock_pending+1,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND active AND kind='part' RETURNING id`, [v.part_id, tid(req)]);
        if (!p.rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Peça não encontrada'); }
        await c.query('UPDATE sale_items SET restock_part_id=$1 WHERE id=$2', [v.part_id, it.id]);
      }
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, v.none ? 'service_no_part' : 'service_part', 'sale_item', it.id]);
      await c.query('COMMIT'); res.json({ ok: true });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // "A receber": escolhe a peça do serviço (vai junto ao receber: baixa no estoque e reposição) ou "não usou peça".
  // Se a venda veio de uma OS, a peça também fica na OS.
  app.post('/api/store/sales/pending/:id/items/:idx/part', ...guard, route(async (req, res) => {
    const idx = Number(req.params.idx);
    if (!uuid.safeParse(req.params.id).success || !Number.isInteger(idx) || idx < 0 || idx > 300) return bad(res, 400, 'Item inválido');
    const v = valid(z.object({ part_id: uuid.optional(), none: z.literal(true).optional() }).strict().refine(x => !!x.part_id !== !!x.none, 'Informe a peça ou "não usou peça"'), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = (await c.query('SELECT id,payload FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [req.params.id, tid(req)])).rows[0];
      const it = p?.payload.items?.[idx];
      if (!it?.service) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou mudou. Atualize a lista.'); }
      if (v.part_id && !(await c.query("SELECT 1 FROM products WHERE id=$1 AND tenant_id=$2 AND active AND kind='part'", [v.part_id, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Peça não encontrada'); }
      if (v.part_id) { it.part_id = v.part_id; delete it.part_none; } else { delete it.part_id; it.part_none = true; }
      await c.query('UPDATE pending_sales SET payload=$1 WHERE id=$2', [JSON.stringify(p.payload), p.id]);
      await c.query('UPDATE service_orders SET part_id=$1,updated_at=now() WHERE pending_sale_id=$2 AND tenant_id=$3', [v.part_id || null, p.id, tid(req)]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, v.none ? 'service_no_part' : 'service_part', 'pending_sale', p.id]);
      await c.query('COMMIT'); res.json({ ok: true });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // "A receber": corrige custo, fornecedor e garantia de um serviço antes de receber (o custo vai para a venda ao receber).
  // Custo vazio (null) = sem custo informado; ao receber, vale o custo da peça escolhida, se houver.
  app.patch('/api/store/sales/pending/:id/items/:idx', ...guard, route(async (req, res) => {
    const idx = Number(req.params.idx);
    if (!uuid.safeParse(req.params.id).success || !Number.isInteger(idx) || idx < 0 || idx > 300) return bad(res, 400, 'Item inválido');
    const v = valid(z.object({ cost_cents: cents.nullable().optional(), supplier: z.string().trim().max(80).optional(), warranty_days: z.number().int().min(0).max(3650).nullable().optional() }).strict()
      .refine(x => Object.keys(x).length > 0, 'Nada para alterar'), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = (await c.query('SELECT id,payload FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [req.params.id, tid(req)])).rows[0];
      const it = p?.payload.items?.[idx];
      if (!it?.service) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou mudou. Atualize a lista.'); }
      if ('cost_cents' in v) { if (v.cost_cents == null) delete it.cost_cents; else it.cost_cents = v.cost_cents; }
      if ('supplier' in v) { if (v.supplier) it.supplier = v.supplier; else delete it.supplier; }
      if ('warranty_days' in v) { if (v.warranty_days == null) delete it.warranty_days; else it.warranty_days = v.warranty_days; }
      await c.query('UPDATE pending_sales SET payload=$1 WHERE id=$2', [JSON.stringify(p.payload), p.id]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'edit_item', 'pending_sale', p.id]);
      await c.query('COMMIT');
      res.json((await q(PENDING_SELECT + ' WHERE p.id=$1', [p.id])).rows[0]);
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // O que saiu do estoque (vendas e serviços, já descontando cancelamentos) num período, por item.
  // kind: part (peças), product (produtos) ou all. Sem período: últimos 30 dias.
  app.get('/api/store/stock/outflow', ...guard, route(async (req, res) => {
    const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
    let from = day(req.query.from), to = day(req.query.to);
    if (!from) from = new Date(Date.now() - 29 * 864e5).toLocaleDateString('sv-SE', { timeZone: TZ });
    if (!to) to = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    const kind = ['part', 'product'].includes(req.query.kind) ? req.query.kind : '';
    const r = await q(`SELECT p.id product_id,p.name,p.kind,p.device_model,v.name variant,p.location,p.stock_qty product_stock,v.stock_qty variant_stock,p.variant_stock mode,p.restock_pending,v.restock_pending variant_pending,
        -sum(m.quantity)::int qty,max(m.created_at) FILTER (WHERE m.kind='sale') last_at,
        (array_agg(x.sale_number ORDER BY m.created_at DESC) FILTER (WHERE m.kind='sale' AND x.sale_number IS NOT NULL))[1:5] sales
      FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN product_variants v ON v.id=m.variant_id LEFT JOIN sales x ON x.id=m.sale_id
      WHERE m.tenant_id=$1 AND m.kind IN ('sale','cancel') AND ($4='' OR p.kind=$4)
        AND m.created_at >= ($2::date)::timestamp AT TIME ZONE $5 AND m.created_at < ($3::date + 1)::timestamp AT TIME ZONE $5
      GROUP BY p.id,v.id HAVING -sum(m.quantity) > 0
      ORDER BY max(m.created_at) DESC LIMIT 500`, [tid(req), from, to, kind, TZ]);
    res.set('Cache-Control', 'no-store');
    res.json({ from, to, rows: r.rows.map(x => ({ ...x, stock_qty: x.variant && x.mode !== 'total' ? x.variant_stock : x.product_stock, pending: x.variant ? x.variant_pending : x.restock_pending })) });
  }));
  // Marcar modelos como repostos sem mexer no estoque (a loja contou tudo junto e repôs).
  app.post('/api/store/products/:id/restocked', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const v = valid(z.object({ variant_ids: z.array(uuid).max(300).optional() }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE product_variants v SET restock_pending=0 FROM products p WHERE p.id=v.product_id AND p.id=$1 AND p.tenant_id=$2 AND v.restock_pending>0
      AND ($3::uuid[] IS NULL OR v.id=ANY($3::uuid[])) RETURNING v.id`, [req.params.id, tid(req), v.variant_ids || null]);
    await audit(req, 'restocked', 'product', req.params.id); res.json({ cleared: r.rowCount });
  }));
  // Modelos de um produto (película, capinha): os mais vendidos primeiro; filtra pelo que já foi digitado.
  app.get('/api/store/products/:id/variants', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const term = String(req.query.q || '').trim().slice(0, 80);
    const r = await q(`SELECT v.id,v.name,v.stock_qty,v.restock_pending,v.sold_count,v.last_sold_at FROM product_variants v JOIN products p ON p.id=v.product_id
      WHERE v.product_id=$1 AND p.tenant_id=$2 AND v.active AND ($3='' OR fp_fold(v.name) LIKE '%'||fp_fold($3)||'%')
      ORDER BY (fp_fold(v.name) LIKE fp_fold($3)||'%') DESC, v.sold_count DESC, v.last_sold_at DESC NULLS LAST, v.name LIMIT 60`, [req.params.id, tid(req), term]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  }));
  app.delete('/api/store/products/:id/variants/:vid', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success || !uuid.safeParse(req.params.vid).success) return bad(res, 400, 'Modelo inválido');
    const r = await q('UPDATE product_variants SET active=false WHERE id=$1 AND product_id=$2 AND tenant_id=$3 RETURNING id,name,stock_qty', [req.params.vid, req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Modelo não encontrado');
    await ledger(q, tid(req), req.params.id, req.params.vid, 'delete', 0, null, null, req.user.id,
      { note: `Modelo ${r.rows[0].name} excluído` + (r.rows[0].stock_qty ? ` com ${r.rows[0].stock_qty} no estoque` : '') });
    res.json({ deleted: true });
  }));
  // Reposição: o que foi vendido e ainda não teve entrada de estoque, por produto e por modelo.
  app.get('/api/store/stock/restock', ...guard, route(async (req, res) => {
    const kind = ['part', 'product'].includes(req.query.kind) ? req.query.kind : '';
    res.set('Cache-Control', 'no-store'); res.json((await restockRows(tid(req))).filter(r => !kind || r.kind === kind));
  }));
  // Histórico (log) do estoque: mais recentes primeiro. Filtros: produto, tipo, texto (nome/código), período.
  // Paginação: "before" = created_at do último item recebido.
  const LOG_KINDS = ['entry', 'sale', 'cancel', 'adjust', 'edit', 'restore', 'delete'];
  app.get('/api/store/stock/log', ...guard, route(async (req, res) => {
    const pid = String(req.query.product_id || ''), kind = String(req.query.kind || ''), term = String(req.query.q || '').trim().slice(0, 80);
    if (pid && !uuid.safeParse(pid).success) return bad(res, 400, 'Produto inválido');
    if (kind && !LOG_KINDS.includes(kind)) return bad(res, 400, 'Tipo inválido');
    const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
    const from = day(req.query.from), to = day(req.query.to);
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before).toISOString() : '';
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
    const r = await q(`SELECT m.id,m.created_at,m.kind,m.quantity,m.stock_before,m.stock_after,m.unit_cost_cents,m.note,
        p.id product_id,p.name,p.kind product_kind,p.barcode,p.device_model,v.name variant,x.sale_number,u.name who
      FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN product_variants v ON v.id=m.variant_id
      LEFT JOIN sales x ON x.id=m.sale_id LEFT JOIN users u ON u.id=m.created_by
      WHERE m.tenant_id=$1 AND ($2='' OR m.product_id=$2::uuid) AND ($3='' OR m.kind=$3)
        AND ($4='' OR fp_fold(p.name || ' ' || COALESCE(v.name,'') || ' ' || COALESCE(p.device_model,'')) LIKE '%'||fp_fold($4)||'%' OR ${codeEq('p.barcode','$4')})
        AND ($5='' OR m.created_at >= ($5::date)::timestamp AT TIME ZONE $8) AND ($6='' OR m.created_at < ($6::date + 1)::timestamp AT TIME ZONE $8)
        AND ($7='' OR m.created_at < $7::timestamptz)
      ORDER BY m.created_at DESC,m.id DESC LIMIT $9`, [tid(req), pid, kind, term, from, to, before, TZ, limit]);
    res.set('Cache-Control', 'no-store'); res.json({ rows: r.rows, more: r.rowCount === limit });
  }));

  // ---------- Fila de etiquetas ----------
  // Produto entra na fila com a quantidade de etiquetas; a aba "Etiquetas" imprime vários produtos na mesma folha.
  const labelFields = 'id,name,barcode,price_cents,stock_qty,ask_variant,generated_barcode,labels_pending,labels_queued_at';
  app.get('/api/store/labels', ...guard, route(async (req, res) => {
    const r = await q(`SELECT ${labelFields} FROM products WHERE tenant_id=$1 AND active AND labels_pending>0 AND barcode IS NOT NULL ORDER BY labels_queued_at,name`, [tid(req)]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  }));
  // add: soma à fila; qty: define a quantidade (0 tira da fila).
  app.post('/api/store/labels', ...guard, route(async (req, res) => {
    const v = valid(z.object({ product_id: uuid, add: z.number().int().min(1).max(500).optional(), qty: z.number().int().min(0).max(500).optional() }).strict()
      .refine(x => (x.add == null) !== (x.qty == null), 'Informe add ou qty'), req, res); if (!v) return;
    const r = await q(`UPDATE products SET labels_pending=LEAST(500,CASE WHEN $3::int IS NULL THEN labels_pending+$4 ELSE $3 END),
        labels_queued_at=CASE WHEN labels_pending=0 THEN now() ELSE labels_queued_at END
      WHERE id=$1 AND tenant_id=$2 AND active AND barcode IS NOT NULL RETURNING ${labelFields}`, [v.product_id, tid(req), v.qty ?? null, v.add ?? 0]);
    if (!r.rowCount) return bad(res, 404, 'Produto não encontrado ou sem código de barras');
    res.json(r.rows[0]);
  }));
  // Etiquetas impressas: saem da fila.
  app.post('/api/store/labels/printed', ...guard, route(async (req, res) => {
    const v = valid(z.object({ product_ids: z.array(uuid).min(1).max(500) }).strict(), req, res); if (!v) return;
    const r = await q('UPDATE products SET labels_pending=0,labels_queued_at=NULL WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND labels_pending>0', [tid(req), v.product_ids]);
    res.json({ cleared: r.rowCount });
  }));
  // Excluir só desativa: vendas antigas continuam com nome e preço do item.
  app.delete('/api/store/products/:id', ...guard, adminOnly, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Produto inválido');
    const r = await q('UPDATE products SET active=false,labels_pending=0,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND active RETURNING id,stock_qty', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Produto não encontrado');
    await ledger(q, tid(req), req.params.id, null, 'delete', 0, null, null, req.user.id,
      { note: 'Produto excluído' + (r.rows[0].stock_qty ? ` com ${r.rows[0].stock_qty} no estoque` : '') });
    await audit(req, 'delete', 'product', req.params.id); res.json({ deleted: true });
  }));

  // ---------- Sugestões: fornecedores, modelos de aparelho e serviços ----------
  // Os mais usados primeiro; quem começa com o que foi digitado vem antes.
  const suggest = table => route(async (req, res) => {
    const term = String(req.query.q || '').trim().slice(0, 80);
    const r = await q(`SELECT id,name,uses${table === 'suppliers' ? ',phone' : ''} FROM ${table} WHERE tenant_id=$1 AND active AND ($2='' OR fp_fold(name) LIKE '%'||fp_fold($2)||'%')
      ORDER BY (fp_fold(name) LIKE fp_fold($2)||'%') DESC,uses DESC,last_used_at DESC NULLS LAST,lower(name) LIMIT ${term ? 15 : 200}`, [tid(req), term]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  });
  const nameBody = z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().max(30).optional() }).strict();
  for (const [path, table] of [['suppliers', 'suppliers'], ['device-models', 'device_models']]) {
    app.get('/api/store/' + path, ...guard, suggest(table));
    app.post('/api/store/' + path, ...guard, route(async (req, res) => {
      const v = valid(nameBody, req, res); if (!v) return;
      const row = await touchName(q, table, tid(req), v.name, false);
      if (table === 'suppliers' && v.phone !== undefined) await q('UPDATE suppliers SET phone=NULLIF($1,\'\') WHERE id=$2', [v.phone, row.id]);
      await audit(req, 'create', table === 'suppliers' ? 'supplier' : 'device_model', row.id); res.status(201).json(row);
    }));
    // Tirar da lista de sugestões: vendas e peças antigas continuam com o nome.
    app.delete('/api/store/' + path + '/:id', ...guard, route(async (req, res) => {
      if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Item inválido');
      const r = await q(`UPDATE ${table} SET active=false WHERE id=$1 AND tenant_id=$2 RETURNING id`, [req.params.id, tid(req)]);
      if (!r.rowCount) return bad(res, 404, 'Não encontrado');
      res.json({ deleted: true });
    }));
  }
  // Serviços pré-cadastrados (botões no modo Serviço). A loja recebe uma lista inicial uma única vez;
  // o que ela excluir não volta.
  // Lista inicial por nicho da loja; nicho sem lista começa vazio (a loja cadastra os seus).
  const SERVICE_DEFAULTS = {
    electronics: ['Troca de tela', 'Troca de bateria', 'Troca de conector de carga', 'Troca de tampa traseira', 'Troca de vidro da câmera', 'Reparo comum', 'Limpeza / banho químico', 'Software / formatação', 'Diagnóstico'],
    pet: ['Banho porte P', 'Banho porte M', 'Banho porte G', 'Banho e tosa', 'Tosa higiênica', 'Hidratação', 'Corte de unhas', 'Limpeza de ouvidos'],
    carwash: ['Lavagem simples', 'Lavagem completa', 'Lavagem de motor', 'Higienização interna', 'Polimento', 'Enceramento'],
    automotive: ['Troca de óleo', 'Alinhamento e balanceamento', 'Revisão', 'Freios', 'Diagnóstico']
  };
  SERVICE_DEFAULTS.general = SERVICE_DEFAULTS.electronics;
  const catalogFields = 'id,name,price_cents,cost_cents,position,addon,price_rules';
  // Variáveis de preço (pet shop): listas de {name, cents}. Nomes repetidos (sem acento/maiúsculas) ficam com o último.
  const ruleList = z.array(z.object({ name: z.string().trim().min(1).max(60), cents: cents.max(10000000) }).strict()).max(80);
  const priceRules = z.object({ size: ruleList.optional(), coat: ruleList.optional(), breed: ruleList.optional() }).strict();
  const ruleKey = n => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const cleanRules = r => Object.fromEntries(Object.entries(r || {}).map(([k, list]) => [k, [...new Map(list.map(x => [ruleKey(x.name), { name: x.name.replace(/\s+/g, ' '), cents: x.cents }])).values()]]).filter(([, l]) => l.length));
  app.get('/api/store/sales/service-items', ...guard, route(async (req, res) => {
    const seeded = await q('UPDATE tenants SET service_catalog_seeded=true WHERE id=$1 AND NOT service_catalog_seeded RETURNING niche', [tid(req)]);
    const defaults = seeded.rowCount ? (SERVICE_DEFAULTS[seeded.rows[0].niche] || []) : [];
    if (defaults.length) await q(`INSERT INTO service_catalog(tenant_id,name,position) SELECT $1,n,o FROM unnest($2::text[]) WITH ORDINALITY AS d(n,o)
      ON CONFLICT DO NOTHING`, [tid(req), defaults]);
    const r = await q(`SELECT ${catalogFields} FROM service_catalog WHERE tenant_id=$1 AND active ORDER BY position,lower(name)`, [tid(req)]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  }));
  const catalogBody = z.object({ name: z.string().trim().min(2).max(80), price_cents: cents.nullable().optional(), cost_cents: cents.nullable().optional(), addon: z.boolean().optional(), price_rules: priceRules.optional() }).strict();
  app.post('/api/store/sales/service-items', ...guard, route(async (req, res) => {
    const v = valid(catalogBody, req, res); if (!v) return;
    const n = (await q('SELECT count(*)::int n FROM service_catalog WHERE tenant_id=$1 AND active', [tid(req)])).rows[0].n;
    if (n >= 200) return bad(res, 409, 'Limite de 200 serviços. Exclua algum antes de cadastrar outro.');
    // Mesmo nome: atualiza preço e custo (e variáveis, se vieram) em vez de duplicar.
    const rules = v.price_rules ? JSON.stringify(cleanRules(v.price_rules)) : null;
    const up = await q(`UPDATE service_catalog SET price_cents=$3,cost_cents=$4,addon=COALESCE($5,addon),price_rules=COALESCE($6::jsonb,price_rules) WHERE tenant_id=$1 AND active AND lower(name)=lower($2) RETURNING ${catalogFields}`, [tid(req), v.name, v.price_cents ?? null, v.cost_cents ?? null, v.addon ?? null, rules]);
    const r = up.rowCount ? up : await q(`INSERT INTO service_catalog(tenant_id,name,price_cents,cost_cents,position,addon,price_rules) VALUES($1,$2,$3,$4,
      (SELECT coalesce(max(position),0)+1 FROM service_catalog WHERE tenant_id=$1),$5,COALESCE($6::jsonb,'{}')) RETURNING ${catalogFields}`, [tid(req), v.name.replace(/\s+/g, ' '), v.price_cents ?? null, v.cost_cents ?? null, v.addon ?? false, rules]);
    await audit(req, 'create', 'service_catalog', r.rows[0].id); res.status(201).json(r.rows[0]);
  }));
  app.patch('/api/store/sales/service-items/:id', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Serviço inválido');
    const v = valid(catalogBody.partial().strict(), req, res); if (!v) return;
    try {
      const r = await q(`UPDATE service_catalog SET name=COALESCE($3,name),price_cents=CASE WHEN $4 THEN $5::int ELSE price_cents END,cost_cents=CASE WHEN $6 THEN $7::int ELSE cost_cents END,
        addon=COALESCE($8,addon),price_rules=COALESCE($9::jsonb,price_rules)
        WHERE id=$1 AND tenant_id=$2 AND active RETURNING ${catalogFields}`, [req.params.id, tid(req), v.name ?? null, 'price_cents' in v, v.price_cents ?? null, 'cost_cents' in v, v.cost_cents ?? null,
        v.addon ?? null, v.price_rules ? JSON.stringify(cleanRules(v.price_rules)) : null]);
      if (!r.rowCount) return bad(res, 404, 'Serviço não encontrado');
      await audit(req, 'update', 'service_catalog', req.params.id); res.json(r.rows[0]);
    } catch (e) { if (e.code === '23505') return bad(res, 409, 'Já existe um serviço com este nome'); throw e; }
  }));
  app.delete('/api/store/sales/service-items/:id', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Serviço inválido');
    const r = await q('UPDATE service_catalog SET active=false WHERE id=$1 AND tenant_id=$2 AND active RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Serviço não encontrado');
    await audit(req, 'delete', 'service_catalog', req.params.id); res.json({ deleted: true });
  }));

  // Nomes de serviço já lançados (troca de tela, troca de bateria…), os mais feitos primeiro.
  app.get('/api/store/sales/services', ...guard, route(async (req, res) => {
    const r = await q(`SELECT min(i.name) name,count(*)::int uses,(array_agg(i.unit_price_cents ORDER BY x.created_at DESC))[1] last_price_cents
      FROM sale_items i JOIN sales x ON x.id=i.sale_id WHERE x.tenant_id=$1 AND i.service AND x.canceled_at IS NULL
      GROUP BY lower(i.name) ORDER BY 2 DESC,1 LIMIT 40`, [tid(req)]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  }));

  // ---------- Vendedores ----------
  // Logins ativos da loja (dono e operadores, cadastrados na central). Pré-seleciona quem fez a última venda.
  app.get('/api/store/sales/sellers', ...guard, route(async (req, res) => {
    const u = await q("SELECT id,name,role FROM users WHERE (tenant_id = $1 OR (login_kind = 'pin' AND $1 = ANY(network_unit_ids))) AND active AND role IN ('owner','operator') ORDER BY lower(name)", [tid(req)]);
    const last = await q('SELECT seller_id FROM sales WHERE tenant_id=$1 AND seller_id IS NOT NULL ORDER BY created_at DESC LIMIT 1', [tid(req)]);
    const lastId = last.rows[0]?.seller_id;
    res.set('Cache-Control', 'no-store');
    res.json({ sellers: u.rows, last_seller_id: u.rows.some(x => x.id === lastId) ? lastId : null, me: req.user.id });
  }));

  // ---------- Vendas ----------
  // Corpo da venda (também guardado nas vendas "a receber", sem a forma de pagamento).
  const saleSchema = z.object({
      customer_id: uuid.optional(),
      new_customer: newCustomerSchema.optional(),
      anonymous: z.boolean().default(false),
      total_cents: cents.min(1).optional(),
      // Item de produto (preço do cadastro, ou unit_price_cents se o vendedor mudou) ou linha avulsa (nome + preço).
      items: z.array(z.union([
        // gift: brinde dado junto com um serviço desta venda (película aplicada de graça): preço zero, baixa no estoque.
        // discount_cents: desconto só nesta peça (em centavos, sobre a linha inteira: preço × quantidade).
        z.object({ product_id: uuid, quantity: z.number().int().min(1).max(9999), unit_price_cents: cents.optional(), variant_name: z.string().trim().min(1).max(80).optional(), gift: z.boolean().optional(), discount_cents: cents.optional() }).strict(),
        z.object({ name: z.string().trim().min(1).max(120), quantity: z.number().int().min(1).max(9999), unit_price_cents: cents }).strict(),
        // Serviço: preço cobrado, custo, fornecedor, aparelho e garantia. part_id = peça do estoque usada (baixa 1).
        // catalog_id: serviço cadastrado (pet shop: adicional ou principal, para comissão e metas).
        z.object({ service: z.string().trim().min(2).max(120), unit_price_cents: cents, cost_cents: cents.nullable().optional(), supplier: z.string().trim().max(80).optional(),
          device_model: z.string().trim().max(80).optional(), part_id: uuid.optional(), part_none: z.boolean().optional(), warranty_days: z.number().int().min(0).max(3650).optional(), catalog_id: uuid.optional(),
          // Custo do Uber moto/motoboy deste serviço (gasto da loja; só abate do lucro).
          ride_cost_cents: cents.max(10000000).nullable().optional() }).strict()
      ])).min(1).max(200).optional(),
      discount_cents: cents.optional(),
      // Desconto lojista: CNPJ já consultado (ATIVO) em /api/store/wholesale/cnpj. O servidor calcula o desconto de cada
      // peça pela categoria da rede; não vai junto com desconto manual (por peça ou da venda).
      wholesale_cnpj: z.string().trim().max(30).optional(),
      // Desconto acima do limite da forma de pagamento (rede com discount_policy): funcionária (PIN dela) ou supervisão (PIN + motivo).
      discount_auth: z.object({ kind: z.enum(['employee', 'supervisor']), person_id: uuid.optional(), pin: z.string().regex(/^\d{4}$/).optional(), reason: z.string().trim().max(120).optional(), request_id: uuid.optional() }).strict().refine(a => !!a.pin !== !!a.request_id, 'Autorização: PIN da supervisão ou pedido aprovado').optional(),
      // Acréscimo (valor à parte) e frete: valores livres somados ao total da venda (o contrário do desconto).
      surcharge_cents: cents.optional(),
      shipping_cents: cents.optional(),
      seller_id: uuid.optional(),
      // Quiosque (rede): a vendedora confirma a venda com o PIN de 4 dígitos.
      seller_pin: z.string().regex(/^\d{4}$/).optional(),
      // Pinpad fora do ar: pago na maquininha avulsa; fica pendente de conciliação (ECONF). offline_auth = autorização do comprovante.
      offline_payment: z.boolean().optional(),
      offline_auth: z.string().trim().max(40).optional(),
      // Parcelas no crédito (pinpad ou maquininha avulsa). Só vale quando há crédito na venda.
      installments: z.number().int().min(1).max(12).optional(),
      // Venda de outro dia (boleta do período sem sistema): data em que aconteceu, até 60 dias atrás.
      sold_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      // TEF Stone (AutoTEF): cobranças aprovadas no pinpad (registradas antes em /api/store/tef/transactions).
      tef_transaction_ids: z.array(uuid).min(1).max(5).optional(),
      // Só conferir (nada é gravado): o caixa pergunta ao servidor se a venda passa ANTES de cobrar no pinpad,
      // para não acontecer de a Stone aprovar e a venda ser recusada depois (cliente cobrada sem venda).
      check_only: z.boolean().optional(),
      payment_method: METHOD.optional(),
      // Pagamento dividido (2 a 5 formas diferentes); a soma tem que dar o total cobrado (já com desconto e cashback).
      // Pagamento dividido. Crédito pode aparecer mais de uma vez (um cartão em 2x, outro em 4x): cada um com suas parcelas.
      payments: z.array(z.object({ method: METHOD, amount_cents: z.number().int().min(1).max(100000000), installments: z.number().int().min(1).max(12).optional() }).strict()).min(2).max(6).optional(),
      description: z.string().trim().max(300).default(''),
      order_id: uuid.optional(),
      // Saldo de cashback que o cliente quis usar nesta venda (abate do total; o resto é pago na forma escolhida).
      cashback_use_cents: cents.optional(),
      // Troco que o cliente pediu para deixar no saldo de cashback (venda com dinheiro; o dinheiro fica na gaveta).
      change_to_cashback_cents: z.number().int().min(1).max(50000).optional(),
      // Crédito de troca da cliente (devolução/troca): abate do total, pode cobrir a venda inteira.
      credit_use_cents: cents.optional(),
      // Abrir junto o pedido ao vivo (acompanhamento com câmera) deste atendimento.
      live_order: z.object({ process_id: uuid, details: (orderDetails || z.object({}).passthrough()).default({}) }).strict().optional()
    }).strict();
  app.post('/api/store/sales', ...guard, route(async (req, res) => {
    const v = valid(saleSchema, req, res); if (!v) return;
    return createSale(req, res, v, null);
  }));
  // Cobrança Pix pela InfinitePay (só nas lojas com a chave no servidor).
  const { infinitePayOn } = registerInfinitePay(app, { q, route, bad, valid, audit, guard, tid, saleSchema, createSale });
  // ---------- Vendas a receber ----------
  // O cliente deixa o pet (ou leva algo) e paga depois: a venda fica guardada com itens, cliente, vendedor e
  // pedido; ao receber, vira uma venda normal no caixa aberto (cashback, fidelidade e estoque nesse momento).
  const pendingSchema = saleSchema.omit({ payment_method: true, payments: true, cashback_use_cents: true, change_to_cashback_cents: true, credit_use_cents: true, anonymous: true, surcharge_cents: true, shipping_cents: true, wholesale_cnpj: true });
  const PENDING_SELECT = `SELECT p.id,p.number,p.customer_id,p.order_id,p.seller_id,p.total_cents,p.description,p.payload,p.created_at,
      c.name customer_name,c.phone customer_phone,o.order_number,o.status order_status,o.details->>'pet_name' pet_name,
      s.name seller_name,u.name created_by_name
    FROM pending_sales p JOIN customers c ON c.id=p.customer_id LEFT JOIN orders o ON o.id=p.order_id AND o.deleted_at IS NULL
    LEFT JOIN users s ON s.id=p.seller_id LEFT JOIN users u ON u.id=p.created_by`;
  app.post('/api/store/sales/pending', ...guard, route(async (req, res) => {
    let v = valid(pendingSchema, req, res); if (!v) return;
    if (!v.customer_id === !v.new_customer) return bad(res, 400, 'Escolha o cliente (venda a receber precisa de cliente)');
    if (v.items && v.total_cents != null) return bad(res, 400, 'Com produtos, o total é calculado pelos itens');
    if (!v.items && v.total_cents == null) return bad(res, 400, 'Informe o valor da venda ou os itens');
    if (v.items?.some(it => it.discount_cents)) return bad(res, 400, 'Desconto por peça não vale na venda a receber: use o desconto da venda.');
    if (req.user.access_level === 'basic' && v.discount_cents) return bad(res, 403, 'Operador novato não pode dar desconto. Peça a um operador livre ou ao dono.');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('fp-pending:'||$1))", [tid(req)]);
      const sellerId = v.seller_id || req.user.id;
      if (!(await c.query("SELECT 1 FROM users WHERE id=$1 AND (tenant_id = $2 OR (login_kind = 'pin' AND $2 = ANY(network_unit_ids))) AND active AND role IN ('owner','operator')", [sellerId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Vendedor inválido. Atualize a página.'); }
      let customerId = v.customer_id || null;
      if (customerId && !(await c.query('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [customerId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Cliente inválido'); }
      if (v.new_customer) {
        customerId = (await saveNewCustomer(c, tid(req), v.new_customer)).id;
      }
      if (v.order_id && !(await c.query('SELECT 1 FROM orders WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.order_id, tid(req), customerId])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Pedido não pertence a este cliente'); }
      let liveOrder = null;
      if (v.live_order) {
        if (v.order_id) { await c.query('ROLLBACK'); return bad(res, 400, 'Escolha: pagamento de um pedido existente ou abrir pedido novo, não os dois.'); }
        if (!customerId) { await c.query('ROLLBACK'); return bad(res, 400, 'Pedido ao vivo precisa de cliente.'); }
        liveOrder = await createLiveOrder(c, tid(req), customerId, v.live_order.process_id, v.live_order.details);
        if (!liveOrder) { await c.query('ROLLBACK'); return bad(res, 400, 'Processo do pedido inválido. Atualize a página.'); }
        await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'create', 'order', liveOrder.id]);
        v = { ...v, order_id: liveOrder.id };
      }
      // Total para a lista (o valor final é recalculado ao receber, com os preços dos produtos nesse dia).
      let total = v.total_cents ?? 0;
      if (v.items) {
        const ids = [...new Set(v.items.filter(it => it.product_id).map(it => it.product_id))];
        const p = ids.length ? await c.query('SELECT id,price_cents FROM products WHERE tenant_id=$1 AND active AND id=ANY($2::uuid[])', [tid(req), ids]) : { rows: [], rowCount: 0 };
        if (p.rowCount !== ids.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Produto não encontrado ou excluído. Atualize a venda.'); }
        const catIds = [...new Set(v.items.filter(it => it.catalog_id).map(it => it.catalog_id))];
        if (catIds.length && (await c.query('SELECT count(*)::int n FROM service_catalog WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [tid(req), catIds])).rows[0].n !== catIds.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Serviço cadastrado não encontrado. Atualize a venda.'); }
        const price = new Map(p.rows.map(x => [x.id, x.price_cents]));
        total = v.items.reduce((a, it) => a + (it.gift ? 0 : (it.unit_price_cents ?? price.get(it.product_id) ?? 0) * (it.quantity || 1)), 0) - (v.discount_cents || 0);
      }
      if (total < 1 || total > 100000000) { await c.query('ROLLBACK'); return bad(res, 400, 'Total da venda inválido (confira preços e quantidades)'); }
      const { new_customer, live_order, seller_pin, ...payload } = v; payload.customer_id = customerId; payload.seller_id = sellerId;
      const n = (await c.query('SELECT coalesce(max(number),0)+1 n FROM pending_sales WHERE tenant_id=$1', [tid(req)])).rows[0].n;
      const row = (await c.query(`INSERT INTO pending_sales(tenant_id,number,customer_id,order_id,seller_id,payload,total_cents,description,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [tid(req), n, customerId, v.order_id || null, sellerId, JSON.stringify(payload), total, v.description || '', req.user.id])).rows[0];
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'create', 'pending_sale', row.id]);
      await c.query('COMMIT');
      if (liveOrder) await savePetFromOrder?.(q, tid(req), customerId, v.live_order.details).catch(e => console.error('Ficha do pet não salva:', e.code || e.message));
      res.status(201).json({ ...(await q(PENDING_SELECT + ' WHERE p.id=$1', [row.id])).rows[0], live_order: liveOrder });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  app.get('/api/store/sales/pending', ...guard, route(async (req, res) => {
    const r = await q(PENDING_SELECT + ' WHERE p.tenant_id=$1 AND p.paid_sale_id IS NULL AND p.canceled_at IS NULL ORDER BY p.created_at', [tid(req)]);
    const cb = await cashbackFor(tid(req), [...new Set(r.rows.map(x => x.customer_id))]);
    res.set('Cache-Control', 'no-store');
    res.json(r.rows.map(x => ({ ...x, cashback: cb.get(x.customer_id) })));
  }));
  // Receber: forma de pagamento (ou dividido), cashback e vendedor (se mudar). Vira venda no caixa aberto.
  app.post('/api/store/sales/pending/:id/pay', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    // discount_cents: desconto dado na hora de receber (valor livre; soma com o desconto que já veio na venda guardada).
    const pay = valid(z.object({ payment_method: METHOD.optional(), payments: saleSchema.shape.payments, cashback_use_cents: cents.optional(), discount_cents: cents.optional(), seller_id: uuid.optional(), seller_pin: z.string().regex(/^\d{4}$/).optional() }).strict(), req, res); if (!pay) return;
    const p = (await q('SELECT payload FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL', [req.params.id, tid(req)])).rows[0];
    if (!p) return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Atualize a lista.');
    const { discount_cents: extraDisc = 0, ...payRest } = pay;
    let payload = p.payload;
    if (extraDisc) {
      // Venda guardada só com valor (sem itens): o valor vira um item, para o desconto valer (Alê Pet's, 05/12/2026).
      if (!Array.isArray(payload.items)) { const { total_cents, ...rest } = payload; payload = { ...rest, items: [{ name: String(payload.description || 'Valor avulso').slice(0, 120), quantity: 1, unit_price_cents: total_cents }] }; }
      payload = { ...payload, discount_cents: (payload.discount_cents || 0) + extraDisc };
    }
    const merged = saleSchema.safeParse({ ...payload, ...payRest });
    if (!merged.success) return bad(res, 400, 'Dados da venda inválidos');
    return createSale(req, res, merged.data, req.params.id);
  }));
  // Abrir o pedido (acompanhamento) de uma venda que ficou em "A receber" sem pedido: um pedido por pet.
  // O primeiro fica ligado à venda (ao receber, a venda aponta para ele); os outros ficam como pedidos do mesmo tutor.
  app.post('/api/store/sales/pending/:id/open-order', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ process_id: uuid }).strict(), req, res); if (!v) return;
    const c = await db.connect(); const created = [];
    try {
      await c.query('BEGIN');
      const p = (await c.query('SELECT id,number,customer_id,payload,order_id FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [req.params.id, tid(req)])).rows[0];
      if (!p) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Atualize a lista.'); }
      if (p.order_id) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já tem pedido aberto. Atualize a lista.'); }
      const pet = (await c.query('SELECT niche FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.niche === 'pet';
      const items = (p.payload?.items || []).filter(it => it.service || it.name);
      const groups = new Map();
      for (const it of items) { const who = String(it.device_model || '').trim(), key = who.toLocaleLowerCase('pt-BR'); if (!groups.has(key)) groups.set(key, { who, names: [] }); groups.get(key).names.push(String(it.service || it.name).trim()); }
      if (!groups.size) groups.set('', { who: '', names: [p.payload?.description || p.description || ''].filter(Boolean) });
      const pets = pet ? (await c.query('SELECT name,species,breed,size FROM customer_pets WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL', [tid(req), p.customer_id])).rows : [];
      for (const g of groups.values()) {
        const service = g.names.join(' + ').slice(0, 300);
        let details;
        if (pet) { const f = pets.find(x => x.name.trim().toLocaleLowerCase('pt-BR') === g.who.toLocaleLowerCase('pt-BR')) || {}; details = { item_type: 'pet', pet_name: g.who.slice(0, 80), species: f.species || '', breed: f.breed || '', size: f.size || '', service }; }
        else details = { model: g.who.slice(0, 120), service };
        const d = orderDetails ? orderDetails.safeParse(details) : { success: true, data: details };
        const o = await createLiveOrder(c, tid(req), p.customer_id, v.process_id, d.success ? d.data : details);
        if (!o) { await c.query('ROLLBACK'); return bad(res, 400, 'Processo do pedido inválido. Atualize a página.'); }
        await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'create', 'order', o.id]);
        created.push({ ...o, pet_name: pet ? g.who : '', details });
      }
      await c.query(`UPDATE pending_sales SET order_id=$1::uuid, payload=payload||jsonb_build_object('order_id',$1::text) WHERE id=$2`, [created[0].id, p.id]);
      await c.query('COMMIT');
      if (pet) for (const o of created) if (o.pet_name) await savePetFromOrder?.(q, tid(req), p.customer_id, o.details).catch(e => console.error('Ficha do pet não salva:', e.code || e.message));
      res.status(201).json({ number: p.number, orders: created.map(({ details, ...o }) => o) });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // Tirar um item da venda a receber (ex.: a cliente desistiu da tosa higiênica). Se era o último, cancela-se a venda.
  app.post('/api/store/sales/pending/:id/remove-item', ...full, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ index: z.number().int().min(0).max(199) }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = (await c.query('SELECT id,payload,order_id FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [req.params.id, tid(req)])).rows[0];
      if (!p) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Atualize a lista.'); }
      const items = Array.isArray(p.payload.items) ? p.payload.items : [];
      if (!items[v.index]) { await c.query('ROLLBACK'); return bad(res, 400, 'Item não encontrado. Atualize a lista.'); }
      if (items.length < 2) { await c.query('ROLLBACK'); return bad(res, 400, 'É o único item: para tirar, cancele a venda a receber.'); }
      const removed = items[v.index], rest = items.filter((_, n) => n !== v.index);
      // Brinde que ia junto com serviço: se não sobrar serviço, sai também.
      const left = rest.some(it => it.service) ? rest : rest.filter(it => !it.gift);
      const ids = [...new Set(left.filter(it => it.product_id).map(it => it.product_id))];
      const price = new Map((ids.length ? (await c.query('SELECT id,price_cents FROM products WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [tid(req), ids])).rows : []).map(x => [x.id, x.price_cents]));
      const gross = left.reduce((a, it) => a + (it.gift ? 0 : (it.unit_price_cents ?? price.get(it.product_id) ?? 0) * (it.quantity || 1)), 0);
      const payload = { ...p.payload, items: left };
      if ((payload.discount_cents || 0) >= gross) delete payload.discount_cents; // desconto maior que o que sobrou não vale
      const total = gross - (payload.discount_cents || 0);
      if (total < 1) { await c.query('ROLLBACK'); return bad(res, 400, 'Sem valor a receber depois de tirar o item: cancele a venda a receber.'); }
      await c.query('UPDATE pending_sales SET payload=$1,total_cents=$2 WHERE id=$3', [JSON.stringify(payload), total, p.id]);
      // O pedido ao vivo passa a mostrar só os serviços que ficaram.
      if (p.order_id) await c.query(`UPDATE orders SET details=jsonb_set(details,'{service}',to_jsonb($1::text)) WHERE id=$2 AND tenant_id=$3`, [left.filter(it => it.service).map(it => it.service).join(' + ').slice(0, 300), p.order_id, tid(req)]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'remove_item', 'pending_sale', p.id]);
      await c.query('COMMIT');
      res.json({ ...(await q(PENDING_SELECT + ' WHERE p.id=$1', [p.id])).rows[0], removed: removed.service || removed.name || 'Produto' });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  // Incluir itens numa venda a receber (ex.: o cliente pediu uma hidratação depois de deixar o pet).
  // Só enquanto não foi recebida; venda recebida se cancela (com motivo) e se lança de novo.
  app.post('/api/store/sales/pending/:id/add-items', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ items: saleSchema.shape.items.unwrap(), description: z.string().trim().max(300).optional() }).strict(), req, res); if (!v) return;
    if (v.items.some(it => it.discount_cents)) return bad(res, 400, 'Desconto por peça não vale na venda a receber: use o desconto da venda.');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const p = (await c.query('SELECT id,payload,order_id,description FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [req.params.id, tid(req)])).rows[0];
      if (!p) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Se já foi recebida, cancele a venda (com o motivo) e lance outra.'); }
      // Venda guardada só com valor (sem itens): o valor vira um item, para somar com os novos.
      const old = Array.isArray(p.payload.items) ? p.payload.items
        : [{ name: (p.payload.description || 'Valor avulso').slice(0, 120), quantity: 1, unit_price_cents: p.payload.total_cents }];
      const items = [...old, ...v.items];
      if (items.length > 200) { await c.query('ROLLBACK'); return bad(res, 400, 'Limite de 200 itens por venda.'); }
      const ids = [...new Set(items.filter(it => it.product_id).map(it => it.product_id))];
      const pr = ids.length ? await c.query('SELECT id,price_cents,active FROM products WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [tid(req), ids]) : { rows: [] };
      const newIds = new Set(v.items.filter(it => it.product_id).map(it => it.product_id));
      if ([...newIds].some(id => !pr.rows.some(x => x.id === id && x.active))) { await c.query('ROLLBACK'); return bad(res, 400, 'Produto não encontrado ou excluído. Atualize a venda.'); }
      const catIds = [...new Set(v.items.filter(it => it.catalog_id).map(it => it.catalog_id))];
      if (catIds.length && (await c.query('SELECT count(*)::int n FROM service_catalog WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [tid(req), catIds])).rows[0].n !== catIds.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Serviço cadastrado não encontrado. Atualize a venda.'); }
      const price = new Map(pr.rows.map(x => [x.id, x.price_cents]));
      const total = items.reduce((a, it) => a + (it.gift ? 0 : (it.unit_price_cents ?? price.get(it.product_id) ?? 0) * (it.quantity || 1)), 0) - (p.payload.discount_cents || 0);
      if (total < 1 || total > 100000000) { await c.query('ROLLBACK'); return bad(res, 400, 'Total da venda inválido (confira preços e quantidades)'); }
      const description = [p.payload.description, v.description].filter(Boolean).join(' · ').slice(0, 300);
      const { total_cents, ...rest } = p.payload;
      const payload = { ...rest, items, description };
      await c.query('UPDATE pending_sales SET payload=$1,total_cents=$2,description=$3 WHERE id=$4', [JSON.stringify(payload), total, description, p.id]);
      // O pedido ao vivo passa a mostrar todos os serviços.
      if (p.order_id && v.items.some(it => it.service)) await c.query(`UPDATE orders SET details=jsonb_set(details,'{service}',to_jsonb($1::text)) WHERE id=$2 AND tenant_id=$3`,
        [items.filter(it => it.service).map(it => it.service).join(' + ').slice(0, 300), p.order_id, tid(req)]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'add_items', 'pending_sale', p.id]);
      await c.query('COMMIT');
      res.json({ ...(await q(PENDING_SELECT + ' WHERE p.id=$1', [p.id])).rows[0], added: v.items.length });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
  app.post('/api/store/sales/pending/:id/cancel', ...full, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ reason: z.string().trim().min(3).max(200) }).strict(), req, res); if (!v) return;
    const r = await q('UPDATE pending_sales SET canceled_at=now(),canceled_by=$3,cancel_reason=$4 WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL RETURNING id', [req.params.id, tid(req), req.user.id, v.reason]);
    if (!r.rowCount) return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Atualize a lista.');
    await audit(req, 'cancel', 'pending_sale', req.params.id); res.json({ canceled: true });
  }));

  // ---------- Serviços do dia / período ----------
  // Para a atendente conferir no fim do dia: cada serviço lançado (pago ou a receber) e os pedidos
  // abertos no dia que ainda não têm venda lançada. Com from/to (até 366 dias) serve para calcular a
  // comissão de um período. addon: pago = gravado na venda; a receber = cadastro atual do serviço.
  app.get('/api/store/sales/day-services', ...guard, route(async (req, res) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const from = String(req.query.from || req.query.day || today), to = String(req.query.to || req.query.day || from);
    if (![from, to].every(d => dayField.safeParse(d).success && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d)) return bad(res, 400, 'Data inválida');
    if (to < from) return bad(res, 400, 'A data final é antes da inicial');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) return bad(res, 400, 'Escolha um período de até 1 ano');
    const tz = TZ.replace(/'/g, '');
    const inRange = col => `(${col} AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date`;
    const args = [tid(req), from, to];
    const [paid, pending, orders, sellers] = await Promise.all([
      q(`SELECT x.id sale_id,x.sale_number,x.created_at,x.payment_method,x.payments,x.customer_id,c.name customer_name,c.phone customer_phone,x.seller_id,u.name seller_name,
          i.id item_id,i.name service,i.device_model pet,i.total_cents,i.addon,i.warranty_days,o.order_number,so.id os_id,so.number os_number
        FROM sale_items i JOIN sales x ON x.id=i.sale_id LEFT JOIN customers c ON c.id=x.customer_id LEFT JOIN users u ON u.id=x.seller_id LEFT JOIN orders o ON o.id=x.order_id
          LEFT JOIN pending_sales ps ON ps.paid_sale_id=x.id LEFT JOIN service_orders so ON so.pending_sale_id=ps.id
        WHERE x.tenant_id=$1 AND i.service AND x.canceled_at IS NULL AND ${inRange('x.created_at')} ORDER BY x.created_at,i.position`, args),
      q(`SELECT p.id pending_id,p.number,p.created_at,p.customer_id,c.name customer_name,c.phone customer_phone,p.seller_id,u.name seller_name,o.order_number,
          coalesce(it.e->>'service',p.description,'Valor avulso') service,it.e->>'device_model' pet,coalesce((it.e->>'unit_price_cents')::int,p.total_cents) total_cents,
          (it.e->>'warranty_days')::int warranty_days,so.id os_id,so.number os_number,coalesce(sc.addon,false) addon
        FROM pending_sales p JOIN customers c ON c.id=p.customer_id LEFT JOIN users u ON u.id=p.seller_id LEFT JOIN orders o ON o.id=p.order_id
          LEFT JOIN service_orders so ON so.pending_sale_id=p.id
        LEFT JOIN LATERAL (SELECT e FROM jsonb_array_elements(coalesce(p.payload->'items','[]'::jsonb)) e WHERE e ? 'service') it ON true
        LEFT JOIN service_catalog sc ON sc.tenant_id=p.tenant_id AND it.e->>'catalog_id' ~ '^[0-9a-fA-F-]{36}$' AND sc.id=(it.e->>'catalog_id')::uuid
        WHERE p.tenant_id=$1 AND p.paid_sale_id IS NULL AND p.canceled_at IS NULL AND ${inRange('p.created_at')}
          AND (it.e IS NOT NULL OR NOT (p.payload ? 'items')) ORDER BY p.created_at`, args),
      q(`SELECT o.id,o.order_number,o.created_at,o.status,o.customer_id,c.name customer_name,o.details->>'pet_name' pet,o.details->>'service' service
        FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
        WHERE o.tenant_id=$1 AND o.deleted_at IS NULL AND ${inRange('o.created_at')}
          AND NOT EXISTS(SELECT 1 FROM sales x WHERE x.order_id=o.id AND x.canceled_at IS NULL)
          AND NOT EXISTS(SELECT 1 FROM pending_sales p WHERE p.order_id=o.id AND p.canceled_at IS NULL)
        ORDER BY o.created_at`, args),
      // Percentual de comissão para pré-preencher a calculadora: o dono vê de todos; o operador, só o dele.
      q(`SELECT id,name,commission_percent::float percent,commission_base base FROM users
        WHERE tenant_id=$1 AND role IN ('owner','operator') AND ($2::boolean OR id=$3) ORDER BY lower(name)`, [tid(req), req.user.role === 'owner', req.user.id])
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ day: from, from, to, today, paid: paid.rows, pending: pending.rows, orders_without_sale: orders.rows, commissions: sellers.rows });
  }));

  // Registra a venda. pendingId: recebimento de uma venda "a receber" (fica paga na mesma transação).
  // opts.pixCharge: cobrança Pix da InfinitePay já paga; o total tem que ser o valor pago e o vínculo é gravado junto.
  async function createSale(req, res, v, pendingId, opts = {}) {
    if (!v.payment_method === !v.payments) return bad(res, 400, 'Escolha a forma de pagamento');
    if (v.payments) {
      const once = v.payments.filter(p => p.method !== 'credit').map(p => p.method);
      if (new Set(once).size !== once.length) return bad(res, 400, 'Cada forma de pagamento só pode aparecer uma vez (só o crédito pode repetir, um por cartão)');
      if (v.payments.some(p => p.installments > 1 && p.method !== 'credit')) return bad(res, 400, 'Parcelamento só no crédito');
      for (const p of v.payments) if (p.method !== 'credit' || p.installments === 1) delete p.installments;
    }
    if (v.cashback_use_cents && !v.customer_id) return bad(res, 400, 'Cashback só pode ser usado por cliente já cadastrado');
    if (v.credit_use_cents && !v.customer_id) return bad(res, 400, 'Crédito de troca só pode ser usado por cliente já cadastrada');
    if (v.change_to_cashback_cents) {
      if (!v.customer_id && !v.new_customer) return bad(res, 400, 'Para deixar o troco no cashback, identifique o cliente');
      if (v.sold_on || pendingId || opts.pixCharge) return bad(res, 400, 'Troco no cashback só em venda do caixa de hoje paga em dinheiro');
      if (!(v.payments ? v.payments.some(p => p.method === 'cash') : v.payment_method === 'cash')) return bad(res, 400, 'Troco no cashback só quando há pagamento em dinheiro');
    }
    if ([v.customer_id, v.new_customer, v.anonymous || undefined].filter(Boolean).length !== 1) return bad(res, 400, 'Escolha o cliente da venda');
    if (v.order_id && !v.customer_id) return bad(res, 400, 'Pedido exige cliente');
    if (v.items && v.total_cents != null) return bad(res, 400, 'Com produtos, o total é calculado pelos itens');
    if (!v.items && v.total_cents == null) return bad(res, 400, 'Informe o valor da venda ou os produtos');
    if (v.discount_cents && !v.items) return bad(res, 400, 'Desconto é só para venda com produtos; sem produtos, digite o valor final');
    // Acréscimo e frete: somam ao total depois do desconto, do cashback e do crédito de troca (que valem só sobre as peças).
    const surcharge = v.surcharge_cents || 0, shipping = v.shipping_cents || 0, extras = surcharge + shipping;
    if (extras && !v.items) return bad(res, 400, 'Acréscimo e frete são só para venda com produtos; sem produtos, digite o valor final');
    if (v.wholesale_cnpj) {
      if (!v.items || pendingId) return bad(res, 400, 'Desconto lojista só em venda com peças, no caixa');
      if (v.discount_cents || v.items.some(it => it.discount_cents)) return bad(res, 400, 'Desconto lojista não soma com outro desconto: tire o desconto manual');
    }
    if (req.user.access_level === 'basic' && (v.discount_cents || v.items?.some(it => it.discount_cents))) return bad(res, 403, 'Operador novato não pode dar desconto. Peça a um operador livre ou ao dono.');
    // Venda de outro dia: fora do caixa de hoje, sem pinpad, sem maquininha pendente, sem cashback e sem NFC-e.
    const back = !!v.sold_on;
    if (back) {
      if (v.tef_transaction_ids || v.offline_payment || v.cashback_use_cents || v.credit_use_cents || v.order_id || v.live_order || pendingId || opts.pixCharge) return bad(res, 400, 'Venda de outro dia não usa pinpad, maquininha pendente, cashback, pedido nem venda a receber');
      const ok = (await q(`SELECT $1::date < (now() AT TIME ZONE $2)::date AND $1::date >= (now() AT TIME ZONE $2)::date - 60 ok`, [v.sold_on, TZ]).catch(() => ({ rows: [{ ok: false }] }))).rows[0].ok;
      if (!ok) return bad(res, 400, 'A data da venda de outro dia tem que ser de ontem para trás, até 60 dias');
    }
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('fp-sale:'||$1))", [tid(req)]);
      const s = back ? { rowCount: 1, rows: [{ id: null }] } : await c.query(`SELECT id FROM cash_sessions WHERE tenant_id=$1 AND status='open'`, [tid(req)]);
      if (!s.rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Abra o caixa antes de registrar vendas'); }
      if (pendingId && !(await c.query('SELECT 1 FROM pending_sales WHERE id=$1 AND tenant_id=$2 AND paid_sale_id IS NULL AND canceled_at IS NULL FOR UPDATE', [pendingId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Esta venda já foi recebida ou cancelada. Atualize a lista.'); }
      const sellerId = v.seller_id || req.user.id;
      if (!(await c.query("SELECT 1 FROM users WHERE id=$1 AND (tenant_id = $2 OR (login_kind = 'pin' AND $2 = ANY(network_unit_ids))) AND active AND role IN ('owner','operator')", [sellerId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Vendedor inválido. Atualize a página.'); }
      // Unidade de rede (quiosque): a venda só grava com a vendedora escolhida e o PIN dela.
      const pinSales = req.user.kiosk || (await c.query('SELECT pin_sales FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.pin_sales;
      if (pinSales) {
        if (!v.seller_id) { await c.query('ROLLBACK'); return bad(res, 400, 'Toque no nome de quem está vendendo e digite o PIN'); }
        if (!(await pinOk(c, bcrypt, v.seller_id, v.seller_pin))) { await c.query('ROLLBACK'); return bad(res, 401, 'PIN da vendedora incorreto'); }
      }
      let customerId = v.customer_id || null, created = false;
      if (customerId && !(await c.query('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [customerId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Cliente inválido'); }
      if (v.new_customer) {
        const nc = await saveNewCustomer(c, tid(req), v.new_customer); customerId = nc.id; created = nc.created;
      }
      if (v.order_id && !(await c.query('SELECT 1 FROM orders WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.order_id, tid(req), customerId])).rowCount) { await c.query('ROLLBACK'); return bad(res, 400, 'Pedido não pertence a este cliente'); }
      let liveOrder = null;
      if (v.live_order) {
        if (v.order_id) { await c.query('ROLLBACK'); return bad(res, 400, 'Escolha: pagamento de um pedido existente ou abrir pedido novo, não os dois.'); }
        if (!customerId) { await c.query('ROLLBACK'); return bad(res, 400, 'Pedido ao vivo precisa de cliente.'); }
        liveOrder = await createLiveOrder(c, tid(req), customerId, v.live_order.process_id, v.live_order.details);
        if (!liveOrder) { await c.query('ROLLBACK'); return bad(res, 400, 'Processo do pedido inválido. Atualize a página.'); }
        await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'create', 'order', liveOrder.id]);
        v = { ...v, order_id: liveOrder.id };
      }
      // Itens: nome, código e custo vêm do cadastro; o preço é o do cadastro, a não ser que o vendedor
      // tenha mudado (unit_price_cents). O mesmo produto com o mesmo preço soma. O desconto geral é
      // distribuído entre os itens, para cada linha mostrar o valor de fato cobrado.
      let items = [], total = v.total_cents, description = v.description, saleDisc = 0, ws = null, discAuth = null;
      if (v.items) {
        const ids = [...new Set(v.items.filter(it => it.product_id).map(it => it.product_id))];
        const p = ids.length ? await c.query('SELECT id,name,barcode,price_cents,cost_cents,ask_variant,variant_stock,cashback,family FROM products WHERE tenant_id=$1 AND active AND id=ANY($2::uuid[])', [tid(req), ids]) : { rows: [], rowCount: 0 };
        if (p.rowCount !== ids.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Produto não encontrado ou excluído. Atualize a venda.'); }
        const byId = new Map(p.rows.map(x => [x.id, x])), merged = new Map();
        const partIds = [...new Set(v.items.filter(it => it.part_id).map(it => it.part_id))];
        const parts = partIds.length ? await c.query(`SELECT p.id,p.name,p.cost_cents,p.device_model,s.name supplier_name FROM products p LEFT JOIN suppliers s ON s.id=p.supplier_id
          WHERE p.tenant_id=$1 AND p.active AND p.kind='part' AND p.id=ANY($2::uuid[])`, [tid(req), partIds]) : { rows: [], rowCount: 0 };
        if (parts.rowCount !== partIds.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Peça não encontrada ou excluída. Escolha a peça de novo.'); }
        const partById = new Map(parts.rows.map(x => [x.id, x]));
        // Serviço cadastrado: "adicional" é gravado como estava no cadastro na hora da venda (comissão não muda depois).
        const catIds = [...new Set(v.items.filter(it => it.catalog_id).map(it => it.catalog_id))];
        const cats = catIds.length ? await c.query('SELECT id,addon FROM service_catalog WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [tid(req), catIds]) : { rows: [], rowCount: 0 };
        if (cats.rowCount !== catIds.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Serviço cadastrado não encontrado. Atualize a venda.'); }
        const catById = new Map(cats.rows.map(x => [x.id, x]));
        if (v.items.some(it => it.gift) && !v.items.some(it => it.service)) { await c.query('ROLLBACK'); return bad(res, 400, 'Brinde só vai junto com um serviço na mesma venda'); }
        // Serviço sem peça escolhida, mas com aparelho: se uma só peça do estoque serve (ex.: Troca de tela + A12),
        // ela é usada (baixa 1 e entra na reposição), como se tivesse sido escolhida.
        let tenantParts = null;
        const autoPart = async it => {
          if (it.part_id || it.part_none || !it.device_model || !partKindFor(it.service)) return null;
          tenantParts ??= (await c.query(`SELECT p.id,p.name,p.cost_cents,p.device_model,p.stock_qty,s.name supplier_name FROM products p LEFT JOIN suppliers s ON s.id=p.supplier_id
            WHERE p.tenant_id=$1 AND p.active AND p.kind='part' AND p.device_model IS NOT NULL`, [tid(req)])).rows;
          const exact = matchParts(tenantParts, it.device_model, it.service).filter(x => x.match === 'exact');
          return exact.length === 1 ? exact[0] : null;
        };
        for (const [n, it] of v.items.entries()) {
          if (it.service) {
            // O que o operador digitou vale; o que ficou em branco vem da peça escolhida.
            const part = it.part_id ? partById.get(it.part_id) : await autoPart(it);
            merged.set('s:' + n, { id: part?.id || null, service: true, name: it.service.replace(/\s+/g, ' '), barcode: null,
              cost_cents: it.cost_cents !== undefined && it.cost_cents !== null ? it.cost_cents : part?.cost_cents ?? null,
              supplier: cleanName(it.supplier) || part?.supplier_name || null, device_model: cleanName(it.device_model) || part?.device_model || null,
              warranty_days: it.warranty_days ?? null, list_price_cents: null, unit_price_cents: it.unit_price_cents, quantity: 1, ride_cost_cents: it.ride_cost_cents || null,
              catalog_id: it.catalog_id || null, addon: !!(it.catalog_id && catById.get(it.catalog_id)?.addon), part_none: !part && !!it.part_none });
            continue;
          }
          const prod = it.product_id ? byId.get(it.product_id) : null;
          const unit = it.gift ? 0 : it.unit_price_cents ?? prod.price_cents;
          if (prod && !it.gift && unit !== prod.price_cents && req.user.access_level === 'basic') { await c.query('ROLLBACK'); return bad(res, 403, 'Operador novato não pode mudar o preço do produto. Peça a um operador livre ou ao dono.'); }
          const variant = prod?.ask_variant ? (it.variant_name || '').replace(/\s+/g, ' ') : null;
          if (prod?.ask_variant && !variant) { await c.query('ROLLBACK'); return bad(res, 400, `Informe o modelo de "${prod.name}".`); }
          const key = prod ? prod.id + ':' + (variant || '').toLowerCase() + ':' + unit + (it.gift ? ':g' : '') : 'l:' + it.name.toLowerCase() + ':' + unit;
          const cur = merged.get(key);
          const lineDisc = it.gift ? 0 : it.discount_cents || 0;
          if (it.gift && it.discount_cents) { await c.query('ROLLBACK'); return bad(res, 400, 'Brinde já sai de graça: tire o desconto dele.'); }
          if (cur) { cur.quantity += it.quantity; cur.item_disc = (cur.item_disc || 0) + lineDisc; }
          else merged.set(key, prod ? { id: prod.id, name: prod.name, variant, barcode: prod.barcode, cost_cents: prod.cost_cents, list_price_cents: prod.price_cents, unit_price_cents: unit, quantity: it.quantity, gift: !!it.gift, total_stock: prod.ask_variant && prod.variant_stock === 'total', no_cb: !prod.cashback, item_disc: lineDisc, family: prod.family }
            : { id: null, name: it.name, barcode: null, cost_cents: null, list_price_cents: null, unit_price_cents: unit, quantity: it.quantity });
        }
        items = [...merged.values()].map((x, position) => ({ ...x, total_cents: x.unit_price_cents * x.quantity, position }));
        // Desconto lojista: % da categoria de cada peça (pela tabela da rede), calculado aqui.
        if (v.wholesale_cnpj) {
          ws = await wholesaleForSale(c, tid(req), v.wholesale_cnpj);
          if (ws.error) { await c.query('ROLLBACK'); return bad(res, ws.status, ws.error); }
          for (const x of items) if (x.id && !x.service && !x.gift) x.item_disc = lineDiscount(classify(ws.rules, x), x.total_cents);
        }
        // Desconto por peça (ex.: só no brinco) sai da linha dela; o desconto da venda vale sobre o que sobrou.
        // sales.discount_cents guarda os dois somados, para relatórios, comprovante e NFC-e seguirem iguais.
        const gross = items.reduce((a, x) => a + x.total_cents, 0), disc = v.discount_cents || 0;
        const itemDisc = items.reduce((a, x) => a + (x.item_disc || 0), 0);
        const badLine = items.find(x => x.item_disc && x.item_disc >= x.total_cents);
        if (badLine) { await c.query('ROLLBACK'); return bad(res, 400, `O desconto de "${badLine.name}" não pode ser igual ou maior que o valor dela`); }
        // Quiosque: limite de desconto. Sem regra da rede: até 50% em qualquer forma. Com regra (Audace, 04/12): o % da
        // forma de pagamento (dinheiro 10%, Pix 5%, cartão 0%), funcionária até 50% ou livre com o PIN da supervisão.
        // Lojista (CNPJ) segue a tabela por categoria. Vale para cada peça e para a venda toda (peças + desconto da venda).
        if (req.user.kiosk && (itemDisc + disc > 0 || v.discount_auth)) {
          const policy = await loadPolicy(c, tid(req));
          const da = await checkDiscountAuth(c, bcrypt, tid(req), policy, v.discount_auth);
          if (da?.error) { await c.query('ROLLBACK'); return bad(res, da.status, da.error); }
          const methods = v.payments ? [...new Set(v.payments.map(p => p.method))] : [v.payment_method].filter(Boolean);
          const maxPct = ws ? KIOSK_MAX_DISCOUNT_PCT : da ? da.max_pct : methodLimit(policy, methods);
          const why = ws || da || !policy ? '' : ' (' + methods.map(m => ({ cash: 'dinheiro', pix: 'Pix', debit: 'débito', credit: 'crédito' }[m] || 'esta forma') + ' ' + (policy.by_method[m] ?? 0) + '%').join(', ') + '; acima disso: funcionária ou supervisão)';
          const overLine = items.find(x => x.item_disc > Math.floor(x.total_cents * maxPct / 100));
          if (overLine && !ws) { await c.query('ROLLBACK'); return bad(res, 403, `Desconto acima do limite em "${overLine.name}": até ${maxPct}% da peça${why}`); }
          if (itemDisc + disc > Math.floor(gross * maxPct / 100)) { await c.query('ROLLBACK'); return bad(res, 403, `Desconto acima do limite: até ${maxPct}% da venda${why}`); }
          discAuth = da;
        }
        for (const x of items) if (x.item_disc) x.total_cents -= x.item_disc;
        const net = gross - itemDisc;
        total = net - disc;
        if (items.some(x => x.quantity > 9999 || x.total_cents > 100000000) || total < 1 || total > 100000000) { await c.query('ROLLBACK'); return bad(res, 400, disc ? 'O desconto não pode ser igual ou maior que o valor dos itens' : 'Total da venda inválido (confira preços e quantidades)'); }
        if (disc) { let left = disc; items.forEach((x, i) => { const cut = i === items.length - 1 ? left : Math.min(left, Math.round(disc * x.total_cents / net)); x.total_cents -= cut; left -= cut; }); }
        saleDisc = itemDisc + disc;
        // Modelo (película/capinha): acha ou cria, com o nome já salvo (fica para sugerir nas próximas vendas).
        for (const x of items) if (x.variant) { const vr = await upsertVariant((sql, params) => c.query(sql, params), tid(req), x.id, x.variant); x.variant = vr.name; x.vid = vr.id; }
        // Serviço: fornecedor e aparelho entram (ou sobem) na lista de sugestões, com o nome como já está salvo.
        for (const x of items) if (x.service) {
          const cq = (sql, params) => c.query(sql, params);
          if (x.supplier) x.supplier = (await touchName(cq, 'suppliers', tid(req), x.supplier)).name;
          if (x.device_model) x.device_model = (await touchName(cq, 'device_models', tid(req), x.device_model)).name;
        }
        const auto = items.map(x => x.service ? x.name + (x.device_model ? ' · ' + x.device_model : '') : (x.gift ? 'brinde: ' : '') + (x.quantity > 1 ? x.quantity + 'x ' : '') + x.name + (x.variant ? ' ' + x.variant : '')).join(', ');
        // Serviço com observação: a descrição fica "Troca de tela · Galaxy A12 · cliente vai buscar amanhã".
        if (!description) description = auto.slice(0, 300);
        else if (items.some(x => x.service)) description = (auto + ' · ' + description).slice(0, 300);
      }
      // Cashback usado: confere saldo e limite por compra, abate do total (e de cada item, como o desconto).
      const cbCfg = (await c.query(`SELECT ${CB_CONFIG} FROM tenants WHERE id=$1`, [tid(req)])).rows[0];
      let cbUsed = 0, cbLots = [];
      if (v.cashback_use_cents) {
        if (!cbCfg.cashback_enabled) { await c.query('ROLLBACK'); return bad(res, 409, 'O cashback está desligado nas Configurações'); }
        // Rede: usa também o saldo gerado nas outras unidades (fichas ligadas da mesma cliente).
        const mineAll = (await linkedIds(c, tid(req), [customerId])).get(customerId);
        cbLots = (await c.query(`SELECT id,remaining_cents FROM cashback_lots WHERE customer_id=ANY($1::uuid[]) AND ${CB_ACTIVE}
          ORDER BY expires_on,created_at,id FOR UPDATE`, [mineAll])).rows;
        const allowed = cbAllowed(total, cbLots.reduce((a, l) => a + l.remaining_cents, 0), cbCfg.cashback_max_use_percent);
        if (v.cashback_use_cents > allowed) { await c.query('ROLLBACK'); return bad(res, 400, allowed ? `O cliente pode usar no máximo ${money(allowed)} de cashback nesta venda. Atualize a venda.` : 'O cliente não tem cashback disponível para esta venda. Atualize a venda.'); }
        cbUsed = v.cashback_use_cents; total -= cbUsed; spread(items, cbUsed);
      }
      // Crédito de troca: sem limite por compra (só o saldo); pode deixar o total em zero (pago todo com o crédito).
      let crUsed = 0, crLots = [];
      if (v.credit_use_cents) {
        const mineAll = (await linkedIds(c, tid(req), [customerId])).get(customerId);
        crLots = (await c.query(`SELECT id,remaining_cents FROM cashback_lots WHERE customer_id=ANY($1::uuid[]) AND ${CR_ACTIVE}
          ORDER BY expires_on,created_at,id FOR UPDATE`, [mineAll])).rows;
        const allowed = Math.max(0, Math.min(crLots.reduce((a, l) => a + l.remaining_cents, 0), total));
        if (v.credit_use_cents > allowed) { await c.query('ROLLBACK'); return bad(res, 400, allowed ? `A cliente pode usar no máximo ${money(allowed)} de crédito de troca nesta venda. Atualize a venda.` : 'A cliente não tem crédito de troca disponível. Atualize a venda.'); }
        crUsed = v.credit_use_cents; total -= crUsed; spread(items, crUsed);
        // Pago todo com o crédito: não há outra forma de pagamento.
        if (total === 0 && !extras) { if (v.payments || v.tef_transaction_ids) { await c.query('ROLLBACK'); return bad(res, 400, 'A venda já está paga com o crédito de troca: tire as outras formas'); } v.payment_method = 'other'; v.offline_payment = false; v.installments = undefined; }
      }
      if (extras) {
        total += extras;
        if (total > 100000000) { await c.query('ROLLBACK'); return bad(res, 400, 'Total da venda inválido (confira acréscimo e frete)'); }
      }
      if (opts.pixCharge && total !== opts.pixCharge.amount_cents) { await c.query('ROLLBACK'); return bad(res, 409, `O Pix pago na InfinitePay foi de ${money(opts.pixCharge.amount_cents)}, mas a venda agora dá ${money(total)} (preço, cashback ou desconto mudou). Registre a venda à mão com a forma Pix.`); }
      if (v.payments) {
        const paid = v.payments.reduce((a, p) => a + p.amount_cents, 0);
        if (paid !== total) { await c.query('ROLLBACK'); return bad(res, 400, `As formas de pagamento somam ${money(paid)}, mas o total a pagar é ${money(total)}. Confira os valores.`); }
      }
      // TEF Stone: cada forma eletrônica paga no pinpad precisa de uma cobrança aprovada, da unidade, sem venda e com o mesmo valor.
      const parts = v.payments || [{ method: v.payment_method, amount_cents: total }];
      let tefRows = [];
      if (v.tef_transaction_ids) {
        if (v.offline_payment) { await c.query('ROLLBACK'); return bad(res, 400, 'Escolha só um: pinpad ou maquininha avulsa'); }
        if (new Set(v.tef_transaction_ids).size !== v.tef_transaction_ids.length) { await c.query('ROLLBACK'); return bad(res, 400, 'Cobrança repetida'); }
        tefRows = (await c.query('SELECT * FROM tef_transactions WHERE id=ANY($1::uuid[]) AND tenant_id=$2 FOR UPDATE', [v.tef_transaction_ids, tid(req)])).rows;
        const free = parts.map(p => ({ ...p }));
        for (const t of v.tef_transaction_ids.map(i => tefRows.find(r => r.id === i))) {
          if (!t || t.status !== 'approved' || t.sale_id || t.resolved_note) { await c.query('ROLLBACK'); return bad(res, 409, 'A cobrança do pinpad não está aprovada ou já foi usada em outra venda. Confira em Pendências do pinpad.'); }
          const k = free.findIndex(p => p.method === t.method && p.amount_cents === t.amount_cents);
          if (k < 0) { await c.query('ROLLBACK'); return bad(res, 409, `O valor cobrado no pinpad (${money(t.amount_cents)} no ${t.method === 'pix' ? 'Pix' : t.method === 'credit' ? 'crédito' : 'débito'}) não bate com a venda (${money(total)}). A cobrança ficou em Pendências do pinpad para estorno.`); }
          free.splice(k, 1);
        }
      }
      if (req.user.kiosk && !v.offline_payment && !opts.pixCharge && !back && !v.check_only) {
        const mode = (await c.query('SELECT tef_mode FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.tef_mode || 'off';
        // Parte de R$ 0,00 (peça paga inteira com crédito de troca) não passa pelo pinpad. Aquiraz, 04/12/2026.
        const paid = tefRows.map(t => t.method);
        if (mode !== 'off' && parts.some(p => p.amount_cents > 0 && ['credit', 'debit', 'pix'].includes(p.method) && !paid.includes(p.method))) { await c.query('ROLLBACK'); return bad(res, 400, 'Cobre no pinpad antes de finalizar (ou marque "Pinpad fora do ar" se cobrou na maquininha avulsa)'); }
      }
      const n = (await c.query('SELECT coalesce(max(sale_number),0)+1 n FROM sales WHERE tenant_id=$1', [tid(req)])).rows[0].n;
      const sale = (await c.query(`INSERT INTO sales(tenant_id,session_id,sale_number,customer_id,order_id,total_cents,discount_cents,payment_method,description,created_by,seller_id,cashback_used_cents,created_at,backdated_at,backdated_by,credit_used_cents)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $13::date IS NULL THEN now() ELSE ($13::date + time '12:00') AT TIME ZONE $14 END,CASE WHEN $13::date IS NULL THEN NULL ELSE now() END,CASE WHEN $13::date IS NULL THEN NULL ELSE $11::uuid END,$15) RETURNING *`,
        [tid(req), s.rows[0].id, n, customerId, v.order_id || null, total, v.items ? saleDisc : 0, v.payments ? 'mixed' : v.payment_method, description, req.user.id, sellerId, cbUsed, back ? v.sold_on : null, TZ, crUsed])).rows[0];
      if (v.payments) { sale.payments = v.payments; await c.query('UPDATE sales SET payments=$2 WHERE id=$1', [sale.id, JSON.stringify(v.payments)]); }
      if (extras) { await c.query('UPDATE sales SET surcharge_cents=$2,shipping_cents=$3 WHERE id=$1', [sale.id, surcharge, shipping]); sale.surcharge_cents = surcharge; sale.shipping_cents = shipping; }
      if (ws) { await c.query('UPDATE sales SET wholesale_cnpj=$2,wholesale_name=$3 WHERE id=$1', [sale.id, ws.cnpj, ws.name]); sale.wholesale_cnpj = ws.cnpj; sale.wholesale_name = ws.name; }
      if (discAuth) {
        await c.query('UPDATE sales SET discount_auth=$2,discount_auth_by=$3,discount_reason=$4,discount_request_id=$5 WHERE id=$1', [sale.id, discAuth.kind, discAuth.by, discAuth.reason, discAuth.request_id || null]);
        // Aprovação à distância vale para uma venda só.
        if (discAuth.request_id && !(await c.query('UPDATE discount_requests SET used_sale_id=$2 WHERE id=$1 AND used_sale_id IS NULL RETURNING id', [discAuth.request_id, sale.id])).rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Essa aprovação já foi usada em outra venda: peça de novo'); }
      }
      sale.receipt_code = (await c.query('UPDATE sales SET receipt_code=$2 WHERE id=$1 RETURNING receipt_code', [sale.id, newReceiptCode()])).rows[0].receipt_code;
      if (tefRows.length) {
        await c.query('UPDATE tef_transactions SET sale_id=$1 WHERE id=ANY($2::uuid[]) AND tenant_id=$3', [sale.id, tefRows.map(t => t.id), tid(req)]);
        sale.tef = tefRows.map(tefForSale);
        await c.query('UPDATE sales SET tef=$2 WHERE id=$1', [sale.id, JSON.stringify(sale.tef)]);
      }
      // Parcelas: do pinpad quando houver cobrança de crédito; senão, o que a vendedora escolheu (maquininha avulsa).
      const hasCredit = v.payments ? v.payments.some(p => p.method === 'credit') : v.payment_method === 'credit';
      // Com cartões em parcelas diferentes, sales.installments fica com o maior (listas); cada cartão guarda as suas em payments.
      const inst = hasCredit ? Math.max(1, ...tefRows.filter(t => t.method === 'credit').map(t => Number(t.installments) || 1), ...(v.payments || []).map(p => p.installments || 1), v.installments || 1) : 1;
      if (inst > 1) { await c.query('UPDATE sales SET installments=$2 WHERE id=$1', [sale.id, inst]); sale.installments = inst; }
      if (v.offline_payment && (v.payments ? v.payments.some(p => p.method !== 'cash') : v.payment_method !== 'cash')) {
        await c.query('UPDATE sales SET offline_payment=true,offline_auth=$2 WHERE id=$1', [sale.id, v.offline_auth || null]); sale.offline_payment = true; sale.offline_auth = v.offline_auth || null;
      }
      if (opts.pixCharge && !(await c.query("UPDATE pix_charges SET sale_id=$1 WHERE id=$2 AND tenant_id=$3 AND sale_id IS NULL AND status='paid'", [sale.id, opts.pixCharge.id, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'A venda desta cobrança já foi registrada.'); }
      for (const [kind, used, lots] of [['cashback', cbUsed, cbLots], ['credit', crUsed, crLots]]) {
        if (!used) continue;
        const use = (await c.query('INSERT INTO cashback_uses(tenant_id,customer_id,sale_id,amount_cents,kind) VALUES($1,$2,$3,$4,$5) RETURNING id', [tid(req), customerId, sale.id, used, kind])).rows[0];
        let left = used; // consome primeiro o que vence antes
        for (const l of lots) {
          if (!left) break; const take = Math.min(left, l.remaining_cents); left -= take;
          await c.query('UPDATE cashback_lots SET remaining_cents=remaining_cents-$1 WHERE id=$2', [take, l.id]);
          await c.query('INSERT INTO cashback_use_lots(use_id,lot_id,amount_cents) VALUES($1,$2,$3)', [use.id, l.id, take]);
        }
      }
      // Cashback ganho: sobre o valor pago (já sem desconto e sem o cashback usado). Só vale a partir da próxima compra.
      // Dia da semana bloqueado (ex.: quarta da promoção): a venda não gera cashback (usar o saldo continua valendo).
      // Produto marcado "não gera cashback" no cadastro (troca de espécie por Pix, crédito de celular): fica fora da conta.
      const cbBase = v.items ? items.reduce((a, x) => a + (x.no_cb ? 0 : x.total_cents), 0) : total;
      if (!back && customerId && cbCfg.cashback_enabled && total >= cbCfg.cashback_min_sale_cents && !(cbCfg.cashback_off_weekdays || []).includes(weekdayNow())) {
        const earned = cbEarn(cbBase, cbCfg.cashback_percent);
        if (earned >= 1) {
          await c.query(`INSERT INTO cashback_lots(tenant_id,customer_id,sale_id,amount_cents,remaining_cents,percent_snapshot,expires_on)
            VALUES($1,$2,$3,$4,$4,$5,(now() AT TIME ZONE $6)::date+$7::int)`, [tid(req), customerId, sale.id, earned, cbCfg.cashback_percent, TZ, cbCfg.cashback_valid_days]);
          await c.query('UPDATE sales SET cashback_earned_cents=$1 WHERE id=$2', [earned, sale.id]);
          sale.cashback_earned_cents = earned;
        }
      }
      // Troco que virou cashback: lote próprio, liberado na hora (é dinheiro do cliente que ficou na loja).
      // Validade: a do cashback da loja, no mínimo 1 ano.
      if (v.change_to_cashback_cents) {
        if (!cbCfg.cashback_enabled) { await c.query('ROLLBACK'); return bad(res, 409, 'O cashback está desligado nas Configurações'); }
        await c.query(`INSERT INTO cashback_lots(tenant_id,customer_id,change_sale_id,amount_cents,remaining_cents,percent_snapshot,expires_on)
          VALUES($1,$2,$3,$4,$4,0,(now() AT TIME ZONE $5)::date+GREATEST($6::int,365))`, [tid(req), customerId, sale.id, v.change_to_cashback_cents, TZ, cbCfg.cashback_valid_days]);
        await c.query('UPDATE sales SET change_cashback_cents=$1 WHERE id=$2', [v.change_to_cashback_cents, sale.id]);
        sale.change_cashback_cents = v.change_to_cashback_cents;
      }
      const cq = (sql, params) => c.query(sql, params);
      for (const x of items) {
        const vr = x.vid ? { id: x.vid } : null;
        await c.query(`INSERT INTO sale_items(tenant_id,sale_id,product_id,name,barcode,quantity,unit_price_cents,total_cents,position,unit_cost_cents,list_price_cents,variant_id,variant_name,service,supplier_name,device_model,warranty_days,gift,catalog_id,addon,part_none,ride_cost_cents)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`, [tid(req), sale.id, x.id, x.name, x.barcode, x.quantity, x.unit_price_cents, x.total_cents, x.position, x.cost_cents, x.list_price_cents, vr?.id || null, x.variant || null,
          !!x.service, x.service ? x.supplier : null, x.service ? x.device_model : null, x.service ? x.warranty_days : null, !!x.gift, x.catalog_id || null, !!x.addon, !!x.part_none, x.service ? x.ride_cost_cents || null : null]);
        if (!x.id) continue;
        // Baixa no estoque (do modelo, ou do produto quando controla estoque) e marca para reposição.
        // Modelo contado no total: o modelo só marca a reposição; a baixa é no produto.
        if (vr) await c.query('UPDATE product_variants SET stock_qty=CASE WHEN stock_qty IS NULL OR $3 THEN stock_qty ELSE GREATEST(-999999,stock_qty-$1) END,restock_pending=restock_pending+$1,sold_count=sold_count+$1,last_sold_at=now() WHERE id=$2', [x.quantity, vr.id, !!x.total_stock]);
        if (vr && x.total_stock) await c.query('UPDATE products SET stock_qty=CASE WHEN stock_qty IS NULL THEN NULL ELSE GREATEST(-999999,stock_qty-$1) END,updated_at=now() WHERE id=$2 AND tenant_id=$3', [x.quantity, x.id, tid(req)]);
        else if (!vr) await c.query('UPDATE products SET stock_qty=CASE WHEN stock_qty IS NULL THEN NULL ELSE GREATEST(-999999,stock_qty-$1) END,restock_pending=restock_pending+$1,updated_at=now() WHERE id=$2 AND tenant_id=$3', [x.quantity, x.id, tid(req)]);
        await ledger(cq, tid(req), x.id, vr?.id || null, 'sale', -x.quantity, x.cost_cents, sale.id, req.user.id);
      }
      sale.items = items.map(({ id, name, variant, barcode, quantity, unit_price_cents, list_price_cents, total_cents, service, supplier, device_model, warranty_days, cost_cents, gift, ride_cost_cents }) => ({ product_id: id, name, variant_name: variant || null, barcode, quantity, unit_price_cents, list_price_cents, total_cents, ...(gift ? { gift: true } : {}),
        ...(service ? { service: true, supplier_name: supplier, device_model, warranty_days, unit_cost_cents: cost_cents, ride_cost_cents: ride_cost_cents || null } : {}) }));
      if (customerId && cbCfg.cashback_enabled && !sale.cashback_earned_cents && (cbCfg.cashback_off_weekdays || []).includes(weekdayNow())) sale.cashback_off_today = true;
      else if (customerId && cbCfg.cashback_enabled && !sale.cashback_earned_cents && v.items && items.some(x => x.no_cb) && !cbBase) sale.cashback_no_products = true;
      // Pagamento de um pedido de serviço não soma de novo: o pedido já conta ao ser concluído.
      let counted = false;
      // Pedido já concluído antes do pagamento, sem ponto (o serviço só ficou conhecido agora): avalia pelo dia em que foi feito.
      if (customerId && v.order_id) {
        const done = (await c.query(`SELECT o.completed_at FROM orders o WHERE o.id=$1 AND o.tenant_id=$2 AND o.status='completed' AND o.customer_id=$3
          AND NOT EXISTS(SELECT 1 FROM loyalty_checkins l WHERE l.order_id=o.id)`, [v.order_id, tid(req), customerId])).rows[0];
        if (done && !(await loyaltyBlock(c, tid(req), { orderId: v.order_id, at: done.completed_at }))) {
          counted = (await c.query('INSERT INTO loyalty_checkins(tenant_id,customer_id,order_id) VALUES($1,$2,$3) ON CONFLICT(order_id) DO NOTHING RETURNING id', [tid(req), customerId, v.order_id])).rowCount > 0;
        }
      }
      if (customerId && !v.order_id) {
        // Filtros: dia da semana sem fidelidade (promoção) e só os serviços escolhidos (ex.: banhos).
        const block = await loyaltyBlock(c, tid(req), { items: items.map(x => ({ catalog_id: x.catalog_id, name: x.name })) });
        if (block === 'weekday' || block === 'service') sale.loyalty_skip = block;
        const ck = block ? { rowCount: 0 } : await c.query(`INSERT INTO loyalty_checkins(tenant_id,customer_id,sale_id) SELECT $1,$2,$3
          WHERE EXISTS(SELECT 1 FROM tenants WHERE id=$1 AND loyalty_enabled AND $4>=loyalty_min_sale_cents) RETURNING id`, [tid(req), customerId, sale.id, total]);
        counted = ck.rowCount > 0;
      }
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'create', 'sale', sale.id]);
      if (pendingId) { await c.query('UPDATE pending_sales SET paid_sale_id=$1,paid_at=now() WHERE id=$2', [sale.id, pendingId]); sale.pending_id = pendingId; }
      if (v.check_only) { await c.query('ROLLBACK'); return res.json({ ok: true, check_only: true, total_cents: total }); }
      const fiscalOn = !back && (await c.query('SELECT fiscal_enabled FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.fiscal_enabled;
      await c.query('COMMIT');
      // NFC-e: emite em segundo plano (o caixa não espera); o caixa acompanha em /api/store/sales/:id/nfce.
      if (fiscalOn) { issueInBackground(q, db, sale.id); sale.nfce = { status: 'waiting' }; }
      const progress = customerId ? (await progressFor(tid(req), [customerId])).get(customerId) : null;
      const customer = customerId ? (await q('SELECT id,name,phone,offers_opt_out,review_code FROM customers WHERE id=$1', [customerId])).rows[0] : null;
      const cashback = customerId ? (await cashbackFor(tid(req), [customerId])).get(customerId) : null;
      if (liveOrder) await savePetFromOrder?.(q, tid(req), customerId, v.live_order.details).catch(e => console.error('Ficha do pet não salva:', e.code || e.message));
      res.status(201).json({ sale, customer, customer_created: created, loyalty_counted: counted, loyalty: progress, live_order: liveOrder,
        cashback: cashback && { ...cashback, used_cents: sale.cashback_used_cents, earned_cents: sale.cashback_earned_cents, ...(sale.change_cashback_cents ? { change_cents: sale.change_cashback_cents } : {}) } });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }

  // Ligar cliente a uma venda já feita (loja cheia: vendeu sem cadastro e cadastra depois). Só venda de hoje,
  // sem cliente e não cancelada. Mesmo WhatsApp/CPF reaproveita a ficha que já existe. A cliente ganha o cashback
  // e conta na fidelidade como se estivesse na venda; o cupom fiscal já emitido continua sem consumidor (não muda).
  app.post('/api/store/sales/:id/customer', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ customer_id: uuid.optional(), new_customer: newCustomerSchema.optional() }).strict(), req, res); if (!v) return;
    if (!v.customer_id === !v.new_customer) return bad(res, 400, 'Escolha a cliente ou preencha o cadastro');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const sale = (await c.query(`SELECT id,sale_number,customer_id,canceled_at,backdated_at,total_cents,created_at,receipt_code,
          (created_at AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date today FROM sales WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [req.params.id, tid(req), TZ])).rows[0];
      const stop = async (st, m) => { await c.query('ROLLBACK'); return bad(res, st, m); };
      if (!sale) return stop(404, 'Venda não encontrada');
      if (sale.canceled_at) return stop(409, 'Venda cancelada');
      if (sale.customer_id) return stop(409, 'Esta venda já tem cliente');
      if (!sale.today || sale.backdated_at) return stop(409, 'Só dá para ligar a cliente em venda de hoje');
      let customerId = v.customer_id, created = false;
      if (customerId && !(await c.query('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [customerId, tid(req)])).rowCount) return stop(400, 'Cliente inválida');
      if (v.new_customer) { const nc = await saveNewCustomer(c, tid(req), v.new_customer); customerId = nc.id; created = nc.created; }
      await c.query('UPDATE sales SET customer_id=$2 WHERE id=$1', [sale.id, customerId]);
      // Cashback: mesma regra da venda (valor das peças que geram cashback, mínimo da loja, dia da semana da venda).
      const cbCfg = (await c.query(`SELECT ${CB_CONFIG} FROM tenants WHERE id=$1`, [tid(req)])).rows[0];
      const it = (await c.query(`SELECT count(*)::int n, coalesce(sum(i.total_cents) FILTER (WHERE p.id IS NULL OR p.cashback),0)::int base,
          json_agg(json_build_object('catalog_id',i.catalog_id,'name',i.name)) items
        FROM sale_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.sale_id=$1`, [sale.id])).rows[0];
      const cbBase = it.n ? it.base : sale.total_cents;
      let earned = 0;
      if (cbCfg.cashback_enabled && sale.total_cents >= cbCfg.cashback_min_sale_cents && !(cbCfg.cashback_off_weekdays || []).includes(weekdayNow(new Date(sale.created_at)))) {
        earned = cbEarn(cbBase, cbCfg.cashback_percent);
        if (earned >= 1) {
          await c.query(`INSERT INTO cashback_lots(tenant_id,customer_id,sale_id,amount_cents,remaining_cents,percent_snapshot,expires_on)
            VALUES($1,$2,$3,$4,$4,$5,(now() AT TIME ZONE $6)::date+$7::int)`, [tid(req), customerId, sale.id, earned, cbCfg.cashback_percent, TZ, cbCfg.cashback_valid_days]);
          await c.query('UPDATE sales SET cashback_earned_cents=$1 WHERE id=$2', [earned, sale.id]);
        } else earned = 0;
      }
      const block = await loyaltyBlock(c, tid(req), { items: it.items || [] });
      if (!block) await c.query(`INSERT INTO loyalty_checkins(tenant_id,customer_id,sale_id) SELECT $1,$2,$3
        WHERE EXISTS(SELECT 1 FROM tenants WHERE id=$1 AND loyalty_enabled AND $4>=loyalty_min_sale_cents) ON CONFLICT DO NOTHING`, [tid(req), customerId, sale.id, sale.total_cents]);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'link_customer', 'sale', sale.id]);
      await c.query('COMMIT');
      const customer = (await q('SELECT id,name,phone,offers_opt_out FROM customers WHERE id=$1', [customerId])).rows[0];
      const cashback = (await cashbackFor(tid(req), [customerId])).get(customerId) || null;
      res.json({ sale: { id: sale.id, sale_number: sale.sale_number, total_cents: sale.total_cents, receipt_code: sale.receipt_code, cashback_earned_cents: earned }, customer, customer_created: created, cashback });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));

  // Comprovante de uma venda (impressora térmica 80 mm). Não é documento fiscal.
  app.get('/api/store/sales/:id/receipt', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const r = await q(`SELECT x.id,x.sale_number,x.total_cents,x.discount_cents,x.surcharge_cents,x.shipping_cents,x.wholesale_cnpj,x.wholesale_name,x.cashback_used_cents,x.cashback_earned_cents,x.change_cashback_cents,x.payment_method,x.payments,x.description,x.created_at,x.canceled_at,x.cancel_reason,x.customer_id,
        c.name customer_name,c.phone customer_phone,o.order_number,u.name created_by_name,COALESCE(sl.name,u.name) seller_name,
        t.name store_name,t.city,t.state,t.whatsapp,
        COALESCE((SELECT json_agg(json_build_object('name',i.name || COALESCE(' ' || i.variant_name,'') || CASE WHEN i.service AND i.device_model IS NOT NULL THEN ' · ' || i.device_model ELSE '' END,
            'quantity',i.quantity,'unit_price_cents',i.unit_price_cents,'list_price_cents',i.list_price_cents,'total_cents',i.total_cents,'service',i.service,'gift',i.gift,'warranty_days',i.warranty_days) ORDER BY i.position)
          FROM sale_items i WHERE i.sale_id=x.id),'[]'::json) items
      FROM sales x JOIN tenants t ON t.id=x.tenant_id LEFT JOIN customers c ON c.id=x.customer_id LEFT JOIN orders o ON o.id=x.order_id JOIN users u ON u.id=x.created_by LEFT JOIN users sl ON sl.id=x.seller_id
      WHERE x.id=$1 AND x.tenant_id=$2`, [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Venda não encontrada');
    const sale = r.rows[0];
    const loyalty = sale.customer_id && !sale.canceled_at ? (await progressFor(tid(req), [sale.customer_id])).get(sale.customer_id) : null;
    const cbOn = (await q('SELECT cashback_enabled FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.cashback_enabled;
    const cashback = cbOn && sale.customer_id && !sale.canceled_at ? (await cashbackFor(tid(req), [sale.customer_id])).get(sale.customer_id) : null;
    res.set('Cache-Control', 'no-store'); res.json({ ...sale, timezone: TZ, generated_at: new Date().toISOString(), loyalty: loyalty?.enabled ? loyalty : null, cashback });
  }));

  // Quem cancela no quiosque: a vendedora da venda (PIN dela) ou, sem ela, supervisor/gerente/dono (PIN dele).
  const kioskCancelerFor = async (client, tenantId, sellerId, v) => {
    if (v.seller_pin) return sellerId && (await pinOk(client, bcrypt, sellerId, v.seller_pin)) ? { id: sellerId, supervisor: false } : null;
    const by = v.supervisor_pin ? await authorizerByPin(client, bcrypt, tenantId, v.supervisor_pin) : null;
    return by ? { id: by.id, name: by.name, supervisor: true } : null;
  };
  app.post('/api/store/sales/:id/cancel', ...full, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Venda inválida');
    const v = valid(z.object({ reason: z.string().trim().min(3).max(200), seller_pin: z.string().regex(/^\d{4}$/).optional(), supervisor_pin: z.string().regex(/^\d{4}$/).optional() }).strict(), req, res); if (!v) return;
    // Cupom fiscal: confere a venda e os PINs ANTES de cancelar o cupom na SEFAZ (o cancelamento lá não tem volta).
    // Passou de 30 minutos, a SEFAZ não aceita: a venda não se cancela (troca ou devolução).
    {
      const pre = (await q(`SELECT x.id,x.seller_id FROM sales x LEFT JOIN cash_sessions s ON s.id=x.session_id WHERE x.id=$1 AND x.tenant_id=$2 AND x.canceled_at IS NULL AND (s.status='open' OR x.backdated_at IS NOT NULL)`, [req.params.id, tid(req)])).rows[0];
      if (!pre) return bad(res, 409, 'Só é possível cancelar vendas do caixa aberto (ou vendas de outro dia)');
      // Quiosque (decisão da Audace, 27/11): basta o PIN de quem vendeu; sem ele (vendedora fora), o de um supervisor, gerente ou dono.
      if (req.user.kiosk && !(await kioskCancelerFor({ query: q }, tid(req), pre.seller_id, v))) return bad(res, 401, v.seller_pin ? 'PIN de quem vendeu incorreto' : 'PIN do supervisor incorreto');
      const fx = await cancelSaleFiscal(q, req.params.id, v.reason);
      if (fx) return bad(res, fx.status, fx.error);
    }
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('fp-sale:'||$1))", [tid(req)]); // mesma fila das vendas (saldo de cashback)
      const s = await c.query(`SELECT x.id,x.seller_id FROM sales x LEFT JOIN cash_sessions s ON s.id=x.session_id WHERE x.id=$1 AND x.tenant_id=$2 AND x.canceled_at IS NULL AND (s.status='open' OR x.backdated_at IS NOT NULL) FOR UPDATE OF x`, [req.params.id, tid(req)]);
      if (!s.rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Só é possível cancelar vendas do caixa aberto (ou vendas de outro dia)'); }
      // Quiosque: quem cancelou é a pessoa do PIN (aparece no painel da rede, em "vendas canceladas").
      let reason = v.reason, canceledBy = req.user.id;
      if (req.user.kiosk) {
        const by = await kioskCancelerFor(c, tid(req), s.rows[0].seller_id, v);
        if (!by) { await c.query('ROLLBACK'); return bad(res, 401, v.seller_pin ? 'PIN de quem vendeu incorreto' : 'PIN do supervisor incorreto'); }
        canceledBy = by.id; if (by.supervisor) reason = (v.reason + ' · autorizado por ' + by.name).slice(0, 300);
      }
      await c.query('UPDATE sales SET canceled_at=now(),canceled_by=$1,cancel_reason=$2 WHERE id=$3', [canceledBy, reason, req.params.id]);
      // Devolve ao estoque o que a venda baixou.
      // Peça ligada depois ao serviço (só reposição, sem estoque): sai da reposição.
      await c.query(`UPDATE products p SET restock_pending=GREATEST(0,p.restock_pending-i.qty),updated_at=now()
        FROM (SELECT restock_part_id,count(*)::int qty FROM sale_items WHERE sale_id=$1 AND restock_part_id IS NOT NULL GROUP BY restock_part_id) i WHERE p.id=i.restock_part_id`, [req.params.id]);
      await c.query(`UPDATE products p SET stock_qty=CASE WHEN p.stock_qty IS NULL THEN NULL ELSE LEAST(999999,p.stock_qty+i.qty) END,restock_pending=GREATEST(0,p.restock_pending-i.qty),updated_at=now()
        FROM (SELECT product_id,sum(quantity)::int qty FROM sale_items WHERE sale_id=$1 AND product_id IS NOT NULL AND variant_id IS NULL GROUP BY product_id) i
        WHERE p.id=i.product_id AND p.tenant_id=$2`, [req.params.id, tid(req)]);
      // Modelo contado no total: devolve ao produto (o modelo só tira da reposição, logo abaixo).
      await c.query(`UPDATE products p SET stock_qty=CASE WHEN p.stock_qty IS NULL THEN NULL ELSE LEAST(999999,p.stock_qty+i.qty) END,updated_at=now()
        FROM (SELECT product_id,sum(quantity)::int qty FROM sale_items WHERE sale_id=$1 AND variant_id IS NOT NULL GROUP BY product_id) i
        WHERE p.id=i.product_id AND p.tenant_id=$2 AND p.variant_stock='total'`, [req.params.id, tid(req)]);
      await c.query(`UPDATE product_variants v SET stock_qty=CASE WHEN v.stock_qty IS NULL OR (SELECT variant_stock='total' FROM products WHERE id=v.product_id) THEN v.stock_qty ELSE LEAST(999999,v.stock_qty+i.qty) END,restock_pending=GREATEST(0,v.restock_pending-i.qty),sold_count=GREATEST(0,v.sold_count-i.qty)
        FROM (SELECT variant_id,sum(quantity)::int qty FROM sale_items WHERE sale_id=$1 AND variant_id IS NOT NULL GROUP BY variant_id) i
        WHERE v.id=i.variant_id AND v.tenant_id=$2`, [req.params.id, tid(req)]);
      await c.query(`INSERT INTO stock_movements(tenant_id,product_id,variant_id,kind,quantity,unit_cost_cents,sale_id,created_by,stock_after,stock_before,note)
        SELECT i.tenant_id,i.product_id,i.variant_id,'cancel',i.quantity,i.unit_cost_cents,i.sale_id,$2,a.s,a.s-i.quantity,'Venda cancelada: ' || $3
        FROM sale_items i CROSS JOIN LATERAL (SELECT CASE WHEN i.variant_id IS NULL OR (SELECT variant_stock='total' FROM products WHERE id=i.product_id) THEN (SELECT stock_qty FROM products WHERE id=i.product_id)
          ELSE (SELECT stock_qty FROM product_variants WHERE id=i.variant_id) END s) a WHERE i.sale_id=$1 AND i.product_id IS NOT NULL`, [req.params.id, req.user.id, v.reason]);
      const removed = await c.query('DELETE FROM loyalty_checkins WHERE sale_id=$1 AND redemption_id IS NULL', [req.params.id]);
      const kept = await c.query('SELECT 1 FROM loyalty_checkins WHERE sale_id=$1', [req.params.id]);
      // Cashback: devolve aos lotes o que a venda usou e anula o que ela gerou. Se o cliente já gastou parte do
      // que esta venda gerou, essa parte não volta (fica informada na resposta).
      // Cashback e crédito de troca usados voltam aos lotes de onde saíram.
      const uses = (await c.query('UPDATE cashback_uses SET reversed_at=now() WHERE sale_id=$1 AND reversed_at IS NULL RETURNING id,amount_cents,kind', [req.params.id])).rows;
      for (const u0 of uses) await c.query(`UPDATE cashback_lots l SET remaining_cents=l.remaining_cents+u.amount_cents FROM cashback_use_lots u
        WHERE u.use_id=$1 AND l.id=u.lot_id AND l.reversed_at IS NULL`, [u0.id]);
      const use = uses.find(u => u.kind === 'cashback'), creditBack = uses.find(u => u.kind === 'credit');
      const lots = (await c.query(`UPDATE cashback_lots n SET reversed_at=now(),remaining_cents=0 FROM cashback_lots o
        WHERE n.id=o.id AND (n.sale_id=$1 OR n.change_sale_id=$1) AND n.reversed_at IS NULL RETURNING o.amount_cents,o.remaining_cents,o.change_sale_id IS NOT NULL is_change`, [req.params.id])).rows;
      // Troco que tinha ido para o cashback: sai do saldo (o cliente recebe de volta em dinheiro com o cancelamento).
      const lot = lots.find(l => !l.is_change), changeLot = lots.find(l => l.is_change);
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'cancel', 'sale', req.params.id]);
      // Pago no pinpad (TEF): o caixa estorna em seguida; até lá a cobrança aparece em Pendências do pinpad.
      const tefReverse = (await c.query(`SELECT id,method,amount_cents FROM tef_transactions WHERE sale_id=$1 AND status='approved'`, [req.params.id])).rows;
      await c.query('COMMIT');
      res.json({ canceled: true, tef_to_reverse: tefReverse, loyalty_removed: removed.rowCount > 0, loyalty_already_redeemed: kept.rowCount > 0,
        cashback_returned_cents: use?.amount_cents || 0, credit_returned_cents: creditBack?.amount_cents || 0, cashback_removed_cents: lot?.amount_cents || 0,
        cashback_already_spent_cents: lot ? lot.amount_cents - lot.remaining_cents : 0,
        change_cashback_removed_cents: changeLot?.amount_cents || 0, change_cashback_already_spent_cents: changeLot ? changeLot.amount_cents - changeLot.remaining_cents : 0 });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));

  // ---------- Mensagens do dia ----------
  // Clientes que compraram no dia (vendas do caixa e pedidos concluídos), com progresso
  // do cartão e se já receberam o status depois da compra.
  app.get('/api/store/messages/status', ...guard, route(async (req, res) => {
    const day = dayField.safeParse(req.query.day).success ? req.query.day : null;
    const r = await q(`WITH buys AS (
        SELECT x.customer_id,x.created_at at,x.total_cents,'sale' kind,x.sale_number::text ref,x.description,x.cashback_earned_cents,x.cashback_used_cents,
          EXISTS(SELECT 1 FROM loyalty_checkins l WHERE l.sale_id=x.id) counted,extract(dow FROM x.created_at AT TIME ZONE $3)::int dow
          FROM sales x WHERE x.tenant_id=$1 AND x.customer_id IS NOT NULL AND x.canceled_at IS NULL
          AND (x.created_at AT TIME ZONE $3)::date=COALESCE($2::date,(now() AT TIME ZONE $3)::date)
        UNION ALL
        SELECT o.customer_id,o.completed_at,NULL,'order',o.order_number::text,o.process_snapshot->>'name',0,0,
          EXISTS(SELECT 1 FROM loyalty_checkins l WHERE l.order_id=o.id),extract(dow FROM o.completed_at AT TIME ZONE $3)::int
          FROM orders o WHERE o.tenant_id=$1 AND o.customer_id IS NOT NULL AND o.status='completed' AND o.deleted_at IS NULL
          AND (o.completed_at AT TIME ZONE $3)::date=COALESCE($2::date,(now() AT TIME ZONE $3)::date)
      )
      SELECT c.id,c.name,c.phone,c.offers_opt_out,c.review_code,max(b.at) last_buy,
        json_agg(json_build_object('kind',b.kind,'ref',b.ref,'total_cents',b.total_cents,'description',b.description,'at',b.at,'cashback_earned_cents',b.cashback_earned_cents,'cashback_used_cents',b.cashback_used_cents,'counted',b.counted,'dow',b.dow) ORDER BY b.at) purchases,
        sum(b.cashback_earned_cents)::int cashback_earned_cents,
        (SELECT max(m.created_at) FROM customer_messages m WHERE m.tenant_id=c.tenant_id AND m.customer_id=c.id AND m.kind='status') last_status_at
      FROM buys b JOIN customers c ON c.id=b.customer_id AND c.tenant_id=$1
      GROUP BY c.id ORDER BY max(b.at) DESC`, [tid(req), day, TZ]);
    const today = (await q(`SELECT to_char(now() AT TIME ZONE $1,'YYYY-MM-DD') d`, [TZ])).rows[0].d;
    // Pendentes de dias anteriores (só na visão de hoje): comprou nos últimos 30 dias, antes de hoje, tem WhatsApp
    // e não recebeu o status depois da última compra. Some ao enviar ou ao dispensar. Só entram as compras ainda sem mensagem.
    let pending = [];
    if (!day || day === today) {
      const p = await q(`WITH ls AS (SELECT customer_id,max(created_at) at FROM customer_messages WHERE tenant_id=$1 AND kind='status' GROUP BY 1),
        buys AS (
          SELECT x.customer_id,x.created_at at,x.total_cents,'sale' kind,x.sale_number::text ref,x.description,x.cashback_earned_cents,x.cashback_used_cents,
            EXISTS(SELECT 1 FROM loyalty_checkins l WHERE l.sale_id=x.id) counted,extract(dow FROM x.created_at AT TIME ZONE $2)::int dow
            FROM sales x WHERE x.tenant_id=$1 AND x.customer_id IS NOT NULL AND x.canceled_at IS NULL
            AND (x.created_at AT TIME ZONE $2)::date BETWEEN (now() AT TIME ZONE $2)::date-30 AND (now() AT TIME ZONE $2)::date-1
          UNION ALL
          SELECT o.customer_id,o.completed_at,NULL,'order',o.order_number::text,o.process_snapshot->>'name',0,0,
            EXISTS(SELECT 1 FROM loyalty_checkins l WHERE l.order_id=o.id),extract(dow FROM o.completed_at AT TIME ZONE $2)::int
            FROM orders o WHERE o.tenant_id=$1 AND o.customer_id IS NOT NULL AND o.status='completed' AND o.deleted_at IS NULL
            AND (o.completed_at AT TIME ZONE $2)::date BETWEEN (now() AT TIME ZONE $2)::date-30 AND (now() AT TIME ZONE $2)::date-1
        )
        SELECT c.id,c.name,c.phone,c.offers_opt_out,c.review_code,max(b.at) last_buy,
          json_agg(json_build_object('kind',b.kind,'ref',b.ref,'total_cents',b.total_cents,'description',b.description,'at',b.at,'cashback_earned_cents',b.cashback_earned_cents,'cashback_used_cents',b.cashback_used_cents,'counted',b.counted,'dow',b.dow) ORDER BY b.at) purchases,
          sum(b.cashback_earned_cents)::int cashback_earned_cents, max(ls.at) last_status_at
        FROM buys b JOIN customers c ON c.id=b.customer_id AND c.tenant_id=$1 AND c.deleted_at IS NULL LEFT JOIN ls ON ls.customer_id=c.id
        WHERE (ls.at IS NULL OR b.at>ls.at) AND length(regexp_replace(coalesce(c.phone,''),'\D','','g'))>=10
          AND c.id <> ALL($3::uuid[])
        GROUP BY c.id ORDER BY max(b.at)`, [tid(req), TZ, r.rows.map(x => x.id)]);
      pending = p.rows;
    }
    const all = [...r.rows, ...pending];
    const progress = await progressFor(tid(req), all.map(x => x.id));
    const cashback = await cashbackFor(tid(req), all.map(x => x.id));
    // Dia de promoção: nenhuma compra desta mensagem somou ponto e alguma caiu num dia sem fidelidade (ex.: quarta).
    const offDays = ((await q('SELECT loyalty_off_weekdays FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.loyalty_off_weekdays || []).map(Number);
    const promoDay = x => { const p = x.purchases || []; const d = p.find(b => !b.counted && offDays.includes(b.dow)); return !p.some(b => b.counted) && d ? d.dow : null; };
    const shapeRow = ({ cashback_earned_cents, ...x }) => ({ ...x, loyalty: progress.get(x.id), cashback: { ...cashback.get(x.id), earned_cents: cashback_earned_cents || 0 },
      loyalty_promo_dow: progress.get(x.id)?.enabled ? promoDay(x) : null,
      // Nenhuma compra desta mensagem somou ponto (dia de promoção, antes da fidelidade começar, serviço que não conta):
      // a mensagem não fala do cartão.
      loyalty_not_counted: !!progress.get(x.id)?.enabled && !(x.purchases || []).some(b => b.counted),
      sent: !!x.last_status_at && new Date(x.last_status_at) >= new Date(x.last_buy) });
    res.set('Cache-Control', 'no-store');
    res.json({ day: day || today, today, customers: r.rows.map(shapeRow), pending: pending.map(shapeRow) });
  }));

  // Público de ofertas: clientes com telefone que não pediram para sair.
  app.get('/api/store/messages/offers', ...guard, route(async (req, res) => {
    const days = Number.parseInt(req.query.days, 10);
    const campaign = String(req.query.campaign || '').slice(0, 64);
    const r = await q(`SELECT c.id,c.name,c.phone,
        (SELECT max(at) FROM (SELECT max(created_at) at FROM sales x WHERE x.customer_id=c.id AND x.tenant_id=c.tenant_id AND x.canceled_at IS NULL
           UNION ALL SELECT max(created_at) FROM orders o WHERE o.customer_id=c.id AND o.tenant_id=c.tenant_id AND o.deleted_at IS NULL) z) last_buy,
        EXISTS(SELECT 1 FROM customer_messages m WHERE m.tenant_id=c.tenant_id AND m.customer_id=c.id AND m.kind='offer' AND m.campaign=$2 AND $2<>'') sent
      FROM customers c WHERE c.tenant_id=$1 AND c.deleted_at IS NULL AND NOT c.offers_opt_out AND c.phone_key IS NOT NULL
      ORDER BY c.name`, [tid(req), campaign]);
    let rows = r.rows;
    if (Number.isInteger(days) && days > 0) { const since = Date.now() - days * 86400000; rows = rows.filter(x => x.last_buy && new Date(x.last_buy).getTime() >= since); }
    res.set('Cache-Control', 'no-store'); res.json(rows);
  }));

  // Avisos de cashback perto de vencer: um aviso por etapa (faltando 15, 10, 5 e 1 dia) para o saldo que vence primeiro.
  // A etapa é a menor entre 15/10/5/1 que ainda cobre os dias que faltam; se uma etapa passou sem aviso, só a atual aparece.
  // all=1 lista também quem tem saldo mas ainda não está perto de vencer.
  const CB_STAGES = [1, 5, 10, 15];
  app.get('/api/store/messages/cashback', ...guard, route(async (req, res) => {
    const all = req.query.all === '1';
    const r = await q(`WITH l AS (SELECT customer_id,remaining_cents,expires_on FROM cashback_lots WHERE tenant_id=$1 AND ${CB_ACTIVE}),
        n AS (SELECT customer_id,min(expires_on) next_on,sum(remaining_cents)::int balance FROM l GROUP BY 1),
        t AS (SELECT (now() AT TIME ZONE $2)::date d)
      SELECT c.id,c.name,c.phone,n.balance balance_cents,to_char(n.next_on,'YYYY-MM-DD') expires_on,(n.next_on-t.d)::int days_left,
        (SELECT sum(remaining_cents)::int FROM l WHERE l.customer_id=n.customer_id AND l.expires_on=n.next_on) expiring_cents
      FROM n CROSS JOIN t JOIN customers c ON c.id=n.customer_id AND c.tenant_id=$1 AND c.deleted_at IS NULL
      WHERE $3 OR n.next_on-t.d<=15 ORDER BY n.next_on,c.name`, [tid(req), TZ, all]);
    const sent = await q(`SELECT customer_id,campaign,max(created_at) at FROM customer_messages WHERE tenant_id=$1 AND kind='cashback' AND created_at>now()-interval '30 days' GROUP BY 1,2`, [tid(req)]);
    const sentKey = new Map(sent.rows.map(x => [x.customer_id + '|' + x.campaign, x.at]));
    const totals = (await q(`SELECT coalesce(sum(remaining_cents),0)::bigint balance,count(DISTINCT customer_id)::int customers FROM cashback_lots WHERE tenant_id=$1 AND ${CB_ACTIVE}`, [tid(req)])).rows[0];
    const rows = r.rows.map(x => {
      const stage = x.days_left <= 15 ? CB_STAGES.find(m => x.days_left <= m) : null;
      const campaign = stage ? `cb:${x.expires_on}:${stage}` : null, at = campaign ? sentKey.get(x.id + '|' + campaign) : null;
      return { ...x, stage, campaign, sent: !!at, sent_at: at || null };
    });
    res.set('Cache-Control', 'no-store');
    res.json({ total_balance_cents: Number(totals.balance), customers_with_balance: totals.customers, customers: rows });
  }));

  app.post('/api/store/messages/sent', ...guard, route(async (req, res) => {
    // review: a mensagem levava o link de avaliação do Google (conta no relatório de avaliações).
    const v = valid(z.object({ customer_id: uuid, kind: z.enum(['status', 'offer', 'cashback']), campaign: z.string().trim().max(64).optional(), review: z.boolean().optional() }).strict(), req, res); if (!v) return;
    if (v.kind !== 'status' && !v.campaign) return bad(res, 400, 'Mensagem sem identificação');
    const r = await q(`INSERT INTO customer_messages(tenant_id,customer_id,kind,campaign,created_by,review_link)
      SELECT $1,c.id,$3,$4,$5,$6 FROM customers c WHERE c.id=$2 AND c.tenant_id=$1 RETURNING id,created_at`, [tid(req), v.customer_id, v.kind, v.campaign || null, req.user.id, v.kind === 'status' && !!v.review]);
    if (!r.rowCount) return bad(res, 404, 'Cliente não encontrado');
    res.status(201).json(r.rows[0]);
  }));

  // ---------- Itens frequentes (botões de acesso rápido na venda) ----------
  const QUICK_LIMIT = 60;
  app.get('/api/store/sales/quick-items', ...guard, route(async (req, res) => {
    const r = await q('SELECT id,label,price_cents FROM sale_quick_items WHERE tenant_id=$1 ORDER BY lower(label)', [tid(req)]);
    res.set('Cache-Control', 'no-store'); res.json(r.rows);
  }));
  app.post('/api/store/sales/quick-items', ...guard, route(async (req, res) => {
    const v = valid(z.object({ label: z.string().trim().min(1).max(60), price_cents: cents.nullable().optional() }).strict(), req, res); if (!v) return;
    const count = (await q('SELECT count(*)::int n FROM sale_quick_items WHERE tenant_id=$1', [tid(req)])).rows[0].n;
    if (count >= QUICK_LIMIT) return bad(res, 409, `Limite de ${QUICK_LIMIT} itens frequentes. Exclua algum antes de cadastrar outro.`);
    const r = await q(`INSERT INTO sale_quick_items(tenant_id,label,price_cents,created_by) VALUES($1,$2,$3,$4)
      ON CONFLICT (tenant_id, lower(label)) DO UPDATE SET price_cents=EXCLUDED.price_cents
      RETURNING id,label,price_cents`, [tid(req), v.label, v.price_cents ?? null, req.user.id]);
    await audit(req, 'create', 'sale_quick_item', r.rows[0].id); res.status(201).json(r.rows[0]);
  }));
  app.delete('/api/store/sales/quick-items/:id', ...guard, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'ID inválido');
    const r = await q('DELETE FROM sale_quick_items WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Item não encontrado');
    await audit(req, 'delete', 'sale_quick_item', req.params.id); res.json({ ok: true });
  }));

  // ---------- Importação de contatos (WhatsApp, agenda, planilha) ----------
  app.post('/api/store/customers/import-contacts', ...guard, route(async (req, res) => {
    const v = valid(z.object({
      source: z.string().trim().max(40).default('whatsapp'),
      contacts: z.array(z.object({ name: z.string().trim().max(120).default(''), phone: z.string().trim().max(40) })).min(1).max(5000)
    }).strict(), req, res); if (!v) return;
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('fp-import:'||$1))", [tid(req)]);
      const existing = new Set((await c.query('SELECT phone_key FROM customers WHERE tenant_id=$1 AND deleted_at IS NULL AND phone_key IS NOT NULL', [tid(req)])).rows.map(r => r.phone_key));
      const keys = (await c.query('SELECT fp_phone_key(p) k FROM unnest($1::text[]) WITH ORDINALITY AS t(p,i) ORDER BY i', [v.contacts.map(x => x.phone)])).rows.map(r => r.k);
      let created = 0, skippedExisting = 0, invalid = 0, repeated = 0; const seen = new Set();
      for (let i = 0; i < v.contacts.length; i++) {
        const key = keys[i], x = v.contacts[i];
        if (!key) { invalid++; continue; }
        if (seen.has(key)) { repeated++; continue; } seen.add(key);
        if (existing.has(key)) { skippedExisting++; continue; }
        let digits = phoneDigits(x.phone); if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
        const name = x.name.length >= 2 ? x.name : 'Contato ' + digits.slice(-4);
        await c.query('INSERT INTO customers(tenant_id,name,phone,source) VALUES($1,$2,$3,$4)', [tid(req), name, digits, v.source]);
        created++;
      }
      await c.query('INSERT INTO audit_events(tenant_id,actor_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [tid(req), req.user.id, 'import', 'customers', String(created)]);
      await c.query('COMMIT');
      res.status(201).json({ created, skipped_existing: skippedExisting, invalid, repeated_in_file: repeated, total: v.contacts.length });
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }));
}
