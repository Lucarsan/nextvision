// Emissão da NFC-e das vendas do caixa (ACBr API).
// Liga por unidade: tenants.fiscal_enabled (central) e tenants.fiscal_env (homologacao | producao; produção só com
// ACBR_AMBIENTE=producao no servidor). Desligado, nada muda no caixa.
// Fluxo: a venda grava (pagamento já aprovado) → responde o caixa na hora → emite em segundo plano:
//   1. confere os dados (buildNfce); faltando algo, grava sales.fiscal_error e não gasta número;
//   2. reserva o número da série e grava o documento "processing" ANTES de transmitir;
//   3. transmite; autorizado conta 1 crédito (produção).
// Sem resposta (internet, ACBr ou SEFAZ fora): fica "processing" e a rotina abaixo consulta pela referência e, se a ACBr
// não recebeu, reenvia o mesmo documento (mesmo número). Regra do suporte: em timeout não reenviar sem consultar antes.
// A venda nunca espera o cupom: a loja não para de vender.
import { buildNfce, loadSale } from './nfce.js';
import { acbr, acbrFile, AcbrError, acbrConfigured, addressProblems, env as serverEnv, toAcbr, fromAcbr } from './acbr.js';
import { recordOperation } from './fiscal-credits.js';
import { NFCE_CANCEL_MINUTES } from './nfce-cancel.js';

const MAX_ATTEMPTS = 8;
const running = new Set(); // vendas em emissão neste processo (evita duas ao mesmo tempo)

const setSaleError = (q, saleId, msg) => q('UPDATE sales SET fiscal_error=$2 WHERE id=$1', [saleId, msg ? String(msg).slice(0, 1000) : null]);

// Conta a emissão autorizada uma vez só (produção). Homologação não gasta crédito.
async function countAuthorized(q, docId) {
  await q(`INSERT INTO fiscal_operations(network_id,tenant_id,kind,quantity,fiscal_document_id)
    SELECT t.network_id, f.tenant_id, 'emissao', 1, f.id FROM fiscal_documents f JOIN tenants t ON t.id=f.tenant_id
    WHERE f.id=$1 AND f.env='producao' AND NOT f.is_test AND t.network_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM fiscal_operations o WHERE o.fiscal_document_id=f.id AND o.kind='emissao')`, [docId]);
}

async function saveResult(q, docId, r) {
  const out = fromAcbr(r);
  await q('UPDATE fiscal_documents SET status=$2,provider_ref=$3,access_key=$4,protocol=$5,error=$6,response=$7,updated_at=now() WHERE id=$1',
    [docId, out.status, out.provider_ref, out.access_key, out.protocol, out.error, r]);
  if (out.status === 'authorized') await countAuthorized(q, docId);
  return out;
}

// Transmite um documento já gravado. Sem resposta, fica "processing" para a rotina consultar.
async function transmit(q, doc, { fetchFn } = {}) {
  await q('UPDATE fiscal_documents SET attempts=attempts+1,updated_at=now() WHERE id=$1', [doc.id]);
  try {
    const r = await acbr('/nfce', { method: 'POST', body: doc.payload, ms: 60000, ...(fetchFn ? { fetchFn } : {}) });
    return await saveResult(q, doc.id, r);
  } catch (e) {
    if (!(e instanceof AcbrError)) throw e;
    // 4xx (menos 408/429): a ACBr recusou o JSON e não transmitiu. O resto (rede, 5xx): tentar de novo depois.
    const final = e.status >= 400 && e.status < 500 && ![408, 429].includes(e.status);
    await q('UPDATE fiscal_documents SET status=$2,error=$3,response=$4,updated_at=now() WHERE id=$1', [doc.id, final ? 'error' : 'processing', e.message, e.body || null]);
    return { status: final ? 'error' : 'processing', error: e.message };
  }
}

