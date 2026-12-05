// Serviços (ordens de serviço da joalheria — Audace): conserto, banho de ouro, limpeza e ajuste.
// Substitui a planilha de OS de cada unidade:
// - Quiosque (aba Serviços): abre a OS ligada à cliente da rede, com quem abriu (PIN), sinal e previsão de entrega;
//   manda a OS pelo WhatsApp do quiosque (link público /os/<código>) como prova de que a cliente deixou a peça;
//   marca "enviada para o conserto", "voltou para a loja", "cliente avisada" e "entregue".
// - Sinal e restante pagos em dinheiro entram na gaveta como suprimento ligado à OS (o fechamento do caixa bate).
// - Painel da rede (supervisores e dono): todas as OS das unidades, o que precisa de atenção, planilha para baixar
//   e importação da planilha antiga de cada unidade.
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import express from 'express';
import { z } from 'zod';
import { pinOk } from './kiosk.js';
import { newCustomerSchema, saveNewCustomer } from './kiosk-customers.js';

const TZ = 'America/Fortaleza';
export const KINDS = { conserto: 'Conserto', banho: 'Banho de ouro', limpeza: 'Limpeza', ajuste: 'Ajuste', outro: 'Outro' };
export const STATUS = { aguardando: 'Aguardando', pronta: 'Pronta na loja', entregue: 'Entregue', cancelada: 'Cancelada' };
const METHODS = ['cash', 'pix', 'debit', 'credit', 'other'];
const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
export const PICKUP_DAYS = 90;
// Tipo da OS: garantia e cortesia da loja (sem custo para a cliente: o comum nos consertos da Audace, 05/12/2026),
// análise (a peça vai ser avaliada; valor, se houver, sai depois) ou paga (serviço cobrado).
export const BILLING = { garantia: 'Garantia (sem custo)', cortesia: 'Cortesia da loja (sem custo)', analise: 'OS de análise', paga: 'OS paga' };
export const FREE = ['garantia', 'cortesia'];
const brl = c => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const first = n => String(n || '').trim().split(/\s+/)[0] || '';
const ymdBr = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const newCode = () => crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10);
const digits = v => String(v ?? '').replace(/\D/g, '');
const maskPhone = p => { const d = digits(p); return d.length >= 8 ? '(' + d.slice(-11, -9) + ') ' + d.slice(-9, -8) + '••••-' + d.slice(-4) : ''; };
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');

// O que precisa de atenção numa OS (para a unidade e para os supervisores). Datas em AAAA-MM-DD.
export function attentionOf(s, day = today()) {
  const out = [];
  const rec = s.received_on, due = s.due_on;
  if (s.status === 'aguardando') {
    if (due && due < day) out.push({ code: 'atrasada', level: 'red', text: 'Prazo de entrega vencido em ' + ymdBr(due) });
    if (!s.sent_at && rec && rec <= addDays(day, -3)) out.push({ code: 'sem_envio', level: 'yellow', text: 'Na loja há mais de 3 dias sem ir para o conserto' });
    if (!due && rec && rec <= addDays(day, -30)) out.push({ code: 'parada', level: 'yellow', text: 'Aguardando há mais de 30 dias, sem data de entrega' });
  } else if (s.status === 'pronta') {
    // Os 90 dias contam da data de entrega (a da OS; sem ela, de quando a peça voltou para a loja).
    const base = due || s.ready_on || rec;
    if (!s.notified_at) out.push({ code: 'avisar', level: 'yellow', text: 'Pronta: a cliente ainda não foi avisada' });
    if (base && base <= addDays(day, -PICKUP_DAYS)) out.push({ code: 'prazo_90', level: 'red', text: 'Passou de ' + PICKUP_DAYS + ' dias sem retirar: pode ir para venda' });
    else if (base && base <= addDays(day, -30)) out.push({ code: 'nao_retirada', level: 'yellow', text: 'Pronta há mais de 30 dias e a cliente não retirou' });
  }
  return out;
}

// Campos comuns das consultas (datas como texto AAAA-MM-DD, sem fuso).
const COLS = `j.id, j.tenant_id, j.number, j.public_code, j.kind, j.customer_id, j.customer_name, j.customer_phone, j.description, j.items,
  j.price_cents, j.deposit_cents, j.deposit_method, j.paid_cents, j.paid_method, to_char(j.received_on,'YYYY-MM-DD') received_on, to_char(j.purchased_on,'YYYY-MM-DD') purchased_on, j.product_code, j.product_name, j.purchase_price_cents, j.billing, to_char(j.due_on,'YYYY-MM-DD') due_on,
  j.status, j.sent_at, j.ready_at, to_char((j.ready_at AT TIME ZONE '${TZ}')::date,'YYYY-MM-DD') ready_on, j.notified_at, j.delivered_at, j.canceled_at, j.cancel_reason, j.note, j.outcome, j.credit_cents,
  j.imported, j.created_at, coalesce(t.unit_label,t.name) unit, sl.name seller_name, cr.name created_by_name`;
const FROM = `FROM jewelry_services j JOIN tenants t ON t.id=j.tenant_id LEFT JOIN users sl ON sl.id=j.seller_id LEFT JOIN users cr ON cr.id=j.created_by`;
const shape = (s, day) => ({ ...s, remaining_cents: Math.max(0, s.price_cents - s.deposit_cents - s.paid_cents), attention: attentionOf(s, day) });

// OS das fichas de uma cliente (histórico da cliente).
export async function servicesForCustomers(q, ids) {
  if (!ids?.length) return [];
  const day = today();
  return (await q(`SELECT ${COLS} ${FROM} WHERE j.customer_id = ANY($1::uuid[]) ORDER BY j.received_on DESC, j.created_at DESC LIMIT 200`, [ids])).rows.map(s => shape(s, day));
}

// Resumo para o "Precisa de atenção" da visão geral da rede.
export async function servicesAttention(q, networkId, unitIds) {
  const day = today();
  const r = await q(`SELECT ${COLS} ${FROM} WHERE t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id = ANY($2)) AND j.status IN ('aguardando','pronta')`, [networkId, unitIds]);
  return r.rows.map(s => shape(s, day)).filter(s => s.attention.length)
    .map(s => ({ id: s.id, unit: s.unit, number: s.number, customer_id: s.customer_id, customer: s.customer_name, kind: s.kind, status: s.status, attention: s.attention }));
}

