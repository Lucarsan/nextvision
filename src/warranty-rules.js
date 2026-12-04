// Prazos de garantia de uma venda (store_networks.warranty_rules), usados no comprovante da cliente (/g/código),
// no comprovante impresso e na consulta de garantia do quiosque.
//
// Formato da lista:
//   { label, days | months }                     regra geral: vale para as peças que não caem em nenhum grupo;
//   { group, match, rules: [{ label, days | months }] }
//                                                grupo de peças com prazos próprios. "match" é uma expressão no nome
//                                                da peça sem acento e em maiúsculas ("Relógio" vira "RELOGIO").
//                                                A peça fica no primeiro grupo que bater (ordem da lista).
// Ex. Audace (04/12/2026): relógios têm 6 meses no mecanismo; alianças de tungstênio com banho de ouro ou
// revestimento black têm 6 meses na cor (as demais peças continuam com 12 meses).
import { fold } from './wholesale.js';

const addPeriod = (soldOn, { days, months }) => {
  const d = new Date(soldOn + 'T12:00:00Z');
  if (months) {
    const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + Number(months));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  } else d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

const regexOf = m => { try { return new RegExp(m); } catch { return null; } };

// rules: lista da rede; items: [{ name }]; soldOn: 'YYYY-MM-DD'.
// Devolve [{ label, days, months, until, group }]. Se a venda tem peças em mais de um grupo, o nome do grupo
// vai na frente ("Relógios · Mecanismo"; as demais viram "Demais peças · ...").
export function saleWarranties(rules, items, soldOn) {
  const list = Array.isArray(rules) ? rules : [];
  const general = list.filter(r => !r.group);
  const groups = list.filter(r => r.group && Array.isArray(r.rules)).map(g => ({ ...g, re: regexOf(g.match) })).filter(g => g.re);
  const used = new Map(); // nome do grupo (null = geral) → regras
  const names = (items || []).map(i => fold(i.name));
  if (!names.length) used.set(null, general);
  for (const n of names) {
    const g = groups.find(x => x.re.test(n));
    if (g) used.set(g.group, g.rules); else used.set(null, general);
  }
  const mixed = used.size > 1;
  const out = [];
  for (const [group, rs] of used) for (const r of rs) {
    const prefix = group ? group + ' · ' : mixed ? 'Demais peças · ' : '';
    out.push({ label: prefix + r.label, days: r.days ?? null, months: r.months ?? null, until: addPeriod(soldOn, r), group: group || null });
  }
  return out;
}