// Emite o cupom de uma venda. Idempotente: se a venda já tem cupom vivo, devolve a situação dele.
export async function issueSaleNfce(q, db, saleId, { fetchFn } = {}) {
  if (running.has(saleId)) return { status: 'busy' };
  running.add(saleId);
  try {
    const data = await loadSale(q, saleId); if (!data) return { status: 'missing' };
    const { sale, tenant: t } = data;
    if (!t.fiscal_enabled) return { status: 'off' };
    if (sale.canceled_at || sale.backdated_at) return { status: 'skipped' };
    const docEnv = t.fiscal_env === 'producao' ? 'producao' : 'homologacao';
    const existing = (await q(`SELECT id,status FROM fiscal_documents WHERE sale_id=$1 AND model=65 AND env=$2 AND status<>'rejected' ORDER BY created_at DESC LIMIT 1`, [saleId, docEnv])).rows[0];
    if (existing) return { status: existing.status, id: existing.id };
    const problems = [];
    if (!acbrConfigured()) problems.push('Emissor de NFC-e sem credenciais no servidor');
    if (docEnv === 'producao' && serverEnv() !== 'producao') problems.push('Unidade em produção, mas o servidor da NFC-e ainda está em homologação');
    problems.push(...addressProblems(t.fiscal_address));
    const check = buildNfce({ ...data, number: 0 });
    problems.push(...check.problems);
    if (problems.length) { await setSaleError(q, saleId, [...new Set(problems)].join('; ')); return { status: 'blocked', error: problems.join('; ') }; }

    // Número + documento gravados antes de transmitir (se cair no meio, a rotina consulta e não perde o número).
    const c = await db.connect(); let doc;
    try {
      await c.query('BEGIN');
      const col = docEnv === 'producao' ? 'nfce_next_number' : 'nfce_hom_next_number';
      const n = (await c.query(`UPDATE tenants SET ${col}=${col}+1 WHERE id=$1 RETURNING nfce_series, ${col}-1 AS number`, [t.id])).rows[0];
      const { doc: d } = buildNfce({ ...data, tenant: { ...t, fiscal_env: docEnv }, number: n.number });
      const id = (await c.query('SELECT gen_random_uuid() id')).rows[0].id;
      const payload = toAcbr(d, { address: t.fiscal_address, referencia: id });
      doc = (await c.query(`INSERT INTO fiscal_documents(id,tenant_id,sale_id,model,env,series,number,status,provider,payload)
        VALUES($1,$2,$3,65,$4,$5,$6,'processing','acbr',$7) RETURNING id,payload`, [id, t.id, saleId, docEnv, d.series, d.number, payload])).rows[0];
      await c.query('UPDATE sales SET fiscal_error=NULL WHERE id=$1', [saleId]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      if (e.code === '23505') return { status: 'busy' }; // outra emissão da mesma venda ganhou a corrida
      throw e;
    } finally { c.release(); }
    return { id: doc.id, ...(await transmit(q, doc, { fetchFn })) };
  } finally { running.delete(saleId); }
}

// Dispara sem segurar o caixa. Erros vão para o log e para a venda (fiscal_error).
export function issueInBackground(q, db, saleId) {
  setImmediate(() => issueSaleNfce(q, db, saleId).catch(async e => {
    console.error('NFC-e da venda', saleId, e.message);
    await setSaleError(q, saleId, 'Falha interna ao emitir: ' + e.message).catch(() => {});
  }));
}

// Rotina: documentos sem resposta (consulta pela referência; se a ACBr não recebeu, reenvia o mesmo) e vendas que
// ficaram sem tentativa (servidor reiniciou entre gravar a venda e emitir).
export async function retryOpenNfce(q, db, { fetchFn } = {}) {
  if (!acbrConfigured()) return { checked: 0 };
  const open = (await q(`SELECT f.id,f.env,f.payload,f.attempts,f.provider_ref,f.created_at,t.cnpj FROM fiscal_documents f JOIN tenants t ON t.id=f.tenant_id
    WHERE f.status IN ('pending','processing') AND f.provider='acbr' AND NOT f.is_test AND f.updated_at < now() - interval '90 seconds'
    ORDER BY f.created_at LIMIT 20`)).rows;
  let resent = 0;
  for (const d of open) {
    if (d.attempts >= MAX_ATTEMPTS || Date.now() - new Date(d.created_at).getTime() > 24 * 3600000) {
      await q("UPDATE fiscal_documents SET status='error',error=coalesce(error,'')||' (sem resposta depois de várias tentativas: chamar o suporte)',updated_at=now() WHERE id=$1", [d.id]);
      continue;
    }
    try {
      let r = d.provider_ref ? await acbr('/nfce/' + encodeURIComponent(d.provider_ref), fetchFn ? { fetchFn } : {}) : null;
      if (!r) {
        const list = await acbr(`/nfce?cpf_cnpj=${d.cnpj}&ambiente=${d.env}&referencia=${encodeURIComponent(d.id)}&$top=1`, fetchFn ? { fetchFn } : {});
        r = (Array.isArray(list) ? list : list?.data || [])[0] || null;
      }
      if (r && r.status !== 'pendente') { await saveResult(q, d.id, r); continue; }
      if (r) { await q('UPDATE fiscal_documents SET updated_at=now() WHERE id=$1', [d.id]); continue; } // ainda processando na SEFAZ
      await transmit(q, d, { fetchFn }); resent++; // a ACBr não recebeu: manda o mesmo documento
    } catch (e) {
      if (!(e instanceof AcbrError)) throw e;
      await q('UPDATE fiscal_documents SET error=$2,updated_at=now() WHERE id=$1', [d.id, e.message]); // ACBr fora: tenta na próxima rodada
    }
  }
  const missed = (await q(`SELECT s.id FROM sales s JOIN tenants t ON t.id=s.tenant_id
    WHERE t.fiscal_enabled AND s.canceled_at IS NULL AND s.backdated_at IS NULL AND s.fiscal_error IS NULL
      AND s.created_at BETWEEN now() - interval '6 hours' AND now() - interval '2 minutes'
      AND NOT EXISTS (SELECT 1 FROM fiscal_documents f WHERE f.sale_id=s.id AND f.model=65)
    ORDER BY s.created_at LIMIT 20`)).rows;
  for (const s of missed) await issueSaleNfce(q, db, s.id, { fetchFn }).catch(e => setSaleError(q, s.id, 'Falha interna ao emitir: ' + e.message));
  return { checked: open.length, resent, missed: missed.length };
}

export function startNfceLoop(q, db) {
  const tick = () => retryOpenNfce(q, db).catch(e => console.error('Rotina da NFC-e:', e.message));
  setTimeout(tick, 60000).unref(); setInterval(tick, 2 * 60000).unref();
}

// Situação do cupom de uma venda, para o caixa e o comprovante.
export async function saleNfceStatus(q, saleId) {
  const s = (await q('SELECT s.fiscal_error, t.fiscal_enabled FROM sales s JOIN tenants t ON t.id=s.tenant_id WHERE s.id=$1', [saleId])).rows[0];
  if (!s) return null;
  const f = (await q(`SELECT id,status,env,series,number,access_key,protocol,error,provider_ref,created_at,
      created_at + interval '${NFCE_CANCEL_MINUTES} minutes' cancel_until FROM fiscal_documents
    WHERE sale_id=$1 AND model=65 AND NOT is_test ORDER BY created_at DESC LIMIT 1`, [saleId])).rows[0];
  if (!f) return { enabled: s.fiscal_enabled, status: s.fiscal_error ? 'blocked' : s.fiscal_enabled ? 'waiting' : 'off', error: s.fiscal_error };
  return { enabled: s.fiscal_enabled, status: f.status, env: f.env, series: f.series, number: f.number, access_key: f.access_key, protocol: f.protocol,
    error: f.status === 'authorized' ? null : f.error, cancel_until: f.cancel_until, danfe: f.status === 'authorized' && !!f.provider_ref };
}

export function registerNfceIssue(app, { q, db, auth, roles, route, bad, uuid }) {
  const store = [auth, roles('owner', 'operator')];
  const own = async (req, id) => (await q('SELECT 1 FROM sales WHERE id=$1 AND tenant_id=$2', [id, req.user.tenant_id])).rowCount > 0;
  app.get('/api/store/sales/:id/nfce', ...store, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success || !(await own(req, req.params.id))) return bad(res, 404, 'Venda não encontrada');
    res.set('Cache-Control', 'no-store').json(await saleNfceStatus(q, req.params.id));
  }));
  // Tentar de novo (ex.: depois de corrigir um dado que faltava).
  app.post('/api/store/sales/:id/nfce', ...store, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success || !(await own(req, req.params.id))) return bad(res, 404, 'Venda não encontrada');
    await setSaleError(q, req.params.id, null);
    const r = await issueSaleNfce(q, db, req.params.id);
    res.json({ ...r, ...(await saleNfceStatus(q, req.params.id)) });
  }));
  // Suporte: roda agora a rotina de consulta/reenvio (normalmente a cada 2 minutos).
  app.post('/api/master/nfce/retry', auth, roles('master'), route(async (req, res) => { res.json(await retryOpenNfce(q, db)); }));
  // DANFE da NFC-e (PDF da ACBr) para imprimir ou mandar à cliente.
  app.get('/api/store/sales/:id/nfce/danfe', ...store, route(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success || !(await own(req, req.params.id))) return bad(res, 404, 'Venda não encontrada');
    const f = (await q("SELECT provider_ref,number FROM fiscal_documents WHERE sale_id=$1 AND model=65 AND status IN ('authorized','canceled') AND NOT is_test ORDER BY created_at DESC LIMIT 1", [req.params.id])).rows[0];
    if (!f?.provider_ref) return bad(res, 404, 'Esta venda ainda não tem cupom fiscal autorizado');
    try {
      const file = await acbrFile('/nfce/' + encodeURIComponent(f.provider_ref) + '/pdf');
      res.set({ 'Content-Type': file.type, 'Content-Disposition': `inline; filename="nfce-${f.number}.pdf"`, 'Cache-Control': 'private, max-age=600' }).send(file.buffer);
    } catch (e) { bad(res, 502, 'Não foi possível baixar o cupom fiscal agora: ' + e.message); }
  }));
}
