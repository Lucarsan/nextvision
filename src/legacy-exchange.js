// Troca/devolução de compra feita ANTES do sistema (Audace, 04/12/2026).
// A venda não tem código de comprovante, então a vendedora registra:
//   - a cliente (nome e WhatsApp), a data e a unidade da compra, o nº do certificado/nota (se tiver);
//   - as peças que voltaram (bipadas do cadastro desta unidade: entram no estoque daqui);
//   - a foto do certificado de garantia físico (obrigatória, regra do Gabriel) e da nota fiscal;
//   - o crédito de troca (até o preço atual das peças), com o PIN de quem fez.
// Fica como atendimento de garantia já resolvido, sem venda, e aparece para supervisores e gestão em
// "trocas ou devoluções" do painel da rede, com as fotos e quem fez.
import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { pinOk } from './kiosk.js';
import { saveNewCustomer } from './kiosk-customers.js';
import { putObject, presign, storageReady } from './object-storage.js';

const TZ = 'America/Fortaleza';
export const LEGACY_EXCHANGE_DAYS = 30;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
// Confere pelos primeiros bytes que é mesmo uma imagem (não confia só no Content-Type).
const looksLike = (type, b) => type === 'image/jpeg' ? b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  : type === 'image/png' ? b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  : type === 'image/webp' ? b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' : false;

