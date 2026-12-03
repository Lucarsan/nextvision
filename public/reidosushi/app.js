{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const now = () => Date.now();
const lbl = o => o.where + (o.nome ? ' · ' + o.nome : '');
const mins = t => Math.max(0, Math.floor((now() - t) / 60000));
const mmss = t => { const s = Math.max(0, Math.floor((now() - t) / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const uid = () => Math.random().toString(36).slice(2, 9);
const STN = { sushi: 'Sushi à mão', chapa: 'Hots e quentes', forno: 'Cozinha das massas', balcao: 'Bar e sobremesas' };
const KIT = { sushi: 'Cozinha do sushi', chapa: 'Cozinha do sushi', forno: 'Cozinha das massas', balcao: 'Bar' };
const PRINTERS = ['Caixa', 'Cozinha do sushi', 'Cozinha das massas', 'Sem impressora'];
const MESA_N = (() => { try { const n = parseInt(new URLSearchParams(location.search).get('m'), 10); return n > 0 && n < 100 ? n : 6; } catch (e) { return 6; } })();
const MESA = 'Mesa ' + MESA_N;
const DELIV = (() => { try { return new URLSearchParams(location.search).get('d') === '1'; } catch (e) { return false; } })();
if (DELIV) document.documentElement.classList.add('deliv');
// telas de uso real (link direto de TV, cozinha, garçom ou QR da mesa): sem a barra da demo
const KIOSK = (() => { try { const q = new URLSearchParams(location.search); if (q.get('demo') === '1') return false; return q.has('m') || q.get('d') === '1' || ['#tv', '#cozinha', '#garcom', '#cliente', '#admin', '#rastreio', '#motoboys'].includes(location.hash); } catch (e) { return false; } })();
if (KIOSK) { document.documentElement.classList.add('kiosk'); addEventListener('dblclick', () => { try { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { }); } catch (e) { } }); }
try { document.addEventListener('DOMContentLoaded', () => { const i = document.querySelector('.mesa i'); if (i) i.textContent = MESA_N; }); const i0 = document.querySelector('.mesa i'); if (i0) i0.textContent = MESA_N; } catch (e) { }
const TEAM = { sushi: ['Rafael', 'Diego'], chapa: ['Marcos', 'Ana'], forno: ['Joana', 'Paulo'], balcao: ['Bia'] };
const STC = { sushi: '#e0333b', chapa: '#f08c1a', forno: '#2fa463', balcao: '#3b7be0' };
const LOCK = (() => { try { const v = new URLSearchParams(location.search).get('st'); return ['sushi', 'chapa', 'forno', 'balcao', 'ksushi'].includes(v) ? v : null; } catch (e) { return null; } })();
const STF = { sushi: 'sushiman', chapa: 'hots e quentes', forno: 'massas e pizzas', balcao: 'bar' };
const HIST = (() => { const prof = { Rafael: [17, 11, 3], Marcos: [11, 14, 5], Ana: [9, 12, 3], Joana: [14, 16, 4], Bia: [8, 4, 1.5] }; let sd = 42; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647; const o = {}; for (const k in prof) { const [n, m, d] = prof[k]; o[k] = Array.from({ length: n }, () => Math.max(2, Math.round((m + (r() + r() + r() - 1.5) * d * .9) * 10) / 10)); } return o; })();
const MODES = [
  { id: 'escolha', t: 'Cliente escolhe', d: 'Paga agora pelo celular ou deixa na conta e paga no fim.' },
  { id: 'agora', t: 'A · Paga na hora', d: 'O pedido só entra na cozinha depois de pago (Pix ou cartão).' },
  { id: 'fim', t: 'B · Pede agora, paga no fim', d: 'Vai tudo pra conta da mesa; fecha pelo celular ou com o garçom.' },
  { id: 'cardapio', t: 'C · Só cardápio', d: 'Cardápio digital + TV. O garçom continua anotando.' },
];
const D3 = { pizza: ['Pizza', 'Ø 35 cm na grande'], barca: ['Barca de 72 peças', 'cerca de 60 cm de comprimento'], teppan: ['Chapa para duas pessoas', 'cerca de 45 cm, com missoshiro'], temaki: ['Temaki', 'cerca de 14 cm'], hot: ['Hot', 'travessa com 20 peças'] };

// ---------- itens ----------
const ITEMS = {};
for (const hk of ['sushi', 'massas']) MENU[hk].cats.forEach(c => c.itens.forEach((it, i) => { it.id = hk + '-' + c.id + '-' + i; it.house = hk; it.st = it.st || c.st; it.pizza = !!c.pizza; ITEMS[it.id] = it; }));
const fromP = it => it.p ?? (it.v ? Math.min(...it.v.map(v => v[1])) : it.m);

// ---------- estado ----------
const S = { prn: { sushi: 'Caixa', chapa: 'Caixa', forno: 'Cozinha das massas', balcao: 'Caixa' }, cname: '', wnames: {}, ctx: 'cliente', gm: null, wcart: [], waiter: 'Carlos', pq: '', ph: 'sushi', cook: { sushi: 'Rafael', chapa: 'Marcos', forno: 'Joana', balcao: 'Bia' }, meta: { sushi: 12, chapa: 15, forno: 18, balcao: 6 }, goal: 85, bonus: 50, house: 'sushi', q: '', mode: 'escolha', cart: [], orders: [], calls: [], fb: [], products: [], mine: [], stf: 'all', auto: true, counter: 46, peers: 1 };
try { const m = localStorage.getItem('rei-mode'); if (m) S.mode = m; S.cname = localStorage.getItem('rei-nome') || ''; S.dPre = JSON.parse(localStorage.getItem('rei-dpre') || 'null'); } catch (e) { }
function seed() {
  const T = now(), m = 60000;
  const it = (n, st, q = 1, opt = '') => ({ n, st, q, opt });
  S.orders = [
    { id: 's39', code: 39, where: 'Mesa 3', nome: 'Paula', items: [it('Combinado 20 peças', 'sushi')], st: { sushi: 'ok' }, t0: T - 19 * m, readyAt: T - 2 * m, paid: true, total: 53.9, u: 1 },
    { id: 's40', code: 40, where: 'Mesa 8', nome: 'Roberto', items: [it('Pizza Calabresa', 'forno', 1, 'Grande 35 cm'), it('Spaghetti à Bolonhesa', 'forno', 1, '2 pessoas')], st: { forno: 'ok' }, t0: T - 24 * m, readyAt: T - 1 * m, paid: false, total: 103.8, u: 1 },
    { id: 's41', code: 41, where: 'Mesa 2', nome: 'Ana', items: [it('Combinado do Rei', 'sushi', 1, 'Tradicional'), it('Yakissoba Clássico Chinês', 'chapa')], st: { sushi: 'ok', chapa: 'f' }, ini: { sushi: T - 13 * m, chapa: T - 5 * m }, fim: { sushi: T - 2 * m }, who: { sushi: 'Rafael', chapa: 'Marcos' }, t0: T - 14 * m, paid: true, total: 183.8, u: 1, due: { chapa: T + 40000 } },
    { id: 's42', code: 42, where: 'iFood · motoboy', nome: 'Pedro', items: [it('Pizza Pepperoni', 'forno', 1, 'Grande 35 cm · borda cheddar'), it('Temaki Tradicional', 'sushi', 2, 'Salmão')], st: { forno: 'f', sushi: 'p' }, ini: { forno: T - 6 * m }, who: { forno: 'Joana' }, t0: T - 9 * m, paid: true, total: 152.6, u: 1, due: { sushi: T + 25000, forno: T + 70000 } },
    { id: 's43', code: 43, where: 'Mesa 11', nome: 'Júnior', items: [it('Teppan de Filé Mignon', 'chapa')], st: { chapa: 'p' }, t0: T - 6 * m, paid: false, total: 119.9, u: 1, due: { chapa: T + 95000 } },
    { id: 's44', code: 44, where: 'Retirada no balcão', nome: 'Fernanda', items: [it('Combinado 30 peças', 'sushi'), it('Hot', 'chapa', 2)], st: { sushi: 'p', chapa: 'p' }, t0: T - 23 * m, paid: true, total: 93.7, u: 1 },
    { id: 's45', code: 45, where: 'Mesa 4', nome: 'Camila', items: [it('Executivo Frango Xadrez', 'chapa'), it('Temaki Especial', 'sushi'), it('Taça da Felicidade', 'balcao')], st: { chapa: 'p', sushi: 'p', balcao: 'ok' }, ini: { balcao: T - 3 * m }, fim: { balcao: T - 1 * m }, who: { balcao: 'Bia' }, t0: T - 3 * m, paid: false, total: 95.7, u: 1, due: { sushi: T + 50000, chapa: T + 80000 } },
  ];
  S.calls = [{ id: 'c1', where: 'Mesa 9', t: T - 2 * m, why: 'Chamou o garçom' }];
}
seed();

// ---------- sincronização entre telas (quando disponível) ----------
let room = null, sample = null, sampleImg = false, pushT;
function snapshot() { return { orders: S.orders, calls: S.calls, fb: S.fb, products: S.products, counter: S.counter, menu: S.menu, msgs: S.msgs }; }
function push() { sounds(); if (!room) return; clearTimeout(pushT); pushT = setTimeout(() => { try { room.emit('state', snapshot()); } catch (e) { } }, 250); }
function merge(d) {
  if (!d || typeof d !== 'object') return;
  const mg = (key, arr, ver) => { if (!Array.isArray(arr)) return; const map = new Map(S[key].map(x => [x.id, x])); for (const x of arr) { if (!x || typeof x.id !== 'string') continue; const cur = map.get(x.id); if (!cur || (ver(x) > ver(cur))) map.set(x.id, x); } S[key] = [...map.values()]; };
  mg('orders', d.orders, x => +x.u || 0); mg('calls', d.calls, x => (x.done ? 1 : 0)); mg('fb', d.fb, () => 0); mg('products', d.products, x => +x.u || 0);
  if (Array.isArray(d.msgs) && d.msgs.length) mg('msgs', d.msgs, x => +x.u || 0);
  if (Array.isArray(d.menu) && d.menu.length) { mg('menu', d.menu, x => +x.u || 0); applyMenu(S.menu); S.dirtyMenu = true; }
  if (+d.counter > S.counter) S.counter = +d.counter;
  sounds();
  if (Array.isArray(d.products) && d.products.length) S.dirtyMenu = true;
  render();
}
(async () => {
  if (!window.claude || !claude.use) return;
  claude.use('room').then(r => {
    if (!r) return; room = r;
    try { r.on('state', (d) => merge(d && d.data !== undefined ? d.data : d)); r.on('hello', () => push()); r.onPeers(p => { S.peers = Math.max(1, (p || []).length); paintPeers(); }); r.emit('hello', {}); } catch (e) { }
  }).catch(() => { });
  claude.use('sample').then(async s => { if (!s) return; sample = s; try { sampleImg = !!(await s.limits()).images; } catch (e) { sampleImg = false; } if (S.view === 'cozinha') render(); }).catch(() => { });
})();
// sincronização pelo site (fora do Claude): celular, tablet, TV e garçom na mesma sala
(() => {
  if (window.claude && claude.use) return;
  if (!/^https?:$/.test(location.protocol)) return;
  const URLS = '/api/demo-sync/reidosushi';
  let v = 0, busy = false, first = true;
  const post = body => fetch(URLS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { });
  try { if (new URLSearchParams(location.search).get('zerar') === '1') post({ reset: true }); } catch (e) { }
  room = { emit: (t, d) => { if (t === 'state') post({ state: d }); } };
  const poll = async () => {
    if (busy) return; busy = true;
    try {
      const r = await fetch(URLS + '?v=' + v, { cache: 'no-store' });
      const j = await r.json();
      if (first) {
        first = false;
        if (j && j.state) { S.orders = []; S.calls = []; S.fb = []; S.counter = 0; for (const c of j.state.calls || []) if (c && c.id) seenCall.add(c.id); for (const o of j.state.orders || []) if (o && o.id) { seenNew.add(o.id); if (o.readyAt) seenReady.add(o.id); } }
        else push();
      }
      if (j && j.state && j.v > v) { v = j.v; merge(j.state); }
      else if (j && j.v === 0 && v > 0) { v = 0; push(); }
    } catch (e) { }
    busy = false;
  };
  poll(); setInterval(poll, 1500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
})();
function paintPeers() { const b = $('#bar .brand'); if (!b) return; b.innerHTML = `<b>Demo FicouPronto</b>${S.peers > 1 ? `<span style="color:#13824a">● ${S.peers} telas ao vivo</span>` : 'Rei do Sushi &amp; Massas do Rei'}`; }

// ---------- avisos sonoros ----------
let AC = null; S.sound = true;
function ac() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } } if (AC && AC.state === 'suspended') AC.resume().catch(() => { }); return AC; }
addEventListener('pointerdown', ac, true);
function tone(seq) { const c = ac(); if (!c || !S.sound || c.state !== 'running') return; let t = c.currentTime + .02; for (const [f, d, ty] of seq) { const o = c.createOscillator(), g = c.createGain(); o.type = ty || 'sine'; o.frequency.value = f; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.35, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + .05); t += d * .75; } }
const SND = { novo: [[988, .16, 'square'], [988, .16, 'square'], [1319, .3, 'triangle']], pronto: [[659, .22], [784, .22], [1047, .5]] };
const seenNew = new Set(), seenReady = new Set();
S.orders.forEach(o => { seenNew.add(o.id); if (o.readyAt) seenReady.add(o.id); });
const seenCall = new Set(S.calls.map(c => c.id));
function sounds() {
  let nNew = 0, nReady = 0, nCall = 0;
  for (const c of S.calls) { if (c && !c.done && !seenCall.has(c.id)) { seenCall.add(c.id); nCall++; } }
  if (nCall && S.view !== 'cliente') { tone(SND.novo); try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 400]); } catch (e) { } const c = S.calls[S.calls.length - 1]; flashBar('Mesa chamando'); if (c) setTimeout(() => toast(`${c.where}: ${c.why}`), 300); }
  for (const o of S.orders) { if (!seenNew.has(o.id)) { seenNew.add(o.id); nNew++; } if (o.readyAt && !seenReady.has(o.id)) { seenReady.add(o.id); nReady++; } }
  if (nReady) { tone(SND.pronto); flashBar('Pedido pronto'); } else if (nNew) { tone(SND.novo); flashBar('Pedido novo na cozinha'); }
  if (nNew && S.view !== 'cliente') { const o = S.orders[S.orders.length - 1]; const ps = Object.keys(o.st).filter(k => S.prn[k] !== 'Sem impressora').map(k => STN[k] + ' → ' + S.prn[k]); if (ps.length) setTimeout(() => toast(`Comandas do #${o.code} impressas: ${ps.join(' · ')}`), 900); }
}
function flashBar(t) { const b = $('#sndb'); if (!b) return; b.classList.add('ring'); b.title = t; setTimeout(() => b.classList.remove('ring'), 1600); }
function paintSnd() { const b = $('#sndb'); if (b) { b.classList.toggle('off', !S.sound); b.lastElementChild.textContent = S.sound ? 'Som ligado' : 'Som desligado'; } }
// ---------- início e fim por estação ----------
function startSt(o, k) { o.st[k] = 'f'; o.ini = { ...(o.ini || {}), [k]: now() }; o.who = { ...(o.who || {}), [k]: S.cook[k] }; o.u = now(); }
function finishSt(o, k, simMin) { const T = now(); o.st[k] = 'ok'; o.ini = o.ini || {}; o.who = o.who || {}; if (!o.ini[k]) o.ini[k] = o.t0; if (simMin) o.ini[k] = T - simMin * 60000; if (!o.who[k]) o.who[k] = S.cook[k]; o.fim = { ...(o.fim || {}), [k]: T }; o.u = T; if (Object.values(o.st).every(v => v === 'ok')) o.readyAt = T; }
const stTxt = v => v === 'ok' ? 'pronto' : v === 'f' ? 'preparando' : 'na fila';
// ---------- utilidades ----------
function toast(t) { document.querySelectorAll('.toast').forEach(x => x.remove()); const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3600); }
window.toast = toast;
function qr(seed = 7, n = 25) {
  let s = seed * 9301 + 49297; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; let p = '';
  const fin = (x, y) => { p += `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const inF = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9); if (!inF && r() > .52) p += `M${x} ${y}h1v1h-1z`; }
  fin(0, 0); fin(n - 7, 0); fin(0, n - 7);
  return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" aria-label="QR code de exemplo"><path fill-rule="evenodd" fill="#111" d="${p}"/></svg>`;
}
function sheet(html, cls = '') { closeSheet(); $('#layer').insertAdjacentHTML('beforeend', `<div class="scrim" id="scrim"><div class="sheet ${cls}" role="dialog" aria-modal="true"><button class="x" data-act="close" aria-label="Fechar">×</button>${html}</div></div>`); return $('#scrim .sheet'); }
function closeSheet() { const s = $('#scrim'); if (s) s.remove(); clearTimeout(payT); }
const img = (k, cls = '') => k ? `<img class="${cls}" src="${k.startsWith('data:') || k.startsWith('blob:') ? k : 'img/' + k + '.jpg'}" alt="" loading="lazy">` : '';

// ---------- CLIENTE ----------
function wineCat() { return S.products.length ? { id: 'vinh', nome: 'Carta de vinhos', st: 'balcao', itens: S.products.map(p => ({ id: p.id, n: p.nome, d: [p.tipo, p.uva, [p.pais, p.regiao].filter(Boolean).join(' · '), p.safra].filter(Boolean).join(' · ') + (p.descricao ? '. ' + p.descricao : ''), p: +p.preco || 0, v: +p.taca ? [['Garrafa', +p.preco], ['Taça', +p.taca]] : null, img: p.img, st: 'balcao', house: S.house, wine: p })) } : null; }
function cats() { const fc = S.flow && S.flow.cat; const cs = fc === 'pizza' ? MENU.massas.cats.filter(x => x.pizza) : fc === 'massa' ? MENU.massas.cats.filter(x => !x.pizza) : fc === 'sushi' ? MENU.sushi.cats.slice() : fc === 'all' ? [...MENU.sushi.cats, ...MENU.massas.cats] : MENU[S.house].cats.slice(); if (fc === 'pizza' || fc === 'massa') return cs; const w = wineCat(); if (w) { w.itens.forEach(i => ITEMS[i.id] = i); cs.splice(cs.length - 1, 0, w); } return cs; }
function renderHouses() {
  $('#houses').innerHTML = ['sushi', 'massas'].map(h => `<button class="house ${S.house === h ? 'on' : ''}" data-act="house" data-h="${h}"><img src="${MENU[h].logo}" alt=""><span><b>${MENU[h].nome}</b><small>${h === 'sushi' ? 'Japonês e chinês' : 'Massas e pizzas'}</small></span></button>`).join('');
  document.documentElement.style.setProperty('--acc', '#d7262e');
}
function renderModes() {
  $('#modes').innerHTML = MODES.map(m => `<button class="mode ${S.mode === m.id ? 'on' : ''}" data-act="mode" data-m="${m.id}"><b>${m.t}</b><span>${m.d}</span></button>`).join('');
  $('#modesM').innerHTML = MODES.map(m => `<button class="${S.mode === m.id ? 'on' : ''}" data-act="mode" data-m="${m.id}">${m.t}</button>`).join('');
}
function itemRow(it) {
  const tags = [it.off && '<span class="bd esg">Esgotado hoje</span>', it.top && '<span class="bd top">Mais pedido</span>', it.dest && '<span class="bd destaque">Destaque</span>', (it.tag === 'novo' || it.novo) && '<span class="bd novo">Novo</span>', it.tag === 'veg' && '<span class="bd veg">Vegetariano</span>', it.tag === 'premium' && '<span class="bd premium">Premium</span>', it.tag === 'destaque' && '<span class="bd destaque">Destaque</span>', it.m3d && '<span class="bd d3">Ver em 3D</span>'].filter(Boolean).join('');
  const pr = it.pizza ? `<span class="tagp money"><small>M</small> ${brl(it.m)} · <small>G</small> ${brl(it.g)}</span>` : `<span class="tagp money">${it.v ? '<small>a partir de</small> ' : ''}${brl(fromP(it))}</span>`;
  const th = it.pizza && !it.img && !/creme de leite/i.test(it.d) ? `<div class="thumb pzt">${miniPizza(descToppings(it.d))}</div>` : it.img ? `<div class="thumb">${img(it.img)}${it.m3d ? '<span class="d3m">3D</span>' : ''}</div>` : `<div class="thumb"><div class="ph">${esc(it.n[0])}</div>${it.m3d ? '<span class="d3m">3D</span>' : ''}</div>`;
  return `<button class="item ${it.off ? 'off' : ''}" data-act="item" data-id="${esc(it.id)}"><div><div class="t">${esc(it.n)}</div><div class="d">${esc(it.d)}</div><div class="p">${pr}${tags}</div></div>${th}</button>`;
}
function renderMenu() {
  const q = S.q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let cs = cats();
  if (q) { const all = ['sushi', 'massas'].flatMap(h => (h === S.house ? cs : MENU[h].cats)); cs = all.map(c => ({ ...c, itens: vis(c).filter(i => norm(i.n + ' ' + i.d).includes(q)) })).filter(c => c.itens.length); } else cs = cs.map(c => ({ ...c, itens: vis(c) }));
  $('#chips').innerHTML = cs.map(c => `<button data-act="chip" data-c="${c.id}">${esc(c.nome)}</button>`).join('');
  $('#menu').innerHTML = cs.length ? cs.map(c => `<section class="cat" id="cat-${c.id}"><h2 class="h">${esc(c.nome)}</h2>${c.id === 'tema' ? '<div class="hint">Hot adiciona R$ 3,00 por unidade.</div>' : ''}${c.pizza ? '<div class="hint">Média 25 cm · Grande 35 cm</div>' : ''}${c.itens.map(itemRow).join('')}</section>`).join('') : `<div class="empty">Nada encontrado para “${esc(S.q)}”.</div>`;
  spy();
}
let spyObs;
function spy() {
  if (spyObs) spyObs.disconnect();
  const root = matchMedia('(min-width:960px)').matches ? $('#phone') : null;
  spyObs = new IntersectionObserver(es => { es.forEach(e => { if (e.isIntersecting) { const id = e.target.id.slice(4); document.querySelectorAll('#chips button').forEach(b => { const on = b.dataset.c === id; b.classList.toggle('on', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'center' }); }); } }); }, { root, rootMargin: '-30% 0px -65% 0px' });
  document.querySelectorAll('.cat').forEach(s => spyObs.observe(s));
}
function renderCart() {
  const n = S.cart.reduce((a, c) => a + c.q, 0), t = S.cart.reduce((a, c) => a + c.q * c.unit, 0);
  $('#cartbar').classList.toggle('hide', !n || S.mode === 'cardapio');
  $('#cartN').textContent = n; $('#cartT').textContent = brl(t);
  $('#cartL').textContent = 'Ver pedido';
  const mine = S.orders.filter(o => S.mine.includes(o.id)).sort((a, b) => b.t0 - a.t0)[0];
  $('#trackSlot').innerHTML = mine ? (() => { const st = Object.keys(mine.st); const ok = st.filter(k => mine.st[k] === 'ok').length; return `<button class="track" data-act="track" data-id="${mine.id}"><span class="code">#${mine.code}</span><span class="st"><b>${mine.readyAt ? 'Pronto! Já está saindo para a mesa' : 'Em preparo · pronto em ' + etaTxt(mine)}</b><br>${st.map(k => STN[k] + (mine.st[k] === 'ok' ? ' ✓' : mine.st[k] === 'f' ? ' (preparando)' : ' (na fila)')).join(' · ')}</span><span style="margin-left:auto;color:var(--mute);font-size:13px">${ok}/${st.length}</span></button>`; })() : '';
  $('#btnConta').classList.toggle('hide', S.mode === 'cardapio');
}
const D3LIST = [['barca', 'Combinado da Barca', 'Barca de 72 peças · ~60 cm', 'barca'], ['teppan', 'Teppan de Filé Mignon', 'Chapa para 2 · ~45 cm', 'file-mignon'], ['pizza', 'Pizza grande', 'Ø 35 cm', 'pizza-trad'], ['temaki', 'Temaki', '~14 cm', 'temaki-trad'], ['hot', 'Combinado Hot', '20 peças', 'comb-hot']];
function renderD3() { const d = $('#d3s'); if (!d || d.children.length) return; d.innerHTML = `<div class="xs"><button data-act="reels"><i>▶</i><b>Reels dos pratos</b><small>deslize e escolha</small></button><button data-act="pizza"><i>🍕</i><b>Monte sua pizza</b><small>ou peça pronta</small></button><button data-act="massa"><i>🍝</i><b>Monte sua massa</b><small>veja no prato</small></button></div><h4>Veja no tamanho real <span>3D em cima da mesa</span></h4><div class="d3r">${D3LIST.map(([k, t, sub, im]) => `<button class="d3c" data-act="ar3" data-k="${k}" data-t="${t}" data-s="${sub}"><img src="img/${im}.jpg" alt=""><b>${t}</b><span>Ver em 3D</span></button>`).join('')}</div>`; }
function renderCliente() { renderHouses(); renderModes(); renderMenu(); renderCart(); }

