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
    if (a.status === 'canceled') return ['canceled', 'Cancelado'];
    if (a.status === 'no_show') return ['noshow', 'Faltou'];
    if (a.order_id) return a.order_status === 'completed' ? ['done', 'Pronto'] : ['in', 'Na loja'];
    if (a.status === 'confirmed') return ['ok', 'Confirmado'];
    return ['sched', 'Agendado'];
  }
  const payOf = a => a.payment === 'paid' ? ['paid', 'Pago'] : a.payment === 'pending' ? ['due', 'A receber'] : a.order_id ? ['none', 'Não lançado no caixa'] : null;
  const pills = a => { const s = stateOf(a), p = payOf(a); return `<span class="fp-ag-pill fp-ag-${s[0]}">${s[1]}</span>${p ? `<span class="fp-ag-pill fp-ag-pay-${p[0]}">${p[1]}</span>` : ''}`; };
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
  async function refresh(quiet) {
    const [from, to] = rangeNow(), m0 = month + '-01', m1 = addDays(addDays(m0, 32).slice(0, 8) + '01', -1);
    const [list, cnt] = await Promise.all([api(`/appointments?from=${from}&to=${to}`), api(`/appointments/counts?from=${m0}&to=${m1}`)]);
    if (!aliveRef()) return;
    appts = list; counts = cnt;
    if (quiet && $('fpAgMain')) { drawMain(); drawSide(); return; }
    draw();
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
          ${isOwner() ? `<button type="button" class="nv-button secondary fp-ag-sm" data-ag-settings title="Colunas, horário e vagas">${FPIcon('settings')}</button>` : ''}
          <button type="button" class="nv-button" data-ag-new>+ Agendar</button></div>
      </div>
      <div class="fp-ag-body"><aside class="fp-ag-side" id="fpAgSide"></aside><div class="fp-ag-main" id="fpAgMain"></div></div></section>`;
    drawSide(); drawMain();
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
      duration: existing.duration_min, services: (existing.services || []).map(s => ({ ...s })), notes: existing.notes || ''
    } : { customer: null, pet: null, petName: pre.pet_name || '', column: pre.column || '', colTouched: !!pre.column, date: pre.date || cur, time: pre.time || '', duration: settings.default_duration, services: [], notes: '' };
    const custId = existing?.customer_id || pre.customer_id;
    if (custId) { try { st.customer = await api('/agenda/customers/' + custId); } catch { /* cliente excluído */ } }
    if (st.customer) st.pet = st.customer.pets.find(p => p.id === (existing?.pet_id || pre.pet_id)) || st.customer.pets.find(p => norm(p.name) === norm(st.petName)) || (st.customer.pets.length === 1 && !st.petName ? st.customer.pets[0] : null);
    if (st.pet) st.petName = st.pet.name;
    if (!st.column) st.column = settings.columns[0].key;
    const items = await loadCatalog();
    let dayList = [];
    const loadDay = async () => { dayList = (await api(`/appointments?from=${st.date}&to=${st.date}`).catch(() => [])).filter(a => a.status !== 'canceled' && a.id !== existing?.id); };
    await loadDay();

    openDialog(`${dialogHeader(existing ? 'Editar agendamento' : 'Novo agendamento')}<form id="fpAgForm" class="fp-ag-form" autocomplete="off">
      <h3>Tutor</h3><div id="fpAgCust"></div>
      <h3>Animal</h3><div id="fpAgPet"></div>
      <h3>Serviços</h3><div id="fpAgSvc"></div>
      <h3>Quando</h3><div id="fpAgWhen"></div>
      <label class="nv-field">Observações<textarea name="notes" rows="2" maxlength="500" placeholder="Ex.: busca às 12h; leva e traz">${safe(st.notes)}</textarea></label>
      <p id="fpAgErr" class="fp-ag-err" role="alert"></p>
      <div class="nv-row fp-ag-actions"><button type="button" class="nv-button secondary" data-close-dialog>Voltar</button><button class="nv-button" id="fpAgSave">${existing ? 'Salvar' : 'Agendar'}</button></div></form>`);
    const f = $('fpAgForm');

    function drawCust() {
      const box = $('fpAgCust');
      if (st.customer?.id) {
        box.innerHTML = `<div class="fp-ag-picked"><div><b>${safe(nc(st.customer.name))}</b>${st.customer.phone ? ' · ' + safe(st.customer.phone) : ''}</div><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgCustChange">Trocar</button></div>`;
        $('fpAgCustChange').onclick = () => { st.customer = null; st.pet = null; st.petName = ''; drawCust(); drawPet(); drawSvc(); };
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
        out.querySelectorAll('[data-ag-pick]').forEach(b => b.onclick = () => { const r = rows.find(x => x.id === b.dataset.agPick); st.customer = r; st.pet = r.pets.find(p => p.id === b.dataset.agPickPet) || (r.pets.length === 1 ? r.pets[0] : null); st.petName = st.pet?.name || ''; reprice(); drawCust(); drawPet(); drawSvc(); });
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
      const total = st.services.every(s => s.price_cents != null) && st.services.length ? st.services.reduce((a, s) => a + s.price_cents, 0) : null;
      box.innerHTML = `${items.length > 12 ? `<input type="search" id="fpAgSvcFilter" placeholder="Filtrar serviços (banho, tosa, hidratação…)" value="${safe(st.svcFilter || '')}">` : ''}
        <div id="fpAgSvcChips">${main.length ? `<div class="fp-ag-chips">${main.map(chip).join('')}</div>` : ''}${extra.length ? `<small class="nv-help">Adicionais</small><div class="fp-ag-chips">${extra.map(chip).join('')}</div>` : ''}</div>
        <div class="fp-ag-row2"><input id="fpAgSvcFree" placeholder="${items.length ? 'Outro serviço (opcional)' : 'Serviço (ex.: banho de cheiro)'}" maxlength="120"><button type="button" class="nv-button secondary fp-ag-sm" id="fpAgSvcAdd">Adicionar</button></div>
        ${st.services.length ? `<div class="fp-ag-svclist">${st.services.map((s, n) => `<span>${safe(s.name)}${s.price_cents != null ? ' <b>' + brl(s.price_cents) + '</b>' : ''}<button type="button" data-ag-svc-del="${n}" aria-label="Tirar">×</button></span>`).join('')}${total != null ? `<span class="fp-ag-total">Total ${brl(total)}</span>` : ''}</div>` : ''}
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
      box.querySelectorAll('[data-ag-colpick]').forEach(b => b.onclick = () => { st.column = b.dataset.agColpick; st.colTouched = true; drawWhen(); });
      box.querySelectorAll('[data-ag-time]').forEach(b => b.onclick = () => { st.time = b.dataset.agTime; drawWhen(); });
      $('fpAgDate').onchange = async e => { if (!e.target.value) return; st.date = e.target.value; await loadDay(); drawWhen(); };
      $('fpAgDur').onchange = e => { st.duration = +e.target.value; };
    }
    drawCust(); drawPet(); drawSvc(); drawWhen();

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
          duration_min: st.duration, services: st.services.map(s => ({ catalog_id: s.catalog_id || null, name: s.name, price_cents: s.price_cents ?? null })), notes: st.notes };
        const saved = existing ? await api('/appointments/' + existing.id, 'PATCH', body) : await api('/appointments', 'POST', body);
        $('editorDialog').close();
        feedback(`${nc(saved.pet_name) || 'Atendimento'} ${existing ? 'remarcado' : 'agendado'}: ${DOW[dow(saved.date)]} ${dm(saved.date)} às ${saved.time}.`);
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
  async function openAppt(id) {
    let a = appts.find(x => x.id === id);
    if (!a) return;
    const [c] = colorOf(a.column_key), st = stateOf(a), pay = payOf(a), canAct = !a.order_id && !['canceled'].includes(a.status);
    const past = a.date < today(), sales = !!window.FPSales?.enabled?.() && !!window.FPSales.fromAppointment;
    const wa = waLink(a.customer_phone, 'x');
    openDialog(`${dialogHeader(`<span class="fp-ag-dot" style="background:${c}"></span>${safe(nc(a.pet_name) || nc(a.customer_name))}`)}
      <div class="fp-ag-detail">
        <p class="fp-ag-when"><b>${longDate(a.date)} · ${a.time}</b> · ${safe(colOf(a.column_key).name)} · ${a.duration_min} min <span class="fp-ag-ev-p">${pills(a)}</span></p>
        <p>Tutor: <button type="button" class="fp-linkbtn" data-history-customer="${safe(a.customer_id)}">${safe(nc(a.customer_name))}</button>${a.customer_phone ? ' · ' + safe(a.customer_phone) : ' · sem WhatsApp'}</p>
        ${a.pet_id ? `<p>${FPIcon('paw')} <button type="button" class="fp-linkbtn" data-open-pet="${safe(a.pet_id)}">${safe(nc(a.pet_name))}</button> <small>${safe([a.pet_species, a.pet_breed, a.pet_size].filter(Boolean).join(' · '))}</small></p>` : ''}
        ${a.pet_temperament || a.pet_notes ? `<div class="fp-ag-alert">${FPIcon('alert')}<div>${a.pet_temperament ? `<b>${safe(a.pet_temperament)}</b>` : ''}${a.pet_temperament && a.pet_notes ? ' · ' : ''}${safe(a.pet_notes || '')}</div></div>` : ''}
        ${(a.services || []).length ? `<div class="fp-ag-svclist">${a.services.map(s => `<span>${safe(s.name)}${s.price_cents != null ? ' <b>' + brl(s.price_cents) + '</b>' : ''}</span>`).join('')}${a.total_cents != null ? `<span class="fp-ag-total">Total ${brl(a.total_cents)}</span>` : ''}</div>` : '<p class="nv-help">Sem serviço escolhido.</p>'}
        ${a.notes ? `<p class="fp-ag-notes">${safe(a.notes)}</p>` : ''}
        ${a.order_id ? `<p class="fp-ag-order">Pedido ${safe(a.order_number || '')} · ${a.order_status === 'completed' ? 'pronto' : a.order_status === 'queued' ? 'na fila' : 'em atendimento'}${pay ? ' · ' + pay[1].toLowerCase() : ''}</p>` : ''}
        ${canAct && !past && ['scheduled', 'confirmed'].includes(a.status) ? `<section class="fp-ag-confirm"><div class="fp-ag-confirm-h"><b>Confirmação pelo WhatsApp</b>${a.confirm_sent_at ? `<small>enviada ${dm(String(a.confirm_sent_at).slice(0, 10))}</small>` : ''}</div>
          <details><summary>Ver mensagem</summary><pre class="fp-bath-pre">${safe(confirmText(a))}</pre></details>
          <div class="nv-row"><button type="button" class="nv-button secondary fp-ag-sm" data-ag-copy>Copiar</button>${wa ? `<button type="button" class="nv-button ${a.confirm_sent_at ? 'secondary' : 'fp-whats'} fp-ag-sm" data-ag-wa>${a.confirm_sent_at ? 'Reenviar' : 'Enviar'}</button>` : ''}
            ${a.status === 'confirmed' ? '<span class="fp-bath-warned">Tutor confirmou</span>' : '<button type="button" class="nv-button secondary fp-ag-sm" data-ag-status="confirmed">Tutor confirmou</button>'}</div></section>` : ''}
        <div class="fp-ag-btns">
          ${canAct && a.status !== 'no_show' ? (sales ? `<button type="button" class="nv-button" data-ag-arrive>${FPIcon('cash')}Chegou · abrir no caixa</button>` : '') : ''}
          ${!a.order_id ? `<button type="button" class="nv-button secondary" data-ag-edit>${FPIcon('edit')}Editar / remarcar</button>` : ''}
          ${canAct && a.status !== 'no_show' && a.date <= today() ? '<button type="button" class="nv-button secondary" data-ag-status="no_show">Faltou</button>' : ''}
          ${['canceled', 'no_show'].includes(a.status) ? '<button type="button" class="nv-button secondary" data-ag-status="scheduled">Voltar para agendado</button>' : ''}
          ${canAct && a.status !== 'no_show' ? '<button type="button" class="nv-button secondary fp-ag-danger" data-ag-status="canceled">Cancelar agendamento</button>' : ''}
          <button type="button" class="nv-button secondary" data-ag-again>${FPIcon('calendar')}Agendar outro para ${safe(first(a.pet_name) || 'este tutor')}</button>
        </div></div>`);
    const d = $('editorDialog');
    const upd = x => { const i = appts.findIndex(y => y.id === x.id); if (i >= 0) appts[i] = x; else appts.push(x); if ($('fpAgMain')) { drawMain(); drawSide(); } };
    d.querySelector('[data-ag-copy]')?.addEventListener('click', async ev => {
      const t = confirmText(a); let ok = false;
      try { await navigator.clipboard.writeText(t); ok = true; } catch { const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;left:-9999px'; document.body.append(x); x.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } x.remove(); }
      if (ok) { ev.target.textContent = 'Copiada'; feedback('Mensagem copiada. Cole no WhatsApp do tutor.'); } else feedback('Não foi possível copiar. Abra "Ver mensagem" e copie o texto.', true);
    });
    d.querySelector('[data-ag-wa]')?.addEventListener('click', async () => {
      const w = window.open(waLink(a.customer_phone, confirmText(a)), '_blank'); if (w) w.opener = null;
      try { a = await api(`/appointments/${a.id}/confirm-sent`, 'POST'); upd(a); openAppt(a.id); } catch (e) { feedback(e.message, true); }
    });
    d.querySelectorAll('[data-ag-status]').forEach(b => b.onclick = async () => {
      const s = b.dataset.agStatus;
      if (s === 'canceled' && !confirm(`Cancelar o agendamento de ${nc(a.pet_name) || nc(a.customer_name)} (${dm(a.date)} às ${a.time})?`)) return;
      b.disabled = true;
      try { a = await api(`/appointments/${a.id}/status`, 'POST', { status: s }); upd(a); if (s === 'confirmed' || s === 'scheduled') openAppt(a.id); else { d.close(); feedback(s === 'canceled' ? 'Agendamento cancelado.' : 'Marcado como falta.'); } }
      catch (e) { b.disabled = false; feedback(e.message, true); }
    });
    d.querySelector('[data-ag-edit]')?.addEventListener('click', () => openBook({}, a));
    d.querySelector('[data-ag-again]')?.addEventListener('click', () => openBook({ customer_id: a.customer_id, pet_id: a.pet_id, pet_name: a.pet_name, column: a.column_key, date: addDays(a.date, 7) }));
    d.querySelector('[data-ag-arrive]')?.addEventListener('click', () => { d.close(); window.FPSales.fromAppointment(a); });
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
        <p id="fpAgSetErr" class="fp-ag-err" role="alert"></p>
        <div class="nv-row fp-ag-actions"><button type="button" class="nv-button secondary" data-close-dialog>Voltar</button><button class="nv-button">Salvar</button></div></form>`);
      const f = $('fpAgSet');
      const read = () => { f.querySelectorAll('[data-ag-cname]').forEach(i => { s.columns[+i.dataset.agCname].name = i.value; }); f.querySelectorAll('[data-ag-ccap]').forEach(i => { const v = parseInt(i.value, 10); s.columns[+i.dataset.agCcap].capacity = v > 0 ? v : null; }); };
      f.querySelector('[data-ag-cadd]')?.addEventListener('click', () => { read(); s.columns.push({ key: '', name: '', capacity: null }); draw(); $('fpAgSet').querySelector(`[data-ag-cname="${s.columns.length - 1}"]`).focus(); });
      f.querySelectorAll('[data-ag-cdel]').forEach(b => b.onclick = () => { read(); const c = s.columns[+b.dataset.agCdel]; if (c.key && appts.some(a => a.column_key === c.key) && !confirm(`Há agendamentos em "${c.name}". Tirar a coluna mesmo assim? Eles ficam guardados, mas fora da grade.`)) return; s.columns.splice(+b.dataset.agCdel, 1); draw(); });
      f.onsubmit = async e => {
        e.preventDefault(); read();
        const used = new Set();
        const cols = s.columns.filter(c => c.name.trim()).map(c => { let k = c.key || norm(c.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'col'; while (used.has(k)) k += '2'; used.add(k); return { key: k, name: c.name.trim(), capacity: c.capacity }; });
        const body = { columns: cols, open: f.elements.open.value, close: f.elements.close.value, slot: +f.elements.slot.value, default_duration: +f.elements.dur.value,
          closed_weekdays: [...f.querySelectorAll('[data-ag-closed]:checked')].map(i => +i.dataset.agClosed) };
        try { settings = await api('/agenda/settings', 'PATCH', body); $('editorDialog').close(); feedback('Agenda configurada.'); if (activeView === 'agenda' && aliveRef()) await refresh(); }
        catch (error) { $('fpAgSetErr').textContent = error.message; }
      };
    };
    draw();
  }

  // ---------- cliques ----------
  document.addEventListener('click', async e => {
    if (activeView !== 'agenda') return;
    const t = e.target.closest('[data-ag-step],[data-ag-today],[data-ag-mode],[data-ag-new],[data-ag-new-day],[data-ag-go],[data-ag-day],[data-ag-month],[data-ag-open],[data-ag-settings],.fp-ag-col');
    if (!t || !boxRef?.contains(t)) return;
    try {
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
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.fp-ag-ev[data-ag-open]')) { e.preventDefault(); e.target.click(); } });
  document.addEventListener('change', e => { if (e.target.matches('[data-ag-canceled]')) { showCanceled = e.target.checked; drawMain(); drawSide(); } });
  window.addEventListener('resize', () => { if (activeView === 'agenda' && boxRef?.isConnected && settings) { const n = narrow(); if (n && mode === 'day') { mode = 'list'; draw(); } } });

  window.FPAgenda = {
    load, enabled: () => window.__fpNiche === 'pet',
    // Usado pelo "Banho em dia": abre o agendamento já com o tutor e o pet.
    book: pre => openBook(pre)
  };
})();
