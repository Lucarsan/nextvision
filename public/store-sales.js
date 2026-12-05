// Caixa, vendas ligadas a clientes, fidelidade e mensagens do dia (WhatsApp por clique).
// Só aparece quando a central liga "Caixa e mensagens" para a loja.
(() => {
  const token = sessionStorage.getItem('nv_token');
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = c => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const hhmm = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dmy = d => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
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
  // Nome do cliente: clicar abre o histórico dele (customer-history.js).
  const custLink = (id, html) => id ? `<span class="fp-cust-link" role="button" tabindex="0" data-customer-history="${esc(id)}" title="Ver o histórico do cliente">${html}</span>` : html;
  const METHODS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
  // Pagamento dividido (dinheiro + Pix…): "Dinheiro R$ 50,00 + Pix R$ 30,00"; forma única: só o nome.
  const payLabel = x => Array.isArray(x.payments) && x.payments.length ? x.payments.map(p => `${METHODS[p.method] || p.method} <span class="fs-payamt">${brl(p.amount_cents)}</span>`).join(' + ') : (METHODS[x.payment_method] || x.payment_method || '');
  const MOVE_LABEL = { expense: 'Despesa', withdrawal: 'Sangria', deposit: 'Suprimento' };
  const CATEGORIES = ['Fornecedor / peças', 'Mercadoria para revenda', 'Aluguel', 'Energia / água / internet', 'Salário / diária', 'Transporte / entrega', 'Alimentação', 'Impostos / taxas', 'Manutenção da loja', 'Retirada do dono', 'Outros'];
  const DEFAULT_STATUS = 'Olá, {cliente}! Obrigado pela preferência na {loja}!\n\n{fidelidade}\n\n{cashback}\n\nSua opinião ajuda muito: pode nos avaliar no Google? Leva 1 minutinho: {avaliacao}';
  const DEFAULT_CB_REMINDER = 'Olá, {cliente}! Você tem {valor} de cashback na {loja} que vence {quando}. Aproveite para usar na sua próxima compra!\n\n{regras}';
  let addTo = null; // venda a receber que está recebendo itens novos (botão "+ Incluir")
  let config = null, saleCustomer = null, lastSale = null, quickItems = null, quickCart = [];
  const basic = () => config?.access_level === 'basic';
  let cart = []; // [{ id, name, barcode, price_cents, quantity }] — produtos lidos pelo leitor na venda em montagem

  async function api(path, method = 'GET', body, extra = {}) {
    const r = await fetch('/api' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(Error(data.error || 'Não foi possível concluir a operação'), { status: r.status, admin_required: !!data.admin_required });
    return data;
  }
  // Senha do admin (a mesma do "Valor do estoque"): pedida uma vez e válida por 15 minutos nesta tela.
  // Usa uma janela própria por cima da que estiver aberta, para não perder o que foi digitado.
  let adminGrant = null; // { token, until }
  // Dono liberado da senha do admin: libera direto, sem abrir a janela.
  async function autoAdmin() {
    if (!config?.admin_free) return false;
    try { const r = await api('/store/admin/unlock', 'POST', {}); adminGrant = { token: r.admin_token, until: Date.parse(r.expires_at) - 15000 }; return true; } catch { return false; }
  }
  async function askAdmin(reason) {
    if (await autoAdmin()) return true;
    return new Promise(resolve => {
      let d = $('fsAdminDialog');
      if (!d) { d = document.createElement('dialog'); d.id = 'fsAdminDialog'; d.className = 'nv-dialog fs-admin-dialog'; document.body.appendChild(d); }
      d.innerHTML = `<form id="fsAdminF" autocomplete="off"><h2>${FPIcon('lock')} Senha do admin</h2><p class="nv-help">${esc(reason || 'Esta ação pede a senha do admin.')}</p>
        <label class="nv-field">Login<input name="login" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
        <label class="nv-field">Senha<input name="password" type="password" autocomplete="new-password" required></label>
        <div class="fs-row"><button class="nv-button">Liberar por 15 min</button><button type="button" class="nv-button secondary" id="fsAdminNo">Cancelar</button></div><p role="alert" class="fs-neg"></p></form>`;
      const f = d.querySelector('form'), err = f.querySelector('[role=alert]');
      const done = v => { d.close(); resolve(v); };
      d.oncancel = e => { e.preventDefault(); done(false); };
      d.querySelector('#fsAdminNo').onclick = () => done(false);
      f.onsubmit = async e => {
        e.preventDefault(); const b = f.querySelector('button'); b.disabled = true; err.textContent = '';
        try { const r = await api('/store/admin/unlock', 'POST', { login: f.elements.login.value, password: f.elements.password.value }); adminGrant = { token: r.admin_token, until: Date.parse(r.expires_at) - 15000 }; done(true); }
        catch (ex) { err.textContent = ex.message; b.disabled = false; f.elements.password.select(); }
      };
      d.showModal(); f.elements.login.focus();
    });
  }
  // Usado também pelo painel principal (Configurações → Relatórios).
  async function ensureAdmin(reason) { if (adminGrant && adminGrant.until > Date.now()) return true; adminGrant = null; return askAdmin(reason); }
  window.FPAdmin = { ensure: ensureAdmin, free: () => !!config?.admin_free, header: () => adminGrant && adminGrant.until > Date.now() ? { 'X-Admin-Token': adminGrant.token } : {}, forget: () => { adminGrant = null; } };
  async function adminApi(path, method, body, reason) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!adminGrant || adminGrant.until < Date.now()) { adminGrant = null; if (!(await askAdmin(reason))) throw Object.assign(Error('Ação cancelada: precisa da senha do admin.'), { canceled: true }); }
      try { return await api(path, method, body, { 'X-Admin-Token': adminGrant.token }); }
      catch (e) { if (!e.admin_required) throw e; adminGrant = null; }
    }
    throw Error('Senha do admin não aceita.');
  }
  window.FPAdmin.api = adminApi; // histórico do cliente: excluir saldo de cashback
  // 558532130953 -> (85) 3213-0953; 5585999998888 -> (85) 99999-8888
  const phoneBR = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length >= 12 && d.startsWith('55')) d = d.slice(2); return d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : String(p || ''); };
  const centsText = c => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
  const looksLikeCode = v => /^[!-~]{3,64}$/.test(v) && /\d/.test(v);
  // "12,50", "1.234,56" ou "12.5" → centavos
  function parseMoney(v) {
    let s = String(v || '').trim().replace(/[^\d.,]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = Math.round(Number(s) * 100); return Number.isFinite(n) ? n : NaN;
  }
  function waPhone(p) {
    let d = String(p || '').replace(/\D/g, '');
    if (d.length >= 11 && d.length <= 12 && d.startsWith('0')) d = d.slice(1);
    if (d.length === 10 || d.length === 11) d = '55' + d;
    return d.length >= 12 ? d : '';
  }
  const waLink = (phone, text) => 'https://wa.me/' + waPhone(phone) + '?text=' + encodeURIComponent(text);

  // promoDow: dia da semana da compra que não somou ponto por ser dia de promoção (ex.: quarta), ou null.
  function loyaltyText(l, promoDow = null, notCounted = false) {
    if (!l || !l.enabled) return '';
    const u = config.loyalty_unit || { one: 'compra', many: 'compras' };
    const rules = config.loyalty_rules ? '\nRegras: ' + config.loyalty_rules : '';
    if (l.complete) return `Você completou o cartão fidelidade e já pode resgatar: ${l.reward}. É só pedir aqui na loja.` + rules;
    const card = `${l.checkins} de ${l.target} ${l.target === 1 ? u.one : u.many}. ${l.remaining === 1 ? 'Falta 1 ' + u.one : 'Faltam ' + l.remaining + ' ' + u.many} para ganhar ${l.reward}.`;
    // Dia de promoção: sem cartão (o cliente não precisa saber que segue em 0 de 10); só convite para voltar.
    if (promoDow != null || notCounted) {
      const day = promoDow == null ? '' : ` na promoção de ${WEEKDAYS[promoDow] + (promoDow === 0 || promoDow === 6 ? '' : '-feira')}`;
      return window.__fpNiche === 'pet'
        ? `Foi um prazer cuidar do seu pet${day}. Esperamos vocês de volta em breve!`
        : `Foi um prazer atender você${day}. Esperamos você de volta em breve!`;
    }
    return `Cartão fidelidade: ${card}` + rules;
  }
  // ---------------- Cashback ----------------
  const ymdShort = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
  const cbOn = () => !!config?.cashback_enabled;
  const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const offDays = () => (config?.cashback_off_weekdays || []).map(Number);
  // Hoje é um dia sem cashback? (dia da semana no fuso da loja, vindo do servidor)
  const todayDow = () => { try { return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: config?.timezone || 'America/Fortaleza', weekday: 'short' }).format(new Date())); } catch { return Number(config?.today_weekday); } };
  const cbOffToday = () => cbOn() && offDays().includes(todayDow());
  const offDaysText = () => { const d = offDays().map(n => WEEKDAYS[n] + (n === 0 || n === 6 ? 's' : 's-feiras')); return d.length ? `Não gera cashback ${d.length > 1 ? 'às ' + d.slice(0, -1).join(', ') + ' e ' + d.at(-1) : 'às ' + d[0]}.` : ''; };
  const daysText = d => d % 30 === 0 ? (d === 30 ? '1 mês' : d / 30 + ' meses') : d + ' dias';
  const pctText = p => Number(p).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
  // Mesmo cálculo do servidor: limite por compra, saldo disponível e pelo menos R$ 0,01 a pagar.
  const cbAllowed = (total, balance) => Math.max(0, Math.min(balance || 0, Math.floor(total * (config?.cashback_max_use_percent || 0) / 100), total - 1));
  function cashbackRules() {
    if (!cbOn()) return '';
    const min = config.cashback_min_sale_cents ? ` Vale para compras a partir de ${brl(config.cashback_min_sale_cents)}.` : '';
    return `Como funciona: ${pctText(config.cashback_percent)} do valor de cada compra volta para você em cashback, válido por ${daysText(config.cashback_valid_days)}. Ele pode pagar até ${config.cashback_max_use_percent}% de uma nova compra.${min}` + (offDays().length ? ' ' + offDaysText() : '') + (config.cashback_rules ? ' ' + config.cashback_rules : '');
  }
  // Texto do cashback na mensagem do dia: quanto ganhou hoje, saldo em reais e até quando vale.
  function cashbackText(cb) {
    if (!cbOn() || !cb) return '';
    const earned = cb.earned_cents || 0, bal = cb.balance_cents || 0, lines = [];
    if (earned > 0) lines.push(`Você ganhou ${brl(earned)} de cashback nesta compra.`);
    if (bal > 0) {
      const when = cb.next_expires_on ? (cb.next_expiring_cents < bal ? ` (${brl(cb.next_expiring_cents)} vence em ${ymdShort(cb.next_expires_on)})` : `, válido até ${ymdShort(cb.next_expires_on)}`) : '';
      lines.push(`Seu saldo de cashback é ${brl(bal)} para usar em compras aqui na loja${when}.`);
    }
    if (!lines.length) return '';
    return lines.join(' ') + '\n' + cashbackRules();
  }
  const cbBadge = cb => cbOn() && cb?.balance_cents > 0 ? `<span class="fs-cb-badge" title="Saldo de cashback">${FPIcon('wallet')}${brl(cb.balance_cents)}</span>` : '';
  const cbWhen = r => r.days_left <= 0 ? 'hoje' : r.days_left === 1 ? 'amanhã' : `em ${r.days_left} dias (${ymdShort(r.expires_on)})`;
  const reminderMessage = r => render(config.cashback_reminder_message || DEFAULT_CB_REMINDER, {
    cliente: greetName(r.name) || 'tudo bem', loja: config.name || 'loja', valor: brl(r.expiring_cents), saldo: brl(r.balance_cents),
    quando: cbWhen(r), vence: ymdShort(r.expires_on), dias: r.days_left, regras: cashbackRules()
  });

  function render(template, values) {
    let lines = template.split('\n');
    if (!values.avaliacao) lines = lines.filter(line => !line.includes('{avaliacao}'));
    if ('agendar' in values && !values.agendar) lines = lines.filter(line => !line.includes('{agendar}'));
    return lines.join('\n').replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m)).replace(/\n{3,}/g, '\n\n').trim();
  }
  // Link de agendamento da agenda (quando ligado): entra no fim da mensagem de agradecimento, se o texto não tiver {agendar}.
  let bookLink = '';
  const statusTemplate = () => { let t = config.status_message || DEFAULT_STATUS; t = t.includes('{cashback}') ? t : t.includes('{fidelidade}') ? t.replace('{fidelidade}', '{fidelidade}\n\n{cashback}') : t + '\n\n{cashback}';
    return bookLink && !t.includes('{agendar}') ? t + '\n\nPara marcar o próximo, é só escolher o dia e o horário aqui: {agendar}' : t; };
  // Link de avaliação direto do Google (o cliente reconhece o endereço e clica mais). O link medido /a/<código>
  // foi testado em 14/11 e retirado a pedido do dono em 15/11; o envio da mensagem com link continua registrado.
  const reviewLink = () => config.google_review_url || '';
  const hasReview = () => !!config.google_review_url && statusTemplate().includes('{avaliacao}');
  const statusRecord = id => ({ customer_id: id, kind: 'status', review: hasReview() });
  const statusMessage = c => render(statusTemplate(), {
    cliente: greetName(c.name) || 'tudo bem', loja: config.name || 'loja', fidelidade: loyaltyText(c.loyalty, c.loyalty_promo_dow, c.loyalty_not_counted), avaliacao: reviewLink(c), cashback: cashbackText(c.cashback),
    compras: c.loyalty?.checkins ?? '', meta: c.loyalty?.target ?? '', faltam: c.loyalty?.remaining ?? '', premio: c.loyalty?.reward ?? '', regras: config.loyalty_rules || '', agendar: bookLink
  });
  const offerMessage = (c, text) => `Olá, ${greetName(c.name) || 'tudo bem'}! ${text}\n\n— ${config.name || ''}\nSe não quiser mais receber ofertas, é só responder SAIR.`;

  function progressBar(l) {
    if (!l || !l.enabled) return '';
    const pct = Math.min(100, Math.round(100 * l.checkins / l.target));
    return `<div class="fs-loyal" title="Cartão fidelidade"><div class="fs-bar"><span style="width:${pct}%"></span></div><small>${l.complete ? FPIcon('gift') + ' Prêmio liberado' : `${l.checkins}/${l.target} · faltam ${l.remaining}`}</small></div>`;
  }
  function feedback(text, error = false) {
    const n = $('panelFeedback'); if (!n) return; n.textContent = text; n.classList.toggle('error', error); n.hidden = !text;
  }
  function openDialog(html) { const d = $('editorDialog'); d.innerHTML = html; if (!d.open) d.showModal(); return d; }
  const header = t => `<div class="nv-heading"><h2 id="dialogTitle">${t}</h2><button type="button" class="nv-button secondary" data-close-dialog aria-label="Fechar">${FPIcon('x')}</button></div>`;

  // Abre o WhatsApp na hora do clique (antes de qualquer espera, para o navegador não bloquear)
  // e registra o envio.
  function sendWhats(phone, text, record) {
    const w = window.open(waLink(phone, text), '_blank'); if (w) w.opener = null;
    if (typeof measureShare === 'function') measureShare(text, 'whatsapp');
    return markSent(record);
  }
  // PC lento: copiar a mensagem para colar no WhatsApp aberto à mão e depois marcar "Já enviei".
  async function copyText(text) {
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* plano B abaixo */ }
    const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px'; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } t.remove(); return ok;
  }
  async function copyMsg(text, btn) {
    if (await copyText(text)) {
      feedback('Mensagem copiada. Cole no WhatsApp do cliente e depois clique em "Já enviei".');
      if (btn) { const old = btn.textContent; btn.textContent = 'Copiada'; setTimeout(() => { btn.textContent = old; }, 2500); }
    } else feedback('Não foi possível copiar. Abra "Ver mensagem", selecione o texto e copie (Ctrl+C).', true);
  }
  function markSent(record) {
    const done = api('/store/messages/sent', 'POST', record);
    if (record?.kind === 'status') done.then(() => setTimeout(refreshDue, 300), () => {});
    return done;
  }
  async function redeem(customerId, name) {
    if (!confirm(`Entregar o prêmio do cartão fidelidade para ${name}? As compras usadas serão zeradas.`)) return null;
    const r = await api(`/store/sales/customers/${customerId}/redeem`, 'POST');
    feedback(`Prêmio entregue: ${r.reward}.`); return r;
  }

  // ---------------- Caixa ----------------
  async function loadCash(box, alive) {
    serviceItems = null; // serviços cadastrados sempre atualizados ao abrir o caixa (mudanças feitas em outro computador)
    const data = await api('/store/cash'); if (!alive()) return;
    if (!data.session) return drawClosed(box, data, alive);
    const s = data.session, sum = data.summary;
    const methods = Object.entries(sum.by_method).map(([k, v]) => `<span class="fs-pill">${METHODS[k]} <b>${brl(v.total_cents)}</b> <small>(${v.count})</small></span>`).join('') || '<span class="nv-help">Nenhuma venda ainda.</span>';
    const saleRow = x => { const svc = (x.items || []).find(i => i.service);
      return `<div class="fs-sale ${x.canceled_at ? 'canceled' : ''}"><div><b>#${x.sale_number}</b> · ${hhmm(x.created_at)} · ${custLink(x.customer_id, esc(x.customer_name || 'Sem cliente'))}${svc ? ' <span class="fs-tag-svc">' + FPIcon('wrench') + 'Serviço</span>' : ''}${x.seller_name ? ` · <span class="fs-seller-tag">${esc(x.seller_name)}</span>` : ''}${x.order_number ? ` · pedido ${esc(x.order_number)}` : ''}<br><small>${payLabel(x)}${x.cashback_used_cents ? ` · <span class="fs-cb-note">cashback −${brl(x.cashback_used_cents)}</span>` : ''}${x.description ? ' · ' + esc(x.description) : ''}${x.canceled_at ? ` · <span class="fs-neg">cancelada por ${esc(x.canceled_by_name || '—')} às ${hhmm(x.canceled_at)}: ${esc(x.cancel_reason)}</span>` : ''}</small></div><div class="fs-sale-end"><b>${brl(x.total_cents)}</b><button type="button" class="nv-button secondary fs-small" data-fs-receipt="${x.id}" title="Imprimir comprovante" aria-label="Imprimir comprovante da venda ${x.sale_number}">${FPIcon('receipt')}</button>${x.canceled_at ? '' : `<button class="nv-button secondary fs-small" data-fs-cancel="${x.id}">Cancelar</button>`}</div></div>`; };
    box.innerHTML = `
      <section class="nv-card fs-cashbar"><div class="fs-cashbar-info"><div class="nv-card-label">Caixa aberto às ${hhmm(s.opened_at)} por ${esc(s.opened_by_name)}</div>
        <div class="fs-kpis"><div><small>Entradas (${sum.sales_count} vendas)</small><b class="fs-pos">${brl(sum.sales_total_cents)}</b></div>${basic() ? '' : `<div title="Preço de custo das mercadorias, peças e brindes que saíram neste caixa"><small>Custos</small><b class="fs-cost">${brl(sum.costs_cents)}</b></div>`}<div><small>Dinheiro na gaveta</small><b>${brl(sum.expected_cash_cents)}</b></div><div><small>Despesas</small><b class="fs-neg">${brl(sum.expenses_total_cents)}</b></div>${basic() ? '' : `<div title="Entradas − custos − despesas"><small>Saldo do dia</small><b class="${sum.net_cents < 0 ? 'fs-neg' : 'fs-pos'}">${brl(sum.net_cents)}</b></div>`}</div></div>
        <div class="fs-cashbar-side"><label class="fs-seller" hidden>Vendedor<select id="fsSeller" aria-label="Vendedor da venda"><option value="">…</option></select></label>
        <div class="fs-actions"><button type="button" class="nv-button secondary" id="fsEye"></button><button class="nv-button secondary" id="fsProducts">${FPIcon('package')}Estoque</button><button class="nv-button secondary" id="fsExpense">− Lançar despesa</button><button class="nv-button secondary" id="fsWithdraw">Sangria</button><button class="nv-button secondary" id="fsDeposit">Suprimento</button><button class="nv-button secondary" id="fsPrint">${FPIcon('printer')}Relatório</button><button class="nv-button" id="fsClose">Fechar caixa</button></div></div></section>
      <div class="fs-grid">
        <div class="fs-col-report">
          <section class="nv-card fs-pending fs-pixopen" id="fsPixOpen" hidden></section>
          <section class="nv-card fs-pending" id="fsPending" hidden></section>
          <section class="nv-card"><div class="nv-heading"><h2>Vendas deste caixa</h2></div><div class="fs-methods-sum">${methods}</div>
            <div class="nv-list">${data.sales.map(saleRow).join('') || '<p class="nv-help">As vendas registradas aparecem aqui.</p>'}</div>
            <p class="nv-help fs-opening">Troco inicial: ${brl(sum.opening_cents)}</p></section>
          <section class="nv-card fs-moves"><div class="nv-heading"><h2>Despesas, sangrias e suprimentos</h2><button class="nv-button secondary fs-small" id="fsExpense2">− Lançar despesa</button></div>
            ${Object.keys(sum.expenses_by_method).length ? `<div class="fs-methods-sum">${Object.entries(sum.expenses_by_method).map(([k, v]) => `<span class="fs-pill fs-pill-out">${METHODS[k]} <b>${brl(v.total_cents)}</b> <small>(${v.count})</small></span>`).join('')}</div>` : ''}
            <div class="nv-list">${data.movements.map(m => `<div class="fs-sale ${m.canceled_at ? 'canceled' : ''}"><div><b>${MOVE_LABEL[m.kind]}</b> · ${hhmm(m.created_at)}${m.category ? ' · ' + esc(m.category) : ''}${m.note ? ' · ' + esc(m.note) : ''}<br><small>${METHODS[m.method] || 'Dinheiro'} · lançado por ${esc(m.created_by_name)}${m.canceled_at ? ` · <span class="fs-neg">cancelado por ${esc(m.canceled_by_name || '—')} às ${hhmm(m.canceled_at)}: ${esc(m.cancel_reason)}</span>` : ''}</small></div><div class="fs-sale-end"><b class="${m.kind === 'deposit' ? 'fs-pos' : 'fs-neg'}">${m.kind === 'deposit' ? '+' : '−'}${brl(m.amount_cents)}</b>${m.canceled_at ? '' : `<button class="nv-button secondary fs-small" data-fs-move-cancel="${m.id}">Cancelar</button>`}</div></div>`).join('') || '<p class="nv-help">Pagamentos de fornecedor, contas, retiradas e outras despesas do dia aparecem aqui.</p>'}</div></section>
        </div>
        <section class="nv-card fs-newsale"><h2 id="fsNewSaleTitle">Nova venda</h2>
          <div id="fsAddBanner" class="fs-add-banner" hidden></div>
          <form id="fsSale" autocomplete="off">
          <div class="nv-field">Cliente<div id="fsCustomerBox"></div></div>
          <div id="fsOrderBox"></div>
          <div id="fsCbBox" aria-live="polite"></div>
          <div class="fs-mode" role="group" aria-label="O que está sendo vendido">${(b => isPet() ? b.reverse().join('') : b.join(''))([`<button type="button" data-fs-mode="product">${FPIcon('cart')}Produto</button>`, `<button type="button" data-fs-mode="service">${FPIcon('wrench')}Serviço</button>`])}</div>
          <div class="fs-scan" data-only="product"><label class="nv-field">Produtos <small class="nv-help">bipe o código com o leitor (não precisa clicar aqui) ou busque pelo nome</small>
            <input id="fsScan" placeholder="Código de barras ou nome do produto" aria-label="Código de barras ou nome do produto" enterkeyhint="go"></label>
            <div id="fsScanResults" class="fs-results"></div><div id="fsCart" aria-live="polite"></div></div>
          <div id="fsSvc" data-only="service"></div>
          <div id="fsMix" aria-live="polite"></div>
          <div id="fsLiveBox"></div>
          <div class="fs-quick" id="fsQuick" data-only="product"></div>
          <div class="fs-row" data-only="product"><label class="nv-field"><span id="fsTotalLabel">Valor</span><input name="total" inputmode="decimal" placeholder="0,00"></label>
          <label class="nv-field fs-grow">Descrição (opcional)<input name="description" maxlength="300" placeholder="Ex.: película, carregador, capinha"></label></div>
          <div class="fs-disc fs-disc-sale" id="fsDiscBox" hidden><label>Desconto <input id="fsDiscount" inputmode="decimal" placeholder="0,00 ou 10%" autocomplete="off" aria-describedby="fsDiscOut"></label><span id="fsDiscOut" aria-live="polite"></span></div>
          <fieldset class="fs-methods"><legend>Pagamento</legend>${Object.entries(METHODS).map(([k, v], i) => `<label><input type="radio" name="method" value="${k}" ${i === 1 ? 'checked' : ''}><span>${v}</span></label>`).join('')}<label title="Parte em uma forma, parte em outra (ex.: dinheiro + Pix)"><input type="radio" name="method" value="split"><span>Dividir</span></label></fieldset>
          <div id="fsSplit" class="fs-split" hidden></div>
          <div id="fsChangeBox" class="fs-row fs-change" hidden><label class="nv-field"><span id="fsReceivedLabel">Valor recebido</span><input name="received" inputmode="decimal" placeholder="0,00"></label><div class="fs-change-out" id="fsChangeOut" aria-live="polite"></div></div>
          <label class="fs-check fs-autoprint"><input type="checkbox" id="fsAutoPrint"> Imprimir comprovante ao registrar</label>
          <button class="nv-button fs-wide" id="fsSaleBtn">Registrar venda</button>
          <button type="button" class="nv-button secondary fs-wide fs-later" id="fsLaterBtn">${FPIcon('inbox')} Pagar depois <small>(fica em "A receber")</small></button><p role="status" id="fsSaleStatus" class="nv-help"></p></form>
          <div id="fsLast"></div></section>
      </div>`;
    saleCustomer = null; svcPet = null; addTo = null; drawCustomerPicker(); if (lastSale) drawLast(); loadSellers();
    const sf = $('fsSale');
    const updChange = () => {
      const split = isSplit(); drawDisc(); drawMix(); drawCashbackBox(); drawSplit();
      const cash = split ? cashPart() > 0 : sf.elements.method.value === 'cash'; $('fsChangeBox').hidden = !cash;
      $('fsReceivedLabel').textContent = split ? 'Recebido em dinheiro' : 'Valor recebido';
      const out = $('fsChangeOut'), total = split ? cashPart() : payable(), got = parseMoney(sf.elements.received.value);
      if (!cash || !Number.isFinite(got)) { out.textContent = ''; return; }
      if (!Number.isFinite(total) || total <= 0) { out.textContent = 'Informe o valor da venda.'; return; }
      const d = got - total;
      if (d < 0) { out.innerHTML = `<span class="fs-neg">Faltam ${brl(-d)}</span>`; return; }
      // Troco no cashback: com cliente identificado e cashback ligado, o troco pode ficar no saldo dele.
      const canCb = d > 0 && changeCbAllowed();
      out.innerHTML = !canCb ? `Troco: <b>${brl(d)}</b>`
        : changeToCb ? `Troco: <b>${brl(0)}</b> · <span class="fs-pos">${FPIcon('wallet')} ${brl(d)} vai para o cashback</span> <button type="button" class="nv-button secondary fs-small" id="fsChangeCb">Dar o troco</button>`
        : `Troco: <b>${brl(d)}</b> <button type="button" class="nv-button secondary fs-small" id="fsChangeCb">${FPIcon('wallet')} Deixar no cashback</button>`;
      const b = $('fsChangeCb'); if (b) b.onclick = () => { changeToCb = !changeToCb; updChange(); };
    };
    sf.addEventListener('input', updChange); sf.addEventListener('change', updChange);
    const di = $('fsDiscount'); di.value = cartDiscount;
    di.oninput = () => { cartDiscount = di.value.trim(); }; // o input sobe até o formulário e refaz os totais
    di.onchange = () => { cartDiscount = di.value.trim(); drawCart(); };
    di.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); di.blur(); } };
    sf.addEventListener('change', e => { if (e.target.name === 'method' && e.target.value === 'split') $('fsSplit').querySelector('[data-split-v]')?.focus(); });
    setupScanInput(); drawCart(); drawService(); if (!modeTouched) saleMode = defaultMode(); setMode(saleMode); updChange(); setupEye(box);
    box.querySelectorAll('[data-fs-mode]').forEach(b => b.onclick = () => { modeTouched = true; setMode(b.dataset.fsMode, true); });
    $('fsProducts').onclick = () => productsDialog();
    $('fsSale').onsubmit = e => submitSale(e, box, alive, !!addTo); // incluindo: Enter não registra venda paga
    $('fsLaterBtn').onclick = () => submitSale({ preventDefault() {}, currentTarget: $('fsSale') }, box, alive, true);
    drawLiveBox(); drawPending(box, alive); drawPixOpen(box, alive);
    const ap = $('fsAutoPrint'); ap.checked = autoPrint(); ap.onchange = () => { try { localStorage.setItem(RECEIPT_AUTO_KEY, ap.checked ? '1' : '0'); } catch { /* só nesta tela */ } };
    quickCart = []; lastAuto = ''; drawQuick();
    $('fsWithdraw').onclick = () => movement('withdrawal', box, alive);
    $('fsExpense').onclick = $('fsExpense2').onclick = () => movement('expense', box, alive);
    $('fsPrint').onclick = () => printReport(s.id);
    box.querySelectorAll('[data-fs-move-cancel]').forEach(b => b.onclick = async () => {
      const reason = prompt('Motivo do cancelamento do lançamento (ex.: valor errado):'); if (!reason || reason.trim().length < 3) return;
      try { await api(`/store/cash/movements/${b.dataset.fsMoveCancel}/cancel`, 'POST', { reason: reason.trim() }); feedback('Lançamento cancelado.'); loadCash(box, alive); }
      catch (err) { feedback(err.message, true); }
    });
    $('fsDeposit').onclick = () => movement('deposit', box, alive);
    $('fsClose').onclick = () => closeCash(sum, box, alive);
    box.querySelectorAll('[data-fs-receipt]').forEach(b => b.onclick = () => printReceipt(b.dataset.fsReceipt));
    box.querySelectorAll('[data-fs-cancel]').forEach(b => b.onclick = async () => {
      const reason = prompt('Motivo do cancelamento (ex.: lançada em dobro):'); if (!reason || reason.trim().length < 3) return;
      try { const r = await api(`/store/sales/${b.dataset.fsCancel}/cancel`, 'POST', { reason: reason.trim() }); feedback('Venda cancelada.' + (r.loyalty_already_redeemed ? ' A compra já tinha sido usada num prêmio e continua no histórico do cartão.' : '')
        + (r.cashback_returned_cents ? ` Voltaram ${brl(r.cashback_returned_cents)} de cashback para o cliente.` : '') + (r.cashback_removed_cents ? ` Saiu o cashback de ${brl(r.cashback_removed_cents)} que a venda gerou${r.cashback_already_spent_cents ? ` (${brl(r.cashback_already_spent_cents)} já tinham sido usados pelo cliente)` : ''}.` : '')
        + (r.change_cashback_removed_cents ? ` Saiu do cashback o troco de ${brl(r.change_cashback_removed_cents)} que tinha ficado no saldo: devolva em dinheiro${r.change_cashback_already_spent_cents ? ` (${brl(r.change_cashback_already_spent_cents)} já tinham sido usados)` : ''}.` : '')); loadCash(box, alive); }
      catch (err) { feedback(err.message, true); }
    });
  }

  function drawClosed(box, data, alive) {
    const l = data.last_closed;
    const diff = l && l.counted_cash_cents != null ? l.counted_cash_cents - l.expected_cash_cents : null;
    box.innerHTML = `<section class="nv-card fs-open"><h2>Caixa fechado</h2><p class="nv-help">Abra o caixa para registrar as vendas do dia. Cada venda fica ligada a um cliente e soma no cartão fidelidade.</p>
      <form id="fsOpen" class="fs-row"><label class="nv-field">Troco inicial na gaveta<input name="opening" inputmode="decimal" placeholder="0,00"></label><button class="nv-button">Abrir caixa</button></form><p role="status" class="nv-help" id="fsOpenStatus"></p>
      ${l ? `<p class="nv-help fs-lastclose">Último fechamento: ${dmy(l.closed_at)} às ${hhmm(l.closed_at)}${l.closed_by_name ? ' por ' + esc(l.closed_by_name) : ''} · esperado ${brl(l.expected_cash_cents)} ${l.counted_cash_cents == null ? ' · dinheiro não contado' : ` · contado ${brl(l.counted_cash_cents)}${diff ? ` · <b class="${diff < 0 ? 'fs-neg' : 'fs-pos'}">diferença ${brl(diff)}</b>` : ' · sem diferença'}`}</p>` : ''}
      <div class="fs-actions">${l ? '<button class="nv-button secondary" id="fsPrintLast">' + FPIcon('printer') + 'Relatório do último caixa</button>' : ''}<button class="nv-button secondary" id="fsHistory">Histórico de caixas</button><button type="button" class="nv-button secondary" id="fsEye"></button><button class="nv-button secondary" id="fsProducts">${FPIcon('package')}Produtos</button></div></section>`;
    $('fsProducts').onclick = () => productsDialog(); setupEye(box);
    $('fsOpen').onsubmit = async e => {
      e.preventDefault(); const raw = e.currentTarget.elements.opening.value; const v = raw.trim() ? parseMoney(raw) : 0;
      if (!Number.isFinite(v) || v < 0) { $('fsOpenStatus').textContent = 'Valor inválido.'; return; }
      try { await api('/store/cash/open', 'POST', { opening_cents: v }); feedback('Caixa aberto.'); loadCash(box, alive); } catch (err) { $('fsOpenStatus').textContent = err.message; }
    };
    $('fsHistory').onclick = history;
    if ($('fsPrintLast')) $('fsPrintLast').onclick = () => printReport(l.id);
  }

  async function history() {
    const rows = await api('/store/cash/sessions');
    openDialog(`${header('Histórico de caixas')}<div class="fs-table"><table><thead><tr><th>Abertura</th><th>Fechamento</th><th>Vendas</th><th>Com cliente</th><th>Entradas</th><th>Despesas</th><th>Gaveta (esperado / contado)</th><th></th></tr></thead><tbody>${rows.map(r => {
      const diff = r.counted_cash_cents != null ? r.counted_cash_cents - r.expected_cash_cents : null;
      return `<tr><td>${dmy(r.opened_at)} ${hhmm(r.opened_at)}<br><small>${esc(r.opened_by_name)}</small></td><td>${r.closed_at ? dmy(r.closed_at) + ' ' + hhmm(r.closed_at) : '<b>aberto</b>'}</td><td>${r.sales_count}</td><td>${r.sales_count ? Math.round(100 * r.linked_count / r.sales_count) + '%' : '—'}</td><td>${brl(r.sales_total_cents)}</td><td>${brl(r.expenses_total_cents)}</td><td>${r.closed_at ? `${brl(r.expected_cash_cents)} / ${r.counted_cash_cents == null ? 'não contado' : brl(r.counted_cash_cents)}${diff ? ` <b class="${diff < 0 ? 'fs-neg' : 'fs-pos'}">(${brl(diff)})</b>` : ''}` : '—'}${r.close_note ? `<br><small>${esc(r.close_note)}</small>` : ''}</td><td><button type="button" class="nv-button secondary fs-small" data-fs-print="${r.id}" aria-label="Imprimir relatório">${FPIcon('printer')}</button></td></tr>`;
    }).join('') || '<tr><td colspan="8">Nenhum caixa ainda.</td></tr>'}</tbody></table></div>`);
    document.querySelectorAll('[data-fs-print]').forEach(b => b.onclick = () => printReport(b.dataset.fsPrint));
  }

  function drawCustomerPicker() {
    const box = $('fsCustomerBox'); if (!box) return;
    if (saleCustomer?.id || saleCustomer?.anonymous) {
      const c = saleCustomer;
      box.innerHTML = `<div class="fs-picked"><div><b>${c.anonymous ? 'Venda sem cliente' : custLink(c.id, esc(c.name))}</b>${c.phone ? ' · ' + esc(c.phone) : ''} ${cbBadge(c.cashback)}${progressBar(c.loyalty)}</div><button type="button" class="nv-button secondary fs-small" id="fsChange">Trocar</button></div>`;
      $('fsChange').onclick = () => { if (addTo) exitAdd(); saleCustomer = null; cbWanted = false; drawCustomerPicker(); $('fsOrderBox').innerHTML = ''; if (isPet()) { svcPet = null; drawService(); } $('fsSale')?.dispatchEvent(new Event('input')); };
      drawCashbackBox(); return;
    }
    if (saleCustomer?.isNew) {
      box.innerHTML = `<div class="fs-row"><input id="fsNewName" placeholder="Nome do cliente" maxlength="120"><input id="fsNewPhone" placeholder="WhatsApp (85 9…)" inputmode="tel" maxlength="30"></div><button type="button" class="nv-button secondary fs-small" id="fsBack">Buscar cliente cadastrado</button>`;
      $('fsBack').onclick = () => { saleCustomer = null; drawCustomerPicker(); }; $('fsNewName').focus(); return;
    }
    box.innerHTML = `<input id="fsSearch" type="search" placeholder="${isPet() ? 'Buscar por nome do cliente, do pet ou WhatsApp' : 'Buscar por nome ou WhatsApp'}" aria-label="Buscar cliente"><div id="fsResults" class="fs-results"></div>
      <div class="fs-row fs-small-row"><button type="button" class="nv-button secondary fs-small" id="fsNew">+ Cliente novo</button><button type="button" class="nv-button secondary fs-small" id="fsAnon">Não quis se identificar</button></div>`;
    let timer;
    $('fsSearch').oninput = e => { clearTimeout(timer); timer = setTimeout(async () => {
      const term = e.target.value.trim(); const out = $('fsResults'); if (!out) return;
      if (term.length < 2) { out.innerHTML = ''; return; }
      try {
        const rows = await api('/store/sales/customers?q=' + encodeURIComponent(term));
        out.innerHTML = rows.map(r => r.pet ? `<button type="button" data-fs-pick="${r.id}" data-fs-pick-pet="${r.pet.id}">${FPIcon('paw')} <b>${esc(r.pet.name)}</b>${r.pet.breed ? ` <small>${esc(r.pet.breed)}</small>` : ''} · tutor <b>${esc(r.name)}</b> <small>${esc(r.phone || 'sem telefone')}</small> ${cbBadge(r.cashback)}</button>`
          : `<button type="button" data-fs-pick="${r.id}"><b>${esc(r.name)}</b> <small>${esc(r.phone || 'sem telefone')}</small> ${cbBadge(r.cashback)}${progressBar(r.loyalty)}</button>`).join('') || '<p class="nv-help">Nenhum cliente encontrado. Use "+ Cliente novo".</p>';
        out.querySelectorAll('[data-fs-pick]').forEach(b => b.onclick = () => pick(b.dataset.fsPick, b.dataset.fsPickPet));
      } catch (err) { out.textContent = err.message; }
    }, 220); };
    $('fsNew').onclick = () => { const term = $('fsSearch').value.trim(); saleCustomer = { isNew: true }; drawCustomerPicker(); if (/\d{4,}/.test(term)) $('fsNewPhone').value = term; else $('fsNewName').value = term; };
    $('fsAnon').onclick = () => { saleCustomer = { anonymous: true }; drawCustomerPicker(); };
  }
  async function pick(id, petId) {
    const c = await api('/store/sales/customers/' + id); saleCustomer = c; cbWanted = false; drawCustomerPicker();
    if (isPet()) {
      svcPet = null; if (svc.model && !svcCart.length) svc.model = '';
      // Achou pelo nome do pet: já deixa o pet escolhido e abre os serviços.
      if (petId) { const pet = (await customerPets()).find(p => p.id === petId); if (pet) { svcPet = pet; svc.model = pet.name; adoptPet(); setMode('service'); } }
      drawService();
    } $('fsSale')?.dispatchEvent(new Event('input'));
    const box = $('fsOrderBox');
    box.innerHTML = c.orders.length ? `<label class="nv-field">É pagamento de um pedido de serviço? (opcional)<select id="fsOrder"><option value="">Não, venda avulsa</option>${c.orders.map(o => `<option value="${o.id}">Pedido ${esc(o.order_number || '')} · ${esc(o.details?.model || o.details?.brand || o.process || '')} · ${o.status === 'completed' ? 'finalizado' : 'em andamento'} · ${dmy(o.created_at)}</option>`).join('')}</select><small>Pedido de serviço já conta no cartão quando é finalizado; a venda dele não conta de novo.</small></label>` : '';
  }

  // ---------------- Pagamento dividido ----------------
  // "Dividir": o operador digita o valor de cada forma, menos a última, que fica com o que falta.
  // A parte em dinheiro é a que conta para troco e para a gaveta.
  let splitRows = [{ method: 'cash', amount: '' }, { method: 'pix' }];
  const isSplit = () => $('fsSale')?.elements.method.value === 'split';
  function splitParts() {
    const t = payable(), head = splitRows.slice(0, -1).map(r => ({ method: r.method, amount_cents: parseMoney(r.amount) }));
    const used = head.reduce((a, p) => a + (Number.isFinite(p.amount_cents) ? p.amount_cents : 0), 0);
    return [...head, { method: splitRows[splitRows.length - 1].method, amount_cents: Number.isFinite(t) ? t - used : NaN }];
  }
  const cashPart = () => isSplit() ? Math.max(0, splitParts().find(p => p.method === 'cash')?.amount_cents || 0) : 0;
  function splitError(parts) {
    if (new Set(parts.map(p => p.method)).size !== parts.length) return 'Cada forma de pagamento só pode aparecer uma vez.';
    if (parts.slice(0, -1).some(p => !Number.isFinite(p.amount_cents) || p.amount_cents <= 0)) return 'Informe o valor de cada forma de pagamento.';
    const last = parts[parts.length - 1];
    if (!Number.isFinite(last.amount_cents)) return 'Informe o valor da venda.';
    if (last.amount_cents <= 0) return 'Os valores digitados já cobrem o total: tire uma forma ou diminua os valores.';
    return '';
  }
  function drawSplit() {
    const box = $('fsSplit'); if (!box) return;
    if (!isSplit()) { box.hidden = true; return; }
    box.hidden = false;
    const parts = splitParts(), lastI = splitRows.length - 1;
    const shape = splitRows.map(r => r.method).join(',');
    if (box.dataset.shape !== shape) {
      const opts = sel => Object.entries(METHODS).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${v}</option>`).join('');
      box.innerHTML = splitRows.map((r, i) => `<div class="fs-split-row"><select data-split-m="${i}" aria-label="Forma ${i + 1}">${opts(r.method)}</select>
          ${i < lastI ? `<input data-split-v="${i}" inputmode="decimal" placeholder="0,00" value="${esc(r.amount || '')}" aria-label="Valor em ${METHODS[r.method]}">` : `<span class="fs-split-rest" id="fsSplitRest" aria-live="polite"></span>`}
          ${splitRows.length > 2 ? `<button type="button" class="fs-cart-del" data-split-del="${i}" aria-label="Tirar esta forma">${FPIcon('x')}</button>` : ''}</div>`).join('')
        + (splitRows.length < 5 ? '<button type="button" class="fs-link" id="fsSplitAdd">+ outra forma</button>' : '') + '<small class="nv-help">A última forma fica com o que falta.</small>';
      box.dataset.shape = shape;
      const again = () => { box.dataset.shape = ''; $('fsSale').dispatchEvent(new Event('input')); };
      box.querySelectorAll('[data-split-m]').forEach(sl => sl.onchange = e => { e.stopPropagation(); splitRows[+sl.dataset.splitM].method = sl.value; again(); });
      box.querySelectorAll('[data-split-v]').forEach(inp => inp.oninput = () => { splitRows[+inp.dataset.splitV].amount = inp.value; });
      box.querySelectorAll('[data-split-del]').forEach(b => b.onclick = () => { splitRows.splice(+b.dataset.splitDel, 1); again(); });
      const add = $('fsSplitAdd'); if (add) add.onclick = () => { const used = new Set(splitRows.map(r => r.method)); const m = Object.keys(METHODS).find(k => !used.has(k)) || 'other'; splitRows.splice(splitRows.length - 1, 0, { method: m, amount: '' }); again(); box.querySelector(`[data-split-v="${splitRows.length - 2}"]`)?.focus(); };
    }
    const rest = $('fsSplitRest'), last = parts[lastI];
    if (rest) rest.innerHTML = !Number.isFinite(last.amount_cents) ? 'informe o valor da venda' : last.amount_cents > 0 ? `<b>${brl(last.amount_cents)}</b> <small>(o que falta)</small>` : `<span class="fs-neg">passou ${brl(-last.amount_cents)} do total</span>`;
  }

  // ---------------- Cashback na venda ----------------
  // Cliente com saldo: o operador pergunta se quer usar. Marcado, abate até o limite por compra
  // e o cliente paga só a diferença. O que sobrar continua acumulado.
  let cbWanted = false;
  // Troco no cashback: o cliente deixa o troco da venda em dinheiro como saldo (só com cliente identificado).
  let changeToCb = false;
  const changeCbAllowed = () => cbOn() && !!(saleCustomer?.id || saleCustomer?.isNew);
  const cbBalance = () => cbOn() && saleCustomer?.id ? saleCustomer.cashback?.balance_cents || 0 : 0;
  const cbUse = () => { const t = currentTotal(); return cbWanted && Number.isFinite(t) && t > 0 ? cbAllowed(t, cbBalance()) : 0; };
  const payable = () => { const t = currentTotal(); return Number.isFinite(t) ? t - cbUse() : t; };
  function drawCashbackBox() {
    const box = $('fsCbBox'); if (!box) return;
    const off = cbOffToday() ? `<p class="nv-help fs-cb-off">${FPIcon('wallet')} Hoje (${WEEKDAYS[todayDow()]}) as compras não geram cashback.</p>` : '';
    const bal = cbBalance(); if (!bal) { if (box.dataset.html !== off) { box.innerHTML = off; box.dataset.html = off; } return; }
    const cb = saleCustomer.cashback, t = currentTotal(), can = Number.isFinite(t) && t > 0 ? cbAllowed(t, bal) : 0, use = cbUse();
    const when = cb.next_expires_on ? `${cb.next_expiring_cents < bal ? brl(cb.next_expiring_cents) + ' vence em' : 'Vale até'} ${ymdShort(cb.next_expires_on)}` : '';
    const html = `<div class="fs-cb"><div><b class="fs-cb-title">${FPIcon('wallet')}Cashback disponível: ${brl(bal)}</b><small>${when}</small></div>
      <label class="fs-check"><input type="checkbox" id="fsCbUse" ${cbWanted ? 'checked' : ''} ${can ? '' : 'disabled'}> ${can ? `Usar cashback nesta venda: <b>− ${brl(can)}</b>` : 'Informe o valor da venda para usar o cashback'}</label>
      ${off}${use ? `<div class="fs-cb-pay">A pagar: <b>${brl(t - use)}</b> <small>(${brl(t)} − ${brl(use)} de cashback${bal - use > 0 ? ` · fica ${brl(bal - use)} de saldo` : ''})</small></div>` : can && can < bal ? `<small class="nv-help">Limite: até ${config.cashback_max_use_percent}% do valor da compra.</small>` : ''}</div>`;
    if (box.dataset.html === html) return; // evita redesenhar (e perder o foco) a cada tecla
    box.dataset.html = html; box.innerHTML = html;
    const cbx = $('fsCbUse'); if (cbx) cbx.onchange = () => { cbWanted = cbx.checked; $('fsSale')?.dispatchEvent(new Event('input')); };
  }

  // ---------------- Itens frequentes ----------------
  // Botões acima do valor: cada toque soma o preço no valor e escreve o item na descrição
  // ("2x Película, Capa"). Sem preço cadastrado, só entra na descrição.
  // Cada item tem quantidade e preço editáveis ("10x Xerox" a R$ 0,20 = R$ 2,00). O valor da venda é a
  // soma das linhas e vai ao servidor como itens, para o comprovante listar cada um com o valor cobrado.
  // Um valor já digitado antes do primeiro item vira a linha "Valor avulso".
  let lastAuto = '';
  const toInput = c => c > 0 ? (c / 100).toFixed(2).replace('.', ',') : '';
  const cartText = () => quickCart.map(x => (x.qty > 1 ? x.qty + 'x ' : '') + x.label).join(', ');
  const cartSum = () => quickCart.reduce((t, x) => t + (x.unit ?? 0) * x.qty, 0);
  function applyCart() {
    const f = $('fsSale'); if (!f) return;
    const desc = f.elements.description.value.trim(), text = cartText();
    // Descrição: reescreve enquanto for o texto automático; se o operador escreveu algo, não mexe.
    if (!desc || desc === lastAuto) f.elements.description.value = text;
    lastAuto = text;
    const tot = $('fsCartTotal'); if (tot) tot.textContent = brl(cartSum());
    drawSaleTotals(); syncTotal();
  }
  // Produtos (leitor) e itens frequentes juntos na mesma venda: o valor é a soma dos dois, menos o desconto.
  const saleGross = () => cartGross() + cartSum();
  // Desconto da venda (valor livre em R$, ou em %): vale para a venda toda (produtos, itens, valor avulso e serviços).
  // Nunca zera a venda: no máximo, sobra R$ 0,01. Alê Pet's, 05/12/2026.
  // Desconto igual ou maior que a venda não vale (avisa no campo e não deixa registrar).
  const saleDisc = () => { const g = grossAll(), d = discountCents(g); return g > 0 && d < g ? d : 0; };
  const discProblem = () => {
    if (!String(cartDiscount || '').trim()) return '';
    const g = grossAll(), d = discountCents(g);
    if (!d) return 'Desconto inválido: digite em reais (ex.: 5,00) ou em % (ex.: 10%).';
    if (g && d >= g) return 'O desconto não pode ser igual ou maior que o valor da venda.';
    return '';
  };
  // Campo de desconto (acima do pagamento): aparece quando há algo na venda; operador novato não dá desconto.
  function drawDisc() {
    const box = $('fsDiscBox'), out = $('fsDiscOut'), di = $('fsDiscount'); if (!box) return;
    if (di && document.activeElement !== di && di.value !== cartDiscount) di.value = cartDiscount;
    paintTotal();
    const g = grossAll(), d = saleDisc(), err = g ? discProblem() : '';
    box.hidden = basic() || !!addTo || (!g && !cartDiscount);
    out.innerHTML = err ? `<span class="fs-neg">${esc(err)}</span>` : d ? `<span class="fs-neg">− ${brl(d)}</span> · total <b>${brl(g - d)}</b>` : '';
  }
  function syncTotal() {
    const f = $('fsSale'); if (!f) return;
    paintTotal();
    f.dispatchEvent(new Event('input'));
  }
  // Campo "Valor" e totais embaixo dos produtos (sem disparar eventos: chamado também a cada tecla no desconto).
  function paintTotal() {
    const f = $('fsSale'); if (!f) return;
    const input = f.elements.total, label = $('fsTotalLabel');
    drawSaleTotals();
    if (cart.length || quickCart.length) {
      // Só produtos/itens: o valor já sai com o desconto. Com serviço junto, mostra os produtos sem desconto (o resumo da venda mostra o desconto).
      const disc = svcInSale() ? 0 : saleDisc(), total = saleGross() - disc;
      input.value = toInput(total); input.readOnly = true; input.dataset.auto = '1';
      if (label) label.textContent = cart.length && quickCart.length ? `Valor (produtos + itens${disc ? ' − desconto' : ''})` : cart.length ? (disc ? 'Valor (produtos − desconto)' : 'Valor (soma dos produtos)') : (disc ? 'Valor (itens − desconto)' : 'Valor (soma dos itens)');
    } else if (input.dataset.auto === '1') { input.value = ''; input.readOnly = false; input.dataset.auto = ''; if (label) label.textContent = 'Valor'; }
  }
  // Linhas de total abaixo dos produtos: com itens frequentes junto, mostra a parte de cada um e o total da venda.
  function drawSaleTotals() {
    const box = $('fsSaleTotals'), qbox = $('fsSaleQ'); if (!box) return;
    if (!cart.length) { box.innerHTML = ''; if (qbox) qbox.innerHTML = ''; return; }
    const q = cartSum(), disc = svcInSale() ? 0 : saleDisc(), gross = saleGross();
    if (qbox) qbox.innerHTML = q ? `<div class="fs-pcart-total fs-sub"><span>+ Itens frequentes</span><b>${brl(q)}</b></div>` : '';
    box.innerHTML = q || disc ? `<div class="fs-pcart-total"><span>Total da venda${disc ? ' com desconto' : ''}</span><b>${brl(gross - disc)}</b></div>` : '';
  }
  async function loadQuick(force) {
    if (quickItems && !force) return quickItems;
    try { quickItems = await api('/store/sales/quick-items'); } catch { quickItems = quickItems || []; }
    return quickItems;
  }
  function cartRow(x) {
    const changed = x.price_cents != null && x.unit != null && x.unit !== x.price_cents;
    return `<div class="fs-cart-row" data-cart-id="${x.id}"><span class="fs-cart-name">${esc(x.label)}<span class="fs-unit-wrap">R$ <input class="fs-unit${x.unit == null ? ' fs-need' : ''}"${basic() && x.price_cents != null ? ' readonly' : ''} inputmode="decimal" value="${x.unit != null ? centsText(x.unit) : ''}" placeholder="preço" aria-label="Preço de cada ${esc(x.label)}"> cada${changed ? ` <s>${brl(x.price_cents)}</s>` : ''}</span></span>
      <span class="fs-qq"><button type="button" data-q="-1" aria-label="Diminuir ${esc(x.label)}">−</button><input class="fs-qn" type="number" inputmode="numeric" min="1" max="9999" value="${x.qty}" aria-label="Quantidade de ${esc(x.label)}"><button type="button" data-q="1" aria-label="Aumentar ${esc(x.label)}">+</button></span>
      <b class="fs-cart-sub">${x.unit != null ? brl(x.unit * x.qty) : '—'}</b><button type="button" class="fs-cart-del" data-del aria-label="Tirar ${esc(x.label)}">${FPIcon('x')}</button></div>`;
  }
  async function drawQuick() {
    const box = $('fsQuick'); if (!box) return;
    const items = await loadQuick(); if (!box.isConnected) return;
    const chips = items.map(i => `<button type="button" class="fs-chip" data-fs-quick="${i.id}"><b>${esc(i.label)}</b>${i.price_cents != null ? `<small>${brl(i.price_cents)}</small>` : ''}</button>`).join('');
    const quickSummary = quickCart.length ? `<div class="fs-cart">${quickCart.map(cartRow).join('')}<div class="fs-cart-foot"><span>Itens: <b id="fsCartTotal">${brl(cartSum())}</b></span><button type="button" class="nv-button secondary fs-small" id="fsQuickClear">Limpar itens</button></div></div>` : '';
    box.innerHTML = `<div class="fs-quick-head"><span>Itens frequentes</span><button type="button" class="fs-link" id="fsQuickManage">${items.length ? FPIcon('edit') + ' Editar' : '+ Cadastrar item frequente'}</button></div>
      ${items.length ? `<div class="fs-chips">${chips}</div>` : '<p class="nv-help fs-quick-empty">Cadastre os itens que você mais vende (xerox, película, capa…) para lançar com um toque.</p>'}${quickSummary}`;
    box.querySelectorAll('[data-fs-quick]').forEach(b => b.onclick = () => addQuick(items.find(i => i.id === b.dataset.fsQuick)));
    $('fsQuickManage').onclick = manageQuick;
    box.querySelectorAll('[data-cart-id]').forEach(row => {
      const x = quickCart.find(c => c.id === row.dataset.cartId), input = row.querySelector('.fs-qn'), unit = row.querySelector('.fs-unit');
      const sub = () => { row.querySelector('.fs-cart-sub').textContent = x.unit != null ? brl(x.unit * x.qty) : '—'; };
      const set = qty => { x.qty = Math.max(1, Math.min(9999, Math.round(qty) || 1)); input.value = x.qty; sub(); applyCart(); };
      unit.oninput = () => { const v = parseMoney(unit.value); x.unit = unit.value.trim() && Number.isFinite(v) && v >= 0 ? v : null; unit.classList.toggle('fs-need', x.unit == null); sub(); applyCart(); };
      unit.onblur = () => drawQuick();
      row.querySelectorAll('[data-q]').forEach(b => b.onclick = () => set(x.qty + Number(b.dataset.q)));
      input.oninput = () => { if (input.value !== '') set(Number(input.value)); };
      input.onblur = () => { input.value = x.qty; };
      row.querySelector('[data-del]').onclick = () => { quickCart = quickCart.filter(c => c !== x); applyCart(); drawQuick(); };
    });
    if ($('fsQuickClear')) $('fsQuickClear').onclick = () => { quickCart = []; applyCart(); drawQuick(); };
  }
  function addQuick(item) {
    const f = $('fsSale'); if (!item || !f) return;
    if (!quickCart.length && !cart.length) { const cur = parseMoney(f.elements.total.value); lastAuto = ''; if (Number.isFinite(cur) && cur > 0 && f.elements.total.dataset.auto !== '1') quickCart.push({ id: 'avulso', label: 'Valor avulso', price_cents: null, unit: cur, qty: 1 }); }
    const hit = quickCart.find(x => x.id === item.id);
    if (hit) hit.qty++; else quickCart.push({ id: item.id, label: item.label, price_cents: item.price_cents, unit: item.price_cents, qty: 1 });
    applyCart();
    // Item novo: já deixa selecionado para digitar a quantidade (ex.: 10 cópias), ou o preço se não tem preço fixo.
    drawQuick().then(() => { if (hit) return; const row = document.querySelector(`[data-cart-id="${item.id}"]`); const i = row && (item.price_cents == null ? row.querySelector('.fs-unit') : row.querySelector('.fs-qn')); if (i) { i.focus(); i.select(); } });
  }
  async function manageQuick() {
    const items = await loadQuick(true);
    const f = $('fsSale'), suggestLabel = f && !quickCart.length ? f.elements.description.value.trim().slice(0, 60) : '';
    const suggestPrice = f && suggestLabel ? f.elements.total.value.trim() : '';
    openDialog(`${header('Itens frequentes')}<p class="nv-help">Aparecem como botões em "Nova venda". Toque no item para somar o preço e preencher a descrição.</p>
      <form id="fsQuickForm" class="fs-row" autocomplete="off"><label class="nv-field fs-grow">Item<input name="label" maxlength="60" required placeholder="Ex.: Película 3D" value="${esc(suggestLabel)}"></label>
      <label class="nv-field">Preço (opcional)<input name="price" inputmode="decimal" placeholder="0,00" value="${esc(suggestPrice)}"></label><button class="nv-button">Cadastrar</button></form><p role="status" class="nv-help" id="fsQuickStatus"></p>
      <div class="nv-list">${items.map(i => `<div class="fs-sale"><div><b>${esc(i.label)}</b><br><small>${i.price_cents != null ? brl(i.price_cents) : 'sem preço fixo'}</small></div><div class="fs-sale-end"><button type="button" class="nv-button secondary fs-small" data-fs-quick-del="${i.id}">Excluir</button></div></div>`).join('') || '<p class="nv-help">Nenhum item cadastrado ainda.</p>'}</div>`);
    $('fsQuickForm').onsubmit = async e => {
      e.preventDefault(); const form = e.currentTarget, st = $('fsQuickStatus');
      const label = form.elements.label.value.trim(), raw = form.elements.price.value.trim();
      const price = raw ? parseMoney(raw) : null;
      if (!label) { st.textContent = 'Informe o nome do item.'; return; }
      if (raw && (!Number.isFinite(price) || price < 0)) { st.textContent = 'Preço inválido.'; return; }
      try { await api('/store/sales/quick-items', 'POST', { label, price_cents: price }); await manageQuick(); drawQuick(); $('fsQuickStatus').textContent = `"${label}" cadastrado.`; }
      catch (err) { st.textContent = err.message; }
    };
    document.querySelectorAll('[data-fs-quick-del]').forEach(b => b.onclick = async () => {
      const item = items.find(i => i.id === b.dataset.fsQuickDel); if (!confirm(`Excluir "${item?.label}" dos itens frequentes?`)) return;
      try { await api('/store/sales/quick-items/' + b.dataset.fsQuickDel, 'DELETE'); quickCart = quickCart.filter(x => x.id !== b.dataset.fsQuickDel); applyCart(); await manageQuick(); drawQuick(); }
      catch (err) { $('fsQuickStatus').textContent = err.message; }
    });
  }

  // ---------------- Vendedor ----------------
  // Logins ativos da loja (cadastrados na central). Fica selecionado quem fez a última venda.
  let lastSellerId = null;
  async function loadSellers() {
    const sel = $('fsSeller'); if (!sel) return;
    let d; try { d = await api('/store/sales/sellers'); } catch { sel.innerHTML = '<option value="">—</option>'; return; }
    if (!sel.isConnected) return;
    const pick = [lastSellerId, d.last_seller_id, d.me].find(id => id && d.sellers.some(x => x.id === id)) || '';
    sel.innerHTML = d.sellers.map(x => `<option value="${x.id}"${x.id === pick ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    sel.closest('.fs-seller').hidden = d.sellers.length < 2; // loja com um login só: não precisa escolher (fica no canto do topo do caixa)
    sel.onchange = () => { lastSellerId = sel.value; };
  }

  async function submitSale(e, box, alive, later = false) {
    e.preventDefault(); const f = e.currentTarget, status = $('fsSaleStatus'), btn = later ? $('fsLaterBtn') : $('fsSaleBtn');
    // Serviço em edição: entra na venda se estiver completo; se começou a preencher e falta algo, avisa.
    if (svcFilled() && svcProblem()) { status.textContent = (svcCart.length || productPart() ? 'Serviço em edição: ' : '') + svcProblem(); return; }
    const services = [...svcCart, ...(pendingSvc() ? [svc] : [])], service = services.length > 0, onlyService = service && !productPart();
    if (!addTo) { const dp = discProblem(); if (dp) { status.textContent = dp; $('fsDiscount')?.focus(); return; } }
    const total = currentTotal();
    const badSvc = svcCart.find(x => !Number.isFinite(svcPrice(x)));
    if (badSvc) { status.textContent = `Informe o preço de "${badSvc.name.trim()}".`; return; }
    if (!Number.isFinite(total) || total <= 0) { status.textContent = saleMode === 'service' && !service ? 'Informe o serviço e o preço de venda.' : 'Informe o valor da venda.'; return; }
    const split = !later && isSplit(), parts = split ? splitParts() : null;
    if (split) { const err = splitError(parts); if (err) { status.textContent = err; return; } }
    const cashDue = later ? 0 : split ? cashPart() : f.elements.method.value === 'cash' ? payable() : 0;
    const received = cashDue > 0 && f.elements.received.value.trim() ? parseMoney(f.elements.received.value) : null;
    if (received != null && (!Number.isFinite(received) || received < cashDue)) { status.textContent = split ? 'O dinheiro recebido é menor que a parte em dinheiro.' : 'O valor recebido é menor que o valor a pagar.'; return; }
    const changeCb = changeToCb && !later && received != null && received > cashDue && changeCbAllowed() ? received - cashDue : 0;
    if (changeCb > 50000) { status.textContent = 'Troco no cashback é até R$ 500,00.'; return; }
    // Com produtos, o servidor calcula o total pelos preços cadastrados.
    // Produtos e itens frequentes vão juntos como itens; descrição automática fica para o servidor montar com todos.
    const desc = f.elements.description.value.trim();
    const typed = !cart.length && !quickCart.length ? productPart() : 0;
    const prodItems = () => [...cart.map(i => ({ product_id: i.id, quantity: i.quantity, ...(i.variant ? { variant_name: i.variant } : {}), ...(unitOf(i) !== i.price_cents ? { unit_price_cents: unitOf(i) } : {}) })),
      ...quickCart.map(x => ({ name: x.label, quantity: x.qty, unit_price_cents: x.unit })), ...(typed ? [{ name: 'Valor avulso', quantity: 1, unit_price_cents: typed }] : [])];
    const notes = [cart.length && desc === lastAuto || quickCart.length && desc === lastAuto ? '' : desc, ...services.map(x => String(x.note || '').trim())].filter(Boolean).join(' · ').slice(0, 300);
    const body = service ? { items: [...prodItems(), ...services.flatMap(svcItems)], ...(saleDisc() ? { discount_cents: saleDisc() } : {}), payment_method: f.elements.method.value, description: notes }
      : cart.length || quickCart.length
      ? { items: [...cart.map(i => ({ product_id: i.id, quantity: i.quantity, ...(i.variant ? { variant_name: i.variant } : {}), ...(unitOf(i) !== i.price_cents ? { unit_price_cents: unitOf(i) } : {}) })),
          ...quickCart.map(x => ({ name: x.label, quantity: x.qty, unit_price_cents: x.unit }))],
          ...(saleDisc() ? { discount_cents: saleDisc() } : {}), payment_method: f.elements.method.value, description: cart.length && desc === lastAuto ? '' : desc }
        : saleDisc() ? { items: [{ name: (desc || 'Valor avulso').slice(0, 120), quantity: 1, unit_price_cents: productPart() }], discount_cents: saleDisc(), payment_method: f.elements.method.value, description: '' }
        : { total_cents: total, payment_method: f.elements.method.value, description: desc };
    const noPrice = quickCart.find(x => x.unit == null);
    if (noPrice) { status.textContent = `Informe o preço de "${noPrice.label}".`; return; }
    if (split) { delete body.payment_method; body.payments = parts; }
    const seller = $('fsSeller')?.value; if (seller) body.seller_id = seller;
    if (saleCustomer?.id) { body.customer_id = saleCustomer.id; const o = $('fsOrder')?.value; if (o) body.order_id = o; const use = cbUse(); if (use > 0 && !later) body.cashback_use_cents = use; }
    else if (saleCustomer?.anonymous) { if (later || liveWanted()) { status.textContent = later ? 'Para pagar depois, identifique o cliente.' : 'Para abrir o pedido ao vivo, identifique o cliente.'; return; } body.anonymous = true; }
    else if (saleCustomer?.isNew) { const name = $('fsNewName').value.trim(); if (name.length < 2) { status.textContent = 'Informe o nome do cliente.'; return; } body.new_customer = { name, phone: $('fsNewPhone').value.trim() }; }
    else { status.textContent = 'Escolha o cliente (ou marque "Não quis se identificar").'; return; }
    if (changeCb && (body.customer_id || body.new_customer)) body.change_to_cashback_cents = changeCb;
    // Pedido ao vivo junto (o servidor abre o pedido na mesma transação da venda).
    if (addTo && later) { delete body.payment_method; delete body.payments; delete body.cashback_use_cents; delete body.order_id; return submitAdd(body, box, alive, btn, status); }
    // Só serviço abre pedido: venda só de produtos (impressão, pilha, capa…) nunca abre, mesmo com a caixinha marcada.
    if (liveWanted() && !body.order_id && services.length) body.live_order = { process_id: $('fsLiveProc').value, details: liveDetails(services) };
    if (later) {
      delete body.payment_method; delete body.payments;
      btn.disabled = true;
      try {
        const p = await api('/store/sales/pending', 'POST', body);
        cbWanted = false; svc = {}; svcCart = []; servicesCache = null; cart = []; cartDiscount = ''; quickCart = []; if (seller) lastSellerId = seller;
        lastSale = { pending: p, live_order: p.live_order, customer: { id: p.customer_id, name: p.customer_name, phone: p.customer_phone } };
        linkAppt(p.live_order?.id || p.order_id);
        feedback(`Venda guardada em "A receber" (#${p.number}): ${brl(p.total_cents)}.` + (p.live_order ? ` Pedido ${p.live_order.order_number} aberto.` : ''));
        if (p.live_order) window.FPOrders?.share?.(p.live_order.id); modeTouched = false;
        await loadCash(box, alive);
      } catch (err) { status.textContent = err.message; } finally { if (btn.isConnected) btn.disabled = false; }
      return;
    }
    // Pix com a InfinitePay ligada: gera o QR na hora e só registra a venda quando o Pix for confirmado.
    if (config?.infinitepay && !split && body.payment_method === 'pix') {
      const done = r => saleDone(r, { service, onlyService, seller, received: null, cashDue: 0, split: false }, box, alive);
      return pixCharge(body, payable(), btn, status, done, box, alive);
    }
    btn.disabled = true;
    try { await saleDone(await api('/store/sales', 'POST', body), { service, onlyService, seller, received, cashDue, split, changeCb: body.change_to_cashback_cents || 0 }, box, alive); }
    catch (err) { status.textContent = err.message; } finally { if (btn.isConnected) btn.disabled = false; }
  }
  // Venda registrada: limpa a tela, comprovante automático e mensagem.
  async function saleDone(r, { service, onlyService, seller, received, cashDue, split, changeCb = 0 }, box, alive) {
    linkAppt(r.live_order?.id || r.sale?.order_id);
    lastSale = r; setTimeout(refreshDue, 300); modeTouched = false; if (lastSale.live_order) window.FPOrders?.share?.(lastSale.live_order.id); cbWanted = false; changeToCb = false; if (service) { svc = {}; svcCart = []; servicesCache = null; } cart = []; cartDiscount = ''; quickCart = []; if (seller) lastSellerId = seller; lastSale.change_cents = received != null ? received - cashDue - changeCb : null; if (split) splitRows = [{ method: 'cash', amount: '' }, { method: 'pix' }];
    receiptExtras.set(lastSale.sale.id, { received_cents: received, change_cents: lastSale.change_cents });
    if ($('fsAutoPrint')?.checked) printReceipt(lastSale.sale.id); feedback(`${onlyService ? 'Serviço' : 'Venda'} #${lastSale.sale.sale_number} registrad${onlyService ? 'o' : 'a'}: ${brl(lastSale.sale.total_cents)}.` + (lastSale.change_cents != null ? ` Troco: ${brl(lastSale.change_cents)}.` : '') + (changeCb ? ` ${brl(changeCb)} de troco foram para o cashback de ${lastSale.customer?.name || 'cliente'}.` : ''));
    await loadCash(box, alive);
  }

  // ---------- Pix pela InfinitePay ----------
  // Janela com o QR do link de pagamento; pergunta ao servidor a cada 2,5 s; quando o Pix é confirmado,
  // registra a venda e mostra "Pago". Fechar a janela não perde nada: a cobrança fica em "Pix pela InfinitePay".
  let pixTimer = null;
  const stopPix = () => { if (pixTimer) clearTimeout(pixTimer); pixTimer = null; };
  async function pixCharge(body, amount, btn, status, done, box, alive) {
    if (!Number.isFinite(amount) || amount < 100) { status.textContent = 'A cobrança Pix pela InfinitePay é a partir de R$ 1,00.'; return; }
    btn.disabled = true; status.textContent = 'Gerando o QR do Pix…';
    let ch;
    try { ch = await api('/store/sales/pix-charges', 'POST', { sale: body, amount_cents: amount }); status.textContent = ''; }
    catch (err) { status.textContent = err.message; return; } finally { if (btn.isConnected) btn.disabled = false; }
    const phone = saleCustomer?.phone || $('fsNewPhone')?.value?.trim() || '';
    pixWindow(ch, { qr: ch.qr, phone, done }, box, alive);
  }
  function pixWindow(ch, { qr, phone, done }, box, alive) {
    stopPix();
    const waText = `Pagamento de ${brl(ch.amount_cents)} — toque no link, copie o código Pix e pague no app do seu banco: ${ch.checkout_url}`;
    const d = openDialog(`${header('Cobrar no Pix')}
      <div class="fs-pix" data-pix="${ch.id}">
        <div class="fs-pix-amt">${brl(ch.amount_cents)}</div>
        ${qr ? `<img class="fs-pix-qr" src="${qr}" alt="QR Code do pagamento" width="260" height="260">` : ''}
        <p class="nv-help">O cliente lê o QR com a câmera do celular, toca em <b>copiar código Pix</b> e paga no app de qualquer banco.</p>
        <div class="fs-pix-link"><input readonly value="${esc(ch.checkout_url || '')}" aria-label="Link de pagamento"><button type="button" class="nv-button secondary fs-small" data-pix-copy>Copiar</button>
          <a class="nv-button fp-whats fs-small" target="_blank" rel="noopener" href="${esc(waLink(phone, waText))}">WhatsApp</a></div>
        <p class="fs-pix-state" role="status" aria-live="polite" data-pix-state><span class="fs-pix-wait"></span> Aguardando pagamento…</p>
        <div class="fs-actions"><button type="button" class="nv-button secondary" data-pix-cancel>Cancelar cobrança</button><button type="button" class="nv-button secondary" data-close-dialog>Fechar (continua aguardando)</button></div>
      </div>`);
    const state = d.querySelector('[data-pix-state]');
    d.querySelector('[data-pix-copy]').onclick = () => { const i = d.querySelector('.fs-pix-link input'); i.select(); navigator.clipboard?.writeText(i.value).catch(() => {}); };
    d.querySelector('[data-pix-cancel]').onclick = async () => {
      if (!confirm('Cancelar esta cobrança? Se o cliente já pagou, ela continua aparecendo para registrar.')) return;
      try { await api(`/store/sales/pix-charges/${ch.id}/cancel`, 'POST', {}); stopPix(); d.close(); feedback('Cobrança Pix cancelada.'); drawPixOpen(box, alive); } catch (err) { state.textContent = err.message; }
    };
    d.addEventListener('close', () => { stopPix(); drawPixOpen(box, alive); }, { once: true });
    const paid = async c => {
      stopPix();
      state.innerHTML = `<b class="fs-pos">✅ Pago — ${brl(c.paid_amount_cents || c.amount_cents)}</b> · registrando a venda…`;
      d.querySelector('.fs-pix-qr')?.classList.add('fs-pix-done'); d.querySelector('[data-pix-cancel]')?.remove(); d.querySelector('.fs-pix-link')?.remove(); const cl = d.querySelector('.fs-pix [data-close-dialog]'); if (cl) cl.textContent = 'Fechar';
      try {
        const r = await api(`/store/sales/pix-charges/${ch.id}/finish`, 'POST', {});
        state.innerHTML = `<b class="fs-pos">✅ Pago — ${brl(r.sale.total_cents)}</b> · venda #${r.sale.sale_number} registrada.`;
        await done(r);
      } catch (err) { state.innerHTML = `<b class="fs-pos">✅ Pix recebido.</b> <span class="fs-neg">${esc(err.message)}</span>`; drawPixOpen(box, alive); }
    };
    const tick = async () => {
      if (!d.open || d.querySelector('[data-pix]')?.dataset.pix !== ch.id) return stopPix();
      try { const c = await api(`/store/sales/pix-charges/${ch.id}`); if (c.status === 'paid') return paid(c); if (c.status === 'canceled') { state.textContent = 'Cobrança cancelada.'; return stopPix(); } } catch { /* tenta de novo */ }
      pixTimer = setTimeout(tick, 2500);
    };
    pixTimer = setTimeout(tick, 2500);
  }
  // Cobranças Pix em aberto (aguardando) e pagas sem venda registrada (janela fechada antes de cair).
  async function drawPixOpen(box, alive) {
    const card = $('fsPixOpen'); if (!card || !config?.infinitepay) return;
    let r; try { r = await api('/store/sales/pix-charges'); } catch { return; }
    if (!alive() || !card.isConnected) return;
    const rows = r.charges; card.hidden = !rows.length; if (!rows.length) { card.innerHTML = ''; return; }
    card.innerHTML = `<div class="nv-heading"><h2>Pix pela InfinitePay <span class="nv-pill">${rows.length}</span></h2></div>
      <div class="fs-list">${rows.map(c => `<div class="fs-sale"><div><b>${brl(c.amount_cents)}</b> · ${hhmm(c.created_at)}${c.customer_name ? ' · ' + esc(c.customer_name) : ''}<br><small>${c.status === 'paid' ? '<b class="fs-pos">Pago</b> — falta registrar a venda' : 'Aguardando pagamento'}${c.description ? ' · ' + esc(c.description) : ''}</small></div>
        <div class="fs-sale-end">${c.status === 'paid' ? `<button type="button" class="nv-button fs-small" data-pixo-finish="${c.id}">Registrar venda</button>` : `<button type="button" class="nv-button secondary fs-small" data-pixo-show="${c.id}">Mostrar QR</button>`}</div></div>`).join('')}</div>`;
    card.querySelectorAll('[data-pixo-finish]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const s = await api(`/store/sales/pix-charges/${b.dataset.pixoFinish}/finish`, 'POST', {}); lastSale = s; lastSale.change_cents = null; feedback(`Venda #${s.sale.sale_number} registrada (Pix InfinitePay): ${brl(s.sale.total_cents)}.`); await loadCash(box, alive); }
      catch (err) { feedback(err.message, true); b.disabled = false; }
    });
    card.querySelectorAll('[data-pixo-show]').forEach(b => b.onclick = () => {
      const c = rows.find(x => x.id === b.dataset.pixoShow);
      pixWindow(c, { qr: null, phone: '', done: async s => { lastSale = s; lastSale.change_cents = null; feedback(`Venda #${s.sale.sale_number} registrada (Pix InfinitePay): ${brl(s.sale.total_cents)}.`); await loadCash(box, alive); } }, box, alive);
    });
  }
  // Bloco do pedido ao vivo aberto junto: link e WhatsApp com a mensagem de pedido criado.
  function liveBlock(s) {
    const o = s.live_order; if (!o || !window.FPOrders) return '';
    const full = { ...o, customer: s.customer?.name, customer_phone: s.customer?.phone, details: o.details || {} };
    return `<div class="fs-live-done">${FPIcon('camera') || ''}<div><b>Pedido ${esc(o.order_number || '')} aberto</b> <small>· está na fila em Pedidos</small><br><input readonly value="${esc(window.FPOrders.link(full))}" aria-label="Link de acompanhamento"></div>
      <a class="nv-button fp-whats" target="_blank" rel="noopener" href="${esc(window.FPOrders.whats(full))}">${window.FPOrders.hasPhone(full) ? 'Enviar link no WhatsApp' : 'Enviar no WhatsApp'}</a></div>`;
  }
  function drawLast() {
    const box = $('fsLast'); if (!box || !lastSale) return; const s = lastSale, c = s.customer;
    if (s.pending) { box.innerHTML = `<div class="fs-last"><div><b>Guardada em "A receber" #${s.pending.number}</b> · ${brl(s.pending.total_cents)} · ${custLink(c.id, esc(c.name))}<br><small>Quando o cliente vier pagar, toque em "Receber" na lista "A receber" (no topo, à esquerda).</small></div></div>${liveBlock(s)}`; return; }
    const receiptBtn = '<button type="button" class="nv-button secondary" id="fsReceiptNow">' + FPIcon('receipt') + 'Imprimir comprovante</button>';
    const wireReceipt = () => { if ($('fsReceiptNow')) $('fsReceiptNow').onclick = () => printReceipt(s.sale.id); };
    if (!c) { box.innerHTML = `<div class="fs-last"><div><b>Venda #${s.sale.sale_number}</b> · ${brl(s.sale.total_cents)} · sem cliente${s.change_cents != null ? ` · <b>troco ${brl(s.change_cents)}</b>` : ''}</div><div class="fs-actions">${receiptBtn}</div></div>`; wireReceipt(); return; }
    const note = s.loyalty?.enabled ? (s.loyalty_counted ? 'Somou 1 compra no cartão.' : s.sale.loyalty_skip === 'weekday' ? `Não somou no cartão (${WEEKDAYS[todayDow()]} é dia sem fidelidade).` : s.sale.loyalty_skip === 'service' ? 'Não somou no cartão (nenhum serviço desta venda conta para a fidelidade).' : s.sale.order_id ? 'Pagamento de pedido: conta no cartão quando o pedido é finalizado.' : 'Abaixo do valor mínimo: não somou no cartão.') : '';
    const cb = s.cashback, cbNote = cbOn() && cb ? [cb.used_cents ? `Usou ${brl(cb.used_cents)} de cashback.` : '', cb.change_cents ? `Troco de ${brl(cb.change_cents)} foi para o saldo.` : '', cb.earned_cents ? `Ganhou ${brl(cb.earned_cents)} de cashback.` : s.sale.cashback_off_today ? `Não gerou cashback (${WEEKDAYS[todayDow()]} é dia sem cashback).` : s.sale.cashback_no_products ? 'Não gerou cashback (produto sem cashback, ex.: troca de espécie).' : 'Não gerou cashback (abaixo do valor mínimo).', `Saldo: <b>${brl(cb.balance_cents)}</b>.`].filter(Boolean).join(' ') : '';
    box.innerHTML = `<div class="fs-last"><div><b>Venda #${s.sale.sale_number}</b> · ${brl(s.sale.total_cents)}${s.change_cents != null ? ` · <b>troco ${brl(s.change_cents)}</b>` : ''} · ${custLink(c.id, esc(c.name))}${s.customer_created ? ' <small>(cadastrado agora)</small>' : ''}<br><small>${note}</small>${cbNote ? `<br><small class="fs-cb-note">${FPIcon('wallet')} ${cbNote}</small>` : ''}${progressBar(s.loyalty)}</div>
      <div class="fs-actions">${receiptBtn}${waPhone(c.phone) ? '<button type="button" class="nv-button fp-whats" id="fsSendNow">Enviar status no WhatsApp</button>' : '<small>Cliente sem WhatsApp cadastrado.</small>'}${s.loyalty?.complete ? '<button type="button" class="nv-button secondary" id="fsRedeemNow">Entregar prêmio</button>' : ''}</div></div>`;
    wireReceipt();
    if ($('fsSendNow')) $('fsSendNow').onclick = async () => { const b = $('fsSendNow'); try { await sendWhats(c.phone, statusMessage({ ...c, loyalty: s.loyalty, cashback: s.cashback }), statusRecord(c.id)); b.innerHTML = FPIcon('check') + 'Enviado'; b.disabled = true; } catch (err) { feedback(err.message, true); } };
    if ($('fsRedeemNow')) $('fsRedeemNow').onclick = async () => { try { const r = await redeem(c.id, c.name); if (r) { lastSale = { ...s, loyalty: r.loyalty }; drawLast(); } } catch (err) { feedback(err.message, true); } };
    if (s.live_order) box.insertAdjacentHTML('beforeend', liveBlock(s));
  }

  // ---------------- Pedido ao vivo junto com a venda ----------------
  // Abre o pedido (acompanhamento com câmera) do atendimento na mesma hora da venda. Lembra a escolha neste computador.
  const LIVE_KEY = 'fp_sale_live_order';
  let processesCache = null;
  const liveWanted = () => !!$('fsLiveOn')?.checked && !!$('fsLiveProc')?.value && !$('fsOrder')?.value;
  function liveDetails(services) {
    const names = services.map(x => String(x.name || '').trim()).filter(Boolean).join(' + ').slice(0, 300);
    const petName = svcPet?.name || services.map(x => String(x.model || '').trim()).find(Boolean) || '';
    if (isPet()) return { item_type: 'pet', pet_name: petName.slice(0, 80), species: svcPet?.species || '', breed: svcPet?.breed || '', size: svcPet?.size || '', service: names };
    const model = services.map(x => String(x.model || '').trim()).find(Boolean) || '';
    return { model: model.slice(0, 120), service: names };
  }
  async function drawLiveBox() {
    const box = $('fsLiveBox'); if (!box) return;
    if (!processesCache) { try { processesCache = await api('/processes'); } catch { processesCache = []; } }
    if (!box.isConnected) return;
    if (!processesCache.length) { box.innerHTML = ''; return; }
    // Pet shop: a escolha fica lembrada no computador. Outras lojas: começa desmarcada a cada venda
    // (aparelho que fica na loja vira OS em Serviços do dia; venda no balcão não abre pedido).
    let on = false, proc = ''; try { const saved = JSON.parse(localStorage.getItem(LIVE_KEY) || '{}'); on = !!saved.on && isPet(); proc = saved.proc || ''; } catch { /* sem preferência */ }
    if (!processesCache.some(p => p.id === proc)) proc = processesCache[0].id;
    box.innerHTML = `<div class="fs-live"><label class="fs-check"><input type="checkbox" id="fsLiveOn" ${on ? 'checked' : ''}> ${FPIcon('camera') || ''} Abrir pedido ao vivo deste atendimento <small class="nv-help">${isPet() ? 'o cliente acompanha pelo link' : 'só para serviço; o cliente acompanha pelo link'}</small></label>
      <select id="fsLiveProc" aria-label="Processo do pedido"${processesCache.length > 1 ? '' : ' hidden'}>${processesCache.map(p => `<option value="${p.id}" ${p.id === proc ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>`;
    const save = () => { try { localStorage.setItem(LIVE_KEY, JSON.stringify({ on: $('fsLiveOn').checked, proc: $('fsLiveProc').value })); } catch { /* só nesta tela */ } };
    $('fsLiveOn').onchange = save; $('fsLiveProc').onchange = save;
  }

  // ---------------- A receber ----------------
  // Vendas guardadas para pagar depois: uma por uma, "Receber" registra a venda no caixa aberto.
  const ago = d => { const m = Math.max(0, Math.round((Date.now() - new Date(d)) / 60000)); return m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)} h` : `há ${Math.floor(m / 1440)} dia${m >= 2880 ? 's' : ''}`; };
  const ORDER_STATUS = { queued: 'na fila', live: 'em atendimento', paused: 'pausado', completed: 'pronto' };
  // Nome do item no "A receber"; fora do pet shop, com o aparelho (OS 7 · Troca de tela · iPhone 11).
  const pendItemName = i => (i.service || i.name || 'Produto') + (i.service && i.device_model && !isPet() ? ' · ' + i.device_model : '');
  const pendingItems = p => (p.payload?.items || []).map(pendItemName).join(' + ') || p.description || 'Valor avulso';
  async function drawPending(box, alive) {
    const card = $('fsPending'); if (!card) return;
    let rows; try { rows = await api('/store/sales/pending'); } catch { return; }
    if (!alive() || !card.isConnected) return;
    card.hidden = !rows.length; if (!rows.length) { card.innerHTML = ''; return; }
    const sum = rows.reduce((a, x) => a + x.total_cents, 0);
    card.innerHTML = `<div class="nv-heading"><h2>A receber <span class="nv-pill">${rows.length}</span></h2><b>${brl(sum)}</b></div>
      <div class="nv-list">${rows.map(p => `<div class="fs-sale fs-pend" data-pend="${p.id}"><div><b>#${p.number}</b> · ${custLink(p.customer_id, esc(p.customer_name))}${p.pet_name ? ' · ' + FPIcon('paw') + esc(p.pet_name) : ''}
        <br><span class="fs-pend-items">${(p.payload?.items || []).length > 1 ? p.payload.items.map((it, n) => `<span class="fs-pend-item">${esc(pendItemName(it))}${it.unit_price_cents != null ? ' ' + brl(it.unit_price_cents * (it.quantity || 1)) : ''}<button type="button" class="fs-full-only" data-pend-rm="${p.id}" data-pend-rm-i="${n}" aria-label="Tirar ${esc(it.service || it.name || 'item')} desta venda" title="Tirar este item">${FPIcon('x')}</button></span>`).join('') : `<small>${esc(pendingItems(p))}</small>`}</span><br><small>${ago(p.created_at)}${p.seller_name ? ' · ' + esc(p.seller_name) : ''}${p.order_number ? ` · pedido ${esc(p.order_number)} <span class="fs-tag${p.order_status === 'completed' ? ' fs-tag-ok' : ''}">${ORDER_STATUS[p.order_status] || ''}</span>` : ''}</small></div>
        <div class="fs-sale-end"><b>${brl(p.total_cents)}</b><button type="button" class="nv-button fs-small" data-pend-pay="${p.id}">Receber</button>${p.order_id ? '' : `<button type="button" class="nv-button secondary fs-small" data-pend-open="${p.id}" title="Abrir o pedido para iniciar o serviço (um por pet)">${FPIcon('camera') || ''} Abrir pedido</button>`}<button type="button" class="nv-button secondary fs-small" data-pend-add="${p.id}" title="Incluir serviços ou produtos nesta venda">+ Incluir</button>${(p.payload?.items || []).some(it => it.service) ? `<button type="button" class="nv-button secondary fs-small" data-pend-edit="${p.id}" title="Corrigir custo, fornecedor ou garantia do serviço">Editar</button>` : ''}<button type="button" class="fs-link fs-full-only" data-pend-cancel="${p.id}">Cancelar</button></div></div>`).join('')}</div>`;
    card.querySelectorAll('[data-pend-pay]').forEach(b => b.onclick = () => payPending(rows.find(x => x.id === b.dataset.pendPay), box, alive));
    card.querySelectorAll('[data-pend-add]').forEach(b => b.onclick = () => startAdd(rows.find(x => x.id === b.dataset.pendAdd)));
    card.querySelectorAll('[data-pend-edit]').forEach(b => b.onclick = () => editPending(rows.find(x => x.id === b.dataset.pendEdit), box, alive));
    card.querySelectorAll('[data-pend-open]').forEach(b => b.onclick = () => openPendingOrder(rows.find(x => x.id === b.dataset.pendOpen), b, box, alive));
    card.querySelectorAll('[data-pend-rm]').forEach(b => b.onclick = async () => {
      const p = rows.find(x => x.id === b.dataset.pendRm), it = p.payload.items[Number(b.dataset.pendRmI)];
      if (!confirm(`Tirar "${it.service || it.name || 'item'}" da venda a receber #${p.number} (${p.customer_name})?`)) return;
      try { const r = await api(`/store/sales/pending/${p.id}/remove-item`, 'POST', { index: Number(b.dataset.pendRmI) }); feedback(`"${r.removed}" tirado. A receber #${r.number} agora: ${brl(r.total_cents)}.`); drawPending(box, alive); } catch (err) { feedback(err.message, true); }
    });
    card.querySelectorAll('[data-pend-cancel]').forEach(b => b.onclick = async () => {
      const p = rows.find(x => x.id === b.dataset.pendCancel);
      const reason = prompt(`Cancelar a venda a receber #${p.number} (${p.customer_name}, ${brl(p.total_cents)})? Motivo:`); if (!reason || reason.trim().length < 3) return;
      try { await api(`/store/sales/pending/${p.id}/cancel`, 'POST', { reason: reason.trim() }); feedback('Venda a receber cancelada.'); drawPending(box, alive); } catch (err) { feedback(err.message, true); }
    });
  }
  // "Editar" no A receber: corrige custo (peça), fornecedor e garantia de cada serviço antes de receber.
  // O custo vai para a venda ao receber (relatório de lucro); custo vazio = usa o da peça escolhida, se houver.
  function editPending(p, box, alive) {
    const svcs = (p.payload?.items || []).map((it, idx) => ({ it, idx })).filter(x => x.it.service);
    openDialog(`${header(`Editar #${p.number}`)}
      <p><b>${esc(p.customer_name)}</b><br><small>${esc(pendingItems(p))}</small></p>
      <form id="fsPendEditForm" autocomplete="off">${svcs.map(({ it, idx }) => `<fieldset class="fs-pend-edit" data-idx="${idx}"><legend>${esc(pendItemName(it))} · ${brl((it.unit_price_cents ?? 0) * (it.quantity || 1))}</legend>
        <div class="fs-row"><label class="nv-field fs-grow">Custo da peça<input name="cost" inputmode="decimal" placeholder="0,00" value="${it.cost_cents != null ? centsText(it.cost_cents) : ''}"></label>
          <label class="nv-field fs-grow">Fornecedor<input name="supplier" maxlength="80" value="${esc(it.supplier || '')}"></label>
          <label class="nv-field">Garantia (dias)<input name="warranty" inputmode="numeric" value="${it.warranty_days != null ? it.warranty_days : ''}"></label></div></fieldset>`).join('')}
        <p class="nv-help">Custo zero: digite 0. Deixe vazio se ainda não sabe.</p>
        <button class="nv-button fs-wide">Salvar</button><p class="nv-help" role="status" id="fsPendEditStatus"></p></form>`);
    const f = $('fsPendEditForm'), st = $('fsPendEditStatus');
    f.onsubmit = async e => {
      e.preventDefault();
      const changes = [];
      for (const fs of f.querySelectorAll('.fs-pend-edit')) {
        const it = p.payload.items[Number(fs.dataset.idx)], body = {};
        const c = fs.querySelector('[name=cost]').value.trim(), cost = c ? parseMoney(c) : null;
        if (c && !(Number.isFinite(cost) && cost >= 0)) { st.textContent = 'Custo inválido em ' + it.service + '.'; return; }
        if (cost !== (it.cost_cents ?? null)) body.cost_cents = cost;
        const sup = fs.querySelector('[name=supplier]').value.trim(); if (sup !== (it.supplier || '')) body.supplier = sup;
        const w = fs.querySelector('[name=warranty]').value.trim(), wd = w ? Number(w) : null;
        if (w && !(Number.isInteger(wd) && wd >= 0 && wd <= 3650)) { st.textContent = 'Garantia inválida em ' + it.service + ' (dias).'; return; }
        if (wd !== (it.warranty_days ?? null)) body.warranty_days = wd;
        if (Object.keys(body).length) changes.push([fs.dataset.idx, body]);
      }
      if (!changes.length) { $('editorDialog').close(); return; }
      const btn = f.querySelector('button.nv-button'); btn.disabled = true;
      try {
        for (const [idx, body] of changes) await api(`/store/sales/pending/${p.id}/items/${idx}`, 'PATCH', body);
        $('editorDialog').close(); feedback(`A receber #${p.number} atualizado.`); drawPending(box, alive);
      } catch (err) { st.textContent = err.message; btn.disabled = false; }
    };
  }
  // "+ Incluir": o caixa passa a montar itens para a venda a receber escolhida (mesmo cliente e pet).
  // Ao confirmar, os itens entram nela e o total é refeito; nada é cobrado agora.
  async function startAdd(p) {
    addTo = p; cart = []; quickCart = []; svc = {}; svcCart = []; cartDiscount = ''; applyCart();
    try { await pick(p.customer_id); } catch (err) { addTo = null; feedback(err.message, true); return; }
    if (isPet()) {
      // Pet da venda (pelo pedido ao vivo ou pelo item); com um pet só na ficha, ele já vem escolhido.
      const name = (p.pet_name || (p.payload?.items || []).map(i => i.device_model).find(Boolean) || '').trim().toLowerCase();
      const pet = name && (await customerPets().catch(() => [])).find(x => x.name.trim().toLowerCase() === name);
      if (pet) { svcPet = pet; svc.model = pet.name; adoptPet(); }
      setMode('service'); drawService();
    }
    drawAddMode(); $('fsSale')?.dispatchEvent(new Event('input'));
    $('fsAddBanner')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function exitAdd() { addTo = null; drawAddMode(); }
  function drawAddMode() {
    const b = $('fsAddBanner'); if (!b) return; const on = !!addTo;
    b.hidden = !on; $('fsNewSaleTitle').textContent = on ? `Incluir na venda a receber #${addTo.number}` : 'Nova venda';
    if (on) {
      b.innerHTML = `<div><b>${esc(addTo.customer_name)}</b>${addTo.pet_name ? ' · ' + esc(addTo.pet_name) : ''} · hoje ${brl(addTo.total_cents)}<br><small>Escolha os serviços ou produtos que faltaram e toque em "Incluir na venda". Nada é cobrado agora.</small></div><button type="button" class="nv-button secondary fs-small" id="fsAddCancel">Sair sem incluir</button>`;
      $('fsAddCancel').onclick = () => { exitAdd(); saleCustomer = null; cart = []; quickCart = []; svc = {}; svcCart = []; svcPet = null; applyCart(); drawCustomerPicker(); $('fsOrderBox').innerHTML = ''; drawService(); $('fsSale')?.dispatchEvent(new Event('input')); };
    }
    document.querySelector('.fs-newsale')?.classList.toggle('fs-adding', on);
    const later = $('fsLaterBtn'); if (later) later.innerHTML = on ? `${FPIcon('plus') || '+'} Incluir na venda a receber #${addTo.number}` : `${FPIcon('inbox')} Pagar depois <small>(fica em "A receber")</small>`;
  }
  async function submitAdd(body, box, alive, btn, status) {
    if (saleCustomer?.id !== addTo.customer_id) { status.textContent = 'Cliente diferente da venda a receber. Toque em "Sair sem incluir".'; return; }
    if (body.discount_cents) { status.textContent = 'Desconto não entra aqui: tire o desconto e dê na hora de receber.'; return; }
    const items = body.items || [{ name: (body.description || 'Valor avulso').slice(0, 120), quantity: 1, unit_price_cents: body.total_cents }];
    btn.disabled = true;
    try {
      const r = await api(`/store/sales/pending/${addTo.id}/add-items`, 'POST', { items, ...(body.items && body.description ? { description: body.description } : {}) });
      cbWanted = false; svc = {}; svcCart = []; servicesCache = null; cart = []; cartDiscount = ''; quickCart = []; addTo = null; lastSale = null; modeTouched = false;
      feedback(`${items.length > 1 ? `${items.length} itens incluídos` : 'Item incluído'} na venda a receber #${r.number}. Total agora: ${brl(r.total_cents)}.`);
      await loadCash(box, alive);
    } catch (err) { status.textContent = err.message; } finally { if (btn.isConnected) btn.disabled = false; }
  }
  // Venda guardada sem pedido: abre o(s) pedido(s) para a equipe iniciar o serviço (um por pet).
  async function openPendingOrder(p, btn, box, alive) {
    if (!processesCache) { try { processesCache = await api('/processes'); } catch { processesCache = []; } }
    if (!processesCache.length) { feedback('Cadastre um processo de atendimento antes de abrir o pedido.', true); return; }
    let proc = ''; try { proc = JSON.parse(localStorage.getItem(LIVE_KEY) || '{}').proc || ''; } catch { /* sem preferência */ }
    if (!processesCache.some(x => x.id === proc)) proc = processesCache[0].id;
    btn.disabled = true;
    try {
      const r = await api(`/store/sales/pending/${p.id}/open-order`, 'POST', { process_id: proc });
      feedback(r.orders.length > 1 ? `Pedidos ${r.orders.map(o => o.order_number + (o.pet_name ? ' (' + o.pet_name + ')' : '')).join(' e ')} abertos. Inicie pela lista de pedidos.` : `Pedido ${r.orders[0].order_number} aberto. Inicie pela lista de pedidos.`);
      window.FPOrders?.share?.(r.orders.map(o => o.id)); drawPending(box, alive);
    } catch (err) { feedback(err.message, true); } finally { if (btn.isConnected) btn.disabled = false; }
  }
  function payPending(p, box, alive) {
    // Desconto na hora de receber: valor livre em R$ ou em %, sobre o total guardado (Alê Pet's, 05/12/2026).
    const bal = cbOn() ? p.cashback?.balance_cents || 0 : 0;
    let payDisc = '';
    const discOf = () => { const t = payDisc.trim(); if (!t) return 0; const v = t.endsWith('%') ? Math.round(p.total_cents * (parseFloat(t.replace(',', '.')) || 0) / 100) : parseMoney(t); return Number.isFinite(v) && v > 0 ? v : NaN; };
    const discOk = () => { const d = discOf(); return Number.isFinite(d) && d < p.total_cents ? d : 0; };
    const discErr = () => !payDisc.trim() ? '' : !Number.isFinite(discOf()) ? 'Desconto inválido: digite em reais (ex.: 5,00) ou em % (ex.: 10%).' : discOf() >= p.total_cents ? 'O desconto não pode ser igual ou maior que o total.' : '';
    const canCb = () => bal ? cbAllowed(p.total_cents - discOk(), bal) : 0;
    const can = bal ? cbAllowed(p.total_cents, bal) : 0;
    openDialog(`${header(`Receber #${p.number}`)}
      <p><b>${esc(p.customer_name)}</b>${p.pet_name ? ' · ' + esc(p.pet_name) : ''}<br><small>${esc(pendingItems(p))}</small></p>
      <form id="fsPayForm" autocomplete="off"><div class="fs-pcart-total"><span>Total</span><b id="fsPayTotal">${brl(p.total_cents)}</b></div>
        ${basic() ? '' : `<div class="fs-disc fs-disc-sale"><label>Desconto <input name="disc" inputmode="decimal" placeholder="0,00 ou 10%" autocomplete="off"></label><span data-pay-disc aria-live="polite"></span></div>`}
        ${can ? `<label class="fs-check"><input type="checkbox" name="cb"> ${FPIcon('wallet')} Usar cashback: <b data-pay-cb>− ${brl(can)}</b> <small>(saldo ${brl(bal)})</small></label>` : ''}
        <fieldset class="fs-methods"><legend>Pagamento</legend>${Object.entries(METHODS).map(([k, v], i) => `<label><input type="radio" name="method" value="${k}" ${i === 1 ? 'checked' : ''}><span>${v}</span></label>`).join('')}<label><input type="radio" name="method" value="split"><span>Dividir</span></label></fieldset>
        <div class="fs-row" data-pay-split hidden><label class="nv-field"><select name="m1">${Object.entries(METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><label class="nv-field fs-grow">Valor<input name="a1" inputmode="decimal" placeholder="0,00"></label>
          <label class="nv-field"><select name="m2">${Object.entries(METHODS).map(([k, v], i) => `<option value="${k}" ${i === 1 ? 'selected' : ''}>${v}</option>`).join('')}</select></label><span class="fs-split-rest" data-pay-rest></span></div>
        <div class="fs-row" data-pay-cash hidden><label class="nv-field">Valor recebido<input name="received" inputmode="decimal" placeholder="0,00"></label><div class="fs-change-out" data-pay-change></div></div>
        <label class="fs-check"><input type="checkbox" name="print" ${autoPrint() ? 'checked' : ''}> Imprimir comprovante</label>
        <button class="nv-button fs-wide">Confirmar recebimento</button><p class="nv-help" role="status" id="fsPayStatus"></p></form>`);
    const f = $('fsPayForm'), st = $('fsPayStatus');
    const due = () => p.total_cents - discOk() - (f.elements.cb?.checked ? canCb() : 0);
    const upd = () => {
      if (f.elements.disc) payDisc = f.elements.disc.value;
      const m = f.elements.method.value, d = due(), dc = discOk(), err = discErr();
      $('fsPayTotal').innerHTML = dc ? `<s style="font-weight:400;font-size:.75em;color:var(--nv-muted)">${brl(p.total_cents)}</s> ${brl(d)}` : brl(d);
      const dOut = f.querySelector('[data-pay-disc]'); if (dOut) dOut.innerHTML = err ? `<span class="fs-neg">${esc(err)}</span>` : dc ? `<span class="fs-neg">− ${brl(dc)}</span>` : '';
      const cbOut = f.querySelector('[data-pay-cb]'); if (cbOut) cbOut.textContent = '− ' + brl(canCb());
      f.querySelector('[data-pay-split]').hidden = m !== 'split'; f.querySelector('[data-pay-cash]').hidden = !(m === 'cash' || (m === 'split' && (f.elements.m1.value === 'cash' || f.elements.m2.value === 'cash')));
      const a1 = parseMoney(f.elements.a1.value); f.querySelector('[data-pay-rest]').textContent = m === 'split' && Number.isFinite(a1) ? 'resto: ' + brl(d - a1) : '';
      const cashDue = m === 'cash' ? d : m === 'split' ? (f.elements.m1.value === 'cash' ? a1 : f.elements.m2.value === 'cash' ? d - a1 : 0) : 0, r = parseMoney(f.elements.received.value);
      f.querySelector('[data-pay-change]').innerHTML = Number.isFinite(r) && Number.isFinite(cashDue) && r >= cashDue ? `Troco: <b>${brl(r - cashDue)}</b>` : '';
    };
    f.oninput = f.onchange = upd; upd();
    if (f.elements.disc) f.elements.disc.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }; // Enter no desconto não confirma o recebimento
    f.onsubmit = async e => {
      e.preventDefault(); const m = f.elements.method.value, d = due(), body = {};
      if (discErr()) { st.textContent = discErr(); f.elements.disc?.focus(); return; }
      if (discOk()) body.discount_cents = discOk();
      if (f.elements.cb?.checked && canCb()) body.cashback_use_cents = canCb();
      if (m === 'split') {
        const a1 = parseMoney(f.elements.a1.value);
        if (!(a1 > 0 && a1 < d)) { st.textContent = 'Informe o valor da primeira forma (menor que o total).'; return; }
        if (f.elements.m1.value === f.elements.m2.value) { st.textContent = 'Escolha duas formas diferentes.'; return; }
        body.payments = [{ method: f.elements.m1.value, amount_cents: a1 }, { method: f.elements.m2.value, amount_cents: d - a1 }];
      } else body.payment_method = m;
      const btn = f.querySelector('button.nv-button'); btn.disabled = true;
      try {
        const r = await api(`/store/sales/pending/${p.id}/pay`, 'POST', body);
        $('editorDialog').close(); lastSale = r;
        if (f.elements.print.checked) printReceipt(r.sale.id);
        feedback(`Recebido: venda #${r.sale.sale_number} de ${brl(r.sale.total_cents)} (${esc(p.customer_name)}).`);
        await loadCash(box, alive);
      } catch (err) { st.textContent = err.message; btn.disabled = false; }
    };
  }

  // ---------------- Serviço (troca de tela, bateria, conserto…) ----------------
  // "Produto" é a venda de balcão (leitor, itens frequentes, valor). "Serviço" registra o que foi feito no
  // aparelho: preço cobrado, custo, fornecedor, aparelho e garantia. Peça do estoque é opcional: preenche
  // aparelho, fornecedor e custo, e a venda baixa uma unidade dela.
  // Produtos e serviços somam na MESMA venda: o botão Produto/Serviço só troca o painel de lançamento.
  // svcCart = serviços já postos na venda; o serviço em edição (svc) entra junto ao registrar, se estiver completo.
  // Pet shop começa em Serviço (a atendente lançava banho como produto); a escolha vale até registrar a venda.
  let modeTouched = false; const defaultMode = () => isPet() ? 'service' : 'product';
  let saleMode = 'product', svc = {}, servicesCache = null, serviceItems = null, svcCart = [];
  // Pet shop: pet do atendimento (da ficha do cliente) e preço pelas variáveis do serviço cadastrado.
  // Preço = base + (valor da raça, se a raça do pet estiver na lista; senão acréscimo do porte) + acréscimo da pelagem.
  let svcPet = null, svcFilter = '';
  const petsCache = new Map();
  const isPet = () => window.__fpNiche === 'pet';
  // Exemplos do serviço por nicho da loja (pet shop não vê "troca de tela").
  const SVC_EX = {
    electronics: { list: 'Troca de tela, troca de bateria', one: 'troca de tela', note: 'tela original; cliente busca amanhã', all: 'troca de tela, bateria…' },
    pet: { list: 'Banho de cheiro, tosa higiênica', one: 'banho de cheiro', note: 'cliente busca às 17h; pet agitado', all: 'banho, tosa, hidratação…' },
    carwash: { list: 'Lavagem completa, higienização interna', one: 'lavagem completa', note: 'cliente busca às 17h', all: 'lavagem, polimento…' },
    automotive: { list: 'Troca de óleo, alinhamento', one: 'troca de óleo', note: 'cliente busca amanhã', all: 'troca de óleo, revisão…' }
  };
  const svcEx = k => (SVC_EX[window.__fpNiche] || SVC_EX.electronics)[k];
  const normName = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const SIZE_ALIAS = { mini: 'micro', toy: 'micro' };
  const sameName = (a, b) => { const x = normName(a), y = normName(b); return !!x && (x === y || (SIZE_ALIAS[x] || x) === (SIZE_ALIAS[y] || y)); };
  function petPrice(item, pet) {
    if (item.price_cents == null) return null;
    const r = item.price_rules || {}, parts = [{ label: 'base', cents: item.price_cents }];
    if (pet) {
      const find = (list, v) => (list || []).find(x => sameName(x.name, v));
      const breed = find(r.breed, pet.breed), size = breed ? null : find(r.size, pet.size), coat = find(r.coat, pet.coat);
      if (breed) parts.push({ label: breed.name, cents: breed.cents });
      if (size) parts.push({ label: 'porte ' + size.name, cents: size.cents });
      if (coat) parts.push({ label: 'pelo ' + coat.name, cents: coat.cents });
    }
    return { cents: parts.reduce((a, x) => a + x.cents, 0), parts };
  }
  const hasRules = i => ['size', 'coat', 'breed'].some(k => (i.price_rules?.[k] || []).length);
  const petLabel = p => [p.name, p.breed, p.size, p.coat && p.coat !== 'Curto' ? 'pelo ' + p.coat : ''].filter(Boolean).join(' · ');
  async function customerPets() {
    const id = saleCustomer?.id; if (!id) return [];
    if (!petsCache.has(id)) petsCache.set(id, await api('/customers/' + id + '/pets').catch(() => []));
    return petsCache.get(id);
  }
  // Recalcula o preço do serviço escolhido no botão quando muda o pet (se o preço não foi mexido à mão).
  function repriceSvc() {
    if (!svc.catalog_id || !svc.autoPrice) return;
    const item = (serviceItems || []).find(i => i.id === svc.catalog_id); if (!item) return;
    const pp = petPrice(item, svcPet); if (!pp) return;
    svc.price = centsText(pp.cents); svc.calc = pp.parts.length > 1 ? pp.parts.map(x => (x.label === 'base' ? 'Base ' : x.label + ' ') + brl(x.cents)).join(' + ') + ' = ' + brl(pp.cents) : '';
  }
  // Pet shop: preço de um item do catálogo para um pet (texto da conta incluído).
  function petItem(i, pet) {
    const pp = petPrice(i, pet);
    return { name: i.name, catalog_id: i.id, model: pet?.name || '', petId: pet?.id || null, price: pp ? centsText(pp.cents) : '', autoPrice: !!pp,
      cost: i.cost_cents != null ? centsText(i.cost_cents) : '', calc: pp && pp.parts.length > 1 ? pp.parts.map(x => (x.label === 'base' ? 'base ' : x.label + ' ') + brl(x.cents)).join(' + ') : '' };
  }
  // Itens já na venda sem pet (escolhidos antes do cliente/pet) passam a ser do pet escolhido, com o preço dele.
  function adoptPet() {
    if (!svcPet) return;
    svcCart.forEach((x, n) => { if (x.catalog_id && !x.petId && !String(x.model || '').trim()) { const i = (serviceItems || []).find(c => c.id === x.catalog_id); if (i) svcCart[n] = x.autoPrice ? petItem(i, svcPet) : { ...x, model: svcPet.name, petId: svcPet.id }; } });
  }
  async function drawPetPicker() {
    const box = $('fsSvcPetBox'); if (!box) return;
    if (!saleCustomer?.id) { box.innerHTML = '<p class="nv-help">Escolha o cliente acima para puxar o pet e o preço pelo porte, pelagem e raça.</p>'; return; }
    const pets = await customerPets(); if (!box.isConnected) return;
    if (svcPet && !pets.some(p => p.id === svcPet.id)) svcPet = null;
    if (!svcPet && pets.length === 1) { svcPet = pets[0]; if (!String(svc.model || '').trim()) svc.model = svcPet.name; repriceSvc(); adoptPet(); drawService(); $('fsSale')?.dispatchEvent(new Event('input')); return; }
    box.innerHTML = pets.length ? `<div class="fs-chips">${pets.map(p => `<button type="button" class="fs-chip${svcPet?.id === p.id ? ' fs-chip-on' : ''}" aria-pressed="${svcPet?.id === p.id}" data-fs-pet="${p.id}"><b>${esc(p.name)}</b><small>${esc([p.breed, p.size, p.coat && p.coat !== 'Curto' ? 'pelo ' + p.coat : ''].filter(Boolean).join(' · ') || 'sem raça/porte na ficha')}</small></button>`).join('')}</div>`
      : '<p class="nv-help">Este cliente não tem animal na ficha. Digite o nome do pet abaixo (o preço fica o base).</p>';
    box.querySelectorAll('[data-fs-pet]').forEach(b => b.onclick = () => {
      svcPet = pets.find(p => p.id === b.dataset.fsPet) || null; svc.model = svcPet?.name || ''; repriceSvc(); adoptPet();
      drawService(); $('fsSale')?.dispatchEvent(new Event('input'));
    });
  }
  const WARRANTY = [['', 'Sem garantia'], ['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['180', '6 meses'], ['365', '1 ano']];
  const PART_NAMES = ['Tela', 'Bateria', 'Conector de carga', 'Tampa traseira', 'Vidro da câmera', 'Câmera', 'Alto-falante', 'Microfone', 'Flex', 'Botão'];
  const svcFilled = () => String(svc.name || '').trim().length > 0;
  const svcPrice = x => { const raw = String(x.price || '').trim(), v = parseMoney(raw); return raw && Number.isFinite(v) && v >= 0 ? v : NaN; };
  // Erro do serviço em edição (vazio = pode entrar na venda).
  const svcProblem = () => serviceError() || (Number.isFinite(svcPrice(svc)) ? '' : 'Informe o preço de venda do serviço.');
  const pendingSvc = () => svcFilled() && !svcProblem() ? svc : null;
  const svcInSale = () => svcCart.length > 0 || !!pendingSvc();
  const svcCartSum = () => svcCart.reduce((a, x) => a + svcPrice(x), 0);
  // Parte de produtos: produtos do leitor + itens frequentes ou o valor digitado (sem o desconto, que vale para a venda toda).
  function productPart() {
    const f = $('fsSale'); if (!f) return 0;
    if (cart.length || quickCart.length) return saleGross();
    const v = parseMoney(f.elements.total.value); return Number.isFinite(v) && v > 0 ? v : 0;
  }
  // Soma de tudo antes do desconto (produtos + serviços); o total da venda é isso menos o desconto.
  function grossAll() {
    if (!$('fsSale')) return 0;
    const p = pendingSvc(), t = productPart() + svcCartSum() + (p ? svcPrice(p) : 0);
    return Number.isFinite(t) && t > 0 ? t : 0;
  }
  function currentTotal() {
    const t = grossAll() - saleDisc();
    return t > 0 ? t : NaN;
  }
  // Resumo da venda quando há serviço junto: cada serviço (com tirar), a parte de produtos e o total.
  function drawMix() {
    const box = $('fsMix'); if (!box) return;
    const prod = productPart(), p = pendingSvc(), n = svcCart.length + (p ? 1 : 0);
    const btn = $('fsSaleBtn'); if (btn) btn.textContent = n && !prod ? (n > 1 ? 'Registrar serviços' : 'Registrar serviço') : 'Registrar venda';
    if (!svcCart.length && !(p && prod)) { if (box.dataset.html) { box.innerHTML = ''; box.dataset.html = ''; } return; }
    const priceCell = (x, i) => isPet() && i != null ? `<input class="fs-mix-price" inputmode="decimal" data-fs-svc-price="${i}" value="${esc(x.price || '')}" placeholder="preço" aria-label="Preço de ${esc(x.name.trim())}">` : `<b>${brl(svcPrice(x))}</b>`;
    const line = (x, i) => `<div class="fs-mix-row">${FPIcon('wrench')}<span class="fs-grow">${esc(x.name.trim())}${x.model ? ` <small>· ${esc(x.model.trim())}</small>` : ''}${isPet() && x.calc ? `<br><small class="fs-mix-calc">${esc(x.calc)}</small>` : ''}${x.gift ? ` <small>· brinde: ${esc(x.gift.product.name)}${x.gift.variant ? ' ' + esc(x.gift.variant) : ''}</small>` : ''}${i == null ? ' <small class="fs-var">(em edição)</small>' : ''}</span>${priceCell(x, i)}${i == null ? '' : `<button type="button" class="fs-cart-del" data-fs-svc-del="${i}" aria-label="Tirar ${esc(x.name.trim())} da venda">${FPIcon('x')}</button>`}</div>`;
    const html = `<div class="fs-mix"><div class="fs-mix-head">Itens desta venda</div>
      ${prod ? `<div class="fs-mix-row">${FPIcon('cart')}<span class="fs-grow">${cart.length || quickCart.length ? 'Produtos e itens' : 'Valor avulso'}${saleMode === 'service' ? ' <button type="button" class="fs-link" data-fs-mode-go="product">ver</button>' : ''}</span><b>${brl(prod)}</b></div>` : ''}
      ${svcCart.map((x, i) => line(x, i)).join('')}${p ? line(p, null) : ''}
      ${saleDisc() ? `<div class="fs-mix-row fs-mix-disc"><span class="fs-grow">Desconto</span><b class="fs-neg">− ${brl(saleDisc())}</b></div>` : ''}
      <div class="fs-pcart-total"><span>Total da venda</span><b>${brl(currentTotal() || 0)}</b></div></div>`;
    if (box.dataset.html === html) return;
    // Redesenha sem perder o campo de preço que está sendo digitado.
    const act = document.activeElement, focusAt = act?.dataset?.fsSvcPrice, caret = focusAt != null ? act.selectionStart : null;
    box.dataset.html = html; box.innerHTML = html;
    if (focusAt != null) { const n = box.querySelector(`[data-fs-svc-price="${focusAt}"]`); if (n) { n.focus(); try { n.setSelectionRange(caret, caret); } catch {} } }
    box.querySelectorAll('[data-fs-svc-del]').forEach(b => b.onclick = () => { svcCart.splice(Number(b.dataset.fsSvcDel), 1); drawServiceChips(); $('fsSale')?.dispatchEvent(new Event('input')); });
    box.querySelectorAll('[data-fs-svc-price]').forEach(inp => inp.oninput = e => { e.stopPropagation(); const x = svcCart[Number(inp.dataset.fsSvcPrice)]; if (!x) return; x.price = inp.value; x.autoPrice = false; x.calc = ''; $('fsSale')?.dispatchEvent(new Event('input')); });
    box.querySelectorAll('[data-fs-mode-go]').forEach(b => b.onclick = () => { modeTouched = true; setMode(b.dataset.fsModeGo, true); });
  }
  function setMode(mode, focus) {
    saleMode = mode === 'service' ? 'service' : 'product';
    document.querySelectorAll('[data-fs-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fsMode === saleMode)));
    document.querySelectorAll('#fsSale [data-only]').forEach(n => { n.hidden = n.dataset.only !== saleMode; });
    if ($('fsSaleStatus')) $('fsSaleStatus').textContent = '';
    $('fsSale')?.dispatchEvent(new Event('input'));
    if (focus) (saleMode === 'service' ? $('fsSvcName') : $('fsScan'))?.focus();
  }
  // Campo com sugestões dos nomes já usados (os mais usados primeiro). O que não existe fica salvo ao registrar.
  function suggestField(input, path, onPick) {
    const list = document.createElement('div'); list.className = 'fs-results fs-drop'; input.after(list);
    let timer, rows = [];
    const close = () => { list.innerHTML = ''; };
    const load = async () => {
      const t = input.value.trim();
      try { rows = await api(path + '?q=' + encodeURIComponent(t)); } catch { return; }
      if (!list.isConnected || document.activeElement !== input) return;
      const exact = rows.some(r => r.name.toLowerCase() === t.toLowerCase());
      list.innerHTML = rows.slice(0, 8).map((r, n) => `<button type="button" data-n="${n}">${esc(r.name)}${r.uses ? ` <small>${r.uses}×</small>` : ''}</button>`).join('')
        + (t && !exact ? `<p class="nv-help">Novo: "${esc(t)}" fica salvo para as próximas vezes.</p>` : '');
      list.querySelectorAll('[data-n]').forEach(b => b.onmousedown = e => { e.preventDefault(); input.value = rows[b.dataset.n].name; close(); onPick?.(rows[b.dataset.n]); });
    };
    input.addEventListener('focus', load);
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 150); });
    input.addEventListener('blur', () => setTimeout(close, 150));
    input.addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && list.innerHTML) { e.preventDefault(); close(); } });
  }
  // Serviços pré-cadastrados: um toque preenche o serviço, o preço (do cadastro ou o último cobrado) e o custo.
  async function loadServiceItems(force) {
    if (serviceItems && !force) return serviceItems;
    try { serviceItems = await api('/store/sales/service-items'); } catch { serviceItems = serviceItems || []; }
    return serviceItems;
  }
  async function drawServiceChips() {
    const box = $('fsSvcQuick'); if (!box) return;
    const [items, history] = await Promise.all([loadServiceItems(), servicesCache ? servicesCache : api('/store/sales/services').then(r => (servicesCache = r)).catch(() => [])]);
    if (!box.isConnected) return;
    const last = name => history.find(h => h.name.toLowerCase() === name.toLowerCase())?.last_price_cents ?? null;
    const priceOf = i => (isPet() && i.price_cents != null ? petPrice(i, svcPet).cents : null) ?? i.price_cents ?? last(i.name);
    const current = String(svc.name || '').trim().toLowerCase();
    // Pet shop: o botão põe o serviço direto na venda (para o pet escolhido); tocar de novo tira.
    const inCart = i => svcCart.findIndex(x => x.catalog_id === i.id && (x.petId || null) === (svcPet?.id || null));
    const on = i => isPet() ? inCart(i) >= 0 : i.name.toLowerCase() === current;
    const chip = i => { const p = priceOf(i); return `<button type="button" class="fs-chip${on(i) ? ' fs-chip-on' : ''}" data-fs-svc="${i.id}" aria-pressed="${on(i)}"><b>${isPet() && on(i) ? '✓ ' : ''}${esc(i.name)}</b><small>${p != null ? brl(p) + (i.price_cents == null ? ' (último)' : '') : 'definir preço'}</small></button>`; };
    const many = items.length > 14, f = normName(svcFilter), shown = f ? items.filter(i => normName(i.name).includes(f)) : items;
    const main = shown.filter(i => !i.addon), extra = shown.filter(i => i.addon);
    const group = (title, list) => list.length ? (extra.length && main.length ? `<div class="fs-chip-group">${title}</div>` : '') + `<div class="fs-chips">${list.map(chip).join('')}</div>` : '';
    box.innerHTML = `<div class="fs-quick-head"><span>Serviços${isPet() && svcPet ? ` <small class="nv-help">preços para ${esc(svcPet.name)}</small>` : ''}</span><button type="button" class="fs-link" id="fsSvcManage">${items.length ? FPIcon('edit') + ' Editar' : '+ Cadastrar serviço'}</button></div>
      ${many ? `<input type="search" id="fsSvcFilter" class="fs-svc-filter" placeholder="Filtrar serviços (ex.: banho, tosa, hidratação)" value="${esc(svcFilter)}" aria-label="Filtrar serviços">` : ''}
      ${items.length ? (group('Principais', main) + group('Adicionais', extra) || '<p class="nv-help">Nenhum serviço com esse nome.</p>') : '<p class="nv-help fs-quick-empty">Cadastre os serviços que a loja faz (' + svcEx('all') + ') para lançar com um toque.</p>'}`;
    if ($('fsSvcFilter')) $('fsSvcFilter').oninput = e => { svcFilter = e.target.value; const pos = e.target.selectionStart; drawServiceChips().then(() => { const n = $('fsSvcFilter'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }); };
    box.querySelectorAll('[data-fs-svc]').forEach(b => b.onclick = () => {
      const i = items.find(x => x.id === b.dataset.fsSvc); if (!i) return;
      if (isPet()) {
        const at = inCart(i);
        if (at >= 0) svcCart.splice(at, 1); else svcCart.push(petItem(i, svcPet));
        drawServiceChips(); $('fsSale')?.dispatchEvent(new Event('input'));
        if (at < 0 && i.price_cents == null) setTimeout(() => $('fsMix')?.querySelector(`[data-fs-svc-price="${svcCart.length - 1}"]`)?.focus(), 0);
        return;
      }
      const p = priceOf(i);
      svc.name = i.name; svc.catalog_id = i.id; svc.calc = '';
      // Tela posta pelo aparelho, mas o serviço é outro (conector, bateria…): a tela sai.
      if (svc.part && svc.partAuto && !fp(i.name).includes(fp(svc.part.name).split(' ')[0])) { svc.part = null; svc.partAuto = false; svc.cost = ''; if (svc.priceFromPart) { svc.price = ''; svc.priceFromPart = false; } }
      // Peça já escolhida com preço próprio (tela do modelo): o preço dela continua valendo.
      if (!(svc.part?.price_cents > 0 && svc.priceFromPart)) { svc.price = p != null ? centsText(p) : ''; svc.autoPrice = p != null; svc.priceFromPart = false; }
      if (isPet()) { if (svcPet && !String(svc.model || '').trim()) svc.model = svcPet.name; repriceSvc(); }
      // Custo: o da peça escolhida vale mais; sem peça, usa o custo cadastrado no serviço.
      if (!svc.part) svc.cost = i.cost_cents != null ? centsText(i.cost_cents) : (svc.cost || '');
      drawService(); $('fsSale')?.dispatchEvent(new Event('input'));
      if (p == null) { $('fsSvcPrice')?.focus(); }
    });
    $('fsSvcManage').onclick = manageServices;
  }
  // Variáveis de preço no cadastro do serviço (pet shop): porte e pelagem com campos fixos; raças uma por linha.
  const SIZES = ['Micro', 'Pequeno', 'Médio', 'Grande', 'Gigante'], COATS = ['Médio', 'Longo'];
  const ruleOf = (list, n) => (list || []).find(x => sameName(x.name, n));
  const rulesSummary = i => { const r = i.price_rules || {}, out = [];
    if (r.size?.length) out.push('porte ' + r.size.map(x => x.name + ' +' + centsText(x.cents)).join(', '));
    if (r.coat?.length) out.push('pelo ' + r.coat.map(x => x.name + ' +' + centsText(x.cents)).join(', '));
    if (r.breed?.length) out.push(r.breed.length + (r.breed.length > 1 ? ' raças' : ' raça'));
    return out.join(' · '); };
  function varsEditor(ed) {
    const r = ed?.price_rules || {}, val = (list, n) => { const x = ruleOf(list, n); return x ? centsText(x.cents) : ''; };
    const extraSizes = (r.size || []).filter(x => !SIZES.some(n => sameName(n, x.name))), extraCoats = (r.coat || []).filter(x => !COATS.some(n => sameName(n, x.name)));
    return `<label class="fs-check"><input type="checkbox" name="addon" ${ed?.addon ? 'checked' : ''}> Serviço adicional (tosa higiênica, hidratação, corte de unhas…) <small class="nv-help">entra na comissão de adicionais</small></label>
      <details class="fs-vars"${ed && hasRules(ed) ? ' open' : ''}><summary>Variáveis de preço: porte, pelagem e raça</summary>
        <p class="nv-help">Preço cobrado = preço base + acréscimo do porte + acréscimo da pelagem. Se a raça do pet estiver na lista de raças, vale o valor da raça no lugar do porte. Deixe em branco o que não muda o preço.</p>
        <div class="fs-vars-row"><span>Porte (acréscimo)</span>${SIZES.map(n => `<label class="nv-field">${n}<input name="size_${normName(n)}" data-size="${n}" inputmode="decimal" placeholder="0,00" value="${val(r.size, n)}"></label>`).join('')}</div>
        <div class="fs-vars-row"><span>Pelagem (acréscimo)</span>${COATS.map(n => `<label class="nv-field">${n}<input name="coat_${normName(n)}" data-coat="${n}" inputmode="decimal" placeholder="0,00" value="${val(r.coat, n)}"></label>`).join('')}</div>
        ${extraSizes.length || extraCoats.length ? `<p class="nv-help">Também cadastrado: ${esc([...extraSizes, ...extraCoats].map(x => x.name + ' +' + centsText(x.cents)).join(', '))} (fica como está).</p>` : ''}
        <label class="nv-field">Raças com valor próprio <small class="nv-help">uma por linha, ex.: Golden Retriever = 80,00</small><textarea name="breeds" rows="5" placeholder="Golden Retriever = 80,00&#10;Labrador Retriever = 35,00">${esc((r.breed || []).map(x => x.name + ' = ' + centsText(x.cents)).join('\n'))}</textarea></label>
      </details>`;
  }
  // Lê as variáveis do formulário; devolve texto de erro se algo estiver inválido.
  function readVars(f, ed) {
    const r = ed?.price_rules || {}, money = v => { const t = v.trim(); if (!t) return null; const c = parseMoney(t); return Number.isFinite(c) && c >= 0 ? c : NaN; };
    const out = { size: (r.size || []).filter(x => !SIZES.some(n => sameName(n, x.name))), coat: (r.coat || []).filter(x => !COATS.some(n => sameName(n, x.name))), breed: [] };
    for (const inp of f.querySelectorAll('[data-size],[data-coat]')) {
      const c = money(inp.value); if (c === null) continue; if (Number.isNaN(c)) return `Valor inválido em ${inp.dataset.size ? 'porte' : 'pelagem'} ${inp.dataset.size || inp.dataset.coat}.`;
      (inp.dataset.size ? out.size : out.coat).push({ name: inp.dataset.size || inp.dataset.coat, cents: c });
    }
    for (const [n, line] of f.elements.breeds.value.split('\n').entries()) {
      if (!line.trim()) continue;
      const m = line.match(/^(.+?)\s*(?:=|:|;|\t)\s*(?:R\$\s*)?([\d.,]+)\s*$/) || line.match(/^(.+?)\s+(?:R\$\s*)?([\d.,]+)\s*$/);
      const c = m ? parseMoney(m[2]) : NaN;
      if (!m || !Number.isFinite(c) || c < 0) return `Raças, linha ${n + 1}: use "Raça = valor" (ex.: Golden Retriever = 80,00).`;
      out.breed.push({ name: m[1].trim().slice(0, 60), cents: c });
    }
    return out;
  }
  // Lista de serviços: na janela do caixa ou na página "Serviços e preços" do menu (mesmo conteúdo).
  let svcPage = null;
  const svcOnPage = () => !!svcPage?.isConnected;
  async function manageServices(editId) {
    const items = await loadServiceItems(true);
    const ed = typeof editId === 'string' ? items.find(i => i.id === editId) : null;
    (html => { if (svcOnPage()) { const d = $('editorDialog'); if (d.open) d.close(); svcPage.innerHTML = html.replace(header('Serviços'), '<h2>Serviços cadastrados</h2>'); } else openDialog(html); })(`${header('Serviços')}<p class="nv-help">Aparecem como botões no modo "Serviço" do caixa. O preço e o custo vêm preenchidos e podem ser mudados na hora. Sem preço, o botão usa o último valor cobrado.</p>
      <form id="fsSvcForm" autocomplete="off"><div class="fs-row"><label class="nv-field fs-grow">Serviço<input name="name" maxlength="80" required placeholder="Ex.: ${svcEx('one')[0].toUpperCase() + svcEx('one').slice(1)}" value="${esc(ed?.name || '')}"></label>
      <label class="nv-field">Preço${isPet() ? ' base' : ''}<input name="price" inputmode="decimal" placeholder="0,00" value="${ed?.price_cents != null ? centsText(ed.price_cents) : ''}"></label>
      <label class="nv-field">Custo (opcional)<input name="cost" inputmode="decimal" placeholder="0,00" value="${ed?.cost_cents != null ? centsText(ed.cost_cents) : ''}"></label></div>
      ${isPet() ? varsEditor(ed) : ''}
      <div class="fs-row"><button class="nv-button">${ed ? 'Salvar' : 'Cadastrar'}</button>${ed ? '<button type="button" class="nv-button secondary" id="fsSvcCancelEdit">Cancelar</button>' : ''}</div></form><p role="status" class="nv-help" id="fsSvcStatus"></p>
      ${items.length > 14 ? '<input type="search" id="fsSvcListFilter" class="fs-svc-filter" placeholder="Filtrar a lista" aria-label="Filtrar a lista de serviços">' : ''}
      <div class="nv-list" id="fsSvcList">${items.map(i => `<div class="fs-sale" data-svc-name="${esc(normName(i.name))}"><div><b>${esc(i.name)}</b>${i.addon ? ' <span class="fs-tag">adicional</span>' : ''}<br><small>${i.price_cents != null ? brl(i.price_cents) : 'sem preço fixo'}${i.cost_cents != null ? ' · custo ' + brl(i.cost_cents) : ' · <span class="fs-svc-nocost">sem custo</span>'}${hasRules(i) ? ' · ' + esc(rulesSummary(i)) : ''}</small></div><div class="fs-sale-end"><button type="button" class="nv-button secondary fs-small" data-svc-edit="${i.id}">Editar</button><button type="button" class="nv-button secondary fs-small" data-svc-del="${i.id}">Excluir</button></div></div>`).join('') || '<p class="nv-help">Nenhum serviço cadastrado.</p>'}</div>`);
    const f = $('fsSvcForm'), st = $('fsSvcStatus');
    if (ed) { f.elements.price.focus(); $('fsSvcCancelEdit').onclick = () => manageServices(); }
    if ($('fsSvcListFilter')) $('fsSvcListFilter').oninput = e => { const t = normName(e.target.value); document.querySelectorAll('#fsSvcList [data-svc-name]').forEach(n => { n.hidden = !!t && !n.dataset.svcName.includes(t); }); };
    f.onsubmit = async e => {
      e.preventDefault();
      const name = f.elements.name.value.trim(), pr = f.elements.price.value.trim(), co = f.elements.cost.value.trim();
      const price = pr ? parseMoney(pr) : null, cost = co ? parseMoney(co) : null;
      if (name.length < 2) { st.textContent = 'Informe o serviço.'; return; }
      if ((pr && !(price >= 0)) || (co && !(cost >= 0))) { st.textContent = 'Preço ou custo inválido.'; return; }
      const body = { name, price_cents: price, cost_cents: cost };
      if (isPet()) { const vars = readVars(f, ed); if (typeof vars === 'string') { st.textContent = vars; return; } body.addon = f.elements.addon.checked; body.price_rules = vars; }
      try {
        await api(ed ? '/store/sales/service-items/' + ed.id : '/store/sales/service-items', ed ? 'PATCH' : 'POST', body);
        await manageServices(); drawServiceChips(); $('fsSvcStatus').textContent = `"${name}" ${ed ? 'salvo' : 'cadastrado'}.`;
      } catch (err) { st.textContent = err.message; }
    };
    document.querySelectorAll('[data-svc-edit]').forEach(b => b.onclick = () => manageServices(b.dataset.svcEdit));
    document.querySelectorAll('[data-svc-del]').forEach(b => b.onclick = async () => {
      const i = items.find(x => x.id === b.dataset.svcDel); if (!confirm(`Excluir "${i?.name}" dos serviços?`)) return;
      try { await api('/store/sales/service-items/' + i.id, 'DELETE'); await manageServices(); drawServiceChips(); } catch (err) { st.textContent = err.message; }
    });
  }
  const partLabel = p => p.name + (p.device_model ? ' · ' + p.device_model : '');
  function drawService() {
    const box = $('fsSvc'); if (!box) return;
    const pet = isPet(), hide = pet ? ' hidden' : '';
    box.innerHTML = `${pet ? '<div class="nv-field fs-svc-pet">Pet do atendimento<div id="fsSvcPetBox"></div></div>' : ''}<div class="fs-quick" id="fsSvcQuick"></div>
      ${pet ? `<details class="fs-svc-other"${svcFilled() ? ' open' : ''}><summary>Outro serviço (fora da lista)</summary>` : ''}
      <div class="fs-sugg"><label class="nv-field">Serviço<input id="fsSvcName" maxlength="120" list="fsSvcNames" placeholder="Ex.: ${svcEx('list')}" value="${esc(svc.name || '')}"></label><datalist id="fsSvcNames"></datalist></div>
      <div class="nv-field"${hide}>Peça do estoque <small class="nv-help">opcional · preenche aparelho, fornecedor e custo, e baixa do estoque</small><div id="fsSvcPart"></div></div>
      <div class="fs-row"><label class="nv-field fs-grow fs-sugg">${FP.ex('itemLabel')}<input id="fsSvcModel" maxlength="80" placeholder="${FP.ex('item')}" value="${esc(svc.model || '')}"></label>
        <label class="nv-field fs-grow fs-sugg"${hide}>Fornecedor<input id="fsSvcSupplier" maxlength="80" placeholder="De quem veio a peça" value="${esc(svc.supplier || '')}"></label></div>
      <div id="fsSvcModelHit" class="fs-model-hit"${hide}></div>
      <div class="fs-row"><label class="nv-field fs-grow">Preço de venda<input id="fsSvcPrice" inputmode="decimal" placeholder="0,00" value="${esc(svc.price || '')}"></label>
        <label class="nv-field fs-grow">Preço de custo<input id="fsSvcCost" inputmode="decimal" placeholder="0,00" value="${esc(svc.cost || '')}"></label>
        <label class="nv-field"${hide}>Garantia<select id="fsSvcWarranty">${WARRANTY.map(([v, t]) => `<option value="${v}"${String(svc.warranty || '') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
      ${config?.ride_cost_enabled && !pet ? `<div class="fs-row"><label class="nv-field fs-grow">Uber moto (custo) <small class="nv-help">opcional · gasto da loja, não soma no valor do cliente</small><input id="fsSvcRide" inputmode="decimal" placeholder="0,00" value="${esc(svc.ride || '')}"></label></div>` : ''}
      ${pet && svc.calc ? `<p class="nv-help fs-svc-calc" id="fsSvcCalc">${esc(svc.calc)}</p>` : ''}<p class="nv-help" id="fsSvcProfit"></p>
      <div class="nv-field fs-gift"${hide}>Brinde <small class="nv-help">opcional · ex.: película aplicada de graça; sai do estoque e o custo entra nos custos</small><div id="fsSvcGift"></div></div>
      <label class="nv-field">Observação (opcional)<input id="fsSvcNote" maxlength="200" placeholder="Ex.: ${svcEx('note')}" value="${esc(svc.note || '')}"></label>
      <button type="button" class="nv-button secondary fs-wide fs-svc-add" id="fsSvcAdd">${FPIcon('plus') || '+'} Pôr na venda e lançar outro serviço</button>${pet ? '</details>' : ''}
      <p class="nv-help fs-svc-tip">Para vender produto junto, toque em <b>Produto</b> (ou bipe o código): o serviço continua na mesma venda.</p>`;
    const read = () => { if (svc.autoPrice && $('fsSvcPrice').value !== (svc.price || '')) { svc.autoPrice = false; svc.calc = ''; const k = $('fsSvcCalc'); if (k) k.remove(); }
      if (svc.priceFromPart && $('fsSvcPrice').value !== (svc.price || '')) svc.priceFromPart = false;
      // Peça que o sistema pôs pelo aparelho: trocou o aparelho, ela sai (e o preço/custo que vieram dela também).
      if ($('fsSvcModel').value !== (svc.model || '')) { svc.noAutoPart = false;
        if (svc.part && svc.partAuto) { if (svc.priceFromPart) { $('fsSvcPrice').value = ''; svc.priceFromPart = false; } $('fsSvcCost').value = ''; svc.part = null; svc.partAuto = false; drawPartPicker(); } }
      if (svc.catalog_id && normName($('fsSvcName').value) !== normName(svc.name)) { svc.catalog_id = null; svc.autoPrice = false; }
      svc = { ...svc, name: $('fsSvcName').value, model: $('fsSvcModel').value, supplier: $('fsSvcSupplier').value, price: $('fsSvcPrice').value, cost: $('fsSvcCost').value, warranty: $('fsSvcWarranty').value, note: $('fsSvcNote').value, ride: $('fsSvcRide') ? $('fsSvcRide').value : (svc.ride || '') }; profit(); };
    const profit = profitNote;
    box.oninput = box.onchange = read;
    suggestField($('fsSvcModel'), '/store/device-models', () => { read(); modelHits(true); });
    { let t; $('fsSvcModel').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => modelHits(false), 250); });
      $('fsSvcModel').addEventListener('change', () => { clearTimeout(t); modelHits(true); }); }
    suggestField($('fsSvcSupplier'), '/store/suppliers', read);
    // Serviço já feito antes: sugere o nome e, se o preço estiver vazio, o último preço cobrado.
    (servicesCache ? Promise.resolve(servicesCache) : api('/store/sales/services').then(r => (servicesCache = r)).catch(() => [])).then(rows => {
      const dl = $('fsSvcNames'); if (!dl) return; dl.innerHTML = rows.map(r => `<option value="${esc(r.name)}">`).join('');
      $('fsSvcName').onchange = () => { const hit = rows.find(r => r.name.toLowerCase() === $('fsSvcName').value.trim().toLowerCase()); if (hit && !$('fsSvcPrice').value.trim() && hit.last_price_cents) $('fsSvcPrice').value = centsText(hit.last_price_cents); read(); $('fsSale')?.dispatchEvent(new Event('input')); };
    });
    drawPartPicker(); drawGiftPicker(); drawServiceChips(); if (pet) drawPetPicker(); read(); modelHits(true);
    $('fsSvcAdd').onclick = () => {
      const err = svcFilled() ? svcProblem() : `Informe o serviço (ex.: ${svcEx('one')}).`, st = $('fsSaleStatus');
      if (err) { if (st) st.textContent = err; return; }
      svcCart.push({ ...svc }); svc = isPet() && svcPet ? { model: svcPet.name } : {}; if (st) st.textContent = ''; drawService(); $('fsSale')?.dispatchEvent(new Event('input')); $('fsSvcName')?.focus();
    };
  }
  // Brinde do serviço: escolhe o produto (película…) e, se tiver modelos, o modelo. Preço zero na venda.
  function drawGiftPicker() {
    const box = $('fsSvcGift'); if (!box) return;
    if (svc.gift) {
      const g = svc.gift;
      box.innerHTML = `<div class="fs-picked"><div>${FPIcon('tag')} <b>${esc(g.product.name)}${g.variant ? ' · ' + esc(g.variant) : ''}</b><br><small>brinde · custo ${g.product.cost_cents != null ? brl(g.product.cost_cents) : '—'}${g.product.stock_qty != null ? ` · estoque ${g.product.stock_qty}` : ''}</small></div><button type="button" class="nv-button secondary fs-small" id="fsSvcGiftOff">Tirar brinde</button></div>`;
      $('fsSvcGiftOff').onclick = () => { svc.gift = null; drawGiftPicker(); profitNote(); };
      return;
    }
    box.innerHTML = `<div class="fs-sugg"><input id="fsSvcGiftQ" type="search" placeholder="Película de brinde? Toque e escolha" aria-label="Buscar produto de brinde"><div id="fsSvcGiftList" class="fs-results fs-drop"></div></div>`;
    const input = $('fsSvcGiftQ'), list = $('fsSvcGiftList'); let timer;
    const load = async () => {
      const t = input.value.trim() || 'pelicula'; let rows = [];
      try { rows = await api('/store/products?q=' + encodeURIComponent(t)); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected || document.activeElement !== input) return;
      list.innerHTML = rows.slice(0, 10).map((p, n) => `<button type="button" data-n="${n}"><b>${esc(p.name)}</b> <small>${p.cost_cents != null ? 'custo ' + brl(p.cost_cents) : 'sem custo'}${p.stock_qty != null ? ' · estoque ' + p.stock_qty : ''}${p.ask_variant ? ' · pergunta o modelo' : ''}</small></button>`).join('') || '<p class="nv-help">Nenhum produto encontrado.</p>';
      list.querySelectorAll('[data-n]').forEach(b => b.onmousedown = e => { e.preventDefault(); const p = rows[b.dataset.n];
        const set = v => { svc.gift = { product: p, variant: v?.name || null }; drawGiftPicker(); profitNote(); };
        if (p.ask_variant) variantPicker(p, set); else set(null); });
    };
    input.onfocus = load; input.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    input.onblur = () => setTimeout(() => { if (list.isConnected) list.innerHTML = ''; }, 150);
  }
  // Lucro do serviço já descontando o custo do brinde.
  function profitNote() {
    const p = parseMoney(svc.price), c = parseMoney(svc.cost), g = svc.gift?.product?.cost_cents || 0, out = $('fsSvcProfit'); if (!out) return;
    const rd = String(svc.ride || '').trim() ? parseMoney(svc.ride) : NaN, r = Number.isFinite(rd) && rd > 0 ? rd : 0;
    if (!(Number.isFinite(p) && (Number.isFinite(c) || g || r))) { out.innerHTML = ''; return; }
    const cost = (Number.isFinite(c) ? c : 0) + g + r;
    const extra = [g ? 'o brinde' : '', r ? 'o Uber' : ''].filter(Boolean).join(' e ');
    out.innerHTML = `Lucro do serviço${extra ? ` (já com ${extra})` : ''}: <b class="${p - cost < 0 ? 'fs-neg' : 'fs-pos'}">${brl(p - cost)}</b>${p > 0 ? ` (${margin(p, cost)}% do preço)` : ''}`;
  }
  function drawPartPicker() {
    const box = $('fsSvcPart'); if (!box) return;
    if (svc.part) {
      const p = svc.part;
      box.innerHTML = `<div class="fs-picked"><div><b>${esc(partLabel(p))}</b><br><small>${p.supplier_name ? esc(p.supplier_name) + ' · ' : ''}custo ${p.cost_cents != null ? brl(p.cost_cents) : '—'}${p.stock_qty != null ? ` · <span class="${p.stock_qty <= 0 ? 'fs-neg' : ''}">estoque ${p.stock_qty}</span>` : ''}</small></div><button type="button" class="nv-button secondary fs-small" id="fsSvcPartOff">Tirar peça</button></div>`;
      $('fsSvcPartOff').onclick = () => { svc.part = null; svc.partAuto = false; svc.noAutoPart = true; drawPartPicker(); modelHits(false); };
      return;
    }
    box.innerHTML = `<div class="fs-sugg"><input id="fsSvcPartQ" type="search" placeholder="Buscar peça: tela a12, bateria iphone…" aria-label="Buscar peça do estoque"><div id="fsSvcPartList" class="fs-results fs-drop"></div></div>`;
    const input = $('fsSvcPartQ'), list = $('fsSvcPartList'); let timer;
    const load = async () => {
      const t = input.value.trim(); let rows = [];
      try { rows = await api('/store/products?kind=part&q=' + encodeURIComponent(t || svc.model || '')); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected || document.activeElement !== input) return;
      list.innerHTML = rows.slice(0, 10).map((p, n) => `<button type="button" data-n="${n}"><b>${esc(partLabel(p))}</b> <small>${p.supplier_name ? esc(p.supplier_name) + ' · ' : ''}${p.cost_cents != null ? 'custo ' + brl(p.cost_cents) : 'sem custo'} · estoque ${p.stock_qty ?? '—'}</small></button>`).join('')
        + `<p class="nv-help">${rows.length ? '' : 'Nenhuma peça encontrada. '}<button type="button" class="fs-link" id="fsSvcPartNew">+ Cadastrar peça no estoque</button></p>`;
      list.querySelectorAll('[data-n]').forEach(b => b.onmousedown = e => { e.preventDefault(); usePart(rows[b.dataset.n]); });
      $('fsSvcPartNew').onmousedown = e => { e.preventDefault(); partDialog({ device_model: svc.model || '', supplier_name: svc.supplier || '', name: PART_NAMES.find(n => fp(t).startsWith(fp(n))) || '' }, p => usePart(p)); };
    };
    input.onfocus = load; input.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    input.onblur = () => setTimeout(() => { if (list.isConnected) list.innerHTML = ''; }, 150);
  }
  const fp = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Peça escolhida: aparelho, fornecedor e custo vêm dela; preço sugerido só entra se o preço estiver vazio.
  // Aparelho digitado → peça do estoque que serve nele (telas). Uma só exata: já entra com preço e custo.
  // Várias (com aro/sem aro, A14 4G/5G…): mostra para escolher com um toque.
  let hitSeq = 0;
  async function modelHits(apply) {
    const box = $('fsSvcModelHit'); if (!box || isPet()) return;
    const model = String($('fsSvcModel')?.value ?? svc.model ?? '').trim();
    if (model.length < 2 || svc.part) { box.innerHTML = ''; return; }
    const seq = ++hitSeq; let rows = [];
    try { rows = await api(`/store/parts/match?model=${encodeURIComponent(model)}&service=${encodeURIComponent(String(svc.name || '').trim())}`); } catch { return; }
    if (seq !== hitSeq || !box.isConnected || svc.part) return;
    const exact = rows.filter(r => r.match === 'exact');
    if (apply && !svc.noAutoPart && exact.length === 1) { usePart(exact[0], { auto: true }); return; }
    box.innerHTML = rows.length ? `<div class="nv-help">Peça do estoque para <b>${esc(model)}</b>${exact.length > 1 ? ' (escolha uma)' : ''}:</div><div class="fs-hit-list">${rows.map((p, n) => `<button type="button" class="fs-chip" data-hit="${n}"><b>${esc(partLabel(p))}</b><small>${p.price_cents > 0 ? brl(p.price_cents) + ' · ' : ''}custo ${p.cost_cents != null ? brl(p.cost_cents) : '—'} · <span class="${p.stock_qty != null && p.stock_qty <= 0 ? 'fs-neg' : ''}">estoque ${p.stock_qty ?? '—'}</span>${p.match === 'close' ? ' · parecido' : ''}</small></button>`).join('')}</div>` : '';
    box.querySelectorAll('[data-hit]').forEach(b => b.onclick = () => usePart(rows[b.dataset.hit], { auto: true }));
  }
  // Pelo aparelho digitado (opts.auto): o aparelho fica como foi digitado e o preço da peça vale mais que o último cobrado.
  function usePart(p, opts = {}) {
    svc.part = p; svc.partAuto = !!opts.auto; svc.noAutoPart = false;
    if (p.device_model && (!opts.auto || !String(svc.model || '').trim())) svc.model = p.device_model;
    if (p.supplier_name) svc.supplier = p.supplier_name;
    if (p.cost_cents != null) svc.cost = centsText(p.cost_cents);
    if (p.price_cents > 0 && (!String(svc.price || '').trim() || svc.autoPrice || svc.priceFromPart)) { svc.price = centsText(p.price_cents); svc.autoPrice = false; svc.calc = ''; svc.priceFromPart = true; }
    if (!String(svc.name || '').trim()) svc.name = 'Troca de ' + p.name.toLowerCase();
    drawService(); $('fsSale')?.dispatchEvent(new Event('input'));
  }
  function serviceError() {
    if (String(svc.name || '').trim().length < 2) return `Informe o serviço (ex.: ${svcEx('one')}).`;
    const c = String(svc.cost || '').trim();
    if (c && (!Number.isFinite(parseMoney(c)) || parseMoney(c) < 0)) return 'Preço de custo inválido.';
    const rd = String(svc.ride || '').trim();
    if (rd && (!Number.isFinite(parseMoney(rd)) || parseMoney(rd) < 0)) return 'Valor do Uber moto inválido.';
    return '';
  }
  function svcItems(x) {
    const item = { service: x.name.trim(), unit_price_cents: svcPrice(x) };
    const c = String(x.cost || '').trim(); if (c) item.cost_cents = parseMoney(c);
    const rd = String(x.ride || '').trim(); if (rd && parseMoney(rd) > 0) item.ride_cost_cents = parseMoney(rd);
    if (String(x.supplier || '').trim()) item.supplier = x.supplier.trim();
    if (String(x.model || '').trim()) item.device_model = x.model.trim();
    if (x.part) item.part_id = x.part.id;
    if (x.warranty) item.warranty_days = Number(x.warranty);
    if (x.catalog_id) item.catalog_id = x.catalog_id;
    const items = [item];
    if (x.gift) items.push({ product_id: x.gift.product.id, quantity: 1, gift: true, ...(x.gift.variant ? { variant_name: x.gift.variant } : {}) });
    return items;
  }

  // Cadastro de peça (tela, bateria…): cada peça tem aparelho, fornecedor, custo e estoque.
  function partDialog(initial = {}, onSaved) {
    const editing = !!initial.id;
    openDialog(`${header(editing ? 'Editar peça' : 'Cadastrar peça')}<form id="fsPart" autocomplete="off">
      <p class="nv-help">Peças usadas nos serviços (telas, baterias…). Cadastre uma peça para cada modelo de aparelho e fornecedor.</p>
      <div class="fs-row"><label class="nv-field fs-grow">Peça<input name="name" maxlength="120" required list="fsPartNames" value="${esc(initial.name || '')}" placeholder="Ex.: Tela, Bateria"></label><datalist id="fsPartNames">${PART_NAMES.map(n => `<option value="${n}">`).join('')}</datalist>
        <label class="nv-field fs-grow fs-sugg">${FP.ex('itemLabel')}<input id="fsPartModel" name="device_model" maxlength="80" value="${esc(initial.device_model || '')}" placeholder="${FP.ex('variant')}"></label></div>
      <div class="fs-row"><label class="nv-field fs-grow fs-sugg">Fornecedor<input id="fsPartSupplier" name="supplier" maxlength="80" value="${esc(initial.supplier_name || '')}" placeholder="De quem a loja compra esta peça"></label>
        <label class="nv-field" style="flex:0 0 150px">Onde fica<input name="location" maxlength="40" list="fsPartLocs" value="${esc(initial.location || '')}" placeholder="Ex.: Caixa 01"></label><datalist id="fsPartLocs">${[...new Set(partLocations)].map(l => `<option value="${esc(l)}">`).join('')}</datalist></div>
      <div class="fs-row"><label class="nv-field fs-grow">Preço de custo<input name="cost" inputmode="decimal" value="${initial.cost_cents != null ? centsText(initial.cost_cents) : ''}" placeholder="0,00"></label>
        <label class="nv-field fs-grow">Preço do serviço com esta peça <small class="nv-help">(opcional)</small><input name="price" inputmode="decimal" value="${initial.price_cents > 0 ? centsText(initial.price_cents) : ''}" placeholder="0,00"></label>
        ${editing ? '' : '<label class="nv-field" style="flex:0 0 130px">Quantidade na loja<input name="stock" inputmode="numeric" placeholder="Ex.: 3"></label>'}</div>
      ${editing ? `<p class="nv-help">Estoque atual: <b>${initial.stock_qty ?? '—'}</b>. Para corrigir, digite a quantidade contada na lista de peças e toque em "Conferido"; para somar uma compra, use "+ Estoque".</p>` : ''}
      <p class="nv-help">Com o preço do serviço preenchido, ao digitar o aparelho no caixa ou na OS o sistema já sugere esta peça com o preço e o custo.</p>
      <button class="nv-button">${editing ? 'Salvar' : onSaved && !onSaved.list ? 'Cadastrar e usar no serviço' : 'Cadastrar'}</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsPart'), st = f.querySelector('[role=status]');
    suggestField($('fsPartModel'), '/store/device-models'); suggestField($('fsPartSupplier'), '/store/suppliers');
    (initial.name ? $('fsPartModel') : f.elements.name).focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const name = f.elements.name.value.trim(), costRaw = f.elements.cost.value.trim(), priceRaw = f.elements.price.value.trim(), stockRaw = f.elements.stock?.value.trim() || '';
      const cost = costRaw ? parseMoney(costRaw) : null, price = priceRaw ? parseMoney(priceRaw) : 0, stock = stockRaw === '' ? null : Number(stockRaw);
      if (name.length < 2) { st.textContent = 'Informe a peça (ex.: Tela).'; return; }
      if (costRaw && (!Number.isFinite(cost) || cost < 0)) { st.textContent = 'Preço de custo inválido.'; return; }
      if (priceRaw && (!Number.isFinite(price) || price < 0)) { st.textContent = 'Preço do serviço inválido.'; return; }
      if (stock != null && !Number.isInteger(stock)) { st.textContent = 'Quantidade: use um número inteiro.'; return; }
      const body = { name, cost_cents: cost, price_cents: price, supplier: f.elements.supplier.value.trim(), device_model: f.elements.device_model.value.trim(), location: f.elements.location.value.trim() };
      if (!editing) { body.kind = 'part'; body.stock_qty = stock ?? 0; }
      try {
        const p = editing ? await adminApi('/store/products/' + initial.id, 'PATCH', body, 'Editar peça já cadastrada pede a senha do admin.') : await api('/store/products', 'POST', body);
        $('editorDialog').close(); feedback(`Peça ${editing ? 'atualizada' : 'cadastrada'}: ${partLabel(p)}.`); onSaved?.(p);
      } catch (err) { st.textContent = err.message; }
    };
  }
  // Peças: agrupadas pelo lugar onde ficam (Caixa 01…). Conferência: digite a quantidade contada e toque em
  // "Conferido" (ou Enter, que já vai para a próxima). O estoque passa a ser o contado e a diferença vai para o log.
  let partLocations = [], partFilter = 'all';
  async function partsTab(box, term = '') {
    box.innerHTML = `<div class="fs-row"><input id="fsPartSearch" class="fs-grow" type="search" placeholder="Buscar peça, modelo ou caixa (ex.: tela a12)" value="${esc(term)}" aria-label="Buscar peça"><button type="button" class="nv-button secondary" id="fsPartPrint">Imprimir relação</button><button type="button" class="nv-button" id="fsPartNew">+ Nova peça</button></div>
      <div class="fs-chips fs-part-filter" id="fsPartFilter"></div>
      <p class="nv-help">Para conferir: conte a peça, digite a quantidade e toque em <b>Conferido</b> (Enter confirma e vai para a próxima). Ao usar a peça num serviço, o estoque baixa sozinho e ela entra na reposição.</p><div id="fsPartList" class="nv-list"></div>`;
    const input = $('fsPartSearch'), list = $('fsPartList'); let timer, rows = [];
    const reopen = () => productsDialog(input.value.trim(), 'parts'); reopen.list = true;
    const counted = p => p.counted_at ? `<span class="fs-pos" title="Conferido em ${dmy(p.counted_at)} ${hhmm(p.counted_at)}">✓ conferido ${dmy(p.counted_at)}</span>` : '<span class="fs-tag-warn">a conferir</span>';
    const keep = p => partFilter === 'todo' ? !p.counted_at : partFilter === 'out' ? p.stock_qty != null && p.stock_qty <= 0 : true;
    const rowHtml = p => `<div class="fs-sale fs-prod fs-part" data-part="${p.id}"><div><b>${esc(partLabel(p))}</b><br><small>${p.location ? esc(p.location) + ' · ' : ''}custo ${p.cost_cents != null ? brl(p.cost_cents) : '—'}${p.price_cents > 0 ? ' · serviço ' + brl(p.price_cents) : ''}${p.supplier_name ? ' · ' + esc(p.supplier_name) : ''}</small><br>
          <small>${counted(p)}${p.restock_pending ? ` · <span class="fs-neg">saíram ${p.restock_pending} (repor)</span>` : ''}</small></div>
        <div class="fs-sale-end fs-part-end"><label class="fs-count">Estoque<input type="number" min="0" max="99999" inputmode="numeric" value="${p.stock_qty ?? ''}" data-p-count="${p.id}" aria-label="Quantidade de ${esc(partLabel(p))}" class="${p.stock_qty != null && p.stock_qty <= 0 ? 'fs-neg' : ''}"></label>
          <button type="button" class="nv-button fs-small" data-p-ok="${p.id}">Conferido</button>
          <details class="fs-more"><summary aria-label="Mais ações">⋯</summary><div><button type="button" class="nv-button secondary fs-small" data-p-edit="${p.id}">Editar</button><button type="button" class="nv-button secondary fs-small" data-p-stock="${p.id}">+ Estoque (compra)</button><button type="button" class="nv-button secondary fs-small" data-p-hist="${p.id}">Histórico</button><button type="button" class="nv-button secondary fs-small" data-p-del="${p.id}">Excluir</button></div></details></div></div>`;
    const drawFilter = () => {
      const todo = rows.filter(p => !p.counted_at).length, out = rows.filter(p => p.stock_qty != null && p.stock_qty <= 0).length;
      $('fsPartFilter').innerHTML = [['all', `Todas (${rows.length})`], ['todo', `A conferir (${todo})`], ['out', `Sem estoque (${out})`]]
        .map(([k, t]) => `<button type="button" class="fs-chip${partFilter === k ? ' fs-chip-on' : ''}" data-pf="${k}" aria-pressed="${partFilter === k}"><b>${t}</b></button>`).join('');
      $('fsPartFilter').querySelectorAll('[data-pf]').forEach(b => b.onclick = () => { partFilter = b.dataset.pf; paint(); });
    };
    const paint = () => {
      drawFilter();
      const shown = rows.filter(keep); let lastLoc = null, html = '';
      for (const p of shown) { const loc = p.location || ''; if (loc !== lastLoc) { html += `<h4 class="fs-part-loc">${loc ? esc(loc) : 'Sem lugar definido'}</h4>`; lastLoc = loc; } html += rowHtml(p); }
      list.innerHTML = html || `<p class="nv-help">${input.value.trim() ? 'Nenhuma peça encontrada.' : partFilter === 'todo' ? 'Tudo conferido.' : partFilter === 'out' ? 'Nenhuma peça zerada.' : 'Nenhuma peça cadastrada ainda. ' + FP.ex('parts')}</p>`;
      const byId = id => rows.find(p => p.id === id);
      const save = async (id, next) => {
        const inp = list.querySelector(`[data-p-count="${id}"]`), n = Number(inp.value);
        if (inp.value.trim() === '' || !Number.isInteger(n) || n < 0) { feedback('Digite a quantidade contada (0 ou mais).', true); inp.focus(); return; }
        try {
          const p = await api(`/store/products/${id}/count`, 'POST', { qty: n }), i = rows.findIndex(x => x.id === id), was = rows[i].stock_qty;
          rows[i] = p; feedback(`${partLabel(p)}: ${n} conferido${was != null && was !== n ? ` (era ${was})` : ''}.`);
          const order = rows.filter(keep).map(x => x.id), at = order.indexOf(id), nextId = next ? order[at + 1] : null;
          paint(); if (nextId) { const ni = list.querySelector(`[data-p-count="${nextId}"]`); ni?.focus(); ni?.select(); }
        } catch (err) { feedback(err.message, true); }
      };
      list.querySelectorAll('[data-p-count]').forEach(inp => inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(inp.dataset.pCount, true); } });
      list.querySelectorAll('[data-p-ok]').forEach(b => b.onclick = () => save(b.dataset.pOk, false));
      list.querySelectorAll('[data-p-edit]').forEach(b => b.onclick = () => partDialog(byId(b.dataset.pEdit), reopen));
      list.querySelectorAll('[data-p-stock]').forEach(b => b.onclick = () => { const p = byId(b.dataset.pStock); stockDialog({ ...p, name: partLabel(p) }, reopen); });
      list.querySelectorAll('[data-p-hist]').forEach(b => b.onclick = () => { const p = byId(b.dataset.pHist); logFilter = { product_id: p.id, name: partLabel(p) }; productsDialog('', 'log'); });
      list.querySelectorAll('[data-p-del]').forEach(b => b.onclick = async () => {
        const p = byId(b.dataset.pDel); if (!confirm(`Excluir a peça "${partLabel(p)}"? Serviços antigos continuam com ela no histórico.`)) return;
        try { await adminApi('/store/products/' + p.id, 'DELETE', undefined, 'Excluir peça pede a senha do admin.'); if (svc.part?.id === p.id) svc.part = null; draw(); } catch (err) { if (!err.canceled) feedback(err.message, true); }
      });
    };
    const draw = async () => {
      try { rows = await api('/store/products?kind=part&q=' + encodeURIComponent(input.value.trim())); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected) return;
      partLocations = rows.map(p => p.location).filter(Boolean);
      paint();
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(draw, 200); };
    $('fsPartNew').onclick = () => partDialog({ location: partLocations.at(-1) || '' }, reopen);
    $('fsPartPrint').onclick = () => printPartsList();
    input.focus(); draw();
  }
  // Relação completa das peças para imprimir: todas (ignora busca e filtro), por caixa, com a quantidade
  // atual, inclusive as zeradas.
  async function printPartsList() {
    let rows, store = {};
    try { [rows, store] = await Promise.all([api('/store/products?kind=part'), api('/store/settings').catch(() => ({}))]); } catch (err) { feedback(err.message, true); return; }
    const now = new Date(), groups = new Map();
    for (const p of rows) { const k = p.location || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    const qty = p => p.stock_qty ?? 0, units = list => list.reduce((t, p) => t + Math.max(0, qty(p)), 0), zeros = list => list.filter(p => qty(p) <= 0).length;
    const sec = [...groups].map(([loc, list]) => `<h2>${loc ? esc(loc) : 'Sem lugar definido'} <span class="muted">· ${list.length} peça(s) · ${units(list)} unidade(s)${zeros(list) ? ` · ${zeros(list)} zerada(s)` : ''}</span></h2>
      <table><thead><tr><th>Peça</th><th class="n">Qtd.</th><th>Conferido</th></tr></thead><tbody>${list.map(p => `<tr class="${qty(p) <= 0 ? 'zero' : ''}"><td>${esc(partLabel(p))}</td><td class="n"><b>${qty(p)}</b></td><td class="muted">${p.counted_at ? dmy(p.counted_at) : 'a conferir'}</td></tr>`).join('')}</tbody></table>`).join('');
    const name = store.name || '';
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relação de peças${name ? ' · ' + esc(name) : ''} · ${now.toLocaleDateString('pt-BR')}</title><style>
      @page{size:A4;margin:12mm}body{font:12px/1.35 system-ui,Arial,sans-serif;color:#111;margin:0}h1{font-size:18px;margin:0}h2{font-size:14px;margin:14px 0 4px;break-after:avoid}
      .muted{color:#555;font-weight:400}.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:8px}
      table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:3px 6px;border-bottom:1px solid #ddd}th{font-size:11px;color:#444}td.n,th.n{text-align:right;width:50px}td:last-child{width:90px}
      tr{break-inside:avoid}tr.zero td{color:#b42318}tr.zero td b{color:#b42318}
    </style></head><body>
      <div class="head"><div><h1>Relação de peças${name ? ' · ' + esc(name) : ''}</h1><div>${rows.length} peça(s) · ${units(rows)} unidade(s) · ${zeros(rows)} zerada(s)</div></div><div class="muted" style="text-align:right">Emitida em ${now.toLocaleDateString('pt-BR')} ${hhmm(now)}</div></div>
      ${sec || '<p>Nenhuma peça cadastrada.</p>'}
    </body></html>`;
    window.FPSales.lastPartsListHtml = html;
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.append(frame);
    frame.contentDocument.open(); frame.contentDocument.write(html); frame.contentDocument.close();
    setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 60000); } }, 250);
  }
  // Fornecedores e modelos de aparelho que aparecem nas sugestões. Excluir só tira da lista de sugestões.
  async function suppliersTab(box) {
    let sups = [], models = [];
    try { [sups, models] = await Promise.all([api('/store/suppliers'), api('/store/device-models')]); } catch (err) { box.textContent = err.message; return; }
    if (!box.isConnected) return;
    const row = (x, kind) => `<div class="fs-sale"><div><b>${esc(x.name)}</b><br><small>${x.phone ? esc(x.phone) + ' · ' : ''}${x.uses ? `usado ${x.uses}×` : 'ainda não usado em serviço'}</small></div><div class="fs-sale-end"><button type="button" class="nv-button secondary fs-small" data-s-del="${kind}:${x.id}">Tirar da lista</button></div></div>`;
    box.innerHTML = `<p class="nv-help">Os nomes entram aqui sozinhos ao registrar serviços e cadastrar peças, e são sugeridos pelos mais usados.</p>
      <form id="fsSupNew" class="fs-row" autocomplete="off"><label class="nv-field fs-grow">Novo fornecedor<input name="name" maxlength="80" required placeholder="Ex.: João Peças"></label><label class="nv-field">WhatsApp (opcional)<input name="phone" maxlength="30" inputmode="tel"></label><button class="nv-button">Adicionar</button></form>
      <h3>Fornecedores (${sups.length})</h3><div class="nv-list">${sups.map(x => row(x, 'suppliers')).join('') || '<p class="nv-help">Nenhum fornecedor ainda.</p>'}</div>
      <h3>Modelos de aparelho (${models.length})</h3><div class="nv-list">${models.map(x => row(x, 'device-models')).join('') || '<p class="nv-help">Nenhum modelo ainda.</p>'}</div>`;
    $('fsSupNew').onsubmit = async e => { e.preventDefault(); const f = e.currentTarget; try { await api('/store/suppliers', 'POST', { name: f.elements.name.value.trim(), phone: f.elements.phone.value.trim() }); suppliersTab(box); } catch (err) { feedback(err.message, true); } };
    box.querySelectorAll('[data-s-del]').forEach(b => b.onclick = async () => { const [kind, id] = b.dataset.sDel.split(':'); try { await api(`/store/${kind}/${id}`, 'DELETE'); suppliersTab(box); } catch (err) { feedback(err.message, true); } });
  }

  // ---------------- Olho: esconder/mostrar valores do caixa ----------------
  // Começa escondido para o cliente no balcão não ver quanto entrou. A escolha fica salva neste
  // navegador. A venda em montagem (produtos, total, troco) continua sempre visível.
  const EYE_KEY = 'fp_cash_values_hidden';
  let eyeMemory = true; // usado se o navegador bloquear o armazenamento
  const valuesHidden = () => { try { const v = localStorage.getItem(EYE_KEY); return v == null ? eyeMemory : v !== '0'; } catch { return eyeMemory; } };
  function setupEye(box) {
    const btn = $('fsEye'); if (!btn) return;
    const apply = () => {
      const hidden = valuesHidden(); box.classList.toggle('fs-private', hidden);
      btn.innerHTML = hidden ? FPIcon('eye') + 'Mostrar valores' : FPIcon('eyeOff') + 'Esconder valores';
      btn.setAttribute('aria-pressed', String(!hidden)); btn.title = hidden ? 'Mostrar os valores do caixa' : 'Esconder os valores do caixa';
    };
    btn.onclick = () => { eyeMemory = !valuesHidden(); try { localStorage.setItem(EYE_KEY, eyeMemory ? '1' : '0'); } catch { /* fica só na memória */ } apply(); };
    apply();
  }

  // ---------------- Produtos e leitor de código de barras ----------------
  // O leitor USB funciona como teclado: "digita" o código muito rápido e aperta Enter.
  let audioCtx;
  function beep(ok) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = ok ? 1250 : 320; g.gain.value = 0.06; o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + (ok ? 0.07 : 0.3));
    } catch { /* sem som não impede a venda */ }
  }

  function addToCart(p, quantity = 1, variant = null) {
    // Produto com modelos (código geral de película/capinha): pergunta o modelo antes de pôr na venda.
    if (p.ask_variant && !variant) { variantPicker(p, v => addToCart(p, quantity, v)); return true; }
    const vname = variant?.name || null;
    const item = cart.find(i => i.id === p.id && (i.variant || null) === vname);
    const stock = variant && p.variant_stock !== 'total' ? variant.stock_qty ?? null : p.stock_qty ?? null;
    if (item) { item.quantity += quantity; Object.assign(item, { name: p.name, price_cents: p.price_cents, cost_cents: p.cost_cents ?? null, stock_qty: stock }); }
    else cart.push({ id: p.id, name: p.name, variant: vname, barcode: p.barcode, price_cents: p.price_cents, cost_cents: p.cost_cents ?? null, stock_qty: stock, quantity });
    drawCart(p.id); return true;
  }
  // Pergunta o modelo: sugere os mais vendidos e filtra enquanto digita; modelo novo fica salvo na venda.
  function variantPicker(p, onPick) {
    openDialog(`${header('Qual modelo? · ' + esc(p.name))}<form id="fsVar" autocomplete="off"><label class="nv-field">Modelo aplicado<input name="m" maxlength="80" placeholder="${FP.ex('variant2')}" required></label>
      <div id="fsVarList" class="fs-results"></div><button class="nv-button">Pôr na venda</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsVar'), input = f.elements.m, list = $('fsVarList'); let rows = [], timer;
    const pick = v => { $('editorDialog').close(); onPick(v); beep(true); };
    const load = async () => {
      try { rows = await api(`/store/products/${p.id}/variants?q=` + encodeURIComponent(input.value.trim())); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected) return;
      list.innerHTML = rows.slice(0, 12).map((v, n) => `<button type="button" data-fs-var="${n}"><b>${esc(v.name)}</b> <small>${v.stock_qty != null ? 'estoque ' + v.stock_qty + ' · ' : ''}${v.sold_count} vendida(s)</small></button>`).join('')
        || `<p class="nv-help">${input.value.trim() ? `Modelo novo: "${esc(input.value.trim())}". Ele fica salvo para as próximas vendas.` : 'Nenhum modelo vendido ainda. Digite o modelo aplicado.'}</p>`;
      list.querySelectorAll('[data-fs-var]').forEach(b => b.onclick = () => pick(rows[b.dataset.fsVar]));
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    f.onsubmit = e => {
      e.preventDefault(); const t = input.value.trim().replace(/\s+/g, ' ');
      if (!t) { if (rows[0]) pick(rows[0]); else f.querySelector('[role=status]').textContent = 'Informe o modelo.'; return; }
      pick(rows.find(v => v.name.toLowerCase() === t.toLowerCase()) || { name: t, stock_qty: null });
    };
    input.focus(); load();
  }

  // Desconto da venda: valor livre em R$ ("5,00") ou em % ("10%") sobre a venda toda (campo acima do pagamento).
  let cartDiscount = '';
  // Custo camuflado para o balcão: 15,00 → 000X15 · 130,00 → 000X130 · 1,50 → 000X1.5.
  // Só aparece no carrinho do caixa; nunca vai para o comprovante.
  const costCode = c => c == null ? '' : '000X' + String(Math.round(c) / 100);
  const discountCents = sub => {
    const t = String(cartDiscount || '').trim(); if (!t) return 0;
    const v = t.endsWith('%') ? Math.round(sub * (parseFloat(t.replace(',', '.')) || 0) / 100) : parseMoney(t);
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  // Preço de cada produto na venda: o do cadastro, a não ser que o vendedor mude ali mesmo.
  const unitOf = i => i.unit ?? i.price_cents;
  const cartGross = () => cart.reduce((a, i) => a + unitOf(i) * i.quantity, 0);
  function drawCart(flashId) {
    const out = $('fsCart'), f = $('fsSale'); if (!out || !f) return;
    const sub = cartGross(), gross = grossAll();
    // Desconto vale para a venda toda: a parte dos produtos é proporcional (para o aviso de abaixo do custo).
    const disc = saleDisc(), total = sub - (gross ? Math.round(disc * sub / gross) : 0);
    const knownCost = cart.every(i => i.cost_cents != null), cost = cart.reduce((a, i) => a + (i.cost_cents || 0) * i.quantity, 0);
    const below = knownCost && cost > 0 && total < cost;
    out.innerHTML = cart.length ? `<div class="fs-pcart">${cart.map((i, n) => `<div class="fs-item${i.id === flashId ? ' fs-flash' : ''}"><div class="fs-grow"><b>${esc(i.name)}${i.variant ? ` <span class="fs-var">${esc(i.variant)}</span>` : ''}</b><br><small><span class="fs-unit-wrap">R$ <input class="fs-unit" data-fs-unit="${n}"${basic() ? ' readonly' : ''} inputmode="decimal" value="${centsText(unitOf(i))}" aria-label="Preço de cada ${esc(i.name)}"> cada${unitOf(i) !== i.price_cents ? ` <s>${brl(i.price_cents)}</s>` : ''}</span>${i.cost_cents != null && unitOf(i) < i.cost_cents ? ' <b class="fs-neg">abaixo do custo</b>' : ''}${i.barcode ? ' · ' + esc(i.barcode) : ''}${i.cost_cents != null ? ` <span class="fs-costcode" title="Código interno da loja">${costCode(i.cost_cents)}</span>` : ''}${i.stock_qty != null ? ` · <span class="${i.stock_qty - i.quantity < 0 ? 'fs-neg' : ''}">estoque ${i.stock_qty}</span>` : ''}</small></div>
      <div class="fs-qty"><button type="button" class="nv-button secondary fs-small" data-fs-dec="${n}" aria-label="Diminuir">−</button><b>${i.quantity}</b><button type="button" class="nv-button secondary fs-small" data-fs-inc="${n}" aria-label="Aumentar">+</button></div>
      <b class="fs-item-total">${brl(unitOf(i) * i.quantity)}</b><button type="button" class="nv-button secondary fs-small" data-fs-del="${n}" aria-label="Tirar da venda">${FPIcon('x')}</button></div>`).join('')}
      <div class="fs-pcart-total"><span>${cart.reduce((a, i) => a + i.quantity, 0)} item(ns)</span><b>${brl(sub)}</b></div>
      <div id="fsSaleQ"></div>
      ${below ? '<div class="fs-costsum fs-below"><b>Atenção: total abaixo do custo.</b></div>' : ''}
      <div id="fsSaleTotals"></div></div>` : '';
    out.querySelectorAll('[data-fs-inc]').forEach(b => b.onclick = () => { cart[b.dataset.fsInc].quantity++; drawCart(); });
    out.querySelectorAll('[data-fs-dec]').forEach(b => b.onclick = () => { const i = cart[b.dataset.fsDec]; if (i.quantity > 1) i.quantity--; else cart.splice(b.dataset.fsDec, 1); drawCart(); });
    out.querySelectorAll('[data-fs-del]').forEach(b => b.onclick = () => { cart.splice(b.dataset.fsDel, 1); drawCart(); });
    out.querySelectorAll('[data-fs-unit]').forEach(inp => {
      inp.onchange = () => { const i = cart[inp.dataset.fsUnit], v = parseMoney(inp.value); if (i) i.unit = inp.value.trim() && Number.isFinite(v) && v >= 0 ? v : null; drawCart(); };
      inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
      inp.onfocus = () => inp.select();
    });
    // Com produtos e/ou itens frequentes, o valor é a soma menos o desconto (não editável); sem nada, volta a ser digitado.
    drawSaleTotals(); syncTotal();
  }

  // Código lido (pelo leitor ou digitado): acha o produto e põe na venda; se não existe, oferece cadastrar.
  let lookingUp = Promise.resolve();
  function handleCode(code) {
    lookingUp = lookingUp.then(async () => {
      try { const p = await api('/store/products/barcode/' + encodeURIComponent(code)); if (addToCart(p)) beep(true); }
      catch (err) {
        if (err.status !== 404) { feedback(err.message, true); beep(false); return; }
        beep(false);
        productDialog({ barcode: code }, p => { if (addToCart(p)) beep(true); }, true);
      }
    });
    return lookingUp;
  }

  function setupScanInput() {
    const input = $('fsScan'), out = $('fsScanResults'); if (!input) return;
    let timer;
    const showResults = rows => {
      out.innerHTML = rows.map(p => `<button type="button" data-fs-prod="${p.id}"><b>${esc(p.name)}</b> <small>${brl(p.price_cents)}${p.barcode ? ' · ' + esc(p.barcode) : ''}</small></button>`).join('')
        || `<p class="nv-help">Nenhum produto encontrado. <button type="button" class="nv-button secondary fs-small" id="fsQuickNew">+ Cadastrar produto</button></p>`;
      out.querySelectorAll('[data-fs-prod]').forEach(b => b.onclick = () => { addToCart(rows.find(p => p.id === b.dataset.fsProd)); input.value = ''; out.innerHTML = ''; input.focus(); });
      if ($('fsQuickNew')) $('fsQuickNew').onclick = () => { const t = input.value.trim(); productDialog(looksLikeCode(t) && !/\s/.test(t) ? { barcode: t } : { name: t }, p => { addToCart(p); input.value = ''; out.innerHTML = ''; }, true); };
      return rows;
    };
    const search = async () => { const t = input.value.trim(); if (t.length < 2) { out.innerHTML = ''; return []; } try { return showResults(await api('/store/products?q=' + encodeURIComponent(t))); } catch (err) { out.textContent = err.message; return []; } };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 220); };
    // Enter digitado à mão: código → procura pelo código; nome → se só um produto bate, adiciona.
    input.onkeydown = async e => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); const t = input.value.trim(); if (!t) return;
      clearTimeout(timer);
      if (looksLikeCode(t)) { input.value = ''; out.innerHTML = ''; return handleCode(t); }
      const rows = await search(); if (rows.length === 1) { addToCart(rows[0]); input.value = ''; out.innerHTML = ''; }
    };
  }

  const margin = (price, cost) => price > 0 && cost != null ? Math.round(100 * (price - cost) / price) : null;
  function productDialog(initial = {}, onSaved, forSale = false) {
    const editing = !!initial.id;
    openDialog(`${header(editing ? 'Editar produto' : 'Cadastrar produto')}<form id="fsProd" autocomplete="off">
      ${!editing && initial.barcode ? `<p class="nv-help fs-warn">O código <b>${esc(initial.barcode)}</b> ainda não está cadastrado. Informe nome e preço: o produto entra na venda e, nas próximas vezes, o leitor já reconhece.</p>` : ''}
      <label class="nv-field">Código de barras<input name="barcode" maxlength="64" value="${esc(initial.barcode || '')}" placeholder="Bipe o produto com o leitor (opcional)"${initial.generated_barcode ? ' readonly' : ''}></label>
      ${initial.generated_barcode ? '<small class="nv-help">Código gerado pelo sistema (não muda, para as etiquetas impressas continuarem valendo).</small>' : ''}
      <label class="nv-field">Nome do produto<input name="name" maxlength="120" required value="${esc(initial.name || '')}" placeholder="${FP.ex('product')}"></label>
      <div class="fs-row"><label class="nv-field fs-grow">Preço de venda<input name="price" inputmode="decimal" required value="${initial.price_cents != null ? centsText(initial.seasonal_base_cents ?? initial.price_cents) : ''}" placeholder="0,00"></label>
      <label class="nv-field fs-grow">Preço de custo<input name="cost" inputmode="decimal" value="${initial.cost_cents != null ? centsText(initial.cost_cents) : ''}" placeholder="0,00"></label></div>
      <p class="nv-help" id="fsMargin"></p>
      ${initial.seasonal_base_cents != null ? `<p class="nv-help fs-warn">Preço de época ativo: hoje vende a <b>${brl(initial.price_cents)}</b>. O preço abaixo é o <b>normal</b>; o de época é recalculado sobre ele.</p>` : ''}
      <label class="fs-check"><input type="checkbox" name="ask_variant"${initial.ask_variant ? ' checked' : ''}> Código geral com modelos (película, capinha…): na venda, pergunta o modelo aplicado</label>
      <fieldset class="fs-varmode" id="fsVarMode"><legend>Como contar o estoque</legend>
        <label><input type="radio" name="variant_stock" value="total"${!initial.ask_variant || initial.variant_stock === 'total' ? ' checked' : ''}> No total (contei tudo junto, ex.: 349 capas). O modelo vendido vai para a reposição.</label>
        <label><input type="radio" name="variant_stock" value="model"${initial.ask_variant && initial.variant_stock === 'model' ? ' checked' : ''}> Por modelo (${FP.ex('byVariant')})</label></fieldset>
      <label class="nv-field" id="fsStockField">Estoque (quantidade na loja)<input name="stock" inputmode="numeric" value="${initial.stock_qty != null ? initial.stock_qty : ''}" placeholder="Deixe vazio para não controlar"></label>
      <small class="nv-help" id="fsVarHelp">O estoque fica por modelo: use "Modelos" → "Lançar vários modelos" na lista de produtos.</small>
      <label class="fs-check"><input type="checkbox" name="cashback"${initial.cashback === false ? '' : ' checked'}> Gera cashback ao vender <small class="nv-help">desmarque em troca de espécie por Pix, crédito de celular…</small></label>
      <label class="fs-check"><input type="checkbox" name="restock"${initial.restock === false ? '' : ' checked'}> Entra na reposição <small class="nv-help">desmarque no que não se compra para repor (crédito de celular, troca de espécie…)</small></label>
      <button class="nv-button">${editing ? 'Salvar' : forSale ? 'Cadastrar e pôr na venda' : 'Cadastrar'}</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsProd'), st = f.querySelector('[role=status]');
    const totalMode = () => f.elements.variant_stock.value === 'total';
    const syncVar = () => { const on = f.elements.ask_variant.checked; $('fsVarMode').hidden = !on; $('fsStockField').hidden = on && !totalMode(); $('fsVarHelp').hidden = !on || totalMode(); };
    f.elements.ask_variant.onchange = syncVar; f.querySelectorAll('[name=variant_stock]').forEach(r => r.onchange = syncVar); syncVar();
    const showMargin = () => { const p = parseMoney(f.elements.price.value), c = parseMoney(f.elements.cost.value); const m = Number.isFinite(p) && Number.isFinite(c) ? margin(p, c) : null;
      $('fsMargin').innerHTML = m == null ? 'Com o custo, o caixa mostra até quanto dá para descontar sem prejuízo.' : `Lucro por unidade: <b class="${p - c < 0 ? 'fs-neg' : 'fs-pos'}">${brl(p - c)}</b> (${m}% do preço)`; };
    f.oninput = showMargin; showMargin();
    // O leitor manda Enter no fim: no campo do código, Enter só passa para o próximo campo.
    f.elements.barcode.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); f.elements.name.focus(); } };
    (initial.barcode && !initial.name ? f.elements.name : f.elements.barcode.value ? f.elements.name : f.elements.barcode).focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const price = parseMoney(f.elements.price.value), name = f.elements.name.value.trim(), barcode = f.elements.barcode.value.trim();
      const costRaw = f.elements.cost.value.trim(), cost = costRaw ? parseMoney(costRaw) : null, stockRaw = f.elements.stock.value.trim(), stock = stockRaw === '' ? null : Number(stockRaw);
      if (name.length < 2) { st.textContent = 'Informe o nome do produto.'; return; }
      if (!Number.isFinite(price) || price < 0) { st.textContent = 'Informe o preço de venda.'; return; }
      if (costRaw && (!Number.isFinite(cost) || cost < 0)) { st.textContent = 'Preço de custo inválido.'; return; }
      if (stock != null && !Number.isInteger(stock)) { st.textContent = 'Estoque: use um número inteiro (ou deixe vazio).'; return; }
      if (barcode && !/^[!-~]{1,64}$/.test(barcode)) { st.textContent = 'Código de barras inválido (sem espaços, de 1 a 64 caracteres).'; return; }
      try {
        const askVariant = f.elements.ask_variant.checked, mode = askVariant ? f.elements.variant_stock.value : 'model';
        const body = { name, price_cents: price, cost_cents: cost, stock_qty: askVariant && mode === 'model' ? null : stock, ask_variant: askVariant, variant_stock: mode, cashback: f.elements.cashback.checked, restock: f.elements.restock.checked }; if (!initial.generated_barcode) body.barcode = barcode;
        // Mudou de "por modelo" para "no total": o estoque do produto é o que foi digitado agora.
        const p = editing ? await adminApi('/store/products/' + initial.id, 'PATCH', body, `Editar "${initial.name}" pede a senha do admin.`) : await api('/store/products', 'POST', body);
        $('editorDialog').close(); feedback(`Produto ${editing ? 'atualizado' : 'cadastrado'}: ${p.name} · ${brl(p.price_cents)}.`);
        if (onSaved) onSaved(p);
      } catch (err) { st.textContent = err.message; }
    };
  }
  // Editar produto já cadastrado: pede a senha do admin antes de abrir (e de novo ao salvar, se passar de 15 min).
  async function editProduct(p, onSaved) {
    if (!adminGrant || adminGrant.until < Date.now()) { adminGrant = null; if (!(await askAdmin(`Editar "${p.name}" pede a senha do admin.`))) return; }
    productDialog(p, onSaved);
  }

  // ---------------- Código de barras e etiquetas ----------------
  // EAN-13 para códigos de 13 dígitos válidos (os gerados pelo sistema); Code 128 para os demais.
  const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
  const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
  const EAN_P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
  const validEan13 = c => /^\d{13}$/.test(c) && Number(c[12]) === (10 - (c.slice(0, 12).split('').reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10;
  function barcodeModules(code) {
    if (validEan13(code)) {
      const d = code.split('').map(Number), par = EAN_P[d[0]];
      let bits = '101'; for (let i = 1; i <= 6; i++) bits += (par[i - 1] === 'L' ? EAN_L : EAN_G)[d[i]];
      bits += '01010'; for (let i = 7; i <= 12; i++) bits += EAN_R[d[i]]; bits += '101';
      return { bits, ean: true };
    }
    const vals = [104, ...[...code].map(ch => ch.charCodeAt(0) - 32)];
    vals.push(vals.reduce((a, v, i) => a + v * (i || 1), 0) % 103, 106);
    let bits = ''; for (const v of vals) [...C128[v]].forEach((w, i) => { bits += (i % 2 ? '0' : '1').repeat(Number(w)); });
    return { bits, ean: false };
  }
  function barcodeSvg(code, height = 50) {
    const { bits, ean } = barcodeModules(code), quiet = ean ? 9 : 10, w = bits.length + quiet * 2;
    let rects = '', x = 0;
    while (x < bits.length) { if (bits[x] === '1') { let e = x; while (bits[e] === '1') e++; rects += `<rect x="${x + quiet}" y="0" width="${e - x}" height="${height}"/>`; x = e; } else x++; }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" class="bc">${rects}</svg>`;
  }
  // Imprime etiquetas de um ou vários produtos na mesma página: folha A4 (3 colunas) ou impressora de etiquetas
  // (uma por página, 50×30 mm). Na A4 dá para pular as posições já usadas de uma folha aproveitada.
  // items: [{ p: produto, n: quantidade }]
  function printLabelSheet(items, title) {
    items = items.filter(x => x.p?.barcode && x.n > 0).map(x => ({ p: x.p, n: Math.max(1, Math.min(500, x.n | 0)) }));
    if (!items.length) { feedback('Nenhuma etiqueta para imprimir (produto sem código de barras?).', true); return false; }
    const total = items.reduce((a, x) => a + x.n, 0);
    if (total > 1500) { feedback('No máximo 1.500 etiquetas por vez.', true); return false; }
    const w = window.open('', '_blank'); if (!w) { feedback('Libere pop-ups para imprimir as etiquetas.', true); return false; }
    const label = p => `<div class="lb"><div class="nm">${esc(p.name)}</div><div class="pr">${brl(p.price_cents)}</div>${barcodeSvg(p.barcode)}<div class="cd">${esc(p.barcode)}</div></div>`;
    const labels = items.map(x => label(x.p).repeat(x.n)).join('');
    const name = title || (items.length === 1 ? items[0].p.name : `${items.length} produtos`);
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas · ${esc(name)}</title><style id="pg"></style><style>
      *{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff}
      .bar{padding:10px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-bottom:1px solid #ddd;font-size:14px}.bar button{font:inherit;padding:8px 14px;cursor:pointer}.bar input[type=number]{width:60px;font:inherit;padding:4px}
      .lb{display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;text-align:center;break-inside:avoid;page-break-inside:avoid}
      .nm{font-size:10pt;font-weight:700;line-height:1.15;max-height:2.3em;overflow:hidden;width:100%}.pr{font-size:13pt;font-weight:700;margin:1mm 0}.bc{width:100%;height:12mm;fill:#000}.cd{font-size:8pt;letter-spacing:.5px}
      body.a4 .sheet{display:grid;grid-template-columns:repeat(3,1fr);gap:0}body.a4 .lb{height:33.9mm;padding:2mm 4mm;border:1px dashed #ccc}body.a4 .skip{height:33.9mm;border:1px dashed #eee;background:repeating-linear-gradient(45deg,#fafafa 0 6px,#f0f0f0 6px 12px)}
      body.th .lb{width:50mm;height:30mm;padding:1.5mm 2mm;page-break-after:always}body.th .bc{height:10mm}body.th .skip,body.th .askip{display:none}
      @media print{.bar{display:none}body.a4 .lb{border-color:transparent}body.a4 .skip{border-color:transparent;background:none}}
    </style></head><body class="a4"><div class="bar"><b>${total} etiqueta(s) · ${esc(name)}</b>
      <label><input type="radio" name="fmt" value="a4" checked> Folha A4 (3 por linha)</label><label><input type="radio" name="fmt" value="th"> Impressora de etiquetas 50×30 mm</label>
      <label class="askip">Pular <input type="number" id="skip" min="0" max="80" value="0"> posições já usadas da folha</label>
      <button onclick="print()">Imprimir</button></div><div class="sheet"><span id="skips" style="display:contents"></span>${labels}</div>
      <script>const pg=document.getElementById('pg');const set=v=>{document.body.className=v;pg.textContent=v==='th'?'@page{size:50mm 30mm;margin:0}':'@page{size:A4;margin:10mm 7mm}'};document.querySelectorAll('[name=fmt]').forEach(r=>r.onchange=()=>set(r.value));set('a4');
      const sk=document.getElementById('skip');sk.oninput=()=>{const n=Math.max(0,Math.min(80,parseInt(sk.value,10)||0));document.getElementById('skips').innerHTML='<div class="skip"></div>'.repeat(n)};<\/script></body></html>`);
    w.document.close();
    return true;
  }
  const printLabels = (p, count) => printLabelSheet([{ p, n: count }]);
  const queueLabels = async (p, n) => {
    try { await api('/store/labels', 'POST', { product_id: p.id, add: n }); feedback(`${n} etiqueta(s) de ${p.name} na fila. Imprima pela aba "Etiquetas".`); return true; }
    catch (err) { feedback(err.message, true); return false; }
  };
  // Escolha de etiquetas ao cadastrar ou dar entrada: nenhuma, 1 só (produto fixo na loja) ou uma por unidade;
  // e imprimir agora ou juntar na fila (para não gastar uma folha só com este produto). A escolha fica lembrada.
  const LAB_KEY = 'fp_label_choice';
  const savedLab = () => { try { return JSON.parse(localStorage.getItem(LAB_KEY) || 'null'); } catch { return null; } };
  function labelChoiceHtml(defaultHow = 'none') {
    const s = savedLab(), how = s?.how || defaultHow, queue = !!s?.queue;
    const opt = (v, t) => `<label><input type="radio" name="lab_how" value="${v}"${how === v ? ' checked' : ''}> ${t}</label>`;
    return `<fieldset class="fs-labchoice"><legend>Etiquetas</legend>${opt('none', 'Não imprimir')}${opt('one', '1 etiqueta só <small>(o produto fica fixo na loja com o código; vende pela quantidade)</small>')}${opt('each', '1 etiqueta por unidade')}
      <label class="fs-check fs-labqueue"><input type="checkbox" name="lab_queue"${queue ? ' checked' : ''}> Juntar na fila e imprimir depois com outros produtos <small>(aba "Etiquetas")</small></label></fieldset>`;
  }
  // Depois de salvar: imprime ou põe na fila conforme a escolha. n = unidades que chegaram.
  async function applyLabelChoice(form, p, n) {
    const how = form.querySelector('[name=lab_how]:checked')?.value || 'none', queue = !!form.querySelector('[name=lab_queue]')?.checked;
    try { localStorage.setItem(LAB_KEY, JSON.stringify({ how, queue })); } catch {}
    if (how === 'none' || !p?.barcode) return;
    const qty = how === 'one' ? 1 : Math.max(0, n | 0); if (!qty) return;
    if (queue) await queueLabels(p, qty); else printLabels(p, qty);
  }
  function labelsDialog(p, defaultQty, title) {
    openDialog(`${header(title || 'Imprimir etiquetas')}<form id="fsLab"><p class="nv-help"><b>${esc(p.name)}</b> · ${brl(p.price_cents)} · código ${esc(p.barcode)}${p.stock_qty != null ? ` · estoque ${p.stock_qty}` : ''}</p>
      <label class="nv-field">Quantas etiquetas?<input name="n" inputmode="numeric" value="${defaultQty || 1}"></label>
      <p class="nv-help">Vários produtos iguais com o mesmo código? Uma etiqueta basta: deixe o produto fixo na loja e venda pela quantidade.</p>
      <div class="fs-row"><button class="nv-button">${FPIcon('printer')}Imprimir agora</button><button type="button" class="nv-button secondary" id="fsLabQueue">${FPIcon('tag')}Pôr na fila (imprimir junto com outros)</button></div></form>`);
    const qty = () => Math.max(1, Math.min(500, Number($('fsLab').elements.n.value) || 1));
    $('fsLab').onsubmit = e => { e.preventDefault(); printLabels(p, qty()); };
    $('fsLabQueue').onclick = async () => { if (await queueLabels(p, qty())) $('editorDialog').close(); };
  }

  // Fila de etiquetas: escolhe produtos e quantidades e imprime tudo na mesma folha.
  async function labelsTab(box) {
    let rows = []; try { rows = await api('/store/labels'); } catch (err) { box.textContent = err.message; return; }
    const sel = new Set(rows.map(r => r.id));
    box.innerHTML = `<p class="nv-help">Junte etiquetas de vários produtos e imprima tudo numa folha só. Produtos entram aqui pela opção "Juntar na fila" ao cadastrar, pelo botão "Etiquetas" da lista ou bipando/buscando abaixo.</p>
      <div class="fs-sugg"><label class="nv-field">Adicionar produto<input id="fsLbQ" placeholder="Bipe o código ou digite o nome" autocomplete="off" enterkeyhint="go"></label><div id="fsLbSug" class="fs-results fs-drop"></div></div>
      <div id="fsLbList" class="nv-list"></div><div id="fsLbFoot"></div>`;
    const list = $('fsLbList'), foot = $('fsLbFoot'), q = $('fsLbQ'), sug = $('fsLbSug');
    const reload = async () => { try { rows = await api('/store/labels'); } catch (err) { feedback(err.message, true); return; } rows.forEach(r => { if (!known.has(r.id)) { sel.add(r.id); known.add(r.id); } }); draw(); };
    const known = new Set(rows.map(r => r.id));
    const setQty = async (r, n) => { try { const u = await api('/store/labels', 'POST', { product_id: r.id, qty: n }); Object.assign(r, u); } catch (err) { feedback(err.message, true); } };
    const draw = () => {
      if (!list.isConnected) return;
      rows = rows.filter(r => r.labels_pending > 0);
      list.innerHTML = rows.map(r => `<div class="fs-sale fs-lbrow" data-lb="${r.id}"><label class="fs-lbchk"><input type="checkbox" data-lb-sel${sel.has(r.id) ? ' checked' : ''} aria-label="Imprimir ${esc(r.name)}"></label>
        <div class="fs-grow"><b>${esc(r.name)}</b><br><small>${brl(r.price_cents)} · ${esc(r.barcode)}${r.stock_qty != null ? ` · estoque ${r.stock_qty}` : ''}</small></div>
        <span class="fs-qq"><button type="button" data-lb-q="-1" aria-label="Menos etiquetas de ${esc(r.name)}">−</button><input class="fs-qn" type="number" inputmode="numeric" min="1" max="500" value="${r.labels_pending}" aria-label="Etiquetas de ${esc(r.name)}"><button type="button" data-lb-q="1" aria-label="Mais etiquetas de ${esc(r.name)}">+</button></span>
        <button type="button" class="fs-cart-del" data-lb-del aria-label="Tirar ${esc(r.name)} da fila">${FPIcon('x')}</button></div>`).join('') || '<p class="nv-help">A fila está vazia.</p>';
      const chosen = rows.filter(r => sel.has(r.id)), n = chosen.reduce((a, r) => a + r.labels_pending, 0);
      foot.innerHTML = rows.length ? `<div class="fs-row fs-lbfoot"><label class="fs-check fs-grow"><input type="checkbox" id="fsLbAll"${chosen.length === rows.length ? ' checked' : ''}> Todos</label>
        <b>${n} etiqueta(s) de ${chosen.length} produto(s)${n ? ` · cerca de ${Math.ceil(n / 24)} folha(s) A4` : ''}</b><button type="button" class="nv-button" id="fsLbPrint"${n ? '' : ' disabled'}>${FPIcon('printer')}Imprimir selecionadas</button></div><div id="fsLbDone"></div>` : '';
      list.querySelectorAll('[data-lb]').forEach(el => {
        const r = rows.find(x => x.id === el.dataset.lb), inp = el.querySelector('.fs-qn');
        el.querySelector('[data-lb-sel]').onchange = e => { e.target.checked ? sel.add(r.id) : sel.delete(r.id); draw(); };
        el.querySelectorAll('[data-lb-q]').forEach(b => b.onclick = async () => { const v = Math.max(1, Math.min(500, r.labels_pending + Number(b.dataset.lbQ))); if (v !== r.labels_pending) { await setQty(r, v); draw(); } });
        inp.onchange = async () => { const v = Math.max(1, Math.min(500, Number(inp.value) || 1)); await setQty(r, v); draw(); };
        el.querySelector('[data-lb-del]').onclick = async () => { await setQty(r, 0); sel.delete(r.id); draw(); };
      });
      if ($('fsLbAll')) $('fsLbAll').onchange = e => { rows.forEach(r => e.target.checked ? sel.add(r.id) : sel.delete(r.id)); draw(); };
      if ($('fsLbPrint')) $('fsLbPrint').onclick = () => {
        const items = rows.filter(r => sel.has(r.id)); if (!printLabelSheet(items.map(r => ({ p: r, n: r.labels_pending })))) return;
        $('fsLbDone').innerHTML = `<div class="fs-last"><div>As etiquetas abriram em outra janela. <b>Saíram certinho?</b></div><div class="fs-actions"><button type="button" class="nv-button" id="fsLbClear">Sim, tirar da fila</button><button type="button" class="nv-button secondary" id="fsLbKeep">Não, manter na fila</button></div></div>`;
        $('fsLbClear').onclick = async () => { try { await api('/store/labels/printed', 'POST', { product_ids: items.map(r => r.id) }); feedback('Etiquetas impressas saíram da fila.'); items.forEach(r => { r.labels_pending = 0; sel.delete(r.id); }); draw(); } catch (err) { feedback(err.message, true); } };
        $('fsLbKeep').onclick = () => { $('fsLbDone').innerHTML = ''; };
      };
    };
    const add = async p => { if (!p.barcode) { feedback(`${p.name} não tem código de barras. Use "Gerar códigos" ou edite o produto.`, true); return; }
      try { const u = await api('/store/labels', 'POST', { product_id: p.id, add: 1 }); beep(true); sel.add(u.id); known.add(u.id); q.value = ''; sug.innerHTML = ''; await reload(); q.focus(); } catch (err) { feedback(err.message, true); beep(false); } };
    let timer, found = [];
    const search = async () => { const t = q.value.trim(); if (t.length < 2) { sug.innerHTML = ''; return []; }
      try { found = (await api('/store/products?q=' + encodeURIComponent(t))).filter(p => p.barcode).slice(0, 8); } catch { return []; }
      if (q.value.trim() !== t) return found;
      sug.innerHTML = found.map((p, i) => `<button type="button" data-lb-add="${i}"><b>${esc(p.name)}</b> <small>${brl(p.price_cents)} · ${esc(p.barcode)}</small></button>`).join('') || '<p class="nv-help">Nenhum produto com código de barras encontrado.</p>';
      sug.querySelectorAll('[data-lb-add]').forEach(b => b.onclick = () => add(found[Number(b.dataset.lbAdd)])); return found; };
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 220); };
    q.onkeydown = async e => { if (e.key !== 'Enter') return; e.preventDefault(); clearTimeout(timer); const t = q.value.trim(); if (!t) return;
      if (looksLikeCode(t) && !/\s/.test(t)) { try { return add(await api('/store/products/barcode/' + encodeURIComponent(t))); } catch (err) { if (err.status !== 404) { feedback(err.message, true); return; } } }
      const r = await search(); if (r.length === 1) add(r[0]); };
    draw(); q.focus();
  }

  // Histórico (log) do estoque: toda entrada, venda, cancelamento, ajuste, correção, exclusão e reativação.
  let logFilter = null; // { product_id, name } quando aberto pelo botão "Histórico" de um produto
  const LOG_KIND = { entry: 'Entrada', sale: 'Venda', cancel: 'Venda cancelada', adjust: 'Ajuste', edit: 'Correção no cadastro', restore: 'Reativado', delete: 'Excluído' };
  async function logTab(box) {
    const today = new Date(), ymdLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const from0 = new Date(today); from0.setDate(from0.getDate() - 30);
    box.innerHTML = `${logFilter ? `<p class="fs-picked"><span>Só o produto <b>${esc(logFilter.name)}</b></span><button type="button" class="nv-button secondary fs-small" id="fsLogAll">Ver todos</button></p>` : ''}
      <form id="fsLogF" class="fs-row fs-logf" autocomplete="off">${logFilter ? '' : '<label class="nv-field fs-grow">Produto<input name="q" type="search" placeholder="Nome, modelo ou código"></label>'}
        <label class="nv-field">Tipo<select name="kind"><option value="">Todos</option>${Object.entries(LOG_KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="nv-field">De<input name="from" type="date" value="${logFilter ? '' : ymdLocal(from0)}"></label><label class="nv-field">Até<input name="to" type="date"></label></form>
      <div class="fs-logwrap"><table class="fs-log"><thead><tr><th>Quando</th><th>Produto</th><th>Movimento</th><th class="n">Qtd.</th><th class="n">Estoque</th><th>Quem</th></tr></thead><tbody id="fsLogBody"></tbody></table></div>
      <p class="nv-help" id="fsLogInfo"></p><button type="button" class="nv-button secondary" id="fsLogMore" hidden>Carregar mais</button>`;
    if ($('fsLogAll')) $('fsLogAll').onclick = () => { logFilter = null; logTab(box); };
    const f = $('fsLogF'), body = $('fsLogBody'); let last = null, timer, seq = 0;
    const qs = () => { const p = new URLSearchParams(); if (logFilter) p.set('product_id', logFilter.product_id); const t = f.elements.q?.value.trim(); if (t) p.set('q', t);
      ['kind', 'from', 'to'].forEach(k => { if (f.elements[k].value) p.set(k, f.elements[k].value); }); return p; };
    const n = v => v == null ? '—' : String(v);
    const row = m => { const when = new Date(m.created_at);
      const what = [m.kind === 'sale' || m.kind === 'cancel' ? (m.sale_number ? `venda #${m.sale_number}` : '') : '', m.unit_cost_cents != null && m.kind === 'entry' ? `custo ${brl(m.unit_cost_cents)} cada` : '', m.note && m.kind !== 'cancel' ? esc(m.note) : m.kind === 'cancel' && m.note ? esc(m.note.replace(/^Venda cancelada: /, 'motivo: ')) : ''].filter(Boolean).join(' · ');
      return `<tr><td>${dmy(m.created_at)}<br><small>${hhmm(m.created_at)}</small></td><td><b>${esc(m.name)}</b>${m.variant ? ` <span class="fs-var">${esc(m.variant)}</span>` : ''}${m.device_model ? ` <small>${esc(m.device_model)}</small>` : ''}${m.product_kind === 'part' ? ' <span class="fs-tag-svc">peça</span>' : ''}</td>
        <td>${LOG_KIND[m.kind] || m.kind}${what ? `<br><small>${what}</small>` : ''}</td><td class="n"><b class="${m.quantity < 0 ? 'fs-neg' : m.quantity > 0 ? 'fs-pos' : ''}">${m.quantity > 0 ? '+' : ''}${m.quantity}</b></td>
        <td class="n">${n(m.stock_before)} → <b>${n(m.stock_after)}</b></td><td>${esc(m.who || '—')}</td></tr>`; };
    const load = async more => {
      const my = ++seq, p = qs(); if (more && last) p.set('before', last);
      let r; try { r = await api('/store/stock/log?' + p); } catch (err) { $('fsLogInfo').textContent = err.message; return; }
      if (my !== seq || !body.isConnected) return;
      if (!more) body.innerHTML = '';
      body.insertAdjacentHTML('beforeend', r.rows.map(row).join(''));
      last = r.rows.length ? r.rows[r.rows.length - 1].created_at : last;
      $('fsLogMore').hidden = !r.more;
      $('fsLogInfo').textContent = body.children.length ? `${body.children.length} movimento(s)${r.more ? ' (há mais)' : ''}` : 'Nenhum movimento neste período.';
    };
    f.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(false), 250); };
    f.onsubmit = e => { e.preventDefault(); load(false); };
    $('fsLogMore').onclick = () => load(true);
    load(false);
  }
  // Valor do estoque: login e senha próprios (não ficam salvos; só na memória enquanto a página está aberta).
  let valueCreds = null;
  async function valueTab(box) {
    if (config?.admin_free) valueCreds = valueCreds || {}; // dono liberado: abre direto
    const ask = msg => {
      box.innerHTML = `<form id="fsValF" class="fs-valf" autocomplete="off"><p class="nv-help">${FPIcon('lock')} Área restrita: quanto vale o que está no estoque (custo, venda e lucro).</p>
        <label class="nv-field">Login<input name="login" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
        <label class="nv-field">Senha<input name="password" type="password" autocomplete="new-password" required></label>
        <button class="nv-button">Entrar</button><p role="alert" class="fs-neg" id="fsValErr">${msg ? esc(msg) : ''}</p></form>`;
      const f = $('fsValF'); f.elements.login.focus();
      f.onsubmit = async e => { e.preventDefault(); const b = f.querySelector('button'); b.disabled = true;
        valueCreds = { login: f.elements.login.value, password: f.elements.password.value }; await show(); };
    };
    const show = async () => {
      let d; try { d = await api('/store/stock/value', 'POST', valueCreds); }
      catch (err) { valueCreds = null; if (config?.admin_free) { box.innerHTML = `<p class="nv-help fs-neg">${esc(err.message)}</p>`; return; } return ask(err.message); }
      if (!box.isConnected) return;
      const P = d.products, pct = (a, b) => b > 0 ? (Math.round(a / b * 1000) / 10).toLocaleString('pt-BR') + '%' : '—';
      const nm = r => `${esc(r.name)}${r.variant ? ` <span class="fs-var">${esc(r.variant)}</span>` : ''}`;
      const table = (rows, cols) => rows.length ? `<div class="fs-logwrap"><table class="fs-log"><thead><tr><th>Produto</th>${cols.map(c => `<th class="n">${c[0]}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr><td>${nm(r)}</td>${cols.map(c => `<td class="n">${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="nv-help">Nenhum item.</p>';
      const profitCols = [['Qtd.', r => r.qty], ['Custo', r => brl(r.cost_cents)], ['Venda', r => brl(r.price_cents)],
        ['Lucro un.', r => `<b class="${r.unit_profit_cents < 0 ? 'fs-neg' : 'fs-pos'}">${brl(r.unit_profit_cents)}</b>`], ['Margem', r => r.margin_pct == null ? '—' : r.margin_pct.toLocaleString('pt-BR') + '%'], ['Lucro no estoque', r => brl(r.total_profit_cents)]];
      box.innerHTML = `<div class="fs-row fs-valhead"><p class="nv-help fs-grow">Só o que está cadastrado e ainda não foi vendido (estoque atual). Atualizado às ${hhmm(d.generated_at)}.</p>
          <button type="button" class="nv-button secondary fs-small" id="fsValRe">${FPIcon('refresh')}Atualizar</button><button type="button" class="nv-button secondary fs-small" id="fsValOut">${FPIcon('lock')}Sair</button></div>
        <div class="fs-valkpis">
          <div class="nv-card"><div class="nv-card-label">Em estoque</div><div class="nv-number">${P.units.toLocaleString('pt-BR')}</div><small>unidades · ${P.items} produto(s)</small></div>
          <div class="nv-card"><div class="nv-card-label">Preço de custo total</div><div class="nv-number">${brl(P.cost_cents)}</div><small>${P.without_cost.length ? `${P.without_cost.length} item(ns) sem custo ficaram fora` : 'todos com custo'}</small></div>
          <div class="nv-card"><div class="nv-card-label">Preço de venda total</div><div class="nv-number">${brl(P.sale_cents)}</div><small>se vender tudo pelo preço cadastrado</small></div>
          <div class="nv-card"><div class="nv-card-label">Lucro esperado</div><div class="nv-number ${P.profit_cents < 0 ? 'fs-neg' : 'fs-pos'}">${brl(P.profit_cents)}</div><small>margem ${pct(P.profit_cents, P.sale_with_cost_cents)} · itens com custo</small></div>
        </div>
        ${P.below_cost ? `<p class="fs-warn nv-help">${P.below_cost} item(ns) com preço de venda abaixo do custo.</p>` : ''}
        ${d.parts.items ? `<p class="nv-help">Peças de serviço (fora dos totais acima): ${d.parts.units} unidade(s), custo ${brl(d.parts.cost_cents)}${d.parts.without_cost ? ` · ${d.parts.without_cost} sem custo` : ''}.</p>` : ''}
        <h3 class="fs-valh">Maior lucro por unidade</h3>${table(d.top, profitCols)}
        <h3 class="fs-valh">Menor lucro por unidade</h3>${table(d.bottom, profitCols)}
        <h3 class="fs-valh">Onde está mais dinheiro parado (custo no estoque)</h3>${table(d.most_capital, [['Qtd.', r => r.qty], ['Custo un.', r => brl(r.cost_cents)], ['Custo no estoque', r => `<b>${brl(r.stock_cost_cents)}</b>`], ['Venda no estoque', r => brl(r.price_cents * r.qty)]])}
        ${P.without_cost.length ? `<h3 class="fs-valh">Sem preço de custo (fora do custo e do lucro)</h3>${table(P.without_cost, [['Qtd.', r => r.qty], ['Venda', r => brl(r.price_cents)]])}` : ''}`;
      $('fsValRe').onclick = show;
      $('fsValOut').onclick = () => { valueCreds = null; ask(''); };
    };
    if (valueCreds) show(); else ask('');
  }
  // Entrada de estoque (compra). Produto com modelos: informa o modelo. O custo entra no relatório de compras.
  function stockDialog(p, onDone, variantName = '') {
    const total = p.ask_variant && p.variant_stock === 'total';
    openDialog(`${header('Entrada de estoque')}<form id="fsStock" autocomplete="off"><p class="nv-help"><b>${esc(p.name)}</b>${p.ask_variant && !total ? '' : ` · estoque atual: <b>${p.stock_qty ?? 'não controla'}</b>`}${p.restock_pending ? ` · vendido e não reposto: <b>${p.restock_pending}</b>` : ''}</p>
      ${p.ask_variant ? `<label class="nv-field">Modelo${total ? ' <small class="nv-help">opcional · informe para tirar este modelo da reposição</small>' : ''}<input name="m" maxlength="80"${total ? '' : ' required'} list="fsStockVars" value="${esc(variantName)}" placeholder="${FP.ex('variant')}"></label><datalist id="fsStockVars"></datalist>
        <p class="nv-help">Vários modelos de uma vez? Use <button type="button" class="fs-link" id="fsStockMany">Lançar vários modelos</button>.</p>` : ''}
      <div class="fs-row"><label class="nv-field fs-grow">Quantidade que chegou<input name="n" inputmode="numeric" required placeholder="Ex.: 10"></label>
      <label class="nv-field fs-grow">Custo de cada (compra)<input name="cost" inputmode="decimal" value="${p.cost_cents != null ? centsText(p.cost_cents) : ''}" placeholder="0,00"></label></div>
      <small class="nv-help">Para corrigir para menos, use número negativo (ex.: −2). O custo entra no total de compras de estoque do relatório.</small>
      ${p.barcode ? labelChoiceHtml(p.generated_barcode && !p.ask_variant ? 'each' : 'none') : ''}
      <button class="nv-button">Somar ao estoque</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsStock');
    if (p.ask_variant) { $('fsStockMany').onclick = () => modelsDialog(p, onDone); api(`/store/products/${p.id}/variants`).then(rows => { const dl = $('fsStockVars'); if (dl) dl.innerHTML = rows.map(v => `<option value="${esc(v.name)}">`).join(''); }).catch(() => {}); (variantName || total ? f.elements.n : f.elements.m).focus(); }
    else f.elements.n.focus();
    f.onsubmit = async e => {
      e.preventDefault(); const n = Number(f.elements.n.value.replace('−', '-').trim()), st = f.querySelector('[role=status]');
      if (!Number.isInteger(n) || n === 0) { st.textContent = 'Informe a quantidade (número inteiro).'; return; }
      const costRaw = f.elements.cost.value.trim(), cost = costRaw ? parseMoney(costRaw) : null;
      if (costRaw && (!Number.isFinite(cost) || cost < 0)) { st.textContent = 'Custo inválido.'; return; }
      const body = { add: n, unit_cost_cents: cost }; if (p.ask_variant && f.elements.m.value.trim()) body.variant_name = f.elements.m.value.trim();
      if (p.ask_variant && !total && !body.variant_name) { st.textContent = 'Informe o modelo.'; return; }
      try { const r = await api(`/store/products/${p.id}/stock`, 'POST', body); feedback(r.variant && !total ? `Estoque de ${r.name} ${r.variant.name}: ${r.variant.stock_qty}.` : `Estoque de ${r.name}: ${r.stock_qty}.`); $('editorDialog').close(); if (n > 0) await applyLabelChoice(f, r, n); onDone?.(); }
      catch (err) { st.textContent = err.message; }
    };
  }
  // "Galaxy A12 = 5", "iPhone 11 x3", "A32: 2", "Moto G8<tab>4" (colado da planilha). Sem separador = 1 (o número faz parte do nome).
  const parseModelLines = text => {
    const merged = new Map();
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      const m = l.match(/^(.+?)\s*(?:[=:]|\t|\s[x×]\s*)\s*(-?\d{1,5})\s*(?:un\.?|unid\w*|p[çc]\w*)?$/i);
      const name = (m ? m[1] : l).replace(/\s+/g, ' ').trim().slice(0, 80), add = m ? Number(m[2]) : 1;
      if (!name || !add) continue;
      const k = name.toLowerCase(); merged.set(k, { variant_name: merged.get(k)?.variant_name || name, add: (merged.get(k)?.add || 0) + add });
    }
    return [...merged.values()];
  };
  // ---------------- Preços: reajuste em lote e preço por época do mês (senha do admin) ----------------
  const ROUNDING = [['none', 'Sem arredondar'], ['0.10', 'Arredondar para R$ 0,10'], ['0.50', 'Arredondar para R$ 0,50'], ['1.00', 'Arredondar para R$ 1,00']];
  const signPct = n => (n > 0 ? '+' : '') + String(n).replace('.', ',') + '%';
  const readPct = v => { const n = Number(String(v || '').replace('%', '').replace(',', '.').replace('−', '-').trim()); return Number.isFinite(n) && n !== 0 && n >= -90 && n <= 500 ? n : null; };
  // Lista de produtos com caixas de marcar; busca por nome ou código; "marcar todos desta busca".
  function productPicker(box, selected, onChange) {
    box.innerHTML = `<div class="fs-row"><input type="search" class="fs-grow" id="fsPkQ" placeholder="Buscar produto (ex.: capa, película)" aria-label="Buscar produto"><button type="button" class="nv-button secondary fs-small" id="fsPkAll">Marcar todos desta busca</button><button type="button" class="nv-button secondary fs-small" id="fsPkNone">Desmarcar todos</button></div>
      <p class="nv-help" id="fsPkCount"></p><div class="fs-pklist" id="fsPkList"></div>`;
    const input = $('fsPkQ'), list = $('fsPkList'); let rows = [], timer;
    const count = () => { $('fsPkCount').textContent = `${selected.size} produto(s) marcado(s).`; onChange?.(); };
    const draw = async () => {
      try { rows = await api('/store/products' + (input.value.trim() ? '?q=' + encodeURIComponent(input.value.trim()) : '')); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected) return;
      list.innerHTML = rows.map(p => `<label class="fs-pk"><input type="checkbox" value="${p.id}"${selected.has(p.id) ? ' checked' : ''}> <span>${esc(p.name)}</span> <small>${brl(p.seasonal_base_cents ?? p.price_cents)}</small></label>`).join('') || '<p class="nv-help">Nenhum produto.</p>';
      list.querySelectorAll('input').forEach(c => c.onchange = () => { c.checked ? selected.add(c.value) : selected.delete(c.value); count(); });
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(draw, 200); };
    $('fsPkAll').onclick = () => { rows.forEach(p => selected.add(p.id)); draw(); count(); };
    $('fsPkNone').onclick = () => { selected.clear(); draw(); count(); };
    draw(); count();
  }
  async function pricesTab(box) {
    box.innerHTML = `<section class="fs-pricesec"><h3 class="fs-valh">${FPIcon('wallet')} Reajuste em lote</h3>
      <p class="nv-help">Sobe (ou desce, com número negativo) o preço de venda de todos os produtos ou só dos escolhidos. Pede a senha do admin. Fica registrado e pode ser desfeito.</p>
      <form id="fsRep" autocomplete="off"><div class="fs-row"><label class="nv-field" style="flex:0 0 150px">Percentual<input name="pct" inputmode="decimal" required placeholder="Ex.: 10 ou -5"></label>
        <label class="nv-field fs-grow">Arredondamento<select name="round">${ROUNDING.map(([v, t]) => `<option value="${v}"${v === '0.50' ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
        <fieldset class="fs-varmode"><legend>Quais produtos</legend><label><input type="radio" name="scope" value="all" checked> Todos os produtos (peças de serviço ficam fora)</label><label><input type="radio" name="scope" value="selected"> Escolher produtos</label></fieldset>
        <div id="fsRepPick" hidden></div>
        <div class="fs-row"><button class="nv-button secondary" type="submit" data-act="preview">Ver prévia</button><button class="nv-button" type="submit" data-act="apply">Aplicar reajuste</button></div><p role="status" class="nv-help"></p></form>
      <div id="fsRepOut"></div><h3 class="fs-valh">Reajustes feitos</h3><div id="fsRepHist" class="nv-list"></div></section>
      <section class="fs-pricesec"><h3 class="fs-valh">${FPIcon('refresh')} Preço por época do mês</h3>
      <p class="nv-help">Ex.: do dia 1 ao 10 (quando o pessoal recebe) capas +10%; do dia 20 ao 30, películas −10%. Fora do período o preço volta ao normal sozinho. Um produto fica em uma regra por vez.</p>
      <div id="fsRules" class="nv-list"></div><button type="button" class="nv-button" id="fsRuleNew">+ Nova regra</button></section>`;
    const f = $('fsRep'), st = f.querySelector('[role=status]'), picked = new Set();
    let act = 'preview'; f.querySelectorAll('[data-act]').forEach(b => b.onclick = () => { act = b.dataset.act; });
    f.querySelectorAll('[name=scope]').forEach(r => r.onchange = () => { const sel = f.elements.scope.value === 'selected'; $('fsRepPick').hidden = !sel; if (sel && !$('fsRepPick').innerHTML) productPicker($('fsRepPick'), picked); });
    const hist = async () => {
      let rows = []; try { rows = await api('/store/price-batches'); } catch (err) { $('fsRepHist').textContent = err.message; return; }
      if (!$('fsRepHist')) return;
      $('fsRepHist').innerHTML = rows.map(b => `<div class="fs-sale${b.undone_at ? ' canceled' : ''}"><div><b>${signPct(b.percent)}</b> · ${b.scope === 'all' ? 'todos' : 'escolhidos'} · ${b.products_count} produto(s)<br><small>${new Date(b.created_at).toLocaleString('pt-BR')} · ${esc(b.created_by_name || '')}${b.undone_at ? ` · desfeito por ${esc(b.undone_by_name || '')}` : ''}</small></div>
        <div class="fs-sale-end">${b.undone_at ? '' : `<button type="button" class="nv-button secondary fs-small" data-undo="${b.id}">Desfazer</button>`}</div></div>`).join('') || '<p class="nv-help">Nenhum reajuste ainda.</p>';
      $('fsRepHist').querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
        if (!confirm('Voltar os preços de antes deste reajuste? Produtos com preço mudado depois ficam como estão.')) return;
        try { const r = await adminApi(`/store/price-batches/${b.dataset.undo}/undo`, 'POST', {}, 'Desfazer reajuste pede a senha do admin.'); feedback(`Reajuste desfeito: ${r.restored} produto(s) voltaram ao preço anterior.`); hist(); } catch (err) { if (!err.canceled) feedback(err.message, true); }
      });
    };
    f.onsubmit = async e => {
      e.preventDefault(); st.textContent = '';
      const percent = readPct(f.elements.pct.value); if (percent == null) { st.textContent = 'Percentual de −90 a 500 (diferente de zero).'; return; }
      const scope = f.elements.scope.value; if (scope === 'selected' && !picked.size) { st.textContent = 'Marque os produtos.'; return; }
      const body = { percent, rounding: f.elements.round.value, scope, ...(scope === 'selected' ? { product_ids: [...picked] } : {}) };
      try {
        if (act === 'apply' && !confirm(`Aplicar ${signPct(percent)} no preço de ${scope === 'all' ? 'TODOS os produtos' : picked.size + ' produto(s)'}?`)) return;
        const r = await adminApi('/store/products/reprice', 'POST', { ...body, preview: act !== 'apply' }, 'Reajuste de preços pede a senha do admin.');
        $('fsRepOut').innerHTML = `<p class="nv-help">${act === 'apply' ? `<b>Aplicado</b> em ${r.count} produto(s).` : `Prévia: ${r.count} produto(s). Nada foi mudado ainda.`}</p>
          <div class="fs-logwrap"><table class="fs-log"><thead><tr><th>Produto</th><th class="n">Antes</th><th class="n">Depois</th></tr></thead><tbody>${r.items.slice(0, 200).map(i => `<tr><td>${esc(i.name)}${i.seasonal ? ' <small class="fs-season">época ativa</small>' : ''}</td><td class="n">${brl(i.old_cents)}</td><td class="n"><b>${brl(i.new_cents)}</b></td></tr>`).join('')}</tbody></table></div>${r.count > 200 ? `<p class="nv-help">… e mais ${r.count - 200}.</p>` : ''}`;
        if (act === 'apply') { feedback(`Preços reajustados: ${r.count} produto(s).`); hist(); }
      } catch (err) { if (!err.canceled) st.textContent = err.message; }
    };
    const rules = async () => {
      let d; try { d = await api('/store/price-rules'); } catch (err) { $('fsRules').textContent = err.message; return; }
      if (!$('fsRules')) return;
      $('fsRules').innerHTML = d.rules.map(r => `<div class="fs-sale${r.active ? '' : ' canceled'}"><div><b>${esc(r.name)}</b> · <b>${signPct(r.percent)}</b> · dia ${r.day_from} a ${r.day_to}<br><small>${r.products.length} produto(s): ${r.products.slice(0, 4).map(p => esc(p.name)).join(', ')}${r.products.length > 4 ? '…' : ''}</small><br>
          <small>${!r.active ? 'Desligada' : r.in_window ? `<span class="fs-pos">Valendo hoje (dia ${d.today})</span>` : `Fora do período hoje (dia ${d.today})`}</small></div>
        <div class="fs-sale-end"><button type="button" class="nv-button secondary fs-small" data-rule-edit="${r.id}">Editar</button><button type="button" class="nv-button secondary fs-small" data-rule-on="${r.id}">${r.active ? 'Desligar' : 'Ligar'}</button><button type="button" class="nv-button secondary fs-small" data-rule-del="${r.id}">Excluir</button></div></div>`).join('') || '<p class="nv-help">Nenhuma regra ainda.</p>';
      const byId = id => d.rules.find(r => r.id === id);
      $('fsRules').querySelectorAll('[data-rule-edit]').forEach(b => b.onclick = () => ruleDialog(byId(b.dataset.ruleEdit)));
      $('fsRules').querySelectorAll('[data-rule-on]').forEach(b => b.onclick = async () => { const r = byId(b.dataset.ruleOn); try { await adminApi('/store/price-rules/' + r.id, 'PATCH', { active: !r.active }, 'Mudar regra de preço pede a senha do admin.'); rules(); } catch (err) { if (!err.canceled) feedback(err.message, true); } });
      $('fsRules').querySelectorAll('[data-rule-del]').forEach(b => b.onclick = async () => { if (!confirm('Excluir esta regra? Os preços voltam ao normal.')) return; try { await adminApi('/store/price-rules/' + b.dataset.ruleDel, 'DELETE', undefined, 'Excluir regra de preço pede a senha do admin.'); rules(); } catch (err) { if (!err.canceled) feedback(err.message, true); } });
    };
    const ruleDialog = (r = {}) => {
      const sel = new Set(r.product_ids || []);
      openDialog(`${header(r.id ? 'Editar regra de preço' : 'Nova regra de preço')}<form id="fsRuleF" autocomplete="off">
        <label class="nv-field">Nome<input name="name" maxlength="80" required value="${esc(r.name || '')}" placeholder="Ex.: Capas início do mês"></label>
        <div class="fs-row"><label class="nv-field" style="flex:0 0 120px">Do dia<input name="from" inputmode="numeric" required value="${r.day_from || ''}" placeholder="1"></label><label class="nv-field" style="flex:0 0 120px">Até o dia<input name="to" inputmode="numeric" required value="${r.day_to || ''}" placeholder="10"></label>
          <label class="nv-field" style="flex:0 0 150px">Percentual<input name="pct" inputmode="decimal" required value="${r.percent != null ? String(r.percent).replace('.', ',') : ''}" placeholder="10 ou -10"></label>
          <label class="nv-field fs-grow">Arredondamento<select name="round">${ROUNDING.map(([v, t]) => `<option value="${v}"${(r.rounding || '0.50') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
        <small class="nv-help">"25 a 5" atravessa a virada do mês. Dia 31 vale como último dia nos meses menores.</small>
        <div class="nv-field">Produtos<div id="fsRulePick"></div></div>
        <button class="nv-button">Salvar regra</button><p role="status" class="nv-help"></p></form>`);
      productPicker($('fsRulePick'), sel);
      const rf = $('fsRuleF'), rst = rf.querySelector('[role=status]');
      rf.onsubmit = async e => {
        e.preventDefault();
        const percent = readPct(rf.elements.pct.value), from = Number(rf.elements.from.value), to = Number(rf.elements.to.value);
        if (percent == null) { rst.textContent = 'Percentual de −90 a 500 (diferente de zero).'; return; }
        if (![from, to].every(n => Number.isInteger(n) && n >= 1 && n <= 31)) { rst.textContent = 'Dias de 1 a 31.'; return; }
        if (!sel.size) { rst.textContent = 'Marque os produtos.'; return; }
        const body = { name: rf.elements.name.value.trim(), percent, rounding: rf.elements.round.value, day_from: from, day_to: to, product_ids: [...sel] };
        try { await adminApi(r.id ? '/store/price-rules/' + r.id : '/store/price-rules', r.id ? 'PATCH' : 'POST', body, 'Regra de preço pede a senha do admin.'); $('editorDialog').close(); feedback('Regra salva.'); rules(); }
        catch (err) { if (!err.canceled) rst.textContent = err.message; }
      };
    };
    $('fsRuleNew').onclick = () => ruleDialog();
    hist(); rules();
  }

  // Vários modelos de uma vez: uma linha por modelo, "A12 5" ou "A12 = 5" (sem número = 1). Também aceita colar a lista.
  // Contado no total: soma tudo ao estoque do produto e tira cada modelo da reposição.
  function modelsDialog(p, onDone) {
    const total = p.variant_stock === 'total';
    openDialog(`${header('Lançar vários modelos · ' + esc(p.name))}<form id="fsMany" autocomplete="off">
      <p class="nv-help">Um modelo por linha; a quantidade vem depois de <b>=</b> (ou de um x). Ex.:<br><code>${esc(FP.ex('bulk')[0])}</code><br><code>${esc(FP.ex('bulk')[1])}</code><br><code>${esc(FP.ex('bulk')[2])}</code> (sem quantidade = 1)</p>
      <label class="nv-field">Modelos e quantidades<textarea name="t" rows="9" required placeholder="${esc(FP.ex('bulk').join('\n'))}"></textarea></label>
      <div class="fs-row"><label class="nv-field fs-grow">Custo de cada (compra)<input name="cost" inputmode="decimal" value="${p.cost_cents != null ? centsText(p.cost_cents) : ''}" placeholder="0,00"></label></div>
      <p class="nv-help" id="fsManyInfo"></p><button class="nv-button">Somar ao estoque</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsMany'), st = f.querySelector('[role=status]');
    const parse = () => parseModelLines(f.elements.t.value);
    f.oninput = () => { const it = parse(); $('fsManyInfo').innerHTML = it.length ? `${it.length} modelo(s), <b>${it.reduce((a, x) => a + x.add, 0)}</b> unidade(s)${total ? ` · estoque total passa de ${p.stock_qty ?? 0} para ${(p.stock_qty ?? 0) + it.reduce((a, x) => a + x.add, 0)}` : ''}.` : ''; };
    f.elements.t.focus();
    f.onsubmit = async e => {
      e.preventDefault(); const items = parse(); if (!items.length) { st.textContent = 'Escreva ao menos um modelo.'; return; }
      const costRaw = f.elements.cost.value.trim(), cost = costRaw ? parseMoney(costRaw) : null;
      if (costRaw && (!Number.isFinite(cost) || cost < 0)) { st.textContent = 'Custo inválido.'; return; }
      try { const r = await api(`/store/products/${p.id}/stock/models`, 'POST', { items, unit_cost_cents: cost }); $('editorDialog').close();
        feedback(`${r.name}: ${r.added} unidade(s) em ${items.length} modelo(s)${total ? ` · estoque total ${r.stock_qty}` : ''}.`); onDone?.(); }
      catch (err) { st.textContent = err.message; }
    };
  }
  // Modelos de um produto (película, capinha): estoque e reposição por modelo.
  async function variantsDialog(p, onBack) {
    let rows = []; try { rows = await api(`/store/products/${p.id}/variants`); } catch (err) { feedback(err.message, true); return; }
    const total = p.variant_stock === 'total', pending = rows.reduce((a, v) => a + v.restock_pending, 0);
    openDialog(`${header('Modelos · ' + esc(p.name))}<div class="fs-row"><button type="button" class="nv-button" id="fsVarMany">Lançar vários modelos</button><button type="button" class="nv-button secondary" id="fsVarAdd">+ Entrada de estoque</button>${pending ? `<button type="button" class="nv-button secondary" id="fsVarAllOk">Marcar tudo como reposto (${pending})</button>` : ''}<button type="button" class="nv-button secondary" id="fsVarBack">${FPIcon('back')}Produtos</button></div>
      <p class="nv-help">${total ? `Estoque contado no total: <b>${p.stock_qty ?? '—'}</b>. Cada venda pergunta o modelo, tira 1 do total e põe o modelo na lista de reposição.` : 'Os modelos aparecem aqui ao vender ou ao dar entrada no estoque.'} Os mais vendidos são sugeridos primeiro no caixa.</p>
      <div class="nv-list">${rows.map(v => `<div class="fs-sale"><div><b>${esc(v.name)}</b><br><small>${total ? '' : `Estoque: <b class="${v.stock_qty != null && v.stock_qty <= 0 ? 'fs-neg' : ''}">${v.stock_qty ?? '—'}</b> · `}vendidas: ${v.sold_count}${v.restock_pending ? ` · <span class="fs-neg">repor ${v.restock_pending}</span>` : ''}</small></div>
        <div class="fs-sale-end">${v.restock_pending ? `<button type="button" class="nv-button secondary fs-small" data-fs-vok="${v.id}">Reposto</button>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-vin="${esc(v.name)}">+ Estoque</button><button type="button" class="nv-button secondary fs-small" data-fs-vdel="${v.id}">Excluir</button></div></div>`).join('') || '<p class="nv-help">Nenhum modelo ainda.</p>'}</div>`);
    const again = async () => { try { Object.assign(p, (await api('/store/products?q=' + encodeURIComponent(p.barcode || p.name))).find(x => x.id === p.id) || {}); } catch { /* usa o que tem */ } variantsDialog(p, onBack); };
    $('fsVarAdd').onclick = () => stockDialog(p, again); $('fsVarBack').onclick = onBack; $('fsVarMany').onclick = () => modelsDialog(p, again);
    const restocked = async ids => { try { const r = await api(`/store/products/${p.id}/restocked`, 'POST', ids ? { variant_ids: ids } : {}); feedback(`${r.cleared} modelo(s) saíram da reposição.`); again(); } catch (err) { feedback(err.message, true); } };
    if ($('fsVarAllOk')) $('fsVarAllOk').onclick = () => { if (confirm('Marcar todos os modelos como repostos? O estoque não muda (para somar ao estoque use "Lançar vários modelos").')) restocked(); };
    document.querySelectorAll('[data-fs-vok]').forEach(b => b.onclick = () => restocked([b.dataset.fsVok]));
    document.querySelectorAll('[data-fs-vin]').forEach(b => b.onclick = () => stockDialog(p, again, b.dataset.fsVin));
    document.querySelectorAll('[data-fs-vdel]').forEach(b => b.onclick = async () => { if (!confirm('Tirar este modelo da lista de sugestões?')) return; try { await api(`/store/products/${p.id}/variants/${b.dataset.fsVdel}`, 'DELETE'); again(); } catch (err) { feedback(err.message, true); } });
  }
  // Reposição: o que foi vendido e ainda não teve entrada de estoque. Imprime para levar às compras.
  // Serviços: peças para repor (com os serviços que as usaram) e serviços feitos sem a peça escolhida,
  // com a peça sugerida pelo aparelho para confirmar (ou "não usou peça").
  async function restockServices(box, again) {
    let d; try { d = await api('/store/stock/restock/services'); } catch (err) { box.textContent = err.message; return; }
    if (!box.isConnected) return;
    const qty = p => p.restock_pending + (p.due_count || 0);
    const total = d.parts.reduce((a, p) => a + qty(p), 0), cost = d.parts.reduce((a, p) => a + (p.cost_cents || 0) * qty(p), 0);
    // Cada serviço (pago ou a receber) tem uma chave para abrir os detalhes e um endereço para ligar à peça.
    const keyOf = x => x.pending_id ? `p${x.pending_id}_${x.idx}` : `o${x.id}`;
    const urlOf = x => x.pending_id ? `/store/sales/pending/${x.pending_id}/items/${x.idx}/part` : `/store/sale-items/${x.id}/part`;
    const where = x => x.due ? `<span class="fs-tag-due">a receber nº ${x.pending_number}</span>` : `venda nº ${x.sale_number}`;
    const all = [];
    const use = u => { all.push(u); return `<button type="button" class="fs-link" data-peek-btn="${all.length - 1}">${dmy(u.created_at)} · ${where(u)}${u.customer_name ? ' · ' + esc(u.customer_name) : ''}${u.device_model ? ' · ' + esc(u.device_model) : ''}</button>`; };
    const exactOf = x => x.suggestions.filter(p => p.match === 'exact');
    const sure = d.unidentified.filter(x => exactOf(x).length === 1);
    const sug = (x, n) => x.suggestions.map((p, m) => `<button type="button" class="fs-chip${p.match === 'exact' && exactOf(x).length === 1 ? ' fs-chip-on' : ''}" data-link="${n}:${m}"><b>${esc(partLabel(p))}</b><small>${p.location ? esc(p.location) + ' · ' : ''}estoque ${p.stock_qty ?? '—'}${p.match === 'close' ? ' · parecido' : ''}</small></button>`).join('');
    const partsHtml = d.parts.map(p => { const btns = p.uses.map(use).join(' | '), first = all.length - p.uses.length;
      return `<div class="fs-sale"><div><b>${esc(partLabel(p))}</b><br><small>${p.location ? esc(p.location) + ' · ' : ''}estoque agora <b class="${p.stock_qty != null && p.stock_qty <= 0 ? 'fs-neg' : ''}">${p.stock_qty ?? '—'}</b>${p.cost_cents != null ? ' · custo ' + brl(p.cost_cents) : ''}${p.supplier_name ? ' · ' + esc(p.supplier_name) : ''}</small>
          ${p.uses.length ? `<br><small class="nv-help">Saiu em: ${btns}</small>${p.uses.map((u, i) => `<div class="fs-sale-peek" data-peek="${first + i}" hidden></div>`).join('')}` : ''}</div>
        <div class="fs-sale-end"><b class="fs-neg">saiu ${qty(p)} · repor</b>${p.due_count ? `<small class="nv-help">${p.due_count} a receber</small>` : ''}<button type="button" class="nv-button secondary fs-small" data-rs-in="${p.id}">Chegou</button></div></div>`; }).join('');
    const openHtml = d.unidentified.map((x, n) => { all.push(x); const k = all.length - 1;
      return `<div class="fs-sale fs-rs-open"><div class="fs-grow"><b>${esc(x.name)}</b> <small>${dmy(x.created_at)} ${hhmm(x.created_at)} · ${where(x)} · ${brl(x.unit_price_cents)}</small> <button type="button" class="nv-button secondary fs-small" data-peek-btn="${k}">${FPIcon('receipt')}Ver ${x.due ? 'a receber' : 'venda'}</button>
            <br><small>Cliente: ${x.customer_name ? custLink(x.customer_id, '<b>' + esc(x.customer_name) + '</b>') : 'sem cliente'} · Aparelho: ${x.device_model ? '<b>' + esc(x.device_model) + '</b>' : '<span class="fs-tag-warn">não informado</span>'}</small>
            ${x.description ? `<br><small>Escrito na venda: <i>${esc(x.description)}</i></small>` : ''}
            <div class="fs-sale-peek" data-peek="${k}" hidden></div>
            <div class="fs-hit-list">${sug(x, n)}<button type="button" class="fs-chip" data-pick="${n}"><b>Outra peça…</b></button><button type="button" class="fs-chip" data-none="${n}"><b>Não usou peça</b></button></div><div class="fs-sugg" data-pickbox="${n}"></div></div></div>`; }).join('');
    box.innerHTML = `<div class="fs-row"><p class="nv-help fs-grow">Peças (telas…) que saíram nos serviços, pagos ou <b>a receber</b>, e ainda não foram repostas. Somem quando a compra chegar (botão <b>Chegou</b>).</p><button type="button" class="nv-button" id="fsRsPrint"${d.parts.length ? '' : ' disabled'}>${FPIcon('printer')}Imprimir lista de reposição</button></div>
      ${d.parts.length ? `<p class="nv-help">${total} peça(s) para repor · custo estimado ${brl(cost)}</p>` : ''}
      <div class="nv-list">${partsHtml || '<p class="nv-help">Nenhuma peça para repor.</p>'}</div>
      ${d.unidentified.length ? `<h3 class="fs-rs-h">Serviços sem peça identificada (${d.unidentified.length})</h3>
        <div class="fs-row"><p class="nv-help fs-grow">Serviços de tela, bateria… sem a peça do estoque escolhida. Toque na peça usada para ela entrar na reposição. Nos pagos o estoque não muda (já foi contado); nos <b>a receber</b> a peça baixa do estoque quando o caixa receber.</p>${sure.length ? `<button type="button" class="nv-button secondary" id="fsRsAll">Confirmar as ${sure.length} marcadas</button>` : ''}</div>
        <div class="nv-list">${openHtml}</div>` : ''}`;
    const link = async (x, body) => { try { await api(urlOf(x), 'POST', body); } catch (err) { feedback(err.message, true); throw err; } };
    // Detalhes ali mesmo (abre e fecha). Venda paga: comprovante do servidor; a receber: o que está guardado nela.
    const peekPaid = r => { const when = new Date(r.created_at).toLocaleString('pt-BR', { timeZone: r.timezone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `<div class="fs-peek-h"><b>Venda nº ${r.sale_number}</b> · ${when}${r.canceled_at ? ' · <span class="fs-neg">cancelada: ' + esc(r.cancel_reason || '') + '</span>' : ''}</div>
        <div>Cliente: ${r.customer_name ? custLink(r.customer_id, '<b>' + esc(r.customer_name) + '</b>') + (r.customer_phone ? ' · ' + esc(r.customer_phone) : '') : 'sem cliente'}${r.seller_name ? ' · vendedor: ' + esc(r.seller_name) : ''}${r.order_number ? ' · pedido ' + esc(r.order_number) : ''}</div>
        ${r.description ? `<div>Escrito na venda: <i>${esc(r.description)}</i></div>` : ''}
        <table class="fs-peek-t">${r.items.map(i => `<tr><td>${i.quantity > 1 ? i.quantity + 'x ' : ''}${esc(i.name)}${i.service ? ' <span class="fs-tag-svc">serviço</span>' : ''}${i.warranty_days ? ` <small>garantia ${i.warranty_days} dias</small>` : ''}</td><td class="n">${i.gift ? 'brinde' : brl(i.total_cents)}</td></tr>`).join('')}
          ${r.discount_cents ? `<tr><td>Desconto</td><td class="n">−${brl(r.discount_cents)}</td></tr>` : ''}${r.cashback_used_cents ? `<tr><td>Cashback usado</td><td class="n">−${brl(r.cashback_used_cents)}</td></tr>` : ''}
          <tr class="fs-peek-tot"><td>Total pago</td><td class="n">${brl(r.total_cents)}</td></tr></table>
        <div>Pagamento: ${payLabel(r)}</div>
        <div class="fs-row"><button type="button" class="nv-button secondary fs-small" data-peek-print="${r.id}">${FPIcon('printer')}Imprimir comprovante</button>${r.customer_id ? `<button type="button" class="nv-button secondary fs-small" data-customer-history="${esc(r.customer_id)}">Histórico do cliente</button>` : ''}</div>`; };
    const peekDue = x => `<div class="fs-peek-h"><b>A receber nº ${x.pending_number}</b> · ${new Date(x.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · <span class="fs-tag-due">ainda não pago</span></div>
        <div>Cliente: ${x.customer_name ? custLink(x.customer_id, '<b>' + esc(x.customer_name) + '</b>') + (x.customer_phone ? ' · ' + esc(x.customer_phone) : '') : 'sem cliente'}</div>
        ${x.description ? `<div>Escrito: <i>${esc(x.description)}</i></div>` : ''}
        <table class="fs-peek-t">${(x.items || []).map(i => `<tr><td>${esc(i.name)}${i.device_model ? ' · ' + esc(i.device_model) : ''}</td><td class="n">${brl(i.total_cents)}</td></tr>`).join('')}
          <tr class="fs-peek-tot"><td>Total a receber</td><td class="n">${brl(x.total_cents)}</td></tr></table>
        <div class="fs-row">${x.customer_id ? `<button type="button" class="nv-button secondary fs-small" data-customer-history="${esc(x.customer_id)}">Histórico do cliente</button>` : ''}</div>`;
    box.querySelectorAll('[data-peek-btn]').forEach(b => b.onclick = async () => {
      const k = b.dataset.peekBtn, x = all[k], peek = box.querySelector(`[data-peek="${k}"]`); if (!peek || !x) return;
      if (!peek.hidden) { peek.hidden = true; return; }
      if (x.due) peek.innerHTML = peekDue(x);
      else { let r; try { r = await api(`/store/sales/${x.sale_id}/receipt`); } catch (err) { feedback(err.message, true); return; } peek.innerHTML = peekPaid(r); peek.querySelector('[data-peek-print]').onclick = () => printReceipt(r.id); }
      peek.hidden = false;
    });
    box.querySelectorAll('[data-link]').forEach(b => b.onclick = async () => { const [n, m] = b.dataset.link.split(':').map(Number), x = d.unidentified[n]; try { await link(x, { part_id: x.suggestions[m].id }); feedback('Peça ligada ao serviço e posta na reposição.'); again(); } catch { /* aviso já mostrado */ } });
    box.querySelectorAll('[data-none]').forEach(b => b.onclick = async () => { try { await link(d.unidentified[b.dataset.none], { none: true }); again(); } catch { /* aviso já mostrado */ } });
    box.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
      const x = d.unidentified[b.dataset.pick], pb = box.querySelector(`[data-pickbox="${b.dataset.pick}"]`);
      pb.innerHTML = '<input type="search" placeholder="Buscar peça: tela a32, bateria…" aria-label="Buscar a peça usada"><div class="fs-results fs-drop"></div>';
      const inp = pb.querySelector('input'), list = pb.querySelector('.fs-results'); let t;
      inp.oninput = () => { clearTimeout(t); t = setTimeout(async () => { let rows = []; try { rows = await api('/store/products?kind=part&q=' + encodeURIComponent(inp.value.trim())); } catch { return; }
        list.innerHTML = rows.slice(0, 10).map((p, n) => `<button type="button" data-n="${n}"><b>${esc(partLabel(p))}</b> <small>${p.location ? esc(p.location) + ' · ' : ''}estoque ${p.stock_qty ?? '—'}</small></button>`).join('') || '<p class="nv-help">Nenhuma peça encontrada.</p>';
        list.querySelectorAll('[data-n]').forEach(bb => bb.onclick = async () => { try { await link(x, { part_id: rows[bb.dataset.n].id }); again(); } catch { /* aviso já mostrado */ } }); }, 200); };
      inp.focus();
    });
    if ($('fsRsAll')) $('fsRsAll').onclick = async () => {
      let ok = 0; for (const x of sure) { try { await link(x, { part_id: exactOf(x)[0].id }); ok++; } catch { break; } }
      feedback(`${ok} serviço(s) ligados às peças e postos na reposição.`); again();
    };
    box.querySelectorAll('[data-rs-in]').forEach(b => b.onclick = () => { const p = d.parts.find(x => x.id === b.dataset.rsIn); stockDialog({ ...p, name: partLabel(p) }, again); });
    $('fsRsPrint').onclick = () => {
      const w = window.open('', '_blank'); if (!w) { feedback('Libere pop-ups para imprimir.', true); return; }
      w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Reposição de peças</title><style>body{font:13px Arial,sans-serif;margin:16px}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left}td.n,th.n{text-align:right}.ck{width:28px}.box{display:inline-block;width:12px;height:12px;border:1.5px solid #111;border-radius:2px}</style></head><body>
        <h1>Reposição de peças · ${esc(config?.name || '')}</h1><div>${new Date().toLocaleString('pt-BR')}</div>
        <table><thead><tr><th class="ck">OK</th><th>Peça</th><th>Aparelho</th><th>Lugar</th><th>Fornecedor</th><th class="n">Repor</th><th class="n">Estoque agora</th><th class="n">Custo estimado</th></tr></thead><tbody>
        ${d.parts.map(p => `<tr><td class="ck"><span class="box"></span></td><td>${esc(p.name)}</td><td>${esc(p.device_model || '')}</td><td>${esc(p.location || '')}</td><td>${esc(p.supplier_name || '')}</td><td class="n"><b>${qty(p)}</b>${p.due_count ? ` <small>(${p.due_count} a receber)</small>` : ''}</td><td class="n">${p.stock_qty ?? '—'}</td><td class="n">${p.cost_cents != null ? brl(p.cost_cents * qty(p)) : '—'}</td></tr>`).join('')}
        </tbody></table><p><b>Total estimado: ${brl(cost)}</b> (pelo custo cadastrado)</p><script>setTimeout(()=>print(),200)<\/script></body></html>`);
      w.document.close();
    };
  }
  // Cotação: peças zeradas + peças que saíram (reposição) numa lista só. Escolhe o fornecedor no topo e digita o preço de
  // cada peça nele (Enter vai para a próxima). Cada peça vai para o pedido do fornecedor mais barato.
  let quoteSupplier = '';
  async function quoteTab(box) {
    let all = [], rows = [], out = [], sups = [], parts = [];
    try { [all, sups, parts] = await Promise.all([api('/store/stock/quote'), api('/store/suppliers').catch(() => []), api('/store/products?kind=part').catch(() => [])]); } catch (err) { box.textContent = err.message; return; }
    if (!box.isConnected) return;
    const split = () => { rows = all.filter(r => r.in_quote); out = all.filter(r => !r.in_quote); };
    split();
    box.innerHTML = `<div class="fs-row"><label class="nv-field fs-grow">Lançar preços do fornecedor<input id="fsQSup" list="fsQSupList" maxlength="80" placeholder="Ex.: Chen" autocomplete="off" value="${esc(quoteSupplier)}"></label></div>
      <datalist id="fsQSupList">${sups.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>
      <p class="nv-help">Escolha o fornecedor e digite o preço de cada peça nele (Enter salva e vai para a próxima; apagar o preço tira esse fornecedor da peça). Depois troque o fornecedor e repita. Cada peça entra no pedido do fornecedor mais barato.</p>
      <div id="fsQOrders"></div><h4 class="fs-rs-h" id="fsQHead"></h4><div id="fsQList" class="nv-list"></div>
      <div class="fs-row" style="margin-top:12px"><label class="nv-field fs-grow">Incluir outra peça na cotação<input id="fsQAdd" list="fsQAddList" placeholder="Digite o modelo (ex.: Redmi 13C)" autocomplete="off"></label></div><datalist id="fsQAddList"></datalist>
      <div id="fsQOut"></div>`;
    const supIn = $('fsQSup'), list = $('fsQList');
    const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    const label = r => r.name + (r.device_model ? ' · ' + r.device_model : '');
    const priceIn = r => { const x = r.quotes.find(x => same(x.supplier_name, quoteSupplier)); return x ? (x.price_cents / 100).toFixed(2).replace('.', ',') : ''; };
    const drawOrders = () => {
      const by = new Map(), none = [];
      for (const r of rows) { const b = r.quotes[0]; if (!b) { none.push(r); continue; } if (!by.has(b.supplier_id)) by.set(b.supplier_id, { name: b.supplier_name, phone: b.phone, items: [] }); by.get(b.supplier_id).items.push({ r, price: b.price_cents }); }
      const groups = [...by.values()].sort((a, b) => b.items.length - a.items.length);
      const msg = g => `Pedido ${config?.name || ''}:\n` + g.items.map(({ r }) => `${r.order_qty}x ${label(r)}`).join('\n');
      $('fsQOrders').innerHTML = groups.length ? `<h4 class="fs-rs-h">Pedir em cada fornecedor (o mais barato)</h4><div class="nv-list">${groups.map((g, i) => `<div class="fs-sale fs-q-order"><div><b>${esc(g.name)}</b> · ${g.items.length} peça(s) · ${brl(g.items.reduce((t, x) => t + x.price * x.r.order_qty, 0))}<br>
        <small>${g.items.map(({ r, price }) => `${r.order_qty}× ${esc(label(r))} (${brl(price)})`).join('<br>')}</small></div>
        <div class="fs-sale-end">${waPhone(g.phone) ? `<a class="nv-button fs-small" target="_blank" rel="noopener" href="${esc(waLink(g.phone, msg(g)))}">WhatsApp</a>` : ''}<button type="button" class="nv-button secondary fs-small" data-q-copy="${i}">Copiar pedido</button></div></div>`).join('')}</div>
        ${none.length ? `<p class="nv-help">${none.length} peça(s) ainda sem preço em nenhum fornecedor.</p>` : ''}` : '';
      $('fsQOrders').querySelectorAll('[data-q-copy]').forEach(b => b.onclick = async () => feedback(await copyText(msg(groups[b.dataset.qCopy])) ? 'Pedido copiado: cole no WhatsApp do fornecedor.' : 'Não deu para copiar.', false));
    };
    const chipsHtml = r => {
      const best = r.quotes[0]?.price_cents;
      return r.quotes.map(x => `<span class="fs-q-chip${x.price_cents === best ? ' fs-q-best' : ''}">${esc(x.supplier_name)} ${brl(x.price_cents)}${x.price_cents === best ? ' · mais barato' : ''}</span>`).join('') || '<span class="fs-tag-warn">sem preço ainda</span>';
    };
    const rowHtml = r => {
      const chips = chipsHtml(r);
      return `<div class="fs-sale fs-q" data-q="${r.id}"><div><b>${esc(label(r))}</b><br><small>${r.location ? esc(r.location) + ' · ' : ''}estoque ${r.stock_qty ?? '—'}${r.restock_pending ? ` · <span class="fs-neg">saíram ${r.restock_pending} (repor)</span>` : ''}</small><div class="fs-q-prices">${chips}</div></div>
        <div class="fs-sale-end"><label class="fs-count">Pedir<input type="number" min="1" max="9999" inputmode="numeric" class="fs-q-qty" data-q-qty="${r.id}" value="${r.order_qty}" aria-label="Quantidade a pedir de ${esc(label(r))}"></label><button type="button" class="nv-button secondary fs-small" data-q-out="${r.id}" title="Tirar da cotação">Tirar</button>${quoteSupplier ? `<label class="fs-count">Preço na ${esc(quoteSupplier)}<input data-q-price="${r.id}" inputmode="decimal" placeholder="R$" value="${priceIn(r)}" aria-label="Preço de ${esc(label(r))} na ${esc(quoteSupplier)}"></label>` : '<small class="nv-help">Escolha o fornecedor acima</small>'}</div></div>`;
    };
    const paint = () => {
      drawOrders();
      $('fsQHead').textContent = `Peças para cotar (${rows.length})`;
      list.innerHTML = rows.map(rowHtml).join('') || '<p class="nv-help">Nenhuma peça zerada ou para repor.</p>';
      const inIds = new Set(rows.map(r => r.id));
      $('fsQAddList').innerHTML = parts.filter(p => !inIds.has(p.id)).map(p => `<option value="${esc(label(p))}">`).join('');
      $('fsQOut').innerHTML = out.length ? `<h4 class="fs-rs-h">Tiradas da cotação (${out.length})</h4><div class="nv-list">${out.map(r => `<div class="fs-sale"><div><b>${esc(label(r))}</b><br><small>${r.location ? esc(r.location) + ' · ' : ''}estoque ${r.stock_qty ?? '—'}</small></div><div class="fs-sale-end"><button type="button" class="nv-button secondary fs-small" data-q-in="${r.id}">Voltar para a cotação</button></div></div>`).join('')}</div>` : '';
      box.querySelectorAll('[data-q-out]').forEach(b => b.onclick = () => include(b.dataset.qOut, false));
      box.querySelectorAll('[data-q-in]').forEach(b => b.onclick = () => include(b.dataset.qIn, true));
      // Enter, Tab e Shift+Tab andam na mesma coluna (preço → preço da próxima peça; pedir → pedir da próxima).
      // O foco muda na hora; o salvamento vai por trás e só atualiza a linha (a lista não é redesenhada).
      const nav = (inp, attr, save) => inp.onkeydown = e => {
        if (e.key !== 'Enter' && e.key !== 'Tab') return;
        const col = [...list.querySelectorAll(`[${attr}]`)], to = col[col.indexOf(inp) + (e.shiftKey && e.key === 'Tab' ? -1 : 1)];
        if (to || e.key === 'Enter') e.preventDefault();
        save(inp); if (to) { to.focus(); to.select(); }
      };
      list.querySelectorAll('[data-q-qty]').forEach(inp => { nav(inp, 'data-q-qty', saveQty); inp.onchange = () => saveQty(inp); });
      list.querySelectorAll('[data-q-price]').forEach(inp => { nav(inp, 'data-q-price', save); inp.onchange = () => save(inp); });
    };
    const rowOf = id => list.querySelector(`[data-q="${id}"]`);
    const refreshRow = r => { const el = rowOf(r.id)?.querySelector('.fs-q-prices'); if (el) el.innerHTML = chipsHtml(r); drawOrders(); };
    const saveQty = async inp => {
      const id = inp.dataset.qQty, r = all.find(x => x.id === id), n = Number(inp.value);
      if (!Number.isInteger(n) || n < 1) { feedback('Quantidade a pedir: 1 ou mais.', true); inp.value = r.order_qty; return; }
      if (n === r.order_qty || inp.dataset.pending === String(n)) return;
      inp.dataset.pending = String(n); inp.classList.remove('fs-neg');
      try { const upd = await api(`/store/stock/quote/${id}/qty`, 'POST', { qty: n }); all[all.findIndex(x => x.id === id)] = upd; split(); refreshRow(upd); }
      catch (err) { inp.classList.add('fs-neg'); feedback(`${label(r)}: ${err.message}`, true); }
      finally { delete inp.dataset.pending; }
    };
    const save = async inp => {
      const id = inp.dataset.qPrice, r = all.find(x => x.id === id), raw = inp.value.trim(), cents = raw ? parseMoney(raw) : null;
      if (raw && (!Number.isFinite(cents) || cents < 0)) { inp.classList.add('fs-neg'); feedback(`${label(r)}: preço inválido. Ex.: 50 ou 52,90`, true); return; }
      const key = cents == null ? '' : String(cents);
      if ((priceIn(r) || '') === (cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',')) || inp.dataset.pending === key) return;
      inp.dataset.pending = key; inp.classList.remove('fs-neg');
      const sup = quoteSupplier;
      try {
        const upd = await api('/store/stock/quote/' + id, 'PUT', { supplier: sup, price_cents: cents });
        all[all.findIndex(x => x.id === id)] = upd; split(); refreshRow(upd);
        if (!sups.some(x => same(x.name, sup))) { sups.push({ name: sup }); $('fsQSupList').insertAdjacentHTML('beforeend', `<option value="${esc(sup)}">`); }
      } catch (err) { inp.classList.add('fs-neg'); feedback(`${label(r)}: ${err.message}`, true); }
      finally { delete inp.dataset.pending; }
    };
    const include = async (id, inc) => {
      try {
        const upd = await api(`/store/stock/quote/${id}/include`, 'POST', { include: inc }), i = all.findIndex(x => x.id === id);
        if (i >= 0) all[i] = upd; else all.push(upd);
        split(); feedback(`${label(upd)}: ${inc ? 'na cotação' : 'tirada da cotação'}.`); paint();
      } catch (err) { feedback(err.message, true); }
    };
    $('fsQAdd').onchange = () => { const v = $('fsQAdd').value.trim(), p = parts.find(x => same(label(x), v)); if (!p) return; $('fsQAdd').value = ''; include(p.id, true); };
    let timer;
    supIn.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { const v = supIn.value.trim().replace(/\s+/g, ' '); const known = sups.find(x => same(x.name, v)); quoteSupplier = known ? known.name : v; paint(); }, 250); };
    paint();
    if (!quoteSupplier) supIn.focus();
  }
  // Reposição em duas listas: Produtos (vendidos no caixa) e Serviços (peças que saíram nos serviços feitos).
  let restockView = 'product';
  async function restockTab(box) {
    const seg = `<div class="fs-chips fs-restock-view">${[['product', FPIcon('cart') + 'Produtos'], ['part', FPIcon('wrench') + 'Serviços'], ['quote', FPIcon('tag') + 'Cotação']].map(([k, t]) => `<button type="button" class="fs-chip${restockView === k ? ' fs-chip-on' : ''}" data-rv="${k}" aria-pressed="${restockView === k}"><b>${t}</b></button>`).join('')}</div>`;
    const bindSeg = () => box.querySelectorAll('[data-rv]').forEach(b => b.onclick = () => { restockView = b.dataset.rv; restockTab(box); });
    if (restockView === 'part') { box.innerHTML = seg + '<div id="fsRsSvc"><p class="nv-help">Carregando…</p></div>'; bindSeg(); return restockServices($('fsRsSvc'), () => restockTab(box)); }
    if (restockView === 'quote') { box.innerHTML = seg + '<div id="fsQuote"><p class="nv-help">Carregando…</p></div>'; bindSeg(); return quoteTab($('fsQuote')); }
    let rows = []; try { rows = await api('/store/stock/restock?kind=product'); } catch (err) { box.textContent = err.message; return; }
    // Agrupada por tipo (produto): a lista já vem em ordem; mesmo nome sem diferenciar maiúscula/acento fica no mesmo grupo.
    const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const groups = []; for (const r of rows) { const last = groups[groups.length - 1]; if (last && last.key === fold(r.name)) last.rows.push(r); else groups.push({ key: fold(r.name), name: r.name, rows: [r] }); }
    box.innerHTML = `${seg}<div class="fs-row"><p class="nv-help fs-grow">Produtos vendidos e ainda não repostos. Somem quando você dá entrada no estoque.</p><button type="button" class="nv-button" id="fsRestockPrint"${rows.length ? '' : ' disabled'}>${FPIcon('printer')}Imprimir lista de reposição</button></div>
      ${groups.map(g => `<h3 class="fs-rs-h">${esc(g.name)} <small class="nv-help">· ${g.rows.length > 1 ? g.rows.length + ' itens · ' : ''}repor ${g.rows.reduce((t, r) => t + r.pending, 0)}</small></h3>
      <div class="nv-list">${g.rows.map(r => `<div class="fs-sale"><div><b>${esc(r.variant || r.name)}</b><br><small>Estoque atual: ${r.stock_qty ?? '—'}${r.cost_cents != null ? ' · custo ' + brl(r.cost_cents) : ''}${r.supplier_name ? ' · fornecedor ' + esc(r.supplier_name) : ''}</small></div><div class="fs-sale-end"><b class="fs-neg">saiu ${r.pending} · repor</b></div></div>`).join('')}</div>`).join('') || '<p class="nv-help">Nada para repor.</p>'}`;
    bindSeg();
    if ($('fsRestockPrint')) $('fsRestockPrint').onclick = () => {
      const w = window.open('', '_blank'); if (!w) { feedback('Libere pop-ups para imprimir.', true); return; }
      const total = rows.reduce((a, r) => a + (r.cost_cents || 0) * r.pending, 0);
      w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Reposição de estoque</title><style>body{font:13px Arial,sans-serif;margin:16px}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left}td.n,th.n{text-align:right}tr.g td{border-top:2px solid #111}.ck{width:28px}.box{display:inline-block;width:12px;height:12px;border:1.5px solid #111;border-radius:2px}</style></head><body>
        <h1>Reposição de estoque · ${esc(config?.name || '')}</h1><div>${new Date().toLocaleString('pt-BR')}</div>
        <table><thead><tr><th class="ck">OK</th><th>Produto</th><th>Modelo</th><th>Fornecedor</th><th class="n">Repor</th><th class="n">Estoque atual</th><th class="n">Custo estimado</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr${i && fold(rows[i - 1].name) !== fold(r.name) ? ' class="g"' : ''}><td class="ck"><span class="box"></span></td><td>${esc(r.name)}</td><td>${esc(r.variant || '')}</td><td>${esc(r.supplier_name || '')}</td><td class="n"><b>${r.pending}</b></td><td class="n">${r.stock_qty ?? '—'}</td><td class="n">${r.cost_cents != null ? brl(r.cost_cents * r.pending) : '—'}</td></tr>`).join('')}
        </tbody></table><p><b>Total estimado: ${brl(total)}</b> (pelo custo cadastrado)</p><script>setTimeout(()=>print(),200)<\/script></body></html>`);
      w.document.close();
    };
  }

  // ---------------- Entrada rápida (cadastro e reposição em lote) ----------------
  // Bipa uma unidade e informa quantas chegaram. Código conhecido → soma ao estoque; desconhecido → cadastra com o código.
  // Digitar o nome sugere produtos já cadastrados (mesmo com estoque zerado ou excluídos), para não cadastrar de novo.
  // Bipar de novo o mesmo produto enquanto o formulário está aberto soma 1 na quantidade.
  let entryLog = []; // entradas feitas nesta tela desde que o painel abriu: { name, qty, cost_cents, isNew }
  function entryTab(box) {
    box.innerHTML = `<p class="nv-help">Bipe <b>uma</b> unidade e informe quantas chegaram. Produto novo é cadastrado com o código lido; produto já cadastrado só soma ao estoque. Sem código? Digite o nome: o sistema sugere os que já foram cadastrados.</p>
      <label class="nv-field">Produto<input id="fsEnScan" placeholder="Bipe o produto ou digite o nome" aria-label="Bipe o produto ou digite o nome" autocomplete="off" enterkeyhint="go"></label><div id="fsEnSug" class="fs-results"></div>
      <div id="fsEnForm"></div><div id="fsEnLog"></div>`;
    const scan = $('fsEnScan'), sug = $('fsEnSug'), formBox = $('fsEnForm');
    let timer, rows = [], current = null; // current: { product?, barcode } do formulário aberto
    const drawLog = () => {
      const el = $('fsEnLog'); if (!el) return;
      if (!entryLog.length) { el.innerHTML = ''; return; }
      const units = entryLog.reduce((s, e) => s + e.qty, 0), withCost = entryLog.filter(e => e.cost_cents != null), total = withCost.reduce((s, e) => s + e.qty * e.cost_cents, 0);
      el.innerHTML = `<div class="fs-row" style="margin-top:14px"><b class="fs-grow">Nesta entrada: ${entryLog.length} produto(s) · ${units} unidade(s)${withCost.length ? ' · custo ' + brl(total) : ''}</b><button type="button" class="nv-button secondary fs-small" id="fsEnClear">Limpar lista</button></div>
        <div class="nv-list">${entryLog.map(e => `<div class="fs-sale"><div><b>${esc(e.name)}</b>${e.isNew ? ' <span class="fs-tag-svc">novo</span>' : ''}<br><small>${e.cost_cents != null ? 'custo ' + brl(e.cost_cents) + ' cada' : 'sem custo'}${e.stock != null ? ' · estoque agora ' + e.stock : ''}</small></div><div class="fs-sale-end"><b>+${e.qty}</b></div></div>`).join('')}</div>`;
      $('fsEnClear').onclick = () => { entryLog = []; drawLog(); scan.focus(); };
    };
    const done = (name, qty, cost, isNew, stock) => {
      entryLog.unshift({ name, qty, cost_cents: cost, isNew, stock }); beep(true);
      feedback(`${isNew ? 'Cadastrado' : 'Entrada'}: ${qty}× ${name}${stock != null ? ' · estoque ' + stock : ''}.`);
      current = null; formBox.innerHTML = ''; sug.innerHTML = ''; scan.value = ''; drawLog(); scan.focus();
    };
    const cancel = () => { current = null; formBox.innerHTML = ''; scan.value = ''; sug.innerHTML = ''; scan.focus(); };
    // Leitor bipado com um formulário aberto: o mesmo produto soma 1; outro produto pede para terminar antes.
    // 000573 bipado = 573 cadastrado (só códigos numéricos).
    const sameCode = (a, b) => { a = String(a ?? '').trim(); b = String(b ?? '').trim(); if (!a || !b) return false; if (a === b) return true; const n = /^0*[1-9]\d*$/; return n.test(a) && n.test(b) && a.replace(/^0+/, '') === b.replace(/^0+/, ''); };
    const scannedWhileOpen = code => {
      const qty = formBox.querySelector('[name=n]'), st = formBox.querySelector('[role=status]');
      if (current && (sameCode(current.barcode, code) || sameCode(current.product?.barcode, code)) && qty) { qty.value = String((Number(qty.value) || 0) + 1); beep(true); if (st) st.textContent = ''; return true; }
      if (st) st.textContent = `Termine este produto (botão verde) ou cancele antes de bipar outro. Código lido: ${code}`; beep(false); return true;
    };
    // Quantidade nunca tem 8+ caracteres: é o leitor bipando um produto com o cursor neste campo.
    // O que estava digitado antes da rajada do leitor (teclas a menos de 60 ms) é a quantidade a manter.
    const trackQty = input => {
      let prev = input.value, stable = input.value, lastT = 0;
      input.addEventListener('input', () => { const now = Date.now(); if (now - lastT > 60) stable = prev; prev = input.value; lastT = now; });
      input.onkeydown = e => {
        if (e.key !== 'Enter') return; const v = input.value.trim();
        if (!(v.length >= 8 && /^[!-~]+$/.test(v) && /\d/.test(v))) return;
        e.preventDefault();
        const known = [current?.barcode, current?.product?.barcode].find(c => c && v.endsWith(c));
        const code = known || (stable && v.startsWith(stable) ? v.slice(stable.length) : v);
        const before = known ? v.slice(0, v.length - known.length) : stable;
        input.value = /^-?\d{0,5}$/.test(before.trim()) ? before.trim() : ''; prev = stable = input.value;
        scannedWhileOpen(known || code);
      };
    };
    const moneyOrNull = (raw, label, st) => { const s = raw.trim(); if (!s) return null; const v = parseMoney(s); if (!Number.isFinite(v) || v < 0) { st.textContent = label + ' inválido.'; return undefined; } return v; };

    // Produto já cadastrado: quantidade + custo (+ preço de venda, se mudou). Código bipado vai junto quando o produto não tinha.
    const stockForm = (p, code = '') => {
      current = { product: p, barcode: code || p.barcode || '' }; sug.innerHTML = '';
      const attach = code && !sameCode(code, p.barcode);
      formBox.innerHTML = `<form id="fsEnStock" class="fs-picked" style="display:block;margin-top:10px" autocomplete="off">
        <div class="fs-row"><p class="fs-grow"><b>${esc(p.name)}</b>${p.ask_variant && p.variant_stock !== 'total' ? '' : ` · estoque atual: <b>${p.stock_qty ?? 'não controla'}</b>`}${p.barcode ? `<br><small>${esc(p.barcode)}</small>` : ''}</p><button type="button" class="nv-button secondary fs-small" id="fsEnEdit" title="Editar nome, preços, código e estoque (senha do admin)">${FPIcon('lock')}Editar produto</button></div>
        ${attach ? `<p class="nv-help fs-warn">${p.barcode ? `Este produto tem o código <b>${esc(p.barcode)}</b>. Ao salvar, passa a usar <b>${esc(code)}</b>.` : `O código <b>${esc(code)}</b> será salvo neste produto: da próxima vez o leitor já reconhece.`}</p>` : ''}
        ${p.ask_variant ? `<label class="nv-field">Modelo${p.variant_stock === 'total' ? ' <small class="nv-help">opcional</small>' : ''}<input name="m" maxlength="80"${p.variant_stock === 'total' ? '' : ' required'} list="fsEnVars" placeholder="${FP.ex('variant')}"></label><datalist id="fsEnVars"></datalist>
          <p class="nv-help">Vários modelos? <button type="button" class="fs-link" id="fsEnMany">Lançar vários modelos de uma vez</button></p>` : ''}
        <div class="fs-row"><label class="nv-field" style="flex:0 0 170px">Quantidade que chegou<input name="n" inputmode="numeric" required placeholder="Ex.: 30"></label>
        <label class="nv-field fs-grow">Custo de cada<input name="cost" inputmode="decimal" value="${p.cost_cents != null ? centsText(p.cost_cents) : ''}" placeholder="0,00"></label>
        <label class="nv-field fs-grow">Preço de venda<input name="price" inputmode="decimal" value="${centsText(p.price_cents)}"${basic() ? ' readonly' : ''}></label></div>
        ${p.barcode || attach ? labelChoiceHtml(p.generated_barcode && !p.ask_variant ? 'each' : 'none') : ''}
        <div class="fs-row"><button class="nv-button">Somar ao estoque</button><button type="button" class="nv-button secondary" id="fsEnCancel">Cancelar</button></div><p role="status" class="nv-help"></p></form>`;
      const f = $('fsEnStock'), st = f.querySelector('[role=status]');
      $('fsEnCancel').onclick = cancel; trackQty(f.elements.n);
      $('fsEnEdit').onclick = () => editProduct(p, np => { feedback('Produto atualizado: ' + np.name + '.'); stockForm({ ...p, ...np }, code); });
      if ($('fsEnMany')) $('fsEnMany').onclick = () => modelsDialog(p, () => { cancel(); });
      if (p.ask_variant) { api(`/store/products/${p.id}/variants`).then(vs => { const dl = $('fsEnVars'); if (dl) dl.innerHTML = vs.map(v => `<option value="${esc(v.name)}">`).join(''); }).catch(() => {}); f.elements.m.focus(); }
      else f.elements.n.focus();
      f.onsubmit = async e => {
        e.preventDefault(); st.textContent = '';
        const n = Number(f.elements.n.value.replace('−', '-').trim());
        if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 99999) { st.textContent = 'Informe a quantidade (número inteiro).'; return; }
        const cost = moneyOrNull(f.elements.cost.value, 'Custo', st); if (cost === undefined) return;
        const price = moneyOrNull(f.elements.price.value, 'Preço de venda', st); if (price === undefined) return;
        const variant = p.ask_variant ? f.elements.m.value.trim() : ''; if (p.ask_variant && p.variant_stock !== 'total' && !variant) { st.textContent = 'Informe o modelo.'; return; }
        const btn = f.querySelector('button'); btn.disabled = true;
        try {
          const patch = {}; if (attach) patch.barcode = code; if (price != null && price !== p.price_cents) patch.price_cents = price;
          // Só pôr o código num produto que não tinha não pede senha; mudar preço ou trocar código pede a senha do admin.
          let prod = p; if (Object.keys(patch).length) prod = patch.price_cents != null || p.barcode ? await adminApi('/store/products/' + p.id, 'PATCH', patch, `Mudar ${patch.price_cents != null ? 'o preço' : 'o código'} de "${p.name}" pede a senha do admin.`) : await api('/store/products/' + p.id, 'PATCH', patch);
          const body = { add: n, unit_cost_cents: cost }; if (variant) body.variant_name = variant;
          const r = await api(`/store/products/${p.id}/stock`, 'POST', body);
          if (n > 0) await applyLabelChoice(f, { ...prod, ...r }, n);
          done(p.name + (variant ? ' ' + variant : ''), n, cost, false, r.variant && p.variant_stock !== 'total' ? r.variant.stock_qty : r.stock_qty);
        } catch (err) { st.textContent = err.message; btn.disabled = false; }
      };
    };

    // Produto novo: o nome digitado sugere cadastros parecidos (evita duplicar); tocar num deles vira entrada nele.
    const newForm = (init = {}) => {
      current = { barcode: init.barcode || '' }; sug.innerHTML = '';
      formBox.innerHTML = `<form id="fsEnNew" class="fs-picked" style="display:block;margin-top:10px" autocomplete="off">
        <p><b>Produto novo</b>${init.barcode ? ` · código <b>${esc(init.barcode)}</b> ainda não cadastrado` : ''}</p>
        <label class="nv-field">Código de barras<input name="barcode" maxlength="64" value="${esc(init.barcode || '')}" placeholder="Bipe a embalagem (opcional)"></label>
        <div class="fs-sugg"><label class="nv-field">Nome do produto<input name="name" maxlength="120" required value="${esc(init.name || '')}" placeholder="Ex.: Cabo USB Tipo-C 1m Kaidi"></label><div id="fsEnSame" class="fs-results"></div></div>
        <div class="fs-row"><label class="nv-field" style="flex:0 0 170px">Quantidade que chegou<input name="n" inputmode="numeric" required placeholder="Ex.: 30"></label>
        <label class="nv-field fs-grow">Custo de cada<input name="cost" inputmode="decimal" placeholder="0,00"></label>
        <label class="nv-field fs-grow">Preço de venda<input name="price" inputmode="decimal" required placeholder="0,00"></label></div>
        <p class="nv-help" id="fsEnMargin"></p>
        ${labelChoiceHtml('none')}
        <div class="fs-row"><button class="nv-button">Cadastrar e somar ao estoque</button><button type="button" class="nv-button secondary" id="fsEnCancel">Cancelar</button></div><p role="status" class="nv-help"></p></form>`;
      const f = $('fsEnNew'), st = f.querySelector('[role=status]'), same = $('fsEnSame');
      $('fsEnCancel').onclick = cancel; trackQty(f.elements.n);
      f.elements.barcode.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); current.barcode = f.elements.barcode.value.trim(); f.elements.name.focus(); } };
      f.elements.barcode.oninput = () => { current.barcode = f.elements.barcode.value.trim(); };
      let t2;
      f.elements.name.oninput = () => { clearTimeout(t2); t2 = setTimeout(async () => {
        const t = f.elements.name.value.trim(); if (t.length < 3) { same.innerHTML = ''; return; }
        let found = []; try { found = await api('/store/products?include_deleted=1&q=' + encodeURIComponent(t)); } catch { return; }
        if (!same.isConnected || f.elements.name.value.trim() !== t) return;
        found = found.slice(0, 6);
        same.innerHTML = found.length ? `<small class="nv-help">Já cadastrado? Toque para dar entrada nele em vez de criar outro:</small>` + found.map((p, i) => `<button type="button" data-en-same="${i}"><b>${esc(p.name)}</b> <small>${p.active ? `estoque ${p.stock_qty ?? '—'} · ${brl(p.price_cents)}` : 'excluído · reativar'}${p.barcode ? ' · ' + esc(p.barcode) : ''}</small></button>`).join('') : '';
        same.querySelectorAll('[data-en-same]').forEach(b => b.onclick = () => pick(found[Number(b.dataset.enSame)], f.elements.barcode.value.trim()));
      }, 250); };
      const showMargin = () => { const p = parseMoney(f.elements.price.value), c = parseMoney(f.elements.cost.value); const m = Number.isFinite(p) && Number.isFinite(c) ? margin(p, c) : null;
        $('fsEnMargin').innerHTML = m == null ? '' : `Lucro por unidade: <b class="${p - c < 0 ? 'fs-neg' : 'fs-pos'}">${brl(p - c)}</b> (${m}% do preço)`; };
      f.elements.price.oninput = showMargin; f.elements.cost.oninput = showMargin;
      (init.barcode || !init.name ? (init.barcode ? f.elements.name : f.elements.barcode) : f.elements.n).focus();
      if (init.name) f.elements.name.oninput();
      f.onsubmit = async e => {
        e.preventDefault(); st.textContent = '';
        const name = f.elements.name.value.trim(), barcode = f.elements.barcode.value.trim(), n = Number(f.elements.n.value.trim());
        if (name.length < 2) { st.textContent = 'Informe o nome do produto.'; return; }
        if (barcode && !/^[!-~]{1,64}$/.test(barcode)) { st.textContent = 'Código de barras inválido (sem espaços, de 1 a 64 caracteres).'; return; }
        if (!Number.isInteger(n) || n < 0 || n > 99999) { st.textContent = 'Informe a quantidade que chegou (número inteiro).'; return; }
        const price = parseMoney(f.elements.price.value); if (!Number.isFinite(price) || price < 0) { st.textContent = 'Informe o preço de venda.'; return; }
        const cost = moneyOrNull(f.elements.cost.value, 'Custo', st); if (cost === undefined) return;
        const btn = f.querySelector('button'); btn.disabled = true;
        try {
          const p = await api('/store/products', 'POST', { name, barcode, price_cents: price, cost_cents: cost, stock_qty: n });
          if (n > 0) await applyLabelChoice(f, p, n);
          done(p.name, n, cost, true, p.stock_qty);
        } catch (err) {
          btn.disabled = false; st.textContent = err.message;
          if (err.status === 409 && barcode) { try { const p = await api('/store/products/barcode/' + encodeURIComponent(barcode)); st.innerHTML = `Este código já é de <b>${esc(p.name)}</b>. <button type="button" class="nv-button secondary fs-small" id="fsEnUseIt">Dar entrada nele</button>`; $('fsEnUseIt').onclick = () => stockForm(p); } catch { /* fica a mensagem */ } }
        }
      };
    };

    // Escolha numa sugestão: excluído volta para a lista (com o cadastro antigo) e segue para a entrada.
    const pick = async (p, code = '') => {
      if (!p.active) {
        if (!confirm(`"${p.name}" foi excluído antes. Reativar com o cadastro antigo e dar entrada?`)) return;
        try { p = await api(`/store/products/${p.id}/restore`, 'POST', {}); } catch (err) { feedback(err.message, true); return; }
      }
      stockForm(p, code && !sameCode(code, p.barcode) ? code : '');
    };
    const handleCode = async code => {
      if (current) { scannedWhileOpen(code); scan.value = ''; return; }
      scan.value = ''; sug.innerHTML = '';
      try { const p = await api('/store/products/barcode/' + encodeURIComponent(code)); beep(true); stockForm(p); }
      catch (err) { if (err.status === 404) { beep(true); newForm({ barcode: code }); } else { feedback(err.message, true); beep(false); } }
    };
    const suggest = async () => {
      const t = scan.value.trim(); if (t.length < 2) { sug.innerHTML = ''; return []; }
      try { rows = (await api('/store/products?include_deleted=1&q=' + encodeURIComponent(t))).slice(0, 8); } catch (err) { sug.textContent = err.message; return []; }
      if (scan.value.trim() !== t) return rows;
      sug.innerHTML = rows.map((p, i) => `<button type="button" data-en-pick="${i}"><b>${esc(p.name)}</b> <small>${p.active ? `estoque ${p.ask_variant ? 'por modelo' : p.stock_qty ?? '—'} · ${brl(p.price_cents)}` : 'excluído · reativar'}${p.barcode ? ' · ' + esc(p.barcode) : ''}</small></button>`).join('')
        + `<button type="button" id="fsEnNewName">+ Cadastrar produto novo: <b>${esc(t)}</b></button>`;
      sug.querySelectorAll('[data-en-pick]').forEach(b => b.onclick = () => { scan.value = ''; pick(rows[Number(b.dataset.enPick)]); });
      $('fsEnNewName').onclick = () => { scan.value = ''; newForm({ name: t }); };
      return rows;
    };
    scan.oninput = () => { clearTimeout(timer); const t = scan.value.trim(); if (looksLikeCode(t) && /^\d{8,}$/.test(t)) { sug.innerHTML = ''; return; } timer = setTimeout(suggest, 220); };
    scan.onkeydown = async e => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); clearTimeout(timer); const t = scan.value.trim(); if (!t) return;
      if (looksLikeCode(t)) return handleCode(t);
      if (current) return;
      const found = await suggest(); if (found.length === 1) { scan.value = ''; pick(found[0]); }
    };
    // Cursor fora dos campos (depois de clicar num botão): a próxima tecla, inclusive do leitor, volta para o campo certo.
    const d = stockHost();
    if (!d.dataset.enKeys) {
      d.dataset.enKeys = '1';
      d.addEventListener('keydown', e => {
        const s = $('fsEnScan'); if (!s || e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return;
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
        ($('fsEnForm')?.querySelector('[name=n]') || s).focus();
      }, true);
    }
    drawLog(); scan.focus();
  }

  // Estoque abre como página (menu lateral "Estoque") ou como janela (botão "Estoque" dentro do Caixa).
  // Com a página na tela, tudo que "reabre o estoque" redesenha a página e fecha a janela por cima.
  let stockPage = null;
  const stockOnPage = () => !!stockPage?.isConnected;
  const stockHost = () => stockOnPage() ? stockPage : $('editorDialog');
  async function productsDialog(term = '', tab = 'list') {
    const tabs = [['list', 'Produtos'], ['entry', FPIcon('inbox') + 'Entrada rápida'], ['labels', FPIcon('tag') + 'Etiquetas'], ['parts', FPIcon('wrench') + 'Peças'], ['suppliers', FPIcon('truck') + 'Fornecedores'], ['gen', FPIcon('tag') + 'Gerar códigos'], ['restock', FPIcon('refresh') + 'Reposição'], ['log', FPIcon('receipt') + 'Histórico'], ['prices', FPIcon('wallet') + 'Preços'], ['value', FPIcon('lock') + 'Valor do estoque']];
    const body = `<div class="fs-tabs" role="tablist">${tabs.map(([k, v]) => `<button type="button" role="tab" data-ptab="${k}" aria-selected="${tab === k}">${v}</button>`).join('')}</div><div id="fsPTab"></div>`;
    if (stockOnPage()) { const d = $('editorDialog'); if (d.open) d.close(); stockPage.innerHTML = body; }
    else openDialog(header('Estoque') + body);
    stockHost().querySelectorAll('[data-ptab]').forEach(b => b.onclick = () => { if (b.dataset.ptab !== 'log') logFilter = null; productsDialog('', b.dataset.ptab); });
    const box = $('fsPTab');
    if (tab === 'labels') return labelsTab(box);
    if (tab === 'log') return logTab(box);
    if (tab === 'value') return valueTab(box);
    if (tab === 'prices') return pricesTab(box);
    if (tab === 'restock') return restockTab(box);
    if (tab === 'entry') return entryTab(box);
    if (tab === 'parts') return partsTab(box, term);
    if (tab === 'suppliers') return suppliersTab(box);
    if (tab === 'gen') {
      box.innerHTML = `<p class="nv-help">Para produto <b>sem código de barras</b>: o sistema cria o código, já cadastra o produto com o estoque e abre as etiquetas para imprimir (uma por unidade). Depois é só colar no produto: o leitor reconhece na venda e o estoque baixa sozinho.</p>
        <form id="fsGen" autocomplete="off"><label class="nv-field">Nome do produto<input name="name" maxlength="120" required placeholder="${FP.ex('product2')}"></label>
        <div class="fs-row"><label class="nv-field fs-grow">Preço de venda<input name="price" inputmode="decimal" required placeholder="0,00"></label><label class="nv-field fs-grow">Preço de custo<input name="cost" inputmode="decimal" placeholder="0,00"></label><label class="nv-field" style="flex:0 0 120px">Quantidade<input name="qty" inputmode="numeric" required value="1"></label></div>
        ${labelChoiceHtml('each')}<p class="nv-help" id="fsGenInfo"></p><button class="nv-button">Gerar código e cadastrar</button><p role="status" class="nv-help"></p></form>`;
      const f = $('fsGen'), st = f.querySelector('[role=status]');
      f.oninput = () => { const p = parseMoney(f.elements.price.value), c = parseMoney(f.elements.cost.value), q = Number(f.elements.qty.value);
        $('fsGenInfo').innerHTML = [Number.isInteger(q) && q > 0 ? `estoque inicial de ${q}` : '', Number.isFinite(p) && Number.isFinite(c) ? `lucro por unidade ${brl(p - c)} (${margin(p, c)}%)` : ''].filter(Boolean).join(' · '); };
      f.oninput(); f.elements.name.focus();
      f.onsubmit = async e => {
        e.preventDefault();
        const name = f.elements.name.value.trim(), price = parseMoney(f.elements.price.value), costRaw = f.elements.cost.value.trim(), cost = costRaw ? parseMoney(costRaw) : null, qty = Number(f.elements.qty.value);
        if (name.length < 2) { st.textContent = 'Informe o nome do produto.'; return; }
        if (!Number.isFinite(price) || price < 0) { st.textContent = 'Informe o preço de venda.'; return; }
        if (costRaw && (!Number.isFinite(cost) || cost < 0)) { st.textContent = 'Preço de custo inválido.'; return; }
        if (!Number.isInteger(qty) || qty < 1 || qty > 500) { st.textContent = 'Quantidade de 1 a 500.'; return; }
        try {
          const p = await api('/store/products/generate', 'POST', { name, price_cents: price, cost_cents: cost, quantity: qty });
          await applyLabelChoice(f, p, qty);
          box.innerHTML = `<div class="fs-last"><div><b>${esc(p.name)}</b> cadastrado com o código <b>${esc(p.barcode)}</b> e estoque ${p.stock_qty}.</div>
            <div class="fs-actions"><button type="button" class="nv-button" id="fsGenPrint">${FPIcon('tag')}Etiquetas deste produto</button><button type="button" class="nv-button secondary" id="fsGenMore">Gerar outro produto</button></div></div>`;
          $('fsGenPrint').onclick = () => labelsDialog(p, 1); $('fsGenMore').onclick = () => productsDialog('', 'gen');
        } catch (err) { st.textContent = err.message; }
      };
      return;
    }
    box.innerHTML = `<div class="fs-row"><input id="fsProdSearch" class="fs-grow" type="search" placeholder="Bipe o código ou busque pelo nome" value="${esc(term)}" aria-label="Buscar produto"><button type="button" class="nv-button" id="fsProdNew">+ Novo produto</button></div>
      <p class="nv-help">Chegou mercadoria? Use a aba <b>"Entrada rápida"</b>: bipa uma unidade e informa a quantidade. Produto sem código: aba "Gerar códigos".</p><div id="fsProdList" class="nv-list"></div>`;
    const input = $('fsProdSearch'), list = $('fsProdList'); let timer, rows = [];
    const reopen = () => productsDialog(input.value.trim());
    const draw = async () => {
      const t = input.value.trim();
      try { rows = await api('/store/products' + (t ? '?q=' + encodeURIComponent(t) : '')); } catch (err) { list.textContent = err.message; return; }
      if (!list.isConnected) return;
      list.innerHTML = rows.map(p => { const m = margin(p.price_cents, p.cost_cents);
        return `<div class="fs-sale fs-prod"><div><b>${esc(p.name)}</b><br><small>${p.barcode ? esc(p.barcode) + (p.generated_barcode ? ' (gerado)' : '') : 'sem código de barras'}</small><br>
          <small>Custo: ${p.cost_cents != null ? brl(p.cost_cents) + (m != null ? ` · lucro ${m}%` : '') : '—'} · ${p.ask_variant && p.variant_stock !== 'total' ? 'Estoque por modelo' : `${p.ask_variant ? 'Pergunta o modelo · ' : ''}Estoque: <b class="${p.stock_qty != null && p.stock_qty <= 0 ? 'fs-neg' : ''}">${p.stock_qty ?? 'não controla'}</b>`}${p.restock_pending && p.restock !== false ? ` · <span class="fs-neg">repor ${p.restock_pending}</span>` : ''}${p.cashback === false ? ' · <span class="fs-tag-off">sem cashback</span>' : ''}${p.restock === false ? ' · <span class="fs-tag-off">não repõe</span>' : ''}</small></div>
          <div class="fs-sale-end"><b>${brl(p.price_cents)}</b>${p.seasonal_base_cents != null ? `<small class="fs-season" title="Preço de época ativo">época · normal ${brl(p.seasonal_base_cents)}</small>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-edit="${p.id}">Editar</button>${p.ask_variant ? `<button type="button" class="nv-button secondary fs-small" data-fs-vars="${p.id}">Modelos</button>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-stock="${p.id}">+ Estoque</button>${p.barcode ? `<button type="button" class="nv-button secondary fs-small" data-fs-lab="${p.id}">${FPIcon('tag')}Etiquetas</button>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-hist="${p.id}">Histórico</button><button type="button" class="nv-button secondary fs-small" data-fs-pdel="${p.id}">Excluir</button></div></div>`; }).join('')
        || (t ? `<p class="nv-help">Nenhum produto encontrado.${looksLikeCode(t) ? ` <button type="button" class="nv-button secondary fs-small" id="fsProdNewCode">Cadastrar com o código ${esc(t)}</button>` : ''}</p>` : '<p class="nv-help">Nenhum produto cadastrado ainda.</p>');
      const byId = id => rows.find(p => p.id === id);
      list.querySelectorAll('[data-fs-edit]').forEach(b => b.onclick = () => editProduct(byId(b.dataset.fsEdit), reopen));
      list.querySelectorAll('[data-fs-stock]').forEach(b => b.onclick = () => stockDialog(byId(b.dataset.fsStock), reopen));
      list.querySelectorAll('[data-fs-vars]').forEach(b => b.onclick = () => variantsDialog(byId(b.dataset.fsVars), reopen));
      list.querySelectorAll('[data-fs-lab]').forEach(b => b.onclick = () => { const p = byId(b.dataset.fsLab); labelsDialog(p, 1); });
      list.querySelectorAll('[data-fs-hist]').forEach(b => b.onclick = () => { const p = byId(b.dataset.fsHist); logFilter = { product_id: p.id, name: p.name }; productsDialog('', 'log'); });
      list.querySelectorAll('[data-fs-pdel]').forEach(b => b.onclick = async () => {
        const p = byId(b.dataset.fsPdel); if (!confirm(`Excluir o produto "${p.name}"? As vendas antigas continuam com ele no histórico.`)) return;
        try { await adminApi('/store/products/' + p.id, 'DELETE', undefined, `Excluir "${p.name}" pede a senha do admin.`); cart = cart.filter(i => i.id !== p.id); drawCart(); draw(); } catch (err) { if (!err.canceled) feedback(err.message, true); }
      });
      if ($('fsProdNewCode')) $('fsProdNewCode').onclick = () => productDialog({ barcode: t }, reopen);
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(draw, 220); };
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); draw(); } };
    $('fsProdNew').onclick = () => productDialog({}, reopen);
    input.focus(); draw();
  }

  // Captura global: com o Caixa na tela, uma sequência rápida de teclas terminada em Enter é o leitor,
  // mesmo que o cursor esteja em outro campo (ou em nenhum). Digitação humana é bem mais lenta.
  (() => {
    let buf = '', first = 0, last = 0;
    const GAP = 50, AVG = 30, MIN = 4;
    document.addEventListener('keydown', e => {
      const sale = $('fsSale'), closed = $('fsOpen');
      if ((!sale && !closed) || $('editorDialog')?.open || e.isComposing) { buf = ''; return; }
      const now = performance.now();
      if (e.key === 'Enter') {
        const isScan = buf.length >= MIN && now - last < GAP * 2 && (last - first) / (buf.length - 1) < AVG;
        const code = buf; buf = '';
        if (!isScan || !/^[!-~]{3,64}$/.test(code)) return;
        e.preventDefault(); e.stopPropagation();
        // Tira do campo o que o leitor "digitou" nele.
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !t.readOnly && t.value.endsWith(code)) { t.value = t.value.slice(0, -code.length); t.dispatchEvent(new Event('input', { bubbles: true })); }
        if (!sale) { feedback('Abra o caixa para registrar a venda deste produto.', true); beep(false); return; }
        if ($('fsScanResults')) $('fsScanResults').innerHTML = '';
        if (saleMode === 'service') { setMode('product'); feedback('Produto lido pelo leitor: entrou na mesma venda do serviço.'); }
        handleCode(code);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (now - last > GAP || !buf) { buf = ''; first = now; }
        buf += e.key; last = now;
      } else if (e.key !== 'Shift') buf = '';
    }, true);
  })();

  function movement(kind, box, alive) {
    const title = kind === 'expense' ? 'Lançar despesa' : kind === 'withdrawal' ? 'Sangria (tirar dinheiro da gaveta)' : 'Suprimento (colocar dinheiro na gaveta)';
    const expense = kind === 'expense';
    openDialog(`${header(title)}<form id="fsMove" autocomplete="off">
      ${expense ? '<p class="nv-help">Tudo que saiu de dinheiro da loja hoje: fornecedor, conta, diária, entrega… Em dinheiro, sai da gaveta; em Pix ou cartão, entra só no relatório.</p>' : `<p class="nv-help">${kind === 'withdrawal' ? 'Dinheiro tirado da gaveta para guardar (cofre, depósito). Não é despesa: para pagamentos use "Lançar despesa".' : 'Dinheiro colocado na gaveta durante o dia (ex.: mais troco).'}</p>`}
      <div class="fs-row"><label class="nv-field">Valor<input name="amount" inputmode="decimal" required placeholder="0,00"></label>
      ${expense ? `<label class="nv-field fs-grow">Categoria<select name="category">${CATEGORIES.map(c => `<option>${c}</option>`).join('')}</select></label>` : ''}</div>
      ${expense ? `<fieldset class="fs-methods"><legend>Pago com</legend>${Object.entries(METHODS).map(([k, v], i) => `<label><input type="radio" name="method" value="${k}" ${i === 0 ? 'checked' : ''}><span>${v}</span></label>`).join('')}</fieldset>` : ''}
      <label class="nv-field">${expense ? 'Descrição' : 'Motivo'}<input name="note" maxlength="200" placeholder="${expense ? FP.ex('expense') : kind === 'withdrawal' ? 'Ex.: levado para o cofre' : 'Ex.: troco extra'}"></label>
      <button class="nv-button">Confirmar</button><p role="status" class="nv-help"></p></form>`);
    $('fsMove').onsubmit = async e => {
      e.preventDefault(); const f = e.currentTarget, v = parseMoney(f.elements.amount.value);
      if (!Number.isFinite(v) || v <= 0) { f.querySelector('[role=status]').textContent = 'Valor inválido.'; return; }
      const body = { kind, amount_cents: v, note: f.elements.note.value.trim() };
      if (expense) { body.method = f.elements.method.value; body.category = f.elements.category.value; }
      try { await api('/store/cash/movements', 'POST', body); $('editorDialog').close(); feedback(`${MOVE_LABEL[kind]} de ${brl(v)} registrada.`); loadCash(box, alive); }
      catch (err) { f.querySelector('[role=status]').textContent = err.message; }
    };
  }

  function closeCash(sum, box, alive) {
    const keys = [...new Set([...Object.keys(sum.by_method), ...Object.keys(sum.expenses_by_method)])];
    const lines = Object.keys(METHODS).filter(k => keys.includes(k)).map(k => `<tr><td>${METHODS[k]}</td><td class="fs-pos">${brl(sum.by_method[k]?.total_cents || 0)}</td><td class="fs-neg">${brl(sum.expenses_by_method[k]?.total_cents || 0)}</td><td>${brl((sum.by_method[k]?.total_cents || 0) - (sum.expenses_by_method[k]?.total_cents || 0))}</td></tr>`).join('');
    openDialog(`${header('Fechar caixa')}<div class="fs-table"><table><thead><tr><th>Forma</th><th>Entradas</th><th>Despesas</th><th>Saldo</th></tr></thead><tbody>${lines || '<tr><td colspan="4">Nenhum lançamento.</td></tr>'}<tr><th>Total</th><th class="fs-pos">${brl(sum.sales_total_cents)}</th><th class="fs-neg">${brl(sum.expenses_total_cents)}</th><th>${brl(sum.balance_cents)}</th></tr></tbody></table></div>
      <p class="nv-help">Dinheiro esperado na gaveta: troco ${brl(sum.opening_cents)} + vendas em dinheiro ${brl(sum.by_method.cash?.total_cents || 0)}${sum.change_cashback_cents ? ` + troco deixado no cashback ${brl(sum.change_cashback_cents)}` : ''} + suprimentos ${brl(sum.deposits_cents)} − sangrias ${brl(sum.withdrawals_cents)} − despesas em dinheiro ${brl(sum.expenses_by_method.cash?.total_cents || 0)} = <b>${brl(sum.expected_cash_cents)}</b></p>
      <form id="fsCloseForm"><label class="nv-field">Dinheiro contado na gaveta<input name="counted" inputmode="decimal" required placeholder="0,00"></label><p id="fsDiff" class="nv-help"></p><label class="nv-field">Observação (opcional)<input name="note" maxlength="400"></label><label class="fs-check"><input type="checkbox" name="print" checked> Imprimir relatório ao fechar</label><button class="nv-button">Fechar caixa</button><p role="status" class="nv-help"></p></form>`);
    const f = $('fsCloseForm');
    f.elements.counted.oninput = () => { const v = parseMoney(f.elements.counted.value); const d = v - sum.expected_cash_cents; $('fsDiff').innerHTML = Number.isFinite(v) ? (d === 0 ? FPIcon('check') + ' Bateu certinho' : `Diferença: <b class="${d < 0 ? 'fs-neg' : 'fs-pos'}">${brl(d)}</b> (${d < 0 ? 'faltando' : 'sobrando'})`) : ''; };
    f.onsubmit = async e => {
      e.preventDefault(); const v = parseMoney(f.elements.counted.value);
      if (!Number.isFinite(v) || v < 0) { f.querySelector('[role=status]').textContent = 'Informe o valor contado.'; return; }
      const wantPrint = f.elements.print.checked;
      try { const r = await api('/store/cash/close', 'POST', { counted_cash_cents: v, note: f.elements.note.value.trim() }); $('editorDialog').close(); lastSale = null; feedback(`Caixa fechado. Entradas ${brl(r.summary.sales_total_cents)}, despesas ${brl(r.summary.expenses_total_cents)}${basic() ? '' : `, saldo do dia ${brl(r.summary.net_cents ?? r.summary.balance_cents)}`}.` + (r.difference_cents ? ` Diferença na gaveta: ${brl(r.difference_cents)}.` : '')); loadCash(box, alive); if (wantPrint) printReport(r.session.id); }
      catch (err) { f.querySelector('[role=status]').textContent = err.message; }
    };
  }

  // ---------------- Comprovante da venda (térmica 80 mm, ex.: Epson TM-T20) ----------------
  // Imprime pela impressora padrão do Windows. A altura da página é medida pelo conteúdo,
  // para a bobina avançar só o necessário e a guilhotina cortar logo após o texto.
  const RECEIPT_AUTO_KEY = 'fp_receipt_autoprint';
  const autoPrint = () => { try { return localStorage.getItem(RECEIPT_AUTO_KEY) === '1'; } catch { return false; } };
  const receiptExtras = new Map(); // troco e valor recebido desta sessão do navegador (não ficam no banco)
  async function printReceipt(saleId) {
    let r; try { r = await api(`/store/sales/${saleId}/receipt`); } catch (err) { feedback(err.message, true); return; }
    const extra = receiptExtras.get(saleId) || {};
    const when = new Date(r.created_at).toLocaleString('pt-BR', { timeZone: r.timezone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const now = new Date().toLocaleString('pt-BR', { timeZone: r.timezone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const reprint = Date.now() - new Date(r.created_at).getTime() > 10 * 60 * 1000;
    const place = [r.city, r.state].filter(Boolean).join('/');
    const items = r.items.length
      ? `<div class="row small"><span>QTD  ITEM</span><span>VALOR</span></div>` + r.items.map(i => `<div class="it"><div class="row"><span><b>${i.quantity}</b>  ${esc(i.name)}</span><span>${i.gift ? "BRINDE" : brl(i.total_cents)}</span></div>${i.quantity > 1 && !i.gift ? `<div class="small">${i.quantity} x ${brl(i.total_cents / i.quantity)}</div>` : ''}${i.service && i.warranty_days ? `<div class="small">Garantia: ${i.warranty_days} dias</div>` : ''}</div>`).join('')
      : `<div class="it"><div>${esc(r.description || 'Venda')}</div><div class="row"><span></span><span>${brl(r.total_cents)}</span></div></div>`;
    const l = r.loyalty;
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comprovante venda ${r.sale_number}</title><style>
      @page{size:80mm 200mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000}
      body{width:72mm;margin:0 auto;padding:2mm 0 6mm;font:12px/1.35 Arial,Helvetica,sans-serif}
      .c{text-align:center}.store{font-size:16px;font-weight:700}.hr{border-top:1px dashed #000;margin:6px 0}
      .row{display:flex;justify-content:space-between;gap:8px}.row span:last-child{white-space:nowrap;text-align:right}
      .it{margin:3px 0}.tot{font-size:17px;font-weight:700}.title{font-weight:700;letter-spacing:.04em}
      .cancel{border:2px solid #000;font-weight:700;text-align:center;padding:4px;margin:6px 0;font-size:15px}.small{font-size:11px}
    </style></head><body>
      <div class="c store">${esc(r.store_name)}</div>
      ${place || r.whatsapp ? `<div class="c small">${esc(place)}${place && r.whatsapp ? ' · ' : ''}${r.whatsapp ? 'WhatsApp ' + esc(phoneBR(r.whatsapp)) : ''}</div>` : ''}
      <div class="hr"></div><div class="c title">COMPROVANTE DE VENDA</div>
      ${r.canceled_at ? '<div class="cancel">VENDA CANCELADA</div>' : ''}
      <div class="row"><span>Venda nº ${r.sale_number}</span><span>${when}</span></div>
      <div>Vendedor: ${esc(r.seller_name || r.created_by_name)}</div>
      ${r.customer_name ? `<div>Cliente: ${esc(r.customer_name)}</div>` : ''}
      ${r.order_number ? `<div>Pedido nº ${esc(r.order_number)}</div>` : ''}
      <div class="hr"></div>${items}<div class="hr"></div>
      ${r.discount_cents ? `<div class="row small"><span>Desconto concedido (já nos valores acima)</span><span>${brl(r.discount_cents)}</span></div>` : ''}
      ${r.cashback_used_cents ? `<div class="row small"><span>Cashback usado (já nos valores acima)</span><span>− ${brl(r.cashback_used_cents)}</span></div>` : ''}
      <div class="row tot"><span>${r.cashback_used_cents ? 'TOTAL PAGO' : 'TOTAL'}</span><span>${brl(r.total_cents)}</span></div>
      ${Array.isArray(r.payments) && r.payments.length ? r.payments.map(p => `<div class="row"><span>Pago em ${esc(METHODS[p.method] || p.method)}</span><span>${brl(p.amount_cents)}</span></div>`).join('') : `<div class="row"><span>Pagamento</span><span>${METHODS[r.payment_method]}</span></div>`}
      ${extra.received_cents != null ? `<div class="row"><span>Valor recebido</span><span>${brl(extra.received_cents)}</span></div><div class="row"><span>Troco</span><span>${brl(extra.change_cents)}</span></div>` : ''}
      ${r.change_cashback_cents ? `<div class="row"><span>Troco deixado no cashback</span><span>${brl(r.change_cashback_cents)}</span></div>` : ''}
      ${l ? `<div class="hr"></div><div class="c">${l.complete ? `Cartão fidelidade completo! Prêmio: ${esc(l.reward)}` : `Cartão fidelidade: ${l.checkins} de ${l.target}. Faltam ${l.remaining} para ganhar: ${esc(l.reward)}`}</div>` : ''}
      ${r.cashback && (r.cashback_earned_cents || r.cashback.balance_cents) ? `<div class="hr"></div><div class="c">${r.cashback_earned_cents ? `Cashback ganho nesta compra: <b>${brl(r.cashback_earned_cents)}</b><br>` : ''}Saldo de cashback: <b>${brl(r.cashback.balance_cents)}</b>${r.cashback.next_expires_on ? `<br><span class="small">${r.cashback.next_expiring_cents < r.cashback.balance_cents ? brl(r.cashback.next_expiring_cents) + ' vence em' : 'Válido até'} ${ymdShort(r.cashback.next_expires_on)}</span>` : ''}</div>` : ''}
      <div class="hr"></div><div class="c">Obrigado pela preferência!</div>
      <div class="c small">Não é documento fiscal${reprint ? ` · Reimpressão ${now}` : ''}</div>
    </body></html>`;
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:80mm;height:400px;border:0';
    document.body.append(frame);
    const doc = frame.contentDocument; doc.open(); doc.write(html); doc.close();
    window.FPSales.lastReceiptHtml = html;
    setTimeout(() => {
      try {
        // Altura real do conteúdo → tamanho da página (px CSS → mm), com folga para o corte.
        const mm = Math.ceil(doc.body.getBoundingClientRect().height * 25.4 / 96) + 4;
        const st = doc.createElement('style'); st.textContent = `@page{size:80mm ${Math.max(60, mm)}mm;margin:0}`; doc.head.append(st);
        // Imprimir exige foco no quadro; depois devolve o foco a quem estava digitando.
        const prev = document.activeElement; frame.contentWindow.focus(); frame.contentWindow.print(); if (prev && prev !== document.body && prev.isConnected) prev.focus();
      } finally { setTimeout(() => frame.remove(), 60000); }
    }, 150);
  }

  // ---------------- Relatório para imprimir ----------------
  async function printReport(sessionId) {
    let r; try { r = await api(`/store/cash/sessions/${sessionId}/report`); } catch (err) { feedback(err.message, true); return; }
    const s = r.session, sum = r.summary, dt = d => d ? `${dmy(d)}/${new Date(d).getFullYear()} ${hhmm(d)}` : '—';
    const keys = Object.keys(METHODS).filter(k => sum.by_method[k] || sum.expenses_by_method[k]);
    const sales = r.sales.filter(x => !x.canceled_at).reverse(), salesCanceled = r.sales.filter(x => x.canceled_at).reverse();
    const moves = r.movements.filter(m => !m.canceled_at).reverse(), movesCanceled = r.movements.filter(m => m.canceled_at).reverse();
    const expenses = moves.filter(m => m.kind === 'expense'), transfers = moves.filter(m => m.kind !== 'expense');
    const diff = s.counted_cash_cents != null ? s.counted_cash_cents - s.expected_cash_cents : null;
    const linked = sales.filter(x => x.customer_id).length;
    // Custos por item (mercadorias, peças dos serviços e brindes) somados no caixa: é o que gira para repor.
    const costMap = new Map();
    for (const x of sales) for (const i of x.items || []) {
      if (i.unit_cost_cents == null && i.service) continue; // serviço sem peça: não tem custo
      const kind = i.gift ? 'brinde' : i.service ? 'peça do serviço' : '';
      const name = i.name + (i.variant ? ' ' + i.variant : '');
      const k = name + '|' + kind + '|' + (i.unit_cost_cents == null);
      const c = costMap.get(k) || { name, kind, qty: 0, cost: 0, unknown: i.unit_cost_cents == null };
      c.qty += i.quantity || 1; c.cost += (i.unit_cost_cents || 0) * (i.quantity || 1); costMap.set(k, c);
    }
    // Uber moto dos serviços (gasto da loja): uma linha só no custo.
    { const rides = sales.flatMap(x => x.items || []).filter(i => i.service && i.ride_cost_cents > 0);
      if (rides.length) costMap.set('uber', { name: 'Uber moto (serviços)', kind: '', qty: rides.length, cost: rides.reduce((a, i) => a + i.ride_cost_cents, 0), unknown: false }); }
    const costRows = [...costMap.values()].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name, 'pt-BR'));
    // Serviços do caixa: preço, custo (peça) e lucro, com aparelho e fornecedor.
    const svcs = sales.flatMap(x => (x.items || []).filter(i => i.service).map(i => ({ ...i, sale_number: x.sale_number })));
    const svcTotal = svcs.reduce((a, i) => a + i.total_cents, 0), svcKnown = svcs.filter(i => i.unit_cost_cents != null);
    const svcProfit = svcKnown.reduce((a, i) => a + i.total_cents - i.unit_cost_cents - (i.ride_cost_cents || 0), 0);
    const table = (head, rows, empty) => rows.length ? `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : `<p class="muted">${empty}</p>`;
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de caixa · ${esc(s.store_name)} · ${dmy(s.opened_at)}</title><style>
      @page{size:A4;margin:14mm}*{box-sizing:border-box}body{font:12px/1.4 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#111;margin:0;padding:16px}
      h1{font-size:18px;margin:0}h2{font-size:13px;margin:18px 0 6px;padding-bottom:3px;border-bottom:1.5px solid #111;text-transform:uppercase;letter-spacing:.04em}
      .muted{color:#555}.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:8px}
      .box{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:10px}.box div{border:1px solid #bbb;border-radius:6px;padding:8px}.box b{display:block;font-size:17px}
      table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #ddd;vertical-align:top}th{font-size:11px;color:#444}td.n,th.n,th:has(.n){text-align:right;white-space:nowrap}
      tr.tot td{font-weight:700;border-top:1.5px solid #111}.neg{color:#b42318}.sign{display:flex;gap:40px;margin-top:40px}.sign div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
      .warn{background:#fff6e5;border:1px solid #f0c36d;padding:6px 8px;border-radius:6px;margin-top:8px}
    </style></head><body>
      <div class="head"><div><h1>${esc(s.store_name)}</h1><div>Relatório de caixa${s.city ? ' · ' + esc(s.city) + (s.state ? '/' + esc(s.state) : '') : ''}</div></div><div class="muted" style="text-align:right">Emitido em ${dt(r.generated_at)}</div></div>
      ${s.status === 'open' ? '<p class="warn"><b>Prévia:</b> caixa ainda aberto. Valores podem mudar até o fechamento.</p>' : ''}
      <p>Abertura: <b>${dt(s.opened_at)}</b> por ${esc(s.opened_by_name)}<br>Fechamento: <b>${s.closed_at ? dt(s.closed_at) + ' por ' + esc(s.closed_by_name || '—') : 'em aberto'}</b></p>
      <div class="box"><div>Entradas<b>${brl(sum.sales_total_cents)}</b><span class="muted">${sum.sales_count} venda(s)</span></div>${sum.costs_cents != null && !basic() ? `<div>Custos<b class="neg">${brl(sum.costs_cents)}</b><span class="muted">custo do que saiu (repor)${sum.costs_unknown_items ? ` · ${sum.costs_unknown_items} item(ns) sem custo` : ''}</span></div>` : ''}<div>Dinheiro na gaveta<b>${brl(s.status === 'closed' ? s.expected_cash_cents : sum.expected_cash_cents)}</b><span class="muted">esperado</span></div><div>Despesas<b class="neg">${brl(sum.expenses_total_cents)}</b><span class="muted">${sum.expenses_count} lançamento(s)</span></div>${sum.costs_cents != null && !basic() ? `<div>Saldo do dia<b class="${sum.net_cents < 0 ? 'neg' : ''}">${brl(sum.net_cents)}</b><span class="muted">entradas − custos − despesas</span></div>` : ''}</div>
      ${(sum.by_seller || []).length ? `<h2>Por vendedor</h2>${table(['Vendedor', '<span class="n">Vendas</span>', '<span class="n">Total</span>'], sum.by_seller.map(v => `<tr><td>${esc(v.name)}</td><td class="n">${v.count}</td><td class="n">${brl(v.total_cents)}</td></tr>`), '')}` : ''}
      <h2>Por forma de pagamento</h2>
      ${table(['Forma', '<span class="n">Entradas</span>', '<span class="n">Despesas</span>', '<span class="n">Saldo</span>'], [...keys.map(k => `<tr><td>${METHODS[k]}</td><td class="n">${brl(sum.by_method[k]?.total_cents || 0)}</td><td class="n">${brl(sum.expenses_by_method[k]?.total_cents || 0)}</td><td class="n">${brl((sum.by_method[k]?.total_cents || 0) - (sum.expenses_by_method[k]?.total_cents || 0))}</td></tr>`), `<tr class="tot"><td>Total</td><td class="n">${brl(sum.sales_total_cents)}</td><td class="n">${brl(sum.expenses_total_cents)}</td><td class="n">${brl(sum.balance_cents)}</td></tr>`], 'Nenhum lançamento.')}
      ${sum.cashback_used_cents || sum.cashback_earned_cents ? `<p>Cashback: clientes usaram <b>${brl(sum.cashback_used_cents)}</b> (já descontado das entradas) · gerado para os clientes <b>${brl(sum.cashback_earned_cents)}</b></p>` : ''}
      ${!basic() && costRows.length ? `<h2>Custos (o que repor) · ${brl(sum.costs_cents)}</h2>${table(['Item', '<span class="n">Qtd.</span>', '<span class="n">Custo unit.</span>', '<span class="n">Custo total</span>'], [...costRows.map(c => `<tr><td>${esc(c.name)}${c.kind ? ` <span class="muted">(${c.kind})</span>` : ''}</td><td class="n">${c.qty}</td><td class="n">${c.unknown ? '—' : brl(Math.round(c.cost / c.qty))}</td><td class="n">${c.unknown ? '<span class="muted">sem custo</span>' : brl(c.cost)}</td></tr>`), `<tr class="tot"><td colspan="3">Total de custos</td><td class="n">${brl(sum.costs_cents)}</td></tr>`, `<tr class="tot"><td colspan="3">Saldo do dia (entradas − custos − despesas)</td><td class="n ${sum.net_cents < 0 ? 'neg' : ''}">${brl(sum.net_cents)}</td></tr>`], '')}` : ''}
      <h2>Gaveta (dinheiro)</h2>
      <table><tbody><tr><td>Troco inicial</td><td class="n">${brl(sum.opening_cents)}</td></tr><tr><td>+ Vendas em dinheiro</td><td class="n">${brl(sum.by_method.cash?.total_cents || 0)}</td></tr>${sum.change_cashback_cents ? `<tr><td>+ Troco deixado no cashback</td><td class="n">${brl(sum.change_cashback_cents)}</td></tr>` : ''}<tr><td>+ Suprimentos</td><td class="n">${brl(sum.deposits_cents)}</td></tr><tr><td>− Sangrias</td><td class="n">${brl(sum.withdrawals_cents)}</td></tr><tr><td>− Despesas em dinheiro</td><td class="n">${brl(sum.expenses_by_method.cash?.total_cents || 0)}</td></tr>
        <tr class="tot"><td>Esperado na gaveta</td><td class="n">${brl(s.status === 'closed' ? s.expected_cash_cents : sum.expected_cash_cents)}</td></tr>
        ${s.status === 'closed' && s.counted_cash_cents == null ? `<tr><td>Contado</td><td class="n">não contado</td></tr>` : s.status === 'closed' ? `<tr><td>Contado</td><td class="n">${brl(s.counted_cash_cents)}</td></tr><tr class="tot"><td>Diferença</td><td class="n ${diff < 0 ? 'neg' : ''}">${diff ? brl(diff) + (diff < 0 ? ' (faltando)' : ' (sobrando)') : 'sem diferença'}</td></tr>` : ''}</tbody></table>
      ${s.close_note ? `<p>Observação do fechamento: ${esc(s.close_note)}</p>` : ''}
      <h2>Despesas</h2>
      ${table(['Hora', 'Categoria', 'Descrição', 'Forma', 'Lançado por', '<span class="n">Valor</span>'], expenses.map(m => `<tr><td>${hhmm(m.created_at)}</td><td>${esc(m.category)}</td><td>${esc(m.note)}</td><td>${METHODS[m.method]}</td><td>${esc(m.created_by_name)}</td><td class="n">${brl(m.amount_cents)}</td></tr>`), 'Nenhuma despesa.')}
      ${transfers.length ? `<h2>Sangrias e suprimentos</h2>${table(['Hora', 'Tipo', 'Motivo', 'Lançado por', '<span class="n">Valor</span>'], transfers.map(m => `<tr><td>${hhmm(m.created_at)}</td><td>${MOVE_LABEL[m.kind]}</td><td>${esc(m.note)}</td><td>${esc(m.created_by_name)}</td><td class="n">${m.kind === 'deposit' ? '+' : '−'}${brl(m.amount_cents)}</td></tr>`), '')}` : ''}
      <h2>Vendas (${sales.length}${sales.length ? ` · ${Math.round(100 * linked / sales.length)}% com cliente identificado` : ''})</h2>
      ${table(['Nº', 'Hora', 'Vendedor', 'Cliente', 'Descrição', 'Forma', '<span class="n">Valor</span>'], sales.map(x => `<tr><td>${x.sale_number}</td><td>${hhmm(x.created_at)}</td><td>${esc(x.seller_name || '')}</td><td>${esc(x.customer_name || 'Sem cliente')}</td><td>${esc(x.description)}${x.order_number ? ' (pedido ' + esc(x.order_number) + ')' : ''}</td><td>${payLabel(x)}</td><td class="n">${brl(x.total_cents)}</td></tr>`), 'Nenhuma venda.')}
      ${svcs.length ? `<h2>Serviços (${svcs.length} · ${brl(svcTotal)}${svcKnown.length ? ` · lucro ${brl(svcProfit)}` : ''})</h2>${table(['Nº', 'Serviço', (window.__fpNiche === 'pet' ? 'Pet' : window.__fpNiche === 'electronics' ? 'Aparelho' : 'Item'), 'Fornecedor', '<span class="n">Preço</span>', '<span class="n">Custo</span>', '<span class="n">Lucro</span>'], svcs.map(i => `<tr><td>${i.sale_number}</td><td>${esc(i.name)}${i.warranty_days ? ` <span class="muted">(garantia ${i.warranty_days}d)</span>` : ''}</td><td>${esc(i.device_model || '—')}</td><td>${esc(i.supplier_name || '—')}</td><td class="n">${brl(i.total_cents)}</td><td class="n">${i.unit_cost_cents != null ? brl(i.unit_cost_cents + (i.ride_cost_cents || 0)) : '—'}${i.ride_cost_cents ? ` <span class="muted">(Uber ${brl(i.ride_cost_cents)})</span>` : ''}</td><td class="n ${i.unit_cost_cents != null && i.total_cents < i.unit_cost_cents + (i.ride_cost_cents || 0) ? 'neg' : ''}">${i.unit_cost_cents != null ? brl(i.total_cents - i.unit_cost_cents - (i.ride_cost_cents || 0)) : '—'}</td></tr>`), '')}` : ''}
      ${salesCanceled.length || movesCanceled.length ? `<h2>Cancelamentos</h2>${table(['Item', 'Cancelado por', 'Quando', 'Motivo', '<span class="n">Valor</span>'], [...salesCanceled.map(x => `<tr><td>Venda ${x.sale_number}${x.customer_name ? ' · ' + esc(x.customer_name) : ''}</td><td>${esc(x.canceled_by_name || '—')}</td><td>${hhmm(x.canceled_at)}</td><td>${esc(x.cancel_reason)}</td><td class="n">${brl(x.total_cents)}</td></tr>`), ...movesCanceled.map(m => `<tr><td>${MOVE_LABEL[m.kind]}${m.category ? ' · ' + esc(m.category) : ''}</td><td>${esc(m.canceled_by_name || '—')}</td><td>${hhmm(m.canceled_at)}</td><td>${esc(m.cancel_reason)}</td><td class="n">${brl(m.amount_cents)}</td></tr>`)], '')}` : ''}
      <div class="sign"><div>Responsável pelo caixa</div><div>Conferido por</div></div>
    </body></html>`;
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.append(frame);
    frame.contentDocument.open(); frame.contentDocument.write(html); frame.contentDocument.close();
    setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 60000); } }, 250);
    window.FPSales.lastReportHtml = html;
  }

  // ---------------- Mensagens ----------------
  let msgTab = 'status', statusDay = '';
  async function loadMessages(box, alive) {
    box.innerHTML = `<section class="nv-card"><div class="fs-tabs" role="tablist">${[['status', 'Status do dia'], ['cashback', 'Cashback'], ['offers', 'Ofertas'], ['config', 'Configurar']].map(([k, v]) => `<button type="button" role="tab" aria-selected="${msgTab === k}" data-fs-tab="${k}">${v}</button>`).join('')}</div><div id="fsTab"></div></section>`;
    box.querySelectorAll('[data-fs-tab]').forEach(b => b.onclick = () => { msgTab = b.dataset.fsTab; loadMessages(box, alive); });
    const tab = $('fsTab');
    if (msgTab === 'status') return statusTab(tab, alive);
    if (msgTab === 'offers') return offersTab(tab, alive);
    if (msgTab === 'cashback') return cashbackTab(tab, alive);
    return configTab(tab, alive);
  }

  // Aviso no botão "Mensagens": quantas mensagens do dia (com WhatsApp) e pendentes de dias anteriores faltam enviar.
  const dueCount = data => data.customers.filter(r => !r.sent && waPhone(r.phone)).length + (data.pending || []).length;
  function showDue(n) {
    document.body.classList.toggle('fp-msg-due', n > 0);
    document.body.style.setProperty('--fp-msg-due', n > 0 ? `"${n > 99 ? '99+' : n}"` : '""');
    document.querySelectorAll('[data-view=messages]').forEach(b => b.setAttribute('aria-label', n > 0 ? `Mensagens: ${n} para enviar` : 'Mensagens'));
  }
  let dueBusy = false;
  async function refreshDue() {
    if (dueBusy || document.hidden || !config?.enabled) return; dueBusy = true;
    try { showDue(dueCount(await api('/store/messages/status'))); } catch { /* sem rede: mantém o último número */ } finally { dueBusy = false; }
  }

  async function statusTab(tab, alive) {
    const data = await api('/store/messages/status' + (statusDay ? '?day=' + statusDay : '')); if (!alive()) return;
    if (data.day === data.today) showDue(dueCount(data));
    statusDay = data.day;
    const yesterday = (() => { const d = new Date(data.day + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })();
    const rows = data.customers, sent = rows.filter(r => r.sent).length, pend = data.pending || [];
    const when = r => new Date(r.last_buy).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const rowHtml = (r, old) => `<div class="fs-msg ${r.sent ? 'sent' : ''}" data-fs-row="${r.id}"><div class="fs-grow"><b>${custLink(r.id, esc(r.name))}</b> <small>${esc(r.phone || 'sem WhatsApp')}</small> ${cbBadge(r.cashback)}<br><small>${r.purchases.map(p => p.kind === 'sale' ? `venda #${esc(p.ref)} ${brl(p.total_cents)}` : `pedido ${esc(p.ref)} finalizado`).join(' · ')}</small>${progressBar(r.loyalty)}
        <details><summary>Ver mensagem</summary><pre class="fs-pre">${esc(statusMessage(r))}</pre></details></div>
        <div class="fs-actions">${old ? `<button type="button" class="nv-button secondary fs-small" data-fs-skip="${r.id}" title="Tirar da lista sem enviar">Dispensar</button>` : ''}${r.sent ? `<span class="fs-ok">${FPIcon('check')}Enviado</span>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-copy="${r.id}" title="Copiar a mensagem para colar no WhatsApp">Copiar</button>${r.sent ? '' : `<button type="button" class="nv-button secondary fs-small" data-fs-done="${r.id}" title="Marcar como enviada (já mandou pelo WhatsApp)">Já enviei</button>`}${waPhone(r.phone) ? `<button type="button" class="nv-button ${r.sent ? 'secondary' : 'fp-whats'} fs-small" data-fs-send="${r.id}">${r.sent ? 'Reenviar' : 'Enviar'}</button>` : ''}${r.loyalty?.complete ? `<button type="button" class="nv-button secondary fs-small" data-fs-redeem="${r.id}">Entregar prêmio</button>` : ''}</div></div>`;
    tab.innerHTML = `<div class="fs-row fs-daybar"><label class="nv-field">Compras do dia<input type="date" id="fsDay" value="${data.day}"></label><button type="button" class="nv-button secondary fs-small" id="fsToday">Hoje</button><button type="button" class="nv-button secondary fs-small" id="fsYesterday">Ontem</button>
      <span class="fs-grow"></span><b>${sent} de ${rows.length + pend.length} enviados</b>${rows.length > sent || pend.length ? '<button type="button" class="nv-button fp-whats" id="fsNext">Enviar próximo</button>' : ''}</div>
      ${!config.google_review_url ? '<p class="nv-help fs-warn">Cadastre o link de avaliação do Google em "Configurar" para ele entrar na mensagem.</p>' : ''}
      <p class="nv-help">Clientes que compraram no dia (caixa e pedidos finalizados). "Enviar" abre o WhatsApp com a mensagem pronta: obrigado, cartão fidelidade${cbOn() ? ', cashback (ganho e saldo em reais)' : ''} e pedido de avaliação.</p>
      ${pend.length ? `<section class="fs-pend"><h3>${FPIcon('alert')}Pendentes de dias anteriores (${pend.length})</h3><p class="nv-help">Compraram nos últimos 30 dias e ainda não receberam a mensagem. Envie ou dispense.</p><div class="nv-list">${pend.map(r => rowHtml(r, true).replace('<br><small>', `<br><small>comprou ${when(r)} · `)).join('')}</div></section>` : ''}
      ${pend.length ? `<h3 class="fs-pend-today">Compras de ${data.day === data.today ? 'hoje' : data.day.split('-').reverse().join('/')}</h3>` : ''}<div class="nv-list">${rows.map(r => rowHtml(r, false)).join('') || '<p class="nv-help">Nenhuma compra com cliente identificado neste dia.</p>'}</div>`;
    $('fsDay').onchange = e => { statusDay = e.target.value; statusTab(tab, alive); };
    $('fsToday').onclick = () => { statusDay = ''; statusTab(tab, alive); };
    $('fsYesterday').onclick = () => { statusDay = yesterday; statusTab(tab, alive); };
    const send = async id => {
      const r = rows.find(x => x.id === id) || pend.find(x => x.id === id); if (!r) return;
      try { await sendWhats(r.phone, statusMessage(r), statusRecord(r.id)); r.sent = true; statusTab(tab, alive); } catch (err) { feedback(err.message, true); }
    };
    tab.querySelectorAll('[data-fs-send]').forEach(b => b.onclick = () => send(b.dataset.fsSend));
    const find = id => rows.find(x => x.id === id) || pend.find(x => x.id === id);
    tab.querySelectorAll('[data-fs-copy]').forEach(b => b.onclick = () => { const r = find(b.dataset.fsCopy); if (r) copyMsg(statusMessage(r), b); });
    tab.querySelectorAll('[data-fs-done]').forEach(b => b.onclick = async () => { const r = find(b.dataset.fsDone); if (!r) return; b.disabled = true; try { await markSent(statusRecord(r.id)); r.sent = true; statusTab(tab, alive); } catch (err) { b.disabled = false; feedback(err.message, true); } });
    tab.querySelectorAll('[data-fs-skip]').forEach(b => b.onclick = async () => { const r = pend.find(x => x.id === b.dataset.fsSkip); if (!r || !confirm(`Tirar ${r.name} da lista sem enviar a mensagem?`)) return; try { await api('/store/messages/sent', 'POST', { customer_id: r.id, kind: 'status', campaign: 'dispensada' }); statusTab(tab, alive); } catch (err) { feedback(err.message, true); } });
    tab.querySelectorAll('[data-fs-redeem]').forEach(b => b.onclick = async () => { const r = rows.find(x => x.id === b.dataset.fsRedeem) || pend.find(x => x.id === b.dataset.fsRedeem); try { if (await redeem(r.id, r.name)) statusTab(tab, alive); } catch (err) { feedback(err.message, true); } });
    if ($('fsNext')) $('fsNext').onclick = () => { const next = pend.find(r => !r.sent && waPhone(r.phone)) || rows.find(r => !r.sent && waPhone(r.phone)); if (next) send(next.id); else feedback('Os clientes restantes não têm WhatsApp cadastrado.', true); };
  }

  // Avisos de cashback perto de vencer: faltando 15, 10, 5 e 1 dia, um aviso por etapa.
  async function cashbackTab(tab, alive) {
    if (!cbOn()) {
      tab.innerHTML = `<p class="nv-help fs-warn">O cashback está desligado. ${config.role === 'owner' ? 'Ligue e defina as regras em "Configurar".' : 'Peça ao responsável pela loja para ligar em "Configurar".'}</p>`;
      return;
    }
    const data = await api('/store/messages/cashback'); if (!alive()) return;
    const rows = data.customers, pending = rows.filter(r => !r.sent && waPhone(r.phone));
    const row = r => `<div class="fs-msg ${r.sent ? 'sent' : ''}"><div class="fs-grow"><b>${custLink(r.id, esc(r.name))}</b> <small>${esc(r.phone || 'sem WhatsApp')}</small><br>
        <small><b class="${r.days_left <= 1 ? 'fs-neg' : ''}">${brl(r.expiring_cents)} vence ${cbWhen(r)}</b>${r.expiring_cents < r.balance_cents ? ` · saldo total ${brl(r.balance_cents)}` : ''} · aviso de ${r.stage === 1 ? '1 dia' : r.stage + ' dias'}${r.sent ? ` · avisado ${dmy(r.sent_at)} ${hhmm(r.sent_at)}` : ''}</small>
        <details><summary>Ver mensagem</summary><pre class="fs-pre">${esc(reminderMessage(r))}</pre></details></div>
        <div class="fs-actions">${r.sent ? `<span class="fs-ok">${FPIcon('check')}Avisado</span>` : ''}<button type="button" class="nv-button secondary fs-small" data-fs-cb-copy="${r.id}" title="Copiar a mensagem para colar no WhatsApp">Copiar</button>${r.sent ? '' : `<button type="button" class="nv-button secondary fs-small" data-fs-cb-done="${r.id}" title="Marcar como avisado (já mandou pelo WhatsApp)">Já enviei</button>`}${waPhone(r.phone) ? `<button type="button" class="nv-button ${r.sent ? 'secondary' : 'fp-whats'} fs-small" data-fs-cb="${r.id}">${r.sent ? 'Reenviar' : 'Enviar'}</button>` : ''}</div></div>`;
    tab.innerHTML = `<div class="fs-row fs-daybar"><div><small class="nv-help">Saldo em aberto na loja</small><br><b>${brl(data.total_balance_cents)}</b> <small>· ${data.customers_with_balance} cliente(s)</small></div>
        <span class="fs-grow"></span><b>${rows.length - rows.filter(r => !r.sent).length} de ${rows.length} avisados</b>${pending.length ? '<button type="button" class="nv-button fp-whats" id="fsCbNext">Enviar próximo</button>' : ''}</div>
      <p class="nv-help">Clientes com cashback vencendo nos próximos 15 dias. O aviso aparece quando faltam 15, 10, 5 e 1 dia (uma vez em cada etapa). "Enviar" abre o WhatsApp com o valor, a data e as regras.</p>
      <div class="nv-list">${rows.map(row).join('') || '<p class="nv-help">Nenhum cashback vencendo nos próximos 15 dias.</p>'}</div>
      <details class="fs-cb-all" id="fsCbAll"><summary>Todos os clientes com saldo (${data.customers_with_balance})</summary><div id="fsCbAllList"><p class="nv-help">Carregando…</p></div></details>`;
    const send = async id => {
      const r = rows.find(x => x.id === id); if (!r) return;
      try { await sendWhats(r.phone, reminderMessage(r), { customer_id: r.id, kind: 'cashback', campaign: r.campaign }); cashbackTab(tab, alive); } catch (err) { feedback(err.message, true); }
    };
    tab.querySelectorAll('[data-fs-cb]').forEach(b => b.onclick = () => send(b.dataset.fsCb));
    tab.querySelectorAll('[data-fs-cb-copy]').forEach(b => b.onclick = () => { const r = rows.find(x => x.id === b.dataset.fsCbCopy); if (r) copyMsg(reminderMessage(r), b); });
    tab.querySelectorAll('[data-fs-cb-done]').forEach(b => b.onclick = async () => { const r = rows.find(x => x.id === b.dataset.fsCbDone); if (!r) return; b.disabled = true; try { await markSent({ customer_id: r.id, kind: 'cashback', campaign: r.campaign }); cashbackTab(tab, alive); } catch (err) { b.disabled = false; feedback(err.message, true); } });
    if ($('fsCbNext')) $('fsCbNext').onclick = () => { const next = rows.find(r => !r.sent && waPhone(r.phone)); if (next) send(next.id); };
    $('fsCbAll').ontoggle = async e => {
      if (!e.target.open) return;
      try {
        const all = await api('/store/messages/cashback?all=1'); const out = $('fsCbAllList'); if (!out) return;
        out.innerHTML = `<div class="fs-table"><table><thead><tr><th>Cliente</th><th>Saldo</th><th>Vence primeiro</th></tr></thead><tbody>${all.customers.map(r => `<tr><td>${custLink(r.id, esc(r.name))}<br><small>${esc(r.phone || 'sem WhatsApp')}</small></td><td><b>${brl(r.balance_cents)}</b></td><td>${brl(r.expiring_cents)} em ${ymdShort(r.expires_on)} <small>(${r.days_left} dia${r.days_left === 1 ? '' : 's'})</small></td></tr>`).join('') || '<tr><td colspan="3">Nenhum cliente com saldo.</td></tr>'}</tbody></table></div>`;
      } catch (err) { feedback(err.message, true); }
    };
  }

  const campaignKey = text => { let h = 0; for (const ch of text) h = (h * 31 + ch.codePointAt(0)) >>> 0; return 'of-' + h.toString(36); };
  let offerText = '', offerDays = '';
  async function offersTab(tab, alive) {
    offerText = offerText || config.offer_message || '';
    tab.innerHTML = `<form id="fsOfferForm"><label class="nv-field">Texto da oferta<textarea name="text" rows="4" maxlength="800" placeholder="Ex.: Esta semana, película 3D com 20% de desconto. Válido até sábado.">${esc(offerText)}</textarea></label>
      <div class="fs-row"><label class="nv-field">Para quem<select name="days"><option value="">Todos os clientes com WhatsApp</option>${[30, 90, 180, 365].map(d => `<option value="${d}" ${String(d) === offerDays ? 'selected' : ''}>Compraram nos últimos ${d} dias</option>`).join('')}</select></label><button class="nv-button">Preparar lista</button></div></form>
      <p class="nv-help">O envio é um por um, pelo WhatsApp da loja. Para evitar bloqueio do WhatsApp, envie em ritmo tranquilo, priorize quem já conversa com a loja e respeite quem pedir para sair. A mensagem termina com "responda SAIR".</p><div id="fsOfferList"></div>`;
    $('fsOfferForm').onsubmit = async e => {
      e.preventDefault(); offerText = e.currentTarget.elements.text.value.trim(); offerDays = e.currentTarget.elements.days.value;
      if (offerText.length < 5) { feedback('Escreva a oferta.', true); return; }
      if (offerText !== config.offer_message && config.role === 'owner') { api('/store/sales/config', 'PATCH', { offer_message: offerText }).then(() => { config.offer_message = offerText; }).catch(() => {}); }
      drawOfferList(alive);
    };
    if (offerText) drawOfferList(alive);
  }
  async function drawOfferList(alive) {
    const out = $('fsOfferList'); if (!out) return; const key = campaignKey(offerText);
    const rows = await api(`/store/messages/offers?campaign=${encodeURIComponent(key)}${offerDays ? '&days=' + offerDays : ''}`); if (!alive()) return;
    const sent = rows.filter(r => r.sent).length;
    out.innerHTML = `<div class="fs-row fs-daybar"><b>${sent} de ${rows.length} enviados</b><span class="fs-grow"></span>${rows.length > sent ? '<button type="button" class="nv-button fp-whats" id="fsOfferNext">Enviar próximo</button>' : ''}</div>
      <details><summary>Ver mensagem</summary><pre class="fs-pre">${esc(offerMessage({ name: 'Maria' }, offerText))}</pre></details>
      <div class="nv-list">${rows.map(r => `<div class="fs-msg ${r.sent ? 'sent' : ''}"><div class="fs-grow"><b>${custLink(r.id, esc(r.name))}</b> <small>${esc(r.phone)}${r.last_buy ? ' · última compra ' + dmy(r.last_buy) : ''}</small></div><div class="fs-actions"><button type="button" class="nv-button secondary fs-small" data-fs-offer-copy="${r.id}" title="Copiar a mensagem para colar no WhatsApp">Copiar</button>${r.sent ? `<span class="fs-ok">${FPIcon('check')}Enviado</span>` : `<button type="button" class="nv-button secondary fs-small" data-fs-offer-done="${r.id}" title="Marcar como enviada (já mandou pelo WhatsApp)">Já enviei</button><button type="button" class="nv-button fp-whats fs-small" data-fs-offer="${r.id}">Enviar</button>`}<button type="button" class="nv-button secondary fs-small" data-fs-optout="${r.id}" title="Cliente pediu para não receber ofertas">Não quer ofertas</button></div></div>`).join('') || '<p class="nv-help">Nenhum cliente nesse filtro.</p>'}</div>`;
    const send = async id => { const r = rows.find(x => x.id === id); try { await sendWhats(r.phone, offerMessage(r, offerText), { customer_id: r.id, kind: 'offer', campaign: key }); drawOfferList(alive); } catch (err) { feedback(err.message, true); } };
    out.querySelectorAll('[data-fs-offer]').forEach(b => b.onclick = () => send(b.dataset.fsOffer));
    out.querySelectorAll('[data-fs-offer-copy]').forEach(b => b.onclick = () => { const r = rows.find(x => x.id === b.dataset.fsOfferCopy); if (r) copyMsg(offerMessage(r, offerText), b); });
    out.querySelectorAll('[data-fs-offer-done]').forEach(b => b.onclick = async () => { b.disabled = true; try { await markSent({ customer_id: b.dataset.fsOfferDone, kind: 'offer', campaign: key }); drawOfferList(alive); } catch (err) { b.disabled = false; feedback(err.message, true); } });
    out.querySelectorAll('[data-fs-optout]').forEach(b => b.onclick = async () => { try { await api(`/store/sales/customers/${b.dataset.fsOptout}/offers`, 'PATCH', { opt_out: true }); feedback('Cliente não receberá mais ofertas.'); drawOfferList(alive); } catch (err) { feedback(err.message, true); } });
    if ($('fsOfferNext')) $('fsOfferNext').onclick = () => { const next = rows.find(r => !r.sent); if (next) send(next.id); };
  }

  async function configTab(tab, alive) {
    const loyalty = await api('/store/loyalty'); if (!alive()) return;
    const owner = config.role === 'owner', dis = owner ? '' : 'disabled';
    tab.innerHTML = `<form id="fsCfg">${owner ? '' : '<p class="nv-help fs-warn">Somente o responsável pela loja pode alterar estas configurações.</p>'}
      <section class="nv-form-panel"><h3>Avaliação no Google</h3><label class="nv-field">Link para avaliar a loja<input name="google_review_url" ${dis} placeholder="https://g.page/r/…/review" value="${esc(config.google_review_url || '')}"></label><small class="nv-help">No Google Perfil da Empresa: "Pedir avaliações" → copiar link.</small></section>
      <section class="nv-form-panel"><h3>Cartão fidelidade</h3><label class="fs-check"><input type="checkbox" name="loyalty_enabled" ${dis} ${loyalty.loyalty_enabled ? 'checked' : ''}> Cartão fidelidade ligado</label>
        <div class="fs-row"><label class="nv-field">Compras para ganhar<input type="number" min="2" max="100" name="loyalty_target" ${dis} value="${loyalty.loyalty_target}"></label><label class="nv-field fs-grow">Prêmio<input name="loyalty_reward" maxlength="240" ${dis} value="${esc(loyalty.loyalty_reward)}"></label></div>
        <div class="fs-row"><label class="nv-field">Valor mínimo da venda para contar<input name="min" inputmode="decimal" ${dis} value="${config.loyalty_min_sale_cents ? (config.loyalty_min_sale_cents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="0,00"></label><label class="nv-field fs-grow">Regras de uso (vão na mensagem)<input name="loyalty_rules" maxlength="600" ${dis} value="${esc(config.loyalty_rules || '')}" placeholder="Ex.: Válido por 90 dias. Não cumulativo com outras promoções."></label></div>
        <small class="nv-help">Vendas do caixa e pedidos de serviço finalizados contam no mesmo cartão.</small></section>
      <section class="nv-form-panel"><h3>Cashback</h3><label class="fs-check"><input type="checkbox" name="cashback_enabled" ${dis} ${config.cashback_enabled ? 'checked' : ''}> Cashback ligado</label>
        <div class="fs-row"><label class="nv-field">% de volta em cada compra<input name="cashback_percent" inputmode="decimal" ${dis} value="${String(config.cashback_percent ?? 5).replace('.', ',')}"></label>
          <label class="nv-field">Pode pagar até (% da compra)<input type="number" min="1" max="100" name="cashback_max_use_percent" ${dis} value="${config.cashback_max_use_percent ?? 30}"></label>
          <label class="nv-field">Validade (dias)<input type="number" min="7" max="730" name="cashback_valid_days" ${dis} value="${config.cashback_valid_days ?? 90}"></label>
          <label class="nv-field">Compra mínima para ganhar<input name="cashback_min" inputmode="decimal" ${dis} value="${config.cashback_min_sale_cents ? centsText(config.cashback_min_sale_cents) : ''}" placeholder="0,00"></label></div>
        <div class="nv-field">Dias sem cashback <small class="nv-help">ex.: dia de promoção. Nesses dias nenhuma compra gera cashback; usar o saldo continua valendo.</small>
          <div class="fs-weekdays">${WEEKDAYS.map((d, n) => `<label class="fs-check"><input type="checkbox" name="cb_off" value="${n}" ${dis} ${offDays().includes(n) ? 'checked' : ''}> ${d[0].toUpperCase() + d.slice(1, 3)}</label>`).join('')}</div></div>
        <label class="nv-field">Regras extras (vão na mensagem)<input name="cashback_rules" maxlength="400" ${dis} value="${esc(config.cashback_rules || '')}" placeholder="Ex.: Não vale para aparelhos novos."></label>
        <small class="nv-help">O cashback é calculado sobre o valor pago (sem desconto e sem o cashback usado). Ele fica disponível a partir da próxima compra, é usado primeiro o que vence antes e, se a venda for cancelada, volta ao que era. 90 dias = 3 meses.</small>
        <label class="nv-field">Mensagem de aviso de vencimento<textarea name="cashback_reminder_message" rows="4" maxlength="1000" ${dis}>${esc(config.cashback_reminder_message || DEFAULT_CB_REMINDER)}</textarea></label>
        <small class="nv-help">Use {cliente}, {loja}, {valor} (o que vence), {saldo} (saldo total), {quando} (hoje, amanhã ou em X dias), {vence} (data), {dias}, {regras}.</small>
        <h4>Prévia do aviso</h4><pre class="fs-pre" id="fsCbPreview"></pre></section>
      <section class="nv-form-panel"><h3>Mensagem de status</h3><label class="nv-field">Texto<textarea name="status_message" rows="6" maxlength="1000" ${dis}>${esc(config.status_message || DEFAULT_STATUS)}</textarea></label>
        <small class="nv-help">Use {cliente}, {loja}, {fidelidade} (progresso e regras do cartão), {cashback} (ganho na compra, saldo em reais, validade e regras; se a mensagem não tiver, entra logo depois da fidelidade), {avaliacao} (link do Google; a linha some se não houver link), {agendar} (link para o cliente marcar o próximo horário; com o link da agenda ligado, entra no fim se o texto não tiver), {compras}, {meta}, {faltam}, {premio}, {regras}. Evite emojis: o WhatsApp do computador costuma mostrá-los como "?".</small>
        <h4>Prévia</h4><pre class="fs-pre" id="fsPreview"></pre></section>
      ${owner ? '<button class="nv-button">Salvar</button>' : ''}<p role="status" class="nv-help" id="fsCfgStatus"></p></form>`;
    const f = $('fsCfg');
    const cbForm = () => ({ cashback_enabled: f.elements.cashback_enabled.checked, cashback_percent: parseMoney(f.elements.cashback_percent.value) / 100, cashback_max_use_percent: Number(f.elements.cashback_max_use_percent.value),
      cashback_valid_days: Number(f.elements.cashback_valid_days.value), cashback_min_sale_cents: f.elements.cashback_min.value.trim() ? parseMoney(f.elements.cashback_min.value) : 0,
      cashback_rules: f.elements.cashback_rules.value.trim(), cashback_reminder_message: f.elements.cashback_reminder_message.value.trim(),
      cashback_off_weekdays: [...f.querySelectorAll('[name=cb_off]:checked')].map(x => Number(x.value)) });
    const ahead = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
    const preview = () => { const saved = { ...config }; Object.assign(config, cbForm()); config.status_message = f.elements.status_message.value; config.google_review_url = f.elements.google_review_url.value.trim(); config.loyalty_rules = f.elements.loyalty_rules.value.trim();
      $('fsCbPreview').textContent = config.cashback_enabled ? reminderMessage({ name: 'Maria Silva', expiring_cents: 450, balance_cents: 1250, days_left: 5, expires_on: ahead(5) }) : '(cashback desligado)';
      const target = Number(f.elements.loyalty_target.value) || 10; $('fsPreview').textContent = statusMessage({ name: 'Maria Silva', cashback: { earned_cents: 500, balance_cents: 1250, next_expires_on: ahead(config.cashback_valid_days || 90), next_expiring_cents: 1250 }, loyalty: { enabled: f.elements.loyalty_enabled.checked, checkins: Math.min(3, target - 1), target, remaining: target - Math.min(3, target - 1), reward: f.elements.loyalty_reward.value, complete: false } }); Object.assign(config, saved); };
    f.oninput = preview; preview();
    f.onsubmit = async e => {
      e.preventDefault(); const st = $('fsCfgStatus');
      const min = f.elements.min.value.trim() ? parseMoney(f.elements.min.value) : 0;
      if (!Number.isFinite(min) || min < 0) { st.textContent = 'Valor mínimo inválido.'; return; }
      try {
        await api('/store/loyalty', 'PATCH', { loyalty_enabled: f.elements.loyalty_enabled.checked, loyalty_target: Number(f.elements.loyalty_target.value), loyalty_reward: f.elements.loyalty_reward.value.trim() });
        const cb = cbForm();
        if (!(cb.cashback_percent > 0 && cb.cashback_percent <= 50)) { st.textContent = 'Cashback: o percentual deve ficar entre 0,01% e 50%.'; return; }
        if (!(cb.cashback_max_use_percent >= 1 && cb.cashback_max_use_percent <= 100)) { st.textContent = 'Cashback: o limite de uso deve ficar entre 1% e 100%.'; return; }
        if (!(cb.cashback_valid_days >= 7 && cb.cashback_valid_days <= 730)) { st.textContent = 'Cashback: a validade deve ficar entre 7 e 730 dias.'; return; }
        if (!Number.isFinite(cb.cashback_min_sale_cents) || cb.cashback_min_sale_cents < 0) { st.textContent = 'Cashback: compra mínima inválida.'; return; }
        if (cb.cashback_reminder_message === DEFAULT_CB_REMINDER) cb.cashback_reminder_message = '';
        cb.cashback_percent = Math.round(cb.cashback_percent * 100) / 100;
        Object.assign(config, await api('/store/sales/cashback', 'PATCH', cb));
        const status = f.elements.status_message.value.trim();
        const r = await api('/store/sales/config', 'PATCH', { google_review_url: f.elements.google_review_url.value.trim(), loyalty_rules: f.elements.loyalty_rules.value.trim(), loyalty_min_sale_cents: min, status_message: status === DEFAULT_STATUS ? '' : status });
        Object.assign(config, r, { loyalty_enabled: f.elements.loyalty_enabled.checked }); st.textContent = 'Salvo.';
      } catch (err) { st.textContent = err.message.includes('inválidos') ? 'Confira o link (precisa começar com https://) e o prêmio (mínimo 3 letras).' : err.message; }
    };
  }

  // ---------------- Metas e comissões ----------------
  let goalMonth = '';
  const BASES = { addons: 'adicionais', services: 'serviços', all: 'tudo que vendeu' };
  const monthName = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); };
  const bar = (v, goal) => { const pct = goal ? Math.min(100, Math.round(100 * v / goal)) : 0; return goal ? `<div class="fs-goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>` : ''; };
  // Mostra quanto a loja fatura: só abre com a senha do admin (liberação de 15 minutos).
  function goalsLocked(box, alive, msg) {
    box.innerHTML = `<section class="nv-card"><h2>Metas e comissões</h2><p class="nv-help">${FPIcon('lock')} Área restrita. Para ver ou mudar, digite a senha do admin.</p>
      ${msg ? `<p class="nv-help fs-neg">${esc(msg)}</p>` : ''}<button type="button" class="nv-button" id="fsGoalsUnlock">${FPIcon('lock')} Desbloquear</button></section>`;
    $('fsGoalsUnlock').onclick = async () => { if (await ensureAdmin('Metas e comissões pedem a senha do admin.') && alive()) loadGoals(box, alive); };
  }
  // Tipos de meta: serviços, produtos (o resto da venda) e tudo (total vendido). Cada um é opcional.
  const GOAL_KINDS = [['services', 'Serviços', 'services_cents'], ['products', 'Produtos', 'products_cents'], ['all', 'Tudo (total vendido)', 'total_cents']];
  const centsInput = c => c ? (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  async function loadGoals(box, alive) {
    if (!(adminGrant && adminGrant.until > Date.now()) && !(await autoAdmin())) return goalsLocked(box, alive, '');
    let d;
    try { d = await api('/store/sales/performance' + (goalMonth ? '?month=' + goalMonth : ''), 'GET', undefined, { 'X-Admin-Token': adminGrant.token }); }
    catch (err) { if (err.admin_required) { adminGrant = null; if (alive()) goalsLocked(box, alive, 'A liberação expirou. Digite a senha de novo.'); return; } throw err; }
    if (!alive()) return;
    goalMonth = d.month;
    const st = d.store, owner = d.is_owner, pet = d.niche === 'pet';
    const goalsOf = x => x.goals || { services: x.goal_cents || null, products: null, all: null };
    const sg = goalsOf(st);
    const pace = (v, goal) => { const left = Math.max(0, goal - v);
      return !left ? '<b>Meta batida!</b>' : d.days_left ? `Faltam <b>${brl(left)}</b> · ${brl(Math.ceil(left / d.days_left))} por dia nos ${d.days_left} dia${d.days_left > 1 ? 's' : ''} que restam.` : `Faltaram ${brl(left)}.`; };
    // Uma linha por tipo: com meta mostra barra e ritmo; sem meta mostra só o valor vendido.
    const goalRows = (x, g, full) => GOAL_KINDS.filter(([k]) => full || g[k]).map(([k, label, field]) => `<div class="fs-goal-kind">
        <div class="fs-goal-head"><span>${label}${full && k === 'services' && !stats ? ` <small>· ${x.services} vendido${x.services === 1 ? '' : 's'}</small>` : ''}</span><b>${brl(x[field] || 0)}${g[k] ? ` <small>de ${brl(g[k])}</small>` : ''}</b></div>
        ${bar(x[field] || 0, g[k])}${g[k] ? `<p class="nv-help">${Math.round(100 * (x[field] || 0) / g[k])}% da meta. ${full ? pace(x[field] || 0, g[k]) : ''}</p>` : ''}</div>`).join('');
    const goalInputs = (g, who) => GOAL_KINDS.map(([k, label]) => `<label class="nv-field">Meta de ${label.toLowerCase()}${who}<input name="goal_${k}" inputmode="decimal" placeholder="${who ? 'opcional' : 'sem meta'}" value="${centsInput(g[k])}"></label>`).join('');
    const anyStoreGoal = GOAL_KINDS.some(([k]) => sg[k]);
    // Banhos só em pet shop; adicionais só quando a loja usa. Sem nenhum dos dois, a contagem vai no rótulo de Serviços.
    const stats = (pet || st.addons) ? [pet ? `<div><b>${st.baths}</b><small>banhos</small></div>` : '', `<div><b>${st.addons}</b><small>adicionais · ${brl(st.addons_cents)}</small></div>`,
      `<div><b>${st.services}</b><small>serviços vendidos</small></div>`].join('') : '';
    const personLine = p => [pet ? `${p.baths} banho${p.baths === 1 ? '' : 's'}` : '', (pet || p.addons) ? `${p.addons} adiciona${p.addons === 1 ? 'l' : 'is'} (${brl(p.addons_cents)})` : '',
      `${p.services} serviço${p.services === 1 ? '' : 's'} (${brl(p.services_cents)})`, `produtos ${brl(p.products_cents || 0)}`, `${p.sales} venda${p.sales === 1 ? '' : 's'} (${brl(p.total_cents)})`].filter(Boolean).join(' · ');
    box.innerHTML = `<section class="nv-card"><div class="nv-heading"><h2>Metas e comissões</h2><label class="fs-goal-month">Mês <input type="month" id="fsGoalMonth" value="${d.month}"></label></div>
      <div class="fs-goal-store"><p class="fs-goal-title">Loja em ${esc(monthName(d.month))}</p>
        ${goalRows(st, sg, true)}
        ${anyStoreGoal ? '' : `<p class="nv-help">${owner ? 'Sem meta da loja para este mês. Defina abaixo a de serviços, a de produtos e/ou a do total.' : 'Sem meta da loja para este mês.'}</p>`}
        ${stats ? `<div class="fs-goal-stats">${stats}</div>` : ''}
        ${owner ? `<form id="fsGoalForm" class="fs-row fs-goal-form">${goalInputs(sg, '')}<button class="nv-button">Salvar metas</button><span class="nv-help" id="fsGoalStatus" role="status">Preencha só as que quiser usar. Cada meta continua valendo nos meses seguintes até ser mudada.</span></form>` : ''}</div>
      <h3>${owner ? 'Por pessoa' : 'Você'}</h3>
      <div class="fs-goal-people">${d.people.map(p => { const pg = goalsOf(p); return `<div class="fs-goal-person" data-user="${p.user_id}">
        <div class="fs-goal-head"><span><b>${esc(p.name)}</b>${p.active ? '' : ' <small>(inativo)</small>'}</span><b>${brl(p.total_cents)} <small>vendido</small></b></div>
        ${goalRows(p, pg, false)}
        <p class="nv-help">${personLine(p)}</p>
        <p class="fs-goal-comm">${p.commission_percent ? `Comissão: <b>${brl(p.commission_cents)}</b> <small>(${String(p.commission_percent).replace('.', ',')}% sobre ${BASES[p.commission_base]})</small>` : '<small>Sem comissão</small>'}
          ${owner ? `<button type="button" class="fs-link" data-goal-edit="${p.user_id}">${FPIcon('edit')} Ajustar</button>` : ''}</p>
        <form class="fs-row fs-goal-edit" data-goal-form="${p.user_id}" hidden>
          <label class="nv-field">Comissão (%)<input name="pct" inputmode="decimal" value="${String(p.commission_percent || 0).replace('.', ',')}"></label>
          <label class="nv-field">Sobre<select name="base">${Object.entries(BASES).map(([k, v]) => `<option value="${k}" ${p.commission_base === k ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></label>
          ${goalInputs(pg, ' (pessoal)')}
          <button class="nv-button">Salvar</button><span class="nv-help" role="status"></span></form></div>`; }).join('') || '<p class="nv-help">Nenhuma venda neste mês.</p>'}</div>
      <p class="nv-help">Conta o que aparece como <b>Vendedor</b> em cada venda do caixa (vendas canceladas não contam). Serviços = itens de serviço já com desconto e cashback usado. Produtos = o resto da venda (total menos serviços). Tudo = total vendido.${(pet || st.addons) ? ' Adicional = serviço marcado como adicional no cadastro (Caixa → Serviço → Editar).' : ''}${pet ? ' Banhos = serviços com "banho" no nome.' : ''}</p></section>`;
    $('fsGoalMonth').onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { goalMonth = e.target.value; loadGoals(box, alive); } };
    // "30.000" (ponto de milhar, sem vírgula) também vale 30 mil.
    const money = v => { let t = v.trim(); if (!t) return null; if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); const c = parseMoney(t); return Number.isFinite(c) && c >= 0 ? c : NaN; };
    // Lê as 3 metas do formulário e grava só as que mudaram.
    const readGoals = (form, current) => { const out = []; for (const [k, label] of GOAL_KINDS) { const c = money(form.elements['goal_' + k].value);
      if (Number.isNaN(c)) return { error: `Meta de ${label.toLowerCase()} inválida.` }; if ((c || null) !== (current[k] || null)) out.push([k, c || null]); } return { changes: out }; };
    if ($('fsGoalForm')) $('fsGoalForm').onsubmit = async e => {
      e.preventDefault(); const out = $('fsGoalStatus'), r = readGoals(e.currentTarget, sg);
      if (r.error) { out.textContent = r.error; return; }
      if (!r.changes.length) { out.textContent = 'Nada mudou.'; return; }
      try { for (const [kind, c] of r.changes) await adminApi('/store/sales/goals', 'PUT', { month: goalMonth, kind, target_cents: c }, 'Mudar a meta pede a senha do admin.'); await loadGoals(box, alive); } catch (err) { out.textContent = err.message; }
    };
    box.querySelectorAll('[data-goal-edit]').forEach(b => b.onclick = () => { const f = box.querySelector(`[data-goal-form="${b.dataset.goalEdit}"]`); f.hidden = !f.hidden; if (!f.hidden) f.elements.pct.focus(); });
    box.querySelectorAll('[data-goal-form]').forEach(f => f.onsubmit = async e => {
      e.preventDefault(); const out = f.querySelector('[role=status]'), pct = parseMoney(f.elements.pct.value || '0') / 100;
      const person = d.people.find(p => p.user_id === f.dataset.goalForm), r = readGoals(f, goalsOf(person));
      if (!(pct >= 0 && pct <= 100)) { out.textContent = 'Comissão deve ficar entre 0 e 100%.'; return; }
      if (r.error) { out.textContent = r.error; return; }
      try {
        await adminApi('/store/sales/commission/' + f.dataset.goalForm, 'PATCH', { commission_percent: Math.round(pct * 100) / 100, commission_base: f.elements.base.value }, 'Mudar a comissão pede a senha do admin.');
        for (const [kind, c] of r.changes) await adminApi('/store/sales/goals', 'PUT', { month: goalMonth, user_id: f.dataset.goalForm, kind, target_cents: c }, 'Mudar a meta pede a senha do admin.');
        await loadGoals(box, alive);
      } catch (err) { out.textContent = err.message; }
    });
  }

  // ---------------- Serviços do dia / período ----------------
  // Lista para a atendente conferir no fim do dia (como a planilha diária): serviços pagos e a receber,
  // e pedidos abertos sem venda lançada. Com período (de/até) e filtros (tipo, serviço, vendedor,
  // situação) calcula a comissão sobre o que está na lista. Imprime e baixa planilha (CSV que abre no Excel).
  let dsFrom = '', dsTo = '';
  const dsF = { kind: 'all', svc: '', seller: '', status: 'all', pct: null };
  let dsView = ''; // 'sum' (resumo por serviço) ou 'list'; vazio = resumo no período, lista num dia só
  const payText = x => Array.isArray(x.payments) && x.payments.length ? x.payments.map(p => (METHODS[p.method] || p.method) + ' ' + brl(p.amount_cents)).join(' + ') : METHODS[x.payment_method] || x.payment_method || '';
  const shiftDay = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const dayLabel = d => new Date(d + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  const brDay = d => d.split('-').reverse().join('/');
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const localDay = at => { const t = new Date(at); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const svcKey = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const DS_KINDS = { all: 'Todos os serviços', addon: 'Apenas adicionais', main: 'Sem os adicionais', bath: 'Apenas banhos' };
  const DS_STATUS = { all: 'Pagos e a receber', paid: 'Só pagos', open: 'Só a receber' };
  const pctKey = () => 'fp_ds_pct_' + (config?.id || config?.name || '');
  const savedPct = () => { try { const v = localStorage.getItem(pctKey()); return v == null ? null : Number(v); } catch { return null; } };
  const savePct = v => { try { v == null ? localStorage.removeItem(pctKey()) : localStorage.setItem(pctKey(), String(v)); } catch { /* navegador sem armazenamento */ } };
  async function loadDayServices(box, alive) {
    const qs = dsFrom ? '?from=' + dsFrom + '&to=' + (dsTo || dsFrom) : '';
    const d = await api('/store/sales/day-services' + qs); if (!alive()) return;
    dsFrom = d.from || d.day; dsTo = d.to || dsFrom;
    const single = dsFrom === dsTo, span = daysBetween(dsFrom, dsTo) + 1;
    const tech = config?.niche === 'electronics' && !!window.FPServiceOrders, petCol = tech ? 'Aparelho' : 'Pet';
    const all = [...d.paid.map(x => ({ ...x, at: x.created_at, status: 'Pago · ' + payText(x), paidOk: true, ref: 'Venda ' + x.sale_number })),
      ...d.pending.map(x => ({ ...x, at: x.created_at, status: 'A receber', ref: 'A receber #' + x.number }))].sort((a, b) => new Date(a.at) - new Date(b.at));
    // Opções dos filtros a partir do que veio no período (serviço pelo nome, sem diferenciar maiúsculas).
    const svcNames = new Map(); all.forEach(x => { const k = svcKey(x.service); if (k && !svcNames.has(k)) svcNames.set(k, x.service.trim()); });
    const sellers = new Map(); all.forEach(x => { if (x.seller_id) sellers.set(x.seller_id, x.seller_name || 'Sem nome'); });
    (d.commissions || []).forEach(c => { if (!sellers.has(c.id) && dsF.seller === c.id) sellers.set(c.id, c.name); });
    if (dsF.svc && !svcNames.has(dsF.svc)) dsF.svc = '';
    if (dsF.seller && !sellers.has(dsF.seller)) dsF.seller = '';
    const isBath = x => /banho/i.test(x.service || '');
    const rows = all.filter(x => (dsF.kind === 'all' || (dsF.kind === 'addon' ? x.addon : dsF.kind === 'main' ? !x.addon : isBath(x)))
      && (!dsF.svc || svcKey(x.service) === dsF.svc) && (!dsF.seller || x.seller_id === dsF.seller)
      && (dsF.status === 'all' || (dsF.status === 'paid' ? x.paidOk : !x.paidOk)));
    const filtered = rows.length !== all.length || dsF.kind !== 'all' || dsF.svc || dsF.seller || dsF.status !== 'all';
    // Resumo por serviço (como o relatório do sistema antigo): quantidade (pets diferentes), valor (média por pet),
    // e totais por grupo: banhos, tosas, adicionais e outros.
    const petOf = (x, i) => x.customer_id ? x.customer_id + '|' + svcKey(x.pet) : 'r' + i;
    const groupOf = list => { const pets = new Set(list.map(x => x.pk)), v = list.reduce((a, x) => a + x.total_cents, 0); return { n: list.length, pets: pets.size, cents: v, avg: pets.size ? Math.round(v / pets.size) : 0 }; };
    const keyed = rows.map((x, i) => ({ ...x, pk: petOf(x, i) }));
    const bySvc = new Map(); keyed.forEach(x => { const k = svcKey(x.service) || '—'; if (!bySvc.has(k)) bySvc.set(k, []); bySvc.get(k).push(x); });
    const summary = [...bySvc].map(([k, list]) => ({ key: k, name: (list[0].service || 'Sem nome').trim(), addon: list.some(x => x.addon), ...groupOf(list) })).sort((a, b) => b.n - a.n || b.cents - a.cents || a.name.localeCompare(b.name, 'pt-BR'));
    // Pets diferentes do total = soma dos pets de cada serviço (o mesmo pet em dois serviços conta nos dois).
    const sumTot = { n: rows.length, pets: summary.reduce((a, r) => a + r.pets, 0), cents: summary.reduce((a, r) => a + r.cents, 0) }; sumTot.avg = sumTot.pets ? Math.round(sumTot.cents / sumTot.pets) : 0;
    const isTosa = x => /tosa/i.test(x.service || '');
    const groups = [['Banhos', keyed.filter(isBath)], ['Tosas', keyed.filter(x => isTosa(x) && !isBath(x))], ['Adicionais', keyed.filter(x => x.addon && !isBath(x) && !isTosa(x))], ['Outros', keyed.filter(x => !x.addon && !isBath(x) && !isTosa(x))]]
      .map(([label, list]) => ({ label, ...groupOf(list) })).filter(g => g.n);
    const view = dsView || (single ? 'list' : 'sum');
    const qty = r => `${r.n} <small>(${r.pets})</small>`, val = r => `${brl(r.cents)} <small>(${brl(r.avg)})</small>`;
    const summaryHtml = rows.length ? `<div class="fs-ds-groups">${groups.map(g => `<div><small>${g.label}</small><b>${g.n} <span>(${g.pets})</span></b><span>${brl(g.cents)} <small>(${brl(g.avg)})</small></span></div>`).join('')}</div>
      <div class="fs-day-table fs-ds-sum" role="table"><div class="fs-ds-srow fs-day-h" role="row"><span>Serviço</span><span class="n">Quantidade <small>(pets)</small></span><span class="n">Valor <small>(média por pet)</small></span></div>
        ${summary.map(r => `<div class="fs-ds-srow" role="row"><span><button type="button" class="fs-link" data-ds-svc="${esc(r.key)}" title="Ver só este serviço">${esc(r.name)}</button>${r.addon ? ' <span class="fs-tag">adicional</span>' : ''}</span><span class="n">${qty(r)}</span><span class="n">${val(r)}</span></div>`).join('')}
        <div class="fs-ds-srow fs-ds-total" role="row"><span>Total</span><span class="n">${qty(sumTot)}</span><span class="n">${val(sumTot)}</span></div></div>
      <p class="nv-help">Entre parênteses: quantos pets diferentes e o valor médio por pet.</p>` : '';
    const total = rows.reduce((a, x) => a + x.total_cents, 0), open = rows.filter(x => !x.paidOk).reduce((a, x) => a + x.total_cents, 0);
    const baths = rows.filter(isBath).length, addons = rows.filter(x => x.addon).length;
    // Comissão: % digitado (lembrado neste navegador) ou, escolhido um vendedor, o % cadastrado em Metas e comissões.
    const conf = dsF.seller ? (d.commissions || []).find(c => c.id === dsF.seller) : null;
    const pct = dsF.pct != null ? dsF.pct : conf && conf.percent > 0 ? conf.percent : savedPct();
    const commission = pct ? Math.round(total * pct / 100) : 0;
    const BASES = { addons: 'adicionais', services: 'serviços', all: 'tudo' };
    const filterText = [DS_KINDS[dsF.kind], dsF.svc ? svcNames.get(dsF.svc) : '', dsF.seller ? 'vendedor ' + sellers.get(dsF.seller) : '', dsF.status !== 'all' ? DS_STATUS[dsF.status] : ''].filter(Boolean).join(' · ');
    const periodText = single ? dayLabel(dsFrom) : `${brDay(dsFrom)} a ${brDay(dsTo)} (${span} dias)`;
    const when = x => (single ? '' : brDay(localDay(x.at)).slice(0, 5) + ' ') + hhmm(x.at);
    const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    const addonHint = dsF.kind === 'addon' && !rows.length && all.length
      ? '<p class="nv-help fs-ds-hint">Nenhum serviço deste período está marcado como <b>adicional</b>. Marque no cadastro do serviço (Caixa → Serviço → Editar → "Serviço adicional") ou escolha o serviço pelo nome no filtro "Serviço".</p>' : '';
    box.innerHTML = `<section class="nv-card fs-day"><div class="nv-heading"><h2>${single ? 'Serviços do dia' : 'Serviços do período'}</h2>
        <div class="fs-day-nav"><button type="button" class="nv-button secondary fs-small" id="fsDayPrev" aria-label="${single ? 'Dia anterior' : 'Período anterior'}">‹</button>
          <label class="fs-ds-date"><small>De</small><input type="date" id="fsDayFrom" value="${dsFrom}" max="${d.today}" aria-label="Data inicial"></label>
          <label class="fs-ds-date"><small>Até</small><input type="date" id="fsDayTo" value="${dsTo}" min="${dsFrom}" max="${d.today}" aria-label="Data final"></label>
          <button type="button" class="nv-button secondary fs-small" id="fsDayNext" aria-label="${single ? 'Próximo dia' : 'Próximo período'}" ${dsTo >= d.today ? 'disabled' : ''}>›</button></div></div>
      <div class="fs-ds-quick" role="group" aria-label="Período rápido">${[['today', 'Hoje'], ['yesterday', 'Ontem'], ['week', '7 dias'], ['month', 'Este mês'], ['lastmonth', 'Mês passado']].map(([k, t]) => `<button type="button" class="fs-chip" data-ds-quick="${k}">${t}</button>`).join('')}</div>
      <div class="fs-ds-filters">
        <label class="nv-field">Tipo<select id="fsDsKind">${opt(DS_KINDS, dsF.kind)}</select></label>
        <label class="nv-field">Serviço<select id="fsDsSvc"><option value="">Todos</option>${opt(Object.fromEntries([...svcNames].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))), dsF.svc)}</select></label>
        <label class="nv-field">Vendedor<select id="fsDsSeller"><option value="">Todos</option>${opt(Object.fromEntries([...sellers].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))), dsF.seller)}</select></label>
        <label class="nv-field">Situação<select id="fsDsStatus">${opt(DS_STATUS, dsF.status)}</select></label>
        ${filtered ? '<button type="button" class="nv-button secondary fs-small" id="fsDsClear">Limpar filtros</button>' : ''}
      </div>
      <p class="nv-help">${esc(periodText)}${filtered ? ' · ' + esc(filterText) : ''}. Cada linha é um serviço lançado no caixa (pago) ou guardado em "A receber".</p>
      <div class="fs-goal-stats"><div><b>${rows.length}</b><small>serviços</small></div>${isPet() ? `<div><b>${baths}</b><small>banhos</small></div>` : ''}${isPet() || addons ? `<div><b>${addons}</b><small>adicionais</small></div>` : ''}<div><b>${brl(total)}</b><small>total</small></div><div><b>${brl(open)}</b><small>a receber</small></div>
        <div class="fs-ds-comm"><label><small>Comissão</small><span><input id="fsDsPct" inputmode="decimal" value="${pct ? String(pct).replace('.', ',') : ''}" placeholder="0" aria-label="Percentual de comissão">%</span></label><b id="fsDsCommVal">${brl(commission)}</b>
          <small>${conf && conf.percent > 0 && dsF.pct == null ? `cadastrado: ${String(conf.percent).replace('.', ',')}% sobre ${BASES[conf.base] || conf.base}` : 'sobre o total da lista'}</small></div></div>
      ${addonHint}
      <div class="fs-row fs-day-actions"><button type="button" class="nv-button secondary" id="fsDayPrint">${FPIcon('printer')} Imprimir</button><button type="button" class="nv-button secondary" id="fsDayCsv">${FPIcon('copy')} Baixar planilha</button></div>
      ${d.orders_without_sale.length ? `<div class="fs-day-warn"><b>${FPIcon('alert')} ${d.orders_without_sale.length} pedido${d.orders_without_sale.length > 1 ? 's' : ''} ${single ? 'do dia' : 'do período'} sem venda lançada</b><small>Confira se o serviço foi cobrado ou guardado em "A receber".</small>
        <ul>${d.orders_without_sale.map(o => `<li>${when({ at: o.created_at })} · pedido ${esc(o.order_number || '')} · ${custLink(o.customer_id, esc(o.customer_name || 'sem cliente'))}${o.pet ? ' · ' + esc(o.pet) : ''}${o.service ? ' · ' + esc(o.service) : ''}</li>`).join('')}</ul></div>` : ''}
      ${rows.length ? `<div class="fs-ds-tabs" role="tablist"><button type="button" role="tab" class="fs-chip" data-ds-view="sum" aria-selected="${view === 'sum'}">Resumo por serviço</button><button type="button" role="tab" class="fs-chip" data-ds-view="list" aria-selected="${view === 'list'}">Lista (${rows.length})</button></div>` : ''}
      ${view === 'sum' ? summaryHtml : ''}
      ${view === 'list' && rows.length ? `<div class="fs-day-table${single ? '' : ' fs-day-range'}" role="table"><div class="fs-day-row fs-day-h" role="row"><span>${single ? 'Hora' : 'Data'}</span><span>Cliente</span><span>${petCol}</span><span>Serviço</span><span class="n">Valor</span><span>Situação</span><span>Vendedor</span></div>
        ${rows.map((x, i) => `<div class="fs-day-row${x.paidOk ? '' : ' fs-day-open'}" role="row"><span>${when(x)}</span><span>${custLink(x.customer_id, esc(x.customer_name || 'Sem cliente'))}</span><span>${esc(x.pet || '')}</span><span>${esc(x.service || '')}${x.addon ? ' <span class="fs-tag">adicional</span>' : ''}</span><span class="n">${brl(x.total_cents)}</span><span>${esc(x.status)}${tech && x.paidOk ? ` <button type="button" class="fs-link" data-ds-warranty="${i}">${FPIcon('receipt')} Garantia</button>` : ''}</span><span>${esc(x.seller_name || '')}</span></div>`).join('')}</div>`
        : rows.length ? '' : `<p class="nv-help">${all.length ? 'Nenhum serviço com estes filtros.' : single ? 'Nenhum serviço lançado neste dia.' : 'Nenhum serviço lançado neste período.'}</p>`}</section>`;
    box.querySelectorAll('[data-ds-warranty]').forEach(b => b.onclick = () => window.FPServiceOrders.warrantyFromDay(rows[b.dataset.dsWarranty], localDay(rows[b.dataset.dsWarranty].at)));
    const reload = () => loadDayServices(box, alive);
    box.querySelectorAll('[data-ds-view]').forEach(b => b.onclick = () => { dsView = b.dataset.dsView; reload(); });
    box.querySelectorAll('[data-ds-svc]').forEach(b => b.onclick = () => { dsF.svc = b.dataset.dsSvc; dsView = 'list'; reload(); });
    const go = (from, to) => { if (to > d.today) to = d.today; if (from > to) from = to; dsFrom = from; dsTo = to; reload(); };
    $('fsDayFrom').onchange = e => { const v = e.target.value; if (v) go(v, v > dsTo ? v : dsTo); };
    $('fsDayTo').onchange = e => { const v = e.target.value; if (v) go(v < dsFrom ? v : dsFrom, v); };
    $('fsDayPrev').onclick = () => go(shiftDay(dsFrom, -span), shiftDay(dsTo, -span));
    $('fsDayNext').onclick = () => go(shiftDay(dsFrom, span), shiftDay(dsTo, span));
    box.querySelectorAll('[data-ds-quick]').forEach(b => b.onclick = () => {
      const t = d.today, m = t.slice(0, 8) + '01', pm = shiftDay(m, -1);
      const r = { today: [t, t], yesterday: [shiftDay(t, -1), shiftDay(t, -1)], week: [shiftDay(t, -6), t], month: [m, t], lastmonth: [pm.slice(0, 8) + '01', pm] }[b.dataset.dsQuick];
      go(r[0], r[1]);
    });
    const setF = (k, v) => { dsF[k] = v; if (k === 'seller') dsF.pct = null; reload(); };
    $('fsDsKind').onchange = e => setF('kind', e.target.value);
    $('fsDsSvc').onchange = e => setF('svc', e.target.value);
    $('fsDsSeller').onchange = e => setF('seller', e.target.value);
    $('fsDsStatus').onchange = e => setF('status', e.target.value);
    if ($('fsDsClear')) $('fsDsClear').onclick = () => { Object.assign(dsF, { kind: 'all', svc: '', seller: '', status: 'all', pct: null }); reload(); };
    // % da comissão: recalcula enquanto digita, sem redesenhar a lista (não perde o foco).
    $('fsDsPct').oninput = e => {
      const t = e.target.value.trim(), v = t ? Number(t.replace(',', '.')) : null;
      if (v != null && !(v >= 0 && v <= 100)) { $('fsDsCommVal').textContent = '—'; return; }
      dsF.pct = v; if (!dsF.seller) savePct(v);
      $('fsDsCommVal').textContent = brl(v ? Math.round(total * v / 100) : 0);
    };
    const curPct = () => dsF.pct != null ? dsF.pct : pct;
    const commLine = () => { const p = curPct(); return p ? `Comissão ${String(p).replace('.', ',')}% sobre ${brl(total)} = ${brl(Math.round(total * p / 100))}` : ''; };
    const cells = x => [brDay(localDay(x.at)), hhmm(x.at), x.customer_name || '', x.pet || '', x.service || '', centsText(x.total_cents), x.paidOk ? 'Pago' : 'A receber', x.paidOk ? payText(x) : '', x.seller_name || '', x.addon ? 'Sim' : 'Não'];
    $('fsDayCsv').onclick = () => {
      const q = v => '"' + String(v).replace(/"/g, '""') + '"';
      const p = curPct();
      const foot = [[], ['Total', '', '', '', '', centsText(total)], ...(p ? [['Comissão ' + String(p).replace('.', ',') + '%', '', '', '', '', centsText(Math.round(total * p / 100))]] : []), ...(filtered ? [['Filtros: ' + filterText]] : [])];
      if (view === 'sum') {
        const sumRows = [['Serviço', 'Adicional', 'Quantidade', 'Pets', 'Valor', 'Média por pet'], ...summary.map(r => [r.name, r.addon ? 'Sim' : 'Não', r.n, r.pets, centsText(r.cents), centsText(r.avg)]),
          ['Total', '', sumTot.n, sumTot.pets, centsText(sumTot.cents), centsText(sumTot.avg)], [], ...groups.map(g => [g.label, '', g.n, g.pets, centsText(g.cents), centsText(g.avg)]),
          ...(p ? [[], ['Comissão ' + String(p).replace('.', ',') + '%', '', '', '', centsText(Math.round(total * p / 100))]] : []), ['Período: ' + periodText + (filtered ? ' · ' + filterText : '')]];
        const csvS = '\ufeff' + sumRows.map(r => r.map(q).join(';')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvS], { type: 'text/csv;charset=utf-8' })); a.download = single ? `resumo-servicos-${dsFrom}.csv` : `resumo-servicos-${dsFrom}-a-${dsTo}.csv`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return;
      }
      const csv = '﻿' + [['Data', 'Hora', 'Cliente', petCol, 'Serviço', 'Valor', 'Situação', 'Pagamento', 'Vendedor', 'Adicional'], ...rows.map(cells), ...foot].map(r => r.map(q).join(';')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = single ? `servicos-${dsFrom}.csv` : `servicos-${dsFrom}-a-${dsTo}.csv`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    };
    $('fsDayPrint').onclick = () => {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Serviços ${single ? dsFrom : dsFrom + ' a ' + dsTo}</title><style>body{font:12px Arial,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border-bottom:1px solid #ccc;padding:4px;text-align:left}.n{text-align:right}.ok{width:18px}.c{margin-top:6px;font-weight:bold}</style></head><body>
        <h1>${single ? 'Serviços do dia' : 'Serviços do período'} · ${esc(config?.name || '')}</h1><div>${esc(periodText)}${filtered ? ' · ' + esc(filterText) : ''}</div><div>${rows.length} serviços · ${baths} banhos · ${addons} adicionais · total ${brl(total)} · a receber ${brl(open)}</div>${commLine() ? `<div class="c">${esc(commLine())}</div>` : ''}
${view === 'sum' ? `
        <table><thead><tr><th>Serviço</th><th class="n">Quantidade (pets)</th><th class="n">Valor (média por pet)</th></tr></thead><tbody>
        ${summary.map(r => `<tr><td>${esc(r.name)}${r.addon ? ' (adicional)' : ''}</td><td class="n">${r.n} (${r.pets})</td><td class="n">${brl(r.cents)} (${brl(r.avg)})</td></tr>`).join('')}
        <tr><th>Total</th><th class="n">${sumTot.n} (${sumTot.pets})</th><th class="n">${brl(sumTot.cents)} (${brl(sumTot.avg)})</th></tr></tbody></table>
        <table><tbody>${groups.map(g => `<tr><td>${g.label}</td><td class="n">${g.n} (${g.pets})</td><td class="n">${brl(g.cents)} (${brl(g.avg)})</td></tr>`).join('')}</tbody></table>` : `
        <table><thead><tr><th class="ok">✓</th><th>${single ? 'Hora' : 'Data'}</th><th>Cliente</th><th>${petCol}</th><th>Serviço</th><th class="n">Valor</th><th>Situação</th><th>Vendedor</th></tr></thead><tbody>
        ${rows.map(x => `<tr><td class="ok">☐</td><td>${when(x)}</td><td>${esc(x.customer_name || '')}</td><td>${esc(x.pet || '')}</td><td>${esc(x.service || '')}${x.addon ? ' (adicional)' : ''}</td><td class="n">${brl(x.total_cents)}</td><td>${esc(x.status)}</td><td>${esc(x.seller_name || '')}</td></tr>`).join('')}</tbody></table>`}
        ${d.orders_without_sale.length ? `<h1 style="margin-top:14px">Pedidos sem venda lançada</h1><ul>${d.orders_without_sale.map(o => `<li>${when({ at: o.created_at })} · pedido ${esc(o.order_number || '')} · ${esc(o.customer_name || '')}${o.pet ? ' · ' + esc(o.pet) : ''}</li>`).join('')}</ul>` : ''}</body></html>`;
      const frame = document.createElement('iframe'); frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.append(frame);
      frame.contentDocument.open(); frame.contentDocument.write(html); frame.contentDocument.close();
      setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 60000); } }, 250);
    };
  }

  // ---------------- Integração com o painel ----------------
  const css = `.fs-model-hit:empty{display:none}.fs-model-hit{margin:-4px 0 10px}.fs-hit-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}.fs-hit-list .fs-chip{text-align:left}
.fs-q-prices{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.fs-q-chip{font-size:12px;padding:2px 8px;border:1px solid #D0D5DD;border-radius:999px;background:#fff}.fs-q-best{border-color:#12B76A;background:#ECFDF3;color:#05603A;font-weight:700}.fs-q input{width:96px}.fs-q input.fs-q-qty{width:64px}.fs-q input.fs-neg{border-color:#D92D20;background:#FEF3F2}.fs-q .fs-sale-end{gap:8px;align-items:flex-end}
.fs-part-loc{margin:14px 0 4px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--nv-muted,#667085)}
.fs-part-end{align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}.fs-count{display:flex;flex-direction:column;font-size:11px;color:var(--nv-muted,#667085)}.fs-count input{width:74px;padding:7px 8px;font-size:16px;font-weight:600;text-align:center;border:1px solid #D0D5DD;border-radius:8px}
.fs-more{position:relative}.fs-more summary{display:inline-block;list-style:none;cursor:pointer;padding:6px 10px;border:1px solid #D0D5DD;border-radius:8px;font-weight:700}.fs-more summary::-webkit-details-marker{display:none}.fs-more[open]>div{position:absolute;right:0;z-index:5;display:flex;flex-direction:column;gap:4px;background:#fff;border:1px solid #E4E7EC;border-radius:10px;padding:6px;box-shadow:0 8px 24px rgba(16,24,40,.12);min-width:170px}
.fs-tag-warn{color:#B54708;font-weight:600}.fs-rs-h{margin:18px 0 4px;font-size:15px}.fs-tag-due{color:#B54708;font-weight:600}.fs-sale-peek{margin-top:8px;padding:10px 12px;border:1px solid #E4E7EC;border-radius:10px;background:#FCFCFD;font-size:13px;display:flex;flex-direction:column;gap:4px}.fs-sale-peek[hidden]{display:none}.fs-peek-t{width:100%;border-collapse:collapse}.fs-peek-t td{padding:3px 0;border-bottom:1px solid #F2F4F7}.fs-peek-t .n{text-align:right;white-space:nowrap}.fs-peek-tot td{font-weight:700;border-bottom:0}.fs-rs-open .fs-hit-list{margin-top:6px}.fs-restock-view,.fs-part-filter{margin:8px 0}.fs-restock-view .fs-chip b{display:inline-flex;align-items:center;gap:6px}
.fs-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:16px;align-items:start}.fs-col-report{display:flex;flex-direction:column;gap:16px;min-width:0}.fs-col-report .fs-moves{margin-top:0}
  @media(max-width:900px){.fs-grid{grid-template-columns:1fr}.fs-newsale{order:-1}}
  .fs-cashbar{position:relative}.fs-cashbar-side{display:flex;flex-direction:column;align-items:flex-end;gap:10px;margin-left:auto}.fs-cashbar:has(.fs-seller:not([hidden])) .fs-cashbar-side{padding-top:26px}
  .fs-seller{position:absolute;top:12px;right:16px;display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--nv-muted)}.fs-seller[hidden]{display:none}
  .fs-seller select{width:auto;max-width:180px;padding:5px 28px 5px 12px;border:1px solid var(--nv-border);border-radius:999px;font:inherit;font-size:13px;font-weight:600;color:var(--nv-ink,#111);background-color:var(--nv-surface,#fff)}
  @media(max-width:900px){.fs-cashbar-side{align-items:stretch;margin-left:0;width:100%}.fs-cashbar:has(.fs-seller:not([hidden])){padding-top:48px}.fs-cashbar:has(.fs-seller:not([hidden])) .fs-cashbar-side{padding-top:0}}
  .fs-newsale>h2{margin:0 0 12px}.fs-mode{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 16px}
  .fs-mode button{padding:12px 10px;border:1.5px solid var(--nv-border);border-radius:12px;background:var(--nv-surface,#fff);font:inherit;font-size:15px;font-weight:700;color:var(--nv-ink,#111);cursor:pointer}
  .fs-mode button[aria-pressed=true]{background:var(--nv-blue);border-color:var(--nv-blue);color:#fff}.fs-mode button:focus-visible{outline:2px solid var(--nv-blue);outline-offset:2px}
  #fsSale [data-only][hidden]{display:none!important}
  .fs-sugg{position:relative}.fs-drop{position:absolute;left:0;right:0;top:100%;z-index:30;margin-top:2px;max-height:280px;overflow:auto}.fs-drop:empty{display:none}.fs-drop button,.fs-drop p{background:var(--nv-surface,#fff);box-shadow:0 6px 18px rgba(16,24,40,.08)}.fs-drop p{margin:0;padding:8px 10px;border-radius:10px;border:1px dashed var(--nv-border)}
  .fs-chip.fs-chip-on{border-color:var(--nv-blue);box-shadow:0 0 0 1.5px var(--nv-blue) inset}.fs-tag-svc{display:inline-block;padding:1px 8px;border-radius:999px;background:var(--nv-blue-soft);font-size:12px;font-weight:600}
  #fsSvc .fs-picked{background:var(--nv-surface,#fff)}#fsSvc .nv-field input,#fsSvc .nv-field select{width:100%}
  .fs-pricesec{margin-bottom:22px}#fsPkQ{min-height:42px;padding:10px 12px;border:1px solid var(--nv-border,#e5e7eb);border-radius:10px;font:inherit}.fs-pklist{max-height:300px;overflow:auto;border:1px solid var(--nv-border,#e5e7eb);border-radius:10px;padding:6px 10px;display:grid;gap:2px}.fs-pk{display:flex;gap:8px;align-items:center;font-size:14px;padding:3px 0}.fs-pk span{flex:1}
  .fs-pcart-total.fs-sub{color:var(--nv-muted);font-size:14px}.fs-costgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.fs-costcol{border:1px solid var(--nv-border,#e5e7eb);border-radius:12px;padding:10px 12px}.fs-costline{display:flex;justify-content:space-between;gap:8px;padding:3px 0;font-size:14px}.fs-costline span{color:var(--nv-text,#374151)}.fs-costnet{border-top:1px solid var(--nv-border,#e5e7eb);margin-top:4px;padding-top:6px;font-size:15px}.fs-cost{color:#b54708}.fs-costs{margin-bottom:16px}.fs-costs .nv-heading{flex-wrap:wrap;gap:4px 12px;align-items:baseline}
  @media (max-width:760px){.fs-costgrid{grid-template-columns:1fr}}
  .fs-varmode{border:1px solid var(--nv-border,#e5e7eb);border-radius:10px;padding:8px 12px;margin:6px 0 10px;display:grid;gap:6px;font-size:14px}.fs-varmode legend{font-size:13px;color:var(--nv-muted);padding:0 4px}
  .fs-season{display:block;font-size:11px;color:#b54708}.fs-admin-dialog{width:min(420px,calc(100% - 24px))}.fs-admin-dialog h2{display:flex;align-items:center;gap:8px;font-size:18px;margin:0 0 6px}
  .fs-private .fs-costgrid b{color:transparent!important;background:var(--nv-border);border-radius:6px;user-select:none}
  .fs-cashbar{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:16px}.fs-kpis{display:flex;gap:24px;flex-wrap:wrap;margin-top:6px}.fs-kpis div{display:flex;flex-direction:column}.fs-kpis small{color:var(--nv-muted)}.fs-kpis b{font-size:22px}
  .fs-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.fs-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}.fs-row>*{min-width:0}.fs-grow{flex:1 1 180px}.fs-small{padding:6px 10px!important;font-size:13px!important;min-height:0!important}.fs-small-row{margin-top:6px}.fs-wide{width:100%;margin-top:8px}
  .fs-pend-edit{border:1px solid var(--nv-border);border-radius:10px;padding:8px 12px 4px;margin:0 0 10px}.fs-pend-edit legend{font-size:13px;font-weight:600;padding:0 4px}
  .fs-methods{border:0;padding:0;margin:8px 0;display:flex;gap:6px;flex-wrap:wrap}.fs-methods legend{font-size:13px;color:var(--nv-text);margin-bottom:6px}.fs-methods label{cursor:pointer}.fs-methods input{position:absolute;opacity:0;pointer-events:none}.fs-methods span{display:inline-block;padding:8px 14px;border:1px solid var(--nv-border);border-radius:999px;background:var(--nv-surface)}.fs-methods input:checked+span{background:var(--nv-blue);border-color:var(--nv-blue);color:#fff}.fs-methods input:focus-visible+span{outline:2px solid var(--nv-blue);outline-offset:2px}
  .fs-results{display:flex;flex-direction:column;gap:4px;margin-top:4px}.fs-results button{text-align:left;border:1px solid var(--nv-border);border-radius:10px;background:var(--nv-surface);padding:8px 10px;cursor:pointer}.fs-results button:hover{border-color:var(--nv-blue)}
  .fs-picked,.fs-last{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;border:1px solid var(--nv-border);border-radius:12px;padding:10px 12px;background:var(--nv-blue-soft)}.fs-last{margin-top:14px}
  .fs-pix{display:grid;justify-items:center;gap:10px;text-align:center;min-width:min(340px,80vw)}.fs-pix-amt{font-size:1.8rem;font-weight:800}
  .fs-pix-qr{width:260px;height:260px;max-width:70vw;max-height:70vw;image-rendering:pixelated;border:1px solid var(--nv-border);border-radius:12px;background:#fff;padding:6px}.fs-pix-qr.fs-pix-done{opacity:.25}
  .fs-pix-link{display:flex;gap:6px;width:100%}.fs-pix-link input{flex:1;min-width:0;font-size:.8rem}
  .fs-pix-state{font-size:1.05rem;margin:4px 0}.fs-pix-wait{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--nv-blue,#2563eb);animation:fsPixPulse 1s infinite alternate;vertical-align:middle}
  @keyframes fsPixPulse{from{opacity:.25}to{opacity:1}}
  .fs-loyal{display:flex;align-items:center;gap:8px;margin-top:4px}.fs-bar{width:110px;height:6px;border-radius:9px;background:var(--nv-border);overflow:hidden}.fs-bar span{display:block;height:100%;background:var(--nv-green)}.fs-loyal small{color:var(--nv-muted)}
  .fs-sale,.fs-msg{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--nv-border)}.fs-sale small,.fs-msg small{color:var(--nv-muted)}.fs-sale.canceled{opacity:.55}.fs-sale.canceled b{text-decoration:line-through}.fs-sale-end{display:flex;gap:8px;align-items:center}.fs-msg.sent{opacity:.7}
  .fs-pill{display:inline-block;margin:0 6px 6px 0;padding:6px 10px;border-radius:999px;background:var(--nv-blue-soft);font-size:13px}.fs-methods-sum{margin-bottom:6px}
  .fs-tabs{display:flex;gap:4px;border-bottom:1px solid var(--nv-border);margin-bottom:14px;overflow-x:auto}.fs-tabs button{border:0;background:none;padding:10px 14px;cursor:pointer;border-bottom:2px solid transparent;color:var(--nv-muted);white-space:nowrap}.fs-tabs button[aria-selected=true]{border-bottom-color:var(--nv-blue);color:var(--nv-ink);font-weight:700}
  .fs-daybar{margin-bottom:10px}.fs-pend{border:1px solid #f0c36d;background:#fffaf0;border-radius:12px;padding:10px 12px;margin:0 0 14px}.fs-pend h3,.fs-pend-today{display:flex;align-items:center;gap:6px;font-size:15px;margin:2px 0 4px}.fs-pend h3 .fp-ic{width:16px;height:16px;color:#b54708}.fs-pend .fs-msg:last-child{border-bottom:0}
  .fs-pre{white-space:pre-wrap;font:inherit;font-size:13px;background:var(--nv-bg);border-radius:10px;padding:10px;margin:6px 0}.fs-ok{color:var(--nv-green);font-weight:700;font-size:13px}.fs-warn{background:#fff6e5;border-radius:8px;padding:8px 10px;color:#7a4b00}
  .fs-neg{color:#b42318}.fs-pos{color:#027a48}.fs-check{display:flex;gap:8px;align-items:center;margin-bottom:8px}.fs-table{overflow:auto}.fs-table table{width:100%;border-collapse:collapse;font-size:14px}.fs-table th,.fs-table td{text-align:left;padding:8px;border-bottom:1px solid var(--nv-border);vertical-align:top}
  .fs-open{max-width:640px}.fs-moves{margin-top:16px}.fs-pill-out{background:#fdecea}.fs-kpis b.fs-pos{color:#027a48}.fs-kpis b.fs-neg{color:#b42318}.fs-change{align-items:center;margin-bottom:4px}.fs-change-out{font-size:20px;padding-top:18px}.fs-quick{margin:4px 0 10px}.fs-quick-head{display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:600;margin-bottom:6px}.fs-link{background:none;border:0;color:var(--nv-blue,#2563eb);font-size:13px;cursor:pointer;padding:4px}.fs-chips{display:flex;flex-wrap:wrap;gap:8px}.fs-chip{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 12px;border:1px solid var(--nv-border,#e5e7eb);border-radius:12px;background:var(--nv-blue-soft,#eef4ff);cursor:pointer;font-size:14px;min-height:44px;text-align:left}.fs-chip small{font-size:12px;opacity:.75}.fs-chip:active{transform:scale(.97)}.fs-cart{margin-top:10px;border:1px solid var(--nv-border,#e5e7eb);border-radius:12px;padding:4px 10px;background:#fafafa}.fs-cart-row{display:grid;grid-template-columns:minmax(0,1fr) auto 76px 28px;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #eee}.fs-cart-name{font-size:14px;font-weight:600;min-width:0;overflow-wrap:anywhere}.fs-cart-name small{display:block;font-weight:400;font-size:12px;opacity:.7}.fs-qq{display:inline-flex;align-items:center;border:1px solid var(--nv-border,#d0d5dd);border-radius:10px;overflow:hidden;background:#fff}.fs-qq button{border:0;background:none;width:34px;height:36px;font-size:18px;cursor:pointer}.fs-qq input{width:52px;height:36px;border:0;text-align:center;font:inherit;font-size:15px;-moz-appearance:textfield}.fs-qq input::-webkit-inner-spin-button{-webkit-appearance:none}.fs-cart-sub{text-align:right;font-size:14px}.fs-cart-del{border:0;background:none;cursor:pointer;color:#b42318;font-size:15px}.fs-cart-foot{display:flex;justify-content:space-between;align-items:center;padding:8px 0 4px;font-size:14px}@media(max-width:420px){.fs-cart-row{grid-template-columns:minmax(0,1fr) auto 28px}.fs-cart-sub{grid-column:1/3;text-align:left;font-size:13px}}.fs-quick-empty{margin:0}
  .fs-private .fs-kpis b,.fs-private .fs-methods-sum b,.fs-private .fs-sale-end>b,.fs-private .fs-opening,.fs-private .fs-lastclose{color:transparent!important;background:var(--nv-border);border-radius:6px;user-select:none;-webkit-user-select:none}
  .fs-private .fs-lastclose b{color:transparent!important}.fs-private .fs-payamt{color:transparent!important;background:var(--nv-border);border-radius:6px;user-select:none}
  .fs-autoprint{margin:10px 0 0;font-size:14px}
  .fs-costcode{color:#1d4ed8;font-weight:700;letter-spacing:.03em;margin-left:4px;font-variant-numeric:tabular-nums}
  .fs-scan{margin-bottom:10px}.fs-scan input{font-size:16px}.fs-pcart{border:1px solid var(--nv-border);border-radius:12px;margin-top:8px;overflow:hidden}
  .fs-basic #fsExpense,.fs-basic #fsExpense2,.fs-basic #fsWithdraw,.fs-basic #fsDeposit,.fs-basic #fsClose,.fs-basic [data-fs-cancel],.fs-basic [data-fs-move-cancel],.fs-basic .fs-full-only,.fs-basic .fs-disc label{display:none!important}.fs-basic .fs-unit[readonly]{border-color:transparent;background:transparent;pointer-events:none}.fs-var{font-weight:600;color:var(--nv-orange,#f25c1f)}.fs-seller-tag{color:var(--nv-muted)}.fs-unit-wrap{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:400;color:var(--nv-muted);margin-top:3px;white-space:nowrap}.fs-cart-name .fs-unit-wrap{display:flex}input.fs-unit{display:inline-block!important;width:78px!important;min-height:0!important;padding:4px 6px!important;margin:0!important;border:1px solid var(--nv-border)!important;border-radius:8px!important;font:inherit!important;font-size:13px!important;color:var(--nv-ink,#111)!important;background:var(--nv-surface,#fff)!important}input.fs-unit.fs-need{border-color:#b42318!important;background:#fdecea!important}.fs-disc{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 10px;flex-wrap:wrap}.fs-disc label{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600}.fs-disc input{width:130px;padding:8px 10px;border:1px solid var(--nv-border);border-radius:10px;font:inherit}.fs-costsum{padding:6px 10px;font-size:13px;color:var(--nv-muted)}.fs-costsum.fs-below{color:#b42318;background:#fdecea;border-radius:8px}.fs-costline{color:#7a5af8}.fs-prod .fs-sale-end{flex-wrap:wrap;justify-content:flex-end}.fs-item{display:flex;gap:10px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--nv-border)}.fs-item small{color:var(--nv-muted)}.fs-qty{display:flex;gap:6px;align-items:center}.fs-qty b{min-width:22px;text-align:center}.fs-item-total{min-width:82px;text-align:right}
  .fs-labchoice{border:1px solid var(--nv-border);border-radius:12px;padding:8px 12px 10px;margin:8px 0 10px;display:flex;flex-direction:column;gap:6px}.fs-labchoice legend{font-weight:600;font-size:14px;padding:0 4px}.fs-labchoice label{display:flex;align-items:baseline;gap:8px;font-size:14px}.fs-labchoice small{color:var(--nv-muted)}.fs-labchoice .fs-labqueue{margin:4px 0 0;padding-top:6px;border-top:1px dashed var(--nv-border)}
  .fs-lbrow{align-items:center;gap:10px}.fs-lbchk input{width:20px;height:20px}.fs-lbfoot{align-items:center;gap:12px;margin-top:12px;flex-wrap:wrap}.fs-stockpage .fs-tabs{flex-wrap:wrap}
  .fs-valf{max-width:360px}.fs-valhead{align-items:center;gap:8px;flex-wrap:wrap}.fs-valkpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:8px 0 12px}.fs-valkpis .nv-card{margin:0}.fs-valkpis .nv-number{font-size:26px}.fs-valkpis small{color:var(--nv-muted);font-size:12px}.fs-valh{font-size:16px;margin:18px 0 4px}.fs-logwrap{overflow-x:auto;margin-top:6px}.fs-log{width:100%;border-collapse:collapse;font-size:14px}.fs-log th,.fs-log td{padding:8px 6px;border-bottom:1px solid var(--nv-border);text-align:left;vertical-align:top}.fs-log th{font-size:12px;color:var(--nv-muted);font-weight:600}.fs-log .n{text-align:right;white-space:nowrap}.fs-log small{color:var(--nv-muted)}.fs-logf{align-items:flex-end;flex-wrap:wrap}
  .fs-flash{animation:fsFlash 1s ease-out}@keyframes fsFlash{from{background:var(--nv-blue-soft)}to{background:transparent}}
  .fs-cb{border:1px solid #f0c36d;background:#fff8e6;border-radius:12px;padding:10px 12px;margin:8px 0 10px;display:flex;flex-direction:column;gap:6px}.fs-cb>div:first-child{display:flex;flex-direction:column}.fs-cb small{color:var(--nv-muted)}.fs-cb .fs-check{margin:0;font-size:14px}.fs-cb-pay{font-size:15px}.fs-cb-pay b{font-size:18px}
  .fs-cb-badge{display:inline-block;padding:1px 8px;border-radius:999px;background:#fff1cc;color:#7a4b00;font-size:12px;font-weight:700;white-space:nowrap}.fs-cb-note{color:#7a4b00}.fs-cb-all{margin-top:14px}.fs-cb-all summary{cursor:pointer;font-weight:600}
  .fs-split{border:1px solid var(--nv-border);border-radius:12px;padding:8px 10px;margin:-2px 0 10px;display:grid;gap:6px}.fs-split-row{display:flex;gap:8px;align-items:center}.fs-split-row select,.fs-split-row input{padding:8px 10px;border:1px solid var(--nv-border);border-radius:10px;font:inherit;background:#fff}.fs-split-row select{flex:0 0 130px}.fs-split-row input{flex:1;min-width:0}.fs-split-rest{flex:1;font-size:15px}.fs-split .fs-link{justify-self:start}
  .fs-mix{border:1px solid var(--nv-border);border-radius:12px;margin:8px 0 12px;overflow:hidden}.fs-mix-head{font-size:13px;font-weight:700;padding:8px 10px 4px;color:var(--nv-muted)}.fs-mix-row{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--nv-border);font-size:14px}.fs-mix-row .fp-ic{width:16px;height:16px;flex:0 0 auto;color:var(--nv-muted)}.fs-mix-row small{color:var(--nv-muted)}.fs-svc-add{margin-top:4px}.fs-svc-tip{margin:6px 0 10px}
  .fs-chip-group{font-size:12px;font-weight:700;color:var(--nv-muted);margin:8px 0 4px;text-transform:uppercase;letter-spacing:.03em}.fs-svc-nocost{color:#b45309;font-weight:600}.fs-svc-filter{width:100%;margin:0 0 8px;padding:8px 12px;border:1px solid var(--nv-border);border-radius:10px;font:inherit}.fs-svc-calc{margin:-4px 0 6px;color:var(--nv-blue,#2563eb);font-weight:600}.fs-svc-pet .fs-chips{margin-top:4px}
  .fs-tag{display:inline-block;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;background:var(--nv-blue-soft,#e8f0fe);color:var(--nv-blue,#2563eb);vertical-align:middle}.fs-vars{border:1px solid var(--nv-border);border-radius:12px;padding:8px 12px;margin:8px 0}.fs-vars summary{cursor:pointer;font-weight:700}.fs-vars-row{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:6px 0}.fs-vars-row>span{flex:0 0 100%;font-size:13px;font-weight:700;color:var(--nv-muted)}.fs-vars-row .nv-field{flex:1 1 90px;min-width:80px;margin:0}
  .fs-goal-month{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600}.fs-goal-month input{padding:6px 10px;border:1px solid var(--nv-border);border-radius:10px;font:inherit}.fs-goal-store,.fs-goal-person{border:1px solid var(--nv-border);border-radius:14px;padding:12px 14px;margin:10px 0}.fs-goal-head{display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}.fs-goal-head>b{font-size:20px}.fs-goal-head small{font-size:13px;color:var(--nv-muted);font-weight:500}.fs-goal-bar{height:10px;border-radius:999px;background:var(--nv-border,#e5e7eb);overflow:hidden;margin:8px 0}.fs-goal-bar span{display:block;height:100%;background:var(--nv-green,#16a34a);border-radius:999px}.fs-goal-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0}.fs-goal-stats div{background:var(--nv-blue-soft,#f1f5f9);border-radius:10px;padding:8px 10px}.fs-goal-stats b{display:block;font-size:18px}.fs-goal-stats small{color:var(--nv-muted)}.fs-goal-comm{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:4px 0 0}.fs-goal-form,.fs-goal-edit{align-items:flex-end;margin-top:8px}.fs-goal-title{font-weight:700;margin:0 0 4px}.fs-goal-kind{margin:6px 0 10px}.fs-goal-form,.fs-goal-edit{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}.fs-goal-form>.nv-help,.fs-goal-edit>.nv-help{grid-column:1/-1}.fs-goal-form .nv-field,.fs-goal-edit .nv-field{margin:0}.fs-goal-kind .fs-goal-head>b{font-size:18px}.fs-goal-kind .nv-help{margin:0}
  .fs-mix-price{width:96px;padding:6px 8px;border:1px solid var(--nv-border);border-radius:8px;font:inherit;font-weight:700;text-align:right}.fs-mix-calc{color:var(--nv-muted)}.fs-svc-other{border:1px solid var(--nv-border);border-radius:12px;padding:8px 12px;margin:8px 0}.fs-svc-other summary{cursor:pointer;font-weight:700}
  .fs-appt-banner{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border:2px solid #2563EB;background:#EFF6FF;border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:14px}.fs-appt-banner>div{flex:1;min-width:200px}.fs-appt-banner svg{width:18px;height:18px;color:#2563EB}.fs-add-banner{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border:2px solid var(--nv-orange,#f97316);border-radius:12px;padding:10px 12px;margin-bottom:10px}.fs-add-banner>div{flex:1;min-width:200px}.fs-adding #fsSaleBtn,.fs-adding .fs-methods,.fs-adding #fsSplit,.fs-adding #fsChangeBox,.fs-adding .fs-autoprint,.fs-adding #fsLiveBox,.fs-adding #fsOrderBox,.fs-adding #fsCbBox{display:none!important}.fs-later{margin-top:8px}.fs-later small{font-weight:500;opacity:.8}.fs-live{border:1px dashed var(--nv-border);border-radius:12px;padding:8px 12px;margin:8px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.fs-live select{padding:6px 10px;border:1px solid var(--nv-border);border-radius:10px;font:inherit}.fs-live-done{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border:1px solid var(--nv-border);border-radius:12px;padding:10px 12px;margin-top:10px}.fs-live-done>div{flex:1;min-width:200px}.fs-live-done input{width:100%;margin-top:4px;padding:6px 8px;border:1px solid var(--nv-border);border-radius:8px;font:inherit;font-size:13px}.fs-pending{border:2px solid var(--nv-orange,#f97316)}.fs-pend .fs-sale-end{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.fs-tag-ok{background:#dcfce7;color:#166534}
  .fs-day-nav{display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap}.fs-day-nav input{padding:6px 10px;border:1px solid var(--nv-border);border-radius:10px;font:inherit}.fs-ds-date{display:flex;flex-direction:column;gap:2px}.fs-ds-date small{font-size:11px;color:var(--nv-muted);font-weight:600}.fs-ds-quick{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 10px}.fs-ds-quick .fs-chip{min-height:32px;padding:4px 12px;font-size:13px}.fs-ds-filters{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:8px;align-items:end;margin:0 0 8px}.fs-ds-filters .nv-field{margin:0}.fs-ds-filters select{width:100%}.fs-ds-comm{display:flex;flex-direction:column;gap:2px;border:1px solid var(--nv-green,#16a34a)}.fs-ds-comm label{display:flex;flex-direction:column}.fs-ds-comm label span{display:flex;align-items:center;gap:4px;font-weight:700}.fs-ds-comm input{width:64px;padding:3px 6px;border:1px solid var(--nv-border);border-radius:8px;font:inherit;font-weight:700}.fs-ds-tabs{display:flex;gap:6px;margin:10px 0 4px}.fs-ds-tabs .fs-chip{min-height:34px;padding:5px 14px;font-size:13px;font-weight:600}.fs-ds-tabs .fs-chip[aria-selected=true]{background:var(--nv-ink,#111);color:#fff;border-color:var(--nv-ink,#111)}.fs-ds-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0}.fs-ds-groups div{border:1px solid var(--nv-border);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column}.fs-ds-groups small{color:var(--nv-muted)}.fs-ds-groups b{font-size:18px}.fs-ds-groups b span{font-size:13px;font-weight:500;color:var(--nv-muted)}.fs-ds-srow{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(90px,.7fr) minmax(150px,1fr);gap:8px;padding:7px 10px;border-bottom:1px solid var(--nv-border);font-size:14px;align-items:center}.fs-ds-srow .n{text-align:right}.fs-ds-srow small{color:var(--nv-muted);font-weight:500}.fs-ds-srow .fs-link{padding:0;font-size:14px;text-align:left;color:inherit;text-decoration:underline dotted}.fs-ds-total{font-weight:700;background:var(--nv-blue-soft,#f1f5f9);border-bottom:0}.fs-ds-hint{background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:8px 10px}@media(max-width:760px){.fs-ds-filters{grid-template-columns:1fr 1fr}}.fs-day-range .fs-day-row{grid-template-columns:96px 1.3fr .8fr 1.6fr 90px 1.3fr .9fr}.fs-day-actions{margin:8px 0}.fs-day-warn{border:1px solid #f59e0b;background:#fffbeb;border-radius:12px;padding:10px 12px;margin:10px 0}.fs-day-warn small{display:block;color:var(--nv-muted)}.fs-day-warn ul{margin:6px 0 0;padding-left:18px}.fs-day-table{border:1px solid var(--nv-border);border-radius:12px;overflow:hidden;margin-top:8px}.fs-day-row{display:grid;grid-template-columns:56px 1.3fr .8fr 1.6fr 90px 1.3fr .9fr;gap:8px;padding:8px 10px;border-bottom:1px solid var(--nv-border);font-size:14px;align-items:center}.fs-day-row:last-child{border-bottom:0}.fs-day-row .n{text-align:right;font-weight:700}.fs-day-h{background:var(--nv-blue-soft,#f1f5f9);font-weight:700;font-size:12px;color:var(--nv-muted)}.fs-day-open{background:#fff7ed}@media(max-width:760px){.fs-day-row{grid-template-columns:48px 1fr 80px}.fs-day-row>span:nth-child(3),.fs-day-row>span:nth-child(6),.fs-day-row>span:nth-child(7){display:none}.fs-day-row>span:nth-child(2){grid-column:2}.fs-day-row>span:nth-child(4){grid-column:2;grid-row:2;font-size:13px;color:var(--nv-muted)}.fs-day-range .fs-day-row{grid-template-columns:62px 1fr 80px}}
  .fs-pend-items{display:inline-flex;flex-wrap:wrap;gap:4px;margin:3px 0}.fs-pend-item{display:inline-flex;align-items:center;gap:4px;font-size:12px;background:var(--nv-blue-soft,#f1f5f9);border-radius:999px;padding:2px 4px 2px 9px}.fs-pend-item button{border:0;background:transparent;padding:2px;cursor:pointer;color:var(--nv-muted);display:inline-flex}.fs-pend-item button:hover{color:#b42318}.fs-pend-item .fp-ic{width:13px;height:13px}
  .fs-weekdays{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px}.fs-cb-off{margin:6px 0 0}
  .fs-pcart-total{display:flex;justify-content:space-between;align-items:center;padding:10px;background:var(--nv-blue-soft)}.fs-pcart-total b{font-size:20px}
  @media(max-width:520px){.fs-item{flex-wrap:wrap}.fs-item-total{min-width:0}}
  body.fp-msg-due .nv-menu [data-view=messages],body.fp-msg-due .ft-qbtn[data-view=messages]{background:#FFF7E8;box-shadow:inset 0 0 0 1px #F3C66B;color:#8A4B08;font-weight:700;position:relative}
  body.fp-msg-due .nv-menu [data-view=messages].active{background:#FDECC8}
  body.fp-msg-due [data-view=messages]::after{content:var(--fp-msg-due);min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#C2410C;color:#fff;font:700 11px/20px "DM Sans",system-ui,sans-serif;text-align:center;box-sizing:border-box}
  body.fp-msg-due .nv-menu [data-view=messages]{display:flex;align-items:center}body.fp-msg-due .nv-menu [data-view=messages]::after{margin-left:auto}
  body.fp-msg-due .ft-qbtn[data-view=messages]::after,body.fp-msg-due .nv-phone-nav [data-view=messages]::after{position:absolute;top:-7px;right:-7px;box-shadow:0 0 0 2px #fff}
  body.fp-msg-due .nv-phone-nav [data-view=messages]{position:relative}`;

  function injectNav() {
    const style = document.createElement('style'); style.textContent = css; document.head.append(style);
    const orders = document.querySelector('.nv-menu [data-view="orders"]');
    if (orders) orders.insertAdjacentHTML('afterend', '<button data-view="cash">' + FPIcon('cash') + 'Caixa</button><button data-view="stock">' + FPIcon('package') + 'Estoque</button><button data-view="dayservices">' + FPIcon('receipt') + 'Serviços do dia</button><button data-view="svcprices">' + FPIcon('edit') + 'Serviços e preços</button><button data-view="messages">' + FPIcon('message') + 'Mensagens</button><button data-view="goals">' + FPIcon('star') + 'Metas</button>');
    const phone = document.querySelector('.nv-phone-nav');
    if (phone) { phone.querySelector('[data-view="cameras"]')?.remove(); phone.querySelector('[data-view="home"]')?.insertAdjacentHTML('afterend', '<button data-view="cash">' + FPIcon('cash') + '<div>Caixa</div></button>'); }
  }

  // ---------- Agenda → Caixa ----------
  // O pet chegou: o caixa abre com tutor, pet e serviços do agendamento e o pedido ao vivo marcado.
  // Registrada a venda (paga ou "a receber"), o pedido criado fica ligado ao agendamento.
  let apptPrefill = null, apptActive = null;
  async function applyAppt() {
    const a = apptPrefill; if (!a) return;
    if (!$('fsSale')) { feedback('Abra o caixa para lançar o atendimento de ' + (a.pet_name || 'agenda') + '. Ele continua guardado aqui.'); return; }
    apptPrefill = null; apptActive = a;
    if (addTo) exitAdd();
    cart = []; quickCart = []; svc = {}; svcCart = []; svcPet = null; cbWanted = false; applyCart();
    try {
      if (a.customer_id) await pick(a.customer_id, a.pet_id || undefined);
      // Pedido do tutor durante o atendimento: já marca "pagamento do pedido" do pet que está na loja.
      if (a.order_id_hint && $('fsOrder')?.querySelector(`option[value="${a.order_id_hint}"]`)) $('fsOrder').value = a.order_id_hint;
      if (isPet() && !svcPet && a.pet_name) { const pet = (await customerPets()).find(p => normName(p.name) === normName(a.pet_name)); if (pet) { svcPet = pet; svc.model = pet.name; } else svc.model = a.pet_name; }
      setMode('service');
      const items = await loadServiceItems();
      for (const x of a.services || []) {
        // Produto (oferta do link: petisco, tag…): vai para os produtos da venda, com a quantidade.
        if (x.product_id) { const qty = x.qty || 1, unit = Math.round((x.price_cents || 0) / qty); cart.push({ id: x.product_id, name: x.name.replace(/\s*\(\d+x\)$/, ''), barcode: null, price_cents: unit, cost_cents: null, stock_qty: null, quantity: qty }); continue; }
        const i = x.catalog_id && items.find(c => c.id === x.catalog_id);
        if (i && x.offer) svcCart.push({ ...petItem(i, svcPet), name: x.name, price: centsText(x.price_cents), autoPrice: false, calc: '' }); // oferta: preço da oferta
        else if (i) svcCart.push(petItem(i, svcPet));
        else svcCart.push({ name: x.name, price: x.price_cents != null ? centsText(x.price_cents) : '', model: svcPet?.name || a.pet_name || '', petId: svcPet?.id || null });
      }
      if (cart.length) applyCart();
      drawService(); $('fsSale')?.dispatchEvent(new Event('input'));
      for (let n = 0; n < 20 && !$('fsLiveOn'); n++) await new Promise(r => setTimeout(r, 100));
      // Pedido do tutor durante o atendimento: o pedido já existe; não abre outro.
      if ($('fsLiveOn')) $('fsLiveOn').checked = !a.fromOffer;
      const pet = a.pet_name ? a.pet_name.charAt(0).toLocaleUpperCase('pt-BR') + a.pet_name.slice(1).toLocaleLowerCase('pt-BR') : '';
      $('fsApptBanner')?.remove();
      $('fsSale').insertAdjacentHTML('beforebegin', a.fromOffer ? `<div class="fs-appt-banner" id="fsApptBanner">${FPIcon('gift')}<div><b>Pedido do tutor pelo link${pet ? ': ' + esc(pet) : ''}</b> · confira e registre (pago agora ou "a receber").</div><button type="button" class="nv-button secondary fs-small" id="fsApptOff">Fechar</button></div>`
        : `<div class="fs-appt-banner" id="fsApptBanner">${FPIcon('calendar')}<div><b>Atendimento da agenda${pet ? ': ' + esc(pet) : ''}</b> · ${esc(a.time || '')} · confira os serviços e registre (pago agora ou "a receber"). O pedido fica ligado ao agendamento.</div><button type="button" class="nv-button secondary fs-small" id="fsApptOff">Não é este</button></div>`);
      $('fsApptOff').onclick = () => { apptActive = null; $('fsApptBanner')?.remove(); };
    } catch (err) { feedback(err.message, true); }
  }
  function linkAppt(orderId) {
    const a = apptActive; apptActive = null; $('fsApptBanner')?.remove();
    if (!a || !orderId || !a.id) return;
    api('/appointments/' + a.id + '/checkin', 'POST', { order_id: orderId }).catch(() => { /* a agenda liga sozinha pelo pet e pelo dia */ });
  }
  window.FPSales = {
    // Para service-orders.js (OS da assistência técnica) usar os mesmos utilitários.
    h: { api, esc, brl, hhmm, parseMoney, phoneBR, waLink, greetName, custLink, openDialog, header, feedback, config: () => config },
    enabled: () => !!config?.enabled,
    // Agenda: "Chegou" abre o Caixa com o tutor, o pet e os serviços do agendamento.
    async fromAppointment(a) { apptPrefill = a; if (typeof switchView === 'function') await switchView('cash'); },
    titles: { cash: 'Caixa', dayservices: 'Serviços do dia', svcprices: 'Serviços e preços', stock: 'Estoque', messages: 'Mensagens', goals: 'Metas e comissões' },
    moreItems: () => config?.enabled ? [['dayservices', 'Serviços do dia'], ['svcprices', 'Serviços e preços'], ['stock', 'Estoque'], ['messages', 'Mensagens'], ['goals', 'Metas e comissões'], ['cameras', 'Câmeras']] : [],
    async load(view, box, alive) {
      box.classList.remove('fs-private');
      if (!config?.enabled) { box.innerHTML = '<section class="nv-card">Recurso não habilitado para esta loja.</section>'; return; }
      if (view === 'cash') { await loadCash(box, alive); return applyAppt(); }
      // Estoque pelo menu: as mesmas abas da janela do Caixa, sem precisar abrir o caixa.
      if (view === 'stock') { box.innerHTML = '<section class="nv-card fs-stockpage" id="fsStockPage"></section>'; stockPage = $('fsStockPage'); return productsDialog('', 'list'); }
      if (view === 'svcprices') { box.innerHTML = '<section class="nv-card" id="fsSvcPage"></section>'; svcPage = $('fsSvcPage'); return manageServices(); }
      if (view === 'goals') return loadGoals(box, alive);
      if (view === 'dayservices') return config.niche === 'electronics' && window.FPServiceOrders ? window.FPServiceOrders.mount(box, alive, b => loadDayServices(b, alive)) : loadDayServices(box, alive);
      return loadMessages(box, alive);
    }
  };
  // Operador novato: some o que ele não pode usar (o servidor também recusa).
  if (token) api('/agenda/settings').then(s => { bookLink = s.online?.enabled && s.slug ? location.origin + '/agendar/' + s.slug : ''; }).catch(() => {});
  if (token) api('/store/sales/config').then(c => { config = c; document.body.classList.toggle('fs-basic', c.access_level === 'basic'); if (c.enabled) { injectNav(); refreshDue(); setInterval(() => { if (!window.fpPollPaused?.()) refreshDue(); }, 60000); document.addEventListener('visibilitychange', refreshDue); } }).catch(() => {});
})();
