// Painel da rede: aba "Caixas" (correções em qualquer caixa, aberto ou fechado, de qualquer dia) e o bloco
// "Alterações nos caixas" dos Relatórios, onde o dono vê tudo o que a supervisão mudou e marca como visto.
(() => {
  const N = window.fpNet; if (!N) return;
  const { api, safe, brl } = N;
  const $ = id => document.getElementById(id);
  const TZ = 'America/Fortaleza';
  const dt = d => d ? new Date(d).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '';
  const dd = d => d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const day = (o = 0) => new Date(Date.now() - 3 * 3600000 + o * 86400000).toISOString().slice(0, 10);
  const money = c => c == null ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const toCents = v => { const t = String(v ?? '').trim(); if (!t) return null; const n = Number(t.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
  const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outros' };
  const KIND = { withdrawal: 'Sangria', deposit: 'Suprimento', expense: 'Saída' };
  const ACT = { opening: 'Valor de abertura', counted: 'Valor contado no fechamento', close: 'Caixa fechado pela supervisão', add_movement: 'Lançamento adicionado',
    edit_movement: 'Valor de lançamento alterado', cancel_movement: 'Lançamento cancelado', sale_payment: 'Forma de pagamento da venda' };
  const payText = parts => parts.length === 1 ? PAY[parts[0].method] || parts[0].method : parts.map(p => (PAY[p.method] || p.method) + ' ' + brl(p.amount_cents)).join(' + ');
  const diffHtml = c => c == null ? '<span class="soft">—</span>' : c === 0 ? '<span class="cxok">sem diferença</span>' : '<b class="' + (c < 0 ? 'cxneg' : 'cxpos') + '" title="' + (c < 0 ? 'Faltou dinheiro' : 'Sobrou dinheiro') + '">' + (c < 0 ? '− ' : '+ ') + brl(Math.abs(c)) + '</b>';
  const effect = (b, a, act) => act === 'counted' ? '<b class="cxpos">muda a diferença do caixa</b>' : b == null || a == null || a === b ? '<span class="soft">não muda</span>' : brl(b) + ' → <b>' + brl(a) + '</b>';

  const css = document.createElement('style');
  css.textContent = `.cxbar{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;padding:14px 16px;border-bottom:1px solid var(--line)}
  .cxbar label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)}.cxbar input{padding:8px 10px;border:1px solid #dcd8cd;border-radius:8px;font:inherit}
  .cxchips{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}.cxchips button{height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line);background:#fff;font:500 13px Inter,sans-serif;cursor:pointer;color:var(--text)}.cxchips button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
  tr.cxr{cursor:pointer}tr.cxr:hover td{background:#faf8f3}tr.cxr td{vertical-align:top}.cxneg{color:var(--red)}.cxpos{color:#8a6a00}.cxok{color:var(--green);font-size:12px}
  .cxtag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:#efede8;color:var(--muted);white-space:nowrap}.cxtag.open{background:var(--green-bg);color:var(--green)}.cxtag.fix{background:var(--yellow-bg);color:var(--yellow)}.cxtag.new{background:var(--red-bg);color:var(--red)}
  .cxwarn{background:var(--yellow-bg);color:var(--yellow);border-radius:10px;padding:9px 12px;font-size:13px;margin:10px 0}
  .cxk{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:12px 0 4px}.cxk div{background:#faf9f6;border-radius:10px;padding:8px 10px}.cxk small{display:block;color:var(--muted);font-size:11px}.cxk b{font-size:15px;color:var(--ink)}.cxk .hl{background:#f3efe4}
  .cxsec{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-top:12px}.cxsec h3{margin:0 0 8px;font-size:14px;color:var(--ink)}
  .cxf{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}.cxf label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)}.cxf label.grow{flex:1;min-width:220px}
  .cxf input,.cxf select{padding:8px 10px;border:1px solid #dcd8cd;border-radius:8px;font:inherit;color:var(--ink);background:#fff}.cxf input.m{width:120px}
  .cxb{border:1px solid #dcd8cd;background:#fff;border-radius:8px;padding:8px 12px;font:600 13px Inter,sans-serif;cursor:pointer;color:var(--ink)}.cxb.pri{background:var(--ink);color:#fff;border-color:var(--ink)}.cxb.link{border:0;background:none;color:#7a5a12;padding:4px 6px}.cxb:disabled{opacity:.5;cursor:default}
  .cxmsg{font-size:13px;color:var(--red);font-weight:600}.cxmsg.ok{color:var(--green)}
  table.cxt{min-width:0;width:100%}table.cxt td,table.cxt th{padding:8px 6px;font-size:13px}tr.cxoff td{opacity:.5}tr.cxedit td{background:#faf9f6}
  .cxsplit{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;width:100%}
  tr.cxunseen td{background:#fff8f6}
  .cxtag.stone{background:#e6f6d8;color:#2f6b12}.cxtag.avulsa{background:var(--yellow-bg);color:var(--yellow)}.cxtag.rev{background:#efede8;color:var(--muted)}.cxtag.pend{background:var(--red-bg);color:var(--red)}
  .cxstone{border-color:#bfe3a3;background:#fbfef8}.cxstone .cxk div{background:#fff}.cxmono{font-family:ui-monospace,Consolas,monospace;font-size:12px}`;
  document.head.appendChild(css);
  const dlg = () => { let d = $('cxDlg'); if (!d) { d = document.createElement('dialog'); d.id = 'cxDlg'; d.className = 'fpdlg'; d.style.width = 'min(920px,96vw)'; document.body.appendChild(d); } return d; };

  // ---------- Página Caixas ----------
  const page = document.querySelector('.page[data-page="caixas"]');
  let built = false, filter = 'all', rows = [];
  function build() {
    if (built) return; built = true;
    page.innerHTML = '<div class="top"><div><h1>Caixas</h1><p class="sub">Corrija caixas abertos ou fechados, de qualquer dia. Toda alteração pede o motivo e fica registrada para o dono da rede.</p></div></div>'
      + '<section class="card"><div class="cxbar"><label>Abertos de<input type="date" id="cxFrom"></label><label>até<input type="date" id="cxTo"></label><button type="button" class="cxb" id="cxGo">Ver</button>'
      + '<div class="cxchips" id="cxChips"><button type="button" data-f="all" class="on">Todos</button><button type="button" data-f="open">Abertos</button><button type="button" data-f="diff">Com diferença</button><button type="button" data-f="fixed">Já corrigidos</button></div></div>'
      + '<div class="wrap"><table><thead><tr><th>Unidade</th><th>Aberto</th><th>Fechado</th><th class="n">Abertura</th><th class="n">Dinheiro esperado</th><th class="n">Contado</th><th class="n">Diferença</th><th class="n" title="Cobranças aprovadas no pinpad Stone neste caixa (conferir com o app da Stone)">Stone (pinpad)</th><th></th></tr></thead><tbody id="cxRows"><tr><td colspan="9" class="soft">Carregando…</td></tr></tbody></table></div>'
      + '<p class="note" style="padding:0 16px 14px">Dinheiro esperado = abertura + vendas em dinheiro + suprimentos − sangrias − saídas em dinheiro. Caixa aberto aparece sempre, de qualquer dia. Escolha a unidade no menu à esquerda para ver só ela.</p></section>';
    $('cxFrom').value = day(-13); $('cxTo').value = day();
    $('cxGo').onclick = () => load().catch(e => { $('cxRows').innerHTML = '<tr><td colspan="9" class="cxmsg">' + safe(e.message) + '</td></tr>'; });
    $('cxChips').querySelectorAll('button').forEach(b => b.onclick = () => { filter = b.dataset.f; $('cxChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  }
  async function load() {
    const qs = new URLSearchParams({ from: $('cxFrom').value || day(-13), to: $('cxTo').value || day(), unit: N.unit() || '' });
    rows = (await api('/network/cash/sessions?' + qs)).sessions; draw();
  }
  function draw() {
    const list = rows.filter(s => filter === 'all' || (filter === 'open' && s.status === 'open') || (filter === 'diff' && s.difference_cents) || (filter === 'fixed' && s.corrections));
    $('cxRows').innerHTML = list.map(s => '<tr class="cxr" data-id="' + safe(s.id) + '"><td><strong>' + safe(s.unit) + '</strong>' + (s.corrections ? '<br><span class="cxtag fix">' + s.corrections + (s.corrections === 1 ? ' correção' : ' correções') + '</span>' : '') + '</td>'
      + '<td>' + dt(s.opened_at) + '<br><span class="soft">' + safe((s.opened_by || '').split(' ')[0]) + '</span></td>'
      + '<td>' + (s.status === 'open' ? '<span class="cxtag open">Aberto</span>' : dt(s.closed_at) + '<br><span class="soft">' + (s.closed_by_supervision ? 'pela supervisão' : safe((s.closed_by || '').split(' ')[0])) + '</span>') + '</td>'
      + '<td class="n">' + brl(s.opening_cents) + '</td><td class="n"><strong>' + brl(s.expected_cash_cents) + '</strong></td><td class="n">' + (s.status === 'open' ? '<span class="soft">—</span>' : brl(s.counted_cash_cents)) + '</td>'
      + '<td class="n">' + (s.status === 'open' ? '<span class="soft">ainda aberto</span>' : diffHtml(s.difference_cents)) + '</td>'
      + '<td class="n">' + (s.stone_count ? '<b>' + brl(s.stone_cents) + '</b><br><span class="soft">' + s.stone_count + (s.stone_count === 1 ? ' cobrança' : ' cobranças') + '</span>' : '<span class="soft">—</span>') + '</td><td><button type="button" class="cxb link">Abrir</button></td></tr>').join('')
      || '<tr><td colspan="9" class="soft">Nenhum caixa ' + (filter === 'all' ? 'no período' : 'com esse filtro') + '.</td></tr>';
    $('cxRows').querySelectorAll('tr.cxr').forEach(tr => tr.onclick = () => openSession(tr.dataset.id));
  }

  // ---------- Conferência com a Stone ----------
  // Cada cobrança feita no pinpad (TEF) no período do caixa, para bater com o app da Stone no fim do dia.
  const TXST = { approved: ['Aprovada', 'stone'], reversed: ['Estornada', 'rev'], pending: ['Sem resposta', 'pend'], unknown: ['Sem resposta', 'pend'] };
  function stoneHtml(list, s) {
    if (!list || !list.length) return '<div class="cxsec cxstone"><h3>Conferência com a Stone</h3><p class="soft" style="margin:0;font-size:13px">Nenhuma cobrança no pinpad Stone neste caixa.</p></div>';
    const ok = list.filter(t => t.status === 'approved'), rev = list.filter(t => t.status === 'reversed'), pend = list.filter(t => t.status === 'pending' || t.status === 'unknown');
    const sum = a => a.reduce((n, t) => n + t.amount_cents, 0);
    const byM = m => sum(ok.filter(t => t.method === m));
    const noSale = ok.filter(t => !t.sale_number || t.sale_canceled_at);
    const k = (t, v, hl) => '<div' + (hl ? ' class="hl"' : '') + '><small>' + t + '</small><b>' + v + '</b></div>';
    const card = t => t.method === 'pix' ? (t.e2e_id || t.auth_code ? '<span class="cxmono">' + safe(t.e2e_id || t.auth_code) + '</span>' : '') : safe([t.brand_name, t.card_mask ? 'final ' + String(t.card_mask).slice(-4) : ''].filter(Boolean).join(' · '));
    return '<div class="cxsec cxstone"><h3>Conferência com a Stone</h3>'
      + '<p class="soft" style="margin:0 0 6px;font-size:13px">Cobranças feitas no pinpad neste caixa' + (list[0].stone_code ? ' (Stone Code ' + safe(list[0].stone_code) + ')' : '') + '. No fim do dia, confira no app da Stone se cada cobrança aprovada aparece com o mesmo valor e horário (dá para buscar pelo AUT ou pelo Stone ID). As estornadas aparecem no app como canceladas.</p>'
      + '<div class="cxk cxsk">' + k('Aprovadas na Stone', ok.length + ' · ' + brl(sum(ok)), true) + (byM('debit') ? k('Débito', brl(byM('debit'))) : '') + (byM('credit') ? k('Crédito', brl(byM('credit'))) : '') + (byM('pix') ? k('Pix', brl(byM('pix'))) : '')
      + (rev.length ? k('Estornadas', rev.length + ' · ' + brl(sum(rev))) : '') + (pend.length ? k('Sem resposta do pinpad', pend.length + ' · ' + brl(sum(pend))) : '') + '</div>'
      + (noSale.length ? '<div class="cxwarn">' + noSale.length + (noSale.length === 1 ? ' cobrança aprovada está' : ' cobranças aprovadas estão') + ' sem venda ativa (venda cancelada sem estorno ou que não gravou). Ela aparece no app da Stone: estorne no caixa do quiosque, em "Pendências do pinpad", ou pelo app da Stone.</div>' : '')
      + (pend.length ? '<div class="cxwarn">Cobrança sem resposta do pinpad: confira no app da Stone se passou antes de cobrar de novo.</div>' : '')
      + '<div class="wrap"><table class="cxt"><thead><tr><th>Hora</th><th>Venda</th><th>Forma</th><th>Cartão / Pix</th><th>AUT</th><th>Stone ID</th><th class="n">Valor</th><th>Situação</th></tr></thead><tbody>'
      + list.map(t => '<tr class="' + (t.status === 'reversed' ? 'cxoff' : '') + '"><td>' + dt(t.created_at) + '</td><td>' + (t.sale_number ? 'nº ' + t.sale_number + (t.sale_canceled_at ? ' <span class="cxtag">cancelada</span>' : '') : '<span class="soft">sem venda</span>') + '</td>'
        + '<td>' + (PAY[t.method] || t.method) + (t.method === 'credit' && t.installments > 1 ? ' ' + t.installments + 'x' : '') + (t.mode === 'simulator' ? ' <span class="cxtag">simulador</span>' : '') + '</td><td>' + card(t) + '</td>'
        + '<td class="cxmono">' + (t.method === 'pix' ? '' : safe(t.auth_code || '')) + '</td><td class="cxmono">' + safe(t.provider_tx || '') + '</td><td class="n"><b>' + brl(t.amount_cents) + '</b></td>'
        + '<td><span class="cxtag ' + (TXST[t.status] || ['', ''])[1] + '">' + (TXST[t.status] || [t.status])[0] + '</span>' + (t.resolved_note ? '<br><span class="soft">' + safe(t.resolved_note) + '</span>' : '') + '</td></tr>').join('')
      + '</tbody></table></div></div>';
  }

  // ---------- Um caixa ----------
  async function openSession(id, notice) {
    const d = dlg(); if (!d.open) { d.innerHTML = '<p class="soft">Carregando o caixa…</p>'; d.showModal(); }
    let x; try { x = await api('/network/cash/sessions/' + id); } catch (e) { d.innerHTML = '<p class="cxmsg">' + safe(e.message) + '</p><button type="button" class="cxb" onclick="this.closest(\'dialog\').close()">Fechar</button>'; return; }
    const s = x.session, m = x.summary, open = s.status === 'open';
    const k = (t, v, hl) => '<div' + (hl ? ' class="hl"' : '') + '><small>' + t + '</small><b>' + v + '</b></div>';
    d.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><h2 style="margin:0">Caixa · ' + safe(s.unit) + ' ' + (open ? '<span class="cxtag open">Aberto</span>' : '<span class="cxtag">Fechado</span>') + '</h2>'
      + '<p class="soft" style="margin:4px 0 0">Aberto ' + dt(s.opened_at) + ' por ' + safe(s.opened_by || '') + (s.closed_at ? ' · fechado ' + dt(s.closed_at) + ' por ' + safe(s.closed_by || '') : '') + (s.close_note ? ' · ' + safe(s.close_note) : '') + '</p>'
      + (s.reviewed_at ? '<p class="soft" style="margin:2px 0 0">Conferido por ' + safe(s.reviewed_by || '') + ' em ' + dt(s.reviewed_at) + (s.review_note ? ' · ' + safe(s.review_note) : '') + '</p>' : '') + '</div>'
      + '<button type="button" class="cxb" id="cxClose">Fechar janela</button></div>'
      + (notice ? '<p class="cxmsg ok" style="margin:10px 0 0">' + safe(notice) + '</p>' : '') + '<div class="cxwarn">Tudo o que você alterar aqui fica registrado com o seu nome, o motivo, o valor de antes e o de depois, e aparece para o dono da rede.</div>'
      + '<div class="cxk">' + k('Abertura', brl(m.opening_cents)) + k('Vendas em dinheiro', brl(m.cash_sales_cents)) + (m.change_cashback_cents ? k('Troco deixado no cashback', brl(m.change_cashback_cents)) : '')
      + k('Suprimentos', brl(m.deposits_cents)) + k('Sangrias', '− ' + brl(m.withdrawals_cents)) + k('Saídas em dinheiro', '− ' + brl(m.cash_expenses_cents))
      + k('Dinheiro esperado', brl(s.expected_cash_cents), true) + (open ? '' : k('Contado no fechamento', brl(s.counted_cash_cents), true) + k('Diferença', diffHtml(s.difference_cents), true)) + '</div>'
      + '<p class="soft" style="margin:4px 0 0;font-size:12px">Vendas do caixa: ' + m.sales_count + ' · ' + brl(m.sales_total_cents) + ' (' + Object.entries(m.by_method).filter(([, v]) => v).map(([kk, v]) => PAY[kk] + ' ' + brl(v)).join(' · ') + ')</p>'
      + stoneHtml(x.stone, s)
      // Valores
      + '<div class="cxsec"><h3>' + (open ? 'Valor de abertura' : 'Valores do caixa') + '</h3><div class="cxf"><label>Abertura (R$)<input class="m" id="cxOpen" inputmode="decimal" value="' + money(s.opening_cents) + '"></label>'
      + (open ? '' : '<label>Contado no fechamento (R$)<input class="m" id="cxCount" inputmode="decimal" value="' + money(s.counted_cash_cents) + '"></label>')
      + '<label class="grow">Motivo<input id="cxWhy" maxlength="300" placeholder="Ex.: fechou digitando o valor errado; contei R$ 806,00"></label><button type="button" class="cxb pri" id="cxSave">Salvar correção</button></div><p class="cxmsg" id="cxSaveMsg"></p></div>'
      + (open ? '<div class="cxsec"><h3>Fechar este caixa</h3><p class="soft" style="margin:0 0 8px;font-size:13px">Para o caixa que ficou aberto. Conte o dinheiro da gaveta e informe o valor. Depois, a unidade abre um caixa novo com o valor certo.</p>'
        + '<div class="cxf"><label>Dinheiro contado (R$)<input class="m" id="cxClCount" inputmode="decimal"></label><label class="grow">Motivo<input id="cxClWhy" maxlength="300" placeholder="Ex.: caixa ficou aberto desde sábado"></label><button type="button" class="cxb pri" id="cxCl">Fechar o caixa</button></div><p class="cxmsg" id="cxClMsg"></p></div>' : '')
      // Lançamentos
      + '<div class="cxsec"><h3>Sangrias, suprimentos e saídas</h3><table class="cxt"><tbody>'
      + (x.movements.map(mv => '<tr class="' + (mv.canceled_at ? 'cxoff' : '') + '"><td>' + dt(mv.created_at) + '</td><td><b>' + KIND[mv.kind] + '</b>' + (mv.kind === 'expense' && mv.method !== 'cash' ? ' <span class="soft">(' + PAY[mv.method] + ', não sai da gaveta)</span>' : '') + (mv.by_supervision ? ' <span class="cxtag fix">ajuste da supervisão</span>' : '') + (mv.canceled_at ? ' <span class="cxtag">cancelada</span>' : '') + '<br><span class="soft">' + safe([mv.category, mv.note].filter(Boolean).join(' · ')) + (mv.canceled_at && mv.cancel_reason ? ' · ' + safe(mv.cancel_reason) : '') + '</span></td>'
        + '<td class="n">' + brl(mv.amount_cents) + '</td><td>' + safe(mv.by_name || '') + '</td><td class="n">' + (mv.canceled_at ? '' : '<button type="button" class="cxb link mvEd" data-id="' + safe(mv.id) + '" data-v="' + mv.amount_cents + '">Mudar valor</button><button type="button" class="cxb link mvCx" data-id="' + safe(mv.id) + '">Cancelar</button>') + '</td></tr>'
        + '<tr class="cxedit" data-for="' + safe(mv.id) + '" hidden><td colspan="5"></td></tr>').join('') || '<tr><td class="soft">Nenhum lançamento.</td></tr>')
      + '</tbody></table><div class="cxf" style="margin-top:10px"><label>Adicionar<select id="cxMvK"><option value="withdrawal">Sangria (saiu dinheiro da gaveta)</option><option value="deposit">Suprimento (entrou dinheiro na gaveta)</option></select></label>'
      + '<label>Valor (R$)<input class="m" id="cxMvV" inputmode="decimal"></label><label>Descrição<input id="cxMvN" maxlength="150" placeholder="Ex.: troco trazido"></label><label class="grow">Motivo<input id="cxMvW" maxlength="300" placeholder="Ex.: a vendedora não lançou a sangria"></label><button type="button" class="cxb pri" id="cxMvGo">Adicionar</button></div><p class="cxmsg" id="cxMvMsg"></p></div>'
      // Vendas
      + '<div class="cxsec"><h3>Vendas do caixa</h3><p class="soft" style="margin:0 0 6px;font-size:12px">Venda lançada na forma errada (ex.: dinheiro quando foi cartão ou Pix): corrija a forma. Venda com cupom fiscal já emitido precisa ser cancelada e refeita no quiosque.</p><div class="wrap"><table class="cxt"><thead><tr><th>Nº</th><th>Hora</th><th>Vendedora</th><th>Cliente</th><th class="n">Total</th><th>Pagamento</th><th></th></tr></thead><tbody>'
      + (x.sales.map(v => '<tr class="' + (v.canceled_at ? 'cxoff' : '') + '"><td>' + v.sale_number + '</td><td>' + dt(v.created_at) + '</td><td>' + safe(v.seller || '') + '</td><td>' + (N.cn ? N.cn(v.customer_id, v.customer) : safe(v.customer || '—')) + '</td><td class="n">' + brl(v.total_cents) + '</td>'
        + '<td>' + safe(payText(v.parts)) + (v.stone ? ' <span class="cxtag stone" title="Cobrada no pinpad Stone (TEF)">Stone</span>' : v.offline_payment ? ' <span class="cxtag avulsa" title="Pinpad fora do ar: cobrada na maquininha avulsa">maquininha avulsa' + (v.offline_auth ? ' · aut. ' + safe(v.offline_auth) : '') + '</span>' : '') + (v.canceled_at ? ' <span class="cxtag">cancelada</span>' : '') + '</td><td class="n">' + (v.canceled_at ? '' : ['authorized', 'processing', 'contingency'].includes(v.fiscal_status) ? '<span class="soft" title="O cupom fiscal já saiu com esta forma">com cupom fiscal</span>' : '<button type="button" class="cxb link slEd" data-id="' + safe(v.id) + '">Corrigir pagamento</button>') + '</td></tr>'
        + '<tr class="cxedit" data-for="' + safe(v.id) + '" hidden><td colspan="7"></td></tr>').join('') || '<tr><td colspan="7" class="soft">Nenhuma venda neste caixa.</td></tr>')
      + '</tbody></table></div></div>'
      // Histórico
      + '<div class="cxsec"><h3>Histórico de alterações</h3>' + (x.history.length ? '<table class="cxt"><thead><tr><th>Quando</th><th>Quem</th><th>O que mudou</th><th>Dinheiro esperado</th><th>Motivo</th></tr></thead><tbody>'
        + x.history.map(h => '<tr><td>' + dt(h.created_at) + '</td><td>' + safe(h.by_name) + '</td><td><b>' + ACT[h.action] + '</b><br>' + (h.old_value ? safe(h.old_value) + ' → ' : '') + safe(h.new_value || '') + '</td><td>' + effect(h.expected_before_cents, h.expected_after_cents, h.action) + '</td><td>' + safe(h.reason) + '</td></tr>').join('') + '</tbody></table>'
        : '<p class="soft" style="margin:0">Nenhuma alteração neste caixa.</p>') + '</div>';

    const after = async (msgEl, text) => { await openSession(id, text); d.scrollTop = 0; load().catch(() => {}); window.fpNet.cashLog?.reload?.(); };
    const fail = (msgEl, e) => { msgEl.className = 'cxmsg'; msgEl.textContent = e.message; };
    $('cxClose').onclick = () => d.close();
    $('cxSave').onclick = async () => {
      const msg = $('cxSaveMsg'), body = { reason: $('cxWhy').value.trim() };
      const o = toCents($('cxOpen').value); if (Number.isNaN(o)) return fail(msg, Error('Confira o valor de abertura (ex.: 806,00).'));
      if (o != null && o !== s.opening_cents) body.opening_cents = o;
      if (!open) { const c = toCents($('cxCount').value); if (Number.isNaN(c)) return fail(msg, Error('Confira o valor contado (ex.: 806,00).')); if (c != null && c !== s.counted_cash_cents) body.counted_cash_cents = c; }
      if (body.opening_cents == null && body.counted_cash_cents == null) return fail(msg, Error('Mude um dos valores antes de salvar.'));
      if (body.reason.length < 3) return fail(msg, Error('Escreva o motivo da correção.'));
      try { await api('/network/cash/sessions/' + id + '/fix', 'POST', body); } catch (e) { return fail(msg, e); }
      await after(msg, 'Correção salva.');
    };
    if (open) $('cxCl').onclick = async () => {
      const msg = $('cxClMsg'), c = toCents($('cxClCount').value), why = $('cxClWhy').value.trim();
      if (c == null || Number.isNaN(c)) return fail(msg, Error('Informe o dinheiro contado na gaveta (ex.: 806,00).'));
      if (why.length < 3) return fail(msg, Error('Escreva o motivo.'));
      if (!confirm('Fechar o caixa de ' + s.unit + ' com ' + brl(c) + ' contados? O esperado é ' + brl(s.expected_cash_cents) + (c !== s.expected_cash_cents ? ' (diferença de ' + brl(c - s.expected_cash_cents) + ')' : '') + '.')) return;
      try { await api('/network/cash/sessions/' + id + '/close', 'POST', { counted_cash_cents: c, reason: why }); } catch (e) { return fail(msg, e); }
      await after(msg, 'Caixa fechado. A unidade já pode abrir um caixa novo.');
    };
    $('cxMvGo').onclick = async () => {
      const msg = $('cxMvMsg'), v = toCents($('cxMvV').value), why = $('cxMvW').value.trim();
      if (!v || Number.isNaN(v)) return fail(msg, Error('Informe o valor.'));
      if (why.length < 3) return fail(msg, Error('Escreva o motivo.'));
      try { await api('/network/cash/sessions/' + id + '/movements', 'POST', { kind: $('cxMvK').value, amount_cents: v, note: $('cxMvN').value.trim(), reason: why }); } catch (e) { return fail(msg, e); }
      await after(msg, 'Lançamento adicionado.');
    };
    const editRow = (rid, html) => { const r = d.querySelector('tr.cxedit[data-for="' + rid + '"]'); if (!r.hidden) { r.hidden = true; return null; } r.firstElementChild.innerHTML = html; r.hidden = false; return r; };
    d.querySelectorAll('.mvEd,.mvCx').forEach(b => b.onclick = () => {
      const cancel = b.classList.contains('mvCx');
      const r = editRow(b.dataset.id, '<div class="cxf">' + (cancel ? '<b style="align-self:center">Cancelar este lançamento?</b>' : '<label>Valor certo (R$)<input class="m mvV" inputmode="decimal" value="' + money(Number(b.dataset.v)) + '"></label>')
        + '<label class="grow">Motivo<input class="mvW" maxlength="300" placeholder="' + (cancel ? 'Ex.: sangria lançada duas vezes' : 'Ex.: a sangria foi de R$ 50,00') + '"></label><button type="button" class="cxb pri mvGo">' + (cancel ? 'Cancelar lançamento' : 'Salvar valor') + '</button></div><p class="cxmsg mvMsg"></p>');
      if (!r) return;
      r.querySelector('.mvGo').onclick = async () => {
        const msg = r.querySelector('.mvMsg'), why = r.querySelector('.mvW').value.trim(), body = { reason: why };
        if (cancel) body.cancel = true; else { const v = toCents(r.querySelector('.mvV').value); if (!v || Number.isNaN(v)) return fail(msg, Error('Informe o valor.')); body.amount_cents = v; }
        if (why.length < 3) return fail(msg, Error('Escreva o motivo.'));
        try { await api('/network/cash/movements/' + b.dataset.id + '/fix', 'POST', body); } catch (e) { return fail(msg, e); }
        await after(msg, 'Correção salva.');
      };
    });
    d.querySelectorAll('.slEd').forEach(b => b.onclick = () => {
      const v = x.sales.find(y => y.id === b.dataset.id);
      const amt = Object.fromEntries(v.parts.map(p => [p.method, p.amount_cents]));
      const r = editRow(v.id, '<div class="cxf"><label>Forma<select class="slMode"><option value="one">Uma forma só</option><option value="split"' + (v.parts.length > 1 ? ' selected' : '') + '>Dividida em mais de uma</option></select></label>'
        + '<label class="slOneL">Pago em<select class="slOne">' + Object.entries(PAY).map(([kk, t]) => '<option value="' + kk + '"' + (v.parts.length === 1 && v.parts[0].method === kk ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>'
        + '<div class="cxsplit slSplit">' + Object.entries(PAY).map(([kk, t]) => '<label>' + t + ' (R$)<input class="m slAmt" data-m="' + kk + '" inputmode="decimal" value="' + (v.parts.length > 1 && amt[kk] ? money(amt[kk]) : '') + '"></label>').join('') + '</div>'
        + '<label class="grow">Motivo<input class="slW" maxlength="300" placeholder="Ex.: lançou dinheiro, mas a cliente pagou no cartão"></label><button type="button" class="cxb pri slGo">Salvar pagamento</button></div>'
        + '<p class="soft" style="margin:6px 0 0;font-size:12px">Total da venda: ' + brl(v.total_cents) + '. Dividida: as formas precisam somar o total.</p><p class="cxmsg slMsg"></p>');
      if (!r) return;
      const mode = r.querySelector('.slMode'), sync = () => { const sp = mode.value === 'split'; r.querySelector('.slSplit').hidden = !sp; r.querySelector('.slOneL').hidden = sp; };
      mode.onchange = sync; sync();
      r.querySelector('.slGo').onclick = async () => {
        const msg = r.querySelector('.slMsg'), why = r.querySelector('.slW').value.trim(), body = { reason: why };
        if (mode.value === 'one') body.payment_method = r.querySelector('.slOne').value;
        else {
          const parts = [...r.querySelectorAll('.slAmt')].map(i => ({ method: i.dataset.m, amount_cents: toCents(i.value) })).filter(p => p.amount_cents);
          if (parts.some(p => Number.isNaN(p.amount_cents))) return fail(msg, Error('Confira os valores (ex.: 150,00).'));
          if (parts.length < 2) return fail(msg, Error('Dividida: preencha pelo menos duas formas.'));
          const sum = parts.reduce((a, p) => a + p.amount_cents, 0); if (sum !== v.total_cents) return fail(msg, Error('As formas somam ' + brl(sum) + ', mas a venda é de ' + brl(v.total_cents) + '.'));
          body.payments = parts;
        }
        if (why.length < 3) return fail(msg, Error('Escreva o motivo.'));
        try { await api('/network/cash/sales/' + v.id + '/payment', 'POST', body); } catch (e) { return fail(msg, e); }
        await after(msg, 'Correção salva.');
      };
    });
  }

  // ---------- Relatórios: alterações nos caixas ----------
  const logBox = $('cxLog');
  async function loadLog() {
    if (!logBox) return;
    if (!$('cxlFrom')) {
      logBox.innerHTML = '<div class="row"><label>De<input type="date" id="cxlFrom"></label><label>Até<input type="date" id="cxlTo"></label><button type="button" class="btn ghost" id="cxlGo">Ver</button><button type="button" class="btn" id="cxlSeen" hidden>Marcar todas como vistas</button><span class="soft" id="cxlMsg"></span></div><div class="wrap" style="margin-top:12px"><table><thead><tr><th>Quando</th><th>Unidade</th><th>Caixa de</th><th>Quem</th><th>O que mudou</th><th>Dinheiro esperado</th><th>Motivo</th></tr></thead><tbody id="cxlRows"></tbody></table></div>'
        + '<p class="note">As alterações ainda não vistas aparecem sempre, de qualquer data, e também em "Precisa de atenção" na Visão geral.</p>';
      $('cxlFrom').value = day(-29); $('cxlTo').value = day();
      $('cxlGo').onclick = () => loadLog().catch(e => { $('cxlMsg').textContent = e.message; });
      $('cxlSeen').onclick = async () => { try { const r = await api('/network/cash/corrections/seen', 'POST', {}); $('cxlMsg').textContent = r.marked + ' marcada(s) como vista(s).'; await loadLog(); } catch (e) { $('cxlMsg').textContent = e.message; } };
    }
    const qs = new URLSearchParams({ from: $('cxlFrom').value, to: $('cxlTo').value, unit: N.unit() || '' });
    const d = await api('/network/cash/corrections?' + qs);
    $('cxlSeen').hidden = !d.can_mark_seen || !d.unseen;
    const nav = $('cxNav'); if (nav) { nav.textContent = d.can_mark_seen ? d.unseen : ''; nav.style.display = d.can_mark_seen && d.unseen ? '' : 'none'; }
    $('cxlRows').innerHTML = d.items.map(h => '<tr class="cxr' + (h.seen_at ? '' : ' cxunseen') + '" data-s="' + safe(h.session_id) + '"><td>' + dt(h.created_at) + (h.seen_at ? '' : '<br><span class="cxtag new">nova</span>') + '</td><td>' + safe(h.unit) + '</td><td>' + dd(h.session_opened_at) + '</td><td>' + safe(h.by_name) + '<br><span class="soft">' + (h.by_access === 'supervisor' ? 'supervisão' : 'gestão') + '</span></td>'
      + '<td><b>' + ACT[h.action] + '</b><br>' + (h.old_value ? safe(h.old_value) + ' → ' : '') + safe(h.new_value || '') + '</td><td>' + effect(h.expected_before_cents, h.expected_after_cents, h.action) + '</td><td>' + safe(h.reason) + '</td></tr>').join('')
      || '<tr><td colspan="7" class="soft">Nenhuma alteração nos caixas no período.</td></tr>';
    $('cxlRows').querySelectorAll('tr.cxr').forEach(tr => tr.onclick = () => openSession(tr.dataset.s));
  }

  N.cash = { show: () => { build(); load().catch(e => { $('cxRows').innerHTML = '<tr><td colspan="9" class="cxmsg">' + safe(e.message) + '</td></tr>'; }); }, reload: () => { if (built) load().catch(() => {}); }, open: openSession };
  N.cashLog = { reload: () => loadLog().catch(e => { if ($('cxlMsg')) $('cxlMsg').textContent = e.message; }) };
  N.cashLog.reload();
})();