// folha do item
let cur = null;
function openItem(id) {
  const it = ITEMS[id]; if (!it) return;
  if (it.off || it.del) { toast(it.n + ': esgotado hoje'); return; }
  if (it.monte) { closeReels(); openMassa(Math.max(0, EXECS().indexOf(it))); return; }
  cur = { it, q: 1 };
  const g = [];
  if (it.v) g.push(`<div class="grp"><h4>Escolha uma opção <small>obrigatório</small></h4>${it.v.map((v, i) => `<label class="opt"><input type="radio" name="v" value="${i}" ${i ? '' : 'checked'}><span class="l">${esc(v[0])}</span><span class="r money">${brl(v[1])}</span></label>`).join('')}</div>`);
  if (it.pizza) {
    g.push(`<button type="button" class="pzfrom" data-act="pzfrom" data-f="${esc(it.n)}"><b>Meio a meio ou mudar ingredientes?</b><span>Abrir o montador com ${esc(it.n)}</span></button>`);
    g.push(`<div class="grp"><h4>Tamanho</h4><div class="grid2"><label class="opt"><input type="radio" name="size" value="m"><span class="l">Média · 25 cm</span></label><label class="opt"><input type="radio" name="size" value="g" checked><span class="l">Grande · 35 cm</span></label></div></div>`);
    g.push(`<div class="grp"><h4>Borda recheada <small>opcional</small></h4>${BORDAS.map((b, i) => `<label class="opt"><input type="radio" name="borda" value="${i}" ${i ? '' : 'checked'}><span class="l">${b[0]}</span><span class="r money">${b[1] ? '+ ' + brl(b[1]) : ''}</span></label>`).join('')}</div>`);
  }
  if (it.hot) g.push(`<div class="grp"><label class="opt"><input type="checkbox" name="hot"><span class="l">Fazer hot (empanado)</span><span class="r money">+ R$ 3,00</span></label></div>`);
  if (it.monte) {
    g.push(`<div class="grp"><h4>Massa</h4><div class="grid2">${MASSAS.map((m, i) => `<label class="opt"><input type="radio" name="massa" value="${i}" ${i ? '' : 'checked'}><span class="l">${m}</span></label>`).join('')}</div></div>`);
    const nm = it.monte >= 8 ? 2 : 1;
    g.push(`<div class="grp"><h4>Molho <small>${nm === 2 ? 'até 2' : '1'}</small></h4><div class="grid2">${MOLHOS.map((m, i) => `<label class="opt"><input type="${nm === 2 ? 'checkbox' : 'radio'}" name="molho" value="${i}" ${i ? '' : 'checked'}><span class="l">${m}</span></label>`).join('')}</div></div>`);
    g.push(`<div class="grp"><h4>Ingredientes <small id="ingc">0 de ${it.monte}</small></h4><div class="grid2">${INGREDIENTES.map((m, i) => `<label class="opt"><input type="checkbox" name="ingr" value="${i}"><span class="l">${m}</span></label>`).join('')}</div></div>`);
  }
  const d3 = it.m3d ? `<button class="btn3d" data-act="3d"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#1d64a8" stroke-width="1.6"><path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="m3 7 9 5 9-5M12 12v10"/></svg><span><b>Ver na minha mesa em 3D</b><span>${esc(D3[it.m3d][0])} no tamanho real, em cima da mesa</span></span></button>` : '';
  const wine = it.wine && it.wine.harmoniza ? `<div class="note">Harmoniza com: ${esc(it.wine.harmoniza)}</div>` : '';
  const buy = S.mode === 'cardapio' && S.ctx !== 'garcom'
    ? `<div class="note">Neste modo o cliente só consulta. Para pedir, chama o garçom.</div><div class="addrow"><button class="cta gold" data-act="garcom"><span>Chamar garçom</span><span>${MESA}</span></button></div>`
    : `<div class="grp"><h4>Alguma observação?</h4><textarea name="obs" placeholder="Ex.: sem cebolinha, molho à parte"></textarea></div>
       <div class="addrow"><div class="qty"><button type="button" data-act="q-" aria-label="Menos">−</button><span id="qv">1</span><button type="button" data-act="q+" aria-label="Mais">+</button></div><button class="cta" data-act="add" id="addb"><span>Adicionar</span><span class="money" id="addp"></span></button></div>`;
  const sh = sheet(`${it.monte ? massaBox(it) : it.img ? img(it.img, 'pic') : `<div class="pic ph">${esc(it.n[0])}</div>`}<form class="in" id="itf" onsubmit="return false"><h3>${esc(it.n)}</h3><p class="d">${esc(it.d)}</p>${wine}${d3}${g.join('')}${buy}</form>`);
  sh.querySelector('#itf').addEventListener('input', calc); sh.querySelector('#itf').addEventListener('change', calc);
  if (it.monte) { sh.querySelector('#itf').addEventListener('change', paintMassa); msLast = ''; }
  calc(); if (it.monte) paintMassa();
}
function readItem() {
  const it = cur.it, f = $('#itf'); if (!f) return null; const fd = new FormData(f);
  let unit, parts = [];
  if (it.pizza) { const sz = fd.get('size') || 'g'; unit = sz === 'm' ? it.m : it.g; parts.push(sz === 'm' ? 'Média 25 cm' : 'Grande 35 cm'); const b = BORDAS[+fd.get('borda') || 0]; if (b[1]) { unit += b[1]; parts.push('borda ' + b[0].toLowerCase()); } }
  else if (it.v) { const v = it.v[+fd.get('v') || 0]; unit = v[1]; parts.push(v[0]); }
  else unit = it.p;
  if (fd.get('hot')) { unit += 3; parts.push('hot'); }
  const hotSt = !!fd.get('hot');
  let ok = true;
  if (it.monte) { const ing = fd.getAll('ingr').map(i => INGREDIENTES[+i]); const mol = fd.getAll('molho').map(i => MOLHOS[+i]); parts.push(MASSAS[+fd.get('massa') || 0], 'molho ' + (mol.join(' + ') || '—').toLowerCase()); if (ing.length) parts.push(ing.join(', ').toLowerCase()); ok = ing.length > 0 && mol.length > 0; }
  return { unit, opt: parts.join(' · '), obs: (fd.get('obs') || '').trim(), ok, hot: hotSt };
}
function calc() {
  const it = cur.it, f = $('#itf'); if (!f) return;
  if (it.monte) { const boxes = [...f.querySelectorAll('input[name=ingr]')]; const n = boxes.filter(b => b.checked).length; boxes.forEach(b => { b.disabled = !b.checked && n >= it.monte; b.closest('.opt').classList.toggle('dis', b.disabled); }); $('#ingc').textContent = n + ' de ' + it.monte; const mb = [...f.querySelectorAll('input[name=molho][type=checkbox]')]; if (mb.length) { const k = mb.filter(b => b.checked).length; mb.forEach(b => { b.disabled = !b.checked && k >= 2; b.closest('.opt').classList.toggle('dis', b.disabled); }); } }
  const r = readItem(); if (!r || !$('#addp')) return;
  $('#qv').textContent = cur.q; $('#addp').textContent = brl(r.unit * cur.q);
  $('#addb').disabled = !r.ok; $('#addb').firstElementChild.textContent = r.ok ? 'Adicionar' : 'Escolha os ingredientes';
}
function addItem() {
  const r = readItem(); if (!r || !r.ok) return; const it = cur.it;
  const name = it.pizza ? 'Pizza ' + it.n : it.n;
  const C = S.ctx === 'garcom' ? S.wcart : S.cart;
  const same = C.find(c => c.key === it.id && c.opt === r.opt && c.obs === r.obs);
  if (same) same.q += cur.q; else C.push({ uid: uid(), key: it.id, n: name, opt: r.opt, unit: r.unit, q: cur.q, st: r.hot ? 'chapa' : it.st, obs: r.obs });
  closeSheet(); toast(`${cur.q}× ${name} ${S.ctx === 'garcom' ? 'na Mesa ' + S.gm : 'no pedido'}`);
  if (S.ctx === 'garcom') { renderGarcom(); openPicker(); } else renderCart();
}
function open3D() {
  const it = cur.it; const r = readItem(); let f = 1, sub = D3[it.m3d][1];
  if (it.pizza) { const m = r && r.opt.startsWith('Média'); f = m ? 25 / 35 : 1; sub = m ? 'Pizza média · Ø 25 cm' : 'Pizza grande · Ø 35 cm'; }
  openAR(it.m3d, it.pizza ? 'Pizza ' + it.n : it.n, sub, f);
}

// carrinho
function openCart() {
  if (DELIV) { openCheckout(); return; }
  const t = S.cart.reduce((a, c) => a + c.q * c.unit, 0);
  const lines = S.cart.map(c => `<div class="line"><div class="t">${esc(c.n)}<small>${esc(c.opt)}${c.obs ? ' · “' + esc(c.obs) + '”' : ''}</small><small class="money">${brl(c.unit)}</small></div><div class="qty"><button data-act="cq" data-u="${c.uid}" data-d="-1" aria-label="Menos">−</button><span>${c.q}</span><button data-act="cq" data-u="${c.uid}" data-d="1" aria-label="Mais">+</button></div></div>`).join('');
  let act = '';
  if (S.mode === 'escolha') act = `<div class="addrow" style="flex-direction:column;align-items:stretch"><button class="cta gold" data-act="paynow"><span>Pagar agora pelo celular</span><span class="money">${brl(t)}</span></button><button class="cta" data-act="send" style="background:var(--s2);color:var(--ink);border:1px solid var(--line)"><span>Enviar e pagar no fim</span><span style="font-size:13px;color:var(--mute)">vai pra conta da mesa</span></button></div><p class="d" style="margin-top:10px">Pix ou cartão no próprio celular, ou deixa na conta e paga quando terminar. Você escolhe.</p>`;
  if (S.mode === 'agora') act = `<div class="addrow"><button class="cta gold" data-act="paynow"><span>Pagar e enviar pra cozinha</span><span class="money">${brl(t)}</span></button></div><p class="d" style="margin-top:10px">O pedido entra na cozinha assim que o pagamento for aprovado.</p>`;
  if (S.mode === 'fim') act = `<div class="addrow"><button class="cta" data-act="send"><span>Enviar pra cozinha</span><span class="money">${brl(t)}</span></button></div><p class="d" style="margin-top:10px">Vai para a conta da ${MESA}. Você fecha no fim, pelo celular ou com o garçom.</p>`;
  sheet(`<div class="in"><h3 class="h" style="font-size:30px">Seu pedido</h3><p class="d">${MESA}</p><div class="field" style="margin-top:10px"><label for="cname">Seu nome <small style="color:var(--mute)">(aparece na TV: ${MESA} · nome)</small></label><input id="cname" autocomplete="given-name" maxlength="20" placeholder="Ex.: Lucas" value="${esc(S.cname)}"></div><div class="cph"><div class="adm-th" id="cphv">${S.cph ? img(S.cph) : '<span>+</span>'}</div><div><b>Sua foto na TV</b><small>Opcional · aparece ao lado do nome depois que o garçom aprovar</small></div><button class="abtn" data-act="cphoto">${S.cph ? 'Trocar' : 'Pôr foto'}</button><input type="file" id="cphf" accept="image/*" class="hide"></div><div class="nferr" id="cnerr"></div>${lines || '<p class="d">Vazio.</p>'}${S.cart.length && !hadDrink() ? upsell('Que tal uma bebida?', DRINKS()) : ''}<div class="tot big"><span>Total</span><span class="money">${brl(t)}</span></div>${S.cart.length ? act : ''}</div>`);
}
function bindCph() { const f = $('#cphf'); if (f) f.onchange = async () => { const r = f.files[0] && await shrink(f.files[0], 140); if (r) { S.cph = r.url; const v = $('#cphv'); if (v) v.innerHTML = img(r.url); } }; }
function needName() { const i = $('#cname'); if (!i) return true; const v = i.value.trim().replace(/\s+/g, ' ').slice(0, 20); if (!v) { $('#cnerr').textContent = 'Digite seu nome para chamarmos você quando ficar pronto.'; i.focus(); return false; } S.cname = v; try { localStorage.setItem('rei-nome', v); } catch (e) { } return true; }
function placeOrder(paid, method) {
  const sts = [...new Set(S.cart.map(c => c.st))]; const T = now();
  const o = { id: uid(), code: ++S.counter, where: MESA, nome: S.cname, ph: S.cph || null, phSt: S.cph ? 'pend' : null, src: 'qr', items: S.cart.map(c => ({ n: c.n, opt: c.opt, q: c.q, st: c.st, obs: c.obs })), st: Object.fromEntries(sts.map(s => [s, 'p'])), t0: T, u: T, paid, method: method || '', total: S.cart.reduce((a, c) => a + c.q * c.unit, 0), lines: S.cart.map(c => ({ n: c.n, opt: c.opt, q: c.q, unit: c.unit })), due: Object.fromEntries(sts.map(s => [s, T + (18 + Math.random() * 30) * 1000])) };
  S.orders.push(o); S.mine.push(o.id); S.cart = []; push(); renderCart(); showOrder(o.id, true);
}
function showOrder(id, fresh) {
  const o = S.orders.find(x => x.id === id); if (!o) return;
  const steps = Object.keys(o.st).map(k => `<div class="step ${o.st[k] === 'ok' ? 'ok' : ''}"><span class="dot"></span><span class="l">${STN[k]}</span><span class="r">${stTxt(o.st[k])}</span></div>`).join('');
  const rev = o.readyAt && o.paid && !o.rated ? reviewBlock(o.id) : '';
  sheet(`<div class="done" id="od" data-id="${o.id}"><div class="d">${fresh ? (o.paid ? 'Pagamento aprovado · pedido enviado' : 'Pedido enviado pra cozinha') : ''}</div><div class="big">#${o.code}</div><div style="font-weight:800;font-size:18px">${esc(lbl(o))}</div><div style="font-weight:800;margin-top:4px">${o.readyAt ? 'Pronto! Já está saindo pra sua mesa' : 'Seu pedido está sendo preparado'}</div>${o.readyAt ? '' : `<div class="eta"><span>Previsão</span><b>pronto em ${etaTxt(o)}</b><small>Calculado pelo tempo real da cozinha${ahead(o) ? ' e pelos ' + ahead(o) + ' pedidos na sua frente' : ''}. Também aparece na TV.</small><small class="etad">Na demonstração a cozinha está acelerada: fica pronto em segundos.</small></div>`}<div class="steps">${steps}</div><p class="d">Acompanhe também pela TV do salão. ${o.paid ? 'Pago pelo celular.' : 'Na conta da mesa.'}</p>${!o.readyAt && (o.st.sushi || o.st.chapa) ? `<button class="watch" data-act="watch" data-id="${o.id}"><i></i><span><b>Assistir ao vivo</b><small>${o.st.sushi === 'f' || o.st.chapa === 'f' ? 'Seu pedido está na bancada agora' : 'A câmera da bancada do sushi, ao vivo'}</small></span><em>▶</em></button>` : ''}${fresh && o.paid ? nfLine() : ''}${rev}<div class="addrow"><button class="cta gold" data-act="close"><span>Voltar ao cardápio</span><span></span></button></div></div>`);
}
// conta
function openConta() {
  const os = S.orders.filter(o => o.where === MESA && S.mine.includes(o.id));
  const open = os.filter(o => !o.paid), paidO = os.filter(o => o.paid);
  const sub = open.reduce((a, o) => a + o.total, 0); const tx = Math.round(sub * 10) / 100;
  const ls = o => (o.lines || []).map(l => `<div class="line"><div class="t">${l.q}× ${esc(l.n)}<small>${esc(l.opt)}</small></div><span class="money">${brl(l.q * l.unit)}</span></div>`).join('');
  sheet(`<div class="in"><h3 class="h" style="font-size:30px">Conta da ${MESA}</h3>
    ${open.length ? open.map(ls).join('') + `<div class="tot"><span>Consumo</span><span class="money">${brl(sub)}</span></div><label class="opt" style="margin-top:6px"><input type="checkbox" id="tx" checked><span class="l">Taxa de serviço (10%) · opcional</span><span class="r money">${brl(tx)}</span></label><div class="tot big"><span>Total</span><span class="money" id="ctot">${brl(sub + tx)}</span></div>${os.some(o => o.items.some(i => isDessert(i.n))) ? '' : upsell('Antes de fechar, uma sobremesa?', DESSERTS(), 'Sai rapidinho e entra na mesma conta.')}
      <div class="addrow" style="flex-direction:column;align-items:stretch"><button class="cta gold" data-act="payconta"><span>Pagar pelo celular</span><span>Pix ou cartão</span></button><button class="cta" data-act="garcom-maq" style="background:var(--s2);color:var(--ink);border:1px solid var(--line)"><span>Chamar garçom com a maquininha</span><span></span></button></div>`
      : '<p class="d">Nenhum consumo em aberto.</p>'}
    ${paidO.length ? `<p class="d" style="margin-top:16px">Já pago pelo celular: ${paidO.map(o => '#' + o.code + ' (' + brl(o.total) + ')').join(', ')}</p>` : ''}
    ${S.mine.length ? '' : '<p class="d" style="margin-top:12px">Faça um pedido pelo cardápio para ver a conta aqui.</p>'}</div>`);
  const tx2 = $('#tx'); if (tx2) tx2.addEventListener('change', () => { $('#ctot').textContent = brl(sub + (tx2.checked ? tx : 0)); });
}
// pagamento
let payT;
// ---------- nota fiscal CPF/CNPJ ----------
const digits = x => String(x || '').replace(/\D/g, '');
function validCPF(c) { if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false; const dv = n => { let t = 0; for (let i = 0; i < n; i++) t += +c[i] * (n + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; }; return dv(9) === +c[9] && dv(10) === +c[10]; }
function validCNPJ(c) { if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false; const dv = n => { const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let t = 0; for (let i = 0; i < n; i++) t += +c[i] * w[i]; const r = t % 11; return r < 2 ? 0 : 11 - r; }; return dv(12) === +c[12] && dv(13) === +c[13]; }
function fmtDoc(d) { return d.length <= 11 ? d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2') : d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2'); }
function nfBlock() { const p = S.nfPre || {}; return `<details class="nf" ${p.doc ? 'open' : ''}><summary>Quero nota fiscal no CPF ou CNPJ</summary><div class="field"><label for="nfdoc">CPF ou CNPJ</label><input id="nfdoc" inputmode="numeric" maxlength="18" placeholder="000.000.000-00 ou 00.000.000/0000-00" value="${esc(p.doc || '')}"></div><div class="field"><label for="nfmail">E-mail para receber a nota</label><input id="nfmail" type="email" inputmode="email" placeholder="financeiro@empresa.com.br" value="${esc(p.mail || '')}"></div><div class="nferr" id="nferr"></div></details>`; }
function readNF() {
  const d = $('#nfdoc'); if (!d) return { ok: true, nf: S.nfPre || null }; const raw = digits(d.value), mail = ($('#nfmail') || {}).value || '';
  if (!raw) return { ok: true, nf: null };
  const tipo = raw.length === 11 ? 'CPF' : raw.length === 14 ? 'CNPJ' : '';
  const err = m => { const e = $('#nferr'); if (e) e.textContent = m; d.closest('details').open = true; d.focus(); return { ok: false }; };
  if (!tipo) return err('Digite um CPF (11 números) ou CNPJ (14 números).');
  if (tipo === 'CPF' ? !validCPF(raw) : !validCNPJ(raw)) return err(tipo + ' inválido. Confira os números.');
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return err('E-mail inválido.');
  return { ok: true, nf: { tipo, doc: fmtDoc(raw), mail: mail.trim() } };
}
function nfLine() { const n = S.nf; return n ? `<div class="note" style="text-align:left">Nota fiscal no ${n.tipo} ${esc(n.doc)}${n.mail ? ' enviada para ' + esc(n.mail) : ' gerada; o cliente baixa pelo link'}. Sem ir até o caixa.<br><small>Na demonstração a nota não é emitida de verdade.</small></div>` : ''; }
document.addEventListener('input', e => { if (e.target.id === 'nfdoc') { const d = digits(e.target.value).slice(0, 14); e.target.value = fmtDoc(d); const er = $('#nferr'); if (er) er.textContent = ''; } });

function pay(amount, onOk) {
  const code = '00020126580014br.gov.bcb.pix0136reidosushi-demo-' + uid() + '5204000053039865406' + amount.toFixed(2) + '5802BR5913REI DO SUSHI6009FORTALEZA';
  const sh = sheet(`<div class="in"><h3 class="h" style="font-size:30px">Pagamento</h3><div class="tot big"><span>Total</span><span class="money">${brl(amount)}</span></div>
    ${nfBlock()}
    <div class="tabs"><button class="on" data-pt="pix">Pix</button><button data-pt="card">Cartão</button></div>
    <div id="ppix" class="pix">${qr(Math.floor(amount * 100))}<div class="copy"><code>${esc(code)}</code><button class="pill" data-act="copypix">Copiar</button></div><div class="wait"><span class="spin"></span>Aguardando o pagamento no app do banco…</div><button class="cta ok" data-act="payok" style="width:100%"><span>Simular pagamento aprovado</span><span></span></button><p class="d" style="font-size:12px">Demonstração: nenhum valor é cobrado.</p></div>
    <div id="pcard" class="hide"><button class="wallet" data-act="payok">Pagar com Google Pay / Apple Pay</button><div class="field"><label for="cn">Número do cartão</label><input id="cn" inputmode="numeric" placeholder="0000 0000 0000 0000"></div><div class="grid2"><div class="field"><label for="cv">Validade</label><input id="cv" placeholder="MM/AA"></div><div class="field"><label for="cc">CVV</label><input id="cc" inputmode="numeric" placeholder="123"></div></div><button class="cta gold" data-act="payok" style="width:100%"><span>Pagar</span><span class="money">${brl(amount)}</span></button><p class="d" style="font-size:12px">Demonstração: não digite um cartão real.</p></div></div>`);
  sh.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-pt]'); if (!b) return; sh.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b)); $('#ppix').classList.toggle('hide', b.dataset.pt !== 'pix'); $('#pcard').classList.toggle('hide', b.dataset.pt !== 'card'); });
  payOk = () => { const r = readNF(); if (!r.ok) return; S.nf = r.nf; clearTimeout(payT); const w = sh.querySelector('#ppix .wait'); if (w) w.innerHTML = '<span class="spin"></span>Confirmando…'; setTimeout(onOk, 700); };
  clearTimeout(payT); payT = setTimeout(() => payOk && $('#ppix') && !$('#ppix').classList.contains('hide') && !(document.querySelector('details.nf') || {}).open && payOk(), 9000);
}
let payOk = null;
function reviewBlock(oid) {
  return `<div class="grp" id="rev" data-o="${oid}" style="text-align:left;background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:14px"><h4 style="justify-content:center">Como foi hoje?</h4><div style="display:flex;justify-content:center;gap:6px">${[1, 2, 3, 4, 5].map(n => `<button data-act="star" data-n="${n}" aria-label="${n} estrelas" style="font-size:34px;color:#cfc4b4;width:46px;height:46px">★</button>`).join('')}</div><div id="revx"></div></div>`;
}
function star(n) {
  const r = $('#rev'); if (!r) return; r.querySelectorAll('[data-act=star]').forEach(b => b.style.color = +b.dataset.n <= n ? '#e8a913' : '#cfc4b4');
  const o = S.orders.find(x => x.id === r.dataset.o);
  if (n >= 4) { $('#revx').innerHTML = `<p class="d" style="text-align:center">Que bom! Deixa essa nota no Google? Leva 10 segundos e ajuda muito a casa.</p><a class="cta gold" style="text-decoration:none;margin-top:8px" href="https://www.google.com/maps/search/?api=1&query=Rei+do+Sushi" target="_blank" rel="noopener" data-act="gdone"><span>Avaliar no Google</span><span>★★★★★</span></a>`; S.fb.push({ id: uid(), n, t: now(), where: MESA, google: true, txt: '' }); if (o) o.rated = true; push(); }
  else { $('#revx').innerHTML = `<p class="d">Poxa. Conta pra gente o que aconteceu: vai direto pro dono, não sai em lugar público.</p><textarea id="revt" placeholder="Ex.: demorou para chegar o temaki"></textarea><button class="cta" data-act="revsend" data-n="${n}" style="width:100%;margin-top:8px"><span>Enviar para o dono</span><span></span></button>`; }
}