export function registerLegacyExchange(app, { q, db, auth, roles, route, bad, valid, audit, uuid, bcrypt, rateLimit }) {
  const kioskStaff = [auth, roles('owner', 'operator')];
  const network = [auth, roles('network')];
  const today = async () => (await q(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') d`, [TZ])).rows[0].d;

  // 0) O caixa só mostra "Registrar troca sem código" quando o armazenamento das fotos está configurado.
  app.get('/api/store/legacy-exchange/ready', ...kioskStaff, route(async (_req, res) => { res.json({ ready: storageReady() }); }));

  // 1) Foto (certificado ou nota fiscal): o caixa já manda reduzida (JPEG ~300 KB). Fica sem atendimento até a troca gravar.
  app.post('/api/store/warranty/attachments', ...kioskStaff,
    rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }),
    express.raw({ type: Object.keys(TYPES), limit: '4mb' }),
    route(async (req, res) => {
      const kind = String(req.query.kind || '');
      if (!['certificado', 'nota_fiscal'].includes(kind)) return bad(res, 400, 'Tipo de foto inválido');
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const body = req.body;
      if (!TYPES[type] || !Buffer.isBuffer(body) || body.length < 100 || !looksLike(type, body)) return bad(res, 400, 'Envie uma foto (JPG, PNG ou WEBP)');
      if (!storageReady()) return bad(res, 503, 'Armazenamento de fotos não configurado no servidor');
      const id = crypto.randomUUID(), month = (await today()).slice(0, 7);
      const key = `trocas/${req.user.tenant_id}/${month}/${id}.${TYPES[type]}`;
      try { await putObject(key, body, type); } catch (e) { return bad(res, 502, 'Não foi possível guardar a foto agora. Tente de novo. (' + e.message + ')'); }
      await q('INSERT INTO warranty_attachments(id,tenant_id,kind,object_key,content_type,size_bytes) VALUES($1,$2,$3,$4,$5,$6)', [id, req.user.tenant_id, kind, key, type, body.length]);
      res.status(201).json({ id, kind, size_bytes: body.length });
    }));

  // 2) A troca em si: tudo numa transação (cliente, atendimento, peças no estoque, crédito e fotos).
  app.post('/api/store/warranty/legacy', ...kioskStaff, route(async (req, res) => {
    const v = valid(z.object({
      kind: z.enum(['troca', 'devolucao']),
      customer: z.object({ name: z.string().trim().min(2, 'Nome da cliente').max(120), phone: z.string().trim().max(30) }).strict(),
      purchased_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data da compra'),
      purchase_unit_id: uuid.optional(),
      ref: z.string().trim().max(60).default(''),
      note: z.string().trim().max(300).default(''),
      items: z.array(z.object({ product_id: uuid, quantity: z.number().int().min(1).max(99) }).strict()).min(1, 'Bipe a peça que a cliente trouxe').max(30),
      amount_cents: z.number().int().min(1).max(100000000),
      attachments: z.array(uuid).min(1, 'Anexe a foto do certificado de garantia').max(6),
      seller_id: uuid.optional(), seller_pin: z.string().regex(/^\d{4}$/).optional()
    }).strict(), req, res); if (!v) return;
    const tid = req.user.tenant_id;
    const phone = v.customer.phone.replace(/\D/g, '');
    if (phone.length < 10 || phone.length > 13) return bad(res, 400, 'WhatsApp da cliente com DDD');
    const day = await today();
    if (v.purchased_on > day) return bad(res, 400, 'A data da compra não pode ser depois de hoje');
    // Unidade onde a cliente comprou (desta rede). Se nessa data a unidade já vendia pelo sistema, a venda tem código.
    const me = (await q('SELECT network_id FROM tenants WHERE id=$1', [tid])).rows[0];
    const unitId = v.purchase_unit_id || tid;
    const pu = (await q('SELECT id, coalesce(unit_label,name) label, network_id FROM tenants WHERE id=$1', [unitId])).rows[0];
    if (!pu || (unitId !== tid && (!me?.network_id || pu.network_id !== me.network_id))) return bad(res, 400, 'Unidade da compra não encontrada nesta rede');
    const first = (await q(`SELECT to_char(min(created_at AT TIME ZONE $2), 'YYYY-MM-DD') d FROM sales WHERE tenant_id=$1 AND backdated_at IS NULL`, [unitId, TZ])).rows[0].d;
    if (first && v.purchased_on > first) return bad(res, 409, `${pu.label} já vendia pelo sistema em ${v.purchased_on.split('-').reverse().join('/')}: essa compra tem código no comprovante. Procure pelo código ou em Vendas.`);
    // Quem fez (PIN). Fora do quiosque, o próprio usuário.
    let who = { id: req.user.id, name: null };
    if (req.user.kiosk) {
      const u = v.seller_id ? (await q("SELECT id, name FROM users WHERE id=$1 AND (tenant_id=$2 OR (login_kind='pin' AND $2=ANY(network_unit_ids))) AND active", [v.seller_id, tid])).rows[0] : null;
      if (!u || !(await pinOk({ query: q }, bcrypt, u.id, v.seller_pin))) return bad(res, 401, 'PIN incorreto');
      who = u;
    }
    const c = await db.connect(); let claimId, validDays = 180;
    try {
      await c.query('BEGIN');
      // Fotos: desta unidade, ainda soltas; pelo menos um certificado.
      const att = (await c.query('SELECT id, kind FROM warranty_attachments WHERE id=ANY($1::uuid[]) AND tenant_id=$2 AND claim_id IS NULL FOR UPDATE', [v.attachments, tid])).rows;
      if (att.length !== new Set(v.attachments).size) { await c.query('ROLLBACK'); return bad(res, 400, 'Foto não encontrada. Tire a foto de novo.'); }
      if (!att.some(a => a.kind === 'certificado')) { await c.query('ROLLBACK'); return bad(res, 400, 'Anexe a foto do certificado de garantia'); }
      // Peças desta unidade; o crédito não passa do preço atual delas.
      const qty = new Map(); for (const it of v.items) qty.set(it.product_id, (qty.get(it.product_id) || 0) + it.quantity);
      const prods = (await c.query("SELECT id, name, price_cents FROM products WHERE id=ANY($1::uuid[]) AND tenant_id=$2 AND active AND kind='product'", [[...qty.keys()], tid])).rows;
      if (prods.length !== qty.size) { await c.query('ROLLBACK'); return bad(res, 400, 'Peça não encontrada no cadastro desta unidade'); }
      const cap = prods.reduce((a, p) => a + Number(p.price_cents || 0) * qty.get(p.id), 0);
      if (v.amount_cents > cap) { await c.query('ROLLBACK'); return bad(res, 400, 'O crédito não pode passar do preço das peças (' + (cap / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ')'); }
      const cust = await saveNewCustomer(c, tid, { name: v.customer.name, phone, cpf: '', birth_date: '', email: '', postal_code: '', address: '' });
      const net = me?.network_id ? (await c.query('SELECT credit_valid_days FROM store_networks WHERE id=$1', [me.network_id])).rows[0] : null;
      claimId = (await c.query(`INSERT INTO warranty_claims(tenant_id, sale_id, kind, note, opened_by, due_on, closed_at, closed_by, close_note,
          credit_cents, credit_authorized_by, credited_at, legacy_customer_id, legacy_purchased_on, legacy_unit_id, legacy_ref)
        VALUES($1, NULL, $2, nullif($3,''), $4, (now() AT TIME ZONE $5)::date, now(), $4, 'Troca de compra anterior ao sistema, resolvida no ato', $6, $4, now(), $7, $8, $9, nullif($10,'')) RETURNING id`,
        [tid, v.kind, v.note, who.id, TZ, v.amount_cents, cust.id, v.purchased_on, unitId, v.ref])).rows[0].id;
      await c.query('UPDATE warranty_attachments SET claim_id=$1 WHERE id=ANY($2::uuid[])', [claimId, v.attachments]);
      const label = (v.kind === 'troca' ? 'Troca' : 'Devolução') + ' sem código · compra de ' + v.purchased_on.split('-').reverse().join('/');
      for (const p of prods) {
        const n = qty.get(p.id);
        const st = (await c.query('UPDATE products SET stock_qty=CASE WHEN stock_qty IS NULL THEN NULL ELSE LEAST(999999,stock_qty+$2) END, updated_at=now() WHERE id=$1 RETURNING stock_qty', [p.id, n])).rows[0];
        await c.query(`INSERT INTO stock_movements(tenant_id,product_id,kind,quantity,created_by,stock_before,stock_after,note) VALUES($1,$2,'return',$3,$4,$5,$6,$7)`,
          [tid, p.id, n, who.id, st.stock_qty == null ? null : st.stock_qty - n, st.stock_qty, label]);
        await c.query('INSERT INTO warranty_returns(claim_id,sale_item_id,tenant_id,product_id,quantity,created_by) VALUES($1,NULL,$2,$3,$4,$5)', [claimId, tid, p.id, n, who.id]);
      }
      await c.query(`INSERT INTO cashback_lots(tenant_id,customer_id,sale_id,amount_cents,remaining_cents,percent_snapshot,expires_on,kind,warranty_claim_id)
        VALUES($1,$2,NULL,$3,$3,0,(now() AT TIME ZONE '${TZ}')::date + $4::int,'credit',$5)`, [tid, cust.id, v.amount_cents, validDays = net?.credit_valid_days || 180, claimId]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    await audit(req, 'legacy_exchange', 'warranty_claim', claimId, tid);
    const days = Math.round((Date.parse(day) - Date.parse(v.purchased_on)) / 86400000);
    res.status(201).json({ id: claimId, credit_cents: v.amount_cents, authorized_by: who.name, returned_pieces: v.items.reduce((a, i) => a + i.quantity, 0),
      valid_days: validDays, out_of_window: days > LEGACY_EXCHANGE_DAYS });
  }));

  // 3) Supervisores e gestão: abrir a foto (link que vence em 5 minutos), só das unidades que enxergam.
  app.get('/api/network/warranty-attachments/:id', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 404, 'Foto não encontrada');
    const a = (await q(`SELECT a.object_key FROM warranty_attachments a JOIN tenants t ON t.id=a.tenant_id
      WHERE a.id=$1 AND a.claim_id IS NOT NULL AND t.network_id=$2 AND (NOT $3::boolean OR t.id=ANY($4::uuid[]))`,
      [req.params.id, req.user.network_id, req.user.network_access === 'supervisor', req.user.network_unit_ids || []])).rows[0];
    if (!a) return bad(res, 404, 'Foto não encontrada');
    const url = presign('GET', a.object_key, { expires: 300 });
    if (!url) return bad(res, 503, 'Armazenamento de fotos não configurado no servidor');
    await audit(req, 'view', 'warranty_attachment', req.params.id);
    res.set('Cache-Control', 'no-store').json({ url });
  }));
}