// Retorno da OS: a mensagem de "peça pronta" muda conforme o resultado (modelos da Audace, 05/12/2026).
export const OUTCOMES = { reparada: 'Conserto feito', credito: 'Troca liberada (crédito)', sem_reparo: 'Sem conserto', troca_negada: 'Troca não autorizada' };
// Marcas trocadas no quiosque: nome da consultora (quem toca no nome para enviar) e valor do crédito.
export const SELLER_TOKEN = '{consultora}', CREDIT_TOKEN = '{credito}';
const cap = w => w ? w[0].toLocaleUpperCase('pt-BR') + w.slice(1).toLocaleLowerCase('pt-BR') : '';
export function readyTexts(s, ctx, rest = 0) {
  const nome = cap(first(s.customer_name)) || 'cliente';
  const city = String(ctx.unit || '').split('·')[0].trim();
  const marca = [ctx.brand, city ? `*${city}*` : ''].filter(Boolean).join(' ');
  const onde = ctx.place ? `na nossa loja do *${ctx.place}*` : `na nossa loja ${marca}`;
  const pagar = rest ? `Valor a pagar na retirada: *${brl(rest)}*.` : '';
  const doc = 'Para a retirada, é obrigatória a apresentação do comprovante da OS (*via branca entregue na abertura*). Caso tenha perdido o comprovante, será necessário apresentar um documento oficial com foto (*RG ou CNH*) para conferência dos dados e assinatura.';
  const docBold = '*Vale lembrar que é obrigatória a apresentação do comprovante da OS (via branca entregue na abertura). Em caso de perda da via, será necessário apresentar um documento com foto (RG ou CNH) para conferência dos dados e assinatura conforme o documento.*';
  const cortesia = 'É importante esclarecer que o dano apresentado não é coberto pela garantia, conforme os termos do certificado. Ainda assim, tentamos realizar o reparo como cortesia e fizemos todo o possível para resolver a situação, mas, neste caso, não foi possível concluir o serviço.';
  const fim = 'Agradecemos a compreensão e ficamos à disposição para esclarecer qualquer dúvida! 😊💎';
  // "Sou a Aline, consultora da…" (named) ou, sem nome, "Aqui é da…" (anon).
  const intro = (named, kind) => named
    ? (kind === 'retorno' ? `Me chamo *${SELLER_TOKEN}*, da ${marca}, e estou entrando em contato para dar um retorno sobre sua peça.` : `Sou a *${SELLER_TOKEN}*, consultora da ${marca}.`)
    : (kind === 'retorno' ? `Aqui é da ${marca}. Estamos entrando em contato para dar um retorno sobre sua peça.` : `Aqui é da ${marca}.`);
  const build = named => ({
    reparada: [`Olá, *${nome}*! Tudo bem? 😊\n${intro(named)}`,
      (named ? 'Estou entrando em contato para informar' : 'Estamos entrando em contato para informar') + ` que nosso setor de garantia conseguiu fazer o reparo da sua peça (OS nº ${s.number})!`,
      `Ela está disponível para retirada ${onde}.` + (pagar ? '\n' + pagar : ''), docBold, 'Qualquer dúvida, estamos à disposição! 😊💎'],
    credito: [`Olá, *${nome}*! Tudo bem? 😊\n${intro(named)}`,
      (named ? 'Estou entrando em contato para informar' : 'Estamos entrando em contato para informar') + ` que nosso setor de garantia liberou a troca da peça que você trouxe (OS nº ${s.number}), e você tem *${CREDIT_TOKEN}* de crédito para usar em nossa loja.`,
      docBold, 'Qualquer dúvida, estamos à disposição! 😊💎'],
    sem_reparo: [`Olá, *${nome}*, tudo bem? 😊`, intro(named, 'retorno'),
      `Nosso setor de garantia fez a avaliação da sua peça (OS nº ${s.number}) e tentou realizar o reparo, mas, infelizmente, não foi possível recuperá-la.`,
      cortesia, `A peça já está disponível para retirada ${onde}.` + (pagar ? '\n' + pagar : ''), doc, fim],
    troca_negada: [`Olá, *${nome}*, tudo bem? 😊`, intro(named, 'retorno'),
      `Nosso setor de garantia fez a avaliação da sua peça (OS nº ${s.number}), mas, infelizmente, não foi possível autorizar a troca, porque ela apresenta marcas de uso. Lembramos que a compra foi feita presencialmente e que a peça foi provada na loja no momento da compra.`,
      cortesia, `A peça já está disponível para retirada ${onde}.` + (pagar ? '\n' + pagar : ''), doc, fim]
  });
  const named = build(true), anon = build(false);
  return Object.fromEntries(Object.keys(OUTCOMES).map(k => [k, { named: named[k].filter(Boolean).join('\n\n'), anon: anon[k].filter(Boolean).join('\n\n') }]));
}