// ---------- TV ----------
function tvList() {
  const open = S.orders.filter(o => !o.readyAt).sort((a, b) => a.t0 - b.t0);
  const ready = S.orders.filter(o => o.readyAt && now() - o.readyAt < 8 * 60000).sort((a, b) => b.readyAt - a.readyAt).slice(0, 6);
  return { open, ready };
}
const CAM_VID = 'FPk6hgcVm48', CAM_T = 269;
const CAM = (() => { try { return new URLSearchParams(location.search).get('cam') === '1'; } catch (e) { return false; } })();
const camSrc = () => `https://www.youtube.com/embed/${CAM_VID}?autoplay=1&mute=1&start=${CAM_T}&controls=0&loop=1&playlist=${CAM_VID}&playsinline=1&rel=0&iv_load_policy=3&disablekb=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
// vídeo próprio (video/bancada.mp4) tem prioridade; sem ele, usa o YouTube
let CAM_MP4 = null;
try { fetch('video/bancada.mp4', { method: 'HEAD' }).then(r => { if (r.ok && /video/.test(r.headers.get('content-type') || '')) { CAM_MP4 = 'video/bancada.mp4'; document.querySelectorAll('.camv iframe').forEach(f => { f.outerHTML = camEl(f.id); }); } }).catch(() => { }); } catch (e) { }
const camEl = (id = '') => CAM_MP4 ? `<video ${id ? `id="${id}"` : ''} src="${CAM_MP4}" autoplay muted loop playsinline></video>` : `<iframe ${id ? `id="${id}"` : ''} src="${camSrc()}" title="Câmera da bancada" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" frameborder="0"></iframe>`;
const camNow = () => S.orders.filter(o => !o.readyAt && (o.st.sushi === 'f' || o.st.chapa === 'f')).sort((a, b) => ((b.ini || {}).sushi || (b.ini || {}).chapa || 0) - ((a.ini || {}).sushi || (a.ini || {}).chapa || 0))[0];
function camOverlay() {
  const o = camNow();
  return o ? `<div class="camlive"><i></i>AO VIVO · Bancada do sushi</div><div class="camord"><span>Preparando agora</span><b>#${o.code} · ${esc(lbl(o))}</b><small>${o.items.filter(i => i.st === 'sushi' || i.st === 'chapa').map(i => (i.q > 1 ? i.q + '× ' : '') + esc(i.n)).join(' · ')}${o.who ? ' · por ' + esc(o.who.sushi || o.who.chapa || '') : ''}</small></div>`
    : `<div class="camlive"><i></i>AO VIVO · Bancada do sushi</div><div class="camord idle"><span>Bancada pronta para o próximo pedido</span><b>Peça pelo QR da mesa e acompanhe aqui</b></div>`;
}
function renderTV() {
  if (CAM && !$('#tvcam')) { $('#v-tv').classList.add('withcam'); $('#v-tv').innerHTML = `<div class="tvcam"><div class="camv">${camEl('tvcam')}<div class="camov" id="camov"></div></div><div id="tvready"></div></div><div id="tvbody"></div>`; }
  const camov = $('#camov'); if (camov) camov.innerHTML = camOverlay();
  const { open, ready } = tvList();
  const card = (o, rd) => `<div class="tvo ${rd && now() - o.readyAt < 6000 ? 'fresh' : ''}"><div class="c">#${o.code}</div><div class="w">${o.ph && o.phSt === 'ok' ? `<img class="tvav" src="${o.ph}" alt="">` : ''}${esc(lbl(o))}<small>${o.items.map(i => (i.q > 1 ? i.q + '× ' : '') + esc(i.n)).join(' · ')}</small>${rd ? '' : `<div class="stc">${Object.keys(o.st).map(k => `<span class="sc ${o.st[k] === 'ok' ? 'ok' : ''}">${STN[k]}${o.st[k] === 'ok' ? ' ✓' : o.st[k] === 'f' ? ' · fazendo' : ''}</span>`).join('')}</div>`}</div><div class="tm">${rd ? 'pronto' : `<small class="tvp">previsão</small>${etaTxt(o)}`}</div></div>`;
  ($('#tvbody') || $('#v-tv')).innerHTML = `<div class="tvh"><img src="img/logo-sushi.jpg" alt=""><img src="img/logo-massas.jpg" alt=""><div><div class="h">Acompanhe seu pedido</div><div style="color:var(--mute);font-size:clamp(13px,1.1vw,18px)">Rei do Sushi &amp; Massas do Rei</div></div><span class="sp"></span><div class="clock" id="clk"></div></div>
  ${S.calls.filter(c => !c.done).length ? `<div class="tvcall">${S.calls.filter(c => !c.done).slice(-4).map(c => `<span><b>${esc(c.where)}</b> ${esc(c.why === 'Quer pagar com maquininha' ? 'quer pagar' : 'chamando o garçom')}</span>`).join('')}</div>` : ''}
  ${tvMsgs().length ? `<div class="tvmsg">${tvMsgs().map(m => `<div>${m.ph ? `<img src="${m.ph}" alt="">` : '<span>💬</span>'}<p><b>${esc(m.where)}${m.nome ? ' · ' + esc(m.nome) : ''}</b>${esc(m.txt)}</p></div>`).join('')}</div>` : ''}
  <div class="tvb"><div class="col"><h2><span class="dot"></span>Em preparo</h2><div class="tvl">${open.map(o => card(o, false)).join('') || '<div class="kempty">Nenhum pedido em preparo.</div>'}</div></div>
  <div class="col rd"><h2><span class="dot"></span>Pronto</h2><div class="tvl">${ready.map(o => card(o, true)).join('') || '<div class="kempty">—</div>'}</div></div></div>
  <div class="tvf"><b>Peça e pague pelo QR code da sua mesa. Seu número aparece aqui quando ficar pronto.</b>${qr(3)}</div>`;
  const rdc = $('#tvbody .col.rd'), tr = $('#tvready'); if (rdc && tr) tr.replaceChildren(rdc);
  clock();
}
function clock() { const c = $('#clk'); if (c) c.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }

// ---------- COZINHA + DONO ----------
function renderKitchen() {
  const open = S.orders.filter(o => !o.readyAt);
  const done = S.orders.filter(o => o.readyAt);
  const avg = done.length ? Math.round(done.reduce((a, o) => a + (o.readyAt - o.t0), 0) / done.length / 60000) : 0;
  const late = open.length ? Math.max(...open.map(o => mins(o.t0))) : 0;
  const paidApp = S.orders.filter(o => o.paid).reduce((a, o) => a + o.total, 0);
  const calls = S.calls.filter(c => !c.done);
  const goods = S.fb.filter(f => f.google).length, bads = S.fb.filter(f => !f.google);
  const sf = LOCK || S.stf; const stations = sf === 'all' ? ['sushi', 'chapa', 'forno', 'balcao'] : sf === 'ksushi' ? ['sushi', 'chapa'] : [sf];
  const col = st => {
    const ts = S.orders.filter(o => o.st[st] && (o.st[st] !== 'ok' || (o.fim && o.fim[st] && now() - o.fim[st] < 90000))).sort((a, b) => a.t0 - b.t0);
    const act = ts.filter(o => o.st[st] !== 'ok');
    return `<div class="kc stc" style="--sc:${STC[st]}"><h3><span class="kn">${KIT[st]}</span>${STN[st]} <span>${act.length}</span></h3><label class="who">Comanda sai em <select data-prn="${st}">${PRINTERS.map(x => `<option ${S.prn[st] === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label class="who">Quem está aqui <select data-cook="${st}">${TEAM[st].map(n => `<option ${S.cook[st] === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>${ts.map(o => {
      const v = o.st[st], dn = v === 'ok', fz = v === 'f';
      const prep = fz && o.ini && o.ini[st] ? (now() - o.ini[st]) / 60000 : 0, over = fz && prep > S.meta[st];
      const m = mins(o.t0); const cls = dn ? 'dn' : over || m >= 20 ? 'l' : (fz && prep > S.meta[st] * .75) || m >= 12 ? 'w' : '';
      const info = dn ? `${esc((o.who || {})[st] || '')} · ${Math.max(1, Math.round((o.fim[st] - o.ini[st]) / 60000))} min de preparo` : fz ? `${esc((o.who || {})[st] || '')} preparando há ${mmss(o.ini[st])} · meta ${S.meta[st]} min` : `na fila há ${mmss(o.t0)}`;
      return `<div class="tk ${cls}"><div class="hd"><span class="cd">#${o.code}</span><span class="ms">${esc(lbl(o))}${o.by ? ' · ' + esc(o.by) : ''}${o.paid ? ' · pago' : ''}</span><span class="tm">${mmss(o.t0)}</span></div><div class="inf ${over ? 'over' : ''}">${info}${S.prn[st] !== 'Sem impressora' ? ` · <button class="lnk sm" data-act="ticket" data-id="${o.id}" data-st="${st}">ver comanda</button>` : ''}</div><ul>${o.items.filter(i => i.st === st).map(i => `<li><b>${i.q}×</b> ${esc(i.n)}${i.opt || i.obs ? `<small>${esc(i.opt)}${i.obs ? ' · “' + esc(i.obs) + '”' : ''}</small>` : ''}</li>`).join('')}</ul>${dn ? '<button class="go" disabled>Pronto ✓</button>' : fz ? `<button class="go" data-act="fin" data-id="${o.id}" data-st="${st}">Concluir · ${STN[st]}</button>` : `<button class="go ini" data-act="ini" data-id="${o.id}" data-st="${st}">Iniciar · ${STN[st]}</button>`}</div>`;
    }).join('') || '<div class="kempty">Nada aqui agora.</div>'}</div>`;
  };
  const ai = sample && sampleImg;
  $('#v-cozinha').innerHTML = LOCK ? `<div class="klock" style="--sc:${STC[stations[0]]}"><span>Tablet da bancada</span><b>${stations.map(k => STN[k]).join(' + ')}</b><small>Este tablet mostra só os pedidos desta bancada.</small></div>` + `<div class="cols" style="--n:${stations.length}">${stations.map(col).join('')}</div>` : `<div class="kh"><h1 class="h">Cozinha<p>Cada bancada tem a sua cor e vê só o que é dela. Quando todas marcam pronto, o número acende na TV.</p></h1><label class="auto"><input type="checkbox" id="auto" ${S.auto ? 'checked' : ''}>Simular cozinha automática</label></div>
  <div class="kpis"><div class="kpi"><span>Pedidos em preparo</span><b>${open.length}</b></div><div class="kpi ${late >= 20 ? 'al' : ''}"><span>Mais atrasado</span><b>${late} min</b></div><div class="kpi"><span>Tempo médio até ficar pronto</span><b>${avg} min</b></div><div class="kpi"><span>Pago pelo celular hoje</span><b class="money">${brl(paidApp)}</b></div></div>
  <div class="etak"><b>Previsão para quem pedir agora</b>${['sushi', 'chapa', 'forno', 'balcao'].map(k => `<span>${STN[k]} <em>${etaNew(k)} min</em></span>`).join('')}</div>
  ${calls.length ? `<div class="calls">${calls.map(c => `<div class="call">${esc(c.where)} · ${esc(c.why)} · ${mins(c.t)} min<button data-act="calldone" data-id="${c.id}">Atendido</button></div>`).join('')}</div>` : ''}
  <div class="stf">${[['all', 'Tudo'], ['ksushi', 'Cozinha do sushi (2 bancadas)'], ['forno', 'Cozinha das massas'], ['balcao', 'Bar']].map(([k, t]) => `<button data-act="stf" data-s="${k}" class="${S.stf === k ? 'on' : ''}">${t}</button>`).join('')}</div>
  <div class="cols" style="--n:${stations.length > 2 ? 4 : stations.length}">${stations.map(col).join('')}</div>
  ${perfPanel()}
  <div class="cols" style="--n:2;margin-top:18px">
    <div class="kc"><h3>Previsão de pronto <span>aprende com a sua cozinha</span></h3><p class="rule">O sistema guarda o tempo de cada prato, do “Iniciar” ao “Concluir”, e usa a mediana de cada bancada (um dia ruim não estraga a conta). Para cada pedido novo, soma a fila da bancada e o prato mais demorado, ajusta para sexta e sábado à noite e mostra uma faixa no celular e na TV, sempre um pouco acima: chegar antes agrada, atrasar irrita.</p>
      <table class="pt"><thead><tr><th>Bancada</th><th>Tempo típico</th><th>Na fila agora</th><th>Pedido novo</th></tr></thead><tbody>${['sushi', 'chapa', 'forno', 'balcao'].map(k => `<tr><td><b>${STN[k]}</b></td><td class="nu">${PREP[k].toFixed(0)} min</td><td class="nu">${S.orders.filter(o => !o.readyAt && o.st[k] && o.st[k] !== 'ok').length}</td><td class="nu">${etaNew(k)} min</td></tr>`).join('')}</tbody></table>
      <p class="rule" style="font-size:12px">Nas primeiras semanas usa o tempo que o dono informa para cada prato; depois troca pelos tempos reais. Histórico de exemplo.</p></div>
    <div class="kc"><h3>Reels dos pratos <span>o que o cliente assiste e pede</span></h3><table class="pt"><thead><tr><th>Prato</th><th>Assistiram</th><th>Pediram</th><th>Conversão</th></tr></thead><tbody>${Object.entries(S.rv).sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0]).map(([n, [v, p]]) => `<tr><td><b>${esc(n)}</b></td><td class="nu">${v}</td><td class="nu">${p}</td><td class="nu">${v ? Math.round(p / v * 100) : 0}%</td></tr>`).join('')}</tbody></table><p class="rule" style="font-size:12px">O dono escolhe a ordem da vitrine: o prato de maior margem primeiro, a barca premium de âncora, e o “peça junto” logo abaixo. Números de exemplo + o que foi visto nesta demo.</p></div></div>
  <div class="cols" style="--n:2;margin-top:18px">
    <div class="kc"><h3>Avaliações <span>${goods} foram pro Google · ${bads.length} privadas</span></h3>${bads.length ? bads.map(f => `<div class="tk w"><div class="hd"><span class="ms">${esc(f.where)} · ${'★'.repeat(f.n)}</span><span class="tm">${mins(f.t)} min</span></div><p style="margin:6px 0 0">${esc(f.txt || '(sem comentário)')}</p></div>`).join('') : '<div class="kempty">Notas 4 e 5 vão direto pro Google. Notas baixas chegam só aqui, pro dono resolver antes de virar reclamação pública.</div>'}</div>
    <div class="kc" id="prod"><h3>Chegou produto novo? <span>${S.products.length} no cardápio</span></h3>
      <p style="margin:0 6px 10px;color:var(--mute);font-size:14px">Tire foto dos rótulos (pode ser vários de uma vez). ${ai ? 'O sistema lê o rótulo e preenche nome, uva, país e safra; você só põe o preço.' : 'Preencha nome e preço e publique: aparece no cardápio na hora.'}</p>
      <button class="cta gold" data-act="pfoto" style="width:100%"><span>Fotografar rótulos</span><span>${ai ? 'leitura automática' : ''}</span></button><input type="file" id="pfile" accept="image/*" multiple class="hide">
      <div id="plist" style="margin-top:12px"></div></div></div>`;
  renderDrafts();
}
// comanda térmica (80 mm)
function ticket(o, st) {
  const pad = (a, b, w = 32) => a + ' '.repeat(Math.max(1, w - a.length - b.length)) + b;
  const t = new Date(o.t0).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const its = o.items.filter(i => i.st === st);
  const lines = [st === 'forno' ? 'MASSAS DO REI' : 'REI DO SUSHI', 'COMANDA · ' + STN[st].toUpperCase(), '-'.repeat(32), pad('PEDIDO #' + o.code, t), lbl(o).toUpperCase(), o.by ? 'Garçom: ' + o.by : o.src === 'qr' ? 'Pedido pelo QR da mesa' : 'Origem: ' + o.where, '-'.repeat(32)];
  its.forEach(i => { lines.push(pad(i.q + 'x ' + i.n.toUpperCase().slice(0, 26), '')); if (i.opt) lines.push('   ' + i.opt); if (i.obs) lines.push('   OBS: ' + i.obs); });
  lines.push('-'.repeat(32), o.paid ? 'PAGO PELO CELULAR' : 'NA CONTA DA MESA', 'Impressa em: ' + S.prn[st]);
  sheet(`<div class="in"><h3 class="h" style="font-size:26px">Comanda impressa</h3><p class="d">Sai sozinha na térmica de 80 mm assim que o pedido entra. Cada estação recebe só a parte dela, mesmo sendo um pedido só.</p><pre class="tkt">${esc(lines.join('\n'))}<span class="bc">${'▌▍▎▌▋▍▌▎▍▌▋▍▌▎▌▍▋▌▍▎▌▋'.split('').join('')}</span></pre><p class="small" style="color:var(--mute);font-size:12px">No sistema da casa a impressão vai direto pra impressora da rede. Aqui é só a prévia.</p></div>`);
}
// desempenho da equipe
function perf() {
  const rows = [];
  for (const st of ['sushi', 'chapa', 'forno', 'balcao']) for (const n of TEAM[st]) {
    const ts = (HIST[n] || []).slice();
    for (const o of S.orders) if (o.fim && o.fim[st] && o.who && o.who[st] === n && o.ini && o.ini[st]) ts.push(Math.max(1, (o.fim[st] - o.ini[st]) / 60000));
    if (!ts.length && S.cook[st] !== n) continue;
    const ok = ts.filter(t => t <= S.meta[st]).length, pct = ts.length ? Math.round(ok / ts.length * 100) : 0;
    const g = S.goal / 100, need = pct >= S.goal ? 0 : Math.ceil((g * ts.length - ok) / (1 - g));
    rows.push({ n, st, q: ts.length, avg: ts.length ? ts.reduce((a, b) => a + b, 0) / ts.length : 0, pct, need, ok });
  }
  return rows;
}
function perfPanel() {
  const rows = perf(); const inMeta = rows.filter(r => r.q && r.pct >= S.goal).length;
  const inp = (k, v, w = 52) => `<input class="mi" data-cfg="${k}" value="${v}" inputmode="numeric" style="width:${w}px">`;
  return `<div class="kc perf" style="margin-top:18px"><h3>Equipe e metas de hoje <span>${inMeta} de ${rows.length} no caminho do bônus</span></h3>
  <p class="rule">Meta de preparo: até ${inp('meta.sushi', S.meta.sushi)} min no sushi à mão, ${inp('meta.chapa', S.meta.chapa)} nos hots e quentes, ${inp('meta.forno', S.meta.forno)} nas massas e ${inp('meta.balcao', S.meta.balcao)} no bar. Bônus de R$ ${inp('bonus', S.bonus, 64)} para quem fechar a noite com ${inp('goal', S.goal)}% dos pedidos dentro da meta.</p>
  <div class="scroll"><table class="pt"><thead><tr><th>Quem</th><th>Pedidos</th><th>Tempo médio</th><th>Dentro da meta</th><th>Bônus</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td><b>${esc(r.n)}</b><small>${STF[r.st]}</small></td><td class="nu">${r.q}</td><td class="nu ${r.avg > S.meta[r.st] ? 'bad' : ''}">${r.q ? r.avg.toFixed(1).replace('.', ',') + ' min' : '—'}</td><td><div class="bar"><i style="width:${r.pct}%" class="${r.pct >= S.goal ? 'ok' : ''}"></i><em style="left:${S.goal}%"></em></div><small>${r.pct}% · ${r.ok} de ${r.q}</small></td><td>${!r.q ? '<small>sem pedidos ainda</small>' : r.pct >= S.goal ? `<span class="okt">Garantido até agora · ${brl(S.bonus)}</span>` : (r.need <= 8 ? `<small>Faltam ${r.need} pedido${r.need > 1 ? 's' : ''} seguidos na meta</small>` : `<small>Abaixo da meta: ${r.pct}% de ${S.goal}%</small>`)}</td></tr>`).join('')}
  </tbody></table></div>
  <p class="rule" style="font-size:12px;margin-top:8px">O tempo conta do “Iniciar preparo” até o “Concluir”, que o próprio sushiman ou cozinheiro toca. O tempo de fila aparece separado e não pesa contra ele. Nomes e histórico da noite são de exemplo; os pedidos feitos na demo entram na conta.</p></div>`;
}
// rascunhos de produtos (vinhos)
const drafts = [];
function renderDrafts() {
  const L = $('#plist'); if (!L) return;
  const done = S.products.slice(-4).reverse().map(p => `<div class="tk"><div class="hd">${p.img ? `<img src="${p.img}" alt="" style="width:44px;height:58px;object-fit:cover;border-radius:6px">` : ''}<span class="ms" style="color:var(--ink)">${esc(p.nome)}<br><small style="color:var(--mute)">${esc([p.tipo, p.uva, p.pais].filter(Boolean).join(' · '))}</small></span><span class="tm money">${brl(+p.preco || 0)}</span></div></div>`).join('');
  L.innerHTML = drafts.map((d, i) => `<div class="tk w" data-i="${i}"><div class="hd"><img src="${d.img}" alt="" style="width:54px;height:72px;object-fit:cover;border-radius:8px"><span class="ms">${d.status === 'lendo' ? '<span class="spin" style="display:inline-block;vertical-align:middle"></span> Lendo o rótulo…' : d.status === 'erro' ? 'Não consegui ler, preencha à mão' : 'Confira e ponha o preço'}</span><button class="pill" data-act="pdel" data-i="${i}" aria-label="Descartar">Descartar</button></div>
    <div class="grid2" style="margin-top:8px">${[['nome', 'Nome do vinho'], ['tipo', 'Tipo'], ['uva', 'Uva'], ['pais', 'País'], ['regiao', 'Região'], ['safra', 'Safra'], ['preco', 'Preço garrafa (R$)'], ['taca', 'Preço taça (R$, opcional)']].map(([k, l]) => `<div class="field" style="margin:0"><label>${l}</label><input data-pf="${k}" data-i="${i}" value="${esc(d[k] || '')}" ${k === 'preco' || k === 'taca' ? 'inputmode="decimal"' : ''}></div>`).join('')}</div>
    <div class="field" style="margin-top:8px"><label>Descrição para o cardápio</label><input data-pf="descricao" data-i="${i}" value="${esc(d.descricao || '')}"></div>
    <div class="field"><label>Harmoniza com</label><input data-pf="harmoniza" data-i="${i}" value="${esc(d.harmoniza || '')}"></div>
    <button class="go" data-act="ppub" data-i="${i}" ${d.status === 'lendo' ? 'disabled' : ''}>Publicar no cardápio</button></div>`).join('') + done;
}
function shrink(file, max = 360) {
  return new Promise(ok => { const im = new Image(); im.onload = () => { const s = Math.min(1, max / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = im.width * s; c.height = im.height * s; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); c.toBlob(b => ok({ url: c.toDataURL('image/jpeg', .6), blob: b }), 'image/jpeg', .8); URL.revokeObjectURL(im.src); }; im.onerror = () => ok(null); im.src = URL.createObjectURL(file); });
}
async function readLabels(files) {
  for (const f of files) { const r = await shrink(f, 360); if (!r) continue; const big = await shrink(f, 1100); drafts.push({ img: r.url, blob: big ? big.blob : r.blob, status: sample && sampleImg ? 'lendo' : 'manual' }); }
  renderDrafts();
  if (!(sample && sampleImg)) return;
  for (const d of drafts.filter(x => x.status === 'lendo')) {
    try {
      const v = await sample.json('Você está ajudando o dono de um restaurante japonês e de massas em Fortaleza a cadastrar vinhos no cardápio digital. Leia o rótulo na foto e responda SOMENTE um objeto JSON com estas chaves (strings em português): nome (nome do vinho como aparece no rótulo), produtor, tipo (Tinto, Branco, Rosé, Espumante ou Outro), uva, pais, regiao, safra (ano ou ""), descricao (uma frase de cardápio, até 120 caracteres, sem exageros), harmoniza (um ou dois tipos de prato da casa: sushis e sashimis, temakis, pratos da chapa, carnes no teppan, pizzas, massas). Campo que não der para ler: "".', { images: [d.blob], modelTier: 'quick' });
      if (v && typeof v === 'object') for (const k of ['nome', 'produtor', 'tipo', 'uva', 'pais', 'regiao', 'safra', 'descricao', 'harmoniza']) if (typeof v[k] === 'string' || typeof v[k] === 'number') d[k] = String(v[k]).slice(0, 160);
      if (d.produtor && d.nome && !d.nome.toLowerCase().includes(d.produtor.toLowerCase())) d.nome = d.nome;
      d.status = 'ok';
    } catch (e) { d.status = 'erro'; if (e && e.code === 'not_granted') { sample = null; } if (e && e.code === 'rate_limited') { drafts.forEach(x => { if (x.status === 'lendo') x.status = 'erro'; }); renderDrafts(); break; } }
    renderDrafts();
  }
}

