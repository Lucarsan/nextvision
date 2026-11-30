// Desconto lojista (rede de quiosques, ex.: Audace Joias).
//
// No caixa, "Aplicar desconto para lojista" pede o CNPJ da empresa compradora. O servidor confere os dígitos
// e consulta na hora a situação na Receita (BrasilAPI → CNPJ.ws → ReceitaWS: se uma fonte cai, tenta a próxima).
// Só CNPJ com situação ATIVA libera o desconto. A consulta fica guardada em cnpj_lookups; ao gravar a venda, o
// servidor exige uma consulta ATIVA recente e calcula ele mesmo o desconto de cada peça pela categoria da rede
// (store_networks.wholesale_rules), sem confiar no valor mandado pela tela.
import { z } from 'zod';

const TIMEOUT_MS = Number(process.env.CNPJ_LOOKUP_TIMEOUT_MS) || 6000;
// Se todas as fontes estiverem fora do ar, vale a última consulta ATIVA de até 30 dias (a tela avisa a data).
export const CACHE_FALLBACK_DAYS = 30;
// Na venda: a consulta ATIVA tem que ter sido feita (ou confirmada pelo cache acima) nos últimos 30 dias.
const SALE_MAX_AGE_DAYS = 30;

export const onlyDigits = s => String(s || '').replace(/\D/g, '');
export function cnpjOk(raw) {
  const c = onlyDigits(raw);
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = n => { let s = 0, w = n - 7; for (let i = 0; i < n; i++) { s += +c[i] * w--; if (w < 2) w = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === +c[12] && dv(13) === +c[13];
}
export const fmtCnpj = c => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

// Nome da peça sem acento e em maiúsculas: "AÇO" vira "ACO", "Relógio" vira "RELOGIO".
export const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

const ruleSchema = z.object({
  key: z.string().regex(/^[a-z0-9_-]{1,30}$/), label: z.string().min(1).max(40), percent: z.number().int().min(0).max(50),
  match: z.string().max(200).optional(), family: z.string().max(80).optional(), default: z.boolean().optional()
}).strict();
export const rulesSchema = z.array(ruleSchema).min(1).max(20);
export function parseRules(raw) {
  const r = rulesSchema.safeParse(raw);
  if (!r.success) return null;
  try { for (const x of r.data) if (x.match) new RegExp(x.match); } catch { return null; }
  return r.data;
}
// Categoria da peça: a primeira regra (na ordem da lista) cuja família ou palavra bate; senão a regra padrão.
export function classify(rules, { name, family }) {
  const n = fold(name), f = fold(family);
  for (const r of rules) {
    if (r.family && f === fold(r.family)) return r;
    if (r.match && new RegExp(r.match).test(n)) return r;
  }
  return rules.find(r => r.default) || null;
}
export const lineDiscount = (rule, lineCents) => rule ? Math.floor(lineCents * rule.percent / 100) : 0;

// ---------- Consulta do CNPJ ----------
// Cada fonte devolve { found:false } (CNPJ não existe), { found:true, ... } ou lança erro (fonte fora do ar).
const SOURCES = [
  {
    name: 'brasilapi', url: c => (process.env.CNPJ_BRASILAPI_URL || 'https://brasilapi.com.br/api/cnpj/v1/') + c,
    parse: (st, d) => st === 404 || (st === 400 && /inv[aá]lido|not found|n[aã]o encontrado/i.test(JSON.stringify(d))) ? { found: false }
      : st === 200 && d?.cnpj ? { found: true, name: d.razao_social, trade_name: d.nome_fantasia, status: d.descricao_situacao_cadastral, city: d.municipio, uf: d.uf } : null
  },
  {
    name: 'cnpjws', url: c => (process.env.CNPJ_WS_URL || 'https://publica.cnpj.ws/cnpj/') + c,
    parse: (st, d) => st === 404 ? { found: false }
      : st === 200 && d?.razao_social ? { found: true, name: d.razao_social, trade_name: d.estabelecimento?.nome_fantasia, status: d.estabelecimento?.situacao_cadastral, city: d.estabelecimento?.cidade?.nome, uf: d.estabelecimento?.estado?.sigla } : null
  },
  {
    name: 'receitaws', url: c => (process.env.RECEITAWS_URL || 'https://receitaws.com.br/v1/cnpj/') + c,
    parse: (st, d) => st === 200 && d?.status === 'ERROR' && /inv[aá]lido|n[aã]o encontrado/i.test(d.message || '') ? { found: false }
      : st === 200 && d?.status === 'OK' ? { found: true, name: d.nome, trade_name: d.fantasia, status: d.situacao, city: d.municipio, uf: d.uf } : null
  }
];
const clean = (s, max) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null; };

export async function lookupCnpj(cnpj, fetchImpl = fetch) {
  const errors = [];
  for (const s of SOURCES) {
    try {
      const r = await fetchImpl(s.url(cnpj), { headers: { Accept: 'application/json', 'User-Agent': 'FicouPronto/1.0 (+https://ficoupronto.com)' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const d = await r.json().catch(() => null);
      const out = s.parse(r.status, d);
      if (!out) { errors.push(s.name + ':' + r.status); continue; }
      if (!out.found) return { found: false, source: s.name };
      const status = clean(out.status, 40)?.toUpperCase() || null;
      return { found: true, source: s.name, name: clean(out.name, 200), trade_name: clean(out.trade_name, 200), status, active: status === 'ATIVA', city: clean(out.city, 80), uf: clean(out.uf, 2) };
    } catch (e) { errors.push(s.name + ':' + (e.name || 'erro')); }
  }
  const err = new Error('Fontes de CNPJ fora do ar'); err.sources = errors; throw err;
}

// Regras da rede da loja (null = sem desconto lojista).
export async function networkRules(q, tenantId) {
  const r = await q('SELECT n.wholesale_rules FROM tenants t JOIN store_networks n ON n.id = t.network_id WHERE t.id = $1', [tenantId]);
  return r.rows[0]?.wholesale_rules ? parseRules(r.rows[0].wholesale_rules) : null;
}

// Na hora de gravar a venda: confere a consulta e devolve as regras e a empresa. Erro = { error, status }.
export async function wholesaleForSale(c, tenantId, rawCnpj) {
  const cnpj = onlyDigits(rawCnpj);
  if (!cnpjOk(cnpj)) return { error: 'CNPJ do lojista inválido', status: 400 };
  const r = await c.query('SELECT n.wholesale_rules FROM tenants t JOIN store_networks n ON n.id = t.network_id WHERE t.id = $1', [tenantId]);
  const rules = r.rows[0]?.wholesale_rules ? parseRules(r.rows[0].wholesale_rules) : null;
  if (!rules) return { error: 'Desconto lojista não está ligado nesta loja', status: 403 };
  const l = (await c.query(`SELECT name, active FROM cnpj_lookups WHERE cnpj = $1 AND checked_at > now() - make_interval(days => $2)`, [cnpj, SALE_MAX_AGE_DAYS])).rows[0];
  if (!l) return { error: 'Consulte o CNPJ do lojista de novo antes de finalizar', status: 409 };
  if (!l.active) return { error: 'O CNPJ do lojista não está ativo na Receita', status: 403 };
  return { cnpj, name: l.name, rules };
}

export function registerWholesale(app, { q, auth, roles, route, bad, valid, audit, rateLimit, fetchImpl = fetch }) {
  const tid = req => req.user.tenant_id;
  const staff = [auth, roles('owner', 'operator')];
  const limiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

  // Consulta na hora. Resposta: { valid, active, cnpj, name, trade_name, status, city, uf, cached_at? }.
  app.post('/api/store/wholesale/cnpj', limiter, ...staff, route(async (req, res) => {
    const v = valid(z.object({ cnpj: z.string().max(30) }).strict(), req, res); if (!v) return;
    res.set('Cache-Control', 'no-store');
    if (!(await networkRules(q, tid(req)))) return bad(res, 403, 'Desconto lojista não está ligado nesta loja');
    const cnpj = onlyDigits(v.cnpj);
    if (cnpj.length !== 14) return bad(res, 400, 'O CNPJ tem 14 números');
    if (!cnpjOk(cnpj)) return bad(res, 400, 'CNPJ inválido: confira os números (os dígitos finais não batem)');
    let r;
    try { r = await lookupCnpj(cnpj, fetchImpl); }
    catch (e) {
      // Receita fora do ar: vale a última consulta ATIVA de até 30 dias, avisando a data.
      const c = (await q(`SELECT * FROM cnpj_lookups WHERE cnpj = $1 AND active AND checked_at > now() - make_interval(days => $2)`, [cnpj, CACHE_FALLBACK_DAYS])).rows[0];
      if (c) return res.json({ valid: true, active: true, cnpj, formatted: fmtCnpj(cnpj), name: c.name, trade_name: c.trade_name, status: c.status, city: c.city, uf: c.uf, cached_at: c.checked_at });
      return bad(res, 503, 'Não foi possível consultar a Receita agora. Tente de novo em alguns segundos.');
    }
    if (!r.found) return bad(res, 404, 'CNPJ não encontrado na Receita');
    await q(`INSERT INTO cnpj_lookups(cnpj, name, trade_name, status, active, city, uf, source, checked_at, checked_by_tenant) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)
      ON CONFLICT (cnpj) DO UPDATE SET name = EXCLUDED.name, trade_name = EXCLUDED.trade_name, status = EXCLUDED.status, active = EXCLUDED.active,
        city = EXCLUDED.city, uf = EXCLUDED.uf, source = EXCLUDED.source, checked_at = now(), checked_by_tenant = EXCLUDED.checked_by_tenant`,
      [cnpj, r.name, r.trade_name, r.status, r.active, r.city, r.uf, r.source, tid(req)]);
    await audit(req, 'lookup', 'cnpj', null).catch(() => {});
    res.json({ valid: true, active: r.active, cnpj, formatted: fmtCnpj(cnpj), name: r.name, trade_name: r.trade_name, status: r.status, city: r.city, uf: r.uf });
  }));
}
