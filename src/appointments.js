// Agenda de serviços (pet shop e demais lojas de serviço).
// O tutor chama no WhatsApp; a atendente abre a agenda, vê o dia e marca: cliente, pet, serviços, horário e coluna
// (tipo de serviço: banho, tosa, veterinário…). Quando o pet chega, o caixa abre já preenchido e o pedido criado
// ali fica ligado ao agendamento. Lançou direto no caixa? O pedido do mesmo pet no mesmo dia é ligado sozinho.
// - GET   /api/agenda/settings · PATCH (dono): colunas, horário de funcionamento, intervalo, vagas por horário
// - GET   /api/agenda/customers?q=   busca por cliente, pet ou WhatsApp (com os pets do tutor)
// - GET   /api/appointments?from=&to=  agendamentos do período, com pet, tutor, pedido e pagamento
// - GET   /api/appointments/counts?from=&to=  quantos por dia (calendário do mês)
// - POST  /api/appointments · PATCH /api/appointments/:id
// - POST  /api/appointments/:id/status   confirmado, agendado, faltou, cancelado
// - POST  /api/appointments/:id/checkin  liga o pedido aberto no caixa (pet chegou)
// - POST  /api/appointments/:id/confirm-sent  mensagem de confirmação enviada pelo WhatsApp
import { z } from 'zod';

