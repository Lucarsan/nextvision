// Pedido de desconto à supervisão à distância (Audace, 04/12/2026).
// Caixa: a vendedora (com o PIN dela) pede desconto de funcionária ou livre, com o % e o valor das peças;
//        acompanha até a supervisão decidir e manda o pedido aprovado junto com a venda.
// Painel da rede: supervisão e dono veem os pedidos das unidades deles numa janela, conferem e
//        aprovam ou recusam com o PIN deles. Pedido vence em 10 minutos; aprovação vale 30 minutos e uma venda.
import { z } from 'zod';
import { pinOk } from './kiosk.js';
import { loadPolicy, checkKind, REQUEST_USE_MINUTES } from './discount-policy.js';

export function registerDiscountRequests(app, { q, auth, roles, route, bad, valid, audit, uuid, bcrypt, rateLimit }) {
  const kioskStaff = [auth, roles('owner', 'operator')];
  const network = [auth, roles('network')];
  const pin4 = z.string().regex(/^\d{4}$/);
  const pinLimit = rateLimit({ windowMs: 300000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });

  app.post('/api/store/discount-requests', ...kioskStaff, pinLimit, route(async (req, res) => {
    const v = valid(z.object({
      kind: z.enum(['employee', 'supervisor']), person_id: uuid.optional(), reason: z.string().trim().max(120).optional(),
      pct: z.number().int().min(1).max(100), gross_cents: z.number().int().min(1).max(100000000),
      items_summary: z.string().trim().max(300).default(''), seller_id: uuid, seller_pin: pin4
    }).strict(), req, res); if (!v) return;
    const tid = req.user.tenant_id;
    const k = await checkKind({ query: q }, tid, await loadPolicy({ query: q }, tid), v.kind, v);
    if (k.error) return bad(res, k.status, k.error);
    if (v.pct > k.max_pct) return bad(res, 400, `Desconto de funcionária vai até ${k.max_pct}%`);
    const seller = (await q("SELECT id,name FROM users WHERE id=$1 AND (tenant_id=$2 OR (login_kind='pin' AND $2=ANY(network_unit_ids))) AND active", [v.seller_id, tid])).rows[0];
    if (!seller || !(await pinOk({ query: q }, bcrypt, seller.id, v.seller_pin))) return bad(res, 401, 'PIN incorreto');
    // Um pedido aberto por vendedora: o novo substitui o anterior.
    await q("UPDATE discount_requests SET status='canceled' WHERE tenant_id=$1 AND requested_by=$2 AND status='pending'", [tid, seller.id]);
    const r = (await q(`INSERT INTO discount_requests(tenant_id,kind,employee_id,reason,pct,gross_cents,items_summary,requested_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, expires_at`, [tid, v.kind, k.employee?.id || null, k.reason, v.pct, v.gross_cents, v.items_summary, seller.id])).rows[0];
    await audit(req, 'request', 'discount_request', r.id, tid);
    res.status(201).json({ id: r.id, expires_at: r.expires_at });
  }));

  app.get('/api/store/discount-requests/:id', ...kioskStaff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 404, 'Pedido não encontrado');
    const r = (await q(`SELECT d.status, d.pct, d.kind, d.reason, d.used_sale_id, u.name decided_by, (d.status='pending' AND d.expires_at < now()) expired
      FROM discount_requests d LEFT JOIN users u ON u.id=d.decided_by WHERE d.id=$1 AND d.tenant_id=$2`, [req.params.id, req.user.tenant_id])).rows[0];
    if (!r) return bad(res, 404, 'Pedido não encontrado');
    res.set('Cache-Control', 'no-store').json({ status: r.expired ? 'expired' : r.status, pct: r.pct, kind: r.kind, reason: r.reason, decided_by: r.decided_by || null, used: !!r.used_sale_id });
  }));

  app.post('/api/store/discount-requests/:id/cancel', ...kioskStaff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 404, 'Pedido não encontrado');
    await q("UPDATE discount_requests SET status='canceled' WHERE id=$1 AND tenant_id=$2 AND status='pending'", [req.params.id, req.user.tenant_id]);
    res.json({ ok: true });
  }));

  // Painel da rede: pedidos abertos das unidades que a pessoa enxerga (supervisor: as dela; dono: todas).
  const scope = `t.network_id=$1 AND (NOT $2::boolean OR t.id=ANY($3::uuid[]))`;
  const scopeArgs = req => [req.user.network_id, req.user.network_access === 'supervisor', req.user.network_unit_ids || []];
  app.get('/api/network/discount-requests', ...network, route(async (req, res) => {
    const rows = (await q(`SELECT d.id, coalesce(t.unit_label,t.name) unit, d.kind, e.name employee, d.reason, d.pct, d.gross_cents, d.items_summary,
        s.name seller, to_char(d.created_at AT TIME ZONE 'America/Fortaleza','HH24:MI') at, extract(epoch FROM d.expires_at - now())::int expires_in
      FROM discount_requests d JOIN tenants t ON t.id=d.tenant_id JOIN users s ON s.id=d.requested_by LEFT JOIN users e ON e.id=d.employee_id
      WHERE ${scope} AND d.status='pending' AND d.expires_at > now() ORDER BY d.created_at`, scopeArgs(req))).rows;
    res.set('Cache-Control', 'no-store').json({ items: rows.map(r => ({ ...r, discount_cents: Math.floor(r.gross_cents * r.pct / 100) })), use_minutes: REQUEST_USE_MINUTES });
  }));

  app.post('/api/network/discount-requests/:id/decide', ...network, pinLimit, route(async (req, res) => {
    const v = valid(z.object({ approve: z.boolean(), pin: pin4 }).strict(), req, res); if (!v) return;
    if (!uuid.safeParse(req.params.id).success) return bad(res, 404, 'Pedido não encontrado');
    if (!(await pinOk({ query: q }, bcrypt, req.user.id, v.pin))) return bad(res, 403, 'PIN incorreto');
    const r = (await q(`UPDATE discount_requests d SET status=$5, decided_by=$4, decided_at=now() FROM tenants t
      WHERE d.id=$6 AND t.id=d.tenant_id AND ${scope} AND d.status='pending' AND d.expires_at > now() RETURNING d.id, d.tenant_id`,
      [...scopeArgs(req), req.user.id, v.approve ? 'approved' : 'denied', req.params.id])).rows[0];
    if (!r) return bad(res, 409, 'Esse pedido já foi decidido, cancelado ou venceu');
    await audit(req, v.approve ? 'approve' : 'deny', 'discount_request', r.id, r.tenant_id);
    res.json({ ok: true, status: v.approve ? 'approved' : 'denied' });
  }));
}
