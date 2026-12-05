// Distância de carro para o leva e traz (gratuito, sem chave):
// - endereço → ponto no mapa: Nominatim (OpenStreetMap), no máximo 1 consulta por segundo (regra de uso deles);
//   com CEP, o ViaCEP completa rua, bairro e cidade antes.
// - trajeto de carro: OSRM (rotas sobre o OpenStreetMap). Se não responder, usa a linha reta × 1,3.
// - pin do WhatsApp / link do Google Maps: tira o ponto do próprio link (segue o link curto maps.app.goo.gl).
// GEO_FAKE=1 (testes): pontos e rotas calculados localmente, sem rede.
const UA = 'FicouPronto/1.0 (agenda leva e traz; lucas@ficoupronto.com)';
const TIMEOUT = 7000;
const fake = () => process.env.GEO_FAKE === '1';

async function getJson(url, opts = {}) {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'pt-BR', ...(opts.headers || {}) } });
    if (!r.ok) return null; return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

// Fila de 1 consulta por segundo ao Nominatim.
let nominatimNext = 0;
async function throttle() { const wait = Math.max(0, nominatimNext - Date.now()); nominatimNext = Math.max(Date.now(), nominatimNext) + 1100; if (wait) await new Promise(r => setTimeout(r, wait)); }

export const haversineKm = (a, b) => {
  const R = 6371, rad = x => x * Math.PI / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const valid = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);

// "-3.83, -38.49", "...@-3.83,-38.49,17z", "?q=-3.83,-38.49", "!3d-3.83!4d-38.49", "ll=..."
export function pointFromText(text) {
  const s = decodeURIComponent(String(text || '')).replace(/\s+/g, ' ');
  const num = '(-?\\d{1,2}\\.\\d{3,})';
  const pats = [new RegExp('!3d' + num + '!4d' + num.replace('{1,2}', '{1,3}')), new RegExp('@' + num + ',' + num.replace('{1,2}', '{1,3}')),
    new RegExp('[?&](?:q|query|ll|destination|daddr)=' + num + ',\\s?' + num.replace('{1,2}', '{1,3}')), new RegExp('^\\s*' + num + ',\\s*' + num.replace('{1,2}', '{1,3}') + '\\s*$')];
  for (const p of pats) { const m = s.match(p); if (m) { const pt = { lat: +m[1], lng: +m[2] }; if (valid(pt)) return pt; } }
  return null;
}
// Link do pin (inclusive o curto maps.app.goo.gl / goo.gl/maps): segue os redirecionamentos e lê o ponto.
export async function pointFromLink(text) {
  const direct = pointFromText(text); if (direct) return direct;
  const m = String(text || '').match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.[a-z.]+|www\.google\.[a-z.]+\/maps|g\.co\/kgs)\S*/i);
  if (!m || fake()) return null;
  let url = m[0];
  for (let i = 0; i < 4; i++) {
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      const r = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA } });
      const loc = r.headers.get('location'); const p = pointFromText(loc || ''); if (p) return p;
      if (!loc) { const body = await r.text().catch(() => ''); return pointFromText((body.match(/https:\/\/www\.google\.[a-z.]+\/maps[^"'\s]*/) || [''])[0]) || null; }
      url = new URL(loc, url).toString();
    } catch { return null; } finally { clearTimeout(t); }
  }
  return null;
}

// Endereço → ponto. city/state da loja ajudam o mapa a achar a rua certa.
export async function geocode(address, { city = '', state = '' } = {}) {
  let text = String(address || '').trim().replace(/\s+[-–]\s+/g, ', '); if (text.length < 4) return null;
  if (fake()) { let h = 0; for (const c of text.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return { lat: -3.83 + (h % 1000) / 20000, lng: -38.49 + ((h >> 10) % 1000) / 20000 }; }
  const cep = text.match(/\b(\d{5})-?(\d{3})\b/);
  if (cep) {
    const v = await getJson(`https://viacep.com.br/ws/${cep[1]}${cep[2]}/json/`);
    if (v && !v.erro) {
      const num = (text.replace(cep[0], '').match(/\b\d{1,5}\b/) || [''])[0];
      text = [v.logradouro && (v.logradouro + (num ? ', ' + num : '')), v.bairro, v.localidade, v.uf].filter(Boolean).join(', ');
      city = ''; state = '';
    }
  }
  const tries = [[text, city, state].filter(Boolean).join(', ')];
  // Sem o número (o mapa às vezes não tem o número exato; cai no meio da rua).
  const noNum = tries[0].replace(/,?\s*(n[ºo°.]?\s*)?\d{1,5}\b(?=,|$)/i, ''); if (noNum !== tries[0]) tries.push(noNum);
  for (const q of tries) {
    await throttle();
    const r = await getJson('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=' + encodeURIComponent(q));
    if (Array.isArray(r) && r[0]) { const p = { lat: +r[0].lat, lng: +r[0].lon }; if (valid(p)) return p; }
  }
  return null;
}

// Distância de carro (km). Sem resposta do serviço de rotas: linha reta × 1,3.
export async function drivingKm(a, b) {
  if (!valid(a) || !valid(b)) return null;
  if (!fake()) {
    const r = await getJson(`https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false&alternatives=false`);
    const m = r?.code === 'Ok' && r.routes?.[0]?.distance;
    if (Number.isFinite(m) && m >= 0) return { km: Math.round(m / 10) / 100, approx: false };
  }
  return { km: Math.round(haversineKm(a, b) * 1.3 * 100) / 100, approx: true };
}

// Taxa pela tabela: faixas "até X km"; acima da última, a última faixa + valor por km a mais (arredonda para o real);
// teto opcional (max_cents) para endereço longe não ficar caro demais.
export function feeFor(km, fees) {
  if (!Number.isFinite(km)) return null;
  const tiers = [...(fees?.tiers || [])].sort((x, y) => x.up_to_km - y.up_to_km);
  let v = null;
  for (const t of tiers) if (km <= t.up_to_km + 1e-9) { v = t.cents; break; }
  if (v == null && tiers.length) { const last = tiers[tiers.length - 1]; v = last.cents + (fees?.per_km_cents > 0 ? Math.round((km - last.up_to_km) * fees.per_km_cents / 100) * 100 : 0); }
  if (v != null && fees?.max_cents > 0) v = Math.min(v, fees.max_cents);
  return v;
}