// ---------- PROPOSTA ----------
function calcOut() {
  const g = k => { const i = document.querySelector(`[data-calc=${k}]`); return i ? parseFloat(String(i.value).replace(',', '.')) : NaN; };
  const un = Math.max(1, g('un') || 1), mq = g('mq') || 0, vm = g('vm') || 0, vs = g('vs') || 0, kp = Math.min(mq, g('kp') || 0), fp = g('fp');
  const hoje = un * (mq * vm + vs), resto = un * kp * vm;
  const el = $('#cout'); if (!el) return;
  const row = (l, v, c = '') => `<div class="crow ${c}"><span>${l}</span><b class="money">${v}</b></div>`;
  el.innerHTML = row('Gasto hoje por mês', brl(hoje)) + row('Por ano', brl(hoje * 12)) + row('Maquininhas que ficam, por mês', brl(resto)) +
    (fp > 0 ? row('FicouPronto, por mês', brl(un * fp)) + row('Economia por mês', brl(hoje - resto - un * fp), hoje - resto - un * fp >= 0 ? 'eco' : 'neg') + row('Economia por ano', brl((hoje - resto - un * fp) * 12), 'eco') : row('Sai do custo por mês', brl(hoje - resto), 'eco') + row('Por ano', brl((hoje - resto) * 12), 'eco'));
}
function renderProposta() {
  $('#v-proposta').innerHTML = `<div class="wrap">
  <h1>Proposta para o Rei do Sushi &amp; Massas do Rei</h1>
  <p class="lead">Um cardápio só, no celular de cada mesa. O cliente pede, escolhe se paga na hora ou no fim, e acompanha o pedido numa TV do salão. A cozinha recebe tudo separado por estação, e o dono para de ser quem leva recado.</p>
  <div class="meta"><span>Por Lucas · FicouPronto</span><span>Visita em 1º de dezembro de 2026</span><span>13 mesas · 2 casas · 1 cozinha</span><span>Outras unidades na rede</span></div>
  <p><a class="cta2" href="#cliente">Testar como cliente</a><a class="cta2 l" href="#tv">Ver a TV</a><a class="cta2 l" href="#cozinha">Ver a cozinha</a><a class="cta2 l" href="#garcom">Ver o app do garçom</a></p>
  <h2>A noite no Rei do Sushi</h2>
  <p>Tudo o que o sistema faz, na ordem em que o cliente vive a noite. Toque em cada passo para ver funcionando.</p>
  <div class="noite"><div class="np"><div class="nn">1</div><div><h3>Chega e senta <span class="pl essencial">Essencial</span></h3><p>Encosta o celular na plaquinha (NFC) ou aponta para o QR. O cardápio abre já sabendo a mesa.</p><button class="cta2" data-act="xgo" data-to="cliente">Abrir o cardápio</button></div></div><div class="np"><div class="nn">2</div><div><h3>Escolhe <span class="pl completo">Completo</span></h3><p>A pergunta é uma só: sushi, pizza ou massa? Abre a lista daquele tipo, limpa e com foto. Quem quiser troca para o vídeo dos pratos, deslizando, com “peça junto”.</p><button class="cta2" data-act="xgo" data-to="reels">Ver o vídeo dos pratos</button></div></div><div class="np"><div class="nn">3</div><div><h3>Monta <span class="pl completo">Completo</span></h3><p>Se quiser, monta a pizza (meio a meio, borda) ou a massa, com o prato sempre à vista e cada ingrediente caindo nele. Quem não quer montar pede da lista num toque.</p><button class="cta2" data-act="xgo" data-to="pizza">Montar uma pizza</button></div></div><div class="np"><div class="nn">4</div><div><h3>Pede e sabe quando fica pronto <span class="pl completo">Completo</span></h3><p>“Pronto em 15–20 min” no celular e na TV, calculado pelo tempo real da cozinha. A TV mostra a bancada preparando.</p><button class="cta2" data-act="xgo" data-to="tv">Ver a TV</button></div></div><div class="np"><div class="nn">5</div><div><h3>Precisa de algo <span class="pl essencial">Essencial</span></h3><p>Chama o garçom: vibra no celular dele e aparece na TV.</p><button class="cta2" data-act="xgo" data-to="garcom">Ver o app do garçom</button></div></div><div class="np"><div class="nn">6</div><div><h3>Ficou pronto e foi embora <span class="pl essencial">Essencial</span></h3><p>Aviso no celular, conta fechada pelo garçom ou pelo celular, avaliação boa vai para o Google.</p><button class="cta2" data-act="xgo" data-to="cozinha">Ver cozinha e painel do dono</button></div></div></div>
  <div class="planos"><div><h3>Essencial · R$ 300 por unidade</h3><p>Painel do dono (cadastrar prato, esgotado do dia, mais pedido), cardápio no QR e NFC, pedido pelo celular, aviso de pronto, chamar garçom com vibração e TV, app do garçom, cozinha por bancada e TV do salão, PDV com WhatsApp e telefone, caixa, avaliações no Google, relatórios.</p></div>
  <div class="cpl"><h3>Completo · R$ 400 por unidade</h3><p>Tudo do Essencial e mais: <b>Reels dos pratos</b> (vídeo da bancada), <b>Monte sua pizza e sua massa</b> com meio a meio, <b>previsão de pronto que aprende com a cozinha</b>, câmera da bancada na TV, pratos em 3D na mesa, vinhos por foto, metas por cozinheiro, delivery (site, iFood, motoboys), fidelidade, painel da rede e relatório mensal: o que mais vende, os vídeos que viram pedido e os horários em que a cozinha atrasa.</p></div></div>


  <h2>O que eu vi numa noite de terça</h2>
  <div class="obs">
    <div><b>O dono faz tudo</b><span>De touca na cozinha, servindo mesa, fechando caixa de pizza e conferindo pedido. Toda informação passa por ele.</span></div>
    <div><b>Três cardápios diferentes</b><span>Dois do sushi, que se repetem, e um de massas e pizzas. O da minha mesa foi levado duas vezes para outra mesa.</span></div>
    <div><b>Cliente perguntando da demora</b><span>A mesa do lado reclamou. Com um sushiman só, a espera vem, mas ninguém sabe em que pé está o pedido.</span></div>
    <div><b>Duas cozinhas, três bancadas</b><span>Sushi à mão, hots e a cozinha das massas. Um pedido de mesa vira comandas separadas, e quem junta tudo na cabeça é o dono.</span></div>
  </div>

  <h2>Quanto custa o lançamento hoje</h2>
  <p>O dono contou que paga cerca de <b>R$ 90 por maquininha</b> e mais <b>R$ 200 pelo sistema</b> de lançamento. Com o garçom lançando pelo celular, esse sistema sai, e as maquininhas podem ficar só no caixa, para passar cartão.</p>
  <div class="calc" id="calc">
    <div class="cin">
      <label>Unidades<input data-calc="un" value="1" inputmode="numeric"></label>
      <label>Maquininhas por unidade hoje<input data-calc="mq" value="3" inputmode="numeric"></label>
      <label>Aluguel por maquininha (R$/mês)<input data-calc="vm" value="90" inputmode="decimal"></label>
      <label>Sistema de lançamento (R$/mês)<input data-calc="vs" value="200" inputmode="decimal"></label>
      <label>Maquininhas que continuam por unidade<input data-calc="kp" value="1" inputmode="numeric"></label>
      <label>Mensalidade FicouPronto por unidade (R$)<input data-calc="fp" value="" placeholder="combinar" inputmode="decimal"></label>
    </div>
    <div class="cout" id="cout"></div>
  </div>
  <p class="small">Valores informados de cabeça pelo dono; confirmar se são mensais e quantas maquininhas tem em cada unidade. Pagamento por Pix e cartão pelo celular tem taxa do meio de pagamento, à parte.</p>

  <h2>Uma rede, um sistema</h2>
  <p>Ele tem outras unidades. O mesmo cardápio, a mesma tela de cozinha e o mesmo app do garçom servem para todas. O dono vê num painel só quanto cada casa vendeu, o tempo de preparo de cada uma e as avaliações, e muda um preço uma vez para valer em todas. Dá para começar por esta unidade e levar para as outras depois que funcionar aqui.</p>

  <h2>Como fica</h2>
  <div class="phases">
    <div class="phase"><div class="n">1</div><div><h3>QR code na mesa + TV no salão</h3><p>Cardápio único das duas casas, com foto, busca e preço sempre certo. O cliente pede e paga pelo celular (Pix ou cartão), ou deixa na conta. O número do pedido aparece na TV quando fica pronto.</p><p class="need">Precisa de: adesivo com QR nas 13 mesas, uma TV com Wi-Fi, um celular ou tablet na cozinha.</p></div></div>
    <div class="phase"><div class="n">2</div><div><h3>Comanda na térmica e tela por bancada</h3><p>As comandas continuam saindo separadas na impressora térmica que já existe (a do sushi no caixa), agora sem ninguém digitar. Com um celular ou tablet simples em cada bancada, sushi à mão, hots e massas veem só o que é deles, com o tempo correndo. Pedido atrasando fica vermelho antes do cliente reclamar. O garçom chamado pela mesa aparece na hora.</p><p class="need">Precisa de: uma tela por estação (pode ser tablet simples).</p></div></div>
    <div class="phase"><div class="n">3</div><div><h3>Tablet em cada mesa e câmera na produção</h3><p>A mesma tela do QR, fixa na mesa. Pratos em 3D em cima da mesa para vender os combinados maiores. Câmera acompanhando a produção, sem o dono precisar entrar na cozinha.</p><p class="need">Quando a fase 1 estiver rodando.</p></div></div>
  </div>

  <h2>Como o cliente paga: a casa escolhe</h2>
  <table class="cmp stack"><thead><tr><th></th><th>Cliente escolhe</th><th>Paga na hora</th><th>Paga no fim</th></tr></thead><tbody>
    <tr><td>Como funciona</td><td data-l="Cliente escolhe">Na hora de enviar, o cliente decide: paga agora ou vai pra conta.</td><td data-l="Paga na hora">Só entra na cozinha depois de pago.</td><td data-l="Paga no fim">Tudo vai pra conta da mesa e fecha no fim.</td></tr>
    <tr><td>Maquininha rodando</td><td data-l="Cliente escolhe">Bem menos</td><td data-l="Paga na hora">Quase nunca</td><td data-l="Paga no fim">Só no fechamento, ou nenhuma se pagar no celular</td></tr>
    <tr><td>Risco de calote</td><td data-l="Cliente escolhe">Baixo</td><td data-l="Paga na hora">Zero</td><td data-l="Paga no fim">Igual ao de hoje</td></tr>
    <tr><td>Bom para</td><td data-l="Cliente escolhe">A maioria das noites</td><td data-l="Paga na hora">Área externa e movimento alto</td><td data-l="Paga no fim">Mesa grande que vai jantar com calma</td></tr>
  </tbody></table>
  <p class="small">Dá para trocar o modo a qualquer momento, até por mesa. No celular do cliente, a opção “só cardápio” também existe, se a casa quiser começar devagar.</p>

  <h2>Garçom lança pelo celular</h2>
  <p>Para o cliente que não quer usar o QR, o garçom lança pelo próprio celular: escolhe a mesa, busca o prato e envia. O pedido cai na estação certa da cozinha e aparece na TV, igual ao do QR. Na hora de fechar, ele mostra o Pix na tela ou passa o cartão na maquininha. Se o cliente quer nota no CNPJ da empresa, digita ali mesmo e a nota vai por e-mail, sem ninguém ir até o caixa. A maquininha fica só para passar cartão, sem pagar à parte o sistema de lançamento.</p>

  <h2>Nota fiscal no CPF ou CNPJ, da mesa</h2>
  <p>Na hora de pagar pelo celular, o cliente marca “quero nota”, digita o CPF ou CNPJ e o e-mail. O sistema confere se o número é válido e a nota chega no e-mail. Acaba a cena do cliente levantando, indo ao caixa e esperando para dizer o CNPJ. A emissão de verdade entra com a integração de NFC-e da casa.</p>

  <h2>Meta e bônus para a equipe</h2>
  <p>O sushiman e o cozinheiro tocam “Iniciar” e “Concluir” em cada pedido. Assim o dono sabe quanto tempo cada um leva, por estação e por pessoa, sem cronometrar ninguém. Dá para definir a meta (por exemplo, sushi em até 12 minutos) e um bônus para quem fechar a noite com a maior parte dos pedidos dentro dela. O tempo de fila aparece separado e não pesa contra quem está na bancada.</p>

  <h2>Avaliação no Google sem pedir na mesa</h2>
  <p>Depois que o cliente paga, o celular pergunta como foi. Nota 4 ou 5 vai direto para a página da casa no Google. Nota baixa chega só no painel do dono, com o comentário, para ele resolver antes de virar reclamação pública.</p>

  <h2>Produto novo no cardápio em um minuto</h2>
  <p>Chegaram os 70 vinhos? O dono tira foto dos rótulos no próprio painel, o sistema lê nome, uva, país e safra, ele confere e põe o preço. Na hora o vinho aparece na carta, com a sugestão de prato para harmonizar. Nada de reimprimir cardápio.</p>

  <h2>A plaquinha da mesa</h2>
  <div class="tent"><div class="tcard"><div class="h">Rei do Sushi</div>${qr(6)}<b>Mesa 6</b><small>Aponte a câmera, peça e pague por aqui</small></div><div><p style="color:#e9dcc6;margin-top:0">Um adesivo ou plaquinha por mesa, com o número dela. O cliente aponta a câmera do celular e o cardápio já abre sabendo de qual mesa é o pedido.</p><p style="color:#bcae97;font-size:14px">O QR desta página é ilustrativo.</p></div></div>

  <h2>Próximo passo</h2>
  <ul><li>Conferir com o dono os preços e os pratos que saíram ou entraram (montei a partir dos cardápios impressos).</li><li>Testar uma noite com o QR em parte das mesas e a TV ligada.</li><li>Combinar com o dono a meta de tempo de cada estação e se vai ter bônus.</li><li>Medir: tempo de preparo, quantas vezes o cliente pergunta do pedido e quanto foi pago pelo celular.</li></ul>
  <p class="small" style="margin-top:28px">Esta é uma demonstração. Pedidos, pagamentos e avaliações são simulados; nada é cobrado.</p>
  </div>`;
}

// ================= PLANO COMPLETO: reels, monte sua pizza/massa, previsão de pronto =================
const XN = name => Object.values(ITEMS).find(i => i.n === name);
const XSEED = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; };

// ---------- previsão de pronto ----------
const PREP = (() => { const med = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }; const o = {}; for (const st of ['sushi', 'chapa', 'forno', 'balcao']) { const all = TEAM[st].flatMap(n => HIST[n] || []); o[st] = all.length ? med(all) : 10; } return o; })();
function etaSt(o, st) {
  const T = now(), v = o.st[st], p = PREP[st];
  if (v === 'ok') return 0;
  if (v === 'f') return Math.max(1, p - (T - ((o.ini || {})[st] || T)) / 60000);
  let q = 0; for (const x of S.orders) { if (x === o || x.readyAt || !x.st[st] || x.st[st] === 'ok' || x.t0 > o.t0) continue; q += x.st[st] === 'f' ? Math.max(1, p - (T - ((x.ini || {})[st] || T)) / 60000) : p; }
  return q * .45 + p;
}
function eta(o) {
  const ks = Object.keys(o.st).filter(k => o.st[k] !== 'ok'); if (!ks.length) return null;
  let m = Math.max(...ks.map(k => etaSt(o, k))); const d = new Date(); if ((d.getDay() === 5 || d.getDay() === 6) && d.getHours() >= 19 && d.getHours() <= 22) m *= 1.15;
  const lo = Math.max(2, Math.round(m)); return [lo, lo + Math.max(3, Math.round(lo * .25))];
}
const etaTxt = o => { const e = eta(o); return e ? e[0] + '–' + e[1] + ' min' : 'pronto'; };
const ahead = o => S.orders.filter(x => x !== o && !x.readyAt && x.t0 < o.t0 && Object.keys(o.st).some(k => x.st[k] && x.st[k] !== 'ok')).length;
const etaNew = st => { const f = { st: { [st]: 'p' }, t0: now() + 1 }; const e = etaSt(f, st); const lo = Math.max(2, Math.round(e)); return lo + '–' + (lo + Math.max(3, Math.round(lo * .25))); };

// ---------- REELS dos pratos ----------
const REELS = [
  ['Combinado da Barca', 'Premium', 'Hot Especial'],
  ['Combinado do Rei', 'Campeão de vendas', 'Temaki Crock'],
  ['Combinado Hot', 'Destaque', 'Hot Especial'],
  ['Cupmaki do Rei', 'Novo', 'Hot'],
  ['Teppan de Filé Mignon', 'Destaque', 'Rolinhos'],
  ['Temaki Crock', 'Novo', 'Hot'],
  ['Poke do Rei', 'Novo', 'Hot'],
  ['Pizza do Rei', 'Premium', 'Taça da Felicidade'],
].map(([n, tag, junto]) => ({ it: XN(n), tag, junto: XN(junto) })).filter(r => r.it && (r.it.img || r.it.pizza));
S.rv = { 'Combinado da Barca': [214, 31], 'Combinado do Rei': [388, 74], 'Combinado Hot': [251, 40], 'Cupmaki do Rei': [173, 22], 'Teppan de Filé Mignon': [140, 19], 'Temaki Crock': [196, 37], 'Poke do Rei': [121, 15], 'Pizza do Rei': [167, 26] };
let rlTimer = null, rlObs = null, rlCur = 0, rlPaused = false, RL = REELS, rlCat = 'sushi';
function openReels(start = 0, cat = 'sushi') {
  closeReels(); rlCat = cat; RL = (REELS_BY[cat] || REELS).filter(r => !r.it.off && !r.it.del);
  const steam = it => ['chapa', 'forno'].includes(it.st) ? '<div class="stm"><i></i><i></i><i></i></div>' : '';
  const html = RL.map((r, i) => { const it = r.it; return `<section class="rls" data-i="${i}"><div class="rlm k${i % 4}">${it.pizza ? `<div class="rpzbg"></div><div class="rpz">${miniPizza(descToppings(it.d))}</div>` : `<img class="rbg" src="img/${it.img}.jpg" alt=""><div class="rfg"><img src="img/${it.img}.jpg" alt=""><span class="shine"></span></div>`}${steam(it)}</div><div class="rlg"></div>
    <div class="rli"><div class="rlbs"><span class="rlb">REELS DO PRATO</span><span class="rlt">${esc(r.tag)}</span></div><h3>${esc(it.n)}</h3><b class="money">${it.pizza ? '<small>grande</small> ' + brl(it.g) : (it.v ? '<small>a partir de</small> ' : '') + brl(fromP(it))}</b><p>${esc(it.d.replace(/^Molho especial de tomate, /, ''))}</p>
    <div class="rla"><button class="cta gold" data-act="rlpedir" data-id="${esc(it.id)}"><span>Pedir este</span><span>+</span></button>${r.junto ? `<button class="rlj" data-act="rlpedir" data-id="${esc(r.junto.id)}" data-junto="1">Peça junto: <b>${esc(r.junto.n)}</b> · ${brl(fromP(r.junto) || r.junto.g || 0)}</button>` : ''}</div></div>
    ${i === 0 ? '<div class="rlhint">Deslize para o próximo prato ⌄</div>' : ''}</section>`; }).join('');
  $('#layer').insertAdjacentHTML('afterbegin', `<div class="rl" id="rl" role="dialog" aria-label="Reels dos pratos"><div class="rlbar">${RL.map((_, i) => `<span><i id="rlp${i}"></i></span>`).join('')}</div><div class="rltop"><div class="rltabs"><button data-act="rllista">Lista</button><button class="on">Vídeo</button></div><span class="rlc" id="rlc">1 de ${RL.length}</span><button class="rlx" data-act="rlx" aria-label="Fechar">×</button></div><div class="rlsc" id="rlsc">${html}</div></div>`);
  const sc = $('#rlsc');
  rlObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.intersectionRatio > .6) rlShow(+e.target.dataset.i); }), { root: sc, threshold: [.6] });
  sc.querySelectorAll('.rls').forEach(s => rlObs.observe(s));
  sc.addEventListener('click', e => { if (e.target.closest('.rlm,.rlg')) { rlPaused = !rlPaused; sc.classList.toggle('paused', rlPaused); toast(rlPaused ? 'Pausado · toque de novo para continuar' : 'Continuando'); if (!rlPaused) rlShow(rlCur, true); } });
  if (start) sc.children[start].scrollIntoView(); rlShow(start);
}
function rlShow(i, resume) {
  if (i !== rlCur || !resume) { const n = RL[i].it.n; S.rv[n] = S.rv[n] || [0, 0]; if (!resume) S.rv[n][0]++; }
  rlCur = i; const c = $('#rlc'); if (c) c.textContent = (i + 1) + ' de ' + RL.length;
  RL.forEach((_, k) => { const p = $('#rlp' + k); if (p) { p.style.transition = 'none'; p.style.width = k < i ? '100%' : '0'; } });
  clearTimeout(rlTimer); if (rlPaused) return;
  requestAnimationFrame(() => requestAnimationFrame(() => { const p = $('#rlp' + i); if (p) { p.style.transition = 'width 7s linear'; p.style.width = '100%'; } }));
  rlTimer = setTimeout(() => { const sc = $('#rlsc'); if (!sc || rlPaused || $('#scrim')) return; const nx = sc.children[i + 1]; if (nx) nx.scrollIntoView({ behavior: 'smooth' }); }, 7000);
}
function closeReels() { clearTimeout(rlTimer); if (rlObs) rlObs.disconnect(); const r = $('#rl'); if (r) r.remove(); rlPaused = false; }

