// Agenda de serviços (pet shop e demais lojas de serviço).
// O tutor chama no WhatsApp; a atendente abre a agenda, vê o dia e marca: cliente, pet, serviços, horário e coluna
// (tipo de serviço: banho, tosa, veterinário…). Quando o pet chega, o caixa abre já preenchido e o pedido criado
// ali fica ligado ao agendamento. Lançou direto no caixa? O pedido do mesmo pet no mesmo dia é ligado sozinho.
// Fase 2: repetir (série), pacotes com saldo, leva e traz e pedido de horário pelo link da loja.
// - GET   /api/agenda/settings · PATCH (dono): colunas, horário, intervalo, vagas, dias fechados, link do tutor
// - GET   /api/agenda/customers?q=  · /api/agenda/customers/:id   busca por cliente, pet ou WhatsApp (com os pets)
// - GET   /api/appointments?from=&to=  · /api/appointments/counts · /api/appointments/requests (pedidos pelo link)
// - POST  /api/appointments (repeat: série) · PATCH /api/appointments/:id
// - POST  /api/appointments/:id/status | checkin | confirm-sent | transport | cancel-series
// - GET   /api/packages?customer_id=&q= · POST /api/packages · POST /api/packages/:id/cancel · POST|GET /api/packages/:id/uses · DELETE /api/package-uses/:id
// - GET   /api/public/agenda/:slug · POST /api/public/agenda/:slug/request   página pública /agendar/<loja>
import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { geocode, drivingKm, feeFor, pointFromLink } from './geo.js';
import { publicOffers } from './link-offers.js';

