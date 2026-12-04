// Limite de desconto no quiosque (store_networks.discount_policy). Sem política: até 50% em qualquer forma.
// Com política: o limite é o menor % entre as formas de pagamento da venda (forma fora da lista = 0%).
// Acima disso, só com a supervisão (Audace, 04/12/2026):
//   - desconto de funcionária (até employee_max) ou desconto livre (com motivo, ex.: peça com avaria);
//   - a supervisão autoriza no caixa (PIN de supervisor/dono da unidade) ou à distância, pelo painel da rede
//     (discount_requests: a vendedora pede, a supervisão aprova com o PIN dela; vale até o % pedido, para uma venda).
import { authorizerByPin } from './kiosk.js';

export const LEGACY_MAX_PCT = 50;
export const REQUEST_USE_MINUTES = 30;
export function parsePolicy(p) {
  if (!p || typeof p !== 'object' || !p.by_method || typeof p.by_method !== 'object') return null;
  const by = {}; for (const [k, v] of Object.entries(p.by_method)) if (Number.isInteger(v) && v >= 0 && v <= 100) by[k] = v;
  return { by_method: by, employee_max: Number.isInteger(p.employee_max) ? p.employee_max : 0, supervisor_free: !!p.supervisor_free };
}
export const methodLimit = (policy, methods) => !policy ? LEGACY_MAX_PCT : Math.min(...(methods.length ? methods : ['other']).map(m => policy.by_method[m] ?? 0));

export async function loadPolicy(client, tenantId) {
  const r = await client.query('SELECT n.discount_policy FROM tenants t JOIN store_networks n ON n.id=t.network_id WHERE t.id=$1', [tenantId]);
  return parsePolicy(r.rows[0]?.discount_policy);
}

// Funcionária que está comprando: pessoa ativa desta unidade (ou da rede, com acesso a ela).
export const findEmployee = async (client, tenantId, id) => id ? (await client.query("SELECT id,name FROM users WHERE id=$1 AND (tenant_id=$2 OR (login_kind='pin' AND $2=ANY(network_unit_ids)) OR (role='network' AND network_id=(SELECT network_id FROM tenants WHERE id=$2))) AND active", [id, tenantId])).rows[0] || null : null;

// Confere o pedido (antes de autorizar): tipo liberado na rede, funcionária válida ou motivo escrito.
export async function checkKind(client, tenantId, policy, kind, { person_id, reason }) {
  if (!policy) return { error: 'Esta loja não usa autorização de desconto', status: 400 };
  if (kind === 'employee') {
    if (!policy.employee_max) return { error: 'Desconto de funcionária não está liberado nesta rede', status: 400 };
    const e = await findEmployee(client, tenantId, person_id);
    if (!e) return { error: 'Escolha a funcionária que está comprando', status: 400 };
    return { employee: e, max_pct: policy.employee_max, reason: 'Funcionária: ' + e.name };
  }
  if (!policy.supervisor_free) return { error: 'Desconto livre não está liberado nesta rede', status: 400 };
  const r = String(reason || '').trim();
  if (r.length < 3) return { error: 'Escreva o motivo do desconto (ex.: peça com avaria)', status: 400 };
  return { max_pct: 100, reason: r.slice(0, 120) };
}

// Autorização mandada com a venda. Devolve { kind, by, name, max_pct, reason, request_id? } ou { error, status }.
//   { kind, person_id?, reason?, pin }        a supervisão digitou o PIN no caixa;
//   { kind, request_id }                      a supervisão aprovou à distância (ainda não usado, dentro de 30 min).
export async function checkDiscountAuth(client, bcrypt, tenantId, policy, auth) {
  if (!auth) return null;
  if (!policy) return { error: 'Esta loja não usa autorização de desconto', status: 400 };
  if (auth.request_id) {
    const r = (await client.query(`SELECT d.*, u.name decided_name FROM discount_requests d LEFT JOIN users u ON u.id=d.decided_by
      WHERE d.id=$1 AND d.tenant_id=$2`, [auth.request_id, tenantId])).rows[0];
    if (!r || r.kind !== auth.kind) return { error: 'Pedido de desconto não encontrado', status: 400 };
    if (r.status !== 'approved') return { error: r.status === 'denied' ? 'A supervisão recusou esse desconto' : 'A supervisão ainda não aprovou esse desconto', status: 403 };
    if (r.used_sale_id) return { error: 'Essa aprovação já foi usada em outra venda: peça de novo', status: 409 };
    if (Date.now() - new Date(r.decided_at).getTime() > REQUEST_USE_MINUTES * 60000) return { error: 'A aprovação venceu (30 minutos): peça de novo', status: 409 };
    return { kind: r.kind, by: r.decided_by, name: r.decided_name, max_pct: r.pct, reason: r.reason, request_id: r.id };
  }
  const k = await checkKind(client, tenantId, policy, auth.kind, auth);
  if (k.error) return k;
  const u = await authorizerByPin(client, bcrypt, tenantId, auth.pin);
  if (!u) return { error: 'PIN da supervisão incorreto', status: 401 };
  return { kind: auth.kind, by: u.id, name: u.name, max_pct: k.max_pct, reason: k.reason };
}