const TZ = 'America/Fortaleza';
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const DEFAULT_COLUMNS = {
  pet: [{ key: 'banho', name: 'Banho' }, { key: 'tosa', name: 'Tosa' }, { key: 'vet', name: 'Veterinário' }],
  other: [{ key: 'servicos', name: 'Serviços' }]
};
export function agendaSettings(raw = {}, niche = 'pet') {
  const cols = Array.isArray(raw.columns) && raw.columns.length ? raw.columns : DEFAULT_COLUMNS[niche] || DEFAULT_COLUMNS.other;
  return {
    columns: cols.map(c => ({ key: String(c.key), name: String(c.name), capacity: c.capacity > 0 ? Math.floor(c.capacity) : null })),
    open: raw.open || '07:00', close: raw.close || '19:00', slot: [15, 20, 30, 60].includes(raw.slot) ? raw.slot : 30,
    closed_weekdays: Array.isArray(raw.closed_weekdays) ? raw.closed_weekdays : [0],
    default_duration: raw.default_duration > 0 ? raw.default_duration : 60
  };
}
const settingsBody = z.object({
  columns: z.array(z.object({ key: z.string().trim().regex(/^[a-z0-9_-]{1,30}$/), name: z.string().trim().min(1).max(30), capacity: z.number().int().min(1).max(99).nullable().optional() }).strict()).min(1).max(8)
    .refine(l => new Set(l.map(c => c.key)).size === l.length, 'Colunas repetidas'),
  open: hm, close: hm, slot: z.union([z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
  closed_weekdays: z.array(z.number().int().min(0).max(6)).max(6),
  default_duration: z.number().int().min(10).max(720)
}).strict().refine(v => v.open < v.close, 'O horário de abrir precisa ser antes do de fechar');

const service = z.object({ catalog_id: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(120), price_cents: z.number().int().min(0).max(100000000).nullable().optional() }).strict();
const apptBody = z.object({
  customer_id: z.string().uuid(),
  pet_id: z.string().uuid().nullable().optional(),
  pet_name: z.string().trim().max(80).default(''),
  column_key: z.string().trim().min(1).max(30),
  date: day, time: hm,
  duration_min: z.number().int().min(10).max(720).default(60),
  services: z.array(service).max(20).default([]),
  notes: z.string().trim().max(500).default('')
}).strict();

const SELECT = `SELECT a.id,a.customer_id,a.pet_id,a.pet_name,a.column_key,a.starts_at,a.duration_min,a.services,a.total_cents,a.notes,a.status,
    a.order_id,a.confirm_sent_at,a.created_at,
    to_char(a.starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') date, to_char(a.starts_at AT TIME ZONE '${TZ}','HH24:MI') time,
    c.name customer_name,c.phone customer_phone,
    p.species pet_species,p.breed pet_breed,p.size pet_size,p.coat pet_coat,p.temperament pet_temperament,p.notes pet_notes,
    o.status order_status,o.order_number,
    CASE WHEN a.order_id IS NULL THEN NULL
      WHEN EXISTS(SELECT 1 FROM sales s WHERE s.tenant_id=a.tenant_id AND s.order_id=a.order_id AND s.canceled_at IS NULL) THEN 'paid'
      WHEN EXISTS(SELECT 1 FROM pending_sales ps WHERE ps.tenant_id=a.tenant_id AND ps.order_id=a.order_id AND ps.paid_sale_id IS NULL AND ps.canceled_at IS NULL) THEN 'pending'
      ELSE 'none' END payment
  FROM appointments a JOIN customers c ON c.id=a.customer_id AND c.tenant_id=a.tenant_id
  LEFT JOIN customer_pets p ON p.id=a.pet_id AND p.tenant_id=a.tenant_id AND p.deleted_at IS NULL
  LEFT JOIN orders o ON o.id=a.order_id AND o.tenant_id=a.tenant_id AND o.deleted_at IS NULL`;

export function registerAppointments(app, { q, auth, roles, route, bad, valid, audit, uuid, tid }) {
  const staff = [auth, roles('owner', 'operator')];
  const settingsOf = async id => { const t = (await q('SELECT agenda_settings,niche FROM tenants WHERE id=$1', [id])).rows[0]; return agendaSettings(t?.agenda_settings || {}, t?.niche); };
  const range = req => {
    const from = day.safeParse(req.query.from).success ? req.query.from : null, to = day.safeParse(req.query.to).success ? req.query.to : from;
    if (!from || to < from) return null;
    if ((new Date(to) - new Date(from)) / 864e5 > 62) return null;
    return { from, to };
  };
  // Pedido aberto no caixa sem passar pela agenda: liga ao agendamento do mesmo tutor + pet no mesmo dia.
  const autoLink = (tenant, from, to) => q(`UPDATE appointments a SET order_id=m.order_id, status='arrived', updated_at=now()
    FROM (SELECT DISTINCT ON (a2.id) a2.id, o.id order_id FROM appointments a2
      JOIN orders o ON o.tenant_id=a2.tenant_id AND o.customer_id=a2.customer_id AND o.deleted_at IS NULL
        AND (o.created_at AT TIME ZONE '${TZ}')::date=(a2.starts_at AT TIME ZONE '${TZ}')::date
        AND (a2.pet_name='' OR lower(trim(o.details->>'pet_name'))=lower(trim(a2.pet_name)))
        AND NOT EXISTS(SELECT 1 FROM appointments x WHERE x.order_id=o.id)
      WHERE a2.tenant_id=$1 AND a2.order_id IS NULL AND a2.status IN ('scheduled','confirmed')
        AND (a2.starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND LEAST($3::date,(now() AT TIME ZONE '${TZ}')::date)
      ORDER BY a2.id, abs(extract(epoch FROM o.created_at-a2.starts_at))) m
    WHERE a.id=m.id AND a.order_id IS NULL AND NOT EXISTS(SELECT 1 FROM appointments x WHERE x.order_id=m.order_id)`, [tenant, from, to]).catch(e => console.error('Agenda: vínculo automático', e.code || e.message));
  const one = async (req, id) => (await q(SELECT + ' WHERE a.id=$1 AND a.tenant_id=$2', [id, tid(req)])).rows[0];
  const checkRefs = async (req, v) => {
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [v.customer_id, tid(req)])).rowCount) return 'Cliente não encontrado';
    if (v.pet_id) {
      const p = (await q('SELECT name FROM customer_pets WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.pet_id, tid(req), v.customer_id])).rows[0];
      if (!p) return 'Este animal não é deste tutor'; v.pet_name = p.name;
    }
    const s = await settingsOf(tid(req));
    if (!s.columns.some(c => c.key === v.column_key)) return 'Coluna da agenda inválida';
    return '';
  };
  const totalOf = services => services.length && services.every(x => x.price_cents != null) ? services.reduce((a, x) => a + x.price_cents, 0) : null;

  app.get('/api/agenda/settings', ...staff, route(async (req, res) => res.json(await settingsOf(tid(req)))));
  app.patch('/api/agenda/settings', auth, roles('owner'), route(async (req, res) => {
    const v = valid(settingsBody, req, res); if (!v) return;
    await q('UPDATE tenants SET agenda_settings=$2 WHERE id=$1', [tid(req), JSON.stringify(v)]);
    await audit(req, 'update', 'agenda_settings', tid(req)); res.json(await settingsOf(tid(req)));
  }));

  app.get('/api/agenda/customers', ...staff, route(async (req, res) => {
    const term = String(req.query.q || '').trim().slice(0, 80); if (term.length < 2) return res.json([]);
    const digits = term.replace(/\D/g, '');
    const r = await q(`WITH hit AS (
        SELECT c.id, 0 rank FROM customers c WHERE c.tenant_id=$1 AND c.deleted_at IS NULL AND
          (fp_fold(c.name) LIKE '%'||fp_fold($2)||'%' OR (length($3)>=4 AND regexp_replace(coalesce(c.phone,''),'\\D','','g') LIKE '%'||$3||'%'))
        UNION ALL
        SELECT p.customer_id, 1 FROM customer_pets p WHERE p.tenant_id=$1 AND p.deleted_at IS NULL AND fp_fold(p.name) LIKE fp_fold($2)||'%')
      SELECT c.id,c.name,c.phone,min(h.rank) rank,
        coalesce((SELECT json_agg(json_build_object('id',p.id,'name',p.name,'species',p.species,'breed',p.breed,'size',p.size,'coat',p.coat,'temperament',p.temperament,'notes',p.notes) ORDER BY lower(p.name))
          FROM customer_pets p WHERE p.tenant_id=$1 AND p.customer_id=c.id AND p.deleted_at IS NULL),'[]') pets
      FROM hit h JOIN customers c ON c.id=h.id AND c.tenant_id=$1 AND c.deleted_at IS NULL
      GROUP BY c.id ORDER BY min(h.rank), (fp_fold(c.name) LIKE fp_fold($2)||'%') DESC, c.name LIMIT 12`, [tid(req), term, digits]);
    res.json(r.rows);
  }));

  app.get('/api/agenda/customers/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const r = await q(`SELECT c.id,c.name,c.phone,
        coalesce((SELECT json_agg(json_build_object('id',p.id,'name',p.name,'species',p.species,'breed',p.breed,'size',p.size,'coat',p.coat,'temperament',p.temperament,'notes',p.notes) ORDER BY lower(p.name))
          FROM customer_pets p WHERE p.tenant_id=$1 AND p.customer_id=c.id AND p.deleted_at IS NULL),'[]') pets
      FROM customers c WHERE c.tenant_id=$1 AND c.id=$2 AND c.deleted_at IS NULL`, [tid(req), req.params.id]);
    if (!r.rowCount) return bad(res, 404, 'Cliente não encontrado'); res.json(r.rows[0]);
  }));
  app.get('/api/appointments/counts', ...staff, route(async (req, res) => {
    const r0 = range(req); if (!r0) return bad(res, 400, 'Período inválido');
    const r = await q(`SELECT to_char(starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') date, count(*)::int n FROM appointments
      WHERE tenant_id=$1 AND status<>'canceled' AND (starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date GROUP BY 1`, [tid(req), r0.from, r0.to]);
    res.json(Object.fromEntries(r.rows.map(x => [x.date, x.n])));
  }));
  app.get('/api/appointments', ...staff, route(async (req, res) => {
    const r0 = range(req); if (!r0) return bad(res, 400, 'Período inválido');
    await autoLink(tid(req), r0.from, r0.to);
    const r = await q(SELECT + ` WHERE a.tenant_id=$1 AND (a.starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date ORDER BY a.starts_at, a.created_at`, [tid(req), r0.from, r0.to]);
    res.json(r.rows);
  }));

  app.post('/api/appointments', ...staff, route(async (req, res) => {
    const v = valid(apptBody, req, res); if (!v) return;
    const err = await checkRefs(req, v); if (err) return bad(res, 400, err);
    const r = await q(`INSERT INTO appointments(tenant_id,customer_id,pet_id,pet_name,column_key,starts_at,duration_min,services,total_cents,notes,created_by)
      VALUES($1,$2,$3,$4,$5,(($6||' '||$7)::timestamp AT TIME ZONE '${TZ}'),$8,$9,$10,$11,$12) RETURNING id`,
      [tid(req), v.customer_id, v.pet_id || null, v.pet_name, v.column_key, v.date, v.time, v.duration_min, JSON.stringify(v.services), totalOf(v.services), v.notes, req.user.id]);
    await audit(req, 'create', 'appointment', r.rows[0].id); res.status(201).json(await one(req, r.rows[0].id));
  }));
  app.patch('/api/appointments/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(apptBody, req, res); if (!v) return;
    const err = await checkRefs(req, v); if (err) return bad(res, 400, err);
    // Remarcar para outro dia ou horário zera a confirmação enviada.
    const r = await q(`UPDATE appointments SET customer_id=$3,pet_id=$4,pet_name=$5,column_key=$6,
        confirm_sent_at=CASE WHEN starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}') THEN confirm_sent_at END,
        status=CASE WHEN starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}') OR status NOT IN ('confirmed') THEN status ELSE 'scheduled' END,
        starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}'),duration_min=$9,services=$10,total_cents=$11,notes=$12,updated_at=now()
      WHERE id=$1 AND tenant_id=$2 RETURNING id`,
      [req.params.id, tid(req), v.customer_id, v.pet_id || null, v.pet_name, v.column_key, v.date, v.time, v.duration_min, JSON.stringify(v.services), totalOf(v.services), v.notes]);
    if (!r.rowCount) return bad(res, 404, 'Agendamento não encontrado');
    await audit(req, 'update', 'appointment', req.params.id); res.json(await one(req, req.params.id));
  }));
  app.post('/api/appointments/:id/status', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(z.object({ status: z.enum(['scheduled', 'confirmed', 'no_show', 'canceled']) }).strict(), req, res); if (!v) return;
    const r = await q(`UPDATE appointments SET status=$3,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND (order_id IS NULL OR $3 IN ('scheduled','confirmed')) RETURNING id`, [req.params.id, tid(req), v.status]);
    if (!r.rowCount) return bad(res, 400, 'Este pet já chegou: o atendimento segue pelo pedido.');
    await audit(req, 'status_' + v.status, 'appointment', req.params.id); res.json(await one(req, req.params.id));
  }));
  app.post('/api/appointments/:id/checkin', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(z.object({ order_id: z.string().uuid() }).strict(), req, res); if (!v) return;
    const a = (await q('SELECT customer_id FROM appointments WHERE id=$1 AND tenant_id=$2', [req.params.id, tid(req)])).rows[0];
    if (!a) return bad(res, 404, 'Agendamento não encontrado');
    if (!(await q('SELECT 1 FROM orders WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.order_id, tid(req), a.customer_id])).rowCount) return bad(res, 400, 'Pedido não é deste cliente');
    if ((await q('SELECT 1 FROM appointments WHERE order_id=$1 AND id<>$2', [v.order_id, req.params.id])).rowCount) return bad(res, 400, 'Este pedido já está ligado a outro agendamento');
    await q(`UPDATE appointments SET order_id=$3,status='arrived',updated_at=now() WHERE id=$1 AND tenant_id=$2`, [req.params.id, tid(req), v.order_id]);
    await audit(req, 'checkin', 'appointment', req.params.id); res.json(await one(req, req.params.id));
  }));
  app.post('/api/appointments/:id/confirm-sent', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const r = await q('UPDATE appointments SET confirm_sent_at=now(),updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Agendamento não encontrado');
    res.json(await one(req, req.params.id));
  }));
}
