// Ofertas no link: a loja escolhe até 8 itens (produto do estoque, serviço do cadastro ou item avulso), com foto,
// para oferecer ao tutor no link de agendamento e na página de acompanhamento ao vivo (pet na loja).
// - GET/POST /api/link-offers · PATCH/DELETE /api/link-offers/:id · PUT /api/link-offers/:id/photo
// - GET /api/public/link-offers/:id/photo
// - GET /api/offer-requests?status=pending · POST /api/offer-requests/:id/status   (painel: lançar no caixa / recusar)
// - GET/POST /api/public/orders/:token/offers   (tutor pede durante o atendimento)
import { z } from 'zod';
import crypto from 'node:crypto';

const MAX_OFFERS = 8;
const OFFER = `o.id,o.title,o.description,o.price_cents,o.product_id,o.catalog_id,o.show_booking,o.show_live,o.position,o.active,(o.photo IS NOT NULL) has_photo,o.updated_at,
  p.name product_name,p.stock_qty product_stock,sc.name catalog_name`;
const FROM = `FROM link_offers o LEFT JOIN products p ON p.id=o.product_id AND p.tenant_id=o.tenant_id LEFT JOIN service_catalog sc ON sc.id=o.catalog_id AND sc.tenant_id=o.tenant_id`;
const body = z.object({
  title: z.string().trim().min(2).max(60), description: z.string().trim().max(140).default(''),
  price_cents: z.number().int().min(0).max(10000000), product_id: z.string().uuid().nullable().optional(), catalog_id: z.string().uuid().nullable().optional(),
  show_booking: z.boolean().default(true), show_live: z.boolean().default(true), active: z.boolean().default(true), position: z.number().int().min(0).max(99).optional()
}).strict();
export const photoUrl = (base, o) => o.has_photo ? `${base}/api/public/link-offers/${o.id}/photo?v=${new Date(o.updated_at).getTime()}` : null;
// Ofertas públicas (para o link de agendamento ou o acompanhamento).
export async function publicOffers(q, tenantId, where) {
  const r = await q(`SELECT ${OFFER} ${FROM} WHERE o.tenant_id=$1 AND o.active AND o.${where === 'live' ? 'show_live' : 'show_booking'}
    AND (o.product_id IS NULL OR p.active) ORDER BY o.position, o.created_at LIMIT ${MAX_OFFERS}`, [tenantId]);
  return r.rows.map(o => ({ id: o.id, title: o.title, description: o.description, price_cents: o.price_cents, photo: photoUrl('', o), kind: o.product_id ? 'product' : o.catalog_id ? 'service' : 'other' }));
}

