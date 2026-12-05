// Painel da rede: aba "Serviços" (ordens de serviço de conserto, banho de ouro, limpeza e ajuste de todas as
// unidades, o que precisa de atenção, planilha para baixar e importação da planilha antiga) e a ficha da cliente,
// que abre ao clicar no nome dela em qualquer lista do painel (window.fpNet.customer).
(() => {
  const N = window.fpNet; if (!N) return;
  const { api, safe, brl } = N;
  const $ = id => document.getElementById(id);
  const KIND = { conserto: 'Conserto', banho: 'Banho de ouro', limpeza: 'Limpeza', ajuste: 'Ajuste', outro: 'Outro' };
  const ST = { aguardando: 'Aguardando', pronta: 'Pronta na loja', entregue: 'Entregue', cancelada: 'Cancelada' };
  const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro', mixed: 'Dividido' };
  const EV = { aberta: 'OS aberta', enviada: 'Enviada para o conserto', pronta: 'Voltou para a loja (pronta)', avisada: 'Cliente avisada no WhatsApp', entregue: 'Entregue à cliente', cancelada: 'Cancelada', reaberta: 'Reaberta', editada: 'Dados alterados', importada: 'Importada da planilha' };
  const BTAG = { garantia: 'GARANTIA', cortesia: 'CORTESIA', analise: 'ANÁLISE', paga: 'PAGA' };
  const billTag = b => '<span class="bill-tag ' + (BTAG[b] ? b : 'paga') + '">' + (BTAG[b] || 'PAGA') + '</span>';
  const FREE = b => b === 'garantia' || b === 'cortesia';
  const br = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
  const dt = d => d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const fone = p => { const d = String(p || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : d.length === 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6) : (p || ''); };
  const cn = (id, name) => id ? '<a href="#" class="cl" data-cust="' + safe(id) + '">' + safe(name || 'Cliente') + '</a>' : safe(name || '—');
  N.cn = cn;

  const css = document.createElement('style');
  css.textContent = `.cl{color:inherit;font-weight:inherit;text-decoration:underline;text-decoration-color:#d6cdb6;text-underline-offset:3px;cursor:pointer}.cl:hover{color:#7a5a12;text-decoration-color:var(--gold)}
  .fpdlg{border:0;border-radius:16px;padding:22px;width:min(720px,95vw);max-height:92vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.25)}.fpdlg::backdrop{background:rgba(23,24,29,.55)}
  .fpk{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0}.fpk div{background:#faf9f6;border-radius:10px;padding:10px}.fpk small{display:block;color:var(--muted);font-size:11px}.fpk b{font-size:17px;color:var(--ink)}
  .fph{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;font-size:13px}.fph.cx{opacity:.55}.fph ul{margin:6px 0 0;padding-left:18px}.fph .r{float:right}.fph.go{cursor:pointer}.fph.go:hover{background:#faf8f3}
  .svst{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap}.svst.aguardando{background:#efede8;color:var(--ink)}.svst.pronta{background:var(--green-bg);color:var(--green)}.svst.entregue{background:#e8eefb;color:#2b4c9b}.svst.cancelada{background:#efede8;color:var(--muted)}
  .att{display:block;font-size:12px;margin-top:3px;font-weight:500}.att.red{color:var(--red)}.att.yellow{color:#8a6a00}
  .svchips{display:flex;gap:6px;flex-wrap:wrap}.svchips button{height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line);background:#fff;font:500 13px Inter,sans-serif;cursor:pointer;color:var(--text)}.svchips button.on{background:var(--ink);color:#fff;border-color:var(--ink)}.svchips button.warn{border-color:#e6c9c2;color:var(--red)}.svchips button.warn.on{background:var(--red);color:#fff}
  tr.svr{cursor:pointer}tr.svr:hover td{background:#faf8f3}tr.svr td{vertical-align:top}
  .svbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)}.svbar input[type=search]{flex:1;min-width:220px;padding:9px 12px;border:1px solid #dcd8cd;border-radius:8px;font:inherit}
  .svbtn{border:1px solid #dcd8cd;background:#fff;border-radius:8px;padding:8px 12px;font:600 13px Inter,sans-serif;cursor:pointer;color:var(--ink)}.svbtn.pri{background:var(--ink);color:#fff;border-color:var(--ink)}.svbtn.dang{color:var(--red);border-color:#e6c9c2}
  .svdl{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 0}.svdl div{background:#faf9f6;border-radius:10px;padding:8px 10px}.svdl small{display:block;color:var(--muted);font-size:11px}.svdl b{color:var(--ink)}
  .attbox{border-radius:10px;padding:8px 12px;margin-top:8px;font-size:13px;font-weight:600}.attbox.red{background:var(--red-bg);color:var(--red)}.attbox.yellow{background:var(--yellow-bg);color:var(--yellow)}
  .svimp{padding:14px 16px;border-top:1px solid var(--line);font-size:13px}
  .bill-tag{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.02em;vertical-align:1px}.bill-tag.analise{background:#fff6df;color:#7a5a00}.bill-tag.paga{background:var(--green-bg);color:var(--green)}.bill-tag.garantia,.bill-tag.cortesia{background:#eef1f6;color:#3d4f6b}`;
  document.head.appendChild(css);
  const dlg = id => { let d = $(id); if (!d) { d = document.createElement('dialog'); d.id = id; d.className = 'fpdlg'; document.body.appendChild(d); } return d; };
  const attHtml = s => (s.attention || []).map(a => '<span class="att ' + a.level + '">' + safe(a.text) + '</span>').join('');

  // ---------- Ficha da cliente (clique no nome) ----------
  async function customer(id) {
    const d = dlg('fpCust'); d.innerHTML = '<p class="soft">Carregando histórico…</p>'; if (!d.open) d.showModal();
    let h; try { h = await api('/network/customers/' + id + '/history'); } catch (e) { d.innerHTML = '<p style="color:var(--red)">' + safe(e.message) + '</p><button type="button" class="svbtn" data-x>Fechar</button>'; d.querySelector('[data-x]').onclick = () => d.close(); return; }
    const c = h.customer, t = h.totals, wa = String(c.phone || '').replace(/\D/g, '');
    const pay = x => Array.isArray(x.payments) && x.payments.length ? x.payments.map(p => (PAY[p.method] || p.method) + ' ' + brl(p.amount_cents)).join(' + ') : (PAY[x.payment_method] || x.payment_method);
    d.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><h2 style="margin:0;font-size:20px">' + safe(c.name) + '</h2>'
      + '<p class="soft" style="margin:4px 0 0">' + [wa ? '<a href="https://wa.me/' + (wa.startsWith('55') ? '' : '55') + wa + '" target="_blank" rel="noopener">' + safe(fone(c.phone)) + '</a>' : 'sem WhatsApp', c.email ? safe(c.email) : '', c.birth_date ? 'nasc. ' + br(c.birth_date) : ''].filter(Boolean).join(' · ') + '</p>'
      + '<p class="soft" style="margin:2px 0 0">Cadastro em ' + safe(c.unit) + ' · desde ' + new Date(c.created_at).toLocaleDateString('pt-BR') + (c.offers_opt_out ? ' · <b>não quer ofertas</b>' : '') + '</p></div><button type="button" class="svbtn" data-x>Fechar</button></div>'
      + '<div class="fpk"><div><small>Total gasto</small><b>' + brl(t.spent_cents) + '</b></div><div><small>Compras</small><b>' + t.sales + '</b></div><div><small>Ticket médio</small><b>' + brl(t.ticket_cents) + '</b></div><div><small>Última compra</small><b>' + (t.last_at ? new Date(t.last_at).toLocaleDateString('pt-BR') : '—') + '</b></div></div>'
      + (h.cashback?.balance_cents ? '<p style="margin:0 0 10px">Cashback disponível: <b>' + brl(h.cashback.balance_cents) + '</b>' + (h.cashback.next_expires_on ? ' · vence ' + br(h.cashback.next_expires_on) : '') + '</p>' : '')
      + (Object.keys(t.by_unit).length > 1 ? '<p class="soft">Por unidade: ' + Object.entries(t.by_unit).map(([u, v]) => safe(u) + ' ' + brl(v.total_cents) + ' (' + v.count + ')').join(' · ') + '</p>' : '')
      + ((h.services || []).length ? '<h3 style="font-size:14px;margin:14px 0 6px">Ordens de serviço</h3>' + h.services.map(x => '<div class="fph go" data-sv="' + safe(x.id) + '"><b>OS nº ' + safe(x.number) + '</b> · ' + safe(KIND[x.kind] || x.kind) + billTag(x.billing) + ' · ' + safe(x.unit) + ' · deixou em ' + br(x.received_on) + ' <span class="svst ' + x.status + '">' + ST[x.status] + '</span>'
        + (x.price_cents ? '<span class="r"><b>' + brl(x.price_cents) + '</b></span>' : '') + '<br><span class="soft">' + safe([x.description, ...(x.items || [])].filter(Boolean).join(' · ')) + '</span>' + attHtml(x) + '</div>').join('') : '')
      + '<h3 style="font-size:14px;margin:14px 0 6px">Compras</h3>'
      + (h.sales.map(x => '<div class="fph' + (x.canceled_at ? ' cx' : '') + '"><b>Venda nº ' + x.sale_number + '</b> · ' + safe(x.unit) + ' · ' + dt(x.created_at) + '<span class="r"><b>' + brl(x.total_cents) + '</b></span>'
        + '<br><span class="soft">' + safe(pay(x)) + (x.seller_name ? ' · ' + safe(x.seller_name) : '') + (x.discount_cents ? ' · desconto ' + brl(x.discount_cents) : '') + (x.cashback_used_cents ? ' · cashback usado ' + brl(x.cashback_used_cents) : '') + (x.canceled_at ? ' · <b>cancelada</b>' + (x.cancel_reason ? ': ' + safe(x.cancel_reason) : '') : '') + '</span>'
        + (x.items.length ? '<ul>' + x.items.map(i => '<li>' + (i.quantity > 1 ? i.quantity + 'x ' : '') + safe(i.name) + (i.variant ? ' ' + safe(i.variant) : '') + (i.gift ? ' · brinde' : '') + '<span class="r">' + brl(i.total_cents) + '</span></li>').join('') + '</ul>' : '') + '</div>').join('') || '<p class="soft">Nenhuma compra registrada.</p>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelectorAll('[data-sv]').forEach(el => el.onclick = () => { d.close(); service(el.dataset.sv); });
  }
  N.customer = customer;
  document.addEventListener('click', e => { const a = e.target.closest('[data-cust]'); if (!a) return; e.preventDefault(); e.stopPropagation(); customer(a.dataset.cust); });

  // ---------- Detalhe da OS (supervisão) ----------
  async function service(id, d) {
    const box = dlg('fpSv'); if (!d) { box.innerHTML = '<p class="soft">Carregando…</p>'; if (!box.open) box.showModal(); try { d = await api('/network/services/' + id); } catch (e) { box.innerHTML = '<p style="color:var(--red)">' + safe(e.message) + '</p>'; return; } }
    const open = ['aguardando', 'pronta'].includes(d.status);
    const b = (k, l, c) => '<button type="button" class="svbtn' + (c ? ' ' + c : '') + '" data-a="' + k + '">' + l + '</button>';
    box.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><h2 style="margin:0;font-size:20px">OS nº ' + safe(d.number) + ' · ' + safe(KIND[d.kind]) + billTag(d.billing) + '</h2><p class="soft" style="margin:4px 0 0">' + cn(d.customer_id, d.customer_name) + ' · ' + safe(fone(d.customer_phone) || 'sem WhatsApp') + ' · ' + safe(d.unit) + '</p></div>'
      + '<div style="display:flex;gap:10px;align-items:center"><span class="svst ' + d.status + '">' + ST[d.status] + '</span><button type="button" class="svbtn" data-x>Fechar</button></div></div>'
      + (d.attention || []).map(a => '<div class="attbox ' + a.level + '">' + safe(a.text) + '</div>').join('')
      + '<div class="svdl"><div><small>Código do produto</small><b>' + (d.product_code ? safe(d.product_code) + (d.product_name ? ' <span class="soft" style="font-weight:400">' + safe(d.product_name) + '</span>' : '') : '—') + '</b></div>'
      + '<div><small>Data da compra</small><b>' + (br(d.purchased_on) || '—') + '</b></div><div><small>Valor que pagou na compra</small><b>' + (d.purchase_price_cents != null ? brl(d.purchase_price_cents) : '—') + '</b></div>'
      + '<div><small>Deixou em</small><b>' + br(d.received_on) + '</b></div><div><small>Entrega prevista</small><b>' + (br(d.due_on) || '—') + '</b></div><div><small>Aberta por</small><b>' + safe(d.seller_name || d.created_by_name || (d.imported ? 'planilha antiga' : '—')) + '</b></div>'
      + '<div><small>' + (d.billing === 'analise' ? 'Valor (análise)' : 'Valor') + '</small><b>' + (FREE(d.billing) ? 'Sem custo (' + (d.billing === 'garantia' ? 'garantia' : 'cortesia da loja') + ')' : d.price_cents ? brl(d.price_cents) : d.billing === 'analise' ? 'depois da análise' : '—') + '</b></div><div><small>Sinal' + (d.deposit_method ? ' (' + PAY[d.deposit_method] + ')' : '') + '</small><b>' + brl(d.deposit_cents) + '</b></div><div><small>Falta pagar</small><b>' + brl(d.remaining_cents) + '</b></div></div>'
      + (d.description ? '<p style="margin:0">' + safe(d.description) + '</p>' : '') + ((d.items || []).length ? '<ol style="margin:4px 0 0;padding-left:20px">' + d.items.map(x => '<li>' + safe(x) + '</li>').join('') + '</ol>' : '')
      + (d.note ? '<p class="soft">Observação: ' + safe(d.note) + '</p>' : '') + (d.cancel_reason ? '<p class="soft">Motivo do cancelamento: ' + safe(d.cancel_reason) + '</p>' : '')
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">' + [d.status === 'aguardando' && !d.sent_at ? b('enviada', 'Marcar: foi para o conserto') : '', d.status === 'aguardando' ? b('pronta', 'Marcar: voltou para a loja', 'pri') : '',
        d.status === 'pronta' && !d.notified_at ? b('avisada', 'Marcar: cliente avisada') : '', d.status === 'pronta' ? b('reaberta', 'Voltou para o conserto') : '', d.status === 'cancelada' ? b('reaberta', 'Reabrir') : '', open ? b('cancelada', 'Cancelar a OS', 'dang') : ''].join('') + '</div>'
      + '<p class="soft" data-m style="color:var(--red)"></p><h3 style="font-size:14px;margin:14px 0 6px">Andamento</h3>' + (d.events || []).map(e => '<p class="soft" style="margin:2px 0;font-size:12px">' + dt(e.created_at) + ' · ' + safe(EV[e.action] || e.action) + (e.name ? ' · ' + safe(e.name) : '') + (e.note ? ' · ' + safe(e.note) : '') + '</p>').join('')
      + '<p class="soft" style="font-size:12px;margin-top:10px">Entregar e receber o restante é feito no caixa da unidade (aba Serviços).</p>';
    if (!box.open) box.showModal();
    box.querySelector('[data-x]').onclick = () => box.close();
    box.querySelectorAll('[data-a]').forEach(x => x.onclick = async () => {
      const a = x.dataset.a, body = { action: a };
      if (a === 'cancelada') { const w = prompt('Motivo do cancelamento da OS nº ' + d.number + ':'); if (!w || w.trim().length < 3) return; body.note = w.trim(); }
      x.disabled = true;
      try { const r = await api('/network/services/' + d.id + '/action', 'POST', body); service(d.id, r); load(); } catch (e) { box.querySelector('[data-m]').textContent = e.message; x.disabled = false; }
    });
  }
  N.service = service;

  // ---------- Página Serviços ----------
  const page = document.querySelector('.page[data-page="servicos"]'); if (!page) return;
  let tab = 'abertas', timer = null, data = null;
  page.innerHTML = '<div class="top"><div><h1>Serviços</h1><p class="sub" id="nsvSub">Ordens de serviço das unidades (conserto, banho de ouro, limpeza e ajuste): em que pé está cada uma e o que precisa de atenção</p></div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="svbtn" id="nsvXls">Baixar planilha</button><button type="button" class="svbtn" id="nsvImpBtn">Importar planilha antiga</button></div></div>'
    + '<section class="card" style="margin-bottom:16px"><div class="wrap"><table><thead><tr><th>Unidade</th><th class="n">Aguardando</th><th class="n">Prontas na loja</th><th class="n">Precisa de atenção</th><th class="n">Prazo vencido</th><th class="n">Mais de 90 dias</th><th class="n">A receber</th></tr></thead><tbody id="nsvUnits"></tbody></table></div></section>'
    + '<section class="card"><div class="svimp" id="nsvImp" hidden></div><div class="svbar"><div class="svchips" id="nsvTabs"></div><input type="search" id="nsvQ" placeholder="Buscar: nome, telefone, nº da OS ou peça" autocomplete="off"></div>'
    + '<div class="wrap"><table><thead><tr><th>Unidade</th><th>Nº</th><th>Deixou em</th><th>Cliente</th><th>Serviço</th><th>Peça</th><th>Entrega</th><th>Situação</th><th class="n">Falta</th></tr></thead><tbody id="nsvRows"></tbody></table></div><p class="soft" id="nsvCount" style="padding:0 16px 14px"></p></section>';
  async function load() {
    const unit = N.unit();
    data = await api('/network/services?status=' + tab + (unit ? '&unit=' + unit : '') + '&q=' + encodeURIComponent($('nsvQ').value.trim()));
    const c = data.counts, att = data.units.reduce((a, u) => a + (!unit || u.id === unit ? u.atencao : 0), 0);
    $('nsvUnits').innerHTML = data.units.filter(u => !unit || u.id === unit).map(u => '<tr><td><b>' + safe(u.name) + '</b></td><td class="n">' + u.aguardando + '</td><td class="n">' + u.pronta + '</td><td class="n">' + (u.atencao ? '<b style="color:var(--red)">' + u.atencao + '</b>' : '0') + '</td><td class="n">' + (u.atrasada || 0) + '</td><td class="n">' + (u.prazo_90 || 0) + '</td><td class="n">' + brl(u.a_receber_cents) + '</td></tr>').join('') || '<tr><td colspan="7" class="soft">Nenhuma unidade.</td></tr>';
    const tabs = [['abertas', 'Em aberto', c.aguardando + c.pronta], ['atencao', 'Precisa de atenção', att], ['aguardando', 'Aguardando', c.aguardando], ['pronta', 'Prontas na loja', c.pronta], ['entregue', 'Entregues', c.entregue], ['cancelada', 'Canceladas', c.cancelada]];
    $('nsvTabs').innerHTML = tabs.map(([k, l, n]) => '<button type="button" data-t="' + k + '" class="' + (k === 'atencao' && n ? 'warn ' : '') + (tab === k ? 'on' : '') + '">' + l + ' (' + n + ')</button>').join('');
    $('nsvTabs').querySelectorAll('[data-t]').forEach(x => x.onclick = () => { tab = x.dataset.t; load().catch(err); });
    $('nsvRows').innerHTML = data.items.map(s => '<tr class="svr" data-id="' + safe(s.id) + '"><td>' + safe(s.unit) + '</td><td><b>' + safe(s.number) + '</b></td><td>' + br(s.received_on) + '</td><td>' + cn(s.customer_id, s.customer_name) + '<br><span class="soft" style="font-size:12px">' + safe(fone(s.customer_phone) || 'sem WhatsApp') + '</span></td>'
      + '<td>' + safe(KIND[s.kind]) + billTag(s.billing) + '</td><td style="max-width:280px">' + (s.product_code ? '<span class="soft" style="font-size:12px">Cód. ' + safe(s.product_code) + '</span> ' : '') + safe([s.description, ...(s.items || [])].filter(Boolean).join(' · ').slice(0, 110)) + '</td><td>' + (br(s.due_on) || '<span class="soft">—</span>') + '</td>'
      + '<td><span class="svst ' + s.status + '">' + ST[s.status] + '</span>' + (s.status === 'aguardando' ? '<span class="att" style="color:var(--muted)">' + (s.sent_at ? 'no conserto' : 'ainda na loja') + '</span>' : '') + attHtml(s) + '</td><td class="n">' + (s.remaining_cents ? brl(s.remaining_cents) : '<span class="soft">—</span>') + '</td></tr>').join('')
      || '<tr><td colspan="9" class="soft">Nenhuma OS aqui.</td></tr>';
    $('nsvRows').querySelectorAll('.svr').forEach(r => r.onclick = e => { if (!e.target.closest('[data-cust]')) service(r.dataset.id); });
    $('nsvCount').textContent = data.items.length ? data.items.length + (data.items.length === 1 ? ' ordem de serviço' : ' ordens de serviço') + (data.items.length >= 1500 ? ' (as 1.500 mais recentes; use a busca)' : '') : '';
  }
  const err = e => { $('nsvSub').textContent = e.message; };
  $('nsvQ').oninput = () => { clearTimeout(timer); timer = setTimeout(() => load().catch(err), 300); };
  $('nsvXls').onclick = async () => {
    const unit = N.unit();
    const r = await fetch('/api/network/services/export' + (unit ? '?unit=' + unit : ''), { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('nv_token') } });
    if (!r.ok) { alert((await r.json().catch(() => ({}))).error || 'Não foi possível baixar'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob());
    a.download = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'ordens-de-servico.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  // Importação da planilha antiga: escolhe a unidade, confere o resumo e confirma.
  $('nsvImpBtn').onclick = () => {
    const box = $('nsvImp'); box.hidden = !box.hidden; if (box.hidden) return;
    const units = data?.units || [];
    box.innerHTML = '<b>Importar a planilha de OS de uma unidade</b><p class="soft" style="margin:4px 0 8px">Abas "OS" e "OS RESOLVIDAS" (colunas DATA, Nº, CLIENTE, FONE, DESCRIÇÃO, VALOR, SERVIÇO, STATUS). Cada OS é ligada à cliente pelo telefone; quem não existe é cadastrada. Importar de novo não duplica.</p>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="nsvImpU" style="padding:8px;border:1px solid #dcd8cd;border-radius:8px">' + units.map(u => '<option value="' + safe(u.id) + '"' + (u.id === N.unit() ? ' selected' : '') + '>' + safe(u.name) + '</option>').join('') + '</select>'
      + '<input type="file" id="nsvImpF" accept=".xlsx"><button type="button" class="svbtn pri" id="nsvImpGo">Conferir</button></div><p class="soft" id="nsvImpMsg" style="margin:8px 0 0"></p>';
    let b64 = null;
    const run = async dry => {
      const f = $('nsvImpF').files[0]; if (!f) { $('nsvImpMsg').textContent = 'Escolha o arquivo .xlsx da planilha.'; return; }
      if (!b64) b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
      $('nsvImpMsg').textContent = dry ? 'Lendo a planilha…' : 'Importando…';
      try {
        const r = await api('/network/services/import', 'POST', { unit_id: $('nsvImpU').value, file_base64: b64, dry_run: dry });
        const unitName = $('nsvImpU').selectedOptions[0].textContent, bs = r.by_status;
        const txt = r.created + ' OS ' + (dry ? 'novas para importar' : 'importadas') + ' em ' + unitName + ' (' + (bs.aguardando || 0) + ' aguardando, ' + (bs.pronta || 0) + ' prontas na loja, ' + (bs.entregue || 0) + ' entregues)'
          + (r.skipped ? ' · ' + r.skipped + ' já estavam no sistema' : '') + ' · clientes: ' + r.customers_linked + ' já cadastradas, ' + r.customers_created + ' novas' + (r.without_phone ? ', ' + r.without_phone + ' OS sem telefone' : '') + '.';
        $('nsvImpMsg').innerHTML = safe(txt) + (dry && r.created ? ' <button type="button" class="svbtn pri" id="nsvImpOk">Importar agora</button>' : '');
        if (dry && r.created) $('nsvImpOk').onclick = () => run(false);
        if (!dry) load().catch(err);
      } catch (e) { $('nsvImpMsg').textContent = e.message; }
    };
    $('nsvImpF').onchange = () => { b64 = null; };
    $('nsvImpGo').onclick = () => run(true);
  };
  N.services = { show: () => load().catch(err), reload: () => load().catch(err) };
})();