const TZ = 'America/Fortaleza';
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const optHm = z.union([hm, z.literal(''), z.null()]).optional().transform(v => v || null);
const DEFAULT_COLUMNS = {
  pet: [{ key: 'banho', name: 'Banho' }, { key: 'tosa', name: 'Tosa' }, { key: 'vet', name: 'Veterinário' }],
  other: [{ key: 'servicos', name: 'Serviços' }]
};
export function agendaSettings(raw = {}, niche = 'pet') {
  const cols = Array.isArray(raw.columns) && raw.columns.length ? raw.columns : DEFAULT_COLUMNS[niche] || DEFAULT_COLUMNS.other;
  const columns = cols.map(c => ({ key: String(c.key), name: String(c.name), capacity: c.capacity > 0 ? Math.floor(c.capacity) : null }));
  const o = raw.online || {};
  return {
    columns, open: raw.open || '07:00', close: raw.close || '19:00', slot: [15, 20, 30, 60].includes(raw.slot) ? raw.slot : 30,
    closed_weekdays: Array.isArray(raw.closed_weekdays) ? raw.closed_weekdays : [0],
    default_duration: raw.default_duration > 0 ? raw.default_duration : 60,
    online: {
      enabled: !!o.enabled,
      columns: Array.isArray(o.columns) ? o.columns.filter(k => columns.some(c => c.key === k)) : columns.filter(c => c.key !== 'vet').map(c => c.key),
      capacity: o.capacity > 0 ? Math.floor(o.capacity) : 2,
      notice_hours: o.notice_hours >= 0 ? Math.floor(o.notice_hours) : 2,
      days: o.days > 0 ? Math.floor(o.days) : 14,
      until: hm.safeParse(o.until).success ? o.until : '', // último horário que o tutor pode pedir (vazio = até fechar)
      auto: o.auto !== false // true: o horário escolhido pelo tutor já entra agendado; false: fica como pedido até a atendente aceitar
    },
    // Taxa do leva e traz. Padrão: a tabela da Alê Pet's, uma taxa por atendimento (cobre buscar e entregar);
    // per_leg = cobrar cada trecho (buscar e entregar = 2 taxas); max_cents = teto.
    transport_fees: { per_leg: false, max_cents: null, ...(raw.transport_fees?.tiers?.length ? raw.transport_fees : { tiers: [{ up_to_km: 1, cents: 500 }, { up_to_km: 2, cents: 1500 }, { up_to_km: 3, cents: 2500 }, { up_to_km: 4, cents: 4000 }], per_km_cents: 1000 }) },
    store_geo: raw.store_geo && Number.isFinite(raw.store_geo.lat) ? raw.store_geo : null
  };
}
const settingsBody = z.object({
  columns: z.array(z.object({ key: z.string().trim().regex(/^[a-z0-9_-]{1,30}$/), name: z.string().trim().min(1).max(30), capacity: z.number().int().min(1).max(99).nullable().optional() }).strict()).min(1).max(8)
    .refine(l => new Set(l.map(c => c.key)).size === l.length, 'Colunas repetidas'),
  open: hm, close: hm, slot: z.union([z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
  closed_weekdays: z.array(z.number().int().min(0).max(6)).max(6),
  default_duration: z.number().int().min(10).max(720),
  online: z.object({ enabled: z.boolean(), columns: z.array(z.string().max(30)).max(8), capacity: z.number().int().min(1).max(50),
    notice_hours: z.number().int().min(0).max(72), days: z.number().int().min(1).max(60), until: z.union([hm, z.literal('')]).optional(), auto: z.boolean().optional() }).strict().optional(),
  transport_fees: z.object({ tiers: z.array(z.object({ up_to_km: z.number().positive().max(200), cents: z.number().int().min(0).max(10000000) }).strict()).min(1).max(12),
    per_km_cents: z.number().int().min(0).max(1000000), per_leg: z.boolean().optional(), max_cents: z.number().int().min(0).max(10000000).nullable().optional() }).strict().optional(),
  store_pin: z.string().trim().max(500).optional() // link do Google Maps / pin da loja (mais exato que o endereço)
}).strict().refine(v => v.open < v.close, 'O horário de abrir precisa ser antes do de fechar');

const service = z.object({ catalog_id: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(120), price_cents: z.number().int().min(0).max(100000000).nullable().optional(), pkg: z.boolean().optional(), fee: z.boolean().optional(),
  product_id: z.string().uuid().nullable().optional(), qty: z.number().int().min(1).max(20).optional(), offer: z.boolean().optional() }).strict();
const apptBody = z.object({
  customer_id: z.string().uuid(),
  pet_id: z.string().uuid().nullable().optional(),
  pet_name: z.string().trim().max(80).default(''),
  column_key: z.string().trim().min(1).max(30),
  date: day, time: hm,
  duration_min: z.number().int().min(10).max(720).default(60),
  services: z.array(service).max(20).default([]),
  notes: z.string().trim().max(500).default(''),
  package_id: z.string().uuid().nullable().optional(),
  transport: z.enum(['none', 'pickup', 'dropoff', 'both']).default('none'),
  pickup_time: optHm, dropoff_time: optHm,
  address: z.string().trim().max(300).default(''),
  transport_km: z.number().min(0).max(999).nullable().optional(),
  // Junto no mesmo atendimento (ex.: banho e depois tosa): outra coluna, logo em seguida.
  also: z.object({ column_key: z.string().trim().min(1).max(30), time: hm, duration_min: z.number().int().min(10).max(720).default(60), services: z.array(service).max(20).default([]) }).strict().optional(),
  repeat: z.object({ every_days: z.union([z.literal(7), z.literal(14), z.literal(21), z.literal(28)]), count: z.number().int().min(2).max(12) }).strict().optional()
}).strict();

const PKG_USED = `(SELECT count(*) FROM package_uses u WHERE u.package_id=pk.id)::int`;
const PKG_RESERVED = `(SELECT count(*) FROM appointments r WHERE r.package_id=pk.id AND r.status IN ('requested','scheduled','confirmed') AND NOT EXISTS(SELECT 1 FROM package_uses u WHERE u.appointment_id=r.id))::int`;
const PKG_SELECT = `SELECT pk.id,pk.customer_id,pk.pet_id,pk.name,pk.total_uses,pk.price_cents,to_char(pk.expires_on,'YYYY-MM-DD') expires_on,pk.notes,pk.created_at,pk.canceled_at,
    ${PKG_USED} used, ${PKG_RESERVED} reserved, c.name customer_name, c.phone customer_phone, p.name pet_name
  FROM pet_packages pk JOIN customers c ON c.id=pk.customer_id AND c.tenant_id=pk.tenant_id LEFT JOIN customer_pets p ON p.id=pk.pet_id`;

const SELECT = `SELECT a.id,a.customer_id,a.pet_id,a.pet_name,a.column_key,a.starts_at,a.duration_min,a.services,a.total_cents,a.notes,a.status,
    a.order_id,a.confirm_sent_at,a.created_at,a.series_id,a.group_id,a.package_id,a.transport,a.address,a.transport_km::float transport_km,a.pickup_done_at,a.dropoff_done_at,a.source,
    to_char(a.pickup_time,'HH24:MI') pickup_time, to_char(a.dropoff_time,'HH24:MI') dropoff_time,
    to_char(a.starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') date, to_char(a.starts_at AT TIME ZONE '${TZ}','HH24:MI') time,
    c.name customer_name,c.phone customer_phone,c.address customer_address,
    p.species pet_species,p.breed pet_breed,p.size pet_size,p.coat pet_coat,p.temperament pet_temperament,p.notes pet_notes,
    o.status order_status,o.order_number,
    pk.name package_name, pk.total_uses package_total, CASE WHEN pk.id IS NULL THEN NULL ELSE ${PKG_USED} END package_used,
    CASE WHEN a.order_id IS NULL THEN NULL
      WHEN EXISTS(SELECT 1 FROM sales s WHERE s.tenant_id=a.tenant_id AND s.order_id=a.order_id AND s.canceled_at IS NULL) THEN 'paid'
      WHEN EXISTS(SELECT 1 FROM pending_sales ps WHERE ps.tenant_id=a.tenant_id AND ps.order_id=a.order_id AND ps.paid_sale_id IS NULL AND ps.canceled_at IS NULL) THEN 'pending'
      WHEN a.package_id IS NOT NULL THEN 'package'
      ELSE 'none' END payment
  FROM appointments a JOIN customers c ON c.id=a.customer_id AND c.tenant_id=a.tenant_id
  LEFT JOIN customer_pets p ON p.id=a.pet_id AND p.tenant_id=a.tenant_id AND p.deleted_at IS NULL
  LEFT JOIN orders o ON o.id=a.order_id AND o.tenant_id=a.tenant_id AND o.deleted_at IS NULL
  LEFT JOIN pet_packages pk ON pk.id=a.package_id AND pk.tenant_id=a.tenant_id`;

const minutes = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nowLocal = () => { const d = new Date(Date.now() - 3 * 3600000); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const isoDay = v => v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null;

export function registerAppointments(app, { q, auth, roles, route, bad, valid, audit, uuid, tid, rateLimit }) {
  const staff = [auth, roles('owner', 'operator')];
  const settingsOf = async id => { const t = (await q('SELECT agenda_settings,niche FROM tenants WHERE id=$1', [id])).rows[0]; return agendaSettings(t?.agenda_settings || {}, t?.niche); };
  const range = req => {
    const from = day.safeParse(req.query.from).success ? req.query.from : null, to = day.safeParse(req.query.to).success ? req.query.to : from;
    if (!from || to < from) return null;
    if ((new Date(to) - new Date(from)) / 864e5 > 62) return null;
    return { from, to };
  };
  // Pacote: gasta 1 quando o pet chega (agendamento ligado a pedido).
  const consumePackages = tenant => q(`INSERT INTO package_uses(tenant_id,package_id,appointment_id)
      SELECT a.tenant_id,a.package_id,a.id FROM appointments a WHERE a.tenant_id=$1 AND a.package_id IS NOT NULL AND a.status='arrived'
        AND NOT EXISTS(SELECT 1 FROM package_uses u WHERE u.appointment_id=a.id) ON CONFLICT (appointment_id) DO NOTHING`, [tenant])
    .catch(e => console.error('Agenda: uso do pacote', e.code || e.message));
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
    WHERE a.id=m.id AND a.order_id IS NULL AND NOT EXISTS(SELECT 1 FROM appointments x WHERE x.order_id=m.order_id)`, [tenant, from, to])
    .then(() => linkGroups(tenant)).then(() => consumePackages(tenant)).catch(e => console.error('Agenda: vínculo automático', e.code || e.message));
  // Banho + tosa do mesmo cadastro: chegou um, chegaram os dois (mesmo pedido).
  const linkGroups = tenant => q(`UPDATE appointments g SET order_id=a.order_id, status='arrived', updated_at=now() FROM appointments a
      WHERE g.tenant_id=$1 AND a.tenant_id=$1 AND g.group_id IS NOT NULL AND g.group_id=a.group_id AND g.id<>a.id AND a.order_id IS NOT NULL
        AND g.order_id IS NULL AND g.status IN ('scheduled','confirmed')`, [tenant]);
  const one = async (req, id) => (await q(SELECT + ' WHERE a.id=$1 AND a.tenant_id=$2', [id, tid(req)])).rows[0];
  // Saldo livre do pacote (fora este agendamento): total − usados − reservados.
  const pkgFree = async (tenant, pkgId, exceptAppt) => (await q(`SELECT pk.total_uses - ${PKG_USED}
      - (SELECT count(*) FROM appointments r WHERE r.package_id=pk.id AND r.status IN ('requested','scheduled','confirmed') AND r.id IS DISTINCT FROM $3::uuid
           AND NOT EXISTS(SELECT 1 FROM package_uses u WHERE u.appointment_id=r.id))::int free, to_char(pk.expires_on,'YYYY-MM-DD') expires_on, pk.customer_id
      FROM pet_packages pk WHERE pk.id=$1 AND pk.tenant_id=$2 AND pk.canceled_at IS NULL`, [pkgId, tenant, exceptAppt || null])).rows[0];
  const checkRefs = async (req, v, exceptAppt) => {
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [v.customer_id, tid(req)])).rowCount) return 'Cliente não encontrado';
    if (v.pet_id) {
      const p = (await q('SELECT name FROM customer_pets WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.pet_id, tid(req), v.customer_id])).rows[0];
      if (!p) return 'Este animal não é deste tutor'; v.pet_name = p.name;
    }
    const s = await settingsOf(tid(req));
    if (!s.columns.some(c => c.key === v.column_key)) return 'Coluna da agenda inválida';
    if (v.package_id) {
      const pk = await pkgFree(tid(req), v.package_id, exceptAppt);
      if (!pk || pk.customer_id !== v.customer_id) return 'Pacote não encontrado para este tutor';
      if (pk.expires_on && pk.expires_on < v.date) return 'O pacote vence antes deste dia';
      if (pk.free < 1) return 'O pacote não tem saldo';
    }
    if (v.transport === 'none') { v.pickup_time = null; v.dropoff_time = null; }
    return '';
  };
  const totalOf = services => { const paid = services.filter(x => !x.pkg); return paid.every(x => x.price_cents != null) ? paid.reduce((a, x) => a + x.price_cents, 0) : null; };

  // ---------- Leva e traz: distância e taxa ----------
  // Ponto da loja: o pin colado nas configurações ou o endereço da loja (procurado uma vez e guardado).
  async function storePoint(tenantId) {
    const t = (await q('SELECT agenda_settings,address,city,state FROM tenants WHERE id=$1', [tenantId])).rows[0]; if (!t) return null;
    const g = t.agenda_settings?.store_geo; if (g && Number.isFinite(g.lat)) return g;
    if (!t.address) return null;
    const p = await geocode(t.address, { city: t.city || '', state: t.state || '' }); if (!p) return null;
    await q(`UPDATE tenants SET agenda_settings=agenda_settings||jsonb_build_object('store_geo',$2::jsonb) WHERE id=$1`, [tenantId, JSON.stringify({ ...p, source: 'address' })]);
    return p;
  }
  const normAddr = a => String(a || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  // Taxa: GPS do celular > pin do WhatsApp > endereço já calculado no cadastro > endereço novo no mapa.
  async function quote(tenantId, { customer_id, address, lat, lng, pin }) {
    const t = (await q('SELECT agenda_settings,niche,city,state FROM tenants WHERE id=$1', [tenantId])).rows[0];
    const s = agendaSettings(t?.agenda_settings || {}, t?.niche);
    const from = await storePoint(tenantId);
    if (!from) return { error: 'Cadastre o endereço da loja (ou o pin nas configurações da agenda) para calcular a distância.', public_error: 'Não conseguimos calcular a taxa agora. Pode marcar normalmente: a loja combina o valor do leva e traz com você.' };
    let point = null, source = null;
    if (Number.isFinite(lat) && Number.isFinite(lng)) { point = { lat, lng }; source = 'gps'; }
    if (!point && pin) { point = await pointFromLink(pin); if (point) source = 'pin'; }
    const c = customer_id ? (await q('SELECT id,address,geo_lat,geo_lng,geo_address,geo_km,geo_source FROM customers WHERE id=$1 AND tenant_id=$2', [customer_id, tenantId])).rows[0] : null;
    const addr = String(address || c?.address || '').trim();
    if (!point && c?.geo_lat != null && (c.geo_source !== 'address' || normAddr(c.geo_address) === normAddr(addr))) {
      point = { lat: c.geo_lat, lng: c.geo_lng }; source = c.geo_source;
      if (c.geo_km != null) return { km: +c.geo_km, approx: false, source, cached: true, per_leg_cents: feeFor(+c.geo_km, s.transport_fees), per_leg: !!s.transport_fees.per_leg, ...point };
    }
    if (!point && addr) { point = await geocode(addr, { city: t.city || '', state: t.state || '' }); if (point) source = 'address'; }
    if (!point) return { error: 'Não achei esse endereço no mapa. Confira rua, número e bairro (ou use o CEP), ou cole o pin do WhatsApp.' };
    const d = await drivingKm(from, point); if (!d) return { error: 'Não deu para calcular a distância agora.' };
    if (c) await q('UPDATE customers SET geo_lat=$3,geo_lng=$4,geo_address=$5,geo_km=$6,geo_source=$7,address=COALESCE(NULLIF(address,\'\'),$8) WHERE id=$1 AND tenant_id=$2',
      [c.id, tenantId, point.lat, point.lng, addr || null, d.km, source, addr || null]).catch(() => {});
    return { km: d.km, approx: d.approx, source, per_leg_cents: feeFor(d.km, s.transport_fees), per_leg: !!s.transport_fees.per_leg, ...point };
  }
  const quoteBody = z.object({ customer_id: z.string().uuid().optional(), address: z.string().trim().max(300).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), pin: z.string().trim().max(500).optional() }).strict();
  app.post('/api/agenda/transport-quote', ...staff, route(async (req, res) => {
    const v = valid(quoteBody, req, res); if (!v) return;
    if (v.customer_id && !(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2', [v.customer_id, tid(req)])).rowCount) return bad(res, 400, 'Cliente não encontrado');
    const r = await quote(tid(req), v); if (r.error) return bad(res, 422, r.error); res.json(r);
  }));

  app.get('/api/agenda/settings', ...staff, route(async (req, res) => {
    const s = await settingsOf(tid(req)), t = (await q('SELECT slug FROM tenants WHERE id=$1', [tid(req)])).rows[0];
    res.json({ ...s, slug: t?.slug || '' });
  }));
  app.patch('/api/agenda/settings', auth, roles('owner'), route(async (req, res) => {
    const v = valid(settingsBody, req, res); if (!v) return;
    const cur = (await q('SELECT agenda_settings FROM tenants WHERE id=$1', [tid(req)])).rows[0]?.agenda_settings || {};
    const { store_pin, ...rest } = v; const next = { ...cur, ...rest };
    if (store_pin !== undefined) {
      if (!store_pin) delete next.store_geo;
      else { const p = await pointFromLink(store_pin); if (!p) return bad(res, 400, 'Não achei a localização nesse link. Abra a loja no Google Maps, toque em Compartilhar e cole o link aqui.'); next.store_geo = { ...p, source: 'pin' }; }
    }
    await q('UPDATE tenants SET agenda_settings=$2 WHERE id=$1', [tid(req), JSON.stringify(next)]);
    await audit(req, 'update', 'agenda_settings', tid(req));
    const t = (await q('SELECT slug FROM tenants WHERE id=$1', [tid(req)])).rows[0];
    res.json({ ...(await settingsOf(tid(req))), slug: t?.slug || '' });
  }));

  const CUST = `SELECT c.id,c.name,c.phone,c.address,
      coalesce((SELECT json_agg(json_build_object('id',p.id,'name',p.name,'species',p.species,'breed',p.breed,'size',p.size,'coat',p.coat,'temperament',p.temperament,'notes',p.notes) ORDER BY lower(p.name))
        FROM customer_pets p WHERE p.tenant_id=$1 AND p.customer_id=c.id AND p.deleted_at IS NULL),'[]') pets`;
  app.get('/api/agenda/customers', ...staff, route(async (req, res) => {
    const term = String(req.query.q || '').trim().slice(0, 80); if (term.length < 2) return res.json([]);
    const digits = term.replace(/\D/g, '');
    const r = await q(`WITH hit AS (
        SELECT c.id, 0 rank FROM customers c WHERE c.tenant_id=$1 AND c.deleted_at IS NULL AND
          (fp_fold(c.name) LIKE '%'||fp_fold($2)||'%' OR (length($3)>=4 AND regexp_replace(coalesce(c.phone,''),'\\D','','g') LIKE '%'||$3||'%'))
        UNION ALL
        SELECT p.customer_id, 1 FROM customer_pets p WHERE p.tenant_id=$1 AND p.deleted_at IS NULL AND fp_fold(p.name) LIKE fp_fold($2)||'%'),
      best AS (SELECT id, min(rank) rank FROM hit GROUP BY id)
      ${CUST} FROM best h JOIN customers c ON c.id=h.id AND c.tenant_id=$1 AND c.deleted_at IS NULL
      ORDER BY h.rank, (fp_fold(c.name) LIKE fp_fold($2)||'%') DESC, c.name LIMIT 12`, [tid(req), term, digits]);
    res.json(r.rows);
  }));
  app.get('/api/agenda/customers/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Cliente inválido');
    const r = await q(CUST + ' FROM customers c WHERE c.tenant_id=$1 AND c.id=$2 AND c.deleted_at IS NULL', [tid(req), req.params.id]);
    if (!r.rowCount) return bad(res, 404, 'Cliente não encontrado'); res.json(r.rows[0]);
  }));

  app.get('/api/appointments/counts', ...staff, route(async (req, res) => {
    const r0 = range(req); if (!r0) return bad(res, 400, 'Período inválido');
    const r = await q(`SELECT to_char(starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') date, count(*)::int n FROM appointments
      WHERE tenant_id=$1 AND status NOT IN ('canceled','requested') AND (starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date GROUP BY 1`, [tid(req), r0.from, r0.to]);
    res.json(Object.fromEntries(r.rows.map(x => [x.date, x.n])));
  }));
  app.get('/api/appointments/requests', ...staff, route(async (req, res) => {
    const r = await q(SELECT + ` WHERE a.tenant_id=$1 AND a.status='requested' AND a.starts_at > now() - interval '1 day' ORDER BY a.starts_at`, [tid(req)]);
    res.json(r.rows);
  }));
  app.get('/api/appointments', ...staff, route(async (req, res) => {
    const r0 = range(req); if (!r0) return bad(res, 400, 'Período inválido');
    await autoLink(tid(req), r0.from, r0.to);
    const r = await q(SELECT + ` WHERE a.tenant_id=$1 AND (a.starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date ORDER BY a.starts_at, a.created_at`, [tid(req), r0.from, r0.to]);
    res.json(r.rows);
  }));

  const INSERT = `INSERT INTO appointments(tenant_id,customer_id,pet_id,pet_name,column_key,starts_at,duration_min,services,total_cents,notes,created_by,
      series_id,package_id,transport,pickup_time,dropoff_time,address,status,source,transport_km,group_id)
    VALUES($1,$2,$3,$4,$5,(($6||' '||$7)::timestamp AT TIME ZONE '${TZ}'),$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`;
  app.post('/api/appointments', ...staff, route(async (req, res) => {
    const v = valid(apptBody, req, res); if (!v) return;
    const err = await checkRefs(req, v); if (err) return bad(res, 400, err);
    if (v.also) { const s = await settingsOf(tid(req)); if (!s.columns.some(c => c.key === v.also.column_key) || v.also.column_key === v.column_key) return bad(res, 400, 'Escolha outra coluna para o serviço junto'); }
    const n = v.repeat?.count || 1, series = n > 1 ? crypto.randomUUID() : null, ids = [];
    const pk = v.package_id ? await pkgFree(tid(req), v.package_id) : null;
    let pkgLeft = pk ? pk.free : 0;
    for (let i = 0; i < n; i++) {
      const date = addDays(v.date, i * (v.repeat?.every_days || 0)), group = v.also ? crypto.randomUUID() : null;
      // Repetição com pacote: usa o pacote enquanto houver saldo e validade; os demais ficam sem pacote.
      const usePkg = !!pk && pkgLeft > 0 && (!pk.expires_on || pk.expires_on >= date);
      if (usePkg) pkgLeft--;
      const services = usePkg ? v.services : v.services.map(s => ({ ...s, pkg: false }));
      const r = await q(INSERT, [tid(req), v.customer_id, v.pet_id || null, v.pet_name, v.column_key, date, v.time, v.duration_min, JSON.stringify(services), totalOf(services), v.notes, req.user.id,
        series, usePkg ? v.package_id : null, v.transport, v.pickup_time, v.dropoff_time, v.address, 'scheduled', 'staff', v.transport === 'none' ? null : v.transport_km ?? null, group]);
      ids.push(r.rows[0].id);
      // Também a tosa (ou outra coluna) logo depois, no mesmo grupo: um "Chegou" só para os dois.
      if (v.also) await q(INSERT, [tid(req), v.customer_id, v.pet_id || null, v.pet_name, v.also.column_key, date, v.also.time, v.also.duration_min, JSON.stringify(v.also.services.map(s => ({ ...s, pkg: false }))),
        totalOf(v.also.services.map(s => ({ ...s, pkg: false }))), v.notes, req.user.id, series, null, 'none', null, null, '', 'scheduled', 'staff', null, group]);
    }
    await audit(req, 'create', 'appointment', ids[0]);
    res.status(201).json({ ...(await one(req, ids[0])), series_count: n });
  }));
  app.patch('/api/appointments/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(apptBody.omit({ repeat: true, also: true }), req, res); if (!v) return;
    const err = await checkRefs(req, v, req.params.id); if (err) return bad(res, 400, err);
    const services = v.package_id ? v.services : v.services.map(s => ({ ...s, pkg: false }));
    // Remarcar para outro dia ou horário zera a confirmação enviada. Pedido pelo link vira agendado ao salvar.
    const r = await q(`UPDATE appointments SET customer_id=$3,pet_id=$4,pet_name=$5,column_key=$6,
        confirm_sent_at=CASE WHEN starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}') THEN confirm_sent_at END,
        status=CASE WHEN status='requested' THEN 'scheduled' WHEN starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}') OR status NOT IN ('confirmed') THEN status ELSE 'scheduled' END,
        starts_at=(($7||' '||$8)::timestamp AT TIME ZONE '${TZ}'),duration_min=$9,services=$10,total_cents=$11,notes=$12,
        package_id=$13,transport=$14,pickup_time=$15,dropoff_time=$16,address=$17,transport_km=$18,updated_at=now()
      WHERE id=$1 AND tenant_id=$2 RETURNING id`,
      [req.params.id, tid(req), v.customer_id, v.pet_id || null, v.pet_name, v.column_key, v.date, v.time, v.duration_min, JSON.stringify(services), totalOf(services), v.notes,
        v.package_id || null, v.transport, v.pickup_time, v.dropoff_time, v.address, v.transport === 'none' ? null : v.transport_km ?? null]);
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
  app.post('/api/appointments/:id/cancel-series', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const a = (await q('SELECT series_id,starts_at FROM appointments WHERE id=$1 AND tenant_id=$2', [req.params.id, tid(req)])).rows[0];
    if (!a?.series_id) return bad(res, 400, 'Este agendamento não faz parte de uma série');
    const r = await q(`UPDATE appointments SET status='canceled',updated_at=now() WHERE tenant_id=$1 AND series_id=$2 AND starts_at>=$3
      AND order_id IS NULL AND status IN ('requested','scheduled','confirmed') RETURNING id`, [tid(req), a.series_id, a.starts_at]);
    await audit(req, 'cancel_series', 'appointment', req.params.id); res.json({ canceled: r.rowCount });
  }));
  app.post('/api/appointments/:id/checkin', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(z.object({ order_id: z.string().uuid() }).strict(), req, res); if (!v) return;
    const a = (await q('SELECT customer_id,group_id FROM appointments WHERE id=$1 AND tenant_id=$2', [req.params.id, tid(req)])).rows[0];
    if (!a) return bad(res, 404, 'Agendamento não encontrado');
    if (!(await q('SELECT 1 FROM orders WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.order_id, tid(req), a.customer_id])).rowCount) return bad(res, 400, 'Pedido não é deste cliente');
    if ((await q('SELECT 1 FROM appointments WHERE order_id=$1 AND id<>$2 AND group_id IS DISTINCT FROM $3::uuid', [v.order_id, req.params.id, a.group_id])).rowCount) return bad(res, 400, 'Este pedido já está ligado a outro agendamento');
    await q(`UPDATE appointments SET order_id=$3,status='arrived',updated_at=now() WHERE id=$1 AND tenant_id=$2`, [req.params.id, tid(req), v.order_id]);
    await linkGroups(tid(req)); await consumePackages(tid(req));
    await audit(req, 'checkin', 'appointment', req.params.id); res.json(await one(req, req.params.id));
  }));
  app.post('/api/appointments/:id/confirm-sent', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const r = await q('UPDATE appointments SET confirm_sent_at=now(),updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Agendamento não encontrado');
    res.json(await one(req, req.params.id));
  }));
  // Leva e traz: marca a busca ou a entrega como feita (ou desfaz).
  app.post('/api/appointments/:id/transport', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Agendamento inválido');
    const v = valid(z.object({ leg: z.enum(['pickup', 'dropoff']), done: z.boolean() }).strict(), req, res); if (!v) return;
    const col = v.leg === 'pickup' ? 'pickup_done_at' : 'dropoff_done_at';
    const r = await q(`UPDATE appointments SET ${col}=CASE WHEN $3 THEN now() END,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND transport<>'none' RETURNING id`, [req.params.id, tid(req), v.done]);
    if (!r.rowCount) return bad(res, 404, 'Agendamento sem leva e traz');
    res.json(await one(req, req.params.id));
  }));

  // ---------- Pacotes ----------
  app.get('/api/packages', ...staff, route(async (req, res) => {
    const cid = uuid.safeParse(req.query.customer_id).success ? req.query.customer_id : null, term = String(req.query.q || '').trim().slice(0, 80);
    const r = await q(PKG_SELECT + ` WHERE pk.tenant_id=$1 AND ($2::uuid IS NULL OR pk.customer_id=$2) AND ($4 OR pk.canceled_at IS NULL)
        AND ($3='' OR fp_fold(c.name) LIKE '%'||fp_fold($3)||'%' OR fp_fold(coalesce(p.name,'')) LIKE '%'||fp_fold($3)||'%' OR fp_fold(pk.name) LIKE '%'||fp_fold($3)||'%')
      ORDER BY pk.canceled_at NULLS FIRST, pk.created_at DESC LIMIT 300`, [tid(req), cid, term, req.query.all === '1']);
    res.json(r.rows);
  }));
  app.post('/api/packages', ...staff, route(async (req, res) => {
    const v = valid(z.object({ customer_id: z.string().uuid(), pet_id: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(80),
      total_uses: z.number().int().min(1).max(100), price_cents: z.number().int().min(0).max(100000000).nullable().optional(),
      expires_on: z.union([day, z.literal(''), z.null()]).optional().transform(x => x || null), notes: z.string().trim().max(300).default('') }).strict(), req, res); if (!v) return;
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [v.customer_id, tid(req)])).rowCount) return bad(res, 400, 'Cliente não encontrado');
    if (v.pet_id && !(await q('SELECT 1 FROM customer_pets WHERE id=$1 AND tenant_id=$2 AND customer_id=$3 AND deleted_at IS NULL', [v.pet_id, tid(req), v.customer_id])).rowCount) return bad(res, 400, 'Este animal não é deste tutor');
    const r = await q(`INSERT INTO pet_packages(tenant_id,customer_id,pet_id,name,total_uses,price_cents,expires_on,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [tid(req), v.customer_id, v.pet_id || null, v.name, v.total_uses, v.price_cents ?? null, v.expires_on, v.notes, req.user.id]);
    await audit(req, 'create', 'package', r.rows[0].id);
    res.status(201).json((await q(PKG_SELECT + ' WHERE pk.id=$1', [r.rows[0].id])).rows[0]);
  }));
  app.post('/api/packages/:id/cancel', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Pacote inválido');
    const r = await q('UPDATE pet_packages SET canceled_at=now() WHERE id=$1 AND tenant_id=$2 AND canceled_at IS NULL RETURNING id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 404, 'Pacote não encontrado');
    await q(`UPDATE appointments SET package_id=NULL,updated_at=now() WHERE package_id=$1 AND status IN ('requested','scheduled','confirmed')`, [req.params.id]);
    await audit(req, 'cancel', 'package', req.params.id); res.json({ ok: true });
  }));
  app.post('/api/packages/:id/uses', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Pacote inválido');
    const v = valid(z.object({ note: z.string().trim().max(120).default('') }).strict(), req, res); if (!v) return;
    const pk = await pkgFree(tid(req), req.params.id); if (!pk) return bad(res, 404, 'Pacote não encontrado');
    if (pk.free < 1) return bad(res, 400, 'O pacote não tem saldo');
    await q('INSERT INTO package_uses(tenant_id,package_id,note,created_by) VALUES($1,$2,$3,$4)', [tid(req), req.params.id, v.note, req.user.id]);
    await audit(req, 'use', 'package', req.params.id);
    res.status(201).json((await q(PKG_SELECT + ' WHERE pk.id=$1', [req.params.id])).rows[0]);
  }));
  app.get('/api/packages/:id/uses', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Pacote inválido');
    const r = await q(`SELECT u.id,u.created_at,u.note,u.appointment_id,to_char(a.starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') appt_date FROM package_uses u
      LEFT JOIN appointments a ON a.id=u.appointment_id WHERE u.package_id=$1 AND u.tenant_id=$2 ORDER BY u.created_at DESC`, [req.params.id, tid(req)]);
    res.json(r.rows);
  }));
  app.delete('/api/package-uses/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'Uso inválido');
    const r = await q('DELETE FROM package_uses WHERE id=$1 AND tenant_id=$2 AND appointment_id IS NULL RETURNING package_id', [req.params.id, tid(req)]);
    if (!r.rowCount) return bad(res, 400, 'Só dá para desfazer usos lançados à mão');
    await audit(req, 'undo_use', 'package', r.rows[0].package_id); res.status(204).end();
  }));

  // ---------- Pedido de horário pelo link (público) ----------
  // Link antigo da loja (slug trocado) continua funcionando pelo histórico em tenant_slugs.
  const tenantBySlug = async slug => (await q(`SELECT t.id,t.name,t.logo_url,t.whatsapp,t.niche,t.agenda_settings,t.slug,EXISTS(SELECT 1 FROM tenant_logos l WHERE l.tenant_id=t.id) has_logo FROM tenants t
      WHERE (t.slug=$1 OR t.id=(SELECT s.tenant_id FROM tenant_slugs s WHERE s.slug=$1 LIMIT 1)) AND t.status IN ('trial','active','past_due') LIMIT 1`, [String(slug || '').toLowerCase().slice(0, 64)])).rows[0];
  // Horários livres por coluna: vagas do link (ou da coluna, se menor) menos os pets já marcados naquele horário.
  async function freeSlots(t, s, from, days) {
    const until = addDays(from, days - 1);
    const taken = (await q(`SELECT column_key,to_char(starts_at AT TIME ZONE '${TZ}','YYYY-MM-DD') date,to_char(starts_at AT TIME ZONE '${TZ}','HH24:MI') time,duration_min
      FROM appointments WHERE tenant_id=$1 AND status NOT IN ('canceled','no_show') AND (starts_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date`, [t.id, from, until])).rows;
    const now = nowLocal(), out = {}, last = s.online.until ? minutes(s.online.until) : minutes(s.close) - s.slot;
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i), dow = new Date(d + 'T12:00:00Z').getUTCDay(); if (s.closed_weekdays.includes(dow)) continue;
      for (const key of s.online.columns) {
        const col = s.columns.find(c => c.key === key); if (!col) continue;
        const cap = Math.min(s.online.capacity, col.capacity || 99), times = [];
        for (let m = minutes(s.open); m <= last; m += s.slot) {
          if (d < now.date || (d === now.date && m < now.min + s.online.notice_hours * 60)) continue;
          const busy = taken.filter(a => a.date === d && a.column_key === key && minutes(a.time) <= m && minutes(a.time) + a.duration_min > m).length;
          if (busy < cap) times.push(hhmm(m));
        }
        if (times.length) (out[d] ||= {})[key] = times;
      }
    }
    return out;
  }
  // Página do link: título, ícone e prévia do WhatsApp (logo + nome) com os dados da loja.
  let pageTpl = null;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  app.get('/agendar/:slug', route(async (req, res) => {
    pageTpl ||= await readFile(new URL('../public/agendar.html', import.meta.url), 'utf8');
    const t = await tenantBySlug(req.params.slug).catch(() => null);
    if (!t) return res.type('html').send(pageTpl);
    const origin = (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const logo = t.has_logo ? `/api/public/store-logo/${t.id}` : '';
    const title = `Agende na ${t.name}`, desc = t.niche === 'pet' ? 'Banho, tosa e veterinário: escolha o dia e o horário pelo celular.' : 'Escolha o serviço, o dia e o horário pelo celular.';
    const head = `<title>${esc(title)}</title><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">`
      + `<meta property="og:url" content="${esc(origin + '/agendar/' + t.slug)}">${logo ? `<meta property="og:image" content="${esc(origin + logo)}"><link rel="icon" href="${esc(logo)}"><link rel="apple-touch-icon" href="${esc(logo)}">` : ''}`;
    res.type('html').set('Cache-Control', 'no-cache').send(pageTpl.replace('<title>Pedir horário</title>', head));
  }));
  const publicLimit = rateLimit ? rateLimit({ windowMs: 60000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }) : (_q, _r, n) => n();
  const requestLimit = rateLimit ? rateLimit({ windowMs: 3600000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Muitos pedidos seguidos. Fale com a loja pelo WhatsApp.' } }) : (_q, _r, n) => n();
  app.get('/api/public/agenda/:slug', publicLimit, route(async (req, res) => {
    const t = await tenantBySlug(req.params.slug); if (!t) return bad(res, 404, 'Loja não encontrada');
    const s = agendaSettings(t.agenda_settings || {}, t.niche);
    // Logo pelo mesmo endereço do link (o endereço gravado pode ser de outro domínio e aparecer como "?" no celular).
    const base = { store: { name: t.name, logo_url: t.has_logo ? '/api/public/store-logo/' + t.id : null, whatsapp: t.whatsapp || null }, enabled: s.online.enabled, auto: s.online.auto };
    if (!s.online.enabled) return res.json(base);
    const services = (await q(`SELECT id,name,price_cents FROM service_catalog WHERE tenant_id=$1 AND active AND NOT addon ORDER BY position NULLS LAST, lower(name) LIMIT 60`, [t.id])).rows;
    res.json({ ...base, columns: s.columns.filter(c => s.online.columns.includes(c.key)).map(c => ({ key: c.key, name: c.name })), services, transport_fees: s.transport_fees,
      offers: await publicOffers(q, t.id, 'booking'),
      slots: await freeSlots(t, s, nowLocal().date, s.online.days) });
  }));
  const quoteLimit = rateLimit ? rateLimit({ windowMs: 3600000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Muitas consultas seguidas. Tente daqui a pouco.' } }) : (_q, _r, n) => n();
  app.post('/api/public/agenda/:slug/quote', quoteLimit, route(async (req, res) => {
    const t = await tenantBySlug(req.params.slug); if (!t) return bad(res, 404, 'Loja não encontrada');
    if (!agendaSettings(t.agenda_settings || {}, t.niche).online.enabled) return bad(res, 400, 'Esta loja não recebe pedidos pelo link');
    const v = valid(z.object({ address: z.string().trim().max(300).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }).strict(), req, res); if (!v) return;
    const r = await quote(t.id, v); if (r.error) return bad(res, 422, r.public_error || r.error);
    res.json({ km: r.km, approx: r.approx, per_leg_cents: r.per_leg_cents, per_leg: r.per_leg });
  }));
  app.post('/api/public/agenda/:slug/request', requestLimit, route(async (req, res) => {
    const t = await tenantBySlug(req.params.slug); if (!t) return bad(res, 404, 'Loja não encontrada');
    const s = agendaSettings(t.agenda_settings || {}, t.niche); if (!s.online.enabled) return bad(res, 400, 'Esta loja não recebe pedidos pelo link');
    const v = valid(z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().min(8).max(30), pet_name: z.string().trim().min(1).max(80),
      column_key: z.string().max(30), service_ids: z.array(z.string().uuid()).max(8).default([]), date: day, time: hm,
      transport: z.enum(['none', 'pickup', 'dropoff', 'both']).default('none'), address: z.string().trim().max(300).default(''), notes: z.string().trim().max(300).default(''),
      lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
      offers: z.array(z.object({ id: z.string().uuid(), qty: z.number().int().min(1).max(5).default(1) }).strict()).max(8).default([]),
      // Outros serviços no mesmo atendimento (ex.: banho + tosa + veterinário), um depois do outro.
      also: z.union([z.object({ column_key: z.string().max(30), service_ids: z.array(z.string().uuid()).max(8).default([]) }).strict(),
        z.array(z.object({ column_key: z.string().max(30), service_ids: z.array(z.string().uuid()).max(8).default([]) }).strict()).max(4)]).optional()
        .transform(x => x ? (Array.isArray(x) ? x : [x]) : []),
      website: z.string().max(0).optional() }).strict(), req, res); if (!v) return;
    const digits = v.phone.replace(/\D/g, ''); if (digits.length < 10) return bad(res, 400, 'Informe o WhatsApp com DDD');
    if (!s.online.columns.includes(v.column_key)) return bad(res, 400, 'Serviço indisponível pelo link');
    if (v.date < nowLocal().date) return bad(res, 400, 'Escolha um dia a partir de hoje');
    const free = await freeSlots(t, s, v.date, 1);
    if (!(free[v.date]?.[v.column_key] || []).includes(v.time)) return bad(res, 409, 'Esse horário acabou de ser ocupado. Escolha outro.');
    const svc = v.service_ids.length ? (await q('SELECT id,name,price_cents FROM service_catalog WHERE tenant_id=$1 AND active AND id=ANY($2::uuid[])', [t.id, v.service_ids])).rows : [];
    // Mesmo WhatsApp: usa o cadastro do tutor (não cria duplicado); o pet pelo nome, ou cria a ficha.
    let c = (await q('SELECT id FROM customers WHERE tenant_id=$1 AND deleted_at IS NULL AND phone_key=fp_phone_key($2) ORDER BY created_at LIMIT 1', [t.id, v.phone])).rows[0];
    if (!c) c = (await q(`INSERT INTO customers(tenant_id,name,phone,source,address) VALUES($1,$2,$3,'agenda',$4) RETURNING id`, [t.id, v.name, v.phone, v.address || null])).rows[0];
    let pet = (await q('SELECT id,name FROM customer_pets WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL AND lower(trim(name))=lower(trim($3)) LIMIT 1', [t.id, c.id, v.pet_name])).rows[0];
    if (!pet && t.niche === 'pet') pet = (await q('INSERT INTO customer_pets(tenant_id,customer_id,name) VALUES($1,$2,$3) RETURNING id,name', [t.id, c.id, v.pet_name])).rows[0];
    const services = svc.map(x => ({ catalog_id: x.id, name: x.name, price_cents: x.price_cents }));
    // Ofertas escolhidas no link (petisco, hidratação, tag…): entram como itens do atendimento e vão para o caixa.
    if (v.offers.length) {
      const of = (await q('SELECT id,title,price_cents,product_id,catalog_id FROM link_offers WHERE tenant_id=$1 AND active AND show_booking AND id=ANY($2::uuid[])', [t.id, v.offers.map(x => x.id)])).rows;
      for (const x of v.offers) { const o = of.find(y => y.id === x.id); if (o) services.push({ name: o.title + (x.qty > 1 ? ` (${x.qty}x)` : ''), price_cents: o.price_cents * x.qty, qty: x.qty, offer: true, ...(o.product_id ? { product_id: o.product_id } : {}), ...(o.catalog_id ? { catalog_id: o.catalog_id } : {}) }); }
    }
    // Leva e traz: taxa pela distância (cada trecho cobra; buscar e entregar = 2). Sem distância: "a combinar".
    let km = null, feeNote = '';
    if (v.transport !== 'none') {
      const qt = await quote(t.id, { customer_id: c.id, address: v.address, lat: v.lat, lng: v.lng });
      if (!qt.error && qt.per_leg_cents != null) {
        km = qt.km; const kmTxt = String(qt.km).replace('.', ',') + ' km';
        const label = { pickup: 'buscar', dropoff: 'entregar', both: 'buscar e entregar' }[v.transport];
        if (!qt.per_leg || v.transport !== 'both') services.push({ name: `Leva e traz · ${label} (${kmTxt})`, price_cents: qt.per_leg_cents, fee: true });
        else { services.push({ name: `Leva e traz · buscar (${kmTxt})`, price_cents: qt.per_leg_cents, fee: true }); services.push({ name: `Leva e traz · entregar (${kmTxt})`, price_cents: qt.per_leg_cents, fee: true }); }
      } else feeNote = 'Taxa do leva e traz a combinar (endereço não achado no mapa)';
    }
    // Outros serviços (tosa, veterinário…): cada um no primeiro horário livre da sua coluna depois do anterior, no mesmo dia.
    const chain = [], pendingNames = [];
    if (v.also.length) {
      const free = (await freeSlots(t, s, v.date, 1))[v.date] || {}; let end = minutes(v.time) + s.default_duration;
      for (const x of v.also) {
        if (x.column_key === v.column_key || !s.online.columns.includes(x.column_key) || chain.some(y => y.column_key === x.column_key)) continue;
        const at = (free[x.column_key] || []).find(h => minutes(h) >= end);
        if (at) { chain.push({ ...x, time: at }); end = minutes(at) + s.default_duration; } else pendingNames.push(s.columns.find(c => c.key === x.column_key)?.name || x.column_key);
      }
    }
    const alsoNote = pendingNames.length ? `${pendingNames.join(' e ')} também: horário a combinar` : '';
    const notes = [v.notes, feeNote, alsoNote, `Pedido pelo link por ${v.name} (${v.phone})`].filter(Boolean).join(' · ').slice(0, 500);
    const total = services.length && services.every(x => x.price_cents != null) ? services.reduce((a, x) => a + x.price_cents, 0) : null;
    const group = chain.length ? crypto.randomUUID() : null, status = s.online.auto ? 'scheduled' : 'requested';
    await q(INSERT, [t.id, c.id, pet?.id || null, pet?.name || v.pet_name, v.column_key, v.date, v.time, s.default_duration, JSON.stringify(services), total, notes, null,
      null, null, v.transport, null, null, v.address, status, 'online', km, group]);
    for (const x of chain) {
      const svc2 = x.service_ids.length ? (await q('SELECT id,name,price_cents FROM service_catalog WHERE tenant_id=$1 AND active AND id=ANY($2::uuid[])', [t.id, x.service_ids])).rows.map(y => ({ catalog_id: y.id, name: y.name, price_cents: y.price_cents })) : [];
      await q(INSERT, [t.id, c.id, pet?.id || null, pet?.name || v.pet_name, x.column_key, v.date, x.time, s.default_duration, JSON.stringify(svc2),
        svc2.length && svc2.every(y => y.price_cents != null) ? svc2.reduce((a, y) => a + y.price_cents, 0) : null, notes, null, null, null, 'none', null, null, '', status, 'online', null, group]);
    }
    res.status(201).json({ ok: true, date: v.date, time: v.time, also: chain.map(x => ({ column_key: x.column_key, name: s.columns.find(c => c.key === x.column_key)?.name, time: x.time })),
      also_time: chain[0]?.time || null, also_pending: pendingNames, confirmed: s.online.auto, whatsapp: t.whatsapp || null, transport_km: km, transport_fee_cents: services.filter(x => x.fee).reduce((a, x) => a + x.price_cents, 0) || null });
  }));
}
