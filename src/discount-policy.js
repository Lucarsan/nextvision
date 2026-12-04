// Limite de desconto no quiosque (store_networks.discount_policy). Sem política: até 50% em qualquer forma.
// Com política: o limite é o menor % entre as formas de pagamento da venda (forma fora da lista = 0%);
// funcionária (PIN dela) até employee_max; supervisão (PIN de supervisor/dono da unidade) livre, com motivo.
import { pinOk, authorizerByPin } from './kiosk.js';

export const LEGACY_MAX_PCT = 50;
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

// Confere a autorização (funcionária ou supervisão). Devolve { kind, by, name, max_pct, reason } ou { error, status }.
export async function checkDiscountAuth(client, bcrypt, tenantId, policy, auth) {
  if (!auth) return null;
  if (!policy) return { error: 'Esta loja não usa autorização de desconto', status: 400 };
  if (auth.kind === 'employee') {
    if (!policy.employee_max) return { error: 'Desconto de funcionária não está liberado nesta rede', status: 400 };
    const u = auth.person_id ? (await client.query("SELECT id,name FROM users WHERE id=$1 AND (tenant_id=$2 OR (login_kind='pin' AND $2=ANY(network_unit_ids))) AND active", [auth.person_id, tenantId])).rows[0] : null;
    if (!u || !(await pinOk(client, bcrypt, u.id, auth.pin))) return { error: 'PIN da funcionária incorreto', status: 401 };
    return { kind: 'employee', by: u.id, name: u.name, max_pct: policy.employee_max, reason: 'Funcionária: ' + u.name };
  }
  if (auth.kind === 'supervisor') {
    if (!policy.supervisor_free) return { error: 'Desconto livre não está liberado nesta rede', status: 400 };
    const reason = String(auth.reason || '').trim();
    if (reason.length < 3) return { error: 'Escreva o motivo do desconto (ex.: peça com avaria)', status: 400 };
    const u = await authorizerByPin(client, bcrypt, tenantId, auth.pin);
    if (!u) return { error: 'PIN da supervisão incorreto', status: 401 };
    return { kind: 'supervisor', by: u.id, name: u.name, max_pct: 100, reason: reason.slice(0, 120) };
  }
  return { error: 'Autorização inválida', status: 400 };
}