export function registerLinkOffers(app, { q, auth, roles, route, bad, valid, audit, uuid, tid, rateLimit }) {
  const staff = [auth, roles('owner', 'operator')];
  const one = async (req, id) => (await q(`SELECT ${OFFER} ${FROM} WHERE o.id=$1 AND o.tenant_id=$2`, [id, tid(req)])).rows[0];
  const refsOk = async (req, v) => {
    if (v.product_id && !(await q('SELECT 1 FROM products WHERE id=$1 AND tenant_id=$2', [v.product_id, tid(req)])).rowCount) return 'Produto não encontrado';
    if (v.catalog_id && !(await q('SELECT 1 FROM service_catalog WHERE id=$1 AND tenant_id=$2', [v.catalog_id, tid(req)])).rowCount) return 'Serviço não encontrado';
    if (v.product_id && v.catalog_id) return 'Escolha produto ou serviço, não os dois';
    return '';
  };
  app.get('/api/link-offers', ...staff, route(async (req, res) => {
    res.json((await q(`SELECT ${OFFER} ${FROM} WHERE o.tenant_id=$1 ORDER BY o.position, o.created_at`, [tid(req)])).rows.map(o => ({ ...o, photo: photoUrl('', o) })));
  }));
  app.post('/api/link-offers', ...staff, route(async (req, res) => {
    const v = valid(body, req, res); if (!v) return;
    const e = await refsOk(req, v); if (e) return bad(res, 400, e);
    const n = (await q('SELECT count(*)::int n, coalesce(max(position),-1)::int m FROM link_offers WHERE tenant_id=$1', [tid(req)])).rows[0];
    if (n.n >= 20) return bad(res, 409, 'Limite de 20 ofertas cadastradas. Exclua alguma antes.');
    const r = await q(`INSERT INTO link_offers(tenant_id,title,description,price_cents,product_id,catalog_id,show_booking,show_live,active,position) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [tid(req), v.title, v.description, v.price_cents, v.product_id || null, v.catalog_id || null, v.show_booking, v.show_live, v.active, v.position ?? n.m + 1]);
    await audit(req, 'create', 'link_offer', r.rows[0].id); const o = await one(req, r.rows[0].id); res.status(201).json({ ...o, photo: photoUrl('', o) });
  }));
  app.patch('/api/link-offers/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Oferta inválida');
    const v = valid(body, req, res); if (!v) return;
    const e = await refsOk(req, v); if (e) return bad(res, 400, e);
    const r = await q(`UPDATE link_offers SET title=$3,description=$4,price_cents=$5,product_id=$6,catalog_id=$7,show_booking=$8,show_live=$9,active=$10,position=COALESCE($11,position),updated_at=now()
      WHERE id=$1 AND tenant_id=$2 RETURNING id`, [req.params.id, tid(req), v.title, v.description, v.price_cents, v.product_id || null, v.catalog_id || null, v.show_booking, v.show_live, v.active, v.position ?? null]);
    if (!r.rowCount) return bad(res, 404, 'Oferta não encontrada');
    await audit(req, 'update', 'link_offer', req.params.id); const o = await one(req, req.params.id); res.json({ ...o, photo: photoUrl('', o) });
  }));
  app.delete('/api/link-offers/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Oferta inválida');
    const r = await q('DELETE FROM link_offers WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Oferta não encontrada');
    await audit(req, 'delete', 'link_offer', req.params.id); res.status(204).end();
  }));
  app.put('/api/link-offers/:id/photo', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Oferta inválida');
    const v = valid(z.object({ mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']), base64: z.string().min(10).max(360000) }).strict(), req, res); if (!v) return;
    const bin = Buffer.from(v.base64, 'base64');
    if (!bin.length || bin.length > 262144) return bad(res, 400, 'Imagem inválida ou maior que 256 KB');
    const ok = { 'image/png': bin.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/jpeg': bin[0] === 255 && bin[1] === 216 && bin[2] === 255, 'image/webp': bin.toString('ascii', 0, 4) === 'RIFF' && bin.toString('ascii', 8, 12) === 'WEBP' };
    if (!ok[v.mime_type]) return bad(res, 400, 'Formato de imagem inválido');
    const r = await q('UPDATE link_offers SET photo=$3,photo_type=$4,updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, tid(req), bin, v.mime_type]);
    if (!r.rowCount) return bad(res, 404, 'Oferta não encontrada');
    const o = await one(req, req.params.id); res.json({ ...o, photo: photoUrl('', o) });
  }));
  app.get('/api/public/link-offers/:id/photo', rateLimit({ windowMs: 60000, limit: 240 }), route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 404, 'Não encontrado');
    const r = await q(`SELECT o.photo,o.photo_type FROM link_offers o JOIN tenants t ON t.id=o.tenant_id WHERE o.id=$1 AND o.photo IS NOT NULL AND t.status IN ('trial','active','past_due')`, [req.params.id]);
    if (!r.rowCount) return bad(res, 404, 'Imagem não encontrada');
    res.type(r.rows[0].photo_type).set('Cache-Control', 'public, max-age=86400').send(r.rows[0].photo);
  }));

  // ---------- Pedidos do tutor durante o atendimento ----------
  const REQ = `SELECT r.id,r.order_id,r.offer_id,r.title,r.price_cents,r.qty,r.product_id,r.catalog_id,r.status,r.created_at,
      o.order_number,o.customer_id,o.details->>'pet_name' pet_name,o.status order_status,c.name customer_name,c.phone customer_phone
    FROM offer_requests r JOIN orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id LEFT JOIN customers c ON c.id=o.customer_id`;
  app.get('/api/offer-requests', ...staff, route(async (req, res) => {
    const pending = req.query.status !== 'all';
    res.json((await q(REQ + ` WHERE r.tenant_id=$1 AND ($2::boolean IS FALSE OR r.status='pending') AND r.created_at > now() - interval '3 days' ORDER BY r.created_at DESC LIMIT 100`, [tid(req), pending])).rows);
  }));
  app.post('/api/offer-requests/:id/status', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Pedido inválido');
    const v = valid(z.object({ status: z.enum(['added', 'declined']) }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE offer_requests SET status=$3,handled_at=now(),handled_by=$4 WHERE id=$1 AND tenant_id=$2 RETURNING id`, [req.params.id, tid(req), v.status, req.user.id]);
    if (!r.rowCount) return bad(res, 404, 'Pedido não encontrado');
    await audit(req, 'offer_' + v.status, 'offer_request', req.params.id); res.json((await q(REQ + ' WHERE r.id=$1', [req.params.id])).rows[0]);
  }));

  const digest = t => crypto.createHash('sha256').update(t).digest('hex');
  const orderByToken = async token => /^[\w-]{16,100}$/.test(token) ? (await q(`SELECT o.id,o.tenant_id,o.status,o.details->>'pet_name' pet_name FROM orders o JOIN tenants t ON t.id=o.tenant_id
      WHERE (o.public_token_hash=$1 OR o.share_code=$2) AND o.deleted_at IS NULL AND t.status IN ('trial','active','past_due')`, [digest(token), token])).rows[0] : null;
  app.get('/api/public/orders/:token/offers', rateLimit({ windowMs: 60000, limit: 60 }), route(async (req, res) => {
    const o = await orderByToken(req.params.token); if (!o) return bad(res, 404, 'Pedido não encontrado');
    const open = o.status !== 'completed';
    const asked = (await q(`SELECT offer_id,title,qty,status FROM offer_requests WHERE order_id=$1 ORDER BY created_at`, [o.id])).rows;
    res.json({ open, pet_name: o.pet_name || '', offers: open ? await publicOffers(q, o.tenant_id, 'live') : [], asked });
  }));
  app.post('/api/public/orders/:token/offers', rateLimit({ windowMs: 600000, limit: 20, message: { error: 'Muitos pedidos seguidos. Fale com a loja pelo WhatsApp.' } }), route(async (req, res) => {
    const o = await orderByToken(req.params.token); if (!o) return bad(res, 404, 'Pedido não encontrado');
    if (o.status === 'completed') return bad(res, 400, 'O atendimento já terminou. Fale com a loja pelo WhatsApp.');
    const v = valid(z.object({ offer_id: z.string().uuid(), qty: z.number().int().min(1).max(5).default(1) }).strict(), req, res); if (!v) return;
    const of = (await q(`SELECT id,title,price_cents,product_id,catalog_id FROM link_offers WHERE id=$1 AND tenant_id=$2 AND active AND show_live`, [v.offer_id, o.tenant_id])).rows[0];
    if (!of) return bad(res, 404, 'Oferta indisponível');
    // Mesmo item ainda não lançado: soma a quantidade em vez de duplicar o aviso.
    const up = await q(`UPDATE offer_requests SET qty=LEAST(20,qty+$3),created_at=now() WHERE order_id=$1 AND offer_id=$2 AND status='pending' RETURNING id`, [o.id, of.id, v.qty]);
    if (!up.rowCount) await q(`INSERT INTO offer_requests(tenant_id,order_id,offer_id,title,price_cents,qty,product_id,catalog_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [o.tenant_id, o.id, of.id, of.title, of.price_cents, v.qty, of.product_id, of.catalog_id]);
    res.status(201).json({ ok: true });
  }));
}