// ---------- MONTE SUA PIZZA ----------
const PZ_ING = [['mussarela', 'Mussarela', 4], ['calabresa', 'Calabresa', 5], ['pepperoni', 'Pepperoni', 7], ['frango', 'Frango desfiado', 5], ['bacon', 'Bacon', 6], ['carnesol', 'Carne de sol', 8], ['requeijao', 'Requeijão', 6], ['cebola', 'Cebola roxa', 2], ['tomate', 'Tomate', 3], ['azeitona', 'Azeitona', 2], ['champ', 'Champignon', 5], ['milho', 'Milho', 3], ['manjericao', 'Manjericão', 3]];
const PZ_PRICE = Object.fromEntries(PZ_ING.map(x => [x[0], x[2]])), PZ_NAME = Object.fromEntries(PZ_ING.map(x => [x[0], x[1]]));
const PZ_BASE = { m: 27.90, g: 34.90 };
const PZ_CASA = [['Mussarela', { mussarela: 2, tomate: 1, azeitona: 1 }], ['Calabresa', { mussarela: 1, calabresa: 1, cebola: 1, azeitona: 1 }], ['Pepperoni', { mussarela: 1, pepperoni: 1, azeitona: 1 }], ['Frango com requeijão', { mussarela: 1, frango: 1, requeijao: 1, milho: 1 }], ['Marguerita', { mussarela: 1, tomate: 1, manjericao: 2 }], ['Pizza do Rei', { mussarela: 1, calabresa: 1, frango: 1, carnesol: 1, bacon: 1, requeijao: 1, azeitona: 1 }]];
const PZ_N = { mussarela: 22, calabresa: 9, pepperoni: 11, frango: 16, bacon: 10, carnesol: 12, requeijao: 9, cebola: 8, tomate: 7, azeitona: 10, champ: 8, milho: 26, manjericao: 7 };
let PZ = null;
const pzHalf = () => ({ flavor: null, ing: {} });
function pzTotal() { const b = BORDAS[PZ.borda][1]; return (PZ.meio ? Math.max(halfPrice(PZ.h.a), halfPrice(PZ.h.b)) : halfPrice(PZ.h.a)) + b; }
function pzDesc() { const sz = PZ.size === 'm' ? 'Média 25 cm' : 'Grande 35 cm'; const b = BORDAS[PZ.borda]; return [sz, PZ.meio ? 'meio a meio: ½ ' + halfDesc(PZ.h.a) + ' / ½ ' + halfDesc(PZ.h.b) : halfDesc(PZ.h.a), b[1] ? 'borda ' + b[0].toLowerCase() : ''].filter(Boolean).join(' · '); }
// fotos reais (recortadas, fundo transparente): img/ing/<k>-<0..7>.webp · tamanho em unidades do SVG (pizza 240)
const PHOTO = { mussarela: 27, calabresa: 21, pepperoni: 19, frango: 21, bacon: 23, carnesol: 21, requeijao: 17, cebola: 20, tomate: 22, azeitona: 11, champ: 19, milho: 8, manjericao: 20, carnemoida: 18, camarao: 19, presunto: 17, brocolis: 20, tomateseco: 19, ervilha: 12, cebolab: 13, coalho: 15, palmito: 17 };
const PHOTO_N = { palmito: 7, cebolab: 6 };
function piece(k, x, y, r, a) {
  const R = (v) => v.toFixed(1), t = `transform="translate(${R(x)} ${R(y)}) rotate(${Math.round(a)})"`;
  if (PHOTO[k]) { const sz = PHOTO[k] * (.88 + r * .24), nn = PHOTO_N[k] || 8, i = (Math.floor(r * 997 + x * 7 + y * 13) % nn + nn) % nn; return `<image ${t} href="img/ing/${k}-${i}.webp" x="${R(-sz / 2)}" y="${R(-sz / 2)}" width="${R(sz)}" height="${R(sz)}"/>`; }
  switch (k) {
    case 'mussarela': return `<g ${t}><ellipse rx="${R(15 + r * 8)}" ry="${R(11 + r * 5)}" fill="#f4d98f" opacity=".5"/><circle cx="${R(r * 6 - 3)}" cy="2" r="${R(2 + r * 2)}" fill="#fff3c9" opacity=".7"/></g>`;
    case 'calabresa': return `<g ${t}><circle r="8.5" fill="#b5432c" stroke="#86291a" stroke-width="1.6"/><circle cx="-3" cy="-2" r="1.3" fill="#eab08c"/><circle cx="2.5" cy="2" r="1.1" fill="#eab08c"/><circle cx="3" cy="-3" r=".9" fill="#eab08c"/></g>`;
    case 'pepperoni': return `<g ${t}><circle r="7.5" fill="#a8241b" stroke="#7d1711" stroke-width="1.2"/><circle cx="-2" cy="2" r="1.1" fill="#6f120d"/><circle cx="2.5" cy="-1.5" r="1" fill="#6f120d"/></g>`;
    case 'frango': return `<ellipse ${t} rx="5.5" ry="2.8" fill="#ead2a1" stroke="#c9a56a" stroke-width=".8"/>`;
    case 'bacon': return `<g ${t}><rect x="-7" y="-2.8" width="14" height="5.6" rx="2" fill="#b8453f"/><rect x="-7" y="-.6" width="14" height="1.4" fill="#f3c7b4"/></g>`;
    case 'carnesol': return `<rect ${t} x="-5" y="-2.2" width="10" height="4.4" rx="1.8" fill="#7a3b22" stroke="#5a2914" stroke-width=".6"/>`;
    case 'requeijao': return `<g ${t}><circle r="6.5" fill="#fbf6ea"/><circle cx="4" cy="2" r="4" fill="#fbf6ea"/><circle cx="-1" cy="-1" r="2" fill="#fff"/></g>`;
    case 'cebola': return `<g ${t} fill="none" stroke="#a24d90" stroke-width="2"><circle r="7"/><circle r="4" stroke-width="1.4" stroke="#c98abb"/></g>`;
    case 'tomate': return `<g ${t}><circle r="9" fill="#e0442f" stroke="#f28b6c" stroke-width="1.6"/><circle cx="-3" cy="-2" r="1.6" fill="#f7cf63"/><circle cx="3" cy="-1" r="1.6" fill="#f7cf63"/><circle cx="0" cy="3.5" r="1.6" fill="#f7cf63"/></g>`;
    case 'azeitona': return `<circle ${t} r="4.4" fill="none" stroke="#1f1f1f" stroke-width="3"/>`;
    case 'champ': return `<g ${t}><path d="M-7 1 Q0 -9 7 1 Z" fill="#dcc7a6" stroke="#b39672" stroke-width=".8"/><rect x="-2" y="0" width="4" height="6" rx="1.5" fill="#eadcc3"/></g>`;
    case 'milho': return `<circle ${t} r="2.5" fill="#f2c230" stroke="#c9961a" stroke-width=".6"/>`;
    case 'manjericao': return `<g ${t}><ellipse rx="9" ry="4.6" fill="#3f8f3a"/><path d="M-8 0 H8" stroke="#2d6e2a" stroke-width=".8"/></g>`;
  }
  return '';
}
function pzToppings(h, side, drop) {
  let out = '';
  const order = PZ_ING.map(x => x[0]).filter(k => h.ing[k]);
  for (const k of order) {
    const rnd = XSEED(k + side), n = k === 'mussarela' ? (h.ing[k] > 1 ? PZ_N[k] * .5 : 0) * (PZ.meio ? .55 : 1) : PZ_N[k] * h.ing[k] * (PZ.meio ? .55 : 1);
    let s = '';
    for (let i = 0; i < n; i++) {
      let x, y, tries = 0; do { const ang = rnd() * Math.PI * 2, rad = Math.sqrt(rnd()) * 84; x = 120 + Math.cos(ang) * rad; y = 120 + Math.sin(ang) * rad; tries++; } while (PZ.meio && (side === 'a' ? x > 116 : x < 124) && tries < 30);
      if (PZ.meio && (side === 'a' ? x > 116 : x < 124)) continue;
      s += piece(k, x, y, rnd(), rnd() * 360);
    }
    out += `<g class="tp ${drop === side + k ? 'drop' : ''}" filter="url(#psh)">${s}</g>`;
  }
  return out;
}
function pzCheese(side, R0) {
  const r = R0 * .9, clip = PZ.meio ? `clip-path="url(#pzc${side})"` : '';
  return `<g ${clip} class="tp ${pzLastDrop === side + 'mussarela' ? 'drop' : ''}"><image href="img/ing/base-queijo.webp" x="${120 - R0}" y="${120 - R0}" width="${R0 * 2}" height="${R0 * 2}" mask="url(#pzmz)"/></g>`;
}
let pzLastDrop = '';
function pzSVG(drop) {
  const R0 = PZ.size === 'm' ? 104 : 112; pzLastDrop = drop || '';
  const cheese = s2 => PZ.h[s2].ing.mussarela ? pzCheese(s2, R0) : '';
  return `<svg viewBox="0 0 240 240" class="pzsvg" aria-label="Sua pizza"><defs>
  <radialGradient id="pzfe"><stop offset=".78" stop-color="#fff"/><stop offset=".9" stop-color="#000"/></radialGradient>
  <mask id="pzmz"><rect x="0" y="0" width="240" height="240" fill="url(#pzfe)"/></mask>
  <clipPath id="pzca"><rect x="0" y="0" width="120" height="240"/></clipPath><clipPath id="pzcb"><rect x="120" y="0" width="120" height="240"/></clipPath>
  <filter id="psh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx=".4" dy="1.1" stdDeviation=".9" flood-color="#3a0d02" flood-opacity=".45"/></filter></defs>
  <image href="img/ing/base-molho.webp" x="${120 - R0}" y="${120 - R0}" width="${R0 * 2}" height="${R0 * 2}"/>
  ${PZ.borda ? `<circle cx="120" cy="120" r="${R0 - 5}" fill="none" stroke="${PZ.borda === 4 ? '#5b3520' : '#f4e2b0'}" stroke-width="6" opacity=".9"/>` : ''}
  ${cheese('a')}${PZ.meio ? cheese('b') : ''}
  <g transform="translate(120 120) scale(${PZ.size === 'm' ? .93 : 1}) translate(-120 -120)">${pzToppings(PZ.h.a, 'a', drop)}${PZ.meio ? pzToppings(PZ.h.b, 'b', drop) : ''}</g>
  ${PZ.meio ? '<line x1="120" y1="22" x2="120" y2="218" stroke="#fff" stroke-width="2" stroke-dasharray="5 5" opacity=".8"/>' : ''}</svg>`;
}
const icoSVG = k => PHOTO[k] ? `<svg viewBox="-12 -12 24 24" width="38" height="38">${k === 'milho' ? `<image href="img/ing/milho-0.webp" x="-11" y="-6" width="10" height="10"/><image href="img/ing/milho-1.webp" x="0" y="-10" width="10" height="10"/><image href="img/ing/milho-2.webp" x="1" y="1" width="10" height="10"/>` : `<image href="img/ing/${k}-0.webp" x="-12" y="-12" width="24" height="24"/>`}</svg>` : `<svg viewBox="-12 -12 24 24" width="30" height="30">${k === 'mussarela' ? piece(k, -3, -3, .4, 20) + piece(k, 3, 2, .6, -30) + piece(k, -2, 5, .3, 60) : k === 'milho' ? piece(k, -4, 0, 0, 0) + piece(k, 2, -3, 0, 0) + piece(k, 3, 3, 0, 0) : piece(k, 0, 0, .5, 15)}</svg>`;
// ---------- MONTE SUA MASSA (visual no prato) ----------
const MS_SAUCE = { Bolonhesa: '#8c2e1a', Branco: '#f3ead2', Pomodoro: '#c9341f', Alfredo: '#efdfb0', 'Rosé': '#e7907d' };
const MS_ING = { Frango: ['frango'], 'Carne moída': ['carnemoida'], Bacon: ['bacon'], Calabresa: ['calabresa'], 'Camarão': ['camarao'], 'Carne de sol': ['carnesol'], Presunto: ['presunto'], Champignon: ['champ'], 'Brócolis': ['brocolis'], 'Tomate seco': ['tomateseco'], Milho: ['milho'], Ervilha: ['ervilha', 0, 14], Azeitona: ['azeitona'], Cebola: ['cebolab', 0, 10], 'Queijo coalho': ['coalho'], Palmito: ['palmito'] };
const MS_PRESET = [['Bolonhesa da casa', 0, [0], ['Carne moída', 'Calabresa', 'Champignon', 'Azeitona', 'Milho', 'Cebola', 'Bacon', 'Tomate seco']], ['Carbonara do Rei', 1, [3], ['Bacon', 'Presunto', 'Champignon', 'Cebola', 'Milho', 'Ervilha', 'Queijo coalho', 'Frango']], ['Frutos do mar', 2, [4], ['Camarão', 'Tomate seco', 'Brócolis', 'Palmito', 'Champignon', 'Cebola', 'Azeitona', 'Milho']], ['Sertaneja', 0, [2], ['Carne de sol', 'Queijo coalho', 'Bacon', 'Cebola', 'Milho', 'Tomate seco', 'Azeitona', 'Ervilha']]];
let msLast = '';
function massaSVG(fd) {
  const massa = MASSAS[+fd.get('massa') || 0], mol = fd.getAll('molho').map(i => MOLHOS[+i]), ing = fd.getAll('ingr').map(i => INGREDIENTES[+i]);
  const rnd = XSEED(massa); let pasta = '';
  const PH_PASTA = { Spaghetti: 'spaghetti', Talharim: 'spaghetti', Fettuccine: 'fettuccine', Penne: 'penne' };
  if (PH_PASTA[massa]) pasta = `<image href="img/ing/massa-${PH_PASTA[massa]}.webp" x="44" y="44" width="152" height="152"/>`;
  else if (massa === 'Penne') for (let i = 0; i < 46; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 70; pasta += `<g transform="translate(${(120 + Math.cos(a) * r).toFixed(1)} ${(120 + Math.sin(a) * r).toFixed(1)}) rotate(${(rnd() * 360) | 0})"><rect x="-11" y="-4.2" width="22" height="8.4" rx="3" fill="#f0cf86" stroke="#c99a48" stroke-width=".8"/><path d="M-6-4v8M0-4v8M6-4v8" stroke="#d9ad5c" stroke-width=".8"/></g>`; }
  else { const w = massa === 'Fettuccine' ? 6.5 : massa === 'Talharim' ? 4.4 : 2.6, n = massa === 'Spaghetti' ? 34 : 22; for (let i = 0; i < n; i++) { const cx = 120 + (rnd() - .5) * 60, cy = 120 + (rnd() - .5) * 60, r1 = 20 + rnd() * 48; pasta += `<path d="M${(cx - r1).toFixed(1)} ${cy.toFixed(1)} C${(cx - r1 * .4).toFixed(1)} ${(cy - r1 * 1.1).toFixed(1)} ${(cx + r1).toFixed(1)} ${(cy - r1 * .7).toFixed(1)} ${(cx + r1 * .8).toFixed(1)} ${(cy + r1 * .3).toFixed(1)} S${(cx - r1 * .2).toFixed(1)} ${(cy + r1 * .9).toFixed(1)} ${(cx - r1 * .6).toFixed(1)} ${(cy + r1 * .2).toFixed(1)}" fill="none" stroke="#f0cf86" stroke-width="${w}" stroke-linecap="round" opacity=".95"/>`; } }
  const MS_PH = { Bolonhesa: 'bolonhesa', Branco: 'branco', Pomodoro: 'pomodoro', Alfredo: 'alfredo', 'Rosé': 'rose' };
  const sauce = mol.map((m, i) => { if (MS_PH[m]) { const d = mol.length > 1 ? 70 : 92, cx = mol.length > 1 ? (i ? 146 : 94) : 120; return `<g class="tp ${msLast === 'molho' ? 'drop' : ''}"><image href="img/ing/molho-${MS_PH[m]}.webp" x="${cx - d / 2}" y="${120 - d / 2}" width="${d}" height="${d}" mask="url(#msfe)"/></g>`; } const r2 = XSEED(m + i); let s = ''; for (let k = 0; k < 26; k++) { const x = (mol.length > 1 ? (i ? 140 : 100) : 120) + (r2() - .5) * (mol.length > 1 ? 60 : 100), y = 120 + (r2() - .5) * 100; s += `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${(6 + r2() * 9).toFixed(0)}" ry="${(4 + r2() * 6).toFixed(0)}" fill="${MS_SAUCE[m] || '#c9341f'}" opacity=".7"/>`; } return `<g class="tp ${msLast === 'molho' ? 'drop' : ''}">${s}</g>`; }).join('');
  const shp = (spec, x, y, a) => { const [t, c, n] = spec; const tr = `transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a | 0})"`;
    if (t === 'dot') return `<circle ${tr} r="2.6" fill="${c}"/>`; if (t === 'rect') return `<rect ${tr} x="-5" y="-2.5" width="10" height="5" rx="1.5" fill="${c}"/>`;
    if (t === 'cam') return `<path ${tr} d="M-6 2 A6 6 0 1 1 5 -3" fill="none" stroke="#f08a5d" stroke-width="4.5" stroke-linecap="round"/>`;
    if (t === 'broc') return `<g ${tr}><rect x="-1.5" y="0" width="3" height="6" fill="#7bb05a"/><circle cx="-3" cy="-1" r="3.4" fill="#3a7f34"/><circle cx="3" cy="-1" r="3.4" fill="#3a7f34"/><circle cx="0" cy="-4" r="3.4" fill="#438d3c"/></g>`;
    if (t === 'cube') return `<rect ${tr} x="-4" y="-4" width="8" height="8" rx="1.5" fill="#f6e5b2" stroke="#d8b56a" stroke-width=".8"/>`;
    if (t === 'palm') return `<g ${tr} fill="none" stroke="#e8dcb8" stroke-width="2.4"><circle r="5"/><circle r="2"/></g>`;
    return piece(t, x, y, .4, a); };
  const tops = ing.map(n => { const spec = MS_ING[n] || ['dot', '#999']; const r3 = XSEED(n), cnt = spec[2] || (['milho', 'azeitona'].includes(spec[0]) ? 14 : 9); let s = ''; for (let i = 0; i < cnt; i++) { const a = r3() * 6.28, r = Math.sqrt(r3()) * 66; const x = 120 + Math.cos(a) * r, y = 120 + Math.sin(a) * r; s += PHOTO[spec[0]] ? piece(spec[0], x, y, r3(), r3() * 360) : shp(spec, x, y, r3() * 360); } return `<g class="tp ${msLast === 'i' + n ? 'drop' : ''}">${s}</g>`; }).join('');
  return `<svg viewBox="0 0 240 240" class="pzsvg ms" aria-label="Seu prato"><defs><radialGradient id="msfg"><stop offset=".72" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient><mask id="msfe" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#msfg)"/></mask></defs><image href="img/ing/prato.webp" x="2" y="2" width="236" height="236"/><g class="${msLast === 'massa' ? 'drop tp' : ''}">${pasta}</g>${sauce}${tops}<g opacity=".9">${[...Array(10)].map((_, i) => { const r = XSEED('t' + i); return `<circle cx="${(120 + (r() - .5) * 120).toFixed(0)}" cy="${(120 + (r() - .5) * 120).toFixed(0)}" r="1.2" fill="#2f6b2a"/>`; }).join('')}</g></svg>`;
}
function paintMassa(e) {
  const f = $('#itf'), box = $('#msv'); if (!f || !box) return;
  msLast = e && e.target ? (e.target.name === 'ingr' ? (e.target.checked ? 'i' + INGREDIENTES[+e.target.value] : '') : e.target.name === 'molho' ? 'molho' : e.target.name === 'massa' ? 'massa' : '') : '';
  box.querySelector('.msp').innerHTML = massaSVG(new FormData(f));
}
function massaPreset(i) {
  const f = $('#itf'); if (!f || !cur || !cur.it.monte) return; const [, massa, mols, ings] = MS_PRESET[i]; const lim = cur.it.monte;
  f.querySelectorAll('input[name=massa]').forEach(x => x.checked = +x.value === massa);
  f.querySelectorAll('input[name=molho]').forEach(x => x.checked = mols.includes(+x.value));
  const pick = ings.slice(0, lim).map(n => INGREDIENTES.indexOf(n));
  f.querySelectorAll('input[name=ingr]').forEach(x => { x.disabled = false; x.checked = pick.includes(+x.value); });
  document.querySelectorAll('#msv .mspre button').forEach((b, k) => b.classList.toggle('on', k === i));
  calc(); msLast = 'massa'; paintMassa();
}
const massaBox = it => `<div id="msv" class="msv"><div class="msp"></div><div class="mspre"><span>Pronta da casa (um toque):</span>${MS_PRESET.map((p, i) => `<button type="button" data-act="mspre" data-i="${i}">${p[0]}</button>`).join('')}</div></div>`;

// ---------- FLUXO GUIADO DO CLIENTE (o que você quer comer hoje?) ----------
const MASS_NAMES = { sushi: 'Sushi', massa: 'Massas', pizza: 'Pizzas' };
S.flow = { step: 'home', cat: null };
const SAVORY = () => MENU.massas.cats.filter(c => c.pizza && c.id !== 'pdoc').flatMap(c => c.itens);
function descToppings(d) {
  const s = String(d || '').toLowerCase().replace('molho especial de tomate', '').replace('tomate seco', 'tomateseco'); const o = {};
  const m = [['mussarela', 'mussarela'], ['calabresa', 'calabresa'], ['pepperoni', 'pepperoni'], ['frango', 'frango'], ['bacon', 'bacon'], ['carne de sol', 'carnesol'], ['requeijão', 'requeijao'], ['cream cheese', 'requeijao'], ['cheddar', 'requeijao'], ['cebola', 'cebola'], ['tomate', 'tomate'], ['azeitona', 'azeitona'], ['champignon', 'champ'], ['milho', 'milho'], ['manjericão', 'manjericao']];
  for (const [w, k] of m) if (s.includes(w)) o[k] = 1;
  if (!o.mussarela) o.mussarela = 1; return o;
}
const miniPizza = (ing, size = 'g') => { const keep = PZ; PZ = { size, meio: false, side: 'a', borda: 0, h: { a: { flavor: null, ing }, b: pzHalf() } }; const s = pzSVG(); PZ = keep; return s; };
function flowGo(step, cat) { S.flow = { step, cat: cat || S.flow.cat }; S.q = ''; const q = $('#q'); if (q) q.value = ''; S.dirtyMenu = true; renderFlow(); const ph = $('#phone'); if (matchMedia('(min-width:960px)').matches) ph.scrollTop = 0; else scrollTo(0, 0); }
function renderFlow() {
  const ph = $('#phone'), f = $('#flow'); if (!f) return; const st = S.flow.step, cat = S.flow.cat; ph.dataset.step = st;
  const back = to => `<button class="fback" data-act="fgo" data-to="${to}" aria-label="Voltar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button>`;
  if (st === 'home') {
    f.innerHTML = `<h1 class="fq">O que você quer comer hoje?</h1>
    <div class="fcards">
      ${DELIV ? '<div class="dban"><b>🛵 Entrega própria</b><span>Eusébio e região · sem taxa de aplicativo · acompanhe o motoboy no mapa</span></div>' : ''}<button class="fcard" data-act="fcat" data-c="sushi"><span><b>Sushi</b><small>Combinados, temakis, hots e pratos quentes</small></span><img src="img/comb-rei.jpg" alt=""></button>
      <button class="fcard" data-act="fcat" data-c="pizza"><span><b>Pizza</b><small>Monte a sua ou escolha uma da casa</small></span><i class="fpz">${miniPizza({ mussarela: 1, calabresa: 1, cebola: 1, azeitona: 1 })}</i></button>
      <button class="fcard" data-act="fcat" data-c="massa"><span><b>Massa</b><small>Monte a sua ou escolha uma da casa</small></span><img src="img/carbonara.jpg" alt=""></button>
    </div>
    ${DELIV ? (S.orders.some(o => o.deliv && S.mine.includes(o.id)) ? '<a class="fmsg" href="#rastreio" style="text-decoration:none"><span>📍</span><b>Acompanhar minha entrega</b><small>Motoboy no mapa, ao vivo</small></a>' : '') : `<button class="fmsg" data-act="msgnew">`}${DELIV ? '' : `<span>💬</span><b>Mandar um recado para a TV</b><small>Aniversário, parabéns, declaração…</small></button>`}
    <button class="flink" data-act="fgo" data-to="list" data-c="all">Ver o cardápio completo, bebidas e sobremesas</button>`;
  } else if (st === 'pick') {
    const n = cat === 'pizza' ? 'sua pizza' : 'sua massa';
    f.innerHTML = `<div class="fhead">${back('home')}<h1 class="fq sm">Como você quer ${n}?</h1></div>
    <div class="fcards">
      <button class="fcard big" data-act="fbuild"><span><b>Montar do meu jeito</b><small>${cat === 'pizza' ? 'Escolha os ingredientes e veja cada um cair na pizza. Dá para fazer meio a meio.' : 'Escolha a massa, o molho e os ingredientes e veja o prato se formando.'}</small></span><i class="fpz">${cat === 'pizza' ? miniPizza({ mussarela: 1, tomate: 1, manjericao: 1 }) : massaSVG(fdOf({ massa: 0, molho: [2], ingr: [7, 12, 14] }))}</i></button>
      <button class="fcard big" data-act="fsug"><span><b>Sugestões da casa</b><small>As ${cat === 'pizza' ? 'pizzas' : 'massas'} que a casa mais recomenda, em vídeo, deslizando.</small></span><i class="fplay">▶</i></button>
    </div>`;
  } else {
    const title = cat === 'all' ? 'Cardápio completo' : MASS_NAMES[cat];
    const build = cat === 'pizza' || cat === 'massa';
    f.innerHTML = `<div class="fhead">${back('home')}<h1 class="fq sm">${title}</h1></div>
    ${cat === 'all' ? '' : `<div class="ftabs"><button class="on">Lista</button><button data-act="fsug">▶ Ver em vídeo</button></div>`}
    ${build ? `<button class="fbuild" data-act="fbuild"><i class="fpz">${cat === 'pizza' ? miniPizza({ mussarela: 1, tomate: 1, manjericao: 1 }) : massaSVG(fdOf({ massa: 0, molho: [2], ingr: [7, 12, 14] }))}</i><span><b>Montar ${cat === 'pizza' ? 'a minha pizza' : 'a minha massa'}</b><small>${cat === 'pizza' ? 'Escolha os ingredientes, dá para fazer meio a meio' : 'Escolha massa, molho e ingredientes'}</small></span><em>›</em></button>` : ''}`;
  }
  const qi = $('#q'); if (qi) qi.placeholder = cat === 'pizza' ? 'Buscar pizza: calabresa, frango…' : cat === 'massa' ? 'Buscar massa: carbonara, camarão…' : cat === 'sushi' ? 'Buscar: temaki, hot, combinado…' : 'Buscar no cardápio';
  if (st === 'list') { if (S.dirtyMenu || !$('#menu').children.length) { renderMenu(); S.dirtyMenu = false; } }
}
const fdOf = o => ({ get: k => o[k], getAll: k => [].concat(o[k] ?? []) });

// ---------- MONTE SUA PIZZA (tela própria, pizza sempre à vista) ----------
function pzFlavorItem(n) { return SAVORY().find(i => i.n === n); }
function openPizza(flavor) {
  PZ = { size: 'g', meio: false, side: 'a', borda: 0, h: { a: pzHalf(), b: pzHalf() } };
  if (flavor) { const it = pzFlavorItem(flavor); if (it) { PZ.h.a = { flavor: it.n, ing: descToppings(it.d) }; } }
  openBuilder(`<div class="bhead"><button class="fback" data-act="bclose" aria-label="Voltar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button><h2>Monte sua pizza</h2><div class="seg" id="pzseg"></div></div><div class="bstage" id="bstage"></div><div class="bbody" id="bbody"></div><div class="bfoot" id="bfoot"></div>`);
  paintPizza();
}
function openBuilder(html) { closeBuilder(); $('#layer').insertAdjacentHTML('afterbegin', `<div class="bld" id="bld" role="dialog">${html}</div>`); document.documentElement.classList.add('noscroll'); }
function closeBuilder() { const b = $('#bld'); if (b) b.remove(); document.documentElement.classList.remove('noscroll'); }
function halfPrice(h) { const it = h.flavor ? pzFlavorItem(h.flavor) : null; const base = it ? (PZ.size === 'm' ? it.m : it.g) : PZ_BASE[PZ.size]; const fl = it ? descToppings(it.d) : {}; let x = 0; for (const k in h.ing) x += Math.max(0, h.ing[k] - (fl[k] || 0)) * PZ_PRICE[k] * (PZ.size === 'm' ? .8 : 1); return base + x; }
function halfDesc(h) {
  const it = h.flavor ? pzFlavorItem(h.flavor) : null;
  if (it) { const fl = descToppings(it.d); const add = Object.keys(h.ing).filter(k => h.ing[k] > (fl[k] || 0)).map(k => PZ_NAME[k].toLowerCase() + (h.ing[k] > 1 ? ' ×2' : '')); const rem = Object.keys(fl).filter(k => !h.ing[k]).map(k => 'sem ' + PZ_NAME[k].toLowerCase()); return it.n + (add.length ? ' + ' + add.join(', ') : '') + (rem.length ? ' (' + rem.join(', ') + ')' : ''); }
  const l = Object.keys(h.ing).filter(k => h.ing[k]).map(k => PZ_NAME[k].toLowerCase() + (h.ing[k] > 1 ? ' ×2' : '')); return l.length ? l.join(', ') : 'só molho';
}
function paintPizza(drop) {
  const st = $('#bstage'); if (!st) return; const h = PZ.h[PZ.meio ? PZ.side : 'a'];
  $('#pzseg').innerHTML = [['m', 'Média'], ['g', 'Grande']].map(([k, t]) => `<button data-act="pzsize" data-s="${k}" class="${PZ.size === k ? 'on' : ''}">${t}</button>`).join('');
  let svg = pzSVG(drop);
  if (PZ.meio && drop !== 'bake') {
    const L = 'M120 6 A114 114 0 0 0 120 234 Z', R = 'M120 6 A114 114 0 0 1 120 234 Z', sel = PZ.side;
    const half = (s2, d) => `<path d="${d}" class="pzhalf ${sel === s2 ? 'sel' : ''}" data-act="pzside" data-s="${s2}" role="button" aria-label="Montar a metade ${s2 === 'a' ? 1 : 2}"/>`;
    const badge = (s2, x) => `<g class="pzbadge ${sel === s2 ? 'sel' : ''}" data-act="pzside" data-s="${s2}"><circle cx="${x}" cy="30" r="13"/><text x="${x}" y="35" text-anchor="middle">${s2 === 'a' ? 1 : 2}</text></g>`;
    const arc = sel === 'a' ? 'M120 4 A116 116 0 0 0 120 236' : 'M120 4 A116 116 0 0 1 120 236';
    svg = svg.replace(/<\/svg>$/, `${half('a', L)}${half('b', R)}<path d="${arc}" class="pzarc"/>${badge('a', 62)}${badge('b', 178)}</svg>`);
  }
  st.innerHTML = `<div class="pzwrap ${drop === 'bake' ? 'bake' : ''}">${svg}${drop === 'bake' ? '<div class="pzbk">Assando…</div>' : ''}</div>${PZ.meio && drop !== 'bake' ? `<div class="pzhint">Montando a <b>metade ${PZ.side === 'a' ? 1 : 2}</b>${(PZ.h[PZ.side].flavor ? ' · ' + esc(PZ.h[PZ.side].flavor) : '')} · toque na outra para trocar</div>` : ''}`;
  const flv = SAVORY().map(i => `<option value="${esc(i.n)}" ${h.flavor === i.n ? 'selected' : ''}>${esc(i.n)}</option>`).join('');
  $('#bbody').innerHTML = `<div class="brow"><label class="sw"><input type="checkbox" id="pzm" ${PZ.meio ? 'checked' : ''}><span></span>Meio a meio</label>${PZ.meio ? `<div class="seg">${['a', 'b'].map((s, i) => `<button data-act="pzside" data-s="${s}" class="${PZ.side === s ? 'on' : ''}">Metade ${i + 1}</button>`).join('')}</div>` : ''}</div>
    ${PZ.meio ? `<label class="bsel">Sabor da metade ${PZ.side === 'a' ? 1 : 2}<select id="pzflv"><option value="">Montar do meu jeito</option>${flv}</select></label>` : ''}
    <h4 class="bh">Ingredientes <small>toque para pôr · de novo para dobrar</small></h4>
    <div class="bgrid">${PZ_ING.map(([k, n, p]) => { const c = h.ing[k] || 0; return `<button class="bi ${c ? 'on' : ''}" data-act="pzing" data-k="${k}">${c ? `<em>${c > 1 ? '×2' : '✓'}</em><span class="brm" data-act="pzrm" data-k="${k}" role="button" aria-label="Tirar ${n}">−</span>` : ''}<span class="bico">${icoSVG(k)}</span><b>${n}</b><small>+ ${brl(p * (PZ.size === 'm' ? .8 : 1))}</small></button>`; }).join('')}</div>
    <h4 class="bh">Borda</h4>
    <div class="bgrid b3">${BORDAS.map((b, i) => `<button class="bi tx ${PZ.borda === i ? 'on' : ''}" data-act="pzborda" data-i="${i}"><b>${b[0]}</b><small>${b[1] ? '+ ' + brl(b[1]) : 'sem custo'}</small></button>`).join('')}</div>
    <p class="bnote">Preços dos ingredientes de exemplo; a casa define os dela.${PZ.meio ? ' No meio a meio vale o preço da metade mais cara.' : ''}</p>`;
  const any = Object.keys(PZ.h.a.ing).length || (PZ.meio && Object.keys(PZ.h.b.ing).length);
  $('#bfoot').innerHTML = `<div class="bsum">${esc(pzDesc())}</div><button class="cta" data-act="pzok" ${any ? '' : 'disabled'}><span>${any ? 'Adicionar ao pedido' : 'Escolha os ingredientes'}</span><span class="money">${brl(pzTotal())}</span></button>`;
  const m = $('#pzm'); if (m) m.onchange = () => { PZ.meio = m.checked; PZ.side = PZ.meio ? 'b' : 'a'; paintPizza(); };
  const fs = $('#pzflv'); if (fs) fs.onchange = () => { const it = pzFlavorItem(fs.value); PZ.h[PZ.side] = it ? { flavor: it.n, ing: descToppings(it.d) } : pzHalf(); paintPizza('flavor'); };
}
function flyTo(btn) {
  try { const ic = btn.querySelector('.bico svg'), tg = $('#bstage svg'); if (!ic || !tg) return; const a = ic.getBoundingClientRect(), b = tg.getBoundingClientRect(); const c = ic.cloneNode(true); c.classList.add('fly'); Object.assign(c.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' }); document.body.appendChild(c);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2) + (PZ && PZ.meio ? (PZ.side === 'a' ? -b.width / 5 : b.width / 5) : 0), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    c.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${dx * .5}px,${dy - 60}px) scale(1.8)`, opacity: 1, offset: .55 }, { transform: `translate(${dx}px,${dy}px) scale(.6)`, opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.3,.7,.4,1)' }).onfinish = () => c.remove(); } catch (e) { }
}
function pzAdd() {
  const name = PZ.meio ? 'Pizza meio a meio' : PZ.h.a.flavor ? 'Pizza ' + PZ.h.a.flavor : 'Pizza montada';
  const it = { uid: uid(), key: 'pz-' + uid(), n: name, opt: pzDesc(), unit: Math.round(pzTotal() * 100) / 100, q: 1, st: 'forno', obs: '' };
  paintPizza('bake'); const btn = document.querySelector('[data-act=pzok]'); if (btn) btn.disabled = true;
  setTimeout(() => { (S.ctx === 'garcom' ? S.wcart : S.cart).push(it); closeBuilder(); toast('1× ' + name + ' no pedido'); if (S.ctx === 'garcom') renderGarcom(); else renderCart(); }, 1300);
}

