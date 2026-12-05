// Agenda de serviços. O tutor chama no WhatsApp; a atendente abre a agenda, vê o dia e marca.
// - Dia: colunas por tipo de serviço (banho, tosa, veterinário…), horários na lateral, vários pets no mesmo horário lado a lado.
// - Semana: um dia por coluna, para achar o dia mais vazio. Celular: lista por horário.
// - Agendar: cliente (busca por nome, pet ou WhatsApp), pet (com alerta da ficha), serviços com preço pelo porte/pelagem/raça,
//   coluna, dia, horário (mostra quantos já tem) e duração.
// - Detalhes: confirmar pelo WhatsApp (Ver mensagem, Copiar, Enviar), Chegou → abre o Caixa preenchido, remarcar, faltou, cancelar.
// - Pagamento lido do pedido: pago, a receber ou ainda não lançado.
// Usa api, $, safe, openDialog, dialogHeader, feedback, storeSettings, activeView do store.js.
(() => {
  const DOW = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'], DOW3 = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const COLORS = [['#2563EB', '#EFF6FF'], ['#9333EA', '#F5F3FF'], ['#059669', '#ECFDF5'], ['#D97706', '#FFFBEB'], ['#DB2777', '#FDF2F8'], ['#0891B2', '#ECFEFF'], ['#65A30D', '#F7FEE7'], ['#DC2626', '#FEF2F2']];
  const ROW = 40; // altura (px) de cada intervalo da grade
  const LOWER = new Set(['da', 'das', 'de', 'do', 'dos', 'e', 'di', 'du', 'del']);
  const nc = s => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR').split(' ')
    .map((w, i) => i && LOWER.has(w) ? w : w.replace(/(^|[-'’])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('pt-BR'))).join(' ');
  const first = s => { const m = String(s || '').match(/\p{L}[\p{L}\p{M}'’-]*/u); return m && !/^contato\s+\d+$/i.test(String(s).trim()) ? nc(m[0]) : ''; };
  const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const dow = iso => new Date(iso + 'T12:00:00').getDay();
  const dm = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7);
  const longDate = iso => `${DOW[dow(iso)]}, ${+iso.slice(8, 10)} de ${MONTHS[+iso.slice(5, 7) - 1]}`;
  const cap = t => t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1);
  const mins = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const hourLabel = t => t.endsWith(':00') ? +t.slice(0, 2) + 'h' : t.replace(':', 'h');
  const weekStart = iso => addDays(iso, -((dow(iso) + 6) % 7)); // semana começa na segunda
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const waLink = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (!d) return ''; if (d.length <= 11) d = '55' + d; return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; };
  const isOwner = () => window.__fpRole === 'owner';
  const narrow = () => window.matchMedia('(max-width: 760px)').matches;

  let settings = null, cur = today(), mode = 'day', appts = [], counts = {}, month = today().slice(0, 7), showCanceled = false, catalog = null, timer = null, boxRef = null, aliveRef = () => false;
  const colOf = key => settings.columns.find(c => c.key === key) || { key, name: key };
  const colorOf = key => COLORS[Math.max(0, settings.columns.findIndex(c => c.key === key)) % COLORS.length];
  const visible = list => list.filter(a => showCanceled || a.status !== 'canceled');

  // ---------- estado do agendamento (etiquetas) ----------
  function stateOf(a) {
    if (a.status === 'requested') return ['req', 'Pedido pelo link'];
    if (a.status === 'canceled') return ['canceled', 'Cancelado'];
    if (a.status === 'no_show') return ['noshow', 'Faltou'];
    if (a.order_id) return a.order_status === 'completed' ? ['done', 'Pronto'] : ['in', 'Na loja'];
    if (a.status === 'confirmed') return ['ok', 'Confirmado'];
    return ['sched', 'Agendado'];
  }
  const payOf = a => a.payment === 'paid' ? ['paid', 'Pago'] : a.payment === 'pending' ? ['due', 'A receber'] : a.payment === 'package' ? ['pkg', 'Pacote'] : a.order_id ? ['none', 'Não lançado no caixa'] : null;
  const TRANSPORT = { pickup: 'Buscar', dropoff: 'Entregar', both: 'Buscar e entregar' };
  const pills = a => { const s = stateOf(a), p = payOf(a);
    return `<span class="fp-ag-pill fp-ag-${s[0]}">${s[1]}</span>${p ? `<span class="fp-ag-pill fp-ag-pay-${p[0]}">${p[1]}</span>` : ''}`
      + (a.package_id && a.payment !== 'package' ? '<span class="fp-ag-pill fp-ag-pay-pkg">Pacote</span>' : '')
      + (a.transport && a.transport !== 'none' ? `<span class="fp-ag-pill fp-ag-tr" title="${TRANSPORT[a.transport]}">${FPIcon('truck')}${a.transport === 'both' ? 'Leva e traz' : TRANSPORT[a.transport]}</span>` : '')
      + (a.series_id ? `<span class="fp-ag-pill fp-ag-rep" title="Repete">${FPIcon('refresh')}</span>` : '')
      + (a.source === 'online' && a.status !== 'requested' ? '<span class="fp-ag-pill fp-ag-rep" title="O tutor marcou pelo link">pelo link</span>' : ''); };
  const svcText = a => (a.services || []).map(s => s.name).join(' + ');

  // ---------- carregar ----------
  async function load(box, alive) {
    boxRef = box; aliveRef = alive;
    settings = await api('/agenda/settings'); if (!alive()) return;
    if (narrow() && mode === 'day') mode = 'list';
    await refresh();
    clearInterval(timer);
    timer = setInterval(() => { if (activeView === 'agenda' && aliveRef() && !$('editorDialog')?.open && !document.hidden) refresh(true).catch(() => {}); }, 30000);
  }
  function rangeNow() { return mode === 'week' ? [weekStart(cur), addDays(weekStart(cur), 6)] : [cur, cur]; }
  let requests = [], runsToday = [];
  async function refresh(quiet) {
    const [from, to] = rangeNow(), m0 = month + '-01', m1 = addDays(addDays(m0, 32).slice(0, 8) + '01', -1);
    const [list, cnt, reqs, tday] = await Promise.all([api(`/appointments?from=${from}&to=${to}`), api(`/appointments/counts?from=${m0}&to=${m1}`),
      api('/appointments/requests').catch(() => []), api(`/appointments?from=${today()}&to=${today()}`).catch(() => [])]);
    if (!aliveRef()) return;
    appts = list; counts = cnt; requests = reqs; runsToday = tday.filter(a => a.transport !== 'none' && !['canceled', 'no_show', 'requested'].includes(a.status)); setBadge(reqs.length);
    if (quiet && $('fpAgMain')) { drawMain(); drawSide(); drawReq(); drawTools(); return; }
    draw();
  }
  // Pedidos pelo link aguardando: faixa no topo da agenda e número no menu.
  function setBadge(n) { document.querySelectorAll('[data-view="agenda"]').forEach(b => { let i = b.querySelector('.fp-ag-badge'); if (!n) { i?.remove(); return; } if (!i) { i = document.createElement('span'); i.className = 'fp-ag-badge'; b.append(i); } i.textContent = n; }); }
  function drawReq() {
    const box = $('fpAgReq'); if (!box) return;
    box.innerHTML = requests.length ? `<div class="fp-ag-reqbar"><b>${requests.length} ${requests.length === 1 ? 'pedido' : 'pedidos'} pelo link aguardando</b>${requests.slice(0, 6).map(a => `<button type="button" class="fp-ag-reqi" data-ag-open-req="${safe(a.id)}">${safe(nc(a.pet_name) || nc(a.customer_name))} · ${DOW3[dow(a.date)]} ${dm(a.date)} ${a.time}</button>`).join('')}</div>` : '';
  }
  function drawTools() {
    const box = $('fpAgTools'); if (!box) return;
    const pend = runsToday.reduce((n, a) => n + (['pickup', 'both'].includes(a.transport) && !a.pickup_done_at ? 1 : 0) + (['dropoff', 'both'].includes(a.transport) && !a.dropoff_done_at ? 1 : 0), 0);
    box.innerHTML = `<button type="button" class="nv-button secondary fp-ag-sm" data-ag-runs>${FPIcon('truck')}Leva e traz${pend ? ` <span class="fp-ag-count">${pend}</span>` : ''}</button>
      <button type="button" class="nv-button secondary fp-ag-sm" data-ag-pkgs>${FPIcon('package')}Pacotes</button>
      <button type="button" class="nv-button secondary fp-ag-sm" data-ag-offers title="O que oferecer ao tutor no link">${FPIcon('gift')}Ofertas</button>`;
  }
  function go(iso) { cur = iso; month = iso.slice(0, 7); refresh(); }

  // ---------- tela ----------
  function draw() {
    const [from, to] = rangeNow();
    const title = mode === 'week' ? `Semana de ${dm(from)} a ${dm(to)}` : cap(longDate(cur));
    boxRef.innerHTML = `<section class="nv-card fp-ag">
      <div class="fp-ag-top">
        <div class="fp-ag-nav"><button type="button" class="nv-button secondary fp-ag-sm" data-ag-step="-1" aria-label="Anterior">‹</button>
          <button type="button" class="nv-button secondary fp-ag-sm" data-ag-today>Hoje</button>
          <button type="button" class="nv-button secondary fp-ag-sm" data-ag-step="1" aria-label="Próximo">›</button>
          <h2>${title}${cur === today() && mode !== 'week' ? ' <small>hoje</small>' : ''}</h2></div>
        <div class="fp-ag-nav"><div class="fp-ag-seg" role="group" aria-label="Visualização">${(narrow() ? [['list', 'Dia'], ['week', 'Semana']] : [['day', 'Dia'], ['week', 'Semana'], ['list', 'Lista']]).map(([k, l]) => `<button type="button" data-ag-mode="${k}" aria-pressed="${mode === k}">${l}</button>`).join('')}</div>
          <span id="fpAgTools" class="fp-ag-nav"></span>
          ${isOwner() ? `<button type="button" class="nv-button secondary fp-ag-sm" data-ag-settings title="Colunas, horário, vagas e link para o tutor">${FPIcon('settings')}</button>` : ''}
          <button type="button" class="nv-button" data-ag-new>+ Agendar</button></div>
      </div>
      <div id="fpAgReq"></div>
      <div class="fp-ag-body"><aside class="fp-ag-side" id="fpAgSide"></aside><div class="fp-ag-main" id="fpAgMain"></div></div></section>`;
    drawSide(); drawMain(); drawReq(); drawTools();
  }
  function drawSide() {
    const box = $('fpAgSide'); if (!box) return;
    const m0 = month + '-01', startPad = (dow(m0) + 6) % 7, days = [];
    for (let i = 0; i < 42; i++) { const d = addDays(m0, i - startPad); days.push(d); }
    const [y, m] = month.split('-').map(Number), prev = (m === 1 ? y - 1 + '-12' : y + '-' + String(m - 1).padStart(2, '0')), next = (m === 12 ? y + 1 + '-01' : y + '-' + String(m + 1).padStart(2, '0'));
    const dayList = visible(appts).filter(a => a.date === cur);
    const byCol = settings.columns.map(c => [c, dayList.filter(a => a.column_key === c.key && a.status !== 'canceled').length]);
    const sum = { n: dayList.filter(a => !['canceled', 'no_show'].includes(a.status)).length, ok: dayList.filter(a => a.status === 'confirmed').length,
      in: dayList.filter(a => a.order_id).length, paid: dayList.filter(a => a.payment === 'paid').length, noshow: dayList.filter(a => a.status === 'no_show').length,
      money: dayList.filter(a => !['canceled', 'no_show'].includes(a.status)).reduce((s, a) => s + (a.total_cents || 0), 0) };
    box.innerHTML = `<div class="fp-ag-cal"><div class="fp-ag-cal-h"><button type="button" data-ag-month="${prev}" aria-label="Mês anterior">‹</button><b>${MONTHS[m - 1]} ${y}</b><button type="button" data-ag-month="${next}" aria-label="Próximo mês">›</button></div>
      <div class="fp-ag-cal-g">${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map(l => `<span class="fp-ag-cal-w">${l}</span>`).join('')}${days.map(d => {
        const n = counts[d] || 0, out = d.slice(0, 7) !== month, closed = settings.closed_weekdays.includes(dow(d));
        return `<button type="button" class="fp-ag-cal-d${out ? ' out' : ''}${d === cur ? ' on' : ''}${d === today() ? ' today' : ''}${closed ? ' closed' : ''}" data-ag-go="${d}" title="${n ? n + ' agendamento(s)' : ''}">${+d.slice(8, 10)}${n ? `<i>${n}</i>` : ''}</button>`; }).join('')}</div></div>
      ${mode === 'week' ? '' : `<div class="fp-ag-cols">${byCol.map(([c, n]) => `<div><span class="fp-ag-dot" style="background:${colorOf(c.key)[0]}"></span>${safe(c.name)}<b>${n}</b></div>`).join('')}</div>
      <div class="fp-ag-sum"><div><small>Agendados</small><b>${sum.n}</b></div><div><small>Confirmados</small><b>${sum.ok}</b></div><div><small>Chegaram</small><b>${sum.in}</b></div><div><small>Pagos</small><b>${sum.paid}</b></div>
        ${sum.noshow ? `<div><small>Faltaram</small><b>${sum.noshow}</b></div>` : ''}${sum.money ? `<div class="wide"><small>Previsto no dia</small><b>${brl(sum.money)}</b></div>` : ''}</div>`}
      <label class="fp-ag-check"><input type="checkbox" data-ag-canceled ${showCanceled ? 'checked' : ''}> Mostrar cancelados</label>`;
  }
  function drawMain() {
    const box = $('fpAgMain'); if (!box) return;
    if (mode === 'week') return drawWeek(box);
    if (mode === 'list') return drawList(box);
    drawDay(box);
  }
  const slots = () => { const out = []; for (let m = mins(settings.open); m < mins(settings.close); m += settings.slot) out.push(hhmm(m)); return out; };
  // Vários pets no mesmo horário: lado a lado (faixas), como na agenda do Google.
  function lanes(list) {
    const ev = list.map(a => ({ a, s: mins(a.time), e: mins(a.time) + a.duration_min })).sort((x, y) => x.s - y.s || y.e - x.e);
    let group = [], end = -1; const out = [];
    const flush = () => { const n = Math.max(...group.map(g => g.lane)) + 1; group.forEach(g => out.push({ ...g, n })); group = []; };
    for (const e of ev) {
      if (group.length && e.s >= end) flush();
      const used = new Set(group.filter(g => g.e > e.s).map(g => g.lane)); let lane = 0; while (used.has(lane)) lane++;
      group.push({ ...e, lane }); end = Math.max(end, e.e);
    }
    if (group.length) flush();
    return out;
  }
  function block(a, style, compact) {
    const [c, bg] = colorOf(a.column_key), st = stateOf(a)[0];
    return `<div role="button" tabindex="0" class="fp-ag-ev fp-ag-ev-${st}${compact ? ' compact' : ''}" style="${style};--c:${c};--bg:${bg}" data-ag-open="${safe(a.id)}" title="${safe(nc(a.pet_name) + ' · ' + nc(a.customer_name) + ' · ' + a.time)}">
      <b>${safe(nc(a.pet_name) || nc(a.customer_name))}</b><span class="fp-ag-ev-t">${a.time}${compact ? '' : ' · ' + a.duration_min + ' min'}</span>
      ${compact ? '' : `<span class="fp-ag-ev-s">${safe(nc(a.customer_name))}${svcText(a) ? ' · ' + safe(svcText(a)) : ''}</span><span class="fp-ag-ev-p">${pills(a)}</span>`}</div>`;
  }
  function drawDay(box) {
    const list = visible(appts).filter(a => a.date === cur), sl = slots(), open = mins(settings.open), H = sl.length * ROW;
    const closed = settings.closed_weekdays.includes(dow(cur));
    const cols = settings.columns.map(c => {
      const mine = list.filter(a => a.column_key === c.key);
      const evs = lanes(mine).map(g => {
        const top = Math.max(0, (g.s - open) / settings.slot * ROW), h = Math.max(ROW - 2, g.a.duration_min / settings.slot * ROW - 3);
        return block(g.a, `top:${top}px;height:${h}px;left:calc(${(g.lane / g.n) * 100}% + 2px);width:calc(${100 / g.n}% - 4px)`, g.n >= 4 || h < 60);
      }).join('');
      const full = c.capacity ? sl.filter(t => mine.filter(a => a.status !== 'canceled' && mins(a.time) <= mins(t) && mins(a.time) + a.duration_min > mins(t)).length >= c.capacity) : [];
      const marks = full.map(t => `<div class="fp-ag-full" style="top:${(mins(t) - open) / settings.slot * ROW}px;height:${ROW}px"></div>`).join('');
      return `<div class="fp-ag-col" data-ag-col="${safe(c.key)}" style="height:${H}px">${marks}${evs}</div>`;
    }).join('');
    const out = list.filter(a => mins(a.time) < open || mins(a.time) >= mins(settings.close));
    const nowLine = cur === today() ? (() => { const n = new Date(), m = n.getHours() * 60 + n.getMinutes(); return m >= open && m < mins(settings.close) ? `<div class="fp-ag-now" style="top:${(m - open) / settings.slot * ROW}px"></div>` : ''; })() : '';
    box.innerHTML = `${closed ? `<p class="fp-ag-note">A loja não abre ${DOW[dow(cur)]} (ajuste nas configurações da agenda). Ainda dá para marcar.</p>` : ''}
      ${out.length ? `<p class="fp-ag-note">Fora do horário: ${out.map(a => `<button type="button" class="fp-linkbtn" data-ag-open="${safe(a.id)}">${safe(nc(a.pet_name))} ${a.time}</button>`).join(', ')}</p>` : ''}
      <div class="fp-ag-grid" style="--cols:${settings.columns.length}">
        <div class="fp-ag-gh"></div>${settings.columns.map(c => { const n = list.filter(a => a.column_key === c.key && a.status !== 'canceled').length; return `<div class="fp-ag-gh"><span class="fp-ag-dot" style="background:${colorOf(c.key)[0]}"></span>${safe(c.name)} <small>${n} ${n === 1 ? 'pet' : 'pets'}${c.capacity ? ` · ${c.capacity} por horário` : ''}</small></div>`; }).join('')}
        <div class="fp-ag-times" style="height:${H}px">${sl.map(t => `<span style="height:${ROW}px">${t.endsWith(':00') ? hourLabel(t) : ''}</span>`).join('')}</div>
        <div class="fp-ag-cols-wrap" style="--row:${ROW}px;--hour:${ROW * 60 / settings.slot}px">${cols}${nowLine}</div>
      </div><p class="nv-help">Clique num horário vazio para agendar ali.</p>`;
  }
  function drawList(box) {
    const list = visible(appts).filter(a => a.date === cur);
    if (!list.length) { box.innerHTML = `<div class="fp-ag-empty"><p>Nenhum agendamento ${cur === today() ? 'hoje' : 'neste dia'}.</p><button type="button" class="nv-button" data-ag-new>+ Agendar</button></div>`; return; }
    const groups = new Map(); list.forEach(a => { if (!groups.has(a.time)) groups.set(a.time, []); groups.get(a.time).push(a); });
    box.innerHTML = `<div class="fp-ag-list">${[...groups].map(([t, l]) => `<div class="fp-ag-lt"><b>${t}</b><small>${l.length} ${l.length === 1 ? 'pet' : 'pets'}</small></div>
      ${l.map(a => { const [c, bg] = colorOf(a.column_key); return `<button type="button" class="fp-ag-li fp-ag-ev-${stateOf(a)[0]}" style="--c:${c};--bg:${bg}" data-ag-open="${safe(a.id)}">
        <div><b>${safe(nc(a.pet_name) || '—')}</b> <small>${safe(colOf(a.column_key).name)} · ${a.duration_min} min</small><br><small>${safe(nc(a.customer_name))}${svcText(a) ? ' · ' + safe(svcText(a)) : ''}</small></div><div class="fp-ag-ev-p">${pills(a)}</div></button>`; }).join('')}`).join('')}</div>`;
  }
  function drawWeek(box) {
    const ws = weekStart(cur), days = Array.from({ length: 7 }, (_, i) => addDays(ws, i)), list = visible(appts);
    box.innerHTML = `<div class="fp-ag-week">${days.map(d => {
      const l = list.filter(a => a.date === d), closed = settings.closed_weekdays.includes(dow(d)), n = l.filter(a => !['canceled', 'no_show'].includes(a.status)).length;
      return `<div class="fp-ag-wd${closed ? ' closed' : ''}${d === today() ? ' today' : ''}"><button type="button" class="fp-ag-wh" data-ag-day="${d}"><span>${DOW3[dow(d)]} ${+d.slice(8, 10)}</span><b>${n}</b><small>${n === 1 ? 'pet' : 'pets'}</small></button>
        <div class="fp-ag-wl">${l.map(a => { const [c, bg] = colorOf(a.column_key); return `<button type="button" class="fp-ag-wi fp-ag-ev-${stateOf(a)[0]}" style="--c:${c};--bg:${bg}" data-ag-open="${safe(a.id)}"><span>${a.time}</span> <b>${safe(nc(a.pet_name) || nc(a.customer_name))}</b></button>`; }).join('') || (closed ? '<small class="nv-help">Fechado</small>' : '')}</div>
        <button type="button" class="fp-ag-wadd" data-ag-new-day="${d}">+ Agendar</button></div>`; }).join('')}</div>
      <div class="fp-ag-legend">${settings.columns.map(c => `<span><span class="fp-ag-dot" style="background:${colorOf(c.key)[0]}"></span>${safe(c.name)}</span>`).join('')}</div>`;
  }

  // ---------- serviços cadastrados e preço pelo pet ----------
  async function loadCatalog() {
    if (catalog) return catalog;
    try { catalog = (await api('/store/sales/service-items')).filter(i => i.active !== false); } catch { catalog = []; }
    return catalog;
  }
  const same = (a, b) => { const x = norm(a), y = norm(b); return !!x && (x === y || ({ mini: 'micro', toy: 'micro' }[x] || x) === ({ mini: 'micro', toy: 'micro' }[y] || y)); };
  function priceFor(item, pet) {
    if (item.price_cents == null) return null;
    const r = item.price_rules || {}; let v = item.price_cents;
    if (pet) { const f = (l, x) => (l || []).find(i => same(i.name, x)); const br = f(r.breed, pet.breed); v += br ? br.cents : (f(r.size, pet.size)?.cents || 0); v += f(r.coat, pet.coat)?.cents || 0; }
    return v;
  }
  const guessCol = services => {
    const t = norm(services.map(s => s.name).join(' ')), has = k => settings.columns.find(c => c.key === k);
    if (/consulta|vacina|vet|exame/.test(t) && has('vet')) return 'vet';
    if (/tosa/.test(t) && !/banho/.test(t) && has('tosa')) return 'tosa';
    if (/tosa/.test(t) && has('tosa') && !/higien/.test(t)) return 'tosa';
    return has('banho') ? 'banho' : settings.columns[0].key;
  };

  // ---------- agendar / editar ----------
  async function openBook(pre = {}, existing = null) {
    if (!settings) settings = await api('/agenda/settings');
    const st = existing ? {
      customer: null, pet: null, petName: existing.pet_name, column: existing.column_key, colTouched: true, date: existing.date, time: existing.time,
      duration: existing.duration_min, services: (existing.services || []).map(s => ({ ...s })), notes: existing.notes || '',
      package_id: existing.package_id || null, transport: existing.transport || 'none', pickup: existing.pickup_time || '', dropoff: existing.dropoff_time || '', address: existing.address || '', every: 0, count: 4,
      km: existing.transport_km ?? null, leg: (existing.services || []).find(x => x.fee)?.price_cents ?? null
    } : { customer: null, pet: null, petName: pre.pet_name || '', column: pre.column || '', colTouched: !!pre.column, date: pre.date || cur, time: pre.time || '', duration: settings.default_duration, services: [], notes: '',
      package_id: null, transport: 'none', pickup: '', dropoff: '', address: '', every: 0, count: 4, km: null, leg: null, alsoCol: '', alsoTime: '', alsoDur: settings.default_duration, alsoTouched: false, alsoSvc: [] };
    const custId = existing?.customer_id || pre.customer_id;
    if (custId) { try { st.customer = await api('/agenda/customers/' + custId); } catch { /* cliente excluído */ } }
    if (st.customer) st.pet = st.customer.pets.find(p => p.id === (existing?.pet_id || pre.pet_id)) || st.customer.pets.find(p => norm(p.name) === norm(st.petName)) || (st.customer.pets.length === 1 && !st.petName ? st.customer.pets[0] : null);
    if (st.pet) st.petName = st.pet.name;
    if (!st.column) st.column = settings.columns[0].key;
    const items = await loadCatalog();
    let pkgs = [], pkgForm = false;
    const loadPkgs = async () => { pkgs = st.customer?.id ? await api('/packages?customer_id=' + st.customer.id).catch(() => []) : []; if (st.package_id && !pkgs.some(p => p.id === st.package_id)) st.package_id = null; };
    // Saldo livre para ESTE agendamento (a reserva dele mesmo não conta).
    const pkgFree = p => p.total_uses - p.used - p.reserved + (existing?.package_id === p.id && !existing.order_id ? 1 : 0);
    await loadPkgs();
    let dayList = [];
    const loadDay = async () => { dayList = (await api(`/appointments?from=${st.date}&to=${st.date}`).catch(() => [])).filter(a => a.status !== 'canceled' && a.id !== existing?.id); };
    await loadDay();

    openDialog(`${dialogHeader(existing ? 'Editar agendamento' : 'Novo agendamento')}<form id="fpAgForm" class="fp-ag-form" autocomplete="off">
      <h3>Tutor</h3><div id="fpAgCust"></div>
      <h3>Animal</h3><div id="fpAgPet"></div>
      <h3>Serviços</h3><div id="fpAgSvc"></div>
      <div id="fpAgPkg"></div>
      <h3>Quando</h3><div id="fpAgWhen"></div>
      ${existing ? '' : '<div id="fpAgAlso"></div>'}
      <h3>Leva e traz</h3><div id="fpAgTr"></div>
      ${existing ? '' : '<h3>Repetir</h3><div id="fpAgRep"></div>'}
      <label class="nv-field">Observações<textarea name="notes" rows="2" maxlength="500" placeholder="Ex.: tutor busca às 12h; usar shampoo dele">${safe(st.notes)}</textarea></label>
      <p id="fpAgErr" class="fp-ag-err" role="alert"></p>
      <div class="nv-row fp-ag-actions"><button type="button" class="nv-button secondary" data-close-dialog>Voltar</button><button class="nv-button" id="fpAgSave">${existing ? 'Salvar' : 'Agendar'}</button></div></form>`);
    const f = $('fpAgForm');

    function drawCust() {
      const box = $('fpAgCust');
      if (st.customer?.id) {
        box.innerHTML = `<div class="fp-ag-picked"><div><b>${safe(nc(st.customer.name))}</b>${st.customer.phone ? ' · ' + safe(st.customer.phone) : ''}</div><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgCustChange">Trocar</button></div>`;
        $('fpAgCustChange').onclick = () => { st.customer = null; st.pet = null; st.petName = ''; st.package_id = null; pkgs = []; drawCust(); drawPet(); drawSvc(); drawPkg(); };
        return;
      }
      if (st.customer?.isNew) {
        box.innerHTML = `<div class="fp-ag-row2"><input id="fpAgNewName" placeholder="Nome do tutor" maxlength="120" value="${safe(st.customer.name || '')}"><input id="fpAgNewPhone" placeholder="WhatsApp (85 9…)" inputmode="tel" maxlength="30" value="${safe(st.customer.phone || '')}"></div><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgBack">Buscar cliente cadastrado</button>`;
        $('fpAgNewName').oninput = e => { st.customer.name = e.target.value; }; $('fpAgNewPhone').oninput = e => { st.customer.phone = e.target.value; };
        $('fpAgBack').onclick = () => { st.customer = null; drawCust(); drawPet(); }; $('fpAgNewName').focus(); return;
      }
      box.innerHTML = `<input id="fpAgSearch" type="search" placeholder="Buscar por nome do tutor, do pet ou WhatsApp" aria-label="Buscar cliente"><div id="fpAgResults" class="fp-ag-results"></div>
        <button type="button" class="nv-button secondary fp-ag-sm" id="fpAgNew">+ Cliente novo</button>`;
      let t; $('fpAgSearch').oninput = e => { clearTimeout(t); t = setTimeout(async () => {
        const term = e.target.value.trim(), out = $('fpAgResults'); if (!out) return; if (term.length < 2) { out.innerHTML = ''; return; }
        const rows = await api('/agenda/customers?q=' + encodeURIComponent(term)).catch(() => []); if (!out.isConnected) return;
        const nt = norm(term);
        out.innerHTML = rows.map(r => { const hitPet = r.pets.find(p => norm(p.name).startsWith(nt));
          return `<button type="button" data-ag-pick="${safe(r.id)}"${hitPet ? ` data-ag-pick-pet="${safe(hitPet.id)}"` : ''}><b>${safe(nc(r.name))}</b> <small>${safe(r.phone || 'sem telefone')}</small>${r.pets.length ? `<br><small>${FPIcon('paw')} ${r.pets.map(p => safe(nc(p.name))).join(', ')}</small>` : ''}</button>`; }).join('')
          || '<p class="nv-help">Ninguém encontrado. Use "+ Cliente novo".</p>';
        out.querySelectorAll('[data-ag-pick]').forEach(b => b.onclick = async () => { const r = rows.find(x => x.id === b.dataset.agPick); st.customer = r; st.pet = r.pets.find(p => p.id === b.dataset.agPickPet) || (r.pets.length === 1 ? r.pets[0] : null); st.petName = st.pet?.name || ''; if (!st.address) st.address = r.address || ''; reprice(); drawCust(); drawPet(); drawSvc(); await loadPkgs(); drawPkg(); drawTr(); });
      }, 220); };
      $('fpAgNew').onclick = () => { const term = $('fpAgSearch').value.trim(); st.customer = /\d{4,}/.test(term) ? { isNew: true, phone: term } : { isNew: true, name: term }; drawCust(); drawPet(); };
      $('fpAgSearch').focus();
    }
    function drawPet() {
      const box = $('fpAgPet'), pets = st.customer?.pets || [];
      const alert = st.pet && (st.pet.temperament || st.pet.notes) ? `<div class="fp-ag-alert">${FPIcon('alert')}<div>${st.pet.temperament ? `<b>${safe(st.pet.temperament)}</b>` : ''}${st.pet.temperament && st.pet.notes ? ' · ' : ''}${safe(st.pet.notes || '')}</div></div>` : '';
      box.innerHTML = `${pets.length ? `<div class="fp-ag-chips">${pets.map(p => `<button type="button" class="fp-ag-chip${st.pet?.id === p.id ? ' on' : ''}" data-ag-pet="${safe(p.id)}"><b>${safe(nc(p.name))}</b><small>${safe([p.breed, p.size].filter(Boolean).join(' · '))}</small></button>`).join('')}<button type="button" class="fp-ag-chip${!st.pet && (st.petName || st.otherPet) ? ' on' : ''}" data-ag-pet="">+ Outro</button></div>` : ''}
        ${!pets.length || (!st.pet && (st.petName || st.otherPet)) ? `<input id="fpAgPetName" placeholder="Nome do animal" maxlength="80" value="${safe(st.pet ? '' : st.petName)}">` : ''}${alert}`;
      box.querySelectorAll('[data-ag-pet]').forEach(b => b.onclick = () => { st.pet = pets.find(p => p.id === b.dataset.agPet) || null; st.petName = st.pet?.name || ''; st.otherPet = !st.pet; reprice(); drawPet(); drawSvc(); if (!st.pet) $('fpAgPetName')?.focus(); });
      if ($('fpAgPetName')) $('fpAgPetName').oninput = e => { st.petName = e.target.value; };
    }
    function reprice() { st.services.forEach(s => { if (s.catalog_id && s.auto !== false) { const i = items.find(x => x.id === s.catalog_id); if (i) s.price_cents = priceFor(i, st.pet); } }); }
    function drawSvc() {
      const box = $('fpAgSvc'), on = i => st.services.some(s => s.catalog_id === i.id);
      const main = items.filter(i => !i.addon), extra = items.filter(i => i.addon);
      const chip = i => { const p = priceFor(i, st.pet); return `<button type="button" class="fp-ag-chip${on(i) ? ' on' : ''}" data-ag-svc="${safe(i.id)}"><b>${on(i) ? '✓ ' : ''}${safe(i.name)}</b><small>${p != null ? brl(p) : 'sem preço'}</small></button>`; };
      const charged = st.services.filter(s => !(st.package_id && s.pkg));
      const total = charged.every(s => s.price_cents != null) && st.services.length ? charged.reduce((a, s) => a + s.price_cents, 0) : null;
      box.innerHTML = `${items.length > 12 ? `<input type="search" id="fpAgSvcFilter" placeholder="Filtrar serviços (banho, tosa, hidratação…)" value="${safe(st.svcFilter || '')}">` : ''}
        <div id="fpAgSvcChips">${main.length ? `<div class="fp-ag-chips">${main.map(chip).join('')}</div>` : ''}${extra.length ? `<small class="nv-help">Adicionais</small><div class="fp-ag-chips">${extra.map(chip).join('')}</div>` : ''}</div>
        <div class="fp-ag-row2"><input id="fpAgSvcFree" placeholder="${items.length ? 'Outro serviço (opcional)' : 'Serviço (ex.: banho de cheiro)'}" maxlength="120"><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgSvcAdd">Adicionar</button></div>
        ${st.services.length ? `<div class="fp-ag-svclist">${st.services.map((s, n) => `<span class="${st.package_id && s.pkg ? 'pkg' : ''}">${safe(s.name)}${st.package_id && s.pkg ? ' <b>pacote</b>' : s.price_cents != null ? ' <b>' + brl(s.price_cents) + '</b>' : ''}${st.package_id ? `<button type="button" class="fp-ag-pkgtog" data-ag-svc-pkg="${n}" title="${s.pkg ? 'Cobrar à parte' : 'Pelo pacote'}">${s.pkg ? 'cobrar' : 'pacote'}</button>` : ''}<button type="button" data-ag-svc-del="${n}" aria-label="Tirar">×</button></span>`).join('')}${total != null ? `<span class="fp-ag-total">${st.package_id ? 'A cobrar' : 'Total'} ${brl(total)}</span>` : ''}</div>` : ''}
        ${st.pet && items.some(i => (i.price_rules?.size || []).length || (i.price_rules?.breed || []).length) ? `<small class="nv-help">Preços para ${safe(nc(st.pet.name))} (porte, pelagem e raça da ficha).</small>` : ''}`;
      const filt = () => { const t = norm(st.svcFilter || ''); box.querySelectorAll('[data-ag-svc]').forEach(b => { b.hidden = t && !norm(items.find(i => i.id === b.dataset.agSvc)?.name).includes(t); }); };
      if ($('fpAgSvcFilter')) { $('fpAgSvcFilter').oninput = e => { st.svcFilter = e.target.value; filt(); }; filt(); }
      box.querySelectorAll('[data-ag-svc]').forEach(b => b.onclick = () => {
        const i = items.find(x => x.id === b.dataset.agSvc), at = st.services.findIndex(s => s.catalog_id === i.id);
        if (at >= 0) st.services.splice(at, 1); else st.services.push({ catalog_id: i.id, name: i.name, price_cents: priceFor(i, st.pet) });
        if (!st.colTouched && st.services.length) st.column = guessCol(st.services);
        drawSvc(); drawWhen();
      });
      box.querySelectorAll('[data-ag-svc-del]').forEach(b => b.onclick = () => { st.services.splice(+b.dataset.agSvcDel, 1); drawSvc(); });
      box.querySelectorAll('[data-ag-svc-pkg]').forEach(b => b.onclick = () => { const x = st.services[+b.dataset.agSvcPkg]; x.pkg = !x.pkg; drawSvc(); });
      const addFree = () => { const v = $('fpAgSvcFree').value.trim(); if (!v) return; st.services.push({ name: v, price_cents: null }); if (!st.colTouched) st.column = guessCol(st.services); drawSvc(); drawWhen(); };
      $('fpAgSvcAdd').onclick = addFree; $('fpAgSvcFree').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addFree(); } };
    }
    function drawWhen() {
      const box = $('fpAgWhen'), col = colOf(st.column);
      const busy = t => dayList.filter(a => a.column_key === st.column && mins(a.time) <= mins(t) && mins(a.time) + a.duration_min > mins(t)).length;
      const sl = slots(); if (st.time && !sl.includes(st.time)) sl.push(st.time), sl.sort();
      const durs = [...new Set([30, 60, 90, 120, 180, st.duration])].sort((a, b) => a - b);
      const closed = settings.closed_weekdays.includes(dow(st.date));
      box.innerHTML = `<div class="fp-ag-chips">${settings.columns.map(c => `<button type="button" class="fp-ag-chip fp-ag-colchip${st.column === c.key ? ' on' : ''}" data-ag-colpick="${safe(c.key)}" style="--c:${colorOf(c.key)[0]}"><b>${safe(c.name)}</b></button>`).join('')}</div>
        <div class="fp-ag-row2"><label class="nv-field">Dia<input type="date" id="fpAgDate" value="${st.date}"></label>
          <label class="nv-field">Duração<select id="fpAgDur">${durs.map(d => `<option value="${d}"${d === st.duration ? ' selected' : ''}>${d < 60 ? d + ' min' : (d / 60 | 0) + 'h' + (d % 60 ? d % 60 : '')}</option>`).join('')}</select></label></div>
        <small class="nv-help">${longDate(st.date)}${closed ? ' · a loja não abre neste dia' : ''} · horários de ${safe(col.name)}${col.capacity ? ` (até ${col.capacity} por horário)` : ''}: o número é quantos pets já estão marcados.</small>
        <div class="fp-ag-times-pick">${sl.map(t => { const n = busy(t), full = col.capacity && n >= col.capacity; return `<button type="button" class="fp-ag-tp${st.time === t ? ' on' : ''}${full ? ' full' : ''}" data-ag-time="${t}">${t}${n ? `<small>${n}</small>` : ''}</button>`; }).join('')}</div>`;
      box.querySelectorAll('[data-ag-colpick]').forEach(b => b.onclick = () => { st.column = b.dataset.agColpick; st.colTouched = true; drawWhen(); drawAlso(); });
      box.querySelectorAll('[data-ag-time]').forEach(b => b.onclick = () => { st.time = b.dataset.agTime; drawWhen(); drawAlso(); drawRep(); });
      $('fpAgDate').onchange = async e => { if (!e.target.value) return; st.date = e.target.value; await loadDay(); drawWhen(); drawRep(); };
      $('fpAgDur').onchange = e => { st.duration = +e.target.value; drawAlso(); };
    }
    function drawPkg() {
      const box = $('fpAgPkg'); if (!box) return;
      if (!st.customer?.id) { box.innerHTML = ''; return; }
      const active = pkgs.filter(p => !p.canceled_at && (pkgFree(p) > 0 || p.id === st.package_id));
      box.innerHTML = `<div class="fp-ag-pkgbox"><div class="fp-ag-pkgh"><b>${FPIcon('package')}Pacote</b>${active.length ? '' : '<small class="nv-help">Este tutor não tem pacote com saldo.</small>'}<button type="button" class="fs-link fp-ag-link" id="fpAgPkgNew">${pkgForm ? 'Fechar' : '+ Novo pacote'}</button></div>
        ${active.length ? `<div class="fp-ag-chips"><button type="button" class="fp-ag-chip${!st.package_id ? ' on' : ''}" data-ag-pkg=""><b>Sem pacote</b><small>cobra no caixa</small></button>${active.map(p => `<button type="button" class="fp-ag-chip${st.package_id === p.id ? ' on' : ''}" data-ag-pkg="${safe(p.id)}"><b>${safe(p.name)}</b><small>${pkgFree(p)} de ${p.total_uses} livres${p.pet_name ? ' · ' + safe(nc(p.pet_name)) : ''}${p.expires_on ? ' · vence ' + dm(p.expires_on) : ''}</small></button>`).join('')}</div>` : ''}
        ${pkgForm ? `<div class="fp-ag-pkgform"><div class="fp-ag-row2"><input id="fpAgPkName" maxlength="80" placeholder="Nome (ex.: Banho de cheiro Nv3)" value="${safe(st.services[0]?.name ? 'Pacote ' + st.services[0].name : '')}"><input id="fpAgPkN" inputmode="numeric" maxlength="3" placeholder="Qtd. de usos" value="4"></div>
          <div class="fp-ag-row2"><input id="fpAgPkPrice" inputmode="decimal" placeholder="Valor pago (opcional)"><label class="nv-field">Vence em (opcional)<input type="date" id="fpAgPkExp"></label></div>
          <small class="nv-help">O pagamento do pacote é feito no Caixa, como hoje. Aqui fica o saldo: cada atendimento pelo pacote gasta 1 quando o pet chega.</small>
          <button type="button" class="nv-button secondary fp-ag-sm" id="fpAgPkSave">Criar pacote${st.pet ? ' para ' + safe(nc(st.pet.name)) : ''}</button></div>` : ''}</div>`;
      box.querySelectorAll('[data-ag-pkg]').forEach(b => b.onclick = () => { st.package_id = b.dataset.agPkg || null; if (st.package_id && !st.services.some(x => x.pkg) && st.services[0]) st.services[0].pkg = true; drawPkg(); drawSvc(); });
      $('fpAgPkgNew').onclick = () => { pkgForm = !pkgForm; drawPkg(); };
      $('fpAgPkSave')?.addEventListener('click', async ev => {
        const name = $('fpAgPkName').value.trim(), n = parseInt($('fpAgPkN').value, 10), price = $('fpAgPkPrice').value.trim();
        if (!name || !(n > 0)) { $('fpAgErr').textContent = 'Informe o nome e a quantidade de usos do pacote.'; return; }
        const cents = price ? Math.round(parseFloat(price.replace(/\./g, '').replace(',', '.')) * 100) : null;
        ev.target.disabled = true;
        try {
          const pk = await api('/packages', 'POST', { customer_id: st.customer.id, pet_id: st.pet?.id || null, name, total_uses: n, price_cents: Number.isFinite(cents) ? cents : null, expires_on: $('fpAgPkExp').value || null });
          pkgForm = false; await loadPkgs(); st.package_id = pk.id; if (!st.services.some(x => x.pkg) && st.services[0]) st.services[0].pkg = true; $('fpAgErr').textContent = ''; drawPkg(); drawSvc();
          feedback(`Pacote "${pk.name}" criado com ${pk.total_uses} usos.`);
        } catch (e) { ev.target.disabled = false; $('fpAgErr').textContent = e.message; }
      });
    }
    function drawTr() {
      const box = $('fpAgTr'); if (!box) return;
      const t0 = st.time ? mins(st.time) : null;
      if (st.transport !== 'none') { if (!st.pickup && t0 != null && ['pickup', 'both'].includes(st.transport)) st.pickup = hhmm(Math.max(0, t0 - 30)); if (!st.dropoff && t0 != null && ['dropoff', 'both'].includes(st.transport)) st.dropoff = hhmm(Math.min(23 * 60 + 30, t0 + st.duration)); if (!st.address) st.address = st.customer?.address || ''; }
      box.innerHTML = `<div class="fp-ag-chips">${[['none', 'Não'], ['pickup', 'Só buscar'], ['dropoff', 'Só entregar'], ['both', 'Buscar e entregar']].map(([k, l]) => `<button type="button" class="fp-ag-chip${st.transport === k ? ' on' : ''}" data-ag-tr="${k}"><b>${l}</b></button>`).join('')}</div>
        ${st.transport !== 'none' ? `<div class="fp-ag-row2">${['pickup', 'both'].includes(st.transport) ? `<label class="nv-field">Buscar às<input type="time" id="fpAgPick" value="${st.pickup}"></label>` : ''}${['dropoff', 'both'].includes(st.transport) ? `<label class="nv-field">Entregar às<input type="time" id="fpAgDrop" value="${st.dropoff}"></label>` : ''}</div>
          <input id="fpAgAddr" maxlength="300" placeholder="Endereço com número e bairro (ou CEP)" value="${safe(st.address)}">
          <div class="fp-ag-row2"><input id="fpAgPin" maxlength="500" placeholder="Ou cole o pin / localização que o tutor mandou no WhatsApp"><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgQuote">Calcular taxa</button></div>
          <div id="fpAgQuoteOut" class="fp-ag-quote">${st.km != null ? quoteText() : ''}</div>` : ''}`;
      box.querySelectorAll('[data-ag-tr]').forEach(b => b.onclick = () => { st.transport = b.dataset.agTr; if (st.transport === 'none') { st.pickup = ''; st.dropoff = ''; st.km = null; st.leg = null; } applyFees(); drawTr(); if (st.transport !== 'none' && st.km == null && (st.address || st.customer?.id)) calcQuote(); });
      $('fpAgQuote')?.addEventListener('click', () => calcQuote(true));
      if ($('fpAgAddr')) $('fpAgAddr').onchange = () => calcQuote();
      if ($('fpAgPick')) $('fpAgPick').onchange = e => { st.pickup = e.target.value; };
      if ($('fpAgDrop')) $('fpAgDrop').onchange = e => { st.dropoff = e.target.value; };
      if ($('fpAgAddr')) $('fpAgAddr').oninput = e => { st.address = e.target.value; };
    }
    // Taxa do leva e traz: distância de carro da loja até o tutor e valor por trecho (buscar e entregar = 2 trechos).
    function quoteText() { const legs = st.transport === 'both' && st.perLeg ? 2 : 1; return `<b>${String(st.km).replace('.', ',')} km</b>${st.approx ? ' (aprox.)' : ''} · ${st.leg != null ? (legs > 1 ? `${brl(st.leg)} por trecho · <b>${brl(st.leg * legs)}</b> buscar e entregar` : `taxa <b>${brl(st.leg)}</b>${st.transport === 'both' ? ' (buscar e entregar)' : ''}`) : 'sem faixa na tabela'}${st.geoSource === 'gps' ? ' · localização do celular' : st.geoSource === 'pin' ? ' · pelo pin' : ''}`; }
    function applyFees() {
      st.services = st.services.filter(x => !x.fee);
      if (st.transport === 'none' || st.km == null || st.leg == null) { drawSvc(); return; }
      const k = String(st.km).replace('.', ',') + ' km';
      if (st.transport === 'both' && st.perLeg) { st.services.push({ name: `Leva e traz · buscar (${k})`, price_cents: st.leg, fee: true }); st.services.push({ name: `Leva e traz · entregar (${k})`, price_cents: st.leg, fee: true }); }
      else st.services.push({ name: `Leva e traz · ${{ pickup: 'buscar', dropoff: 'entregar', both: 'buscar e entregar' }[st.transport]} (${k})`, price_cents: st.leg, fee: true });
      drawSvc();
    }
    async function calcQuote(manual) {
      const out = $('fpAgQuoteOut'); if (!out) return;
      const pin = $('fpAgPin')?.value.trim(); st.address = $('fpAgAddr')?.value.trim() ?? st.address;
      if (!pin && !st.address && !st.customer?.id) { if (manual) out.innerHTML = '<span class="fp-ag-danger">Digite o endereço ou cole o pin.</span>'; return; }
      out.textContent = 'Calculando a distância…';
      try {
        const r = await api('/agenda/transport-quote', 'POST', { ...(st.customer?.id ? { customer_id: st.customer.id } : {}), ...(st.address ? { address: st.address } : {}), ...(pin ? { pin } : {}) });
        st.km = r.km; st.leg = r.per_leg_cents; st.perLeg = !!r.per_leg; st.approx = r.approx; st.geoSource = r.source; applyFees(); if ($('fpAgQuoteOut')) $('fpAgQuoteOut').innerHTML = quoteText();
      } catch (e) { st.km = null; st.leg = null; applyFees(); if ($('fpAgQuoteOut')) $('fpAgQuoteOut').innerHTML = `<span class="fp-ag-danger">${safe(e.message)}</span> A taxa pode ser lançada à mão como serviço.`; }
    }
    // Junto no mesmo atendimento: "Vai querer tosa também?" — entra na outra coluna logo depois, no mesmo cadastro.
    function alsoDefaultTime() { if (!st.time) return ''; const m = mins(st.time) + st.duration, r = Math.ceil((m - mins(settings.open)) / settings.slot) * settings.slot + mins(settings.open); return hhmm(Math.min(r, mins(settings.close) - settings.slot)); }
    function drawAlso() {
      const box = $('fpAgAlso'); if (!box) return;
      const others = settings.columns.filter(c => c.key !== st.column);
      if (!others.length) { box.innerHTML = ''; return; }
      if (st.alsoCol && (st.alsoCol === st.column || !others.some(c => c.key === st.alsoCol))) { st.alsoCol = ''; st.alsoSvc = []; }
      if (st.alsoCol && !st.alsoTouched) st.alsoTime = alsoDefaultTime();
      const key = c => norm(c.name).split(/\s+/)[0], kw = n => norm(n).split(/\s+/)[0];
      const col = others.find(c => c.key === st.alsoCol);
      const its = col ? items.filter(i => norm(i.name).includes(key(col))) : [];
      const busy = t => dayList.filter(a => a.column_key === st.alsoCol && mins(a.time) <= mins(t) && mins(a.time) + a.duration_min > mins(t)).length;
      const tosa = others.find(c => kw(c.name) === 'tosa'), main = colOf(st.column);
      const q1 = others.length === 1 ? others[0] : tosa && kw(main.name) === 'banho' ? tosa : null;
      box.innerHTML = `<div class="fp-ag-alsobox"><b>${q1 ? `Vai querer ${safe(q1.name.toLocaleLowerCase('pt-BR'))} também?` : 'Vai fazer outro serviço logo depois?'}</b>
        <div class="fp-ag-chips"><button type="button" class="fp-ag-chip${!st.alsoCol ? ' on' : ''}" data-ag-also=""><b>Não</b></button>${others.map(c => `<button type="button" class="fp-ag-chip fp-ag-colchip${st.alsoCol === c.key ? ' on' : ''}" style="--c:${colorOf(c.key)[0]}" data-ag-also="${safe(c.key)}"><b>${others.length === 1 ? 'Sim, ' + safe(c.name.toLocaleLowerCase('pt-BR')) : safe(c.name)}</b></button>`).join('')}</div>
        ${col ? `${its.length ? `<div class="fp-ag-chips">${its.map(i => { const on = st.alsoSvc.some(x => x.catalog_id === i.id), p = priceFor(i, st.pet); return `<button type="button" class="fp-ag-chip${on ? ' on' : ''}" data-ag-also-svc="${safe(i.id)}"><b>${on ? '✓ ' : ''}${safe(i.name)}</b><small>${p != null ? brl(p) : 'sem preço'}</small></button>`; }).join('')}</div>` : ''}
          <div class="fp-ag-row2"><label class="nv-field">${safe(col.name)} às<select id="fpAgAlsoTime">${slots().map(t => { const n = busy(t); return `<option value="${t}"${st.alsoTime === t ? ' selected' : ''}>${t}${n ? ` (${n} marcado${n > 1 ? 's' : ''})` : ''}</option>`; }).join('')}</select></label>
            <label class="nv-field">Duração<select id="fpAgAlsoDur">${[30, 60, 90, 120, 180].map(d => `<option value="${d}"${st.alsoDur === d ? ' selected' : ''}>${d < 60 ? d + ' min' : (d / 60 | 0) + 'h' + (d % 60 ? d % 60 : '')}</option>`).join('')}</select></label></div>
          <small class="nv-help">Entra na coluna ${safe(col.name)}, no mesmo atendimento: quando o pet chegar, um "Chegou" só abre o caixa com tudo.</small>` : ''}</div>`;
      box.querySelectorAll('[data-ag-also]').forEach(b => b.onclick = () => { st.alsoCol = b.dataset.agAlso; st.alsoSvc = []; st.alsoTouched = false; drawAlso(); });
      box.querySelectorAll('[data-ag-also-svc]').forEach(b => b.onclick = () => { const i = items.find(x => x.id === b.dataset.agAlsoSvc), at = st.alsoSvc.findIndex(x => x.catalog_id === i.id); if (at >= 0) st.alsoSvc.splice(at, 1); else st.alsoSvc.push({ catalog_id: i.id, name: i.name, price_cents: priceFor(i, st.pet) }); drawAlso(); });
      if ($('fpAgAlsoTime')) $('fpAgAlsoTime').onchange = e => { st.alsoTime = e.target.value; st.alsoTouched = true; };
      if ($('fpAgAlsoDur')) $('fpAgAlsoDur').onchange = e => { st.alsoDur = +e.target.value; };
    }
    function drawRep() {
      const box = $('fpAgRep'); if (!box) return;
      box.innerHTML = `<div class="fp-ag-row2"><select id="fpAgEvery"><option value="0">Não repetir</option>${[[7, 'Toda semana'], [14, 'A cada 15 dias'], [21, 'A cada 3 semanas'], [28, 'A cada 4 semanas']].map(([d, l]) => `<option value="${d}"${st.every === d ? ' selected' : ''}>${l}</option>`).join('')}</select>
        ${st.every ? `<select id="fpAgCount">${Array.from({ length: 11 }, (_, i) => i + 2).map(n => `<option value="${n}"${st.count === n ? ' selected' : ''}>${n} vezes</option>`).join('')}</select>` : ''}</div>
        ${st.every ? `<small class="nv-help">Marca ${st.count} vezes, de ${dm(st.date)} até ${dm(addDays(st.date, st.every * (st.count - 1)))}, sempre às ${st.time || '—'}.${st.package_id ? ' Usa o pacote enquanto houver saldo.' : ''}</small>` : ''}`;
      $('fpAgEvery').onchange = e => { st.every = +e.target.value; drawRep(); };
      if ($('fpAgCount')) $('fpAgCount').onchange = e => { st.count = +e.target.value; drawRep(); };
    }
    drawCust(); drawPet(); drawSvc(); drawPkg(); drawWhen(); drawAlso(); drawTr(); drawRep();

    f.onsubmit = async e => {
      e.preventDefault(); const err = $('fpAgErr'), btn = $('fpAgSave'); err.textContent = '';
      st.notes = f.elements.notes.value.trim();
      if (!st.customer) return void (err.textContent = 'Escolha o tutor (ou "+ Cliente novo").');
      if (st.customer.isNew && String(st.customer.name || '').trim().length < 2) return void (err.textContent = 'Informe o nome do tutor.');
      if (!st.pet && !String(st.petName || '').trim() && window.__fpNiche === 'pet') return void (err.textContent = 'Escolha ou digite o nome do animal.');
      if (!st.time) return void (err.textContent = 'Escolha o horário.');
      const col = colOf(st.column), n = dayList.filter(a => a.column_key === st.column && mins(a.time) <= mins(st.time) && mins(a.time) + a.duration_min > mins(st.time)).length;
      if (col.capacity && n >= col.capacity && !confirm(`${col.name} às ${st.time} já tem ${n} pets (limite ${col.capacity}). Marcar mesmo assim?`)) return;
      btn.disabled = true;
      try {
        if (st.customer.isNew) { const c = await api('/customers', 'POST', { name: st.customer.name.trim(), phone: String(st.customer.phone || '').trim() }); st.customer = { id: c.id, name: c.name, phone: c.phone, pets: [] }; }
        if (!st.pet && st.petName.trim() && window.__fpNiche === 'pet') {
          const same = st.customer.pets?.find(p => norm(p.name) === norm(st.petName));
          st.pet = same || await api('/customers/' + st.customer.id + '/pets', 'POST', { name: st.petName.trim() }).catch(() => null);
        }
        const body = { customer_id: st.customer.id, pet_id: st.pet?.id || null, pet_name: (st.pet?.name || st.petName || '').trim(), column_key: st.column, date: st.date, time: st.time,
          duration_min: st.duration, services: st.services.map(s => ({ catalog_id: s.catalog_id || null, name: s.name, price_cents: s.price_cents ?? null, pkg: !!(st.package_id && s.pkg && !s.fee), ...(s.fee ? { fee: true } : {}) })), notes: st.notes,
          package_id: st.package_id || null, transport: st.transport, pickup_time: st.transport !== 'none' && ['pickup', 'both'].includes(st.transport) ? st.pickup || null : null,
          dropoff_time: st.transport !== 'none' && ['dropoff', 'both'].includes(st.transport) ? st.dropoff || null : null, address: st.transport !== 'none' ? (st.address || '').trim() : '',
          transport_km: st.transport !== 'none' ? st.km : null };
        if (!existing && st.every) body.repeat = { every_days: st.every, count: st.count };
        if (!existing && st.alsoCol && st.alsoTime) body.also = { column_key: st.alsoCol, time: st.alsoTime, duration_min: st.alsoDur, services: st.alsoSvc.map(x => ({ catalog_id: x.catalog_id, name: x.name, price_cents: x.price_cents ?? null })) };
        const saved = existing ? await api('/appointments/' + existing.id, 'PATCH', body) : await api('/appointments', 'POST', body);
        $('editorDialog').close();
        feedback(`${nc(saved.pet_name) || 'Atendimento'} ${existing ? 'remarcado' : 'agendado'}: ${DOW[dow(saved.date)]} ${dm(saved.date)} às ${saved.time}` + (body.also ? ` + ${colOf(body.also.column_key).name.toLocaleLowerCase('pt-BR')} às ${body.also.time}` : '') + '.' + (saved.series_count > 1 ? ` Repete ${saved.series_count} vezes.` : ''));
        if (activeView === 'agenda' && aliveRef()) { cur = saved.date; month = cur.slice(0, 7); if (mode === 'week' && weekStart(cur) !== weekStart(saved.date)) mode = narrow() ? 'list' : 'day'; await refresh(); }
        pre.onSaved?.(saved);
      } catch (error) { err.textContent = error.message; } finally { if (btn.isConnected) btn.disabled = false; }
    };
  }

  // ---------- detalhes do agendamento ----------
  const confirmText = a => {
    const t = today(), when = a.date === t ? 'hoje' : a.date === addDays(t, 1) ? 'amanhã' : `${DOW[dow(a.date)]} (${dm(a.date)})`;
    const svc = (a.services || []).length ? a.services.map(s => s.name.toLocaleLowerCase('pt-BR')).join(' + ') : 'atendimento';
    const pet = nc(a.pet_name), hi = first(a.customer_name);
    return `Olá${hi ? ', ' + hi : ''}! Aqui é da ${storeSettings.name || 'loja'}. Passando para confirmar ${pet ? `o ${svc} do(a) ${pet}` : `o seu ${svc}`} ${when} às ${hourLabel(a.time)}. Podemos confirmar?`;
  };
  async function openAppt(id, given) {
    let a = given || appts.find(x => x.id === id) || requests.find(x => x.id === id) || runsToday.find(x => x.id === id);
    if (!a) return;
    const [c] = colorOf(a.column_key), pay = payOf(a), canAct = !a.order_id && !['canceled', 'requested'].includes(a.status);
    const past = a.date < today(), sales = !!window.FPSales?.enabled?.() && !!window.FPSales.fromAppointment;
    const mates = a.group_id ? [...appts, ...runsToday].filter((x, i, arr) => x.group_id === a.group_id && x.id !== a.id && arr.findIndex(y => y.id === x.id) === i && x.status !== 'canceled') : [];
    const wa = waLink(a.customer_phone, 'x'), svcs = [...(a.services || []), ...mates.flatMap(m => m.services || [])];
    const allPkg = !!a.package_id && svcs.length > 0 && svcs.every(s => s.pkg), extra = svcs.filter(s => !(a.package_id && s.pkg));
    const leg = (k, t, done) => `<div class="fp-ag-leg${done ? ' done' : ''}"><b>${k === 'pickup' ? 'Buscar' : 'Entregar'}${t ? ' às ' + t : ''}</b>${done ? ` <small>feito ${String(done).slice(11, 16) ? new Date(done).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}</small>` : ''}
      <button type="button" class="nv-button secondary fp-ag-sm" data-ag-leg="${k}" data-done="${done ? '0' : '1'}">${done ? 'Desfazer' : 'Feito'}</button></div>`;
    openDialog(`${dialogHeader(`<span class="fp-ag-dot" style="background:${c}"></span>${safe(nc(a.pet_name) || nc(a.customer_name))}`)}
      <div class="fp-ag-detail">
        ${a.status === 'requested' ? `<div class="fp-ag-reqbox"><b>Pedido pelo link</b> · o tutor pediu este horário. Aceite para entrar na agenda (ou mude o horário em Editar).
          <div class="nv-row"><button type="button" class="nv-button" data-ag-accept="1">Aceitar e avisar no WhatsApp</button><button type="button" class="nv-button secondary" data-ag-accept="0">Só aceitar</button><button type="button" class="nv-button secondary fp-ag-danger" data-ag-refuse>Recusar</button></div></div>` : ''}
        <p class="fp-ag-when"><b>${cap(longDate(a.date))} · ${a.time}</b> · ${safe(colOf(a.column_key).name)} · ${a.duration_min} min <span class="fp-ag-ev-p">${pills(a)}</span></p>
        <p>Tutor: <button type="button" class="fp-linkbtn" data-history-customer="${safe(a.customer_id)}">${safe(nc(a.customer_name))}</button>${a.customer_phone ? ' · ' + safe(a.customer_phone) : ' · sem WhatsApp'}</p>
        ${a.pet_id ? `<p>${FPIcon('paw')} <button type="button" class="fp-linkbtn" data-open-pet="${safe(a.pet_id)}">${safe(nc(a.pet_name))}</button> <small>${safe([a.pet_species, a.pet_breed, a.pet_size].filter(Boolean).join(' · '))}</small></p>` : ''}
        ${a.pet_temperament || a.pet_notes ? `<div class="fp-ag-alert">${FPIcon('alert')}<div>${a.pet_temperament ? `<b>${safe(a.pet_temperament)}</b>` : ''}${a.pet_temperament && a.pet_notes ? ' · ' : ''}${safe(a.pet_notes || '')}</div></div>` : ''}
        ${mates.length ? `<p class="fp-ag-mates">Junto: ${mates.map(m => `<button type="button" class="fp-linkbtn" data-ag-open-mate="${safe(m.id)}">${safe(colOf(m.column_key).name)} às ${m.time}</button>`).join(', ')}</p>` : ''}
        ${svcs.length ? `<div class="fp-ag-svclist">${svcs.map(s => `<span class="${a.package_id && s.pkg ? 'pkg' : ''}">${safe(s.name)}${a.package_id && s.pkg ? ' <b>pacote</b>' : s.price_cents != null ? ' <b>' + brl(s.price_cents) + '</b>' : ''}</span>`).join('')}${a.total_cents != null ? `<span class="fp-ag-total">${a.package_id ? 'A cobrar' : 'Total'} ${brl(a.total_cents)}</span>` : ''}</div>` : '<p class="nv-help">Sem serviço escolhido.</p>'}
        ${a.package_id ? `<p class="fp-ag-pkgline">${FPIcon('package')} ${safe(a.package_name || 'Pacote')} · ${a.package_used} de ${a.package_total} usados${a.order_id ? '' : ' · este gasta 1 quando o pet chegar'}</p>` : ''}
        ${a.transport && a.transport !== 'none' ? `<section class="fp-ag-trbox"><b>${FPIcon('truck')}${TRANSPORT[a.transport]}</b>${a.address ? ` · ${safe(a.address)} <a class="fp-linkbtn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.address)}" target="_blank" rel="noopener">mapa</a>` : ' · <span class="fp-ag-danger">sem endereço</span>'}
          ${['pickup', 'both'].includes(a.transport) ? leg('pickup', a.pickup_time, a.pickup_done_at) : ''}${['dropoff', 'both'].includes(a.transport) ? leg('dropoff', a.dropoff_time, a.dropoff_done_at) : ''}</section>` : ''}
        ${a.notes ? `<p class="fp-ag-notes">${safe(a.notes)}</p>` : ''}
        ${a.order_id ? `<p class="fp-ag-order">Pedido ${safe(a.order_number || '')} · ${a.order_status === 'completed' ? 'pronto' : a.order_status === 'queued' ? 'na fila' : 'em atendimento'}${pay ? ' · ' + pay[1].toLowerCase() : ''}</p>` : ''}
        ${canAct && !past && ['scheduled', 'confirmed'].includes(a.status) ? `<section class="fp-ag-confirm"><div class="fp-ag-confirm-h"><b>Confirmação pelo WhatsApp</b>${a.confirm_sent_at ? `<small>enviada ${dm(String(a.confirm_sent_at).slice(0, 10))}</small>` : ''}</div>
          <details><summary>Ver mensagem</summary><pre class="fp-bath-pre">${safe(confirmText(a))}</pre></details>
          <div class="nv-row"><button type="button" class="nv-button secondary fp-ag-sm" data-ag-copy>Copiar</button>${wa ? `<button type="button" class="nv-button ${a.confirm_sent_at ? 'secondary' : 'fp-whats'} fp-ag-sm" data-ag-wa>${a.confirm_sent_at ? 'Reenviar' : 'Enviar'}</button>` : ''}
            ${a.status === 'confirmed' ? '<span class="fp-bath-warned">Tutor confirmou</span>' : '<button type="button" class="nv-button secondary fp-ag-sm" data-ag-status="confirmed">Tutor confirmou</button>'}</div></section>` : ''}
        <div class="fp-ag-btns">
          ${canAct && a.status !== 'no_show' ? (allPkg ? `<button type="button" class="nv-button" data-ag-arrive-pkg>${FPIcon('package')}Chegou · usar o pacote</button>` : '')
            + (sales && (!allPkg) ? `<button type="button" class="nv-button" data-ag-arrive>${FPIcon('cash')}Chegou · abrir no caixa${a.package_id && extra.length ? ' (só o que não é do pacote)' : ''}</button>` : '') : ''}
          ${!a.order_id ? `<button type="button" class="nv-button secondary" data-ag-edit>${FPIcon('edit')}${a.status === 'requested' ? 'Editar e aceitar' : 'Editar / remarcar'}</button>` : ''}
          ${canAct && a.status !== 'no_show' && a.date <= today() ? '<button type="button" class="nv-button secondary" data-ag-status="no_show">Faltou</button>' : ''}
          ${['canceled', 'no_show'].includes(a.status) ? '<button type="button" class="nv-button secondary" data-ag-status="scheduled">Voltar para agendado</button>' : ''}
          ${canAct && a.status !== 'no_show' ? '<button type="button" class="nv-button secondary fp-ag-danger" data-ag-status="canceled">Cancelar agendamento</button>' : ''}
          ${a.series_id && canAct ? '<button type="button" class="nv-button secondary fp-ag-danger" data-ag-series>Cancelar este e os próximos da repetição</button>' : ''}
          <button type="button" class="nv-button secondary" data-ag-again>${FPIcon('calendar')}Agendar outro para ${safe(first(a.pet_name) || 'este tutor')}</button>
        </div></div>`);
    const d = $('editorDialog');
    const upd = x => { const i = appts.findIndex(y => y.id === x.id); if (i >= 0) appts[i] = x; const r = runsToday.findIndex(y => y.id === x.id); if (r >= 0) runsToday[r] = x; if ($('fpAgMain')) { drawMain(); drawSide(); drawTools(); } };
    const copy = async (t, btn) => {
      let ok = false;
      try { await navigator.clipboard.writeText(t); ok = true; } catch { const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;left:-9999px'; document.body.append(x); x.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } x.remove(); }
      if (ok) { btn.textContent = 'Copiada'; feedback('Mensagem copiada. Cole no WhatsApp do tutor.'); } else feedback('Não foi possível copiar. Abra "Ver mensagem" e copie o texto.', true);
    };
    const openWa = text => { const w = window.open(waLink(a.customer_phone, text), '_blank'); if (w) w.opener = null; };
    d.querySelector('[data-ag-copy]')?.addEventListener('click', ev => copy(confirmText(a), ev.target));
    d.querySelector('[data-ag-wa]')?.addEventListener('click', async () => {
      openWa(confirmText(a));
      try { a = await api(`/appointments/${a.id}/confirm-sent`, 'POST'); upd(a); openAppt(a.id, a); } catch (e) { feedback(e.message, true); }
    });
    d.querySelectorAll('[data-ag-accept]').forEach(b => b.onclick = async () => {
      if (b.dataset.agAccept === '1' && wa) openWa(acceptText(a));
      try { a = await api(`/appointments/${a.id}/status`, 'POST', { status: b.dataset.agAccept === '1' ? 'confirmed' : 'scheduled' }); if (b.dataset.agAccept === '1') a = await api(`/appointments/${a.id}/confirm-sent`, 'POST');
        d.close(); feedback(`Pedido aceito: ${nc(a.pet_name)} ${dm(a.date)} às ${a.time}.`); await refresh(true); } catch (e) { feedback(e.message, true); }
    });
    d.querySelector('[data-ag-refuse]')?.addEventListener('click', async () => {
      if (!confirm('Recusar este pedido? Ele sai da agenda. Depois você pode avisar o tutor e sugerir outro horário.')) return;
      if (wa) openWa(`Olá${first(a.customer_name) ? ', ' + first(a.customer_name) : ''}! Aqui é da ${storeSettings.name || 'loja'}. Recebemos seu pedido para ${DOW[dow(a.date)]} (${dm(a.date)}) às ${hourLabel(a.time)}, mas esse horário não vai dar. Podemos ver outro horário?`);
      try { await api(`/appointments/${a.id}/status`, 'POST', { status: 'canceled' }); d.close(); feedback('Pedido recusado.'); await refresh(true); } catch (e) { feedback(e.message, true); }
    });
    d.querySelectorAll('[data-ag-leg]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { a = await api(`/appointments/${a.id}/transport`, 'POST', { leg: b.dataset.agLeg, done: b.dataset.done === '1' }); upd(a); openAppt(a.id, a); } catch (e) { b.disabled = false; feedback(e.message, true); }
    });
    d.querySelectorAll('[data-ag-status]').forEach(b => b.onclick = async () => {
      const s = b.dataset.agStatus;
      if (s === 'canceled' && !confirm(`Cancelar o agendamento de ${nc(a.pet_name) || nc(a.customer_name)} (${dm(a.date)} às ${a.time})?`)) return;
      b.disabled = true;
      try { a = await api(`/appointments/${a.id}/status`, 'POST', { status: s }); upd(a); if (s === 'confirmed' || s === 'scheduled') openAppt(a.id, a); else { d.close(); feedback(s === 'canceled' ? 'Agendamento cancelado.' : 'Marcado como falta.'); } }
      catch (e) { b.disabled = false; feedback(e.message, true); }
    });
    d.querySelector('[data-ag-series]')?.addEventListener('click', async () => {
      if (!confirm(`Cancelar este agendamento (${dm(a.date)}) e todos os próximos desta repetição?`)) return;
      try { const r = await api(`/appointments/${a.id}/cancel-series`, 'POST'); d.close(); feedback(`${r.canceled} agendamento(s) cancelado(s).`); await refresh(true); } catch (e) { feedback(e.message, true); }
    });
    d.querySelector('[data-ag-edit]')?.addEventListener('click', () => openBook({}, a));
    d.querySelector('[data-ag-again]')?.addEventListener('click', () => openBook({ customer_id: a.customer_id, pet_id: a.pet_id, pet_name: a.pet_name, column: a.column_key, date: addDays(a.date, 7) }));
    d.querySelectorAll('[data-ag-open-mate]').forEach(b => b.onclick = () => openAppt(b.dataset.agOpenMate));
    d.querySelector('[data-ag-arrive]')?.addEventListener('click', () => { d.close(); window.FPSales.fromAppointment({ ...a, services: a.package_id ? extra : svcs }); });
    // Tudo pelo pacote: o pedido abre direto (sem caixa) e o pacote gasta 1.
    d.querySelector('[data-ag-arrive-pkg]')?.addEventListener('click', async ev => {
      ev.target.disabled = true;
      try {
        const procs = (await api('/processes')).filter(p => !p.archived_at); if (!procs.length) throw new Error('Cadastre um processo (etapas do atendimento) antes.');
        let proc = procs[0].id; try { const saved = JSON.parse(localStorage.getItem('fp_sale_live_order') || '{}'); if (procs.some(p => p.id === saved.proc)) proc = saved.proc; } catch { /* padrão */ }
        const o = await api('/orders', 'POST', { customer_id: a.customer_id, process_id: proc, details: { item_type: 'pet', pet_name: a.pet_name || '', species: a.pet_species || '', breed: a.pet_breed || '', size: a.pet_size || '',
          service: svcs.map(s => s.name).join(' + ').slice(0, 300), notes: ('Pacote: ' + (a.package_name || '')).slice(0, 300) } });
        a = await api(`/appointments/${a.id}/checkin`, 'POST', { order_id: o.id }); upd(a); d.close();
        feedback(`${nc(a.pet_name)} chegou: pedido ${o.order_number || ''} aberto pelo pacote (${a.package_used} de ${a.package_total} usados).`);
        window.FPOrders?.share?.(o.id);
      } catch (e) { ev.target.disabled = false; feedback(e.message, true); }
    });
  }
  const acceptText = a => `Olá${first(a.customer_name) ? ', ' + first(a.customer_name) : ''}! Aqui é da ${storeSettings.name || 'loja'}. Seu horário está confirmado: ${(a.services || []).length ? a.services.map(s => s.name.toLocaleLowerCase('pt-BR')).join(' + ') + ' do(a) ' : ''}${nc(a.pet_name)} ${DOW[dow(a.date)]} (${dm(a.date)}) às ${hourLabel(a.time)}. Até lá!`;

  // ---------- leva e traz do dia ----------
  function openRuns() {
    const legs = [];
    runsToday.forEach(a => {
      if (['pickup', 'both'].includes(a.transport)) legs.push({ a, k: 'pickup', t: a.pickup_time || a.time, done: a.pickup_done_at });
      if (['dropoff', 'both'].includes(a.transport)) legs.push({ a, k: 'dropoff', t: a.dropoff_time || hhmm(mins(a.time) + a.duration_min), done: a.dropoff_done_at });
    });
    legs.sort((x, y) => (x.done ? 1 : 0) - (y.done ? 1 : 0) || x.t.localeCompare(y.t));
    const msg = l => `Olá${first(l.a.customer_name) ? ', ' + first(l.a.customer_name) : ''}! Aqui é da ${storeSettings.name || 'loja'}. ${l.k === 'pickup' ? `Estamos a caminho para buscar o(a) ${nc(l.a.pet_name)}.` : `O(a) ${nc(l.a.pet_name)} está pronto(a) e já estamos a caminho para entregar.`}`;
    openDialog(`${dialogHeader(FPIcon('truck') + 'Leva e traz de hoje')}<p class="nv-help">${cap(longDate(today()))} · ${legs.filter(l => !l.done).length} corrida(s) pendente(s). A rota abre no Google Maps.</p>
      ${legs.length ? `<div class="fp-ag-runs">${legs.map((l, i) => `<article class="fp-ag-run${l.done ? ' done' : ''}"><div class="fp-ag-run-t"><b>${l.t}</b><small>${l.k === 'pickup' ? 'Buscar' : 'Entregar'}</small></div>
        <div class="fp-ag-run-i"><b>${safe(nc(l.a.pet_name))}</b> · ${safe(nc(l.a.customer_name))}${l.a.customer_phone ? ' · ' + safe(l.a.customer_phone) : ''}<br><small>${l.a.address ? safe(l.a.address) : '<span class="fp-ag-danger">sem endereço</span>'}</small></div>
        <div class="nv-row">${l.a.address ? `<a class="nv-button secondary fp-ag-sm" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(l.a.address)}" target="_blank" rel="noopener">Mapa</a>` : ''}
          ${waLink(l.a.customer_phone, 'x') && !l.done ? `<a class="nv-button secondary fp-ag-sm" href="${safe(waLink(l.a.customer_phone, msg(l)))}" target="_blank" rel="noopener">A caminho</a>` : ''}
          <button type="button" class="nv-button ${l.done ? 'secondary' : ''} fp-ag-sm" data-ag-run="${i}">${l.done ? 'Desfazer' : 'Feito'}</button></div></article>`).join('')}</div>` : '<p class="fp-ag-empty">Nenhum leva e traz marcado para hoje.</p>'}`);
    $('editorDialog').querySelectorAll('[data-ag-run]').forEach(b => b.onclick = async () => {
      const l = legs[+b.dataset.agRun]; b.disabled = true;
      try { const x = await api(`/appointments/${l.a.id}/transport`, 'POST', { leg: l.k, done: !l.done }); const r = runsToday.findIndex(y => y.id === x.id); if (r >= 0) runsToday[r] = x; const i = appts.findIndex(y => y.id === x.id); if (i >= 0) appts[i] = x; drawTools(); drawMain(); openRuns(); }
      catch (e) { b.disabled = false; feedback(e.message, true); }
    });
  }

  // ---------- pacotes ----------
  async function openPackages(term = '', showAll = false) {
    const list = await api(`/packages?q=${encodeURIComponent(term)}${showAll ? '&all=1' : ''}`);
    const free = p => p.total_uses - p.used - p.reserved;
    openDialog(`${dialogHeader(FPIcon('package') + 'Pacotes')}
      <div class="fp-ag-row2"><input type="search" id="fpPkQ" placeholder="Buscar por tutor, pet ou pacote" value="${safe(term)}"><label class="fp-ag-check"><input type="checkbox" id="fpPkAll" ${showAll ? 'checked' : ''}> Mostrar cancelados e acabados</label></div>
      <p class="nv-help">Para criar um pacote, abra um agendamento do tutor e use "+ Novo pacote". O pagamento do pacote é feito no Caixa.</p>
      <div class="fp-ag-pklist">${list.filter(p => showAll || (!p.canceled_at && p.used < p.total_uses)).map(p => `<article class="fp-ag-pk${p.canceled_at ? ' canceled' : ''}"><div><b>${safe(p.name)}</b> · ${safe(nc(p.customer_name))}${p.pet_name ? ' · ' + safe(nc(p.pet_name)) : ''}
          <div class="fp-ag-pkbar" title="${p.used} usados, ${p.reserved} agendados"><i style="width:${p.used / p.total_uses * 100}%"></i><i class="r" style="width:${p.reserved / p.total_uses * 100}%"></i></div>
          <small>${p.used} usados · ${p.reserved} agendados · <b>${free(p)} livres</b> de ${p.total_uses}${p.price_cents != null ? ' · pago ' + brl(p.price_cents) : ''}${p.expires_on ? ' · vence ' + dm(p.expires_on) + '/' + p.expires_on.slice(2, 4) : ''}${p.canceled_at ? ' · cancelado' : ''}</small></div>
        ${p.canceled_at ? '' : `<div class="nv-row"><button type="button" class="nv-button secondary fp-ag-sm" data-pk-use="${safe(p.id)}"${free(p) < 1 ? ' disabled' : ''} title="Gasta 1 sem agendamento">Usar 1</button><button type="button" class="nv-button secondary fp-ag-sm" data-pk-hist="${safe(p.id)}">Histórico</button><button type="button" class="nv-button secondary fp-ag-sm fp-ag-danger" data-pk-cancel="${safe(p.id)}">Cancelar</button></div>`}
        <div class="fp-ag-pkhist" id="fpPkH-${safe(p.id)}"></div></article>`).join('') || '<p class="fp-ag-empty">Nenhum pacote ativo.</p>'}</div>`);
    const d = $('editorDialog'); let t;
    $('fpPkQ').oninput = e => { clearTimeout(t); t = setTimeout(() => openPackages(e.target.value, $('fpPkAll').checked).then(() => { const n = $('fpPkQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 300); };
    $('fpPkAll').onchange = e => openPackages($('fpPkQ').value, e.target.checked);
    d.querySelectorAll('[data-pk-use]').forEach(b => b.onclick = async () => { const note = prompt('Anotação (opcional), ex.: banho sem agendamento', '') ?? null; if (note === null) return; try { await api(`/packages/${b.dataset.pkUse}/uses`, 'POST', { note }); feedback('Uso lançado no pacote.'); openPackages($('fpPkQ').value, $('fpPkAll').checked); } catch (e) { feedback(e.message, true); } });
    d.querySelectorAll('[data-pk-cancel]').forEach(b => b.onclick = async () => { if (!confirm('Cancelar este pacote? Os agendamentos futuros dele passam a ser cobrados no caixa.')) return; try { await api(`/packages/${b.dataset.pkCancel}/cancel`, 'POST'); feedback('Pacote cancelado.'); openPackages($('fpPkQ').value, $('fpPkAll').checked); if (activeView === 'agenda') refresh(true); } catch (e) { feedback(e.message, true); } });
    d.querySelectorAll('[data-pk-hist]').forEach(b => b.onclick = async () => {
      const box = $('fpPkH-' + b.dataset.pkHist), uses = await api(`/packages/${b.dataset.pkHist}/uses`);
      box.innerHTML = uses.length ? uses.map(u => `<div>${new Date(u.created_at).toLocaleDateString('pt-BR')} · ${u.appointment_id ? 'atendimento da agenda' + (u.appt_date ? ' de ' + dm(u.appt_date) : '') : 'lançado à mão'}${u.note ? ' · ' + safe(u.note) : ''}${u.appointment_id ? '' : ` <button type="button" class="fp-linkbtn" data-pk-undo="${safe(u.id)}">desfazer</button>`}</div>`).join('') : '<small class="nv-help">Nenhum uso ainda.</small>';
      box.querySelectorAll('[data-pk-undo]').forEach(x => x.onclick = async () => { try { await api('/package-uses/' + x.dataset.pkUndo, 'DELETE'); openPackages($('fpPkQ').value, $('fpPkAll').checked); } catch (e) { feedback(e.message, true); } });
    });
  }

  // ---------- configurações (dono) ----------
  function openSettings() {
    const s = JSON.parse(JSON.stringify(settings));
    const draw = () => {
      openDialog(`${dialogHeader('Configurar agenda')}<form id="fpAgSet" class="fp-ag-form">
        <h3>Colunas (tipos de serviço)</h3><p class="nv-help">Vagas por horário: quantos pets cabem ao mesmo tempo naquela coluna (deixe vazio para não limitar).</p>
        <div class="fp-ag-setcols">${s.columns.map((c, i) => `<div class="fp-ag-row2"><input data-ag-cname="${i}" value="${safe(c.name)}" maxlength="30" placeholder="Nome"><input data-ag-ccap="${i}" value="${c.capacity || ''}" inputmode="numeric" maxlength="2" placeholder="Vagas"><button type="button" class="nv-button secondary fp-ag-sm" data-ag-cdel="${i}"${s.columns.length < 2 ? ' disabled' : ''}>Tirar</button></div>`).join('')}</div>
        ${s.columns.length < 8 ? '<button type="button" class="nv-button secondary fp-ag-sm" data-ag-cadd>+ Coluna</button>' : ''}
        <h3>Horário</h3><div class="fp-ag-row2"><label class="nv-field">Abre<input type="time" name="open" value="${s.open}"></label><label class="nv-field">Fecha<input type="time" name="close" value="${s.close}"></label>
          <label class="nv-field">Intervalo<select name="slot">${[15, 20, 30, 60].map(v => `<option value="${v}"${s.slot === v ? ' selected' : ''}>${v} min</option>`).join('')}</select></label>
          <label class="nv-field">Duração padrão<select name="dur">${[30, 60, 90, 120, 180].map(v => `<option value="${v}"${s.default_duration === v ? ' selected' : ''}>${v} min</option>`).join('')}</select></label></div>
        <h3>Dias fechados</h3><div class="fp-ag-chips">${DOW3.map((l, i) => `<label class="fp-ag-chip"><input type="checkbox" data-ag-closed="${i}" ${s.closed_weekdays.includes(i) ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        <h3>Taxa do leva e traz</h3><p class="nv-help">Pela distância de carro, da loja até o tutor.</p>
        <div class="fp-ag-chips"><label class="fp-ag-chip"><input type="radio" name="per_leg" value="0" ${s.transport_fees.per_leg ? '' : 'checked'}> Uma taxa por atendimento (vale para buscar e entregar)</label><label class="fp-ag-chip"><input type="radio" name="per_leg" value="1" ${s.transport_fees.per_leg ? 'checked' : ''}> Cobrar cada trecho (buscar e entregar = 2 taxas)</label></div>
        <div class="fp-ag-fees">${s.transport_fees.tiers.map((t, i) => `<div class="fp-ag-row2"><label class="nv-field">Até (km)<input data-ag-fkm="${i}" inputmode="decimal" value="${String(t.up_to_km).replace('.', ',')}"></label><label class="nv-field">Taxa (R$)<input data-ag-fval="${i}" inputmode="decimal" value="${(t.cents / 100).toFixed(2).replace('.', ',')}"></label><button type="button" class="nv-button secondary fp-ag-sm" data-ag-fdel="${i}">Tirar</button></div>`).join('')}</div>
        <button type="button" class="nv-button secondary fp-ag-sm" data-ag-fadd>+ Faixa</button>
        <div class="fp-ag-row2"><label class="nv-field">Acima da última faixa: + R$ por km a mais<input name="per_km" inputmode="decimal" value="${((s.transport_fees.per_km_cents || 0) / 100).toFixed(2).replace('.', ',')}"></label>
          <label class="nv-field">Taxa máxima (R$, opcional)<input name="max_fee" inputmode="decimal" placeholder="sem teto" value="${s.transport_fees.max_cents ? (s.transport_fees.max_cents / 100).toFixed(2).replace('.', ',') : ''}"></label>
          <label class="nv-field">Localização da loja (link do Google Maps, opcional)<input name="store_pin" maxlength="500" placeholder="${s.store_geo ? 'Já localizada' + (s.store_geo.source === 'pin' ? ' pelo pin' : ' pelo endereço') + ' · cole outro link para trocar' : 'Cole o link para mais precisão'}"></label></div>
        <h3>Link para o tutor pedir horário</h3>
        <label class="fp-ag-check fp-ag-online-on"><input type="checkbox" name="on_enabled" ${s.online.enabled ? 'checked' : ''}> O tutor marca o horário pelo link da loja</label>
        <div class="fp-ag-online"${s.online.enabled ? '' : ' hidden'}>
          <div class="fp-ag-linkbox"><input readonly id="fpAgLink" value="${safe(location.origin + '/agendar/' + (settings.slug || ''))}"><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgLinkCopy">Copiar</button><a class="nv-button secondary fp-ag-sm" href="${safe('/agendar/' + (settings.slug || ''))}" target="_blank" rel="noopener">Abrir</a></div>
          <small class="nv-help">Coloque no Instagram, no status do WhatsApp ou no QR do balcão. O link lê a agenda na hora: só aparecem horários com vaga.</small>
          <div class="fp-ag-chips"><label class="fp-ag-chip"><input type="radio" name="on_auto" value="1" ${s.online.auto ? 'checked' : ''}> Entra direto na agenda</label><label class="fp-ag-chip"><input type="radio" name="on_auto" value="0" ${s.online.auto ? '' : 'checked'}> Fica como pedido até a atendente aceitar</label></div>
          <div class="fp-ag-chips">${s.columns.map(c => `<label class="fp-ag-chip"><input type="checkbox" data-ag-oncol="${safe(c.key)}" ${s.online.columns.includes(c.key) ? 'checked' : ''}> ${safe(c.name)}</label>`).join('')}</div>
          <div class="fp-ag-row2"><label class="nv-field">Pets por horário pelo link<input name="on_cap" inputmode="numeric" maxlength="2" value="${s.online.capacity}"></label>
            <label class="nv-field">Antecedência mínima (horas)<input name="on_notice" inputmode="numeric" maxlength="2" value="${s.online.notice_hours}"></label>
            <label class="nv-field">Mostra os próximos (dias)<input name="on_days" inputmode="numeric" maxlength="2" value="${s.online.days}"></label>
            <label class="nv-field">Último horário<input type="time" name="on_until" value="${s.online.until || ''}"></label></div></div>
        <p id="fpAgSetErr" class="fp-ag-err" role="alert"></p>
        <div class="nv-row fp-ag-actions"><button type="button" class="nv-button secondary" data-close-dialog>Voltar</button><button class="nv-button">Salvar</button></div></form>`);
      const f = $('fpAgSet');
      f.elements.on_enabled.onchange = e => { f.querySelector('.fp-ag-online').hidden = !e.target.checked; };
      $('fpAgLinkCopy').onclick = async ev => { try { await navigator.clipboard.writeText($('fpAgLink').value); ev.target.textContent = 'Copiado'; } catch { $('fpAgLink').select(); } };
      const money = v => { const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
      const readFees = () => { s.transport_fees.tiers = [...f.querySelectorAll('[data-ag-fkm]')].map(i => ({ up_to_km: parseFloat(i.value.replace(',', '.')) || 0, cents: money(f.querySelector(`[data-ag-fval="${i.dataset.agFkm}"]`).value) })); s.transport_fees.per_km_cents = money(f.elements.per_km.value); };
      f.querySelector('[data-ag-fadd]').onclick = () => { read(); readFees(); const last = s.transport_fees.tiers[s.transport_fees.tiers.length - 1]; s.transport_fees.tiers.push({ up_to_km: (last?.up_to_km || 0) + 1, cents: last?.cents || 0 }); draw(); };
      f.querySelectorAll('[data-ag-fdel]').forEach(b => b.onclick = () => { read(); readFees(); if (s.transport_fees.tiers.length > 1) s.transport_fees.tiers.splice(+b.dataset.agFdel, 1); draw(); });
      const read = () => { f.querySelectorAll('[data-ag-cname]').forEach(i => { s.columns[+i.dataset.agCname].name = i.value; }); f.querySelectorAll('[data-ag-ccap]').forEach(i => { const v = parseInt(i.value, 10); s.columns[+i.dataset.agCcap].capacity = v > 0 ? v : null; }); };
      f.querySelector('[data-ag-cadd]')?.addEventListener('click', () => { read(); s.columns.push({ key: '', name: '', capacity: null }); draw(); $('fpAgSet').querySelector(`[data-ag-cname="${s.columns.length - 1}"]`).focus(); });
      f.querySelectorAll('[data-ag-cdel]').forEach(b => b.onclick = () => { read(); const c = s.columns[+b.dataset.agCdel]; if (c.key && appts.some(a => a.column_key === c.key) && !confirm(`Há agendamentos em "${c.name}". Tirar a coluna mesmo assim? Eles ficam guardados, mas fora da grade.`)) return; s.columns.splice(+b.dataset.agCdel, 1); draw(); });
      f.onsubmit = async e => {
        e.preventDefault(); read();
        const used = new Set();
        const cols = s.columns.filter(c => c.name.trim()).map(c => { let k = c.key || norm(c.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'col'; while (used.has(k)) k += '2'; used.add(k); return { key: k, name: c.name.trim(), capacity: c.capacity }; });
        const num = (n, d) => { const v = parseInt(f.elements[n].value, 10); return Number.isFinite(v) ? v : d; };
        const body = { columns: cols, open: f.elements.open.value, close: f.elements.close.value, slot: +f.elements.slot.value, default_duration: +f.elements.dur.value,
          closed_weekdays: [...f.querySelectorAll('[data-ag-closed]:checked')].map(i => +i.dataset.agClosed),
          online: { enabled: f.elements.on_enabled.checked, columns: [...f.querySelectorAll('[data-ag-oncol]:checked')].map(i => i.dataset.agOncol).filter(k => cols.some(c => c.key === k)),
            capacity: Math.max(1, num('on_cap', 2)), notice_hours: Math.max(0, num('on_notice', 2)), days: Math.max(1, num('on_days', 14)), until: f.elements.on_until.value || '', auto: f.querySelector('[name="on_auto"]:checked')?.value !== '0' } };
        readFees(); body.transport_fees = { tiers: s.transport_fees.tiers.filter(t => t.up_to_km > 0).sort((a, b) => a.up_to_km - b.up_to_km), per_km_cents: s.transport_fees.per_km_cents,
          per_leg: f.querySelector('[name="per_leg"]:checked')?.value === '1', max_cents: f.elements.max_fee.value.trim() ? money(f.elements.max_fee.value) || null : null };
        if (f.elements.store_pin.value.trim()) body.store_pin = f.elements.store_pin.value.trim();
        if (body.online.enabled && !body.online.columns.length) { $('fpAgSetErr').textContent = 'Escolha ao menos uma coluna para o link.'; return; }
        try { settings = await api('/agenda/settings', 'PATCH', body); $('editorDialog').close(); feedback('Agenda configurada.'); if (activeView === 'agenda' && aliveRef()) await refresh(); }
        catch (error) { $('fpAgSetErr').textContent = error.message; }
      };
    };
    draw();
  }

  // ---------- cliques ----------
  document.addEventListener('click', async e => {
    if (activeView !== 'agenda') return;
    const t = e.target.closest('[data-ag-offers],[data-ag-runs],[data-ag-pkgs],[data-ag-open-req],[data-ag-step],[data-ag-today],[data-ag-mode],[data-ag-new],[data-ag-new-day],[data-ag-go],[data-ag-day],[data-ag-month],[data-ag-open],[data-ag-settings],.fp-ag-col');
    if (!t || !boxRef?.contains(t)) return;
    try {
      if (t.hasAttribute('data-ag-offers')) return openOffers();
      if (t.hasAttribute('data-ag-runs')) return openRuns();
      if (t.hasAttribute('data-ag-pkgs')) return openPackages();
      if (t.dataset.agOpenReq) return openAppt(t.dataset.agOpenReq);
      if (t.dataset.agStep) { const n = +t.dataset.agStep; return go(addDays(cur, mode === 'week' ? 7 * n : n)); }
      if (t.hasAttribute('data-ag-today')) return go(today());
      if (t.dataset.agMode) { mode = t.dataset.agMode; return refresh(); }
      if (t.hasAttribute('data-ag-new')) return openBook({ date: cur });
      if (t.dataset.agNewDay) return openBook({ date: t.dataset.agNewDay });
      if (t.dataset.agGo) return go(t.dataset.agGo);
      if (t.dataset.agDay) { mode = narrow() ? 'list' : 'day'; return go(t.dataset.agDay); }
      if (t.dataset.agMonth) { month = t.dataset.agMonth; return refresh(true).then(drawSide); }
      if (t.dataset.agOpen) return openAppt(t.dataset.agOpen);
      if (t.hasAttribute('data-ag-settings')) return openSettings();
      if (t.classList.contains('fp-ag-col') && !e.target.closest('.fp-ag-ev')) {
        const y = e.clientY - t.getBoundingClientRect().top, m = mins(settings.open) + Math.floor(y / ROW) * settings.slot;
        return openBook({ date: cur, column: t.dataset.agCol, time: hhmm(m) });
      }
    } catch (error) { feedback(error.message, true); }
  });
  // Passar o mouse na grade: destaca o horário onde o clique vai marcar ("+ 09:30").
  document.addEventListener('mousemove', e => {
    if (activeView !== 'agenda' || !settings) return;
    const col = e.target.closest?.('.fp-ag-col');
    document.querySelectorAll('.fp-ag-hover').forEach(h => { if (!col || h.parentNode !== col || e.target.closest('.fp-ag-ev')) h.remove(); });
    if (!col || e.target.closest('.fp-ag-ev')) return;
    const n = Math.floor((e.clientY - col.getBoundingClientRect().top) / ROW), t = hhmm(mins(settings.open) + n * settings.slot);
    let h = col.querySelector('.fp-ag-hover');
    if (!h) { h = document.createElement('div'); h.className = 'fp-ag-hover'; col.append(h); }
    if (h.dataset.n !== String(n)) { h.dataset.n = n; h.style.top = n * ROW + 'px'; h.style.height = ROW + 'px'; h.textContent = '+ ' + t; }
  });
  document.addEventListener('mouseleave', () => document.querySelectorAll('.fp-ag-hover').forEach(h => h.remove()), true);
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.fp-ag-ev[data-ag-open]')) { e.preventDefault(); e.target.click(); } });
  document.addEventListener('change', e => { if (e.target.matches('[data-ag-canceled]')) { showCanceled = e.target.checked; drawMain(); drawSide(); } });
  window.addEventListener('resize', () => { if (activeView === 'agenda' && boxRef?.isConnected && settings) { const n = narrow(); if (n && mode === 'day') { mode = 'list'; draw(); } } });

  // ---------- ofertas no link (petisco, hidratação, tag NFC…) ----------
  // Aparecem no link de agendamento e na página do acompanhamento ao vivo. Até 8 ativas; foto ajustada no próprio navegador.
  async function openOffers() {
    const list = await api('/link-offers');
    openDialog(`${dialogHeader(FPIcon('gift') + 'Ofertas no link')}
      <p class="nv-help">O tutor vê estas ofertas ao marcar pelo link e na página do acompanhamento enquanto o pet está na loja. O pedido dele aparece aqui no painel para lançar no caixa. Até 8 aparecem, na ordem da lista.</p>
      <div class="fp-ag-offlist">${list.map(o => `<article class="fp-ag-off${o.active ? '' : ' off'}">${o.photo ? `<img src="${safe(o.photo)}" alt="">` : `<span class="ph">${FPIcon('gift')}</span>`}
        <div><b>${safe(o.title)}</b> · ${brl(o.price_cents)}${o.active ? '' : ' · <i>pausada</i>'}<br><small>${safe(o.description || '')}${o.product_name ? ' · produto: ' + safe(o.product_name) : o.catalog_name ? ' · serviço: ' + safe(o.catalog_name) : ''}</small><br>
          <small>${[o.show_booking ? 'no agendamento' : '', o.show_live ? 'no acompanhamento ao vivo' : ''].filter(Boolean).join(' e ') || 'não aparece'}</small></div>
        <button type="button" class="nv-button secondary fp-ag-sm" data-off-edit="${safe(o.id)}">Editar</button></article>`).join('') || '<p class="fp-ag-empty">Nenhuma oferta ainda. Ex.: petisco durante o banho, hidratação, tag NFC com os dados do pet.</p>'}</div>
      <div class="nv-row fp-ag-actions"><button type="button" class="nv-button" data-off-new>+ Nova oferta</button></div>`);
    const d = $('editorDialog');
    d.querySelector('[data-off-new]').onclick = () => offerForm(null);
    d.querySelectorAll('[data-off-edit]').forEach(b => b.onclick = () => offerForm(list.find(o => o.id === b.dataset.offEdit)));
  }
  // Foto: reduz para até 640 px (JPEG) para caber no limite e carregar rápido no celular do tutor.
  const shrink = file => new Promise((ok, fail) => { const img = new Image(); img.onload = () => { const k = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); let q = .85, data; do { data = c.toDataURL('image/jpeg', q); q -= .1; } while (data.length > 340000 && q > .3); URL.revokeObjectURL(img.src); ok(data.split(',')[1]); }; img.onerror = () => fail(new Error('Não consegui abrir essa imagem.')); img.src = URL.createObjectURL(file); });
  async function offerForm(o) {
    const items = await loadCatalog(); let link = o?.product_id ? { kind: 'product', id: o.product_id, name: o.product_name } : o?.catalog_id ? { kind: 'service', id: o.catalog_id, name: o.catalog_name } : null, photoB64 = null;
    openDialog(`${dialogHeader(o ? 'Editar oferta' : 'Nova oferta')}<form id="fpOffForm" class="fp-ag-form">
      <label class="nv-field">Nome<input name="title" maxlength="60" required value="${safe(o?.title || '')}" placeholder="Ex.: Petisco natural de frango"></label>
      <label class="nv-field">Descrição curta (opcional)<input name="description" maxlength="140" value="${safe(o?.description || '')}" placeholder="Ex.: o pet ganha durante o banho"></label>
      <div class="fp-ag-row2"><label class="nv-field">Preço (R$)<input name="price" inputmode="decimal" required value="${o ? (o.price_cents / 100).toFixed(2).replace('.', ',') : ''}"></label>
        <label class="nv-field">Foto<input type="file" name="photo" accept="image/*"></label></div>
      <div id="fpOffPhoto">${o?.photo ? `<img src="${safe(o.photo)}" alt="" class="fp-ag-offimg">` : ''}</div>
      <h3>No caixa entra como</h3><div id="fpOffLink"></div>
      <h3>Onde aparece</h3><div class="fp-ag-chips"><label class="fp-ag-chip"><input type="checkbox" name="show_booking" ${!o || o.show_booking ? 'checked' : ''}> No link de agendamento</label><label class="fp-ag-chip"><input type="checkbox" name="show_live" ${!o || o.show_live ? 'checked' : ''}> No acompanhamento ao vivo</label><label class="fp-ag-chip"><input type="checkbox" name="active" ${!o || o.active ? 'checked' : ''}> Ativa</label></div>
      <p id="fpOffErr" class="fp-ag-err" role="alert"></p>
      <div class="nv-row fp-ag-actions">${o ? '<button type="button" class="nv-button secondary fp-ag-danger" id="fpOffDel">Excluir</button>' : ''}<button type="button" class="nv-button secondary" id="fpOffBack">Voltar</button><button class="nv-button">Salvar</button></div></form>`);
    const f = $('fpOffForm');
    const drawLink = () => {
      const box = $('fpOffLink');
      box.innerHTML = link ? `<div class="fp-ag-picked"><div>${link.kind === 'product' ? 'Produto do estoque' : 'Serviço do cadastro'}: <b>${safe(link.name || '')}</b></div><button type="button" class="nv-button secondary fp-ag-sm" id="fpOffUnlink">Trocar</button></div>`
        : `<p class="nv-help">Ligue a um produto do estoque (dá baixa ao vender) ou a um serviço do cadastro. Sem ligar, entra como item avulso.</p>
          <div class="fp-ag-row2"><select id="fpOffSvc"><option value="">Serviço do cadastro…</option>${items.map(i => `<option value="${safe(i.id)}">${safe(i.name)}</option>`).join('')}</select><input id="fpOffProdQ" placeholder="ou buscar produto do estoque"></div><div id="fpOffProd" class="fp-ag-results"></div>`;
      $('fpOffUnlink')?.addEventListener('click', () => { link = null; drawLink(); });
      if ($('fpOffSvc')) $('fpOffSvc').onchange = e => { const i = items.find(x => x.id === e.target.value); if (!i) return; link = { kind: 'service', id: i.id, name: i.name }; if (!f.elements.title.value) f.elements.title.value = i.name; if (!f.elements.price.value && i.price_cents != null) f.elements.price.value = (i.price_cents / 100).toFixed(2).replace('.', ','); drawLink(); };
      let t; if ($('fpOffProdQ')) $('fpOffProdQ').oninput = e => { clearTimeout(t); t = setTimeout(async () => { const term = e.target.value.trim(), out = $('fpOffProd'); if (term.length < 2) { out.innerHTML = ''; return; }
        const rows = (await api('/store/products?q=' + encodeURIComponent(term)).catch(() => [])).slice(0, 8);
        out.innerHTML = rows.map(p => `<button type="button" data-off-prod="${safe(p.id)}"><b>${safe(p.name)}</b> <small>${brl(p.price_cents)}${p.stock_qty != null ? ' · estoque ' + p.stock_qty : ''}</small></button>`).join('') || '<p class="nv-help">Nenhum produto.</p>';
        out.querySelectorAll('[data-off-prod]').forEach(b => b.onclick = () => { const p = rows.find(x => x.id === b.dataset.offProd); link = { kind: 'product', id: p.id, name: p.name }; if (!f.elements.title.value) f.elements.title.value = p.name; if (!f.elements.price.value) f.elements.price.value = (p.price_cents / 100).toFixed(2).replace('.', ','); drawLink(); });
      }, 250); };
    };
    drawLink();
    f.elements.photo.onchange = async e => { const file = e.target.files[0]; if (!file) return; try { photoB64 = await shrink(file); $('fpOffPhoto').innerHTML = `<img src="data:image/jpeg;base64,${photoB64}" alt="" class="fp-ag-offimg">`; } catch (err) { $('fpOffErr').textContent = err.message; } };
    $('fpOffBack').onclick = openOffers;
    $('fpOffDel')?.addEventListener('click', async () => { if (!confirm('Excluir esta oferta?')) return; try { await api('/link-offers/' + o.id, 'DELETE'); openOffers(); } catch (e) { $('fpOffErr').textContent = e.message; } });
    f.onsubmit = async e => {
      e.preventDefault(); const cents = Math.round(parseFloat(f.elements.price.value.replace(/\./g, '').replace(',', '.')) * 100);
      if (!Number.isFinite(cents) || cents < 0) { $('fpOffErr').textContent = 'Informe o preço.'; return; }
      const body = { title: f.elements.title.value.trim(), description: f.elements.description.value.trim(), price_cents: cents, product_id: link?.kind === 'product' ? link.id : null, catalog_id: link?.kind === 'service' ? link.id : null,
        show_booking: f.elements.show_booking.checked, show_live: f.elements.show_live.checked, active: f.elements.active.checked };
      try { const saved = o ? await api('/link-offers/' + o.id, 'PATCH', body) : await api('/link-offers', 'POST', body); if (photoB64) await api(`/link-offers/${saved.id}/photo`, 'PUT', { mime_type: 'image/jpeg', base64: photoB64 }); feedback('Oferta salva.'); openOffers(); }
      catch (err) { $('fpOffErr').textContent = err.message; }
    };
  }

  // ---------- pedidos do tutor durante o atendimento (aparece em qualquer tela do painel) ----------
  let offerReqs = [];
  function drawOfferReqs() {
    let box = document.getElementById('fpOfferReqs');
    if (!offerReqs.length) { box?.remove(); return; }
    if (!box) { box = document.createElement('aside'); box.id = 'fpOfferReqs'; box.className = 'fp-offreq'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
    box.innerHTML = `<b>${FPIcon('gift')}Tutor pediu pelo link</b>${offerReqs.slice(0, 4).map(r => `<div class="fp-offreq-i"><div><b>${safe(nc(r.pet_name) || nc(r.customer_name) || 'Pedido ' + (r.order_number || ''))}</b>: ${safe(r.title)}${r.qty > 1 ? ' ' + r.qty + 'x' : ''} · ${brl(r.price_cents * r.qty)}<br><small>${safe(nc(r.customer_name || ''))}${r.order_number ? ' · pedido ' + safe(r.order_number) : ''}</small></div>
      <div class="nv-row">${window.FPSales?.enabled?.() ? `<button type="button" class="nv-button fp-ag-sm" data-req-add="${safe(r.id)}">Lançar no caixa</button>` : `<button type="button" class="nv-button fp-ag-sm" data-req-ok="${safe(r.id)}">Ok, anotado</button>`}<button type="button" class="nv-button secondary fp-ag-sm" data-req-no="${safe(r.id)}">Recusar</button></div></div>`).join('')}${offerReqs.length > 4 ? `<small>+ ${offerReqs.length - 4} pedido(s)</small>` : ''}`;
  }
  async function pollOfferReqs() { try { offerReqs = await api('/offer-requests'); drawOfferReqs(); } catch { /* sem rede */ } }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-req-add],[data-req-ok],[data-req-no]'); if (!b) return;
    const id = b.dataset.reqAdd || b.dataset.reqOk || b.dataset.reqNo, r = offerReqs.find(x => x.id === id); if (!r) return;
    b.disabled = true;
    try {
      await api(`/offer-requests/${id}/status`, 'POST', { status: b.dataset.reqNo ? 'declined' : 'added' });
      offerReqs = offerReqs.filter(x => x.id !== id); drawOfferReqs();
      if (b.dataset.reqAdd) window.FPSales.fromAppointment({ id: null, fromOffer: true, order_id_hint: r.order_id, customer_id: r.customer_id, pet_id: null, pet_name: r.pet_name || '', time: '',
        services: [{ name: r.title + (r.qty > 1 ? ` (${r.qty}x)` : ''), price_cents: r.price_cents * r.qty, qty: r.qty, offer: true, ...(r.product_id ? { product_id: r.product_id } : {}), ...(r.catalog_id ? { catalog_id: r.catalog_id } : {}) }] });
    } catch (err) { b.disabled = false; feedback(err.message, true); }
  });
  setTimeout(function loop() { if (!document.hidden && typeof api === 'function' && sessionStorage.getItem('nv_token')) pollOfferReqs(); setTimeout(loop, 20000); }, 3000);

  // Pedidos pelo link: número no menu mesmo fora da agenda (a cada 2 minutos).
  setTimeout(function poll() {
    if (window.__fpNiche === 'pet' && !document.hidden) api('/appointments/requests').then(r => { requests = activeView === 'agenda' ? requests : r; setBadge(r.length); }).catch(() => {});
    setTimeout(poll, 120000);
  }, 4000);
  window.FPAgenda = {
    load, enabled: () => window.__fpNiche === 'pet',
    // Usado pelo "Banho em dia": abre o agendamento já com o tutor e o pet.
    book: pre => openBook(pre)
  };
})();