// Textos do WhatsApp (abertura da OS e peça pronta).
function whatsTexts(s, ctx) {
  const link = ctx.root + '/os/' + s.public_code;
  const loja = [ctx.brand, ctx.unit].filter(Boolean).join(' ');
  const lines = (s.items || []).filter(Boolean);
  const rest = Math.max(0, s.price_cents - s.deposit_cents - s.paid_cents);
  const open = [`Olá, ${first(s.customer_name)}! Recebemos sua peça na ${loja}.`,
    `Ordem de serviço nº ${s.number} · ${KINDS[s.kind] || s.kind} · ${BILLING[s.billing] || BILLING.paga}`,
    ...(s.description ? [s.description] : []), ...lines.map((l, i) => (i + 1) + '. ' + l),
    s.product_code ? `Código do produto: ${s.product_code}` + (s.product_name ? ` (${s.product_name})` : '') : '',
    s.purchased_on ? `Data da compra da peça: ${ymdBr(s.purchased_on)}` : '',
    s.purchase_price_cents != null ? `Valor pago na compra: ${brl(s.purchase_price_cents)}` : '',
    FREE.includes(s.billing) ? 'Sem custo para você: ' + (s.billing === 'garantia' ? 'coberto pela garantia.' : 'cortesia da loja.')
    : s.billing === 'analise' ? 'A peça vai para análise. ' + (s.price_cents ? `Valor estimado do serviço: ${brl(s.price_cents)} (confirmamos depois da análise).` : 'Se houver valor a pagar, avisamos depois da análise.')
      : s.price_cents ? `Valor: ${brl(s.price_cents)}` + (s.deposit_cents ? ` · Sinal pago: ${brl(s.deposit_cents)} · Falta: ${brl(rest)}` : '') : '',
    s.due_on ? `Previsão de entrega: ${ymdBr(s.due_on)}` : '',
    `Sua OS (guarde este link): ${link}`,
    `Mercadorias não retiradas dentro de ${PICKUP_DAYS} dias da data de entrega serão colocadas à venda.`].filter(Boolean).join('\n');
  const ready_texts = readyTexts(s, ctx, rest);
  const ready = ready_texts[s.outcome || 'reparada'].anon.replace(CREDIT_TOKEN, brl(s.credit_cents || 0));
  return { open, ready, ready_texts, link };
}
async function contextFor(q, tenantId) {
  const t = (await q(`SELECT t.name, coalesce(t.unit_label,t.name) unit, t.opening_hours, t.whatsapp, t.store_place, n.name brand, n.hostname
    FROM tenants t LEFT JOIN store_networks n ON n.id=t.network_id WHERE t.id=$1`, [tenantId])).rows[0] || {};
  const root = t.hostname && /^[a-z0-9.-]+$/.test(t.hostname) ? 'https://' + t.hostname : (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  return { root, brand: t.brand || t.name, unit: t.brand ? t.unit : '', hours: t.opening_hours || '', whatsapp: t.whatsapp || '', place: t.store_place || '' };
}

const itemsSchema = z.array(z.string().trim().max(200)).max(5).default([]).transform(a => a.filter(Boolean));
const baseFields = {
  number: z.string().trim().max(20).regex(/^[0-9A-Za-z/.-]*$/, 'Número da OS: só números e letras').default(''),
  kind: z.enum(Object.keys(KINDS)),
  description: z.string().trim().max(500).default(''),
  items: itemsSchema,
  price_cents: z.number().int().min(0).max(100000000).default(0),
  due_on: z.union([z.literal(''), ymd]).default(''),
  purchased_on: z.union([z.literal(''), ymd]).default(''),
  product_code: z.string().trim().max(64).regex(/^[!-~ ]*$/, 'Código do produto inválido').default(''),
  product_name: z.string().trim().max(200).default(''),
  purchase_price_cents: z.number().int().min(0).max(100000000).nullable().default(null),
  billing: z.enum(Object.keys(BILLING)),
  note: z.string().trim().max(500).default('')
};
// Dados da compra (data, código do produto e valor pago) valem para todos os tipos de OS.
// OS paga precisa do valor do serviço; OS de análise não recebe sinal (o valor sai depois da análise).
function purchaseError(v, { required = true, deposit = 0, paid = 0 } = {}) {
  if (required && !v.product_code) return 'Informe o código do produto (etiqueta da peça)';
  if (required && !v.purchased_on) return 'Informe a data da compra da peça';
  if (required && (v.purchase_price_cents == null || v.purchase_price_cents <= 0)) return 'Informe quanto a cliente pagou na peça';
  if (v.billing === 'paga' && !v.price_cents) return 'OS paga: informe o valor do serviço';
  if (v.billing === 'analise' && deposit) return 'OS de análise não recebe sinal: o valor sai depois da análise';
  if (FREE.includes(v.billing) && (v.price_cents || deposit || paid)) return (v.billing === 'garantia' ? 'OS de garantia' : 'Cortesia da loja') + ' é sem custo: ' + (deposit || paid ? 'esta OS já tem valor pago, use OS paga' : 'tire o valor do serviço');
  return '';
}
const pinFields = { seller_id: z.string().uuid().optional(), seller_pin: z.string().regex(/^\d{4}$/).optional() };

export function registerJewelryServices(app, { q, db, auth, roles, route, bad, valid, audit, uuid, bcrypt }) {
  const staff = [auth, roles('owner', 'operator')];
  const network = [auth, roles('network')];
  const tid = req => req.user.tenant_id;
  const scope = req => req.user.network_access === 'supervisor' ? (req.user.network_unit_ids || []) : null;

  // Quiosque: quem faz confirma com o PIN. Fora do quiosque (dono/gerente logado), vale o próprio login.
  async function who(req, res, v) {
    if (!req.user.kiosk && !v.seller_id) return { id: req.user.id, seller: null };
    const u = v.seller_id ? (await q("SELECT id,name FROM users WHERE id=$1 AND tenant_id=$2 AND active", [v.seller_id, tid(req)])).rows[0] : null;
    if (!u || !(await pinOk({ query: q }, bcrypt, u.id, v.seller_pin))) { bad(res, 401, 'PIN incorreto'); return null; }
    return { id: u.id, seller: u.id, name: u.name };
  }
  const event = (c, id, action, userId, note = '') => c.query('INSERT INTO jewelry_service_events(service_id,action,note,user_id) VALUES($1,$2,$3,$4)', [id, action, String(note).slice(0, 300), userId]);
  // Dinheiro recebido pela OS entra na gaveta (suprimento) se o caixa estiver aberto.
  async function toDrawer(c, tenantId, s, cents, label, userId) {
    const r = await c.query(`INSERT INTO cash_movements(tenant_id,session_id,kind,method,category,amount_cents,note,created_by,service_id)
      SELECT $1,x.id,'deposit','cash','Serviços',$2,$3,$4,$5 FROM cash_sessions x WHERE x.tenant_id=$1 AND x.status='open' RETURNING id`,
      [tenantId, cents, (label + ' OS nº ' + s.number + ' · ' + s.customer_name).slice(0, 200), userId, s.id]);
    return r.rowCount > 0;
  }
  const getOne = async (id, where, args) => {
    const s = (await q(`SELECT ${COLS} ${FROM} WHERE j.id=$1 AND ${where}`, [id, ...args])).rows[0];
    return s ? shape(s, today()) : null;
  };
  async function detail(s) {
    const events = (await q(`SELECT e.action, e.note, e.created_at, u.name FROM jewelry_service_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.service_id=$1 ORDER BY e.created_at`, [s.id])).rows;
    const ctx = await contextFor(q, s.tenant_id);
    return { ...s, events, whatsapp: whatsTexts(s, ctx) };
  }
  async function listFor(where, args, { status, term, limit = 600 }) {
    const st = { abertas: "j.status IN ('aguardando','pronta')", aguardando: "j.status='aguardando'", pronta: "j.status='pronta'", entregue: "j.status='entregue'", cancelada: "j.status='cancelada'" }[status] || 'true';
    const t = String(term || '').trim().slice(0, 80), d = digits(t);
    const n = args.length;
    const r = await q(`SELECT ${COLS} ${FROM} WHERE ${where} AND ${st}
        AND ($${n + 1}='' OR fp_fold(j.customer_name) LIKE '%'||fp_fold($${n + 1})||'%' OR j.number=$${n + 1} OR j.product_code=$${n + 1} OR fp_fold(j.description || ' ' || j.items::text || ' ' || coalesce(j.product_name,'')) LIKE '%'||fp_fold($${n + 1})||'%'
          OR (length($${n + 2})>=4 AND regexp_replace(coalesce(j.customer_phone,''),'\\D','','g') LIKE '%'||$${n + 2}||'%'))
      ORDER BY (j.status IN ('aguardando','pronta')) DESC, j.received_on DESC, j.created_at DESC LIMIT ${limit}`, [...args, t, d]);
    const day = today();
    return r.rows.map(s => shape(s, day));
  }
  const counts = async (where, args) => (await q(`SELECT j.status, count(*)::int n FROM jewelry_services j JOIN tenants t ON t.id=j.tenant_id WHERE ${where} GROUP BY 1`, args)).rows
    .reduce((a, r) => ({ ...a, [r.status]: r.n }), { aguardando: 0, pronta: 0, entregue: 0, cancelada: 0 });

  // ---------------- Quiosque ----------------
  app.get('/api/store/services', ...staff, route(async (req, res) => {
    const items = await listFor('j.tenant_id=$1', [tid(req)], { status: req.query.status || 'abertas', term: req.query.q });
    const all = await listFor('j.tenant_id=$1', [tid(req)], { status: 'abertas', term: '' });
    res.set('Cache-Control', 'no-store').json({ items, counts: await counts('j.tenant_id=$1', [tid(req)]), attention: all.filter(s => s.attention.length).length, today: today() });
  }));
  app.get('/api/store/services/next-number', ...staff, route(async (req, res) => {
    const r = (await q(`SELECT coalesce(max(number::bigint),0)+1 n FROM jewelry_services WHERE tenant_id=$1 AND number ~ '^[0-9]{1,12}$'`, [tid(req)])).rows[0];
    res.set('Cache-Control', 'no-store').json({ number: String(r.n), received_on: today(), due_on: addDays(today(), 15) });
  }));
  app.get('/api/store/services/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'OS inválida');
    const s = await getOne(req.params.id, 'j.tenant_id=$2', [tid(req)]); if (!s) return bad(res, 404, 'OS não encontrada');
    res.set('Cache-Control', 'no-store').json(await detail(s));
  }));

  app.post('/api/store/services', ...staff, route(async (req, res) => {
    const v = valid(z.object({ ...baseFields, ...pinFields, customer_id: uuid.optional(), new_customer: newCustomerSchema.optional(),
      received_on: z.union([z.literal(''), ymd]).default(''),
      deposit_cents: z.number().int().min(0).max(100000000).default(0), deposit_method: z.enum(METHODS).optional() }).strict(), req, res); if (!v) return;
    if (!v.customer_id && !v.new_customer) return bad(res, 400, 'Escolha ou cadastre a cliente');
    if (!v.description && !v.items.length) return bad(res, 400, 'Descreva a peça e o serviço');
    if (v.deposit_cents > v.price_cents && v.price_cents) return bad(res, 400, 'O sinal é maior que o valor do serviço');
    if (v.deposit_cents && !v.deposit_method) return bad(res, 400, 'Informe como a cliente pagou o sinal');
    const day = today(), received = v.received_on || day;
    if (received > day) return bad(res, 400, 'A data de recebimento não pode ser no futuro');
    if (v.due_on && v.due_on < received) return bad(res, 400, 'A entrega é antes do recebimento');
    if (v.purchased_on && v.purchased_on > received) return bad(res, 400, 'A data da compra é depois do dia em que a cliente deixou a peça');
    const pe = purchaseError(v, { deposit: v.deposit_cents }); if (pe) return bad(res, 400, pe);
    const w = await who(req, res, v); if (!w) return;
    const c = await db.connect(); let s, drawer = false;
    try {
      await c.query('BEGIN');
      let custId = v.customer_id;
      if (custId) { if (!(await c.query('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [custId, tid(req)])).rowCount) { await c.query('ROLLBACK'); return bad(res, 404, 'Cliente não encontrada nesta unidade'); } }
      else custId = (await saveNewCustomer(c, tid(req), v.new_customer)).id;
      const cu = (await c.query('SELECT name, phone FROM customers WHERE id=$1', [custId])).rows[0];
      let number = v.number;
      if (!number) number = String((await c.query(`SELECT coalesce(max(number::bigint),0)+1 n FROM jewelry_services WHERE tenant_id=$1 AND number ~ '^[0-9]{1,12}$'`, [tid(req)])).rows[0].n);
      else if ((await c.query("SELECT 1 FROM jewelry_services WHERE tenant_id=$1 AND number=$2 AND status<>'cancelada' AND NOT imported", [tid(req), number])).rowCount) { await c.query('ROLLBACK'); return bad(res, 409, 'Já existe a OS nº ' + number + ' nesta unidade'); }
      s = (await c.query(`INSERT INTO jewelry_services(tenant_id,number,public_code,kind,customer_id,customer_name,customer_phone,description,items,price_cents,deposit_cents,deposit_method,received_on,due_on,note,seller_id,created_by,purchased_on,product_code,product_name,purchase_price_cents,billing)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13::date,nullif($14,'')::date,$15,$16,$17,nullif($18,'')::date,nullif($19,''),nullif($20,''),$21,$22) RETURNING *`,
        [tid(req), number, newCode(), v.kind, custId, cu.name, cu.phone, v.description, JSON.stringify(v.items), v.price_cents, v.deposit_cents, v.deposit_cents ? v.deposit_method : null,
          received, v.due_on, v.note, w.seller, req.user.id, v.purchased_on, v.product_code, v.product_code ? v.product_name : '', v.purchase_price_cents, v.billing])).rows[0];
      await event(c, s.id, 'aberta', w.id, (v.billing === 'analise' ? 'análise' : '') + (v.deposit_cents ? 'sinal ' + brl(v.deposit_cents) + ' (' + PAY[v.deposit_method] + ')' : ''));
      if (v.deposit_cents && v.deposit_method === 'cash') drawer = await toDrawer(c, tid(req), s, v.deposit_cents, 'Sinal', req.user.id);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    await audit(req, 'create', 'jewelry_service', s.id);
    const full = await detail(await getOne(s.id, 'j.tenant_id=$2', [tid(req)]));
    res.status(201).json({ ...full, drawer, drawer_missing: !!(v.deposit_cents && v.deposit_method === 'cash' && !drawer) });
  }));

  // Edição dos dados da OS (não mexe em pagamento nem na situação).
  app.patch('/api/store/services/:id', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'OS inválida');
    const v = valid(z.object({ ...baseFields, number: baseFields.number.refine(Boolean, 'Informe o número da OS'), ...pinFields }).strict(), req, res); if (!v) return;
    const s = await getOne(req.params.id, 'j.tenant_id=$2', [tid(req)]); if (!s) return bad(res, 404, 'OS não encontrada');
    if (['entregue', 'cancelada'].includes(s.status)) return bad(res, 409, 'OS encerrada não pode ser editada');
    if (v.price_cents && v.price_cents < s.deposit_cents + s.paid_cents) return bad(res, 400, 'O valor ficou menor que o já pago');
    const w = await who(req, res, v); if (!w) return;
    if (v.purchased_on && v.purchased_on > s.received_on) return bad(res, 400, 'A data da compra é depois do dia em que a cliente deixou a peça');
    // OS antigas (planilha ou abertas antes destes campos) podem ser editadas sem os dados da compra.
    const pe = purchaseError(v, { required: !s.imported && !!(s.product_code || s.purchase_price_cents != null), deposit: s.deposit_cents, paid: s.paid_cents }); if (pe) return bad(res, 400, pe);
    const pname = !v.product_code ? '' : v.product_code === s.product_code && !v.product_name ? (s.product_name || '') : v.product_name;
    await q(`UPDATE jewelry_services SET number=$2,kind=$3,description=$4,items=$5::jsonb,price_cents=$6,due_on=nullif($7,'')::date,note=$8,purchased_on=nullif($9,'')::date,
        product_code=nullif($10,''),product_name=nullif($11,''),purchase_price_cents=$12,billing=$13,updated_at=now() WHERE id=$1`,
      [s.id, v.number, v.kind, v.description, JSON.stringify(v.items), v.price_cents, v.due_on, v.note, v.purchased_on, v.product_code, pname, v.purchase_price_cents, v.billing]);
    const diff = [s.number !== v.number && 'nº ' + s.number + '→' + v.number, s.billing !== v.billing && (BILLING[s.billing] + '→' + BILLING[v.billing]).toLowerCase(),
      s.price_cents !== v.price_cents && 'valor ' + brl(s.price_cents) + '→' + brl(v.price_cents),
      (s.product_code || '') !== v.product_code && 'código ' + (s.product_code || '—') + '→' + (v.product_code || '—'),
      (s.purchased_on || '') !== v.purchased_on && 'compra ' + (ymdBr(s.purchased_on) || '—') + '→' + (ymdBr(v.purchased_on) || '—'),
      s.purchase_price_cents !== v.purchase_price_cents && 'pago na compra ' + (s.purchase_price_cents == null ? '—' : brl(s.purchase_price_cents)) + '→' + (v.purchase_price_cents == null ? '—' : brl(v.purchase_price_cents)),
      (s.due_on || '') !== v.due_on && 'entrega ' + (ymdBr(s.due_on) || '—') + '→' + (ymdBr(v.due_on) || '—')].filter(Boolean).join(', ');
    await event({ query: q }, s.id, 'editada', w.id, diff);
    await audit(req, 'update', 'jewelry_service', s.id);
    res.json(await detail(await getOne(s.id, 'j.tenant_id=$2', [tid(req)])));
  }));

  // Andamento: enviada para o conserto, voltou para a loja, cliente avisada, entregue, cancelada, reaberta.
  const actionSchema = z.object({ action: z.enum(['enviada', 'pronta', 'avisada', 'entregue', 'cancelada', 'reaberta']), note: z.string().trim().max(300).default(''),
    paid_cents: z.number().int().min(0).max(100000000).default(0), paid_method: z.enum(METHODS).optional(), new_due_on: z.union([z.literal(''), ymd]).default(''),
    outcome: z.enum(Object.keys(OUTCOMES)).optional(), credit_cents: z.number().int().min(0).max(100000000).optional(), ...pinFields }).strict();
  async function applyAction(req, res, s, v, userId, tenantId) {
    const rest = Math.max(0, s.price_cents - s.deposit_cents - s.paid_cents);
    const ok = { enviada: s.status === 'aguardando' && !s.sent_at, pronta: s.status === 'aguardando', avisada: s.status === 'pronta', entregue: s.status === 'pronta' || s.status === 'aguardando',
      cancelada: s.status === 'aguardando' || s.status === 'pronta', reaberta: s.status === 'pronta' || s.status === 'cancelada' }[v.action];
    if (!ok) { bad(res, 409, 'Essa mudança não vale para uma OS ' + STATUS[s.status].toLowerCase()); return false; }
    if (v.action === 'cancelada' && v.note.length < 3) { bad(res, 400, 'Escreva o motivo do cancelamento'); return false; }
    if (v.outcome === 'credito' && !v.credit_cents) { bad(res, 400, 'Informe o valor do crédito liberado'); return false; }
    if (v.action === 'entregue') {
      if (v.paid_cents > rest) { bad(res, 400, 'O pagamento é maior do que falta (' + brl(rest) + ')'); return false; }
      if (v.paid_cents && !v.paid_method) { bad(res, 400, 'Informe a forma de pagamento'); return false; }
    }
    const c = await db.connect(); let drawer = false;
    try {
      await c.query('BEGIN');
      const [set, args] = {
        enviada: ['sent_at=now()', []],
        pronta: ["status='pronta', ready_at=now(), sent_at=coalesce(sent_at,now()), outcome=coalesce($2::text,outcome), credit_cents=CASE WHEN coalesce($2::text,outcome)='credito' THEN coalesce($3::int,credit_cents) END", [v.outcome || null, v.credit_cents ?? null]],
        avisada: ["notified_at=now(), outcome=coalesce($2::text,outcome), credit_cents=CASE WHEN coalesce($2::text,outcome)='credito' THEN coalesce($3::int,credit_cents) END", [v.outcome || null, v.credit_cents ?? null]],
        entregue: ["status='entregue', delivered_at=now(), ready_at=coalesce(ready_at,now()), paid_cents=paid_cents+$2::int, paid_method=coalesce($3::text,paid_method)", [v.paid_cents, v.paid_cents ? v.paid_method : null]],
        cancelada: ["status='cancelada', canceled_at=now(), cancel_reason=$2::text", [v.note]],
        reaberta: ["status='aguardando', ready_at=NULL, notified_at=NULL, canceled_at=NULL, cancel_reason=NULL, due_on=coalesce(nullif($2::text,'')::date,due_on)", [v.new_due_on]]
      }[v.action];
      await c.query(`UPDATE jewelry_services SET ${set}, updated_at=now() WHERE id=$1`, [s.id, ...args]);
      const outNote = v.outcome ? OUTCOMES[v.outcome] + (v.outcome === 'credito' ? ' ' + brl(v.credit_cents) : '') : '';
      const note0 = v.action === 'entregue' && v.paid_cents ? ['recebido ' + brl(v.paid_cents) + ' (' + PAY[v.paid_method] + ')', v.note].filter(Boolean).join(' · ') : v.note;
      const note = [outNote, note0].filter(Boolean).join(' · ');
      await event(c, s.id, v.action, userId, note);
      if (v.action === 'entregue' && v.paid_cents && v.paid_method === 'cash') drawer = await toDrawer(c, tenantId, s, v.paid_cents, 'Restante', userId);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    await audit(req, v.action, 'jewelry_service', s.id, tenantId);
    return { drawer, drawer_missing: !!(v.action === 'entregue' && v.paid_cents && v.paid_method === 'cash' && !drawer) };
  }
  app.post('/api/store/services/:id/action', ...staff, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'OS inválida');
    const v = valid(actionSchema, req, res); if (!v) return;
    const s = await getOne(req.params.id, 'j.tenant_id=$2', [tid(req)]); if (!s) return bad(res, 404, 'OS não encontrada');
    const w = await who(req, res, v); if (!w) return;
    const r = await applyAction(req, res, s, v, w.id, tid(req)); if (!r) return;
    res.json({ ...(await detail(await getOne(s.id, 'j.tenant_id=$2', [tid(req)]))), ...r });
  }));

  // ---------------- Público: a OS que a cliente recebe pelo WhatsApp ----------------
  app.get('/os/:code', (_req, res) => res.sendFile('os.html', { root: 'public' }));
  app.get('/api/public/services/:code', route(async (req, res) => {
    const code = String(req.params.code || '');
    if (!/^[A-Za-z0-9]{10}$/.test(code)) return bad(res, 404, 'OS não encontrada');
    const s = (await q(`SELECT ${COLS}, n.name brand, n.brand_color, t.address, t.opening_hours, t.whatsapp ${FROM} LEFT JOIN store_networks n ON n.id=t.network_id WHERE j.public_code=$1`, [code])).rows[0];
    if (!s) return bad(res, 404, 'OS não encontrada');
    res.set('Cache-Control', 'no-store').json({ number: s.number, kind: KINDS[s.kind], status: STATUS[s.status], status_code: s.status, brand: s.brand || s.unit, brand_color: s.brand_color, unit: s.unit,
      address: s.address, opening_hours: s.opening_hours, whatsapp: s.whatsapp, customer: first(s.customer_name), phone: maskPhone(s.customer_phone),
      description: s.description, items: s.items, price_cents: s.price_cents, deposit_cents: s.deposit_cents, paid_cents: s.paid_cents,
      remaining_cents: Math.max(0, s.price_cents - s.deposit_cents - s.paid_cents), received_on: s.received_on, due_on: s.due_on, purchased_on: s.purchased_on,
      billing: s.billing, billing_label: BILLING[s.billing], product_code: s.product_code, product_name: s.product_name, purchase_price_cents: s.purchase_price_cents,
      ready: !!s.ready_at, delivered_at: s.delivered_at, pickup_days: PICKUP_DAYS });
  }));

  // ---------------- Painel da rede ----------------
  const unitOk = async (req, unitId) => uuid.safeParse(unitId).success && (!scope(req) || scope(req).includes(unitId))
    && (await q('SELECT 1 FROM tenants WHERE id=$1 AND network_id=$2', [unitId, req.user.network_id])).rowCount > 0;
  app.get('/api/network/services', ...network, route(async (req, res) => {
    const unit = req.query.unit && uuid.safeParse(req.query.unit).success ? req.query.unit : null;
    const where = 't.network_id=$1 AND ($2::uuid[] IS NULL OR t.id = ANY($2)) AND ($3::uuid IS NULL OR t.id=$3)', args = [req.user.network_id, scope(req), unit];
    let items = await listFor(where, args, { status: req.query.status === 'atencao' ? 'abertas' : req.query.status || 'abertas', term: req.query.q, limit: 1500 });
    if (req.query.status === 'atencao') items = items.filter(s => s.attention.length);
    const units = (await q(`SELECT t.id, coalesce(t.unit_label,t.name) name FROM tenants t WHERE t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id = ANY($2)) AND NOT t.depot ORDER BY 2`, [req.user.network_id, scope(req)])).rows;
    const open = await listFor('t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id = ANY($2))', [req.user.network_id, scope(req)], { status: 'abertas', term: '', limit: 5000 });
    const byUnit = units.map(u => { const mine = open.filter(s => s.tenant_id === u.id); return { id: u.id, name: u.name, aguardando: mine.filter(s => s.status === 'aguardando').length,
      pronta: mine.filter(s => s.status === 'pronta').length, atencao: mine.filter(s => s.attention.length).length, atrasada: mine.filter(s => s.attention.some(a => a.code === 'atrasada')).length,
      prazo_90: mine.filter(s => s.attention.some(a => a.code === 'prazo_90')).length, a_receber_cents: mine.reduce((a, s) => a + s.remaining_cents, 0) }; });
    res.set('Cache-Control', 'no-store').json({ items, units: byUnit, counts: await counts(where, args), today: today() });
  }));
  // Supervisor também mexe na OS (ex.: cancelar a lançada errado, marcar que voltou do conserto).
  app.post('/api/network/services/:id/action', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'OS inválida');
    const v = valid(actionSchema, req, res); if (!v) return;
    const s = await getOne(req.params.id, 't.network_id=$2 AND ($3::uuid[] IS NULL OR t.id = ANY($3))', [req.user.network_id, scope(req)]); if (!s) return bad(res, 404, 'OS não encontrada');
    const r = await applyAction(req, res, s, v, req.user.id, s.tenant_id); if (!r) return;
    res.json({ ...(await detail(await getOne(s.id, 'true', []))), ...r });
  }));

  // Planilha da unidade (ou da rede) para baixar, no formato da planilha antiga com as colunas novas.
  app.get('/api/network/services/export', ...network, route(async (req, res) => {
    const unit = req.query.unit && uuid.safeParse(req.query.unit).success ? req.query.unit : null;
    if (unit && !(await unitOk(req, unit))) return bad(res, 404, 'Unidade não encontrada');
    const items = await listFor('t.network_id=$1 AND ($2::uuid[] IS NULL OR t.id = ANY($2)) AND ($3::uuid IS NULL OR t.id=$3)', [req.user.network_id, scope(req), unit], { status: 'todas', term: '', limit: 20000 });
    const wb = new ExcelJS.Workbook();
    const sheet = (name, rows) => {
      const ws = wb.addWorksheet(name);
      // [cabeçalho, largura, valor, formato]
      const d = x => x ? new Date(String(x).slice(0, 10) + 'T12:00:00Z') : null;
      const dt = x => x ? new Date(new Date(x).toLocaleString('en-US', { timeZone: TZ })) : null;
      const DATE = 'dd/mm/yyyy', MONEY = '"R$" #,##0.00';
      const cols = [['Unidade', 16, s => s.unit], ['Data', 11, s => d(s.received_on), DATE], ['Nº', 8, s => s.number], ['Tipo', 10, s => s.billing === 'analise' ? 'Análise' : 'Paga'],
        ['Cliente', 26, s => s.customer_name], ['Fone', 16, s => s.customer_phone || ''], ['Serviço', 13, s => KINDS[s.kind]],
        ['Código do produto', 14, s => s.product_code || ''], ['Produto', 24, s => s.product_name || ''], ['Data da compra', 12, s => d(s.purchased_on), DATE],
        ['Valor pago na compra', 13, s => s.purchase_price_cents == null ? null : s.purchase_price_cents / 100, MONEY],
        ['Descrição', 50, s => [s.description, ...(s.items || []).map((x, i) => (i + 1) + '. ' + x)].filter(Boolean).join(' · ')],
        ['Valor', 11, s => s.price_cents / 100, MONEY], ['Sinal', 11, s => s.deposit_cents / 100, MONEY], ['Recebido na entrega', 13, s => s.paid_cents / 100, MONEY],
        ['Falta', 11, s => s.remaining_cents / 100, MONEY], ['Entrega prevista', 12, s => d(s.due_on), DATE], ['Situação', 14, s => STATUS[s.status]],
        ['Voltou para a loja', 13, s => dt(s.ready_at), DATE], ['Cliente avisada', 13, s => dt(s.notified_at), DATE], ['Entregue em', 13, s => dt(s.delivered_at), DATE],
        ['Aberta por', 14, s => s.seller_name || s.created_by_name || (s.imported ? 'planilha' : '')], ['Atenção', 50, s => s.attention.map(a => a.text).join('; ')]];
      ws.columns = cols.map(([header, width]) => ({ header, width }));
      ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }];
      for (const s of rows) ws.addRow(cols.map(c => c[2](s)));
      cols.forEach((c, i) => { if (c[3]) ws.getColumn(i + 1).numFmt = c[3]; });
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    };
    sheet('OS em aberto', items.filter(s => ['aguardando', 'pronta'].includes(s.status)));
    sheet('OS resolvidas', items.filter(s => ['entregue', 'cancelada'].includes(s.status)));
    const name = 'OS-' + (unit ? (items[0]?.unit || 'unidade') : 'rede').normalize('NFD').replace(/[^\w-]+/g, '-') + '-' + today() + '.xlsx';
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    await wb.xlsx.write(res); res.end();
  }));

  app.get('/api/network/services/:id', ...network, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return bad(res, 400, 'OS inválida');
    const s = await getOne(req.params.id, 't.network_id=$2 AND ($3::uuid[] IS NULL OR t.id = ANY($3))', [req.user.network_id, scope(req)]); if (!s) return bad(res, 404, 'OS não encontrada');
    res.set('Cache-Control', 'no-store').json(await detail(s));
  }));
  // Importa a planilha antiga de OS de uma unidade (abas "OS" e "OS RESOLVIDAS"). Liga cada OS à cliente pelo
  // telefone (cadastra quem ainda não existe). Repetir a importação não duplica.
  app.post('/api/network/services/import', ...network, express_json_big, route(async (req, res) => {
    const v = valid(z.object({ unit_id: uuid, file_base64: z.string().min(10).max(12_000_000), dry_run: z.boolean().default(false) }).strict(), req, res); if (!v) return;
    if (!(await unitOk(req, v.unit_id))) return bad(res, 404, 'Unidade não encontrada');
    let rows;
    try { rows = await parseSheet(Buffer.from(v.file_base64, 'base64')); } catch (e) { return bad(res, 400, 'Não consegui ler a planilha: ' + e.message); }
    const c = await db.connect(); let out;
    try {
      await c.query('BEGIN');
      out = await importRows(c, v.unit_id, rows, req.user.id);
      if (v.dry_run) await c.query('ROLLBACK'); else await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    if (!v.dry_run) await audit(req, 'import', 'jewelry_services', v.unit_id, v.unit_id);
    res.json({ ...out, dry_run: v.dry_run });
  }));
}

