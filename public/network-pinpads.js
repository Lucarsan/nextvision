// Painel da rede: aba "Maquininhas" (Audace, 05/12/2026). Uma linha por unidade com o pinpad Stone:
// se está pronto, se o computador da loja reconhece (porta USB/COM), se o AutoTEF está aberto e as cobranças de hoje.
// Quem informa é o caixa aberto em cada PC (vigia do pinpad); sem sinal há 3 minutos = caixa fechado ou PC sem internet.
(() => {
  const N = window.fpNet; if (!N) return;
  const { api, safe, brl } = N;
  const $ = id => document.getElementById(id);
  const TZ = 'America/Fortaleza';
  const hm = d => d ? new Date(d).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '';
  const when = d => { if (!d) return ''; const x = new Date(d), today = new Date().toLocaleDateString('pt-BR', { timeZone: TZ }); const dd = x.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }); return x.toLocaleDateString('pt-BR', { timeZone: TZ }) === today ? hm(d) : dd + ' ' + hm(d); };
  const ago = d => { if (!d) return ''; const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.floor(m / 60) + ' h' : 'há ' + Math.floor(m / 1440) + ' d'; };
  const PAY = { credit: 'Crédito', debit: 'Débito', pix: 'Pix' };
  const TX = { approved: 'aprovada', reversed: 'estornada', declined: 'recusada', error: 'erro', expired: 'Pix expirou', unknown: 'sem resposta', pending: 'em andamento' };

  const css = document.createElement('style');
  css.textContent = `.ppt td{vertical-align:top}.ppt td small{display:block;color:var(--muted);font-size:12px;margin-top:3px;line-height:1.35}
  .pps{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
  .pps:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
  .pps.ok{background:var(--green-bg);color:var(--green)}.pps.bad{background:var(--red-bg);color:var(--red)}.pps.warn{background:var(--yellow-bg);color:var(--yellow)}.pps.off{background:#efede8;color:var(--muted)}
  .ppsum{display:flex;gap:8px;flex-wrap:wrap;padding:14px 16px;border-bottom:1px solid var(--line);align-items:center}.ppsum span{font-size:13px;color:var(--muted)}.ppsum b{color:var(--ink)}
  .ppsum button{margin-left:auto;border:1px solid #dcd8cd;background:#fff;border-radius:8px;padding:7px 12px;font:600 13px Inter,sans-serif;cursor:pointer;color:var(--ink)}
  .ppmono{font-family:ui-monospace,Consolas,monospace;font-size:12px}.pperr{color:var(--red)}`;
  document.head.appendChild(css);

  // Estado de cada unidade em linguagem de loja.
  function view(u) {
    if (!u.tef_mode || u.tef_mode === 'off') return { cls: 'off', pin: 'TEF desligado', pc: '—', pcTip: 'Esta unidade não cobra pelo pinpad integrado (usa a maquininha avulsa).' };
    if (!u.status || !u.live) return { cls: 'off', pin: 'Sem sinal do caixa', pc: u.seen_at ? 'Último sinal ' + ago(u.seen_at) + ' (' + when(u.seen_at) + ')' : 'O caixa ainda não abriu neste PC com a versão nova',
      pcTip: 'O caixa não está aberto no computador da loja, o PC está desligado ou sem internet. Ao abrir o caixa, o estado aparece aqui em segundos.', last: u.status };
    if (u.status === 'ok') return { cls: 'ok', pin: 'Pronto', pc: 'Reconhece' + (u.port ? ' · ' + u.port : ''), pcTip: 'AutoTEF aberto e pinpad ativado (carga de tabelas feita' + (u.last_ok_at ? ' ' + ago(u.changed_at) : '') + ').' };
    if (u.status === 'reconnecting') return { cls: 'warn', pin: 'Reconectando…', pc: 'Refazendo a carga de tabelas', pcTip: u.message || '' };
    if (u.status === 'slim_off') return { cls: 'bad', pin: 'Sem AutoTEF', pc: 'AutoTEF fechado no PC', pcTip: 'O programa da Stone (AutoTEF) não está rodando neste computador. Reiniciar o PC costuma resolver.' };
    const notFound = /não encontrado|N404/i.test(u.message || '');
    return { cls: 'bad', pin: 'Desconectado', pc: notFound ? 'Não reconhece o pinpad' : 'Não consegue ativar o pinpad', pcTip: u.message || 'Confira o cabo USB do pinpad. Assim que ele voltar, o caixa reconecta sozinho.' };
  }

  const page = document.querySelector('.page[data-page="maquininhas"]');
  let built = false, timer = null;
  function build() {
    if (built) return; built = true;
    page.innerHTML = '<div class="top"><div><h1>Maquininhas</h1><p class="sub">Pinpad Stone de cada unidade: se está pronto para cobrar, se o computador da loja reconhece e como foram as cobranças de hoje. Atualiza sozinho a cada 20 segundos.</p></div></div>'
      + '<section class="card"><div class="ppsum" id="ppSum"></div><div class="wrap"><table class="ppt"><thead><tr><th>Unidade</th><th>Pinpad</th><th>Computador</th><th>Desde</th><th>Última cobrança</th><th class="n">Hoje</th></tr></thead><tbody id="ppRows"><tr><td colspan="6" class="soft">Carregando…</td></tr></tbody></table></div>'
      + '<p class="note" style="padding:0 16px 14px">Quem informa é o caixa aberto no computador de cada loja. Pinpad caiu (cabo, reinício), o caixa refaz a carga de tabelas sozinho e a linha volta para "Pronto". "Sem sinal do caixa" quer dizer que o caixa não está aberto no PC, ou o PC está desligado ou sem internet.</p></section>';
  }
  // Selo no menu: quantas unidades com o pinpad com problema (a cada minuto, mesmo fora da aba). Rede sem TEF: aba some.
  function badge(d) {
    const bad = d.units.filter(u => view(u).cls === 'bad').length, nav = $('ppNav');
    if (nav) { nav.textContent = bad || ''; nav.style.display = bad ? '' : 'none'; }
    const link = document.querySelector('#nav a[data-page="maquininhas"]'); if (link) link.style.display = d.units.some(u => u.tef_mode && u.tef_mode !== 'off') ? '' : 'none';
  }
  const poll = () => api('/network/pinpads').then(badge).catch(() => {}).finally(() => setTimeout(poll, 60000));
  poll();
  async function load() {
    const d = await api('/network/pinpads'); badge(d);
    const sel = N.unit(); const units = d.units.filter(u => !sel || u.id === sel);
    const vs = units.map(u => ({ u, v: view(u) }));
    const n = k => vs.filter(x => x.v.cls === k).length;
    $('ppSum').innerHTML = '<span><b>' + n('ok') + '</b> prontos</span><span>·</span><span><b class="' + (n('bad') ? 'pperr' : '') + '">' + n('bad') + '</b> com problema</span><span>·</span><span><b>' + n('warn') + '</b> reconectando</span><span>·</span><span><b>' + n('off') + '</b> sem sinal ou TEF desligado</span><button type="button" id="ppGo">Atualizar</button>';
    $('ppGo').onclick = () => load().catch(() => {});
    $('ppRows').innerHTML = vs.length ? vs.map(({ u, v }) => {
      const tx = u.last_at ? (PAY[u.last_method] || u.last_method) + ' ' + brl(u.last_amount_cents) + ' · <span class="' + (['approved', 'reversed'].includes(u.last_status) ? '' : 'pperr') + '">' + safe(TX[u.last_status] || u.last_status) + '</span> às ' + hm(u.last_at)
        + (u.last_message && !['approved', 'reversed'].includes(u.last_status) ? '<small>' + safe(u.last_message) + '</small>' : '') : '<span class="soft">Nenhuma hoje</span>';
      return '<tr><td><b>' + safe(u.unit) + '</b>' + (u.tef_mode === 'sandbox' ? '<small>Stone de teste</small>' : u.tef_mode === 'simulator' ? '<small>simulador</small>' : '') + '</td>'
        + '<td><span class="pps ' + v.cls + '">' + safe(v.pin) + '</span>' + (u.serial && u.tef_mode !== 'off' ? '<small class="ppmono">nº ' + safe(u.serial) + '</small>' : '') + '</td>'
        + '<td>' + safe(v.pc) + (v.pcTip ? '<small>' + safe(v.pcTip) + '</small>' : '') + '</td>'
        + '<td>' + (u.live && u.changed_at ? when(u.changed_at) + '<small>' + ago(u.changed_at) + '</small>' : '<span class="soft">—</span>') + '</td>'
        + '<td>' + tx + '</td>'
        + '<td class="n">' + (u.approved || u.failed ? '<b>' + (u.approved || 0) + '</b> aprovadas' + (u.failed ? '<small class="pperr">' + u.failed + ' com erro</small>' : '') : '<span class="soft">—</span>') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="soft">Nenhuma unidade.</td></tr>';
  }
  const tick = () => { clearTimeout(timer); if (page.hidden) return; load().catch(e => { $('ppRows').innerHTML = '<tr><td colspan="6" class="pperr">' + safe(e.message) + '</td></tr>'; }); timer = setTimeout(tick, 20000); };
  N.pinpads = { show: () => { build(); tick(); }, reload: () => { if (built && !page.hidden) tick(); } };
  // Abriu direto em #maquininhas: a página já foi mostrada antes deste arquivo carregar.
  if (!page.hidden) N.pinpads.show();
})();