// ---------- MONTE SUA MASSA (tela própria, prato sempre à vista) ----------
const EXECS = () => MENU.massas.cats.find(c => c.id === 'mont').itens;
let MB = null;
function openMassa(ex = 1) {
  MB = { ex, massa: 0, molho: [2], ingr: [] }; msLast = '';
  openBuilder(`<div class="bhead"><button class="fback" data-act="bclose" aria-label="Voltar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button><h2>Monte sua massa</h2></div><div class="bstage plate" id="bstage"></div><div class="bbody" id="bbody"></div><div class="bfoot" id="bfoot"></div>`);
  paintMassaB();
}
function paintMassaB() {
  const it = EXECS()[MB.ex], lim = it.monte, nm = lim >= 8 ? 2 : 1;
  if (MB.ingr.length > lim) MB.ingr = MB.ingr.slice(0, lim); if (MB.molho.length > nm) MB.molho = MB.molho.slice(0, nm);
  $('#bstage').innerHTML = `<div class="pzwrap">${massaSVG(fdOf(MB))}</div>`;
  const chip = (act, i, on, t, sub, dis) => `<button class="bi tx ${on ? 'on' : ''} ${dis ? 'dis' : ''}" data-act="${act}" data-i="${i}" ${dis ? 'disabled' : ''}><b>${t}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
  $('#bbody').innerHTML = `<h4 class="bh">Tamanho do prato</h4><div class="bgrid b2">${EXECS().map((e, i) => chip('mbex', i, MB.ex === i, e.n.replace('Executiva ', ''), `${e.monte} ingredientes · ${brl(e.p)}`)).join('')}</div>
    <h4 class="bh">Massa</h4><div class="bgrid b2">${MASSAS.map((m, i) => chip('mbmassa', i, MB.massa === i, m)).join('')}</div>
    <h4 class="bh">Molho <small>${nm === 2 ? 'até 2' : 'escolha 1'}</small></h4><div class="bgrid b3">${MOLHOS.map((m, i) => chip('mbmolho', i, MB.molho.includes(i), m)).join('')}</div>
    <h4 class="bh">Ingredientes <small>${MB.ingr.length} de ${lim}</small></h4><div class="bgrid b3">${INGREDIENTES.map((m, i) => { const on = MB.ingr.includes(i); return chip('mbing', i, on, m, '', !on && MB.ingr.length >= lim); }).join('')}</div>
    <p class="bnote">5 temperos da casa inclusos. Serve 1 pessoa · 400 g.</p>`;
  const ok = MB.ingr.length > 0;
  $('#bfoot').innerHTML = `<div class="bsum">${esc([MASSAS[MB.massa], 'molho ' + MB.molho.map(i => MOLHOS[i]).join(' + ').toLowerCase(), MB.ingr.map(i => INGREDIENTES[i]).join(', ').toLowerCase()].filter(Boolean).join(' · '))}</div><button class="cta" data-act="mbok" ${ok ? '' : 'disabled'}><span>${ok ? 'Adicionar ao pedido' : 'Escolha os ingredientes'}</span><span class="money">${brl(it.p)}</span></button>`;
}
function mbAdd() {
  const it = EXECS()[MB.ex]; const opt = [MASSAS[MB.massa], 'molho ' + MB.molho.map(i => MOLHOS[i]).join(' + ').toLowerCase(), MB.ingr.map(i => INGREDIENTES[i]).join(', ').toLowerCase()].join(' · ');
  (S.ctx === 'garcom' ? S.wcart : S.cart).push({ uid: uid(), key: it.id, n: it.n, opt, unit: it.p, q: 1, st: 'forno', obs: '' });
  closeBuilder(); toast('1× ' + it.n + ' no pedido'); if (S.ctx === 'garcom') renderGarcom(); else renderCart();
}

// ---------- REELS por categoria ----------
const mkReels = list => list.map(([n, tag, junto]) => ({ it: XN(n), tag, junto: junto && XN(junto) })).filter(r => r.it && (r.it.img || r.it.pizza));
const REELS_BY = {
  sushi: REELS.filter(r => !r.it.pizza),
  massa: mkReels([['Spaghetti à Carbonara', 'Campeão de vendas'], ['Fettuccine al Mare', 'Premium'], ['Spaghetti à Nordestina', 'Da casa'], ['Spaghetti à Bolonhesa', 'Clássico'], ['Fettuccine Alfredo com Filé de Frango', 'Destaque'], ['Spaghetti com Camarões ao Pomodoro', 'Destaque'], ['Bife à Parmegiana', 'Para 2']]),
  pizza: mkReels([['Pizza do Rei', 'Premium'], ['Caipira', 'Campeão de vendas'], ['Calabresa', 'Clássica'], ['Pepperoni', 'Destaque'], ['Frango com Requeijão', 'Destaque'], ['Marguerita', 'Clássica'], ['Toscana', 'Da casa'], ['Nordestina', 'Da casa']]),
};
for (const k of ['massa', 'pizza']) for (const r of REELS_BY[k]) S.rv[r.it.n] = S.rv[r.it.n] || [80 + (r.it.n.length * 13) % 140, 9 + (r.it.n.length * 7) % 30];

// ---------- PAINEL DO DONO: cardápio editável (sincroniza com todas as telas) ----------
S.menu = []; S.admTab = 'cardapio'; S.admHouse = 'sushi'; S.admCat = 'all';
const catOf = it => MENU[it.house].cats.find(c => c.itens.includes(it));
const vis = c => c.itens.map((i, k) => [i, k]).filter(([i]) => !i.del).sort((a, b) => (b[0].top ? 1 : 0) - (a[0].top ? 1 : 0) || (a[0].ord ?? a[1]) - (b[0].ord ?? b[1])).map(x => x[0]);
const MO_KEYS = ['off', 'top', 'dest', 'del', 'ord', 'n', 'd', 'p', 'm', 'g', 'v', 'img'];
function applyMenu(list) {
  for (const r of list || []) {
    if (!r || typeof r.id !== 'string') continue;
    let it = ITEMS[r.id];
    if (!it && r.novo && MENU[r.house]) { const c = MENU[r.house].cats.find(x => x.id === r.cat); if (!c) continue; it = { id: r.id, house: r.house, st: c.st, pizza: !!c.pizza, novo: true, n: '', d: '' }; c.itens.push(it); ITEMS[r.id] = it; }
    if (!it) continue;
    for (const k of MO_KEYS) if (k in r) { if (r[k] === null) delete it[k]; else it[k] = r[k]; }
    if (r.top === true) { const c = catOf(it); if (c) c.itens.forEach(x => { if (x !== it && x.top) x.top = false; }); }
    it.u = r.u;
  }
}
function moSet(it, patch, extra) {
  const rec = { id: it.id, u: now(), ...patch, ...(extra || {}) }; applyMenu([rec]);
  const i = S.menu.findIndex(x => x.id === it.id); if (i >= 0) S.menu[i] = { ...S.menu[i], ...rec }; else S.menu.push(rec);
  if (rec.top) { const c = catOf(it); if (c) c.itens.forEach(x => { if (x !== it && x.top === false) { const j = S.menu.findIndex(y => y.id === x.id); if (j >= 0) S.menu[j].top = false; } }); }
  S.dirtyMenu = true; push(); renderAdmin();
}
// vendas da semana (exemplo, estável) + pedidos feitos na demo
const SALES = (() => { const o = {}; for (const it of Object.values(ITEMS)) { const r = XSEED(it.id); o[it.n] = Math.round(r() * 60 + (it.img ? 25 : 0) + (/combinado|calabresa|carbonara|hot/i.test(it.n) ? 40 : 0)); } return o; })();
const salesOf = it => (SALES[it.n] || 0) + S.orders.reduce((a, o) => a + (o.items || []).filter(x => x.n === it.n || x.n === 'Pizza ' + it.n).reduce((b, x) => b + (x.q || 1), 0), 0);
function autoTop() { for (const h of ['sushi', 'massas']) for (const c of MENU[h].cats) { const best = vis(c).filter(i => !i.off).sort((a, b) => salesOf(b) - salesOf(a))[0]; if (best && !best.top) moSet(best, { top: true }); } toast('Selo “Mais pedido” no prato que mais saiu em cada categoria'); }
const priceTxt = it => it.pizza ? `M ${brl(it.m)} · G ${brl(it.g)}` : it.v ? 'a partir de ' + brl(Math.min(...it.v.map(v => v[1]))) : brl(it.p || 0);
function renderAdmin() {
  const el = $('#v-admin'); if (!el || S.view !== 'admin') return;
  const tabs = [['cardapio', 'Cardápio'], ['hoje', 'Vendas de hoje'], ['equipe', 'Equipe e metas'], ['aval', 'Avaliações']];
  let body = '';
  if (S.admTab === 'cardapio') {
    const cs = MENU[S.admHouse].cats; const shown = S.admCat === 'all' ? cs : cs.filter(c => c.id === S.admCat);
    const offN = Object.values(ITEMS).filter(i => i.off && !i.del).length;
    body = `<div class="adm-tools"><div class="seg">${['sushi', 'massas'].map(h => `<button data-act="admh" data-h="${h}" class="${S.admHouse === h ? 'on' : ''}">${MENU[h].nome}</button>`).join('')}</div>
      <select id="admcat" aria-label="Categoria"><option value="all">Todas as categorias</option>${cs.map(c => `<option value="${c.id}" ${S.admCat === c.id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select>
      <span class="sp"></span><button class="abtn" data-act="admauto">★ Marcar os mais pedidos</button><button class="abtn pri" data-act="admnew">+ Novo prato</button></div>
      <p class="adm-hint">Tudo o que você muda aqui aparece na hora no celular dos clientes, no app do garçom e na cozinha. ${offN ? `<b>${offN} ${offN > 1 ? 'pratos esgotados' : 'prato esgotado'} hoje.</b>` : ''}</p>
      ${shown.map(c => `<section class="adm-cat"><h3>${esc(c.nome)} <span>${vis(c).length} pratos</span></h3>${vis(c).map((it, k, arr) => `<div class="adm-row ${it.off ? 'off' : ''}">
        <div class="adm-th">${it.img ? img(it.img) : it.pizza && !/creme de leite/i.test(it.d) ? miniPizza(descToppings(it.d)) : `<span>${esc((it.n || '?')[0])}</span>`}</div>
        <div class="adm-main"><b>${esc(it.n)}${it.top ? ' <em class="bd top">Mais pedido</em>' : ''}${it.dest ? ' <em class="bd destaque">Destaque</em>' : ''}${it.novo ? ' <em class="bd novo">Novo</em>' : ''}</b><small>${priceTxt(it)} · ${salesOf(it)} vendidos na semana</small></div>
        <label class="sw adm-sw" title="Disponível hoje"><input type="checkbox" data-adm="off" data-id="${esc(it.id)}" ${it.off ? '' : 'checked'}><span></span><i>${it.off ? 'Esgotado hoje' : 'Disponível'}</i></label>
        <div class="adm-acts"><button class="ib ${it.top ? 'on' : ''}" data-act="admtop" data-id="${esc(it.id)}" title="Mais pedido" aria-label="Mais pedido">★</button><button class="ib ${it.dest ? 'on' : ''}" data-act="admdest" data-id="${esc(it.id)}" title="Destaque" aria-label="Destaque">◆</button><button class="ib" data-act="admup" data-id="${esc(it.id)}" ${k ? '' : 'disabled'} aria-label="Subir">↑</button><button class="ib" data-act="admdown" data-id="${esc(it.id)}" ${k < arr.length - 1 ? '' : 'disabled'} aria-label="Descer">↓</button><button class="ib tx" data-act="admedit" data-id="${esc(it.id)}">Editar</button></div></div>`).join('')}</section>`).join('')}`;
  } else if (S.admTab === 'hoje') {
    const done = S.orders.filter(o => o.readyAt); const fat = S.orders.reduce((a, o) => a + (+o.total || 0), 0); const avg = done.length ? Math.round(done.reduce((a, o) => a + (o.readyAt - o.t0), 0) / done.length / 60000) : 0;
    const top = Object.values(ITEMS).filter(i => !i.del).sort((a, b) => salesOf(b) - salesOf(a)).slice(0, 8);
    body = `<div class="kpis"><div class="kpi"><span>Pedidos hoje</span><b>${S.orders.length}</b></div><div class="kpi"><span>Faturamento</span><b class="money">${brl(fat)}</b></div><div class="kpi"><span>Tíquete médio</span><b class="money">${brl(S.orders.length ? fat / S.orders.length : 0)}</b></div><div class="kpi"><span>Tempo médio até pronto</span><b>${avg} min</b></div></div>
      <div class="cols" style="--n:2"><div class="kc"><h3>Mais vendidos da semana <span>exemplo + pedidos da demo</span></h3><table class="pt"><tbody>${top.map((i, k) => `<tr><td class="nu">${k + 1}</td><td><b>${esc(i.n)}</b>${i.top ? ' <em class="bd top">Mais pedido</em>' : ''}</td><td class="nu">${salesOf(i)}</td></tr>`).join('')}</tbody></table></div>
      <div class="kc"><h3>Reels dos pratos <span>assistiram × pediram</span></h3><table class="pt"><tbody>${Object.entries(S.rv).sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0]).slice(0, 8).map(([n, [v, p]]) => `<tr><td><b>${esc(n)}</b></td><td class="nu">${v}</td><td class="nu">${p}</td><td class="nu">${v ? Math.round(p / v * 100) : 0}%</td></tr>`).join('')}</tbody></table></div></div>
      <div class="kc" style="margin-top:14px"><h3>Previsão de pronto agora <span>aprende com a cozinha</span></h3><div class="etak" style="margin:0">${['sushi', 'chapa', 'forno', 'balcao'].map(k => `<span>${STN[k]} <em>${etaNew(k)} min</em></span>`).join('')}</div></div>`;
  } else if (S.admTab === 'equipe') body = perfPanel();
  else body = `<div class="kc"><h3>Avaliações <span>${S.fb.filter(f => f.google).length} foram pro Google</span></h3>${S.fb.filter(f => !f.google).map(f => `<div class="tk w"><div class="hd"><span class="ms">${esc(f.where)} · ${'★'.repeat(f.n)}</span><span class="tm">${mins(f.t)} min</span></div><p style="margin:6px 0 0">${esc(f.txt || '(sem comentário)')}</p></div>`).join('') || '<div class="kempty">Notas 4 e 5 vão direto pro Google. Notas baixas chegam só aqui, pro dono resolver antes de virar reclamação pública.</div>'}</div>`;
  el.innerHTML = `<div class="adm"><div class="kh"><h1 class="h">Painel do dono<p>Rei do Sushi &amp; Massas do Rei · Eusébio</p></h1><a class="abtn" href="#cozinha">Cozinha e vinhos por foto</a></div>
    <div class="stf">${tabs.map(([k, t]) => `<button data-act="admtab" data-t="${k}" class="${S.admTab === k ? 'on' : ''}">${t}</button>`).join('')}</div>${body}</div>`;
  const sc = $('#admcat'); if (sc) sc.onchange = () => { S.admCat = sc.value; renderAdmin(); };
}
let admEdit = null;
function openAdmEdit(id) {
  const it = id ? ITEMS[id] : null; const cs = MENU[S.admHouse].cats;
  admEdit = { id, img: it ? it.img : null };
  const pf = it && it.pizza || (!it && (cs.find(c => c.id === (S.admCat !== 'all' ? S.admCat : cs[0].id)) || {}).pizza);
  const prices = it && it.v ? it.v.map((v, i) => `<div class="field"><label>${esc(v[0])} (R$)</label><input data-ae="v${i}" inputmode="decimal" value="${String(v[1]).replace('.', ',')}"></div>`).join('')
    : it && it.pizza ? `<div class="grid2"><div class="field"><label>Média (R$)</label><input data-ae="m" inputmode="decimal" value="${String(it.m).replace('.', ',')}"></div><div class="field"><label>Grande (R$)</label><input data-ae="g" inputmode="decimal" value="${String(it.g).replace('.', ',')}"></div></div>`
    : `<div class="field"><label>Preço (R$)</label><input data-ae="p" inputmode="decimal" value="${it ? String(it.p ?? '').replace('.', ',') : ''}" placeholder="0,00"></div>`;
  sheet(`<div class="in"><h3 class="h" style="font-size:26px">${it ? 'Editar prato' : 'Novo prato'}</h3>
    ${it ? '' : `<div class="field"><label>Categoria</label><select data-ae="cat" style="width:100%;height:46px;border-radius:12px;border:1px solid var(--line);padding:0 10px;font-size:16px">${cs.filter(c => !c.pizza).map(c => `<option value="${c.id}" ${S.admCat === c.id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div>`}
    <div class="field"><label>Nome</label><input data-ae="n" maxlength="60" value="${esc(it ? it.n : '')}" placeholder="Ex.: Temaki de Atum"></div>
    <div class="field"><label>Descrição</label><input data-ae="d" maxlength="160" value="${esc(it ? it.d : '')}" placeholder="Ex.: Atum fresco, cream cheese e cebolinha. 200g"></div>
    ${prices}
    <div class="field"><label>Foto</label><div style="display:flex;gap:10px;align-items:center"><div class="adm-th" id="aeimg">${admEdit.img ? img(admEdit.img) : '<span>+</span>'}</div><button class="abtn" data-act="aefoto">${admEdit.img ? 'Trocar foto' : 'Tirar ou escolher foto'}</button><input type="file" id="aefile" accept="image/*" class="hide"></div></div>
    <div class="nferr" id="aeerr"></div>
    <div class="addrow" style="flex-direction:column;align-items:stretch"><button class="cta" data-act="aesave"><span>${it ? 'Salvar' : 'Publicar no cardápio'}</span><span>aparece na hora</span></button>${it ? `<button class="cta" data-act="aedel" style="background:var(--s2);color:var(--bad);border:1px solid var(--line)"><span>Tirar do cardápio</span><span></span></button>` : ''}</div></div>`);
  const f = $('#aefile'); if (f) f.onchange = async () => { const file = f.files[0]; if (!file) return; const r = await shrink(file, 420); if (r) { admEdit.img = r.url; $('#aeimg').innerHTML = img(r.url); } };
  void pf;
}
function admSave() {
  const g = k => { const e = document.querySelector(`[data-ae="${k}"]`); return e ? e.value.trim() : undefined; }; const num = v => parseFloat(String(v || '').replace(/\./g, '').replace(',', '.'));
  const err = m => { $('#aeerr').textContent = m; };
  const n = g('n'), d = g('d') || ''; if (!n) return err('Dê um nome ao prato.');
  const it = admEdit.id ? ITEMS[admEdit.id] : null; const patch = { n, d };
  if (admEdit.img && (!it || admEdit.img !== it.img)) patch.img = admEdit.img;
  if (it && it.v) { const v = it.v.map((x, i) => [x[0], num(g('v' + i))]); if (v.some(x => !(x[1] > 0))) return err('Confira os preços.'); patch.v = v; }
  else if (it && it.pizza) { const m = num(g('m')), gg = num(g('g')); if (!(m > 0 && gg > 0)) return err('Confira os preços.'); patch.m = m; patch.g = gg; }
  else { const p = num(g('p')); if (!(p > 0)) return err('Ponha o preço.'); patch.p = p; }
  if (it) moSet(it, patch); else { const id = 'n-' + uid(); const cat = g('cat'); applyMenu([{ id, novo: true, house: S.admHouse, cat, u: now(), ...patch }]); moSet(ITEMS[id], patch, { novo: true, house: S.admHouse, cat }); }
  closeSheet(); toast(it ? 'Prato atualizado no cardápio' : 'Prato novo publicado no cardápio');
}
function admMove(id, dir) { const it = ITEMS[id]; const c = catOf(it); const arr = vis(c); const i = arr.indexOf(it), j = i + dir; if (j < 0 || j >= arr.length || arr[j].top !== it.top) { if (arr[j] && arr[j].top) toast('O “Mais pedido” fica sempre em primeiro'); return; } [arr[i], arr[j]] = [arr[j], arr[i]]; arr.forEach((x, k) => { if (x.ord !== k) moSet(x, { ord: k }); }); }

let UNDO = null, undoT;
function showUndo(o, prev, txt) { UNDO = { o, prev }; hideUndo(true); document.body.insertAdjacentHTML('beforeend', `<div class="undo" id="undo"><span>${esc(txt)}</span><button data-act="undo">Desfazer</button></div>`); clearTimeout(undoT); undoT = setTimeout(hideUndo, 8000); }
function hideUndo(keep) { const u = $('#undo'); if (u) u.remove(); if (!keep) UNDO = null; }
// ---------- VENDA SUGERIDA (bebida, sobremesa) + RECADOS E FOTOS NA TV ----------
S.msgs = []; S.cph = null;
const catItems = id => (MENU.sushi.cats.find(c => c.id === id) || { itens: [] }).itens.filter(i => !i.off && !i.del);
const DRINKS = () => catItems('bebi');
const DESSERTS = () => catItems('sobr').filter(i => i.img);
const isDrink = n => catItems('bebi').some(i => i.n === n);
const isDessert = n => catItems('sobr').some(i => i.n === n);
const DICO = { 'Refrigerante lata': '🥤', 'Suco natural': '🍊', 'Água mineral': '💧', 'Cerveja long neck': '🍺', 'Caipirinha': '🍹', 'Saquê quente': '🍶', 'Chá gelado': '🧋' };
function quickAdd(id) { const it = ITEMS[id]; if (!it) return; if (it.v) { openItem(id); return; } const same = S.cart.find(c => c.key === it.id && !c.opt && !c.obs); if (same) same.q++; else S.cart.push({ uid: uid(), key: it.id, n: it.n, opt: '', unit: it.p, q: 1, st: it.st, obs: '' }); renderCart(); toast('1× ' + it.n + ' no pedido'); openCart(); }
const upsell = (title, items, sub) => items.length ? `<div class="ups"><h4>${title}</h4>${sub ? `<p>${sub}</p>` : ''}<div class="upr">${items.slice(0, 4).map(i => `<button data-act="qadd" data-id="${esc(i.id)}">${i.img ? img(i.img) : `<span class="ue">${DICO[i.n] || '🥤'}</span>`}<b>${esc(i.n)}</b><small>+ ${brl(fromP(i))}</small></button>`).join('')}</div></div>` : '';
const mineOrders = () => S.orders.filter(o => S.mine.includes(o.id));
const hadDrink = () => S.cart.some(c => isDrink(c.n)) || mineOrders().some(o => o.items.some(i => isDrink(i.n)));
// lembrete de bebida: na demo depois de 1 min sem pedir bebida; na casa, ~30 min
const NUDGE_MS = 60000, NUDGE_EVERY = 180000;
function nudgeCheck() {
  if (DELIV) return;
  if (S.view !== 'cliente' || $('#scrim') || $('#rl') || $('#bld') || $('#nudge')) return;
  const mine = mineOrders(); if (!mine.length) return; const T = now();
  const last = Math.max(...mine.map(o => o.t0)); if (T - last < NUDGE_MS || T - (S.nudgedAt || 0) < NUDGE_EVERY) return;
  const ld = Math.max(0, ...mine.filter(o => o.items.some(i => isDrink(i.n))).map(o => o.t0)); if (T - ld < NUDGE_MS * 2) return;
  S.nudgedAt = T; const ds = DRINKS().slice(0, 3);
  document.body.insertAdjacentHTML('beforeend', `<div class="nudge" id="nudge"><div class="nh"><b>Mais uma rodada?</b><button data-act="nudgex" aria-label="Fechar">×</button></div><div class="upr">${ds.map(i => `<button data-act="qadd" data-id="${esc(i.id)}"><span class="ue">${DICO[i.n] || '🥤'}</span><b>${esc(i.n)}</b><small>+ ${brl(fromP(i))}</small></button>`).join('')}</div></div>`);
  setTimeout(() => { const n = $('#nudge'); if (n) n.remove(); }, 20000);
}
function openMsg() {
  sheet(`<div class="in"><h3 class="h" style="font-size:28px">Recado na TV</h3><p class="d">Parabéns, aniversário, uma declaração… Aparece na TV do salão depois que o garçom aprovar.</p>
    <div class="field"><label for="mnome">Seu nome</label><input id="mnome" maxlength="20" value="${esc(S.cname)}" placeholder="Ex.: Lucas"></div>
    <div class="field"><label for="mtxt">Recado <small style="color:var(--mute)">(até 80 letras)</small></label><textarea id="mtxt" maxlength="80" placeholder="Ex.: Feliz aniversário, Ana! 🎉"></textarea></div>
    <div class="field"><label>Foto (opcional)</label><div style="display:flex;gap:10px;align-items:center"><div class="adm-th" id="mph"><span>+</span></div><button class="abtn" data-act="mfoto">Tirar ou escolher foto</button><input type="file" id="mfile" accept="image/*" class="hide"></div></div>
    <div class="nferr" id="merr"></div><div class="addrow"><button class="cta" data-act="msend"><span>Enviar para aprovação</span><span>${MESA}</span></button></div></div>`);
  S.mph = null; const f = $('#mfile'); f.onchange = async () => { const r = f.files[0] && await shrink(f.files[0], 160); if (r) { S.mph = r.url; $('#mph').innerHTML = img(r.url); } };
}
function sendMsg() {
  const n = ($('#mnome').value || '').trim().slice(0, 20), t = ($('#mtxt').value || '').trim().slice(0, 80);
  if (!t) { $('#merr').textContent = 'Escreva o recado.'; return; }
  if (n) { S.cname = n; try { localStorage.setItem('rei-nome', n); } catch (e) { } }
  S.msgs.push({ id: uid(), u: now(), t: now(), where: MESA, nome: n, txt: t, ph: S.mph || null, st: 'pend' }); push(); closeSheet(); toast('Recado enviado. Aparece na TV quando o garçom aprovar.');
}
function approvalsHTML() {
  const ms = S.msgs.filter(m => m.st === 'pend'), ps = S.orders.filter(o => o.ph && o.phSt === 'pend');
  if (!ms.length && !ps.length) return '';
  return `<div class="gcard apv"><h3>Para aprovar na TV <span>${ms.length + ps.length}</span></h3>${ms.map(m => `<div class="apr">${m.ph ? `<img src="${m.ph}" alt="">` : '<span class="apx">💬</span>'}<div><b>${esc(m.where)}${m.nome ? ' · ' + esc(m.nome) : ''}</b><p>${esc(m.txt)}</p></div><button class="ok" data-act="apok" data-k="m" data-id="${m.id}">Aprovar</button><button data-act="apno" data-k="m" data-id="${m.id}">Recusar</button></div>`).join('')}${ps.map(o => `<div class="apr"><img src="${o.ph}" alt=""><div><b>${esc(lbl(o))}</b><p>Foto para aparecer ao lado do nome, no pedido #${o.code}</p></div><button class="ok" data-act="apok" data-k="o" data-id="${o.id}">Aprovar</button><button data-act="apno" data-k="o" data-id="${o.id}">Recusar</button></div>`).join('')}</div>`;
}
function approve(k, id, ok) {
  if (k === 'm') { const m = S.msgs.find(x => x.id === id); if (m) { m.st = ok ? 'ok' : 'no'; m.u = now(); m.at = now(); } }
  else { const o = S.orders.find(x => x.id === id); if (o) { o.phSt = ok ? 'ok' : 'no'; o.u = now(); } }
  push(); renderGarcom(); toast(ok ? 'Aprovado: já aparece na TV' : 'Recusado');
}
const tvMsgs = () => S.msgs.filter(m => m.st === 'ok' && now() - (m.at || m.t) < 15 * 60000).slice(-2);

// ---------- DELIVERY: site próprio, rastreio do cliente, mapa dos motoboys ----------
const LOJA = [-3.8906, -38.4558]; // Rei do Sushi Eusébio (aprox.)
const BAIRROS = [['Centro (Eusébio)', 5, -3.8838, -38.4502], ['Coité', 6, -3.8752, -38.4640], ['Cararu', 7, -3.9020, -38.4410], ['Precabura', 8, -3.8620, -38.4720], ['Lagoinha', 7, -3.9105, -38.4705], ['Messejana (Fortaleza)', 12, -3.8335, -38.4920]];
const MOTOS = { Pedro: 'Honda CG 160 vermelha', Júlio: 'Yamaha Factor preta', Davi: 'Honda Biz azul' };
let LF = null, mapT = null;
function loadLeaflet() {
  if (LF) return LF;
  LF = new Promise((ok, no) => { const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(c); const s = document.createElement('script'); s.src = 'vendor/leaflet/leaflet.js'; s.onload = () => ok(window.L); s.onerror = no; document.head.appendChild(s); });
  return LF;
}
function baseMap(el, center, z) {
  const m = L.map(el, { zoomControl: false, attributionControl: true }).setView(center, z);
  // mapa claro sem chave (Esri Light Gray); se falhar, cai para o OpenStreetMap em tons de cinza
  const esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, referrerPolicy: 'strict-origin-when-cross-origin', attribution: 'Esri, HERE, Garmin, © OpenStreetMap' }).addTo(m);
  const ref = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(m);
  let errs = 0, swapped = false;
  esri.on('tileerror', () => { if (swapped || ++errs < 4) return; swapped = true; m.removeLayer(esri); m.removeLayer(ref); L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', className: 'osmgray', attribution: '© OpenStreetMap' }).addTo(m); });
  return m;
}
const pinI = (cls, txt) => L.divIcon({ className: '', html: `<div class="pin ${cls}">${txt}</div>`, iconSize: [36, 36], iconAnchor: [18, 18] });
// rota "de ruas": vai em L com um desvio no meio, sempre a mesma para o mesmo destino
function rota(a, b, seed) { const r = XSEED(seed), mid = [a[0] + (b[0] - a[0]) * (.35 + r() * .3), a[1]]; const mid2 = [mid[0], a[1] + (b[1] - a[1]) * (.4 + r() * .3)]; return [a, mid, mid2, [b[0], mid2[1]], b]; }
function along(pts, f) { f = Math.max(0, Math.min(1, f)); const seg = []; let tot = 0; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); tot += d; } let k = f * tot; for (let i = 0; i < seg.length; i++) { if (k <= seg[i]) { const t = seg[i] ? k / seg[i] : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]; } k -= seg[i]; } return pts[pts.length - 1]; }
// fases do pedido de entrega (demo acelerada: sai 15 s depois de pronto e leva 90 s)
const RIDE = 90000, WAIT = 15000;
function dPhase(o) { const T = now(); if (!o.readyAt) return { k: 'prep', f: 0 }; const s = o.readyAt + WAIT; if (T < s) return { k: 'pronto', f: 0 }; const f = (T - s) / RIDE; if (f < 1) return { k: 'rota', f }; const v = (T - s - RIDE - 10000) / RIDE; return v < 0 ? { k: 'entregue', f: 1, v: 0 } : v < 1 ? { k: 'entregue', f: 1, v, volta: true } : { k: 'entregue', f: 1, v: 1, loja: true }; }
const dEta = o => { const p = dPhase(o); if (p.k === 'entregue') return 'Entregue'; if (p.k === 'rota') return 'chega em ' + Math.max(1, Math.round((1 - p.f) * 12)) + ' min'; const e = eta(o); return 'chega em ' + ((e ? e[1] : 0) + 12) + '–' + ((e ? e[1] : 0) + 18) + ' min'; };
// ---- checkout do site ----
function openCheckout() {
  const sub = S.cart.reduce((a, c) => a + c.q * c.unit, 0); const p = S.dPre || {};
  const lines = S.cart.map(c => `<div class="line"><div class="t">${c.q}× ${esc(c.n)}<small>${esc(c.opt)}</small></div><span class="money">${brl(c.q * c.unit)}</span></div>`).join('');
  sheet(`<div class="in"><h3 class="h" style="font-size:28px">Finalizar pedido</h3><p class="d">Entrega própria do Rei do Sushi · sem taxa de aplicativo</p>${lines}
    <div class="field"><label for="dnome">Seu nome</label><input id="dnome" maxlength="30" value="${esc(p.nome || S.cname)}" placeholder="Ex.: Lucas"></div>
    <div class="field"><label for="dtel">WhatsApp</label><input id="dtel" inputmode="tel" maxlength="16" value="${esc(p.tel || '')}" placeholder="(85) 9 0000-0000"></div>
    <div class="field"><label for="dbairro">Bairro</label><select id="dbairro" class="dsel">${BAIRROS.map((b, i) => `<option value="${i}" ${+p.b === i ? 'selected' : ''}>${b[0]} · entrega ${brl(b[1])}</option>`).join('')}</select></div>
    <div class="field"><label for="dend">Rua, número e referência</label><input id="dend" maxlength="80" value="${esc(p.end || '')}" placeholder="Ex.: Rua das Flores, 120, casa amarela"></div>
    <div class="field"><label>Pagamento</label><div class="grid2">${['Pix agora', 'Cartão na entrega', 'Dinheiro'].map((m, i) => `<label class="opt"><input type="radio" name="dpay" value="${m}" ${i ? '' : 'checked'}><span class="l">${m}</span></label>`).join('')}</div></div>
    <div class="tot"><span>Pedido</span><span class="money">${brl(sub)}</span></div><div class="tot"><span>Entrega</span><span class="money" id="dfee"></span></div><div class="tot big"><span>Total</span><span class="money" id="dtot"></span></div>
    <div class="nferr" id="derr"></div><div class="addrow"><button class="cta" data-act="dsend"><span>Fazer pedido</span><span class="money" id="dbtn"></span></button></div>
    <p class="d" style="font-size:12px">Você acompanha o preparo e o motoboy no mapa, ao vivo. Na demonstração nada é cobrado.</p></div>`);
  const up = () => { const b = BAIRROS[+$('#dbairro').value]; $('#dfee').textContent = brl(b[1]); $('#dtot').textContent = brl(sub + b[1]); $('#dbtn').textContent = brl(sub + b[1]); }; $('#dbairro').onchange = up; up();
}
function placeDelivery() {
  const nome = $('#dnome').value.trim(), tel = $('#dtel').value.trim(), bi = +$('#dbairro').value, end = $('#dend').value.trim();
  if (!nome || tel.replace(/\D/g, '').length < 10 || !end) { $('#derr').textContent = 'Preencha nome, WhatsApp com DDD e o endereço.'; return; }
  const b = BAIRROS[bi], pay = (document.querySelector('input[name=dpay]:checked') || {}).value || 'Pix agora';
  S.dPre = { nome, tel, b: bi, end }; S.cname = nome; try { localStorage.setItem('rei-dpre', JSON.stringify(S.dPre)); } catch (e) { }
  const sts = [...new Set(S.cart.map(c => c.st))]; const T = now(); const sub = S.cart.reduce((a, c) => a + c.q * c.unit, 0);
  const o = { id: uid(), code: ++S.counter, where: 'Site · ' + b[0], nome, src: 'site', items: S.cart.map(c => ({ n: c.n, opt: c.opt, q: c.q, st: c.st, obs: c.obs })), st: Object.fromEntries(sts.map(s => [s, 'p'])), t0: T, u: T, paid: pay === 'Pix agora', method: pay, total: sub + b[1], lines: S.cart.map(c => ({ n: c.n, opt: c.opt, q: c.q, unit: c.unit })), due: Object.fromEntries(sts.map(s => [s, T + (18 + Math.random() * 20) * 1000])), deliv: { bairro: b[0], end, lat: b[2] + (Math.random() - .5) * .004, lng: b[3] + (Math.random() - .5) * .004, fee: b[1], tel, moto: 'Pedro' } };
  S.orders.push(o); S.mine.push(o.id); S.cart = []; push(); renderCart(); closeSheet();
  try { localStorage.setItem('rei-track', o.id); } catch (e) { } S.track = o.id; location.hash = '#rastreio';
}
// ---- rastreio do cliente ----
let rMap = null, rMk = null, rId = null;
function trackOrder() { const q = new URLSearchParams(location.search).get('o'); const id = S.track || q || (() => { try { return localStorage.getItem('rei-track'); } catch (e) { return null; } })(); return S.orders.find(o => o.id === id) || S.orders.filter(o => o.deliv).sort((a, b) => b.t0 - a.t0)[0]; }
function renderRastreio() {
  const el = $('#v-rastreio'); const o = trackOrder();
  if (!o) { el.innerHTML = `<div class="rtw"><h1 class="fq">Nenhuma entrega em andamento</h1><p class="d">Faça um pedido pelo site para acompanhar aqui.</p><a class="cta2" href="?d=1#cliente">Ir para o site</a></div>`; return; }
  const p = dPhase(o), steps = [['Recebido', true], ['Em preparo', true], ['Saiu para entrega', p.k === 'rota' || p.k === 'entregue'], ['Entregue', p.k === 'entregue']];
  const cur = p.k === 'entregue' ? 3 : p.k === 'rota' ? 2 : 1;
  if (!$('#rmap') || rId !== o.id) {
    rId = o.id; if (rMap) { rMap.remove(); rMap = null; }
    el.innerHTML = `<div class="rtw"><div class="rth"><span>Pedido #${o.code} · ${esc(o.deliv.bairro)}</span><b id="reta"></b></div><div class="rmap" id="rmap"><div class="rload">Carregando o mapa…</div></div><div class="rsteps" id="rsteps"></div><div class="rmoto"><span class="ava">🛵</span><div><b>${esc(o.deliv.moto)}</b><small>${esc(MOTOS[o.deliv.moto] || '')} · placa final 34</small></div><a class="abtn" href="#" onclick="return false">Ligar</a></div><p class="d" style="font-size:12px">Entrega própria do Rei do Sushi. Na demonstração o motoboy é simulado e o trajeto é acelerado.</p></div>`;
    loadLeaflet().then(() => { if (!$('#rmap') || rMap) return; $('#rmap').innerHTML = ''; rMap = baseMap('rmap', [(LOJA[0] + o.deliv.lat) / 2, (LOJA[1] + o.deliv.lng) / 2], 14); const R = rota(LOJA, [o.deliv.lat, o.deliv.lng], o.id); L.polyline(R, { color: '#d7262e', weight: 4, opacity: .35, dashArray: '6 8' }).addTo(rMap); L.marker(LOJA, { icon: pinI('loja', '🍣') }).addTo(rMap); L.marker([o.deliv.lat, o.deliv.lng], { icon: pinI('casa', '🏠') }).addTo(rMap); rMk = L.marker(LOJA, { icon: pinI('moto', '🛵'), zIndexOffset: 500 }).addTo(rMap); rMap.fitBounds(L.latLngBounds(R).pad(.25)); rTick(); }).catch(() => { const m = $('#rmap'); if (m) m.innerHTML = '<div class="rload">Não deu para carregar o mapa agora.</div>'; });
  }
  $('#reta').textContent = dEta(o);
  $('#rsteps').innerHTML = steps.map(([t, ok], i) => `<div class="${ok ? 'ok' : ''} ${i === cur ? 'cur' : ''}"><i></i><span>${t}</span></div>`).join('');
  rTick();
}
function rTick() { const o = trackOrder(); if (!o || !rMk || rId !== o.id) return; const p = dPhase(o); const R = rota(LOJA, [o.deliv.lat, o.deliv.lng], o.id); rMk.setLatLng(p.k === 'rota' || p.k === 'entregue' ? along(R, p.f) : LOJA); }
// ---- mapa dos motoboys (dono) ----
let fMap = null, fMk = {};
const FLEET = () => {
  const T = now(), list = [];
  const demo = [['Júlio', 2, 300000, 'parado'], ['Davi', 3, 240000, 'desvio']];
  let gpsOff = null;
  for (const [n, bi, per, kind] of demo) {
    const b = BAIRROS[bi], R = rota(LOJA, [b[2], b[3]], n); let f = (T % per) / per; let pos, alert = null;
    if (kind === 'parado' && f > .35 && f < .7) { pos = along(R, .35); alert = `Parado há ${Math.round((f - .35) * per / 60000) || 1} min fora do destino`; }
    else if (kind === 'desvio' && f > .15 && f < .35) { const q = along(R, f * 2); pos = [q[0] + .006 * Math.sin((f - .15) * 15), q[1] - .008 * Math.sin((f - .15) * 15)]; alert = 'Saiu da rota da entrega'; }
    else if (kind === 'desvio' && f > .6 && f < .85) { pos = along(R, 1 - (.6 - .5) * 2); alert = `GPS desligado há ${Math.round((f - .6) * per / 60000) || 1} min · entrega fora do bônus`; gpsOff = n; }
    else pos = along(R, f > .5 ? 1 - (f - .5) * 2 : f * 2);
    list.push({ n, pos, dest: b[0], alert, off: gpsOff === n, st: gpsOff === n ? 'Sem sinal do GPS' : f < .5 ? 'Indo entregar' : 'Voltando para a loja' });
  }
  const real = S.orders.filter(o => o.deliv && (dPhase(o).k === 'rota' || dPhase(o).volta));
  if (real.length) real.forEach(o => { const p = dPhase(o), R = rota(LOJA, [o.deliv.lat, o.deliv.lng], o.id); list.unshift(p.volta ? { n: o.deliv.moto, pos: along(R, 1 - p.v), dest: o.deliv.bairro, st: `Voltando da entrega #${o.code} · chega na loja em ${Math.max(1, Math.round((1 - p.v) * 10))} min`, alert: null } : { n: o.deliv.moto, pos: along(R, p.f), dest: o.deliv.bairro, st: `Entregando #${o.code} · ${dEta(o)}`, alert: null }); });
  else list.unshift({ n: 'Pedro', pos: LOJA, dest: '—', st: 'Na loja, esperando pedido', alert: null });
  return list;
};
function renderMotoboys() {
  const el = $('#v-motoboys'); const fl = FLEET();
  if (!$('#fmap')) {
    el.innerHTML = `<div class="fw"><div class="kh"><h1 class="h">Motoboys ao vivo<p>Rei do Sushi · Eusébio · o celular de cada motoboy manda a posição a cada poucos segundos</p></h1></div><div class="fgrid"><div class="fmap" id="fmap"><div class="rload">Carregando o mapa…</div></div><div id="flist"></div></div></div>`;
    fMk = {}; if (fMap) { fMap.remove(); fMap = null; }
    loadLeaflet().then(() => { if (!$('#fmap') || fMap) return; $('#fmap').innerHTML = ''; fMap = baseMap('fmap', LOJA, 13); L.marker(LOJA, { icon: pinI('loja', '🍣') }).addTo(fMap); BAIRROS.forEach(b => L.circleMarker([b[2], b[3]], { radius: 4, color: '#999', weight: 1, fillOpacity: .4 }).bindTooltip(b[0]).addTo(fMap)); fTick(); }).catch(() => { const m = $('#fmap'); if (m) m.innerHTML = '<div class="rload">Não deu para carregar o mapa agora.</div>'; });
  }
  $('#flist').innerHTML = `<div class="kpis" style="grid-template-columns:1fr 1fr"><div class="kpi"><span>Entregas hoje</span><b>${23 + S.orders.filter(o => o.deliv && dPhase(o).k === 'entregue').length}</b></div><div class="kpi"><span>Tempo médio de entrega</span><b>27 min</b></div></div>` +
    fl.map(m => `<div class="fcard ${m.alert ? 'al' : ''} ${m.off ? 'off' : ''}"><span class="ava">🛵</span><div><b>${esc(m.n)}</b><small>${esc(m.st)} · ${esc(m.dest)}</small>${m.alert ? `<em>⚠ ${esc(m.alert)}</em>` : ''}</div></div>`).join('') +
    `<div class="kc frules"><h3>Regras dos motoboys <span>o dono ajusta</span></h3><ul><li><b>GPS desligado durante a entrega:</b> alerta na hora para o dono e a entrega não conta para o bônus do dia.</li><li><b>Parado mais de 5 min fora do destino:</b> alerta para o dono.</li><li><b>Saiu da rota da entrega:</b> alerta para o dono.</li><li><b>Volta para a loja:</b> também é acompanhada; demora fora do normal gera alerta.</li><li><b>Bônus:</b> entregas no prazo e com GPS ligado o tempo todo.</li></ul><table class="pt"><thead><tr><th>Motoboy</th><th>Entregas</th><th>No prazo</th><th>GPS ligado</th></tr></thead><tbody><tr><td><b>Pedro</b></td><td class="nu">11</td><td class="nu">10</td><td class="nu">100%</td></tr><tr><td><b>Júlio</b></td><td class="nu">7</td><td class="nu">5</td><td class="nu">98%</td></tr><tr><td><b>Davi</b></td><td class="nu">5</td><td class="nu">3</td><td class="nu bad">81%</td></tr></tbody></table><p class="rule" style="font-size:12px">O motoboy assina um termo de ciência no início. O GPS é do celular dele, por um app que fica aberto durante o turno.</p></div>` +
    `<p class="rule" style="font-size:12px;color:var(--mute)">Alertas chegam também no WhatsApp do dono. Motoboys e trajetos desta tela são simulados; os pedidos feitos pelo site entram aqui de verdade.</p>`;
  fTick();
}
function fTick() { if (!fMap) return; for (const m of FLEET()) { if (!fMk[m.n]) fMk[m.n] = L.marker(m.pos, { icon: pinI('moto', '🛵'), zIndexOffset: 500 }).bindTooltip(m.n, { permanent: true, direction: 'top', offset: [0, -16], className: 'mtip' }).addTo(fMap); fMk[m.n].setLatLng(m.pos); const e = fMk[m.n].getElement(); if (e) { e.firstChild.classList.toggle('al', !!m.alert); e.firstChild.classList.toggle('off', !!m.off); } } }

// ---------- roteamento ----------
// ---------- GARÇOM ----------
const MESAS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const WAITERS = ['Carlos', 'Júlia', 'Renan'];
const mesaOf = w => { const m = /Mesa (\d+)/.exec(w || ''); return m ? +m[1] : 0; };
function mesaInfo(n) {
  const os = S.orders.filter(o => mesaOf(o.where) === n);
  const open = os.filter(o => !o.paid), prep = os.filter(o => !o.readyAt);
  const call = S.calls.find(c => !c.done && mesaOf(c.where) === n);
  return { os, open, prep, call, total: open.reduce((a, o) => a + o.total, 0) };
}
function renderGarcom() {
  const el = $('#v-garcom'); if (!el) return;
  if (!S.gm) {
    const calls = S.calls.filter(c => !c.done);
    el.innerHTML = `<div class="gw"><div class="gh"><h1 class="h">Garçom</h1><label class="who" style="margin:0">Quem está lançando <select data-waiter>${WAITERS.map(w => `<option ${S.waiter === w ? 'selected' : ''}>${w}</option>`).join('')}</select></label></div>
    <p class="gsub">Lance o pedido pelo celular quando o cliente não quiser usar o QR code. Vai direto pra estação certa da cozinha e pra TV.</p>
    ${calls.length ? `<div class="calls">${calls.map(c => `<div class="call">${esc(c.where)} · ${esc(c.why)} · ${mins(c.t)} min<button data-act="calldone" data-id="${c.id}">Atendido</button></div>`).join('')}</div>` : ''}
    ${approvalsHTML()}
    ${[['Salão', MESAS.slice(0, 9)], ['Área externa', MESAS.slice(9)]].map(([t, ms]) => `<h3 class="gt">${t}</h3><div class="mg">${ms.map(n => { const i = mesaInfo(n); const st = i.call ? 'chama' : i.open.length || i.prep.length ? 'ocup' : ''; return `<button class="mc ${st}" data-act="gmesa" data-n="${n}"><b>${n}</b><span>${i.call ? 'Chamando' : i.prep.length ? 'Em preparo' : i.open.length ? 'Comendo' : 'Livre'}</span>${i.total ? `<em class="money">${brl(i.total)}</em>` : ''}${(() => { const ns = [...new Set(i.os.filter(o => !o.paid || !o.readyAt).map(o => o.nome).filter(Boolean))]; return ns.length ? `<small class="mn">${esc(ns.join(', '))}</small>` : ''; })()}</button>`; }).join('')}</div>`).join('')}
    <p class="gsub" style="margin-top:18px">Verde: livre · amarelo: mesa ocupada · vermelho: cliente chamando.</p></div>`;
    return;
  }
  const n = S.gm, i = mesaInfo(n); const wt = S.wcart.reduce((a, c) => a + c.q * c.unit, 0);
  const cons = i.os.map(o => `<div class="go-o ${o.paid ? 'pg' : ''}"><div class="hd"><b>#${o.code}${o.nome ? ' · ' + esc(o.nome) : ''}</b><span>${o.by ? 'lançado por ' + esc(o.by) : o.src === 'qr' || S.mine.includes(o.id) ? 'pedido pelo QR' : ''}${o.paid ? ' · pago' : ''}</span><span class="st">${o.readyAt ? 'entregue' : Object.keys(o.st).map(k => STN[k].split(' ')[0] + (o.st[k] === 'ok' ? ' ✓' : '')).join(' · ')}</span></div>${o.items.map(it => `<div class="li">${it.q}× ${esc(it.n)}${it.opt ? `<small>${esc(it.opt)}</small>` : ''}</div>`).join('')}<div class="ot money">${brl(o.total)}</div></div>`).join('');
  el.innerHTML = `<div class="gw"><button class="pill" data-act="gback">← Todas as mesas</button>
  <div class="gh" style="margin-top:12px"><h1 class="h">Mesa ${n}</h1><span class="gsub" style="margin:0">${n > 9 ? 'Área externa' : 'Salão'} · ${esc(S.waiter)}</span></div>
  ${i.call ? `<div class="calls"><div class="call">${esc(i.call.why)} · ${mins(i.call.t)} min<button data-act="calldone" data-id="${i.call.id}">Atendido</button></div></div>` : ''}
  <div class="gcard"><h3>Lançar agora</h3><div class="field"><label for="wname">Nome do cliente <small style="color:var(--mute)">(opcional, aparece na TV)</small></label><input id="wname" data-wname maxlength="20" placeholder="Ex.: Carla" value="${esc(S.wnames[n] || '')}"></div>${S.wcart.length ? S.wcart.map(c => `<div class="line"><div class="t">${esc(c.n)}<small>${esc(c.opt)}${c.obs ? ' · “' + esc(c.obs) + '”' : ''}</small><small class="money">${brl(c.unit)}</small></div><div class="qty"><button data-act="wq" data-u="${c.uid}" data-d="-1" aria-label="Menos">−</button><span>${c.q}</span><button data-act="wq" data-u="${c.uid}" data-d="1" aria-label="Mais">+</button></div></div>`).join('') : '<p class="gsub">Nenhum item ainda.</p>'}
    <div class="addrow" style="flex-direction:column;align-items:stretch"><button class="cta" data-act="gpick" style="background:var(--s2);color:var(--ink);border:1px solid var(--line)"><span>+ Adicionar itens</span><span>busca no cardápio</span></button>
    <button class="cta" data-act="gsend" ${S.wcart.length ? '' : 'disabled'}><span>Enviar pra cozinha</span><span class="money">${brl(wt)}</span></button></div></div>
  <div class="gcard"><h3>Consumo da mesa <span class="money">${brl(i.total)} em aberto</span></h3>${cons || '<p class="gsub">Mesa sem consumo.</p>'}
    ${i.total ? `<div class="addrow"><button class="cta gold" data-act="gfechar"><span>Fechar conta</span><span class="money">${brl(i.total)}</span></button></div>` : ''}</div></div>`;
}
function openPicker() {
  const q = S.pq.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const norm = x => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const cs = (q ? ['sushi', 'massas'].flatMap(h => MENU[h].cats) : MENU[S.ph].cats).map(c => ({ ...c, itens: vis(c).filter(i => !i.off && (!q || norm(i.n + ' ' + i.d).includes(q))) })).filter(c => c.itens.length);
  const sh = sheet(`<div class="in"><h3 class="h" style="font-size:28px">Lançar na Mesa ${S.gm}</h3>
    <div class="tabs"><button data-act="ph" data-h="sushi" class="${S.ph === 'sushi' ? 'on' : ''}">Rei do Sushi</button><button data-act="ph" data-h="massas" class="${S.ph === 'massas' ? 'on' : ''}">Massas do Rei</button></div>
    <div class="search" style="margin:0 0 6px"><input id="pq" type="search" placeholder="Digite: temaki, calab, yakis…" value="${esc(S.pq)}" autocomplete="off"></div>
    <div id="plst">${cs.map(c => `<div class="pc">${esc(c.nome)}</div>${c.itens.map(it => `<button class="pr" data-act="pitem" data-id="${esc(it.id)}"><span>${esc(it.n)}</span><span class="money">${it.pizza ? brl(it.m) + ' / ' + brl(it.g) : brl(fromP(it))}</span></button>`).join('')}`).join('') || '<p class="gsub">Nada encontrado.</p>'}</div>
    <div class="addrow"><button class="cta gold" data-act="close"><span>Pronto, voltar pra mesa</span><span>${S.wcart.reduce((a, c) => a + c.q, 0)} itens</span></button></div></div>`);
  const inp = sh.querySelector('#pq'); inp.addEventListener('input', () => { S.pq = inp.value; const pos = inp.selectionStart; openPicker(); const ni = $('#pq'); ni.focus(); try { ni.setSelectionRange(pos, pos); } catch (e) { } });
}
function sendWaiter() {
  if (!S.wcart.length) return; const C = S.wcart; const sts = [...new Set(C.map(c => c.st))]; const T = now();
  const o = { id: uid(), code: ++S.counter, where: 'Mesa ' + S.gm, nome: (S.wnames[S.gm] || '').trim(), by: S.waiter, src: 'garcom', items: C.map(c => ({ n: c.n, opt: c.opt, q: c.q, st: c.st, obs: c.obs })), st: Object.fromEntries(sts.map(x => [x, 'p'])), t0: T, u: T, paid: false, total: C.reduce((a, c) => a + c.q * c.unit, 0), lines: C.map(c => ({ n: c.n, opt: c.opt, q: c.q, unit: c.unit })), due: Object.fromEntries(sts.map(x => [x, T + (18 + Math.random() * 30) * 1000])) };
  S.orders.push(o); S.wcart = []; push(); renderGarcom(); toast(`Pedido #${o.code} da Mesa ${o.where.slice(5)} enviado pra cozinha`);
}
function closeMesa() {
  S.nf = null; S.nfPre = null;
  const n = S.gm, i = mesaInfo(n); const sub = i.total, tx = Math.round(sub * 10) / 100;
  sheet(`<div class="in"><h3 class="h" style="font-size:30px">Fechar Mesa ${n}</h3><div class="tot"><span>Consumo</span><span class="money">${brl(sub)}</span></div><label class="opt"><input type="checkbox" id="gtx" checked><span class="l">Taxa de serviço (10%)</span><span class="r money">${brl(tx)}</span></label><div class="tot big"><span>Total</span><span class="money" id="gtot">${brl(sub + tx)}</span></div>
  ${nfBlock()}
  <div class="addrow" style="flex-direction:column;align-items:stretch"><button class="cta gold" data-act="gpay" data-m="pix"><span>Pix: mostrar QR pro cliente</span><span>sem taxa de maquininha</span></button><button class="cta" data-act="gpay" data-m="cartao" style="background:var(--s2);color:var(--ink);border:1px solid var(--line)"><span>Cartão na maquininha</span><span></span></button></div>
  <p class="d" style="margin-top:10px">A maquininha só passa o cartão; o lançamento fica todo aqui. <button class="lnk" data-act="gpay" data-m="dinheiro">Recebeu em dinheiro?</button></p></div>`);
  const t = $('#gtx'); t.addEventListener('change', () => { $('#gtot').textContent = brl(sub + (t.checked ? tx : 0)); });
}
function payMesa(m) {
  const n = S.gm, i = mesaInfo(n); const tx = $('#gtx') && $('#gtx').checked ? Math.round(i.total * 10) / 100 : 0; const total = i.total + tx;
  const r = readNF(); if (!r.ok) return; S.nf = r.nf; S.nfPre = r.nf ? { doc: r.nf.doc, mail: r.nf.mail } : null;
  const done = () => { i.open.forEach(o => { o.paid = true; o.method = m; o.u = now(); }); push(); closeSheet(); toast(`Mesa ${n} fechada · ${brl(total)} (${m === 'pix' ? 'Pix' : m === 'cartao' ? 'cartão' : 'dinheiro'})${S.nf ? ' · nota no ' + S.nf.tipo + ' enviada' : ''}`); S.gm = null; S.nfPre = null; renderGarcom(); };
  if (m === 'pix') pay(total, done); else done();
}

const VIEWS = ['cliente', 'tv', 'cozinha', 'garcom', 'proposta', 'admin', 'rastreio', 'motoboys'];
function route() {
  closeSheet(); closeReels(); closeBuilder();
  const v = (location.hash || '#cliente').slice(1); S.view = VIEWS.includes(v) ? v : 'cliente';
  VIEWS.forEach(k => $('#v-' + k).classList.toggle('hide', k !== S.view));
  document.querySelectorAll('#bar nav a').forEach(a => a.classList.toggle('on', a.dataset.v === S.view));
  render(); if (S.view !== 'cliente') scrollTo(0, 0);
}
function render() {
  if (S.view === 'cliente') { renderFlow(); renderHouses(); renderModes(); renderCart(); if (!$('#menu').children.length || S.dirtyMenu) { renderMenu(); S.dirtyMenu = false; } }
  if (S.view === 'tv') renderTV();
  if (S.view === 'cozinha') { if (!document.activeElement || !document.activeElement.matches('#v-cozinha input')) renderKitchen(); }
  if (S.view === 'garcom') { if ((!$('#scrim') || !$('#pq')) && document.activeElement?.id !== 'wname') renderGarcom(); }
  if (S.view === 'rastreio') renderRastreio();
  if (S.view === 'motoboys') renderMotoboys();
  if (S.view === 'admin') { if (!$('#scrim') && !(document.activeElement && document.activeElement.matches('#v-admin input,#v-admin select'))) renderAdmin(); }
  if (S.view === 'proposta' && !$('#v-proposta').children.length) { renderProposta(); calcOut(); }
}
addEventListener('hashchange', route);

// ---------- relógio da simulação ----------
let lastSig = '';
setInterval(() => {
  const T = now(); let changed = false;
  for (const o of S.orders) {
    if (o.readyAt) continue;
    if (S.auto && o.due) for (const k in o.st) { if (o.st[k] === 'p' && o.due[k] && T > o.due[k] - 12000) { startSt(o, k); changed = true; } else if (o.st[k] === 'f' && o.due[k] && T > o.due[k]) { finishSt(o, k, Math.round((S.meta[k] * (.55 + Math.random() * .7)) * 10) / 10); changed = true; } }
    if (Object.values(o.st).every(v => v === 'ok')) { o.readyAt = o.readyAt || T; o.u = T; changed = true; if (S.mine.includes(o.id) && S.view === 'cliente') toast(`Pedido #${o.code} pronto! Já está saindo pra mesa`); }
  }
  if (changed) push();
  const od = $('#od'); if (od && changed) { const id = od.dataset.id; showOrder(id); }
  const sig = S.view + changed + Math.floor(T / 15000);
  if (S.view === 'tv') { if (changed || sig !== lastSig) renderTV(); clock(); }
  if (S.view === 'cozinha') { if (changed || T % 5000 < 1000) render(); }
  if (S.view === 'cliente' && changed) renderCart();
  nudgeCheck();
  if (S.view === 'rastreio') renderRastreio();
  if (S.view === 'motoboys' && T % 2000 < 1000) renderMotoboys();
  if (S.view === 'garcom' && changed && !$('#scrim') && document.activeElement?.id !== 'wname') renderGarcom();
  lastSig = sig;
}, 1000);

// ---------- eventos ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) { if (e.target.id === 'scrim') closeSheet(); return; }
  const a = b.dataset.act;
  if (a === 'close') closeSheet();
  if (a === 'dsend') placeDelivery();
  if (a === 'watch') { const o = S.orders.find(x => x.id === b.dataset.id); sheet(`<div class="camv sheetcam">${camEl()}<div class="camov">${camOverlay()}</div></div><div class="in"><p class="d">Câmera da bancada do sushi. Quando o sushiman toca em “Iniciar”, o seu pedido aparece aqui${o ? ' (#' + o.code + ')' : ''}.</p><p class="d" style="font-size:12px">Na demonstração passa um vídeo de exemplo no lugar da câmera.</p></div>`); }
  if (a === 'qadd') { const n = $('#nudge'); if (n) n.remove(); quickAdd(b.dataset.id); }
  if (a === 'nudgex') { const n = $('#nudge'); if (n) n.remove(); }
  if (a === 'msgnew') openMsg();
  if (a === 'mfoto') $('#mfile').click();
  if (a === 'msend') sendMsg();
  if (a === 'cphoto') { bindCph(); $('#cphf').click(); }
  if (a === 'apok' || a === 'apno') approve(b.dataset.k, b.dataset.id, a === 'apok');
  if (a === 'admtab') { S.admTab = b.dataset.t; renderAdmin(); }
  if (a === 'admh') { S.admHouse = b.dataset.h; S.admCat = 'all'; renderAdmin(); }
  if (a === 'admauto') autoTop();
  if (a === 'admnew') openAdmEdit(null);
  if (a === 'admedit') openAdmEdit(b.dataset.id);
  if (a === 'admtop') { const it = ITEMS[b.dataset.id]; if (it) { moSet(it, { top: !it.top }); toast(it.top ? it.n + ' agora é o “Mais pedido” e aparece em primeiro' : 'Selo tirado'); } }
  if (a === 'admdest') { const it = ITEMS[b.dataset.id]; if (it) moSet(it, { dest: !it.dest }); }
  if (a === 'admup' || a === 'admdown') admMove(b.dataset.id, a === 'admup' ? -1 : 1);
  if (a === 'aefoto') $('#aefile').click();
  if (a === 'aesave') admSave();
  if (a === 'aedel') { const it = ITEMS[admEdit.id]; if (it) { moSet(it, { del: true }); closeSheet(); toast(it.n + ' saiu do cardápio'); } }
  if (a === 'reels') { S.ctx = 'cliente'; openReels(0, 'sushi'); }
  if (a === 'fcat') { const c = b.dataset.c; S.ctx = 'cliente'; S.house = c === 'sushi' ? 'sushi' : 'massas'; flowGo('list', c); }
  if (a === 'fgo') { if (b.dataset.c) S.flow.cat = b.dataset.c; flowGo(b.dataset.to); }
  if (a === 'fbuild') { S.ctx = 'cliente'; if (S.flow.cat === 'pizza') openPizza(); else openMassa(); }
  if (a === 'fsug') { S.ctx = 'cliente'; if (S.flow.step !== 'list') flowGo('list'); openReels(0, S.flow.cat); }
  if (a === 'rllista') { closeReels(); if (S.flow.step !== 'list' || S.flow.cat !== rlCat) { S.house = rlCat === 'sushi' ? 'sushi' : 'massas'; flowGo('list', rlCat); } }
  if (a === 'bclose') closeBuilder();
  if (a === 'mbex') { MB.ex = +b.dataset.i; paintMassaB(); }
  if (a === 'mbmassa') { MB.massa = +b.dataset.i; msLast = 'massa'; paintMassaB(); }
  if (a === 'mbmolho') { const i = +b.dataset.i, nm = EXECS()[MB.ex].monte >= 8 ? 2 : 1; if (MB.molho.includes(i)) { if (MB.molho.length > 1) MB.molho = MB.molho.filter(x => x !== i); } else MB.molho = nm === 1 ? [i] : [...MB.molho, i].slice(-2); msLast = 'molho'; paintMassaB(); }
  if (a === 'mbing') { const i = +b.dataset.i; if (MB.ingr.includes(i)) { MB.ingr = MB.ingr.filter(x => x !== i); msLast = ''; } else { MB.ingr.push(i); msLast = 'i' + INGREDIENTES[i]; } paintMassaB(); }
  if (a === 'mbok') mbAdd();
  if (a === 'rlx') closeReels();
  if (a === 'rlpedir') { const it = ITEMS[b.dataset.id]; if (it) { if (!b.dataset.junto && S.rv[it.n]) S.rv[it.n][1]++; S.ctx = 'cliente'; rlPaused = true; clearTimeout(rlTimer); openItem(it.id); } }
  if (a === 'pizza') { S.ctx = S.view === 'garcom' ? 'garcom' : 'cliente'; openPizza(); }
  if (a === 'pzfrom') { closeSheet(); openPizza(b.dataset.f); }
  if (a === 'pzsize') { PZ.size = b.dataset.s; paintPizza(); }
  if (a === 'pzside') { PZ.side = b.dataset.s; paintPizza(); }
  if (a === 'pzing' || a === 'pzrm') { const h = PZ.h[PZ.meio ? PZ.side : 'a'], k = b.dataset.k, c = h.ing[k] || 0; const n = a === 'pzing' ? (c >= 2 ? 2 : c + 1) : c - 1; if (n > c) flyTo(b); if (n > 0) h.ing[k] = n; else delete h.ing[k]; paintPizza(n > c ? (PZ.meio ? PZ.side : 'a') + k : ''); }
  if (a === 'pzborda') { PZ.borda = +b.dataset.i; paintPizza(); }
  if (a === 'pzok') pzAdd();
  if (a === 'massa') { S.ctx = 'cliente'; openMassa(); }
  if (a === 'mspre') massaPreset(+b.dataset.i);
  if (a === 'xgo') { const to = b.dataset.to; const go = h => { if (location.hash !== h) location.hash = h; }; if (['tv', 'cozinha', 'garcom'].includes(to)) go('#' + to); else { go('#cliente'); setTimeout(() => { if (to === 'reels') openReels(0, 'sushi'); if (to === 'pizza') openPizza(); if (to === 'massa') openMassa(); if (to === '3d') openAR('barca', 'Combinado da Barca', 'Barca de 72 peças · ~60 cm', 1); }, 120); } }
  if (a === 'snd') { S.sound = !S.sound; paintSnd(); if (S.sound) { ac(); setTimeout(() => tone(SND.pronto), 60); } }
  if (a === 'house') { S.house = b.dataset.h; S.q = ''; $('#q').value = ''; renderHouses(); renderMenu(); ($('#phone').scrollTop > 200) && ($('#phone').scrollTop = 0); }
  if (a === 'mode') { S.mode = b.dataset.m; try { localStorage.setItem('rei-mode', S.mode); } catch (e) { } renderModes(); renderCart(); toast(MODES.find(m => m.id === S.mode).t); }
  if (a === 'chip') { const s = $('#cat-' + b.dataset.c); if (s) { const ph = $('#phone'); if (matchMedia('(min-width:960px)').matches) ph.scrollTo({ top: s.offsetTop - 60, behavior: 'smooth' }); else scrollTo({ top: s.getBoundingClientRect().top + scrollY - 110, behavior: 'smooth' }); } }
  if (a === 'item') { S.ctx = 'cliente'; openItem(b.dataset.id); }
  if (a === 'pitem') { S.ctx = 'garcom'; openItem(b.dataset.id); }
  if (a === 'gmesa') { S.gm = +b.dataset.n; if (S.wcart.length && S.wcart._m !== S.gm) S.wcart = []; S.wcart._m = S.gm; renderGarcom(); scrollTo(0, 0); }
  if (a === 'gback') { S.gm = null; renderGarcom(); }
  if (a === 'gpick') { S.pq = ''; openPicker(); }
  if (a === 'ph') { S.ph = b.dataset.h; openPicker(); }
  if (a === 'wq') { const c = S.wcart.find(x => x.uid === b.dataset.u); if (c) { c.q += +b.dataset.d; if (c.q <= 0) S.wcart.splice(S.wcart.indexOf(c), 1); } renderGarcom(); }
  if (a === 'gsend') sendWaiter();
  if (a === 'gfechar') closeMesa();
  if (a === 'gpay') payMesa(b.dataset.m);
  if (a === 'q+' || a === 'q-') { cur.q = Math.max(1, cur.q + (a === 'q+' ? 1 : -1)); calc(); }
  if (a === 'add') addItem();
  if (a === '3d') open3D();
  if (a === 'ar3') openAR(b.dataset.k, b.dataset.t, b.dataset.s, 1);
  if (a === 'cart') openCart();
  if (a === 'cq') { const c = S.cart.find(x => x.uid === b.dataset.u); if (c) { c.q += +b.dataset.d; if (c.q <= 0) S.cart = S.cart.filter(x => x !== c); } renderCart(); S.cart.length ? openCart() : closeSheet(); }
  if ((a === 'send' || a === 'paynow') && !needName()) return;
  if (a === 'send') placeOrder(false);
  if (a === 'paynow') { S.nf = null; S.nfPre = null; const t = S.cart.reduce((x, c) => x + c.q * c.unit, 0); pay(t, () => placeOrder(true, 'celular')); }
  if (a === 'payok') payOk && payOk();
  if (a === 'copypix') { const c = b.parentElement.querySelector('code').textContent; (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(() => toast('Código Pix copiado'), () => toast('Copie o código acima')); }
  if (a === 'track') showOrder(b.dataset.id);
  if (a === 'conta') openConta();
  if (a === 'payconta') { S.nf = null; S.nfPre = null; const os = S.orders.filter(o => o.where === MESA && S.mine.includes(o.id) && !o.paid); const sub = os.reduce((x, o) => x + o.total, 0); const t = sub + ($('#tx') && $('#tx').checked ? Math.round(sub * 10) / 100 : 0); pay(t, () => { os.forEach(o => { o.paid = true; o.u = now(); }); push(); sheet(`<div class="done"><div class="d">Pagamento aprovado</div><div class="big" style="font-size:48px">Obrigado!</div><p class="d">Conta da ${MESA} fechada pelo celular. Não precisa esperar o garçom.</p>${nfLine()}${reviewBlock(os[0] ? os[0].id : '')}<div class="addrow"><button class="cta gold" data-act="close"><span>Fechar</span><span></span></button></div></div>`); }); }
  if (a === 'garcom' || a === 'garcom-maq') { S.calls.push({ id: uid(), where: MESA, t: now(), why: a === 'garcom' ? 'Chamou o garçom' : 'Quer pagar com maquininha' }); push(); closeSheet(); toast('Garçom chamado para a ' + MESA + ''); }
  if (a === 'star') star(+b.dataset.n);
  if (a === 'revsend') { const txt = ($('#revt') || {}).value || ''; S.fb.push({ id: uid(), n: +b.dataset.n, t: now(), where: MESA, google: false, txt: txt.slice(0, 400) }); const o = S.orders.find(x => x.id === $('#rev').dataset.o); if (o) o.rated = true; push(); $('#revx').innerHTML = '<p class="d" style="text-align:center">Recebido. O dono vai ver isso agora no painel dele.</p>'; }
  if (a === 'gdone') setTimeout(() => { const x = $('#revx'); if (x) x.innerHTML = '<p class="d" style="text-align:center">Valeu! Abriu o Google numa nova aba.</p>'; }, 300);
  if (a === 'ticket') { const o = S.orders.find(x => x.id === b.dataset.id); if (o) ticket(o, b.dataset.st); }
  if (a === 'ini' || a === 'fin') { const o = S.orders.find(x => x.id === b.dataset.id); if (o) { const k = b.dataset.st; const prev = JSON.parse(JSON.stringify({ st: o.st, ini: o.ini, fim: o.fim, who: o.who, readyAt: o.readyAt })); if (a === 'ini') startSt(o, k); else finishSt(o, k); push(); renderKitchen(); showUndo(o, prev, `${a === 'ini' ? 'Iniciado' : 'Concluído'}: #${o.code} · ${STN[k]}`); } }
  if (a === 'undo' && UNDO) { const { o, prev } = UNDO; Object.assign(o, prev); if (!prev.readyAt) delete o.readyAt; o.u = now(); push(); hideUndo(); renderKitchen(); toast('Desfeito'); }
  if (a === 'stf') { S.stf = b.dataset.s; renderKitchen(); }
  if (a === 'calldone') { const c = S.calls.find(x => x.id === b.dataset.id); if (c) c.done = true; push(); if (S.view === 'garcom') renderGarcom(); else renderKitchen(); }
  if (a === 'pfoto') $('#pfile').click();
  if (a === 'pdel') { drafts.splice(+b.dataset.i, 1); renderDrafts(); }
  if (a === 'ppub') { const d = drafts[+b.dataset.i]; if (!d) return; if (!d.nome || !(+String(d.preco || '').replace(',', '.') > 0)) { toast('Preencha pelo menos o nome e o preço da garrafa'); return; } const p = { id: 'w-' + uid(), u: now(), img: d.img }; for (const k of ['nome', 'tipo', 'uva', 'pais', 'regiao', 'safra', 'descricao', 'harmoniza']) p[k] = (d[k] || '').trim(); p.preco = +String(d.preco).replace(',', '.'); p.taca = +String(d.taca || '').replace(',', '.') || 0; S.products.push(p); drafts.splice(+b.dataset.i, 1); S.dirtyMenu = true; push(); renderKitchen(); toast(`${p.nome} publicado na Carta de vinhos`); }
});
document.addEventListener('input', e => {
  if (e.target.dataset.calc) calcOut();
  if (e.target.id === 'q') { S.q = e.target.value; renderMenu(); }
  if (e.target.dataset.wname !== undefined) S.wnames[S.gm] = e.target.value.slice(0, 20);
  if (e.target.dataset.pf) { const d = drafts[+e.target.dataset.i]; if (d) d[e.target.dataset.pf] = e.target.value; }
});
document.addEventListener('change', e => {
  if (e.target.id === 'auto') S.auto = e.target.checked;
  if (e.target.dataset.adm === 'off') { const it = ITEMS[e.target.dataset.id]; if (it) { moSet(it, { off: !e.target.checked }); toast(e.target.checked ? it.n + ' voltou ao cardápio' : it.n + ': esgotado hoje'); } }
  if (e.target.dataset.waiter !== undefined) { S.waiter = e.target.value; renderGarcom(); }
  if (e.target.dataset.prn) { S.prn[e.target.dataset.prn] = e.target.value; renderKitchen(); }
  if (e.target.dataset.cook) { S.cook[e.target.dataset.cook] = e.target.value; renderKitchen(); }
  if (e.target.dataset.cfg) { const v = parseFloat(String(e.target.value).replace(',', '.')); const k = e.target.dataset.cfg; if (v > 0) { if (k.startsWith('meta.')) S.meta[k.slice(5)] = v; else if (k === 'goal') S.goal = Math.min(100, v); else S[k] = v; } e.target.blur(); renderKitchen(); }
  if (e.target.id === 'pfile') { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) readLabels(fs); }
});
addEventListener('keydown', e => { if (e.key === 'Escape') { if ($('#ar')) closeAR(); else if ($('#scrim')) closeSheet(); else if ($('#rl')) closeReels(); else closeBuilder(); } });
window.addEventListener('message', () => { });
route(); paintPeers(); paintSnd();
}