// A importação pode mandar planilhas maiores que o limite geral do JSON (o server.js deixa passar esta rota).
const express_json_big = express.json({ limit: '16mb' });
export const BIG_JSON_PATHS = new Set(['/api/network/services/import']);

// Grava as OS lidas da planilha antiga numa unidade (dentro da transação do chamador). Não duplica.
export async function importRows(c, unitId, rows, userId) {
  const out = { read: rows.length, created: 0, skipped: 0, customers_created: 0, customers_linked: 0, without_phone: 0, by_status: {} };
  const event = (id, note) => c.query("INSERT INTO jewelry_service_events(service_id,action,note,user_id) VALUES($1,'importada',$2,$3)", [id, note, userId]);
  // O VALOR da planilha antiga é o valor da peça, não cobrança: a OS entra como cortesia (sem custo) e o valor vai para "valor pago na compra".
  for (const r of rows) {
    const dup = await c.query(`SELECT 1 FROM jewelry_services WHERE tenant_id=$1 AND imported AND number=$2 AND fp_fold(customer_name)=fp_fold($3) AND received_on IS NOT DISTINCT FROM $4::date AND description=$5 AND coalesce(product_code,'')=$6`, [unitId, r.number, r.customer_name, r.received_on, r.description, r.product_code || '']);
    if (dup.rowCount) { out.skipped++; continue; }
    let custId = null;
    if (r.phone) {
      const before = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND deleted_at IS NULL AND phone_key=fp_phone_key($2) ORDER BY created_at LIMIT 1', [unitId, r.phone])).rows[0];
      custId = before?.id || (await saveNewCustomer(c, unitId, { name: titleCase(r.customer_name), phone: r.phone })).id;
      if (before) out.customers_linked++; else out.customers_created++;
    } else out.without_phone++;
    const s = (await c.query(`INSERT INTO jewelry_services(tenant_id,number,public_code,kind,customer_id,customer_name,customer_phone,description,price_cents,received_on,status,sent_at,ready_at,notified_at,delivered_at,note,imported,created_by,product_code,purchased_on,canceled_at,cancel_reason,billing,purchase_price_cents)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,$10::date,$11,$12,$13,$14,$15,$16,true,$17,nullif($18,''),$19::date,$20,$21,'cortesia',nullif($9::int,0)) RETURNING id`,
      [unitId, r.number, newCode(), r.kind, custId, r.customer_name, r.phone || null, r.description, r.price_cents, r.received_on, r.status,
        r.status === 'aguardando' ? r.received_ts : null, r.ready_ts, r.notified_ts, r.delivered_ts, r.note, userId, r.product_code || '', r.purchased_on || null, r.canceled_ts || null, r.cancel_reason || null])).rows[0];
    await event(s.id, 'planilha antiga');
    out.created++; out.by_status[r.status] = (out.by_status[r.status] || 0) + 1;
  }
  return out;
}

