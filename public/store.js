const token = sessionStorage.getItem('nv_token');
// Este navegador é da equipe: aberturas do acompanhamento feitas aqui não contam como cliente.
try { if (token) localStorage.setItem('fp_staff', '1'); } catch { }
const $ = id => document.getElementById(id);
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Nome ou foto do cliente: clicar abre o histórico dele (customer-history.js).
const custLink = (id, html) => id ? `<span class="fp-cust-link" role="button" tabindex="0" data-customer-history="${safe(id)}" title="Ver o histórico do cliente">${html}</span>` : html;
const cap = value => { const text = String(value || '').trim(); return text ? text[0].toLocaleUpperCase('pt-BR') + text.slice(1) : ''; };
// Fidelidade com filtros: dias em que não conta (promoção) e serviços que contam (ex.: só banhos).
const LF_DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const loyaltyFilters = (l, services) => {
  const off = (l.loyalty_off_weekdays || []).map(Number), ids = new Set((l.loyalty_service_ids || []).map(String));
  const css = `<style>.lf-block{margin:10px 0 12px}.lf-title{font-weight:600;font-size:14px}.lf-days{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:6px}
    .lf-days label,.lf-svc{display:flex;gap:6px;align-items:center;font-size:14px;cursor:pointer}.lf-block input[type=checkbox]{width:16px;height:16px;min-height:0;padding:0;margin:0;flex:none}
    .lf-tools{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.lf-tools input{flex:1;min-width:160px;padding:10px 12px;border:1px solid var(--nv-border,#dcdfe4);border-radius:10px;font:inherit;background:transparent;color:inherit}
    .lf-list{max-height:260px;overflow:auto;border:1px solid var(--nv-border,#ddd);border-radius:8px;padding:8px 12px;display:grid;gap:6px}</style>`;
  const days = `<div class="lf-block"><span class="lf-title">Dias que NÃO contam (ex.: dia de promoção)</span><div class="lf-days">${LF_DAYS.map((d, n) => `<label><input type="checkbox" name="lf_off" value="${n}" ${off.includes(n) ? 'checked' : ''}> ${d}</label>`).join('')}</div></div>`;
  if (!services.length) return css + days + '<p class="nv-help">Cadastre os serviços no caixa para escolher quais contam. Sem escolha, qualquer atendimento ou compra conta.</p>';
  const list = services.map(sv => `<label class="lf-svc" data-name="${safe(sv.name.toLowerCase())}"><input type="checkbox" name="lf_svc" value="${sv.id}" ${ids.has(String(sv.id)) ? 'checked' : ''}> ${safe(sv.name)}</label>`).join('');
  return css + days + `<div class="lf-block"><span class="lf-title">Serviços que contam</span> <span class="nv-help" data-lf-count></span>
    <p class="nv-help">Nenhum marcado: qualquer atendimento ou compra conta. Marcados: só conta quando o atendimento tem um deles.</p>
    <div class="lf-tools"><input type="search" data-lf-search placeholder="Filtrar (ex.: banho)"><button type="button" class="nv-button secondary" data-lf-mark>Marcar os filtrados</button><button type="button" class="nv-button secondary" data-lf-clear>Desmarcar todos</button></div>
    <div class="lf-list">${list}</div></div>`;
};
const bindLoyaltyFilters = f => {
  const search = f.querySelector('[data-lf-search]'); if (!search) return;
  const rows = [...f.querySelectorAll('.lf-svc')], count = f.querySelector('[data-lf-count]');
  const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const upd = () => { const n = f.querySelectorAll('[name=lf_svc]:checked').length; count.textContent = n ? `(${n} marcado${n > 1 ? 's' : ''})` : '(todos contam)'; };
  search.oninput = () => { const t = norm(search.value.trim()); rows.forEach(r => { r.hidden = !!t && !norm(r.dataset.name).includes(t); }); };
  f.querySelector('[data-lf-mark]').onclick = () => { rows.filter(r => !r.hidden).forEach(r => { r.querySelector('input').checked = true; }); upd(); };
  f.querySelector('[data-lf-clear]').onclick = () => { rows.forEach(r => { r.querySelector('input').checked = false; }); upd(); };
  f.addEventListener('change', upd); upd();
};
const field = (name, label, value = '', type = 'text') => `<label class="nv-field">${label}<input name="${name}" type="${type}" value="${safe(value)}"></label>`;
const selectOptions = items => items.map(item => `<option value="${safe(item.id)}">${safe(cap(item.name))}</option>`).join('');
const notice = text => `<p class="nv-help">${safe(text)}</p>`;
const isoLocal = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const labels = { queued: 'Na fila', live: 'Em atendimento', paused: 'Pausado', completed: 'Finalizado' };
const detailLabels = { vehicle: 'Veículo', device: 'Aparelho', other: 'Item / serviço' };
const currentStep = o => o.status === 'completed' ? 'Finalizado' : cap(o.steps?.[o.step_index] || labels[o.status]);
// Medição: avisa a central quando o link de acompanhamento sai pelo WhatsApp ou é copiado.
// Não atrasa nada na tela; se falhar, a loja nem percebe.
function measureShare(text, channel) {
  const links = String(text || '').match(/https?:\/\/[^\s]+/g) || [];
  for (const link of links) {
    let path; try { path = new URL(link).pathname; } catch { continue; }
    if (!/^\/p\/[\w-]{16,100}\/?$/.test(path) && !/^\/[a-z0-9-]{3,60}\/\d{4,5}\/?$/.test(path)) continue;
    try { fetch('/api/store/link-shares', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (sessionStorage.getItem('nv_token') || '') }, body: JSON.stringify({ link, channel }) }).catch(() => {}); } catch { }
  }
}
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="https://wa.me/"]');
  if (a) { try { measureShare(new URL(a.href).searchParams.get('text'), 'whatsapp'); } catch { } }
}, true);
const trackingUrl = o => (o.order_number && storeSettings.slug) ? (storeSettings.short_link_base || location.origin) + '/' + storeSettings.slug + '/' + o.order_number : location.origin + '/p/' + o.share_code;
const newest = (a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id.localeCompare(a.id);
let activeView = 'home', storeSettings = {}, cachedOrders = [], cachedProcesses = [], cachedCustomers = [];
let refreshPromise = null, refreshAgain = false, viewVersion = 0;
let orderDate = isoLocal(new Date());
const filters = { home: { search: '', status: '', sort: 'newest' }, orders: { search: '', status: '', sort: 'newest' } };
const openedOrders = new Set();

async function api(path, method = 'GET', body) {
  const response = await fetch('/api' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(data.error || 'Não foi possível concluir a operação'), {status:response.status, code:data.code, pay_url:data.pay_url});
  return data;
}
function showUndo(id, [action, label]) {
  const node = $('panelFeedback'); const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'nv-button secondary fp-undo'; btn.textContent = label; btn.dataset.transitionId = id; btn.dataset.action = action;
  node.append(' ', btn); clearTimeout(showUndo.timer); showUndo.timer = setTimeout(() => btn.remove(), 15000);
}
function showWhatsOffer(o, key = 'started') {
  const node = $('panelFeedback'); const a = document.createElement('a'); a.className = 'nv-button fp-whats'; a.target = '_blank'; a.rel = 'noopener'; a.href = whatsFor(o, key); a.textContent = whatsPhone(o) ? 'Avisar cliente no WhatsApp' : 'Avisar no WhatsApp';
  node.append(' ', a);
}
function feedback(message, error = false) {
  const node = $('panelFeedback'); node.textContent = message; node.classList.toggle('error', error); node.hidden = !message;
}
const stepsView = o => `<div class="nv-steps">${(o.steps || []).map((step, i) => `<span class="nv-step ${o.status === 'completed' || i < o.step_index ? 'done' : i === o.step_index && o.status === 'live' ? 'active' : ''}">${i + 1}. ${safe(cap(step))}</span>`).join('')}</div>`;

const canReopen = o => o.status === 'completed' && o.completed_at && Date.now() - new Date(o.completed_at) < 24 * 3600000;
function undoButtons(o, b) {
  if (['live', 'paused'].includes(o.status) && o.step_index > 0) return b('back', 'Voltar etapa');
  if (['live', 'paused'].includes(o.status) && o.started_at) return b('back', 'Voltar para a fila');
  if (canReopen(o)) return b('reopen', 'Reabrir pedido');
  return '';
}
const undoOf = { advance: ['back', 'Desfazer avanço'], complete: ['reopen', 'Reabrir pedido'], start: ['back', 'Desfazer início'], back: null };
const DEFAULT_TEMPLATES = {
  created: 'Olá, {cliente}! Recebemos seu {item} na {loja} (pedido {pedido}). Acompanhe por aqui, inclusive ao vivo: {link}',
  started: 'Olá, {cliente}! Começamos o atendimento do seu {item}. Acompanhe ao vivo: {link}',
  advanced: 'Olá, {cliente}! Seu {item} passou para a etapa "{etapa}". Acompanhe: {link}',
  paused: 'Olá, {cliente}! O atendimento do seu {item} está pausado no momento. Avisaremos quando retomar. {link}'
};
const TEMPLATE_LABELS = { created: 'Ao criar o pedido', started: 'Ao iniciar o atendimento', advanced: 'Ao avançar de etapa', paused: 'Ao pausar' };
function messageFor(o, key) {
  const template = key === 'ready' ? (storeSettings.ready_message || 'Olá, {cliente}! Seu {item} está pronto para retirada na {loja}. Acompanhe: {link}') : ((storeSettings.message_templates || {})[key] || DEFAULT_TEMPLATES[key]);
  const values = { cliente: greetName(o.customer) || 'tudo bem', item: itemLabel(o), loja: storeSettings.name || 'loja', pedido: o.external_reference || o.order_number || '', link: o.share_code ? trackingUrl(o) : '', etapa: cap(currentStep(o)) };
  return template.replace(/\{(cliente|item|loja|pedido|link|etapa)\}/g, (_, k) => values[k]).replace(/\s+/g, ' ').trim();
}
const whatsFor = (o, key) => { const phone = whatsPhone(o); return 'https://wa.me/' + (phone || '') + '?text=' + encodeURIComponent(messageFor(o, key)); };
function startMessage(o) {
  const nome = greetName(o.customer);
  return (nome ? 'Olá, ' + nome + '! ' : 'Olá! ') + 'Recebemos seu ' + itemLabel(o) + ' na ' + (storeSettings.name || 'loja') + ' (pedido ' + (o.external_reference || o.order_number || '') + '). Acompanhe por aqui, inclusive ao vivo: ' + trackingUrl(o);
}
const whatsUrl = o => whatsFor(o, o.status === 'queued' ? 'created' : o.status === 'paused' ? 'paused' : o.status === 'completed' ? 'ready' : 'started');
// ---------- Envio do link de acompanhamento ----------
// Todo pedido criado abre na hora a janela de envio. Sem envio (ou motivo), o pedido fica marcado "Link não enviado".
// Pedidos de antes do recurso não cobram envio (link_due=false), a não ser que o cliente tenha venda em "A receber" aberta.
const sharedNow = new Set(); // enviado agora, antes da próxima atualização da lista
const linkPending = o => !!o && o.status !== 'completed' && !!o.share_code && o.link_due !== false && !o.link_shared_at && !sharedNow.has(o.id) && !['no_whatsapp', 'other_way'].includes(o.link_skip);
const linkBadge = o => linkPending(o) ? `<button type="button" class="fp-link-pending" data-share-order="${safe(o.id)}" title="O cliente ainda não recebeu o link de acompanhamento">Link não enviado · Enviar</button>` : '';
const SKIP_LABELS = { no_whatsapp: 'Cliente sem WhatsApp', other_way: 'Enviei de outro jeito', later: 'Envio depois' };
function shareSheet(o, { key = 'created', intro = '' } = {}) {
  if (!o?.share_code) return;
  let dlg = $('shareDialog');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'shareDialog'; dlg.className = 'nv-dialog fp-share-dialog'; dlg.setAttribute('aria-labelledby', 'shareTitle'); document.body.append(dlg); }
  const link = trackingUrl(o), phone = whatsPhone(o), name = greetName(o.customer);
  dlg.dataset.orderId = o.id;
  dlg.innerHTML = `<div class="fp-share"><button type="button" class="fp-share-x" data-share-close aria-label="Fechar">×</button>
    <h2 id="shareTitle">Enviar o acompanhamento${name ? ' para ' + safe(name) : ''}</h2>
    <p class="fp-share-intro">${safe(intro || orderRef(o) + ' criado. Envie o link para o cliente acompanhar a fila e assistir ao vivo.')}</p>
    <a class="nv-button fp-whats fp-share-main" data-share-send target="_blank" rel="noopener" href="${safe(whatsFor(o, key))}">${phone ? 'Enviar no WhatsApp do cliente' : 'Escolher o contato no WhatsApp'}</a>
    ${phone ? '' : '<p class="fp-share-hint">Este cliente está sem WhatsApp no cadastro. O WhatsApp vai abrir para você escolher o contato.</p>'}
    <div class="fp-share-link"><input readonly value="${safe(link)}" aria-label="Link de acompanhamento"><button type="button" class="nv-button secondary" data-share-copy>Copiar</button></div>
    <details class="fp-share-skip"><summary>Não vou enviar agora</summary><div class="fp-share-reasons">${Object.entries(SKIP_LABELS).map(([k, v]) => `<button type="button" class="nv-button secondary" data-share-skip="${k}">${v}</button>`).join('')}</div>
    <p class="fp-share-hint">"Envio depois" mantém o aviso de link não enviado no pedido.</p></details></div>`;
  const done = msg => { sharedNow.add(o.id); dlg.close(); feedback(msg); renderLiveLists(); setTimeout(() => reload(true).catch(() => {}), 1500); };
  dlg.querySelector('[data-share-send]').addEventListener('click', () => setTimeout(() => done('Link enviado pelo WhatsApp.'), 50));
  dlg.querySelector('[data-share-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(link); } catch { dlg.querySelector('.fp-share-link input').select(); document.execCommand?.('copy'); }
    measureShare(link, 'copy'); done('Link copiado. Cole na conversa com o cliente.');
  };
  dlg.querySelectorAll('[data-share-skip]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await api('/store/orders/' + o.id + '/link-skip', 'POST', { reason: b.dataset.shareSkip }); dlg.close(); feedback(b.dataset.shareSkip === 'later' ? 'Ok. O pedido fica marcado como "Link não enviado".' : 'Registrado: ' + SKIP_LABELS[b.dataset.shareSkip].toLowerCase() + '.'); await reload(true); }
    catch (err) { feedback(err.message, true); } finally { b.disabled = false; }
  });
  dlg.querySelector('[data-share-close]').onclick = () => dlg.close();
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('[data-share-send]').focus();
}
function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let max = 1280, quality = 0.8, data = '';
      for (let attempt = 0; attempt < 6; attempt++) {
        const scale = Math.min(1, max / Math.max(img.width, img.height)), canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (data.length * 0.75 <= 290000) return resolve({ mime_type: 'image/jpeg', base64: data });
        quality -= 0.1; max = Math.round(max * 0.85);
      }
      reject(Error('Não foi possível reduzir a foto. Tente outra imagem.'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(Error('Arquivo não é uma imagem válida.')); };
    img.src = url;
  });
}
async function uploadPhotos(orderId, files, status, kind = 'arrival') {
  const list = [...files].slice(0, kind === 'final' ? 3 : 6); let sent = 0;
  for (const file of list) { if (status) status.textContent = 'Enviando foto ' + (sent + 1) + ' de ' + list.length + '…'; await api('/orders/' + orderId + '/photos', 'POST', { ...(await compressPhoto(file)), kind }); sent++; }
  return sent;
}
const photoUrl = (o, id) => '/api/public/orders/' + encodeURIComponent(o.share_code) + '/photos/' + id;
function photoStrip(o) {
  return photoRow(o, o.photos || [], 'arrival') + (o.status !== 'queued' || (o.final_photos || []).length ? photoRow(o, o.final_photos || [], 'final') : '');
}
function photoRow(o, photos, kind) {
  const max = kind === 'final' ? 3 : 6, title = kind === 'final' ? 'Foto final <span class="nv-help">(o cliente vê no link)</span>' : 'Como chegou';
  return `<div class="fp-photos"><strong>${title}</strong><div class="fp-photo-row">${photos.map(id => `<span class="fp-photo"><a href="${photoUrl(o, id)}" target="_blank" rel="noopener"><img src="${photoUrl(o, id)}" alt="Foto do pedido" loading="lazy"></a><button type="button" class="fp-photo-del" data-photo-del="${safe(id)}" data-photo-order="${safe(o.id)}" aria-label="Apagar foto">×</button></span>`).join('')}${photos.length < max ? `<label class="fp-photo-add">+ Foto<input type="file" accept="image/*" multiple hidden data-photo-order="${safe(o.id)}" data-photo-kind="${kind}"></label>` : ''}</div></div>`;
}
function transitionActions(o) {
  const button = (action, label, primary = false) => `<button type="button" class="nv-button ${primary ? '' : 'secondary'}" data-transition-id="${safe(o.id)}" data-action="${action}">${label}</button>`;
  let html = '';
  if (o.status === 'queued') html += button('start', 'Iniciar atendimento', true) + button('pause', 'Pausar');
  if (o.status === 'live') html += button(o.step_index < o.steps.length - 1 ? 'advance' : 'complete', o.step_index < o.steps.length - 1 ? 'Próxima etapa' : 'Concluir pedido', true) + button('pause', 'Pausar');
  if (o.status === 'paused') html += button('resume', o.started_at ? 'Retomar atendimento' : 'Retomar fila', true);
  html += undoButtons(o, button);
  return html;
}
const nicheNoun = () => ({ electronics: 'aparelho', automotive: 'veículo', carwash: 'veículo', pet: 'pet', food: 'pedido' }[storeSettings.niche] || 'pedido');
const itemLabel = o => FP.itemLabel(storeSettings.niche, o.details || {});
const orderRef = o => 'Pedido ' + (o.external_reference || o.order_number || o.id.slice(0, 8));
// Primeiro nome para mensagens: "lucas cardeal" → "Lucas", "*Elias*" → "Elias", ".IRMA ADRIANA" → "Irma".
// Nome que é só telefone ou "Contato 1234" (importados sem nome) não vira saudação.
const greetName = name => {
  const raw = String(name || '').trim();
  if (!raw || /^contato\s+\d+$/i.test(raw)) return '';
  for (const word of raw.split(/\s+/)) {
    const m = word.match(/\p{L}[\p{L}\p{M}'’-]*/u);
    if (m) { if (m[0].length <= 3 && m[0] === m[0].toLocaleUpperCase('pt-BR')) return m[0]; const t = m[0].toLocaleLowerCase('pt-BR'); return t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1); }
  }
  return '';
};
function whatsPhone(o) {
  let digits = String(o.customer_phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
  return /^55\d{10,11}$/.test(digits) ? digits : null;
}
function readyMessage(o) {
  const template = storeSettings.ready_message || 'Olá, {cliente}! Seu {item} está pronto para retirada na {loja}. Acompanhe: {link}';
  const values = { cliente: greetName(o.customer) || 'tudo bem', item: itemLabel(o), loja: storeSettings.name || 'loja', pedido: o.external_reference || o.order_number || '', link: o.share_code ? trackingUrl(o) : '' };
  return template.replace(/\{(cliente|item|loja|pedido|link)\}/g, (_, key) => values[key]).replace(/\s*Acompanhe:\s*$/, '').trim();
}
const minutesSince = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'min'; };
const isLastStep = o => o.step_index >= (o.steps || []).length - 1;
const queuedOrders = () => cachedOrders.filter(o => o.status === 'queued').sort((a, b) => (a.queue_rank ?? Infinity) - (b.queue_rank ?? Infinity) || newest(b, a));
function finishButtons(o) {
  const phone = whatsPhone(o), finals = (o.final_photos || []).length;
  return `<label class="nv-button secondary fp-final-photo">${finals ? 'Foto final ✓' : 'Tirar foto final'}<input type="file" accept="image/*" capture="environment" hidden data-photo-order="${safe(o.id)}" data-photo-kind="final"${finals >= 3 ? ' disabled' : ''}></label><button type="button" class="nv-button fp-whats" data-finish-id="${safe(o.id)}" data-notify="1" ${phone ? '' : 'disabled title="Cliente sem telefone válido cadastrado"'}>Finalizar e avisar no WhatsApp</button><button type="button" class="nv-button secondary" data-finish-id="${safe(o.id)}" data-notify="0">Só finalizar</button>`;
}
function liveActions(o) {
  const b = (action, label, primary = false) => `<button type="button" class="nv-button ${primary ? '' : 'secondary'}" data-transition-id="${safe(o.id)}" data-action="${action}">${label}</button>`;
  let html = '';
  if (o.status === 'live') html += isLastStep(o) ? finishButtons(o) : b('advance', 'Avançar para ' + safe(cap(o.steps[o.step_index + 1])), true);
  if (o.status === 'live') html += b('pause', 'Pausar');
  if (o.status === 'paused') html += b('resume', o.started_at ? 'Retomar atendimento' : 'Retomar fila', true);
  html += undoButtons(o, b);
  return html + `<a class="nv-button secondary" target="_blank" rel="noopener" href="${safe(trackingUrl(o))}">Acompanhamento</a><a class="nv-button secondary fp-whats-soft" target="_blank" rel="noopener" href="${safe(whatsUrl(o))}">Enviar ao cliente</a><button type="button" class="nv-button secondary fp-more" data-expand-live="${safe(o.id)}" aria-expanded="${expandedLive.has(o.id)}">${expandedLive.has(o.id) ? 'Menos' : 'Detalhes'}</button>`;
}
function liveCard(o) {
  const steps = (o.steps || []).map((step, i) => `<span class="${i < o.step_index ? 'done' : i === o.step_index ? 'current' : ''}">${safe(cap(step))}</span>`).join('');
  const pill = o.status === 'paused' ? '<span class="nv-pill orange">Pausado</span>' : isLastStep(o) ? '<span class="nv-pill green">Pronto</span>' : '<span class="nv-pill">Em andamento</span>';
  return `<article class="fp-card" data-live-id="${safe(o.id)}"><div class="fp-card-head"><div><strong>${safe(orderRef(o))}</strong> ${pill}<p>${custLink(o.customer_id, safe(cap(o.customer || 'Cliente não vinculado')))} · ${safe(itemLabel(o))}</p>${linkBadge(o)}</div><span class="nv-help">${safe(cap(currentStep(o)))}</span></div><div class="fp-bar" aria-label="Etapas">${steps}</div><div class="fp-buttons">${liveActions(o)}</div>${expandedLive.has(o.id) ? liveDetails(o) : ''}</article>`;
}
const expandedLive = new Set();
function liveDetails(o) {
  const d = o.details || {}, info = (k, v) => v ? `<div><dt>${safe(k)}</dt><dd>${safe(v)}</dd></div>` : '';
  return `<div class="fp-live-details"><dl class="nv-detail-grid">${o.customer ? `<div><dt>Cliente</dt><dd>${custLink(o.customer_id, safe(o.customer))}</dd></div>` : ''}${info('Contato', o.customer_phone || o.customer_email)}${FP.detailInfo(storeSettings.niche, d).map(([k, v]) => info(k, v)).join('')}${info('Serviço solicitado', d.service)}${info('Observações internas', d.notes)}${info('Recebido em', new Date(o.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}${info('Acompanhamento', o.link_opens ? 'Aberto ' + o.link_opens + (o.link_opens > 1 ? ' vezes' : ' vez') + (o.link_people > 1 ? ' por ' + o.link_people + ' pessoas' : '') : 'Ainda não aberto pelo cliente')}</dl>${photoStrip(o)}<div class="fp-buttons"><button type="button" class="nv-button secondary" data-edit-order="${safe(o.id)}">Editar dados</button><button type="button" class="nv-button secondary" data-copy-order="${safe(o.id)}">Copiar link</button></div></div>`;
}
function setHtml(node, html) { if (node && node.dataset.signature !== html) { node.innerHTML = html; node.dataset.signature = html; } }
function renderNow() {
  const live = cachedOrders.filter(o => ['live', 'paused'].includes(o.status) && o.started_at).sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const queue = queuedOrders();
  setHtml($('liveOrders'), live.length ? live.map(liveCard).join('') : '<p class="fp-empty">Nenhum pedido em atendimento. Inicie o próximo da fila.</p>');
  if ($('liveCount')) $('liveCount').textContent = live.length + (live.length === 1 ? ' pedido' : ' pedidos');
  if (!$('homeQueue')?.dataset.dragging) setHtml($('homeQueue'), queue.length ? queue.map((o, i) => `<div class="fp-queue-item" data-id="${safe(o.id)}"><button type="button" class="fp-drag fp-drag-sm" data-drag-handle aria-label="Arrastar para mudar a posição"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></button><span class="fp-pos">${i + 1}</span><div><strong>${safe(orderRef(o))} · ${custLink(o.customer_id, safe(greetName(o.customer) || 'Cliente'))}</strong><p>${safe(itemLabel(o))} · esperando há ${minutesSince(o.created_at)}</p></div><button type="button" class="nv-button" data-transition-id="${safe(o.id)}" data-action="start">Iniciar</button></div>`).join('') : '<p class="fp-empty">Ninguém esperando.</p>');
  enableQueueDrag($('homeQueue'), '.fp-queue-item');
  if ($('queueCount')) $('queueCount').textContent = queue.length + ' esperando';
  const actions = [];
  const ready = live.find(o => o.status === 'live' && isLastStep(o));
  if (ready) actions.push(`<div class="fp-action ready"><span class="fp-kind"><span class="fp-dot"></span>Pronto para avisar</span><strong>${safe(orderRef(ready))} · ${safe(itemLabel(ready))}</strong><p>Chegou em ${safe(cap(currentStep(ready)))}. Finalize e avise o cliente.</p><div class="fp-buttons">${finishButtons(ready)}</div></div>`);
  const noLink = cachedOrders.filter(linkPending).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  if (noLink.length) { const first = noLink[0]; actions.push(`<div class="fp-action next fp-action-link" data-link-pending="${noLink.length}"><span class="fp-kind"><span class="fp-dot"></span>Link não enviado</span><strong>${noLink.length === 1 ? '1 pedido sem link' : noLink.length + ' pedidos sem link'}</strong><p>${safe(orderRef(first))} · ${safe(cap(first.customer || 'Cliente não vinculado'))}. Sem o link o cliente não acompanha nem assiste ao vivo.</p><button type="button" class="nv-button" data-share-order="${safe(first.id)}">Enviar link${noLink.length > 1 ? ' do mais antigo' : ''}</button></div>`); }
  // Pausados já aparecem com "Retomar" no card Em atendimento; não repetir aqui.
  // O próximo da fila já aparece com "Iniciar" no card Fila ao lado; não repetir aqui.
  setHtml($('nowActions'), actions.join('')); const nowBox = document.querySelector('.fp-now'); if (nowBox) nowBox.hidden = !actions.length;
}
function orderCard(o) {
  const d = o.details || {};
  const item = FP.itemLabel(storeSettings.niche, d);
  const info = (label, value) => `<div><dt>${label}</dt><dd>${safe(value || 'Não informado')}</dd></div>`;
  return `<div class="fp-row"><div class="fp-row-main"><span class="nv-eyebrow">Pedido #${safe(o.external_reference || o.order_number || o.id.slice(0, 8))} · ${new Date(o.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span><h3>${custLink(o.customer_id, safe(cap(o.customer || 'Cliente não vinculado')))}</h3><p>${safe(item)} · ${safe(o.process)}</p>${linkBadge(o)}</div>
    <div class="fp-row-step"><div><span class="nv-pill ${o.status === 'completed' ? 'green' : o.status === 'paused' ? 'orange' : ''}">${labels[o.status]}</span> <strong>${safe(currentStep(o))}</strong></div>${stepsView(o)}</div>
    <div class="fp-row-actions">${transitionActions(o)}<button class="fp-icon-btn" data-delete-order="${safe(o.id)}" aria-label="Excluir pedido" title="Excluir pedido"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></div></div>
    <details class="nv-order-details" data-details-id="${safe(o.id)}" ${openedOrders.has(o.id) ? 'open' : ''}><summary>Detalhes do pedido</summary>
      <dl class="nv-detail-grid">${o.customer ? `<div><dt>Cliente</dt><dd>${custLink(o.customer_id, safe(o.customer))}</dd></div>` : info('Cliente', '')}${info('Contato', o.customer_phone || o.customer_email)}${FP.detailInfo(storeSettings.niche, d).map(([k, v]) => info(k, v)).join('')}${info('Serviço solicitado', d.service)}${info('Observações internas', d.notes)}</dl>${o.share_code ? photoStrip(o) : ''}
      <div class="nv-order-actions"><button class="nv-button secondary" data-edit-order="${safe(o.id)}">Editar pedido</button><a class="nv-button secondary" target="_blank" rel="noopener" href="${safe(trackingUrl(o))}">Ver acompanhamento</a><button class="nv-button secondary" data-copy-order="${safe(o.id)}">Copiar link</button><a class="nv-button secondary" target="_blank" rel="noopener" href="${safe(whatsUrl(o))}">${whatsPhone(o) ? 'WhatsApp do cliente' : 'WhatsApp'}</a></div>${photoStrip(o)}
    </details>`;
}
function renderOrderList(container, orders) {
  if (!container) return;
  const existing = new Map([...container.querySelectorAll(':scope > [data-order-id]')].map(node => [node.dataset.orderId, node]));
  container.querySelector(':scope > .nv-empty')?.remove();
  for (const n of [...container.childNodes]) if (n.nodeType === Node.TEXT_NODE) n.remove(); // tira o "Carregando pedidos…" inicial
  for (const [index, order] of orders.entries()) {
    let node = existing.get(order.id); existing.delete(order.id);
    if (!node) { node = document.createElement('article'); node.className = 'nv-order-card'; node.dataset.orderId = order.id; }
    const signature = JSON.stringify(order);
    if (node.dataset.signature !== signature) { node.innerHTML = orderCard(order); node.dataset.signature = signature; }
    if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null);
  }
  for (const node of existing.values()) node.remove();
  if (!orders.length) container.innerHTML = '<p class="nv-empty nv-help">Nenhum pedido encontrado com estes filtros.</p>';
}
function toolbar(scope) {
  const state = filters[scope];
  if(scope==='home')return `<div class="nv-home-list-tools"><input type="search" data-filter-scope="home" data-filter="search" aria-label="Buscar pedidos na visão geral" placeholder="Buscar cliente, pedido ou item"><details class="nv-sort-options"><summary>Ordenar</summary><select aria-label="Ordenar pedidos na visão geral" data-filter-scope="home" data-filter="sort"><option value="newest">Mais recentes primeiro</option><option value="oldest">Mais antigos primeiro</option></select></details></div>`;
  return `<div class="nv-order-filters"><label class="nv-field">Buscar pedido<input data-filter-scope="${scope}" data-filter="search" type="search" value="${safe(state.search)}" placeholder="Cliente, número, marca, modelo ou serviço"></label><label class="nv-field">Situação<select data-filter-scope="${scope}" data-filter="status"><option value="">Todas as situações</option>${Object.entries(labels).map(([key, label]) => `<option value="${key}" ${key === state.status ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label class="nv-field">Ordenar<select data-filter-scope="${scope}" data-filter="sort"><option value="newest">Mais recentes primeiro</option><option value="oldest" ${state.sort === 'oldest' ? 'selected' : ''}>Mais antigos primeiro</option></select></label></div>`;
}
function filteredOrders(scope) {
  const state = filters[scope], term = state.search.trim().toLocaleLowerCase('pt-BR');
  return cachedOrders.filter(o => (!state.status || o.status === state.status) && (scope !== 'orders' || !orderDate || isoLocal(new Date(o.created_at)) === orderDate) && (!term || [o.external_reference, o.order_number, o.customer, o.process, ...Object.values(o.details || {})].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term)))).sort(state.sort === 'oldest' ? (a, b) => newest(b, a) : newest);
}
function renderLiveLists() {
  renderNow();
  const home = filteredOrders('home'); renderOrderList($('ordersList'), home);
  if ($('homeCount')) $('homeCount').textContent = `${home.length} de ${cachedOrders.length} pedidos`;
  const orders = filteredOrders('orders'); renderOrderList($('datedOrders'), orders);
  if ($('orderCount')) $('orderCount').textContent = `${orders.length} de ${cachedOrders.length} pedidos`;
  const today = isoLocal(new Date());
  const counts = [cachedOrders.filter(o => isoLocal(new Date(o.created_at)) === today).length, cachedOrders.filter(o => o.status === 'live').length, cachedOrders.filter(o => o.status === 'queued').length, cachedOrders.filter(o => o.status === 'completed').length];
  document.querySelectorAll('#dashboardContent .nv-number').forEach((node, i) => node.textContent = String(counts[i]).padStart(2, '0'));
  if (activeView === 'queues') drawQueue();
  const dialogOrder = cachedOrders.find(o => o.id === $('editorDialog').dataset.orderId);
  if (dialogOrder) {
    const status = $('editorDialog').querySelector('[data-dialog-order-status]');
    if (status) status.textContent = `${labels[dialogOrder.status]} · ${currentStep(dialogOrder)}`;
    const actions = $('editorDialog').querySelector('[data-dialog-order-actions]');
    if (actions) actions.innerHTML = transitionActions(dialogOrder);
  }
}
async function reload(force = false) {
  if (refreshPromise) { if (force) refreshAgain = true; return refreshPromise; }
  refreshPromise = (async () => {
    do {
      refreshAgain = false;
      const [orders, processes] = await Promise.all([api('/orders'), api('/processes')]);
      cachedOrders = orders.sort(newest); cachedProcesses = processes; renderLiveLists();
      const select = $('quickProcess');
      if (select && !select.matches(':focus')) { const value = select.value; select.innerHTML = '<option value="">Acompanhamento rápido padrão</option>' + selectOptions(processes); select.value = value; }
      $('syncStatus').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } while (refreshAgain);
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}
function detailFields(d = {}) { return FP.itemFields(storeSettings.niche, d) || '<p class="nv-help">Este tipo de loja não precisa de dados do item.</p>'; }
const serviceFields = d => `${field('detail_service', 'Serviço solicitado', d?.service)}<label class="nv-field">Observações internas<textarea name="detail_notes" rows="3" maxlength="2000">${safe(d?.notes)}</textarea></label>`;
const readDetails = data => Object.fromEntries([...data].filter(([key]) => key.startsWith('detail_')).map(([key, value]) => [key.slice(7), String(value).trim()]));
function openDialog(html, orderId = '') {
  const dialog = $('editorDialog'); dialog.innerHTML = html; dialog.dataset.orderId = orderId;
  if (!dialog.open) dialog.showModal();
}
const dialogHeader = title => `<div class="nv-heading"><h2 id="dialogTitle">${title}</h2><button type="button" class="nv-button secondary" data-close-dialog aria-label="Fechar">${FPIcon('x')}</button></div>`;
async function editOrder(id) {
  const o = cachedOrders.find(row => row.id === id); if (!o) return;
  const customers = await api('/customers');
  openDialog(`${dialogHeader('Editar pedido')}<p data-dialog-order-status>${labels[o.status]} · ${safe(currentStep(o))}</p><div class="nv-order-actions" data-dialog-order-actions>${transitionActions(o)}</div><form id="editOrderForm"><section class="nv-form-panel"><h3>Cliente e identificação</h3>${field('reference', 'Número do pedido', o.external_reference)}<label class="nv-field">Cliente<select name="customer_id"><option value="">Manter cliente atual</option>${selectOptions(customers)}</select></label></section><section class="nv-form-panel"><h3>Dados do item</h3>${detailFields(o.details)}</section><section class="nv-form-panel"><h3>Serviço e observações</h3>${serviceFields(o.details)}</section><div class="nv-row"><button class="nv-button">Salvar alterações</button><button type="button" class="nv-button secondary" data-close-dialog>Cancelar</button></div><p role="status"></p></form>`, id);
  $('editOrderForm').onsubmit = async e => {
    e.preventDefault(); const form = e.currentTarget, data = new FormData(form), button = form.querySelector('[type="submit"],button'); button.disabled = true;
    try { await api('/orders/' + id, 'PATCH', { reference: String(data.get('reference')).trim(), details: readDetails(data), ...(data.get('customer_id') ? { customer_id: data.get('customer_id') } : {}) }); $('editorDialog').close(); await reload(true); feedback('Pedido atualizado.'); }
    catch (error) { form.querySelector('[role="status"]').textContent = error.message; }
    finally { button.disabled = false; }
  };
}
async function loadOrders(box, version) {
  const [customers, processes] = await Promise.all([api('/customers'), api('/processes')]); if(version !== viewVersion) return; cachedCustomers = customers;
  box.innerHTML = `<section class="nv-card" id="newOrderCard"><div class="nv-heading"><h2>Novo pedido</h2><span class="nv-help">Cadastre e acompanhe por aqui</span></div><form id="completeForm">
    <section class="nv-form-panel"><div class="nv-heading"><h3>1. Cliente</h3><button type="button" class="nv-button secondary" id="addInlineCustomer">+ Cadastrar cliente</button></div><div id="customerPicker"></div>
      <div id="inlineCustomer" class="nv-inline-panel" hidden><h4>Novo cliente</h4>${FP.customerFields({}, 'inline_').replace(/ required/g, '')}<button type="button" class="nv-button secondary" id="saveInlineCustomer">Salvar cliente e selecionar</button><button type="button" class="nv-button secondary" id="cancelInlineCustomer">Cancelar</button><p id="inlineCustomerStatus" role="status"></p></div>
    </section><section class="nv-form-panel"><h3>2. Dados do item</h3>${storeSettings.niche === 'pet' ? '<div id="petChoice" class="fp-pet-choice" hidden></div>' : ''}${detailFields()}<label class="nv-field">Fotos de como chegou (opcional, até 6)<input type="file" name="photos" accept="image/*" multiple></label><p class="nv-help">No celular, toque para tirar a foto na hora. O cliente vê essas fotos no acompanhamento.</p></section>
    <section class="nv-form-panel"><h3>3. Serviço e acompanhamento</h3><div class="fp-proc-cards" role="radiogroup" aria-label="Processo">${processes.map(p => `<label class="fp-proc-card"><input type="radio" name="process_id" value="${safe(p.id)}" required><strong>${safe(p.name)}</strong><span>${(p.steps || []).length} etapas · ${safe((p.steps || []).slice(0, 3).join(' → '))}${(p.steps || []).length > 3 ? '…' : ''}</span></label>`).join('') || '<p class="nv-help">Cadastre um processo na aba Processos.</p>'}</div><div id="processPreview" class="nv-help"></div>${field('reference', 'Número próprio do pedido (opcional)')}${serviceFields()}</section>
    <button class="nv-button" type="submit">Criar pedido</button><p id="completeStatus" role="status"></p></form><div id="completeLink" hidden></div></section>
    <section class="nv-card"><div class="nv-heading"><h2>Pedidos da loja</h2><span class="nv-help" id="orderCount"></span></div>${toolbar('orders')}<div class="nv-datebar"><label>Dia <input id="orderDate" type="date" aria-label="Selecionar dia" value="${orderDate}"></label><button class="nv-button secondary" id="allDates">Todos os dias</button></div><div class="nv-list" id="datedOrders"></div></section>`;
  const form = $('completeForm');
  const isPet = storeSettings.niche === 'pet';
  // Pet shop: ao escolher o tutor, os pets dele aparecem como botões que preenchem o pedido.
  const petChoice = c => {
    const box = $('petChoice'); if (!box) return;
    const pets = (c && c.pets) || [];
    box.hidden = !pets.length;
    box.innerHTML = pets.length ? '<span class="nv-help">Pets de ' + safe(c.name.split(' ')[0]) + ':</span>' + pets.map((p, i) => `<button type="button" class="nv-button secondary" data-pet-fill="${i}">${safe(p.name)}${p.breed ? ' <small>' + safe(p.breed) + '</small>' : ''}</button>`).join('') : '';
    const fill = p => { for (const [k, v] of [['pet_name', p.name], ['species', p.species], ['breed', p.breed], ['size', p.size]]) { const el = form.elements['detail_' + k]; if (el) el.value = v || ''; } box.querySelectorAll('[data-pet-fill]').forEach(b => b.setAttribute('aria-pressed', String(pets[b.dataset.petFill] === p))); };
    box.querySelectorAll('[data-pet-fill]').forEach(b => { b.onclick = () => fill(pets[b.dataset.petFill]); });
    if (pets.length === 1) fill(pets[0]);
  };
  const picker = FP.customerPicker($('customerPicker'), cachedCustomers, c => { if (isPet) petChoice(c); }, isPet ? { placeholder: 'Digite o nome do tutor, telefone, CPF ou o nome do pet' } : {});
  FP.addressAssist($('inlineCustomer'), storeSettings);
  $('customerPicker').addEventListener('fp-new-customer', e => { $('inlineCustomer').hidden = false; form.elements.inline_name.value = e.detail || ''; form.elements.inline_phone.focus(); });
  $('addInlineCustomer').onclick = () => { $('inlineCustomer').hidden = false; form.elements.inline_name.focus(); };
  $('cancelInlineCustomer').onclick = () => { $('inlineCustomer').hidden = true; };
  $('saveInlineCustomer').onclick = async () => {
    const button = $('saveInlineCustomer'); button.disabled = true;
    try {
      const customer = await api('/customers', 'POST', FP.readCustomer(form, 'inline_'));
      picker.add(customer); picker.pick(customer); $('inlineCustomer').hidden = true; $('inlineCustomerStatus').textContent = '';
      $('inlineCustomer').querySelectorAll('input').forEach(input => { input.value = ''; });
      feedback('Cliente cadastrado e selecionado para este pedido.');
    } catch (error) { $('inlineCustomerStatus').textContent = error.message; }
    finally { button.disabled = false; }
  };
  form.addEventListener('change', e => { if (e.target.name !== 'process_id') return; const p = processes.find(p => p.id === e.target.value); $('processPreview').innerHTML = p ? stepsView({ steps: p.steps, status: 'queued', step_index: 0 }) : ''; });
  $('orderDate').onchange = e => { orderDate = e.target.value; renderLiveLists(); };
  $('allDates').onclick = () => { orderDate = ''; $('orderDate').value = ''; renderLiveLists(); };
  form.onsubmit = async e => {
    e.preventDefault(); const data = new FormData(form), button = form.querySelector('[type="submit"]');
    if (!data.get('customer_id')) { $('completeStatus').textContent = 'Selecione ou cadastre o cliente.'; form.querySelector('.fp-combo-input')?.focus(); return; }
    button.disabled = true; $('completeStatus').textContent = '';
    try {
      const result = await api('/orders', 'POST', { customer_id: data.get('customer_id'), process_id: data.get('process_id'), reference: String(data.get('reference')).trim(), details: readDetails(data) });
      const files = form.elements.photos?.files ? [...form.elements.photos.files] : [];
      let photoNote = '';
      if (files.length) { try { const n = await uploadPhotos(result.id, files, $('completeStatus')); photoNote = ' ' + n + ' foto(s) anexada(s).'; } catch (err) { photoNote = ' Fotos não enviadas: ' + err.message; } }
      form.reset(); picker.reset(); $('inlineCustomer').hidden = true; $('processPreview').textContent = '';
      const created = { ...result, external_reference: String(data.get('reference') || '').trim() || null, customer: cachedCustomers.find(c => c.id === data.get('customer_id'))?.name, customer_phone: cachedCustomers.find(c => c.id === data.get('customer_id'))?.phone, details: readDetails(data) };
      const link = created.share_code ? trackingUrl(created) : result.tracking_url;
      $('completeStatus').textContent = 'Pedido ' + (created.external_reference || created.order_number || '') + ' criado.' + photoNote; $('completeLink').hidden = false;
      $('completeLink').innerHTML = `<label class="nv-field">Link de acompanhamento<input readonly value="${safe(link)}"></label><div class="nv-order-actions"><a class="nv-button fp-whats" target="_blank" rel="noopener" href="${safe(whatsFor({ ...created, status: 'queued', steps: [] }, 'created'))}">${whatsPhone(created) ? 'Enviar no WhatsApp do cliente' : 'Enviar no WhatsApp'}</a><a class="nv-button secondary" target="_blank" rel="noopener" href="${safe(link)}">Abrir acompanhamento</a></div>`;
      orderDate = isoLocal(new Date()); $('orderDate').value = orderDate; filters.orders.search = ''; filters.orders.status = ''; document.querySelectorAll('[data-filter-scope="orders"]').forEach(node => { if (node.dataset.filter !== 'sort') node.value = ''; });
      await reload(true); feedback('Pedido criado com sucesso.');
      shareSheet(cachedOrders.find(x => x.id === result.id) || { ...created, status: 'queued', steps: [] });
    } catch (error) { $('completeStatus').textContent = error.message; }
    finally { button.disabled = false; }
  };
  renderLiveLists();
}
function enableQueueDrag(container, itemSelector) {
  if (!container || container.dataset.sortable) return;
  container.dataset.sortable = '1';
  container.addEventListener('pointerdown', e => { if (e.target.closest('[data-drag-handle]')) container.dataset.dragging = '1'; }, true);
  FP.sortable(container, itemSelector, async ids => {
    delete container.dataset.dragging;
    try { await api('/orders/queue-order', 'PUT', { ids }); await reload(true); feedback('Ordem da fila atualizada.'); } catch (error) { feedback(error.message, true); await reload(true); }
  });
}
function drawQueue() {
  const container = $('queueList'); if (!container || container.dataset.dragging) return;
  const orders = cachedOrders.filter(o => o.status === 'queued').sort((a, b) => (a.queue_rank ?? Infinity) - (b.queue_rank ?? Infinity) || newest(b, a));
  const html = orders.map((o, i) => `<article class="nv-order fp-queue-row" data-id="${safe(o.id)}"><button type="button" class="fp-drag" data-drag-handle aria-label="Arrastar para mudar a posição"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></button><span class="fp-pos">${i + 1}</span><div class="fp-queue-info"><strong>${safe(orderRef(o))} · ${custLink(o.customer_id, safe(greetName(o.customer) || 'Cliente'))}</strong><p>${safe(itemLabel(o))} · ${safe(o.process)} · esperando há ${minutesSince(o.created_at)}</p></div></article>`).join('') || notice('Nenhum pedido aguardando.');
  if (container.innerHTML !== html) container.innerHTML = html;
  enableQueueDrag(container, '.fp-queue-row');
}
function customerFields(c = {}) { return FP.customerFields(c); }
function drawCustomers() {
  const container = $('customerList'); if (!container) return;
  const search = ($('customerSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const customers = cachedCustomers.filter(c => [c.name, c.phone, c.email, c.address, ...(c.pets || []).map(p => p.name)].some(v => String(v || '').toLocaleLowerCase('pt-BR').includes(search)));
  $('customerCount').textContent = `${customers.length} de ${cachedCustomers.length} clientes`;
  container.innerHTML = customers.map(c => `<article class="nv-customer-row"><div class="nv-customer-avatar fp-cust-avatar" data-customer-history="${safe(c.id)}" title="Ver o histórico do cliente">${safe((c.name || '?').slice(0, 1).toLocaleUpperCase('pt-BR'))}</div><div class="nv-customer-info"><h3><button type="button" class="fp-linkbtn" data-history-customer="${safe(c.id)}" title="Ver o histórico deste cliente">${safe(cap(c.name))}</button>${c.source === 'qrcode' && Date.now() - new Date(c.created_at).getTime() < 7 * 864e5 ? ' <span class="nv-pill" style="font-size:11px;vertical-align:middle">Novo pelo QR</span>' : ''}</h3><p>${safe(c.phone || 'Telefone não informado')}${c.email ? ' · ' + safe(c.email) : ''}</p>${c.address ? `<p>${safe(c.address)}</p>` : ''}${(c.pets || []).length ? `<p class="fp-cust-pets">${(c.pets || []).map(p => `<button type="button" class="fp-linkbtn" data-open-pet="${safe(p.id)}">${safe(p.name)}</button>` + (p.breed ? ' <small>(' + safe(p.breed) + ')</small>' : '')).join(', ')}</p>` : ''}</div><div class="nv-customer-actions">${c.phone ? `<a class="nv-phone-link" href="https://wa.me/${String(c.phone).replace(/\D/g, '').startsWith('55') ? '' : '55'}${String(c.phone).replace(/\D/g, '')}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<button class="nv-button secondary" data-history-customer="${safe(c.id)}">Histórico</button><button class="nv-button secondary" data-edit-customer="${safe(c.id)}">Editar</button><button class="fp-icon-btn" data-delete-customer="${safe(c.id)}" aria-label="Excluir cliente" title="Excluir cliente"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></div></article>`).join('') || notice('Nenhum cliente encontrado.');
}
async function editCustomer(id) {
  const c = cachedCustomers.find(c => c.id === id); if (!c) return;
  const pets = window.FPPets?.enabled() ? FPPets.customerPetsEditor(await api('/customers/' + id + '/pets')) : null;
  openDialog(`${dialogHeader('Editar cliente')}<form id="editCustomerForm">${customerFields(c)}${pets ? pets.html : ''}<div class="nv-row"><button class="nv-button">Salvar alterações</button><button type="button" class="nv-button secondary" data-close-dialog>Cancelar</button></div><p role="status"></p></form>`);
  FP.addressAssist($('editCustomerForm'), storeSettings); if (pets) pets.bind($('editCustomerForm'));
  $('editCustomerForm').onsubmit = async e => {
    e.preventDefault(); const form = e.currentTarget;
    try { await api('/customers/' + id, 'PATCH', FP.readCustomer(form)); if (pets) await pets.save(form, id); cachedCustomers = await api('/customers'); drawCustomers(); $('editorDialog').close(); await reload(true); feedback('Cliente atualizado.'); }
    catch (error) { form.querySelector('[role="status"]').textContent = error.message; }
  };
}
function parseCsv(raw) {
  const firstLine = raw.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(';') ? ';' : firstLine.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') { if (quoted && raw[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (ch === delimiter && !quoted) { row.push(cell); cell = ''; }
    else if (['\r', '\n'].includes(ch) && !quoted) { if (ch === '\r' && raw[i + 1] === '\n') i++; row.push(cell); if (row.some(c => c.trim())) rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (quoted) throw Error('CSV com aspas não fechadas');
  row.push(cell); if (row.some(c => c.trim())) rows.push(row); return rows;
}
async function loadCustomers(box, version) {
  const customers = await api('/customers'); if(version !== viewVersion) return; cachedCustomers = customers;
  box.innerHTML = `<section class="nv-card"><div class="nv-heading"><h2>Clientes</h2><button class="nv-button" id="newCustomer">+ Cadastrar cliente</button></div><div class="nv-heading"><input id="customerSearch" type="search" placeholder="Pesquisar por nome, telefone, e-mail ou endereço" aria-label="Pesquisar clientes"><span id="customerCount" class="nv-help"></span></div><div id="customerList" class="nv-customer-list"></div></section><details class="nv-card"><summary>Importar clientes por CSV</summary><p class="nv-help">Colunas: Nome, Email, Telefone e Endereco. Até 300 clientes por arquivo.</p><input id="customerCsv" type="file" accept=".csv,text/csv"><p id="importPreview" role="status"></p><button class="nv-button secondary" id="importConfirm" disabled>Importar lista</button></details>${window.__fpRole === 'owner' ? `<details class="nv-card"><summary>Importar de outro sistema (clientes e animais)</summary><p class="nv-help">Escolha as planilhas exportadas do sistema antigo: a de clientes e, se tiver, a de animais. Pode repetir a importação: quem já foi importado não é duplicado.</p><div class="nv-field"><label for="legacyClients">Clientes (.xls)</label><input id="legacyClients" type="file" accept=".xls,.html,.htm"></div><div class="nv-field"><label for="legacyPets">Animais (.xls)</label><input id="legacyPets" type="file" accept=".xls,.html,.htm"></div><p id="legacyStatus" role="status"></p><button class="nv-button secondary" id="legacyConfirm" disabled>Importar</button></details>` : ''}`;
  $('customerSearch').oninput = drawCustomers;
  $('newCustomer').onclick = () => {
    const pets = window.FPPets?.enabled() ? FPPets.customerPetsEditor([]) : null;
    openDialog(`${dialogHeader('Cadastrar cliente')}<form id="customerForm">${customerFields()}${pets ? pets.html : ''}<button class="nv-button">Cadastrar cliente</button><p role="status"></p></form>`);
    if (pets) pets.bind($('customerForm'));
    FP.addressAssist($('customerForm'), storeSettings); $('customerForm').onsubmit = async e => { e.preventDefault(); const form = e.currentTarget; try { const created = await api('/customers', 'POST', FP.readCustomer(form)); if (pets) await pets.save(form, created.id); cachedCustomers = await api('/customers'); drawCustomers(); $('editorDialog').close(); feedback('Cliente cadastrado.'); } catch (error) { form.querySelector('[role="status"]').textContent = error.message; } };
  };
  let importRows = [];
  $('customerCsv').onchange = async e => {
    $('importConfirm').disabled = true;
    try {
      const file = e.target.files[0]; if (!file) return; if (file.size > 250000) throw Error('CSV deve ter até 250 KB');
      const rows = parseCsv((await file.text()).replace(/^\uFEFF/, ''));
      const header = (rows.shift() || []).map(v => v.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
      const column = (...names) => header.findIndex(v => names.includes(v));
      if (column('nome', 'name') < 0) throw Error('Coluna Nome não encontrada');
      importRows = rows.map(row => ({ name: (row[column('nome', 'name')] || '').trim(), email: (row[column('email', 'e-mail')] || '').trim(), phone: (row[column('telefone', 'whatsapp', 'phone')] || '').trim(), address: (row[column('endereco', 'address')] || '').trim() }));
      if (importRows.length > 300 || importRows.some(c => c.name.length < 2)) throw Error('Revise os nomes e limite o arquivo a 300 clientes');
      $('importPreview').textContent = `${importRows.length} clientes prontos para importar.`; $('importConfirm').disabled = !importRows.length;
    } catch (error) { $('importPreview').textContent = error.message; }
  };
  $('importConfirm').onclick = async () => { const button = $('importConfirm'); button.disabled = true; try { await api('/customers/import', 'POST', { customers: importRows }); cachedCustomers = await api('/customers'); drawCustomers(); $('importPreview').textContent = 'Importação concluída.'; } catch (error) { $('importPreview').textContent = error.message; button.disabled = false; } };
  if ($('legacyClients')) {
    let legacy = { customers: [], pets: [] };
    const readLegacy = async () => {
      $('legacyConfirm').disabled = true;
      try {
        const read = async input => { const file = input.files[0]; if (!file) return []; if (file.size > 15e6) throw Error('Arquivo grande demais (máx. 15 MB)'); return FPLegacy.parseTable(await file.text()); };
        legacy = { customers: FPLegacy.mapCustomers(await read($('legacyClients'))), pets: FPLegacy.mapPets(await read($('legacyPets'))) };
        if (!legacy.customers.length && !legacy.pets.length) throw Error('Nenhum cliente encontrado. Confira se é a planilha exportada do sistema antigo.');
        $('legacyStatus').textContent = `${legacy.customers.length} clientes e ${legacy.pets.length} animais prontos para importar.`; $('legacyConfirm').disabled = false;
      } catch (error) { $('legacyStatus').textContent = error.message; }
    };
    $('legacyClients').onchange = readLegacy; $('legacyPets').onchange = readLegacy;
    $('legacyConfirm').onclick = async () => {
      const button = $('legacyConfirm'); button.disabled = true; const total = { customers: 0, pets: 0, orphan: 0 };
      try {
        const send = async (key, list) => { for (let i = 0; i < list.length; i += 300) { $('legacyStatus').textContent = `Importando ${key === 'customers' ? 'clientes' : 'animais'}… ${Math.min(i + 300, list.length)} de ${list.length}`; const r = await api('/customers/import-legacy', 'POST', { [key]: list.slice(i, i + 300) }); total.customers += r.customers; total.pets += r.pets; total.orphan += r.orphan_pets || 0; } };
        await send('customers', legacy.customers); await send('pets', legacy.pets);
        cachedCustomers = await api('/customers'); drawCustomers();
        $('legacyStatus').textContent = `Concluído: ${total.customers} clientes e ${total.pets} animais novos.` + (total.orphan ? ` ${total.orphan} animais sem tutor na planilha de clientes ficaram de fora.` : '') + (total.customers + total.pets === 0 ? ' Nada novo: tudo já estava importado.' : '');
      } catch (error) { $('legacyStatus').textContent = error.message + ' — pode tentar de novo, nada é duplicado.'; button.disabled = false; }
    };
  }
  drawCustomers();
}

// Existing camera, process and settings editors are kept below.
async function loadSection(view) {
  const fb = $('panelFeedback'); if (fb && !fb.classList.contains('error')) { fb.hidden = true; fb.textContent = ''; }
  const box = $('sectionContent'), version = ++viewVersion;
  box.innerHTML = '<section class="nv-card">Carregando…</section>';
  try {
    if (view === 'orders') return await loadOrders(box, version);
    if (view === 'customers') return await loadCustomers(box, version);
    if (view === 'pets' && window.FPPets) return await window.FPPets.load(box, () => version === viewVersion);
    if (view === 'agenda' && window.FPAgenda) return await window.FPAgenda.load(box, () => version === viewVersion);
    if ((view === 'cash' || view === 'stock' || view === 'messages' || view === 'goals' || view === 'dayservices' || view === 'svcprices') && window.FPSales) return await window.FPSales.load(view, box, () => version === viewVersion);
    if (window.FPTools?.has(view)) return await window.FPTools.load(view, box, () => version === viewVersion);
    if (view === 'more') { box.innerHTML = '<section class="nv-card"><h2>Mais opções</h2><div class="nv-list">'+[...(window.FPAgenda?.enabled()?[['agenda','Agenda']]:[]),...(window.FPTools?.moreItems()||[]),...(window.FPSales?.moreItems()||[]),['customers','Clientes'],...(window.FPPets?.enabled()?[['pets','Animais']]:[]),['processes','Processos'],['plan','Meu plano'],['settings','Configurações'],['support','Suporte']].map(([key,label])=>'<button class="nv-button secondary" data-view="'+key+'">'+label+'</button>').join('')+'</div></section>';return;}
    if (view === 'queues') { box.innerHTML = '<section class="nv-card"><h2>Fila de atendimento</h2><p class="nv-help">Atendimento por ordem de chegada. Arraste pelo ⋮⋮ para mudar a ordem.</p><div id="queueList" class="nv-list"></div></section>'; drawQueue(); return; }
    await loadEditor(view, box, version);
  } catch (error) { if (version === viewVersion) box.innerHTML = `<section class="nv-card" role="alert">${safe(error.message)}</section>`; }
}
async function switchView(view) {
  activeView = view;
  document.querySelectorAll('[data-view]').forEach(node => node.classList.toggle('active', node.dataset.view === view));
  $('dashboardContent').hidden = view !== 'home'; $('sectionContent').hidden = view === 'home';
  const names = { home: 'Visão geral', agenda: 'Agenda', orders: 'Pedidos', customers: 'Clientes', pets: 'Animais', queues: 'Fila de atendimento', processes: 'Processos', cameras: 'Câmeras', settings: 'Configurações', support: 'Suporte', plan:'Meu plano', more:'Mais opções', ...(window.FPSales?.titles||{}), ...(window.FPTools?.titles||{}) };
  document.querySelector('.nv-top h1').textContent = names[view] || '';
  if (view !== 'home') await loadSection(view); else { viewVersion++; renderLiveLists(); }
}
document.addEventListener('toggle', e => {
  const id = e.target.dataset?.detailsId; if (!id || !e.target.isConnected) return;
  if (e.target.open) openedOrders.add(id); else openedOrders.delete(id);
}, true);
document.addEventListener('change', async e => {
  const input = e.target; if (input.type !== 'file' || !input.dataset.photoOrder || !input.files.length) return;
  try { const kind = input.dataset.photoKind === 'final' ? 'final' : 'arrival'; const n = await uploadPhotos(input.dataset.photoOrder, input.files, $('panelFeedback'), kind); $('panelFeedback').hidden = false; await reload(true); feedback(kind === 'final' ? (n > 1 ? n + ' fotos finais anexadas. O cliente vê no link.' : 'Foto final anexada. O cliente vê no link.') : n + ' foto(s) anexada(s).'); }
  catch (error) { feedback(error.message, true); } finally { input.value = ''; }
});
document.addEventListener('input', e => {
  if (!e.target.dataset.filter) return;
  filters[e.target.dataset.filterScope][e.target.dataset.filter] = e.target.value; renderLiveLists();
});
document.addEventListener('click', async e => {
  const button = e.target.closest('button'); if (!button) return;
  try {
    if (button.dataset.view) { await switchView(button.dataset.view); return; }
    if (button.hasAttribute('data-close-dialog')) { $('editorDialog').close(); return; }
    if (button.dataset.expandLive) { const id = button.dataset.expandLive; expandedLive.has(id) ? expandedLive.delete(id) : expandedLive.add(id); renderNow(); return; }
    if (button.dataset.editOrder) { await editOrder(button.dataset.editOrder); return; }
    if (button.dataset.shareOrder) { const o = cachedOrders.find(x => x.id === button.dataset.shareOrder); if (o) shareSheet(o, { key: o.status === 'queued' ? 'created' : 'started', intro: o.status === 'queued' ? '' : 'O cliente ainda não recebeu o link. Envie para ele acompanhar e assistir ao vivo.' }); return; }
    if (button.dataset.historyCustomer) { window.FPCustomerHistory?.open(button.dataset.historyCustomer); return; }
    if (button.dataset.editCustomer) { editCustomer(button.dataset.editCustomer); return; }
    if (button.dataset.deleteCustomer) {
      const c = cachedCustomers.find(x => x.id === button.dataset.deleteCustomer); if (!c) return;
      if (!confirm(`Excluir o cliente "${c.name}"? Ele sai da lista, das buscas e das mensagens. Pedidos e vendas já feitos continuam no histórico.`)) return;
      button.disabled = true; await api('/customers/' + c.id, 'DELETE');
      cachedCustomers = await api('/customers'); drawCustomers(); await reload(true); feedback('Cliente excluído.'); return;
    }
    if (button.dataset.transitionId) {
      const o = cachedOrders.find(o => o.id === button.dataset.transitionId); if (!o) return;
      button.disabled = true;
      try { const action = button.dataset.action; const body = { action, expected_step_index: o.step_index, expected_status: o.status }; let noVideo = false;
        try { await api('/orders/' + o.id + '/transition', 'POST', body); }
        catch (error) {
          if (error.code !== 'camera_busy' || !confirm('A câmera está sendo usada por outro pet. Iniciar este atendimento sem vídeo?\n\nO cliente continua vendo as etapas e a fila, só não vê a imagem deste pet.')) throw error;
          await api('/orders/' + o.id + '/transition', 'POST', { ...body, without_video: true }); noVideo = true;
        }
        await reload(true); feedback(noVideo ? 'Atendimento seguindo sem vídeo.' : 'Pedido atualizado.'); if (undoOf[action]) showUndo(o.id, undoOf[action]); const fresh = cachedOrders.find(x => x.id === o.id) || o; const key = { start: 'started', advance: 'advanced', pause: 'paused', resume: 'started' }[action]; if (['start', 'resume'].includes(action) && linkPending(fresh)) shareSheet(fresh, { key: 'started', intro: 'O atendimento começou e o cliente ainda não recebeu o link. Envie agora para ele assistir ao vivo.' }); else if (key) showWhatsOffer(fresh, key); }
      catch (error) { await reload(true); throw error; }
      finally { if (button.isConnected) button.disabled = false; }
    }
    if (button.dataset.finishId) {
      const o = cachedOrders.find(o => o.id === button.dataset.finishId); if (!o) return;
      const notify = button.dataset.notify === '1', phone = notify ? whatsPhone(o) : null;
      if (notify && !phone) throw Error('Este cliente não tem telefone válido cadastrado. Use "Só finalizar" ou edite o cliente.');
      const win = notify ? window.open('about:blank', '_blank') : null;
      button.disabled = true;
      try {
        await api('/orders/' + o.id + '/transition', 'POST', { action: 'complete', expected_step_index: o.step_index, expected_status: o.status });
        if (win) { win.opener = null; win.location.href = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(readyMessage(o)); measureShare(readyMessage(o), 'whatsapp'); }
        await reload(true); feedback(notify ? 'Pedido finalizado. Envie a mensagem que abriu no WhatsApp.' : 'Pedido finalizado.');
      } catch (error) { win?.close(); await reload(true); throw error; }
      finally { if (button.isConnected) button.disabled = false; }
      return;
    }
    if (button.dataset.copyOrder) { const o = cachedOrders.find(o => o.id === button.dataset.copyOrder); await navigator.clipboard.writeText(trackingUrl(o)); measureShare(trackingUrl(o), 'copy'); feedback('Link copiado.'); }
    if (button.dataset.sendOrder) { const o = cachedOrders.find(o => o.id === button.dataset.sendOrder); window.open(whatsUrl(o), '_blank', 'noopener,noreferrer'); }
    if (button.dataset.photoDel && confirm('Apagar esta foto?')) { await api('/orders/' + button.dataset.photoOrder + '/photos/' + button.dataset.photoDel, 'DELETE'); await reload(true); feedback('Foto apagada.'); }
    if (button.dataset.deleteOrder && confirm('Excluir este pedido? O link será desativado, o vídeo ao vivo será bloqueado e gravações em andamento serão finalizadas. Os arquivos já gravados não serão apagados do computador.')) { await api('/orders/' + button.dataset.deleteOrder, 'DELETE'); await reload(true); feedback('Pedido excluído.'); }
    if (button.dataset.queueId) {
      const ids = cachedOrders.filter(o => o.status === 'queued').sort((a, b) => (a.queue_rank ?? Infinity) - (b.queue_rank ?? Infinity) || newest(b, a)).map(o => o.id);
      const from = ids.indexOf(button.dataset.queueId), to = from + Number(button.dataset.delta); if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to], ids[from]]; button.disabled = true;
      await api('/orders/queue-order', 'PUT', { ids }); await reload(true);
    }
  } catch (error) { feedback(error.message, true); if (button.isConnected) button.disabled = false; }
});
$('newOrderHome').onclick = () => switchView('orders');
$('logout').onclick = () => { sessionStorage.removeItem('nv_token'); location.replace('/'); };
$('createQuick').onclick = async () => {
  const reference = $('reference').value.trim(); if (!reference) { $('quickError').textContent = 'Informe o número do pedido.'; return; }
  $('createQuick').disabled = true;
  try { const result = await api('/orders/quick', 'POST', { reference, process_id: $('quickProcess').value || null }); $('trackingLink').value = result.tracking_url; $('waLink').href = 'https://wa.me/?text=' + encodeURIComponent('Acompanhe seu pedido: ' + result.tracking_url); $('quickResult').hidden = false; $('quickError').textContent = ''; $('reference').value = ''; await reload(true); const fresh = cachedOrders.find(x => x.id === result.id); if (fresh) shareSheet(fresh); }
  catch (error) { $('quickError').textContent = error.message; }
  finally { $('createQuick').disabled = false; }
};
$('copyLink').onclick = async () => { try { await navigator.clipboard.writeText($('trackingLink').value); measureShare($('trackingLink').value, 'copy'); feedback('Link copiado.'); } catch { $('trackingLink').select(); } };
async function refreshVisible() {
  if (document.hidden || window.fpPollPaused?.()) return;
  try { await reload(); } catch(error) { $('syncStatus').textContent = error.status===403?'Acesso bloqueado pela central.':'Conexão interrompida. Tentando atualizar novamente…';if(error.status===403&&!window.fpBlockedNotice?.($('syncStatus'),error))feedback(error.message,true); }
}
document.addEventListener('visibilitychange', refreshVisible);
window.addEventListener('focus', refreshVisible);
setInterval(refreshVisible, 5000);
window.addEventListener('fp-wake', refreshVisible);
(async () => {
  if (!token) { location.replace('/entrar'); return; }
  try {
    const me = await api('/me'); if (!['owner', 'operator'].includes(me.role)) { location.replace('/'); return; } window.__fpRole = me.role;
    storeSettings = await api('/store/settings'); window.__fpNiche = storeSettings.niche;
    if (storeSettings.niche === 'pet' && !document.querySelector('.nv-sidebar [data-view="agenda"]')) document.querySelector('.nv-menu [data-view="home"]')?.insertAdjacentHTML('afterend', '<button data-view="agenda">' + FPIcon('calendar') + 'Agenda</button>');
    if (storeSettings.niche === 'pet' && !document.querySelector('.nv-sidebar [data-view="pets"]')) document.querySelector('.nv-sidebar [data-view="customers"]')?.insertAdjacentHTML('afterend', '<button data-view="pets">' + FPIcon('paw') + 'Animais</button>');
    if (storeSettings.demo_mode && $('syncStatus')) { const d = document.createElement('div'); d.className = 'nv-demo-banner'; d.textContent = 'Loja de demonstração: os pedidos novos começam sozinhos e avançam uma etapa a cada ' + (storeSettings.demo_step_seconds || 40) + ' s. O link do cliente mostra vídeos de exemplo e, no fim, a foto final. Você também pode avançar, pausar ou voltar pelos botões.'; $('syncStatus').before(d); }
    $('storeBrandName').textContent = storeSettings.name || 'Minha loja'; document.querySelector('.nv-profile span').textContent = storeSettings.name || 'Minha loja';
    if (storeSettings.logo_url) { const img = document.createElement('img'); img.src = storeSettings.logo_url; img.alt = 'Logo da loja'; img.style.cssText = 'width:100%;height:100%;object-fit:contain;border-radius:10px'; $('storeBrandIcon').replaceChildren(img); }
    $('homeFilters').innerHTML = toolbar('home');
    $('homeStatusFilter').innerHTML='<label class="nv-compact-filter"><span class="nv-help">Exibir</span><select aria-label="Exibir pedidos na visão geral" data-filter-scope="home" data-filter="status"><option value="">Todos</option>'+Object.entries(labels).map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')+'</select></label>';
    window.fpBillingNotice?.({ token });
    await reload(); if (location.hash === '#orders') await switchView('orders');
  } catch (error) { if (!(error.status === 403 && window.fpBlockedNotice?.($('syncStatus'), error))) feedback(error.message, true); }
})();

function settingsTabs(box, settings) {
  const cards = [...box.querySelectorAll(':scope > section, :scope > details')];
  const [identity, ready, loyalty, redeem] = cards;
  const tpl = settings.message_templates || {};
  const loc = document.createElement('section'); loc.className = 'nv-card';
  loc.innerHTML = '<h2>Endereço e contato da loja</h2><p class="nv-help">O endereço e o WhatsApp aparecem para o cliente no acompanhamento. A cidade também ajuda a sugerir endereços ao cadastrar clientes.</p><form id="locationForm" class="nv-form-grid"><label class="nv-field">Endereço (rua, número e bairro)<input name="address" maxlength="160" value="' + safe(settings.address || '') + '" placeholder="Ex.: Rua Santa Efigênia, 224 - Messejana"></label><label class="nv-field">Cidade<input name="city" maxlength="80" value="' + safe(settings.city || '') + '" placeholder="Ex.: Fortaleza"></label><label class="nv-field">UF<input name="state" maxlength="2" value="' + safe(settings.state || '') + '" placeholder="CE" style="text-transform:uppercase"></label><label class="nv-field">WhatsApp da loja (para o cliente falar com vocês)<input name="whatsapp" inputmode="tel" maxlength="20" value="' + safe(settings.whatsapp || '') + '" placeholder="DDD + número"></label><div><button class="nv-button">Salvar</button><p id="locationStatus" role="status"></p></div></form>';
  const msgs = document.createElement('section'); msgs.className = 'nv-card';
  msgs.innerHTML = '<h2>Mensagens por ação</h2><p class="nv-help">Textos usados nos botões de WhatsApp. Variáveis: {cliente}, {item}, {loja}, {pedido}, {etapa} e {link}.</p><form id="templatesForm">' + Object.entries(TEMPLATE_LABELS).map(([k, label]) => '<label class="nv-field">' + label + '<textarea name="' + k + '" rows="2" maxlength="1000">' + safe(tpl[k] || DEFAULT_TEMPLATES[k]) + '</textarea></label>').join('') + '<button class="nv-button">Salvar mensagens</button><p id="templatesStatus" role="status"></p></form>';
  const qr = document.createElement('section'); qr.className = 'nv-card'; qr.id = 'qrCard'; qr.innerHTML = '<h2>QR code de atendimento</h2><p class="nv-help">Carregando…</p>';
  box.append(qr); loadQrCard(qr);
  const rep = document.createElement('section'); rep.className = 'nv-card'; rep.innerHTML = '<h2>Relatórios por e-mail</h2><p class="nv-help">Carregando…</p>';
  box.append(rep); loadReportsCard(rep);
  const close = document.createElement('section'); close.className = 'nv-card';
  close.innerHTML = '<h2>Encerramento automático</h2><p class="nv-help">Para quando a equipe esquece de finalizar: todo dia, no horário escolhido, os pedidos que já começaram (em andamento ou pausados) são finalizados e a câmera deixa de transmitir para eles. Pedidos que ainda estão na fila continuam para o dia seguinte. Horário de Brasília.</p><form id="autoCloseForm" class="nv-row"><label class="nv-check"><input type="checkbox" name="on"' + (settings.auto_close_time ? ' checked' : '') + '> Finalizar automaticamente às</label><input type="time" name="time" value="' + safe(settings.auto_close_time || '19:00') + '" style="max-width:140px"><button class="nv-button">Salvar</button><span id="autoCloseStatus" class="nv-help" role="status"></span></form>';
  box.append(close);
  const recCard = document.createElement('section'); recCard.className = 'nv-card';
  recCard.innerHTML = '<h2>Gravação dos atendimentos</h2><p class="nv-help">Ligada: cada etapa com câmera é gravada e o cliente pode baixar o vídeo no fim (enquanto o computador da loja estiver ligado). Desligada: o cliente só acompanha ao vivo e não aparece nenhum vídeo para baixar.</p><form id="recordingsForm" class="nv-row"><label class="nv-check"><input type="checkbox" name="on"' + (settings.recordings_enabled !== false ? ' checked' : '') + '> Gravar os atendimentos</label><button class="nv-button">Salvar</button><span id="recordingsStatus" class="nv-help" role="status"></span></form>';
  box.append(recCard);
  const tabs = [['Perfil', [identity, loc]], ['Atendimento', [close, recCard]], ['Mensagens', [msgs, ready]], ['Fidelidade', [loyalty, redeem]], ['QR code', [qr]], ['Relatórios', [rep]]];
  const bar = document.createElement('div'); bar.className = 'fp-tabs'; bar.setAttribute('role', 'tablist');
  box.prepend(bar); if (identity) identity.after(loc); else box.append(loc); if (ready) ready.before(msgs); else box.append(msgs);
  const select = name => { bar.querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name))); tabs.forEach(([n, els]) => els.forEach(el => { if (el) el.hidden = n !== name; })); };
  tabs.forEach(([name]) => { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tab = name; b.textContent = name; b.onclick = () => select(name); bar.append(b); });
  if (ready) { const h = ready.querySelector('h2'); if (h) h.textContent = 'Ao concluir (pedido pronto)'; }
  select('Perfil');
  $('autoCloseForm').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; try { const r = await api('/store/auto-close', 'PATCH', { time: f.elements.on.checked ? f.elements.time.value : null }); storeSettings.auto_close_time = r.auto_close_time; $('autoCloseStatus').textContent = r.auto_close_time ? 'Pedidos em andamento serão finalizados todo dia às ' + r.auto_close_time + '.' : 'Encerramento automático desligado.'; } catch (err) { $('autoCloseStatus').textContent = err.message; } };
  $('recordingsForm').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; try { const r = await api('/store/recordings', 'PATCH', { enabled: f.elements.on.checked }); storeSettings.recordings_enabled = r.recordings_enabled; $('recordingsStatus').textContent = r.recordings_enabled ? 'Gravação ligada.' : 'Gravação desligada: o cliente só acompanha ao vivo.'; } catch (err) { $('recordingsStatus').textContent = err.message; } };
  $('locationForm').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; try { const r = await api('/store/location', 'PATCH', { address: f.elements.address.value.trim(), city: f.elements.city.value.trim(), state: f.elements.state.value.trim().toUpperCase(), whatsapp: f.elements.whatsapp.value.trim() }); storeSettings.address = r.address; storeSettings.city = r.city; storeSettings.state = r.state; storeSettings.whatsapp = r.whatsapp; f.elements.whatsapp.value = r.whatsapp || ''; $('locationStatus').textContent = 'Salvo'; } catch (err) { $('locationStatus').textContent = err.message; } };
  $('templatesForm').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; const body = Object.fromEntries(Object.keys(TEMPLATE_LABELS).map(k => [k, f.elements[k].value.trim()])); try { const r = await api('/store/message-templates', 'PATCH', body); storeSettings.message_templates = r.message_templates; $('templatesStatus').textContent = 'Mensagens salvas'; } catch (err) { $('templatesStatus').textContent = err.message; } };
}
// QR code de atendimento: cliente novo escaneia, informa nome e WhatsApp, entra em Clientes
// e abre o WhatsApp da loja com a mensagem configurada aqui. Celular já reconhecido vê os próprios pedidos.
async function loadQrCard(card) {
  let d; try { d = await api('/store/qr'); } catch (error) { card.innerHTML = '<h2>QR code de atendimento</h2><p class="nv-help">' + safe(error.message) + '</p>'; return; }
  card.innerHTML = '<h2>QR code de atendimento</h2><p class="nv-help">Imprima e deixe no balcão. Quem escanear informa nome e WhatsApp, <b>entra sozinho em Clientes</b> e abre o WhatsApp da loja com a mensagem abaixo. No celular onde o cliente já abriu um link de pedido, o QR também mostra os pedidos dele.</p>'
    + (d.has_whatsapp ? '' : '<p class="nv-help" style="color:#b42318">Cadastre o WhatsApp da loja em Perfil → Endereço e contato para o QR funcionar.</p>')
    + '<div class="fp-qr-wrap"><img class="fp-qr-img" src="' + safe(d.qr_url) + '" alt="QR code de atendimento da loja" width="180" height="180"><div class="fp-qr-side">'
    + '<label class="nv-field">Link do QR<input id="qrLink" readonly value="' + safe(d.url) + '"></label>'
    + '<div class="nv-row"><button type="button" class="nv-button" id="qrPrint">' + FPIcon('printer') + 'Imprimir cartaz</button><button type="button" class="nv-button secondary" id="qrCopy">Copiar link</button><a class="nv-button secondary" style="text-decoration:none" target="_blank" rel="noopener" href="' + safe(d.url) + '">Testar</a></div>'
    + '<p class="nv-help">' + (d.new_last_24h ? '<b>' + d.new_last_24h + '</b> cliente(s) novo(s) pelo QR nas últimas 24 h.' : 'Nenhum cliente novo pelo QR nas últimas 24 h.') + '</p></div></div>'
    + '<form id="qrForm"><label class="nv-field">Mensagem que o cliente envia<textarea name="qr_message" rows="2" maxlength="500" placeholder="' + safe(d.default_message) + '">' + safe(d.qr_message || d.default_message) + '</textarea></label><small class="nv-help">Use {nome} (primeiro nome do cliente) e {loja}. Evite emojis: o WhatsApp do computador pode mostrá-los como "?".</small><div class="nv-row" style="margin-top:8px"><button class="nv-button">Salvar mensagem</button></div><p role="status" class="nv-help" id="qrStatus"></p></form>';
  $('qrCopy').onclick = async () => { try { await navigator.clipboard.writeText(d.url); feedback('Link copiado.'); } catch { $('qrLink').select(); } };
  $('qrPrint').onclick = () => printQrPoster(d);
  $('qrForm').onsubmit = async e => { e.preventDefault(); try { await api('/store/qr', 'PATCH', { qr_message: e.currentTarget.elements.qr_message.value.trim() }); $('qrStatus').textContent = 'Mensagem salva.'; } catch (error) { $('qrStatus').textContent = error.message; } };
}
// Relatórios por e-mail: diário 18h, semanal no sábado 15h, mensal no último dia 18h.
// Mostra quanto a loja fatura: ver, mudar o e-mail ou enviar pede a senha do admin.
async function loadReportsCard(card) {
  const adm = window.FPAdmin;
  const locked = msg => { card.innerHTML = '<h2>Relatórios por e-mail</h2><p class="nv-help">' + FPIcon('lock') + ' Área restrita: os relatórios mostram o faturamento da loja. Para ver ou mudar, digite a senha do admin.</p>'
    + (msg ? '<p class="nv-help" style="color:#b42318">' + safe(msg) + '</p>' : '') + '<button type="button" class="nv-button" id="reportUnlock">' + FPIcon('lock') + 'Desbloquear</button>';
    $('reportUnlock').onclick = async () => { if (adm && await adm.ensure('Relatórios por e-mail pedem a senha do admin.')) loadReportsCard(card); }; };
  if (!adm) { card.innerHTML = '<h2>Relatórios por e-mail</h2><p class="nv-help">Disponível com o caixa ligado.</p>'; return; }
  if (!adm.header()['X-Admin-Token'] && adm.free && adm.free()) await adm.ensure('');
  const h = adm.header(); if (!h['X-Admin-Token']) return locked('');
  const aapi = async (path, method = 'GET', body) => { const r = await fetch('/api' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...adm.header() }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    const data = await r.json().catch(() => ({})); if (!r.ok) { if (data.admin_required) adm.forget(); throw Object.assign(Error(data.error || 'Não foi possível concluir a operação'), { admin_required: !!data.admin_required }); } return data; };
  let d; try { d = await aapi('/store/reports/settings'); } catch (error) { if (error.admin_required) return locked('A liberação expirou. Digite a senha de novo.'); card.innerHTML = '<h2>Relatórios por e-mail</h2><p class="nv-help">' + safe(error.message) + '</p>'; return; }
  const ck = (k, label) => '<label class="nv-check" style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" name="' + k + '"' + (d[k] ? ' checked' : '') + '> ' + label + '</label>';
  const runs = (d.last_runs || []).map(r => '<li>' + safe({ daily: 'Diário', weekly: 'Semanal', monthly: 'Mensal' }[r.kind]) + ' ' + safe(r.period_key) + ': ' + (r.status === 'sent' ? 'enviado' : r.status === 'error' ? '<span style="color:#b42318">erro — ' + safe(r.error || '') + '</span>' : 'enviando') + '</li>').join('');
  card.innerHTML = '<h2>Relatórios por e-mail</h2><p class="nv-help">Resumo automático com vendas, produtos vendidos, despesas, compras de estoque, produtos novos, reposição e balanço.</p>'
    + (d.email_configured ? '' : '<p class="nv-help" style="color:#b42318">O envio de e-mail ainda não está ligado no servidor. Os relatórios ficam disponíveis em "Ver" até a central ativar o envio.</p>')
    + '<form id="reportForm"><label class="nv-field">E-mail que recebe<input name="report_email" type="email" maxlength="200" value="' + safe(d.report_email || '') + '" placeholder="dono@exemplo.com"></label>'
    + ck('report_daily', 'Diário — todo dia às 18h') + ck('report_weekly', 'Semanal — sábado às 15h') + ck('report_monthly', 'Mensal — último dia do mês às 18h')
    + '<label class="nv-field" style="margin-top:10px">Vendas à parte no relatório mensal (telefone do cliente)<textarea name="report_watch_phones" rows="2" maxlength="200" placeholder="Ex.: 87659139">' + safe((d.report_watch_phones || []).join('\n')) + '</textarea></label>'
    + '<p class="nv-help" style="margin:-4px 0 6px">Um telefone por linha (até 5). Tudo o que for vendido para esses clientes sai numa seção separada do relatório mensal, com preço normal, valor cobrado, custo e vendedor. Útil quando o dono pega itens do estoque e o vendedor lança no nome dele.</p>'
    + '<div class="nv-row" style="margin-top:8px"><button class="nv-button">Salvar</button></div><p role="status" class="nv-help" id="reportStatus"></p></form>'
    + '<h3 style="margin:16px 0 6px">Ver ou enviar agora</h3><div class="nv-row">'
    + ['daily', 'weekly', 'monthly'].map(k => '<button type="button" class="nv-button secondary" data-rep-view="' + k + '">Ver ' + { daily: 'hoje', weekly: 'semana', monthly: 'mês' }[k] + '</button>').join('')
    + '<button type="button" class="nv-button secondary" id="reportSendNow">' + FPIcon('send') + 'Enviar o de hoje agora</button></div>'
    + (runs ? '<h3 style="margin:16px 0 6px">Últimos envios</h3><ul class="nv-help">' + runs + '</ul>' : '')
    + '<p class="nv-help" style="margin-top:14px"><button type="button" class="nv-button secondary" id="reportLock">' + FPIcon('lock') + 'Bloquear de novo</button></p>';
  $('reportLock').onclick = () => { adm.forget(); locked(''); };
  $('reportForm').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; try { await aapi('/store/reports/settings', 'PATCH', { report_email: f.elements.report_email.value.trim(), report_daily: f.elements.report_daily.checked, report_weekly: f.elements.report_weekly.checked, report_monthly: f.elements.report_monthly.checked, report_watch_phones: f.elements.report_watch_phones.value.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean) }); $('reportStatus').textContent = 'Salvo.'; } catch (error) { $('reportStatus').textContent = error.message; } };
  card.querySelectorAll('[data-rep-view]').forEach(b => b.onclick = async () => {
    const w = window.open('', '_blank'); if (!w) { feedback('Libere pop-ups para ver o relatório.', true); return; }
    try { const r = await fetch('/api/store/reports/preview?kind=' + b.dataset.repView, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('nv_token'), ...adm.header() } }); const html = await r.text(); if (!r.ok) throw Error(JSON.parse(html).error || 'Erro'); w.document.write(html); w.document.close(); }
    catch (error) { w.close(); feedback(error.message, true); }
  });
  $('reportSendNow').onclick = async () => { try { const r = await aapi('/store/reports/send', 'POST', { kind: 'daily' }); $('reportStatus').textContent = 'Enviado para ' + r.to + '.'; } catch (error) { $('reportStatus').textContent = error.message; } };
}
function printQrPoster(d) {
  const w = window.open('', '_blank'); if (!w) { feedback('Libere pop-ups para imprimir o cartaz.', true); return; }
  const qrSrc = new URL(d.qr_url, location.origin).href;
  w.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>QR code · ' + safe(d.name) + '</title><style>@page{size:A4;margin:16mm}body{font-family:system-ui,"Segoe UI",sans-serif;text-align:center;color:#111827;margin:0}h1{font-size:34px;margin:10mm 0 4mm}h2{font-size:24px;font-weight:600;margin:0 0 8mm;color:#374151}img{width:120mm;height:120mm}ol{display:inline-block;text-align:left;font-size:20px;line-height:1.7;margin:8mm 0}.url{font-size:14px;color:#6B7280}.brand{margin-top:6mm;font-size:13px;color:#6B7280}.brand b{color:#F25C1F}</style></head><body>'
    + '<h1>' + safe(d.name) + '</h1><h2>' + safe(storeSettings.niche === 'pet' ? 'Acompanhe seu pet e fale com a loja' : 'Acompanhe seus pedidos e fale com a loja') + '</h2><img src="' + safe(qrSrc) + '" alt="QR code">'
    + '<ol><li>Aponte a câmera do celular para o código</li><li>Informe seu nome e WhatsApp</li><li>Veja seus pedidos ou fale com a loja no WhatsApp</li></ol>'
    + '<div class="url">' + safe(d.url) + '</div><div class="brand">ficou<b>pronto!</b></div>'
    + '<script>document.querySelector("img").onload=()=>setTimeout(()=>print(),200)<\/script></body></html>');
  w.document.close();
}
const TICKET_CATS = { video: 'Vídeo ao vivo não aparece', camera: 'Câmera / imagem', pedidos: 'Pedidos ou painel', acesso: 'Acesso / login', cobranca: 'Plano ou cobrança', outro: 'Outro assunto' };
const TICKET_STATUS = { open: ['orange', 'Aberto'], in_progress: ['', 'Em andamento'], resolved: ['green', 'Resolvido'] };
async function loadSupport(box, version) {
  const data = await api('/store/support'); if (version !== viewVersion) return;
  const wa = data.whatsapp ? 'https://wa.me/' + data.whatsapp + '?text=' + encodeURIComponent('Olá! Sou da loja ' + (storeSettings.name || '') + ' (' + (storeSettings.slug || '') + ') e preciso de ajuda com o Ficou Pronto.') : '';
  box.innerHTML = `<div class="fp-support-grid"><section class="nv-card"><h2>Falar agora</h2><p class="nv-help">Atendimento direto com a equipe Ficou Pronto pelo WhatsApp.</p>${wa ? `<a class="nv-button fp-whats" target="_blank" rel="noopener" href="${safe(wa)}">Chamar o suporte no WhatsApp</a>` : '<p class="nv-help">O WhatsApp do suporte ainda não foi configurado pela central. Abra um chamado ao lado.</p>'}</section>
  <section class="nv-card"><h2>Abrir chamado</h2><p class="nv-help">Descreva o que aconteceu. A central acompanha e responde por aqui.</p><form id="ticketForm"><div class="nv-form-grid"><label class="nv-field">Assunto<select name="category" required>${Object.entries(TICKET_CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label><label class="nv-field">Telefone para retorno (opcional)<input name="contact_phone" inputmode="tel" maxlength="30"></label></div><label class="nv-field">Título<input name="subject" required minlength="3" maxlength="140" placeholder="Ex.: vídeo não aparece para o cliente"></label><label class="nv-field">O que aconteceu?<textarea name="description" required minlength="5" maxlength="4000" rows="4" placeholder="Quando começou, em qual pedido, o que aparece na tela…"></textarea></label><button class="nv-button">Enviar chamado</button><p id="ticketStatus" role="status"></p></form></section></div>
  <section class="nv-card"><h2>Meus chamados</h2><div class="nv-list">${data.tickets.length ? data.tickets.map(t => `<article class="nv-order fp-ticket"><div><strong>#${t.number} · ${safe(t.subject)}</strong><p>${safe(TICKET_CATS[t.category] || t.category)} · aberto em ${new Date(t.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>${t.central_note ? `<p class="fp-ticket-reply"><strong>Resposta da central:</strong> ${safe(t.central_note)}</p>` : ''}</div><span class="nv-pill ${TICKET_STATUS[t.status][0]}">${TICKET_STATUS[t.status][1]}</span></article>`).join('') : notice('Nenhum chamado aberto.')}</div></section>`;
  $('ticketForm').onsubmit = async e => {
    e.preventDefault(); const f = e.currentTarget, b = f.querySelector('button'); b.disabled = true;
    try { const r = await api('/store/support', 'POST', { category: f.elements.category.value, subject: f.elements.subject.value.trim(), description: f.elements.description.value.trim(), contact_phone: f.elements.contact_phone.value.trim() }); await loadSupport(box, viewVersion); feedback('Chamado #' + r.number + ' aberto. A central foi avisada.'); }
    catch (err) { $('ticketStatus').textContent = err.message; b.disabled = false; }
  };
}
async function loadEditor(view, box, version) {
 if(view==='cameras'){
 const cameras=await api('/cameras');if(version!==viewVersion)return;
 box.innerHTML='<section class="nv-card"><h2>Câmeras autorizadas</h2><p class="nv-help">Cadastro, instalação, troca e remoção são realizados pela central ou por técnicos autorizados. Seu painel utiliza apenas as câmeras liberadas para esta loja.</p><div class="nv-list">'+cameras.map(c=>'<article class="nv-order"><div><strong>'+safe(c.name)+'</strong><p>'+safe(c.station||'Sem setor informado')+'</p></div><span class="nv-pill '+(c.enabled?'':'orange')+'">'+safe(c.enabled?(c.status==='ready'?'Configurada':c.status==='offline'?'Sem conexão':'Em configuração'):'Bloqueada pela central')+'</span></article>').join('')+'</div></section>'
  +'<section class="nv-card"><h2>Área de espera</h2><p class="nv-help">A câmera da área de espera aparece no link de todos os clientes que estão na fila, junto com a posição de cada um. Quando o atendimento começa, o link passa para a câmera da etapa.</p>'
  +'<label class="nv-field">Câmera da área de espera<select id="waitingCamera" '+(window.__fpRole==='owner'?'':'disabled')+'><option value="">Nenhuma (só a posição na fila)</option>'+cameras.filter(c=>c.enabled).map(c=>'<option value="'+safe(c.id)+'" '+(c.id===storeSettings.waiting_camera_id?'selected':'')+'>'+safe(c.name)+'</option>').join('')+'</select></label>'
  +(window.__fpRole==='owner'?'':'<p class="nv-help">Só o dono da loja pode mudar.</p>')+'</section>';
 const wc=document.getElementById('waitingCamera');
 if(wc)wc.onchange=async()=>{wc.disabled=true;try{const r=await api('/store/waiting-camera','PATCH',{camera_id:wc.value||null});storeSettings.waiting_camera_id=r.waiting_camera_id;feedback(wc.value?'Câmera da área de espera salva.':'Área de espera sem câmera.')}catch(e){feedback(e.message,true)}finally{wc.disabled=false}};
 }else if(view==='processes'){

 const [processes,cameras]=await Promise.all([api('/processes'),api('/cameras')]);
 if(version!==viewVersion)return;
 const camName=id=>id===null?'Sem câmera':(cameras.find(c=>c.id===id)?.name||'Câmera removida');
 const camOptions=(selected,step)=>(step?'<option value="">Câmera padrão</option><option value="none" '+(selected==='none'?'selected':'')+'>Sem câmera</option>':'<option value="">Sem câmera</option>')+cameras.map(c=>'<option value="'+safe(c.id)+'" '+(c.id===selected?'selected':'')+'>'+safe(c.name)+'</option>').join('');
 const state={selected:processes[0]?.id||'new'};
 const draft=id=>{const p=processes.find(x=>x.id===id);return p?{id:p.id,name:p.name,camera_id:p.camera_id||'',steps:p.steps.map((name,i)=>({name,camera:Object.hasOwn(p.step_cameras||{},String(i))?(p.step_cameras[i]===null?'none':p.step_cameras[i]):''}))}:{id:'new',name:'',camera_id:'',steps:[{name:'',camera:''}]}};
 let current=draft(state.selected);
 const listHtml=()=>processes.map(p=>'<button type="button" class="fp-proc-item '+(p.id===state.selected?'active':'')+'" data-proc="'+safe(p.id)+'"><strong>'+safe(cap(p.name))+'</strong><span>'+p.steps.length+' etapa'+(p.steps.length===1?'':'s')+' · '+safe(p.camera_id?camName(p.camera_id):'sem câmera padrão')+'</span></button>').join('')+'<button type="button" class="fp-proc-item fp-proc-new '+(state.selected==='new'?'active':'')+'" data-proc="new"><strong>+ Novo processo</strong><span>Criar do zero</span></button>';
 let selStep=0;
 const camLabel=v=>v==='none'?'Sem câmera':v?camName(v):'Câmera padrão'+(current.camera_id?' ('+camName(current.camera_id)+')':'');
 const editorHtml=()=>{if(selStep>=current.steps.length)selStep=current.steps.length-1;const st=current.steps[selStep]||{camera:''};
  return '<form id="procEditor" class="fp-proc-cols">'
  +'<div class="fp-col fp-col-steps"><div class="fp-col-head">Etapas</div><label class="nv-field">Nome do processo<input name="name" required maxlength="120" value="'+safe(current.name)+'" placeholder="Ex.: Troca de tela"></label>'
  +'<ol class="fp-steps3">'+current.steps.map((x,i)=>'<li class="'+(i===selStep?'active':'')+'" data-step-pick="'+i+'"><span class="fp-step-n">'+(i+1)+'</span><input aria-label="Nome da etapa '+(i+1)+'" data-step-name="'+i+'" required maxlength="120" value="'+safe(x.name)+'" placeholder="Nome da etapa"><span class="fp-step-cam">'+safe(camLabel(x.camera))+'</span><span class="fp-step-tools"><button type="button" class="fp-icon" data-step-move="'+i+'" data-dir="-1" aria-label="Subir etapa" '+(i===0?'disabled':'')+'>'+FPIcon('up')+'</button><button type="button" class="fp-icon" data-step-move="'+i+'" data-dir="1" aria-label="Descer etapa" '+(i===current.steps.length-1?'disabled':'')+'>'+FPIcon('down')+'</button><button type="button" class="fp-icon" data-step-del="'+i+'" aria-label="Remover etapa" '+(current.steps.length===1?'disabled':'')+'>'+FPIcon('x')+'</button></span></li>').join('')+'</ol>'
  +'<button type="button" class="nv-button secondary" id="addStep" '+(current.steps.length>=30?'disabled':'')+'>+ Adicionar etapa</button></div>'
  +'<div class="fp-col fp-col-cams"><div class="fp-col-head">Câmera da etapa '+(selStep+1)+(st.name?' · '+safe(cap(st.name)):'')+'</div>'
  +'<div class="fp-cam-list" role="radiogroup" aria-label="Câmera da etapa">'
  +[['', 'Usar a câmera padrão do processo'],['none','Sem câmera nesta etapa']].concat(cameras.map(c=>[c.id,c.name+(c.station?' · '+c.station:'')])).map(([v,l])=>'<label class="fp-cam-opt"><input type="radio" name="stepCam" value="'+safe(v)+'" '+((st.camera||'')===v?'checked':'')+'><span>'+safe(l)+'</span></label>').join('')+'</div>'
  +'<label class="nv-field fp-default-cam">Câmera padrão do processo<select name="camera_id">'+camOptions(current.camera_id,false)+'</select></label>'
  +'<div class="fp-proc-actions">'+(current.id!=='new'?'<button type="button" class="nv-button secondary nv-danger" id="deleteProc">Excluir processo</button>':'')+'<span class="nv-help">Alterações valem para novos pedidos.</span><button class="nv-button" type="submit">'+(current.id==='new'?'Criar processo':'Salvar alterações')+'</button></div><p id="procStatus" role="status" class="nv-help"></p></div></form>';};
 const draw=()=>{box.innerHTML='<section class="nv-card fp-proc3"><div class="fp-col fp-col-procs"><div class="fp-col-head">Processos</div><div class="fp-proc-list" aria-label="Processos">'+listHtml()+'</div></div>'+editorHtml()+'</section>';bind()};
 const sync=()=>{const f=$('procEditor');current.name=f.elements.name.value;current.camera_id=f.elements.camera_id.value;f.querySelectorAll('[data-step-name]').forEach(x=>current.steps[+x.dataset.stepName].name=x.value);const r=f.querySelector('[name="stepCam"]:checked');if(r&&current.steps[selStep])current.steps[selStep].camera=r.value};
 const bind=()=>{
  box.querySelectorAll('[data-proc]').forEach(b=>b.onclick=()=>{state.selected=b.dataset.proc;current=draft(state.selected);selStep=0;draw()});
  box.querySelectorAll('[data-step-pick]').forEach(li=>li.addEventListener('click',e=>{if(e.target.closest('button'))return;const i=+li.dataset.stepPick;if(i===selStep)return;sync();selStep=i;draw();box.querySelector('[data-step-name="'+i+'"]')?.focus()}));
  box.querySelectorAll('[name="stepCam"]').forEach(r=>r.onchange=()=>{sync();draw()});
  $('procEditor').elements.camera_id.onchange=()=>{sync();draw()};
  $('addStep').onclick=()=>{sync();current.steps.push({name:'',camera:''});selStep=current.steps.length-1;draw();box.querySelector('[data-step-name="'+(current.steps.length-1)+'"]')?.focus()};
  box.querySelectorAll('[data-step-move]').forEach(b=>b.onclick=()=>{sync();const i=+b.dataset.stepMove,j=i+Number(b.dataset.dir);[current.steps[i],current.steps[j]]=[current.steps[j],current.steps[i]];if(selStep===i)selStep=j;draw()});
  box.querySelectorAll('[data-step-del]').forEach(b=>b.onclick=()=>{sync();current.steps.splice(+b.dataset.stepDel,1);selStep=Math.max(0,Math.min(selStep,current.steps.length-1));draw()});
  if($('deleteProc'))$('deleteProc').onclick=async()=>{if(!confirm('Excluir o processo "'+current.name+'"? Ele deixa de aparecer para novos pedidos. Pedidos já criados com ele continuam com o histórico.'))return;try{await api('/processes/'+current.id,'DELETE');const fresh=await api('/processes');processes.splice(0,processes.length,...fresh);state.selected=processes[0]?.id||'new';current=draft(state.selected);selStep=0;draw();$('procStatus').textContent='Processo excluído.';await reload()}catch(err){$('procStatus').textContent=err.message}};
  $('procEditor').onsubmit=async e=>{e.preventDefault();sync();const steps=current.steps.map(s=>({...s,name:cap(s.name)})).filter(s=>s.name);
   const body={name:cap(current.name),steps:steps.map(s=>s.name),camera_id:current.camera_id||null,step_cameras:Object.fromEntries(steps.map((s,i)=>[String(i),s.camera]).filter(([,v])=>v).map(([k,v])=>[k,v==='none'?null:v]))};
   const status=$('procStatus');try{const saved=await api(current.id==='new'?'/processes':'/processes/'+current.id,current.id==='new'?'POST':'PATCH',body);const fresh=await api('/processes');processes.splice(0,processes.length,...fresh);state.selected=saved.id;current=draft(saved.id);draw();$('procStatus').textContent='Processo salvo.';await reload()}catch(err){status.textContent=err.message}};
 };
 draw();

 }else if(view==='settings'){

 const [settings,loyalty,loyaltyServices]=await Promise.all([api('/store/settings'),api('/store/loyalty'),api('/store/sales/service-items').catch(()=>[])]);
 if(version!==viewVersion)return;
 box.innerHTML='<section class="nv-card"><h2>Identidade da loja</h2><p class="nv-help">Nicho: '+safe(settings.niche_label||'Serviços em geral')+' · Definido pelo administrador.</p><form id="settingsForm">'+field('name','Nome da loja',settings.name)+'<label class="nv-field">Logo da loja (PNG, JPG ou WebP, até 256 KB)<input id="logoFile" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="logoDrop" class="nv-drop" tabindex="0">Arraste a imagem aqui ou selecione acima</div><img id="logoPreview" hidden alt="Prévia da imagem" style="width:90px;height:90px;object-fit:contain"><button class="nv-button" type="button" id="uploadLogo">Enviar logo</button><button class="nv-button secondary" type="submit">Salvar nome da loja</button><p id="settingsStatus" role="status"></p></form></section><section class="nv-card"><h2>Mensagem de pedido pronto</h2><p class="nv-help">Enviada pelo WhatsApp quando você usa "Finalizar e avisar". Use {cliente}, {item}, {loja}, {pedido} e {link}.</p><form id="messageForm"><label class="nv-field">Mensagem<textarea name="ready_message" rows="3" maxlength="1000" required>'+safe(settings.ready_message||'')+'</textarea></label><button class="nv-button">Salvar mensagem</button><p id="messageStatus" role="status"></p></form></section><section class="nv-card"><h2>Programa de fidelidade</h2><form id="loyaltyForm"><label><input type="checkbox" name="enabled" '+(loyalty.loyalty_enabled?'checked':'')+'> Ativar fidelidade</label>'+field('target','Check-ins necessários',loyalty.loyalty_target,'number')+'<label class="nv-field">Recompensa<textarea name="reward">'+safe(loyalty.loyalty_reward||'')+'</textarea></label>'+loyaltyFilters(loyalty,loyaltyServices)+'<button class="nv-button">Salvar fidelidade</button><p id="loyaltyStatus" role="status"></p></form></section><section class="nv-card"><h2>Validar cupom</h2><form id="redeemForm">'+field('code','Código')+'<button class="nv-button">Validar cupom</button><p id="redeemFeedback" role="status"></p></form></section>';
 $('messageForm').onsubmit=async e=>{e.preventDefault();try{const r=await api('/store/messages','PATCH',{ready_message:e.currentTarget.elements.ready_message.value.trim()});storeSettings.ready_message=r.ready_message;$('messageStatus').textContent='Mensagem salva'}catch(err){$('messageStatus').textContent=err.message}};
 $('settingsForm').onsubmit=async e=>{e.preventDefault();const name=e.currentTarget.elements.name.value.trim();try{const saved=await api('/store/settings','PATCH',{name,logo_url:settings.logo_url||'',email_notifications:settings.email_notifications||'off'});storeSettings.name=saved.name;storeSettings.slug=saved.slug;settings.slug=saved.slug;$('storeBrandName').textContent=name;document.querySelector('.nv-profile span').textContent=name;$('settingsStatus').textContent='Nome atualizado. Links dos pedidos: '+(storeSettings.short_link_base||location.origin).replace(/^https?:\/\//,'')+'/'+saved.slug+'/…'}catch(err){$('settingsStatus').textContent=err.message}};
 const fileInput=$('logoFile'),drop=$('logoDrop');let selected=null;const preview=file=>{if(!file)return;selected=file;drop.textContent=file.name;const im=$('logoPreview');im.hidden=false;im.src=URL.createObjectURL(file)};
 fileInput.onchange=()=>preview(fileInput.files[0]);drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};drop.ondragleave=()=>drop.classList.remove('drag');drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');preview(e.dataTransfer.files[0])};drop.onclick=()=>fileInput.click();
 $('uploadLogo').onclick=async()=>{if(!selected){$('settingsStatus').textContent='Selecione uma imagem';return}if(selected.size>262144){$('settingsStatus').textContent='Imagem maior que 256 KB. Reduza o tamanho.';return}try{const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(selected)});const r=await api('/store/logo','PUT',{mime_type:selected.type,base64});settings.logo_url=r.logo_url;$('storeBrandIcon').innerHTML='<img src="'+safe(r.logo_url)+'?v='+Date.now()+'" alt="Logo" style="width:100%;height:100%;object-fit:contain">';$('settingsStatus').textContent='Logo atualizado'}catch(err){$('settingsStatus').textContent=err.message}};
 $('loyaltyForm').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;const checked=n=>[...f.querySelectorAll('[name='+n+']:checked')].map(x=>x.value);try{const r=await api('/store/loyalty','PATCH',{loyalty_enabled:f.elements.enabled.checked,loyalty_target:Number(f.elements.target.value),loyalty_reward:f.elements.reward.value.trim(),loyalty_off_weekdays:checked('lf_off').map(Number),...(f.querySelector('[name=lf_svc]')?{loyalty_service_ids:checked('lf_svc')}:{})});Object.assign(loyalty,r);$('loyaltyStatus').textContent='Fidelidade atualizada'}catch(err){$('loyaltyStatus').textContent=err.message}};
 bindLoyaltyFilters($('loyaltyForm'));
 settingsTabs(box,settings);
 $('redeemForm').onsubmit=async e=>{e.preventDefault();try{const r=await api('/store/loyalty/redeem','POST',{code:e.currentTarget.elements.code.value.trim().toUpperCase()});$('redeemFeedback').textContent='Cupom validado: '+r.reward}catch(err){$('redeemFeedback').textContent=err.message}};
 
 }else if(view==='plan'){
 const settings=await api('/store/settings');if(version!==viewVersion)return;
 box.innerHTML='<section class="nv-card"><h2>Meu plano</h2><p class="nv-help">A quantidade de câmeras é liberada pela central. Solicitar uma alteração não modifica o plano automaticamente.</p><div class="nv-form-grid"><div class="nv-form-panel"><h3>Câmeras contratadas</h3><strong class="nv-number">'+settings.camera_limit+'</strong></div><div class="nv-form-panel"><h3>Câmeras cadastradas</h3><strong class="nv-number">'+settings.camera_count+'</strong></div></div><label class="nv-field">Quantidade de câmeras desejada<input id="requestedCameras" type="number" min="1" max="128" value="'+Math.min(128,settings.camera_limit+1)+'"></label><a id="salesContact" class="nv-button" target="_blank" rel="noopener">Conversar sobre meu plano no WhatsApp</a><p id="salesContactStatus" class="nv-help"></p></section>';
 const updateLink=()=>{const quantity=Number($('requestedCameras').value),link=$('salesContact');if(!settings.sales_whatsapp){link.removeAttribute('href');link.setAttribute('aria-disabled','true');$('salesContactStatus').textContent='O contato comercial ainda não foi configurado pela central.';return;}if(!Number.isInteger(quantity)||quantity<1||quantity>128){link.removeAttribute('href');$('salesContactStatus').textContent='Informe uma quantidade entre 1 e 128 câmeras.';return;}link.removeAttribute('aria-disabled');link.href='https://wa.me/'+settings.sales_whatsapp+'?text='+encodeURIComponent('Olá! Sou da loja '+settings.name+' ('+settings.slug+'). Meu plano permite '+settings.camera_limit+' câmera(s) e gostaria de contratar um plano para '+quantity+' câmera(s).');$('salesContactStatus').textContent='Você falará diretamente com os atendentes da central.';};
 $('requestedCameras').oninput=updateLink;updateLink();
 }else if(view==='support'){await loadSupport(box,version)}
}
// Para o caixa: link de acompanhamento e mensagem de WhatsApp do pedido aberto junto com a venda.
window.FPOrders = { link: o => trackingUrl(o), whats: o => whatsFor({ status: 'queued', steps: [], ...o }, 'created'), hasPhone: o => !!whatsPhone(o), refresh: () => reload(true).catch(() => {}),
  // Abre a janela de envio do link (usada pelo caixa ao abrir pedido junto com a venda ou pelo "A receber").
  share: async ids => { await reload(true).catch(() => {}); const list = [].concat(ids).map(id => cachedOrders.find(o => o.id === id)).filter(linkPending); if (list[0]) shareSheet(list[0], { intro: list.length > 1 ? orderRef(list[0]) + ' criado. Depois de enviar, os outros pedidos aparecem em "Link não enviado".' : '' }); } };
