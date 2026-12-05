// Ficou Pronto · TEF Stone (AutoTEF) no caixa do quiosque.
// O navegador fala com o AutoTEF Slim do PC da loja (padrão http://127.0.0.1:8000) e informa cada passo ao servidor.
// Modo "simulator": um pinpad de mentira dentro da página, para treinar e testar o fluxo sem a Stone.
//   Valores de teste no simulador (centavos finais): ,51 recusa · ,52 erro do pinpad · ,53 sem resposta · ,54 G999 na 1ª tentativa · ,61 Pix expira.
(function () {
  const SIM_SERIAL = 'SIM-PPC930';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const reais = c => Number((c / 100).toFixed(2));

  // Pinpad simulado: responde como o Slim (mesmas rotas e campos da documentação).
  function simulator() {
    let active = false, g999 = false, activatedAt = 0; const pix = new Map();
    const res = (status, body) => ({ status, body });
    return async (path, body) => {
      await sleep(path === '/api/Healthcheck' ? 50 : 700);
      const cents = body && body.amount != null ? Math.round(body.amount * 100) : 0, tail = cents % 100;
      if (path === '/api/Activate') { active = true; activatedAt = Date.now(); return res(200, { stoneCode: body.stoneCode || '000000000', started: new Date().toISOString(), partnerName: body.partnerName, connectionName: body.connectionName || 'SIM', serialNumber: SIM_SERIAL }); }
      if (!active) return res(400, { responseCode: 'G002', responseReason: 'First use the activation route', messageDisplay: null });
      if (path === '/api/Healthcheck') return res(200, { started: '', stoneCode: '000000000', connectionName: 'SIM', partnerName: 'FICOUPRONTO 1.0' });
      if (path === '/api/Pay' || path === '/api/Pix/Pay') {
        // Como o pinpad de verdade: cobrança logo depois da ativação devolve G999 (ainda carregando as tabelas).
        if (Date.now() - activatedAt < 2500) return res(400, { responseCode: 'G999', responseReason: 'Undefined Error.', messageDisplay: '' });
      }
      if (path === '/api/Pay') {
        if (tail === 51) return res(400, { responseCode: 'DECL', responseReason: '1016', messageDisplay: 'Não autorizada' });
        if (tail === 52) return res(400, { responseCode: 'TECH', responseReason: '9109', messageDisplay: 'Erro no sistema' });
        if (tail === 53) throw new TypeError('Failed to fetch (simulado)');
        if (tail === 54 && !g999) { g999 = true; return res(400, { responseCode: 'G999', responseReason: 'Undefined Error.', messageDisplay: '' }); }
        const atk = String(Date.now()) + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
        const brand = body.accountType === 'debit' ? 'VISA DEBITO' : 'MASTER CREDITO';
        return res(200, { acquirerTransactionKey: atk, authorisationCode: String(100000 + Math.floor(Math.random() * 899999)), amount: cents, brandName: brand, productBrandCard: brand.split(' ')[0],
          maskedPrimaryAccountNumber: '************4242', transactionDateTime: new Date().toISOString().slice(0, 19), installmentType: body.installment?.type || 1,
          totalNumberOfPayments: body.installment?.number || 0, messageDisplay: 'Aprovado', merchantDocument: '00.000.000/0000-00', stoneCode: '000000000',
          clientVia: 'SIMULADOR - SEM VALOR\r\nVIA CLIENTE\r\nR$ ' + (cents / 100).toFixed(2), merchantVia: 'SIMULADOR - SEM VALOR\r\nVIA LOJA' });
      }
      if (path === '/api/Pix/Pay') {
        const id = 'SIM' + Date.now().toString(36).toUpperCase();
        pix.set(id, { cents, at: Date.now(), expire: tail === 61 });
        return res(200, { transactionId: id, amount: cents, createdIn: new Date().toLocaleString('pt-BR'), qrCodeContent: '00020101SIMULADOR' + id, qrCodeImage: null, responseCode: '0000', responseReason: 'Transaction created', wasSuccessfull: true });
      }
      if (path === '/api/Pix/Status') {
        const p = pix.get(body.transactionId); if (!p) return res(400, { responseCode: 'C404', responseReason: 'Not found' });
        await sleep(2500);
        if (p.expire) return res(400, { responseCode: 'C207', responseReason: 'The transaction has been identified. However, the transaction has expired.', MessageDisplay: null });
        return res(200, { responseCode: '0000', responseReason: 'Payment accept', wasSuccessfull: true, statusPaymentPix: 1, endTwoEndIdentification: ['E00000000SIM' + body.transactionId], transactionId: body.transactionId,
          isExpired: false, receipt: { amount: p.cents, clientVia: 'SIMULADOR - PIX SEM VALOR', merchantVia: 'SIMULADOR - PIX', merchantDocument: '00.000.000/0000-00', stoneCode: '000000000' } });
      }
      if (path === '/api/Cancel/') return res(200, {});
      return res(404, {});
    };
  }

  // Chamada ao Slim de verdade. Erro de rede (Slim parado, porta bloqueada, CORS) vira exceção "rede".
  function slim(baseUrl) {
    return async (path, body, timeoutMs = 30000) => {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const r = await fetch(baseUrl + path, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: 'no-store', targetAddressSpace: 'loopback' });
        let data = {}; const text = await r.text();
        try { data = text ? JSON.parse(text) : {}; if (typeof data === 'string') data = JSON.parse(data); } catch { data = { raw: text.slice(0, 500) }; }
        return { status: r.status, body: data };
      } finally { clearTimeout(t); }
    };
  }

  // api: função do caixa para chamar o servidor (api(path, method, body)).
  window.FpTef = function create(cfg, api) {
    const call = cfg.mode === 'simulator' ? simulator() : slim(cfg.local_url || 'http://127.0.0.1:8000');
    let serial = null;
    const code = b => (b && (b.responseCode || b.ResponseCode)) || '';
    const hint = 'Confira se o pinpad está no USB e se o programa AutoTEF (Slim) está rodando neste computador.';
    // Depois de uma cobrança que não passou (tempo esgotado N012, cancelada, G999), o pinpad leva alguns segundos
    // para voltar à tela inicial; chamar nesse intervalo devolve G999 (visto em Maracanaú e Aquiraz, 04/12/2026).
    // O caixa espera esse tempo sozinho e tenta de novo antes de mostrar erro.
    // Logo depois da ativação (logon + carga de tabelas) o pinpad ainda está ocupado: cobrar na sequência devolve G999
    // (Aquiraz e Maracanaú, 05/12/2026: o caixa reativava a cada G999 e cobrava em seguida, e o G999 se repetia).
    const D = Object.assign({ settle: 8000, settleOk: 2000, retry: 3000, quickFail: 5000, afterActivate: 4000 }, cfg.delays || {});
    let busyUntil = 0;
    const settle = r => { busyUntil = Date.now() + (r && r.status === 200 ? D.settleOk : D.settle); };
    const busyCode = c => c === 'G999';

    // Porta do pinpad: o Windows pode trocar o número (COM7 → COM8) quando o cabo vai para outra entrada USB.
    // A ativação tenta a porta que funcionou da última vez neste PC, depois a da central e, por fim, deixa o
    // AutoTEF procurar sozinho (sem connectionName). A porta que funcionar fica guardada neste navegador.
    const PORT_KEY = 'fp_tef_port';
    const learned = () => { try { return localStorage.getItem(PORT_KEY) || null; } catch { return null; } };
    const remember = p => { try { if (p) localStorage.setItem(PORT_KEY, p); } catch { } };
    let port = null;
    const forget = () => { try { localStorage.removeItem(PORT_KEY); } catch { } };
    // Aquiraz, 05/12/2026: a ativação na porta guardada (COM18) respondia 200 mesmo com o pinpad fora dela, o Healthcheck
    // seguia 400 e o cartão voltava "None pinpad connected". Por isso a ativação só vale quando o Healthcheck confirma
    // depois; se não confirmar, tenta a próxima porta e, por fim, deixa o AutoTEF procurar o pinpad sozinho.
    async function activate(onStep) {
      const tries = [...new Set([learned(), cfg.pinpad_port].filter(Boolean)), null];
      let last = null, lastHc = '';
      for (const p of tries) {
        let a;
        try { a = await call('/api/Activate', { stoneCode: cfg.stone_code || '000000000', partnerName: cfg.partner_name, ...(p ? { connectionName: p } : {}) }, 60000); }
        catch { throw Error('O pinpad não respondeu na ativação. ' + hint); }
        if (a.status !== 200) {
          if (code(a.body) === 'A001') throw Error('Stone Code não combina com o ambiente do AutoTEF (teste x produção). Avise o suporte.');
          last = a; continue;
        }
        busyUntil = Math.max(busyUntil, Date.now() + D.afterActivate);
        onStep && onStep('Pinpad ativado. Conferindo a conexão…');
        await sleep(Math.max(0, Math.min(D.afterActivate, busyUntil - Date.now())));
        let h = null;
        for (let i = 0; i < 3; i++) { try { h = await call('/api/Healthcheck', undefined, 8000); } catch { h = null; } if (!h || h.status === 200 || !busyCode(code(h.body))) break; await sleep(D.retry); }
        if (h && h.status === 200) {
          serial = a.body.serialNumber || serial || 'ativo'; port = a.body.connectionName || p || null; remember(port);
          return { stone_code: a.body.stoneCode || cfg.stone_code, serial: a.body.serialNumber || null, port, at: new Date() };
        }
        lastHc = h ? (code(h.body) || String(h.status)) : 'sem resposta';
        if (p && p === learned()) forget();
      }
      serial = null; port = null;
      if (lastHc) throw Error('O AutoTEF não está enxergando o pinpad (' + lastHc + '). Nada foi cobrado. Reinicie o computador com o pinpad no USB; se continuar, chame o suporte.');
      throw Error(code(last && last.body) === 'N404' ? 'Pinpad não encontrado em nenhuma porta. ' + hint : 'Não foi possível ativar o pinpad (' + (code(last && last.body) || (last && last.status)) + '). ' + hint);
    }
    // Garante o Slim ativado (Stone Code + pinpad). Chamado antes de cada cobrança.
    async function ready(onStep) {
      const wait = busyUntil - Date.now();
      if (wait > 0) { onStep && onStep('Esperando o pinpad voltar à tela inicial…'); await sleep(wait); }
      let h;
      for (let i = 0; ; i++) {
        try { h = await call('/api/Healthcheck', undefined, 8000); } catch { throw Error('O pinpad não respondeu. Nada foi cobrado. ' + hint); }
        if (h.status === 200 || !busyCode(code(h.body)) || i >= 2) break;
        onStep && onStep('O pinpad ainda está voltando da tentativa anterior. Aguarde…');
        await sleep(D.retry);
      }
      if (h.status === 200 && serial) return;
      const c = code(h.body);
      if (h.status !== 200 && c !== 'G002' && c !== 'N404' && !busyCode(c)) throw Error('Pinpad com problema (' + (c || h.status) + '). Nada foi cobrado. ' + hint);
      // Ativa (e confere com o Healthcheck). Só cobra com o AutoTEF confirmando que enxerga o pinpad.
      await activate(onStep);
      const w = busyUntil - Date.now(); if (w > 0) { onStep && onStep('Pinpad conectado. Preparando para cobrar…'); await sleep(w); }
    }
    // Inicialização manual (logon + carga de tabelas): força uma nova ativação do pinpad.
    const initialize = () => activate();
    let failedChecks = 0;
    // Pinpad sumiu da porta (N404) ou erro indefinido (G999): a próxima cobrança ativa de novo e procura a porta.
    // Só "pinpad não encontrado" (N404) pede nova ativação. G999 é pinpad ocupado: reativar na hora piora (ele fica ocupado de novo).
    const lostPinpad = r => { if (r && r.status !== 200 && code(r.body) === 'N404') serial = null; };
    const report = (id, kind, r) => api('/store/tef/transactions/' + id + '/result', 'POST', { kind, http: r ? r.status : 0, body: r ? r.body : null, ...(serial ? { terminal_serial: String(serial).slice(0, 40) } : {}) });

    // Cartão (crédito/débito). onStep(texto) atualiza a tela. Devolve a cobrança como o servidor registrou.
    async function payCard(method, amount_cents, installments, onStep) {
      for (let attempt = 0; ; attempt++) {
        onStep && onStep('Conectando ao pinpad…');
        await ready(onStep);
        const tx = await api('/store/tef/transactions', 'POST', { method, amount_cents, installments });
        onStep && onStep('Insira, passe ou aproxime o cartão no pinpad (' + (method === 'debit' ? 'débito' : 'crédito') + ')…');
        let r; const t0 = Date.now();
        try {
          r = await call('/api/Pay', { amount: reais(amount_cents), accountType: method, installment: installments > 1 ? { type: 2, number: installments } : { type: 1, number: 0 }, hasAlcoholicDrink: false }, 180000);
        } catch { settle(null); return report(tx.id, 'lost', null); }
        settle(r); lostPinpad(r);
        const res = await report(tx.id, 'card', r);
        // G999 na hora (o pinpad nem chegou a pedir o cartão): tenta de novo sozinho, uma vez, depois de esperar o pinpad.
        if (attempt === 0 && r.status !== 200 && busyCode(code(r.body)) && Date.now() - t0 < D.quickFail && res && res.status === 'error') {
          onStep && onStep('O pinpad não estava pronto. Tentando de novo…');
          continue;
        }
        return res;
      }
    }

    // Pix dinâmico no pinpad: gera o QR (mostrado também na tela do caixa) e espera o pagamento.
    async function payPix(amount_cents, onQr, onStep, expiresIn = 300) {
      onStep && onStep('Gerando o Pix…');
      await ready(onStep);
      const tx = await api('/store/tef/transactions', 'POST', { method: 'pix', amount_cents });
      let r;
      try { r = await call('/api/Pix/Pay', { amount: reais(amount_cents), expiresIn }, 30000); } catch { settle(null); return report(tx.id, 'lost', null); }
      if (r.status !== 200) { settle(r); lostPinpad(r); }
      let cur = await report(tx.id, 'pix_created', r);
      if (cur.status !== 'pending') return cur;
      // A tela do caixa mostra o QR (e o copia e cola); o pinpad mostra o mesmo QR, se tiver tela para isso.
      if (onQr) onQr(r.body.qrCodeImage || null, r.body.qrCodeContent || ''); else if (onStep) onStep('Peça para a cliente pagar o Pix no QR Code do pinpad…');
      const until = Date.now() + (expiresIn + 60) * 1000;
      while (Date.now() < until) {
        let s;
        try { s = await call('/api/Pix/Status', { transactionId: r.body.transactionId }, (expiresIn + 30) * 1000); }
        catch { await sleep(3000); continue; }
        const c = code(s.body);
        if (s.status === 200 && c !== '0000') { await sleep(2000); continue; } // ainda aguardando
        if (s.status !== 200 && c !== 'C207') { await sleep(3000); continue; }
        settle(s);
        return report(tx.id, 'pix_status', s);
      }
      settle(null);
      return report(tx.id, 'lost', null); // fica pendente: o Pix ainda pode ter sido pago
    }

    // Estorno no pinpad (cartão): pede ao Slim com os dados guardados e marca no servidor.
    async function reverse(txId, onStep) {
      const d = await api('/store/tef/transactions/' + txId + '/cancel-data');
      onStep && onStep('Estornando no pinpad… Se ele pedir o cartão, use o MESMO da compra.');
      await ready(onStep);
      let r;
      try { r = await call('/api/Cancel/', d.request, 180000); } catch { settle(null); throw Error('O pinpad não respondeu ao estorno. A cobrança continua em Pendências do pinpad.'); }
      settle(r);
      if (r.status !== 200) throw Error('Estorno não feito no pinpad (' + (code(r.body) || r.status) + '). A cobrança continua em Pendências do pinpad.');
      return api('/store/tef/transactions/' + txId + '/reversed', 'POST', { body: r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? r.body : null });
    }

    // Vigia do pinpad (Maracanaú, 05/12/2026): com o caixa parado, confere o pinpad de tempos em tempos e, se ele caiu
    // (cabo tirado e recolocado, pinpad reiniciado, erro G999/N404 na última cobrança), refaz sozinho a ativação
    // (logon + carga de tabelas), sem ninguém precisar tocar em "Inicializar pinpad". Nunca roda junto com uma cobrança:
    // cobrança/estorno esperam a vigia terminar, e a vigia não roda enquanto houver cobrança em andamento.
    let busy = 0, bg = null, state = { status: 'unknown' };
    const lock = fn => async (...a) => { while (bg) await bg.catch(() => {}); busy++; try { return await fn(...a); } finally { busy--; } };
    function watch(onState, opts = {}) {
      const every = opts.every || 15000, retryEvery = opts.retryEvery || 15000;
      let timer = null, stopped = false, lastKey = '';
      const emit = st => { const k = st.status + '|' + (st.serial || '') + '|' + (st.message || ''); state = st; if (k !== lastKey) { lastKey = k; try { onState && onState(st); } catch { } } };
      async function check() {
        let h;
        try { h = await call('/api/Healthcheck', undefined, 8000); } catch { emit({ status: 'slim_off', message: 'O programa AutoTEF não está respondendo neste computador.' }); return; }
        if (h.status === 200 && serial) { emit({ status: 'ok', serial, port }); return; }
        if (h.status !== 200) serial = null; // pinpad fora: quando voltar, precisa de nova ativação
        const was = state.status;
        if (was !== 'unknown') emit({ status: 'reconnecting', message: 'Reconectando o pinpad (carga de tabelas)…' });
        try { const a = await activate(); failedChecks = 0; emit({ status: 'ok', serial: a.serial, port: a.port, at: a.at, recovered: was !== 'unknown' && was !== 'ok' }); }
        catch (e) { serial = null; failedChecks++; emit({ status: 'off', message: e.message }); }
      }
      async function tick() {
        if (stopped) return;
        const hidden = typeof document !== 'undefined' && document.hidden;
        if (!busy && !hidden && Date.now() >= busyUntil) { bg = check(); try { await bg; } catch { } finally { bg = null; } }
        // Sem pinpad: não fica ativando sem parar (Aquiraz teve 70 ativações): 15 s, depois 1 min, depois 3 min.
        if (!stopped) timer = setTimeout(tick, state.status === 'ok' ? every : failedChecks <= 1 ? retryEvery : Math.min(retryEvery * (failedChecks <= 3 ? 4 : 12), 180000));
      }
      tick();
      return () => { stopped = true; clearTimeout(timer); };
    }

    return { mode: cfg.mode, ready: lock(ready), initialize: lock(initialize), payCard: lock(payCard), payPix: lock(payPix), reverse: lock(reverse), watch, get state() { return state; }, get serial() { return serial; }, get port() { return port; } };
  };
})();