// Valor da planilha: número ou texto como "R$ 1.159,00" / "159,90" / "159.9".
export const moneyNum = v => {
  if (typeof v === 'number') return v;
  let t = String(v ?? '').replace(/[^\d.,-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return t ? Number(t) : NaN;
};
const titleCase = s => String(s || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).trim();
// Lê as abas da planilha antiga: DATA | Nº | CLIENTE | FONE | DESCRIÇÃO | [CÓDIGO | DATA COMPRA] | VALOR | SERVIÇO | STATUS | RETORNO AO CLIENTE | CLIENTE EM LOJA.
export async function parseSheet(buf) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const out = [];
  const val = c => { const v = c?.value; if (v && typeof v === 'object') { if (v instanceof Date) return v; if ('result' in v) return v.result; if (v.richText) return v.richText.map(x => x.text).join(''); if ('text' in v) return v.text; } return v; };
  const asDate = v => {
    if (v instanceof Date && !Number.isNaN(v.getTime()) && v.getUTCFullYear() > 2000 && v.getUTCFullYear() < 2100) return v.toISOString().slice(0, 10);
    // Ano digitado errado na planilha (ex.: 0205 no lugar de 2025).
    if (v instanceof Date && !Number.isNaN(v.getTime()) && v.getUTCFullYear() >= 200 && v.getUTCFullYear() <= 209) { const d = new Date(v); d.setUTCFullYear(2020 + (v.getUTCFullYear() - 200)); return d.toISOString().slice(0, 10); }
    const m = String(v ?? '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) { const y = m[3].length === 2 ? '20' + m[3] : /^020\d$/.test(m[3]) ? '202' + m[3][3] : m[3]; if (y < '2000' || y > '2099') return null; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    return null;
  };
  const ts = d => d ? d + 'T15:00:00Z' : null;
  for (const ws of wb.worksheets) {
    // Acha a linha do cabeçalho (DATA, N°, CLIENTE...).
    let head = 0, col = {};
    ws.eachRow((row, i) => {
      if (head) return;
      const names = row.values.map(x => String(val({ value: x }) ?? '').trim().toUpperCase());
      if (names.includes('CLIENTE') && names.some(n => n.startsWith('DESCRI'))) {
        head = i; names.forEach((n, k) => { if (!n) return; if (n === 'DATA') col.date = k; else if ((/^N/.test(n) && n.length <= 3) || /^N[º°O.]?\s*(DA\s+)?OS$/.test(n)) col.number = k; else if (n === 'CLIENTE') col.name = k; else if (n === 'FONE' || n === 'TELEFONE') col.phone = k;
          else if (n.startsWith('DESCRI')) col.desc = k; else if (/^C[ÓO]D/.test(n)) col.code = k; else if (/^DATA (DA )?COMPRA/.test(n)) col.bought = k; else if (n === 'VALOR') col.price = k; else if (n.startsWith('SERVI')) col.kind = k; else if (n === 'STATUS') col.status = k; else if (n.startsWith('RETORNO')) col.back = k; else if (n.startsWith('CLIENTE EM')) col.came = k; });
      }
    });
    if (!head || !col.name) continue;
    const resolved = /RESOLVID/i.test(ws.name);
    // Aba mensal ("Outubro 26"): corrige data com ano digitado errado quando o mês bate com o da aba.
    const MESES = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
    const tab = ws.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().match(/^\s*([A-Z]+)\s*(?:\/|DE)?\s*(\d{2}|\d{4})\s*$/);
    const tabMonth = tab ? MESES.indexOf(tab[1]) + 1 : 0, tabYear = tab && tabMonth ? (tab[2].length === 2 ? '20' + tab[2] : tab[2]) : null;
    for (let i = head + 1; i <= ws.rowCount; i++) {
      const row = ws.getRow(i), g = k => k ? val(row.getCell(k)) : null;
      const name = String(g(col.name) ?? '').trim(), desc = String(g(col.desc) ?? '').trim(), numRaw = String(g(col.number) ?? '').trim().replace(/\.0$/, ''), num = /[1-9]/.test(numRaw) ? numRaw : '';
      if (!name && !desc && !num) continue;
      let ph = digits(String(g(col.phone) ?? '').replace(/\.0$/, ''));
      if (ph.length === 9 && ph[0] === '9') ph = '85' + ph; // sem DDD: Fortaleza e região
      if (ph.length === 8) ph = '85' + ph;
      if (ph.length < 10 || ph.length > 13) ph = '';
      const st = String(g(col.status) ?? '').toUpperCase();
      const denied = /\bN(A|Ã)?O?\.?\s*AUTORIZ/.test(st);
      const status = denied ? 'cancelada' : resolved || /ENTREGUE/.test(st) ? 'entregue' : /RETORN|EM LOJA/.test(st) ? 'pronta' : 'aguardando';
      const kindRaw = String(g(col.kind) ?? '').toUpperCase();
      const kind = /BANHO/.test(kindRaw) ? 'banho' : /CONSERT/.test(kindRaw) ? 'conserto' : /LIMP/.test(kindRaw) ? 'limpeza' : /AJUST/.test(kindRaw) ? 'ajuste' : /GRAVA|TROCA/.test(kindRaw) ? 'outro'
        : /BANH|OURO/i.test(desc) ? 'banho' : /LIMP/i.test(desc) ? 'limpeza' : 'conserto';
      const code = String(g(col.code) ?? '').trim().replace(/\.0$/, '').replace(/[^!-~ ]/g, '').slice(0, 64), bought = asDate(g(col.bought));
      let rec = asDate(g(col.date)), yearFix = '';
      if (rec && tabYear && rec.slice(0, 4) !== tabYear && +rec.slice(5, 7) === tabMonth) { yearFix = 'ano corrigido pela aba (planilha: ' + rec.slice(0, 4) + ')'; rec = tabYear + rec.slice(4); }
      const back = asDate(g(col.back)), came = asDate(g(col.came));
      const priceRaw = g(col.price), priceN = moneyNum(priceRaw); const price = Number.isFinite(priceN) && priceN > 0 ? Math.round(priceN * 100) : 0;
      const msg = /MSG|MENSAGEM/i.test(desc);
      const backRaw = g(col.back), extra = [backRaw != null && String(backRaw).trim() && !back ? 'retorno: ' + (backRaw instanceof Date ? 'data inválida na planilha' : String(backRaw).trim()) : '', !rec ? 'data não informada na planilha' : '', yearFix, priceRaw != null && String(priceRaw).trim() && !Number.isFinite(priceN) ? 'valor não informado na planilha (' + String(priceRaw).trim().slice(0, 20) + ')' : ''].filter(Boolean).join(' · ');
      out.push({ number: (num || 'S/N').slice(0, 20), customer_name: (name || 'Sem nome').slice(0, 120), phone: ph, description: desc.slice(0, 500), price_cents: price, kind, status, product_code: code, purchased_on: bought,
        received_on: rec, received_ts: ts(rec), canceled_ts: denied ? ts(rec) : null, cancel_reason: denied ? 'Não autorizado pela cliente' : null,
        ready_ts: status !== 'aguardando' && !denied ? ts(back || came || rec) : null, notified_ts: status === 'pronta' && (msg || back) ? ts(back || rec) : status === 'entregue' ? ts(back || came || rec) : null,
        delivered_ts: status === 'entregue' ? ts(came || back || rec) : null, note: extra.slice(0, 500) });
    }
  }
  // Data de recebimento obrigatória: sem data, usa o retorno ou hoje (fica anotado).
  for (const r of out) if (!r.received_on) { r.received_on = (r.ready_ts || '').slice(0, 10) || today(); r.received_ts = r.status === 'aguardando' ? ts(r.received_on) : r.received_ts; }
  return out;
}
