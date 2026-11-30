// Aviso administrativo de pagamento pendente, igual para TODOS os logins (dono, operador, caixa da unidade,
// gestão e supervisão da rede): sem valores e sem link de pagamento, só a data a partir da qual o sistema
// pode ficar indisponível. Uma barra no topo (fecha no X, volta na próxima sessão) e um pop-up ao abrir,
// uma vez por dia por login. Os valores e o link ficam só na cobrança do Asaas e na central.
// E, se a loja já estiver bloqueada pela cobrança, fpBlockedNotice mostra o link para liberar.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dmy = d => String(d || '').slice(0, 10).split('-').reverse().slice(0, 2).join('/');
  const okUrl = u => /^https:\/\//.test(u || '');
  const store = (kind, key, val) => { try { const s = kind === 'local' ? localStorage : sessionStorage; if (val === undefined) return s.getItem(key); s.setItem(key, val); } catch { return null; } };
  const who = token => { try { const p = JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return p.id || p.uid || 'x'; } catch { return 'x'; } };
  const css = () => {
    if (document.getElementById('fp-bn-css')) return;
    const s = document.createElement('style'); s.id = 'fp-bn-css';
    s.textContent = `.fp-bn-bar{position:sticky;top:0;z-index:9990;display:flex;align-items:center;gap:12px;padding:10px 12px 10px 20px;background:#1C2520;color:#F1F4F2;font:14px/1.4 Inter,system-ui,sans-serif;box-sizing:border-box;width:100%}
.fp-bn-bar b{font-weight:700}.fp-bn-dot{width:8px;height:8px;border-radius:50%;background:#E8A33A;flex:none}.fp-bn-bar span.t{flex:1}
.fp-bn-x{width:36px;height:36px;border:0;background:transparent;border-radius:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex:none;color:#F1F4F2}.fp-bn-x:hover,.fp-bn-x:focus-visible{background:rgba(255,255,255,.12)}
dialog.fp-bn-pop{width:min(440px,calc(100vw - 32px));border:0;border-radius:14px;padding:28px 32px;box-sizing:border-box;box-shadow:0 20px 50px rgba(0,0,0,.22);font:15px/1.55 Inter,system-ui,sans-serif;color:#4A5650}
dialog.fp-bn-pop::backdrop{background:rgba(20,28,24,.45)}dialog.fp-bn-pop h2{margin:0 0 14px;font-size:20px;color:#1C2520}dialog.fp-bn-pop p{margin:0 0 14px}dialog.fp-bn-pop b{color:#1C2520}
.fp-bn-ok{display:block;margin:8px 0 0 auto;height:44px;padding:0 22px;border:0;border-radius:9px;background:#1F6B45;color:#fff;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}.fp-bn-ok:hover{background:#185737}`;
    document.head.appendChild(s);
  };
  const show = (n, uid) => {
    css();
    document.querySelectorAll('.fp-bn-bar,.fp-billing-banner').forEach(x => x.remove());
    const day = n.today || new Date().toISOString().slice(0, 10), when = dmy(n.suspend_on);
    const net = n.scope === 'network', boss = net ? 'a gestão da rede' : 'o responsável pela loja';
    const barKey = 'fp_bn_bar_' + n.suspend_on;
    if (store('session', barKey) !== '1') {
      const bar = document.createElement('div'); bar.className = 'fp-bn-bar'; bar.setAttribute('role', 'status');
      bar.innerHTML = '<span class="fp-bn-dot" aria-hidden="true"></span><span class="t">Aviso administrativo: o sistema pode ficar indisponível a partir de <b>' + esc(when) + '</b>. ' + (net ? 'A gestão da rede já foi informada.' : 'O responsável pela loja já foi informado.') + '</span>'
        + '<button type="button" class="fp-bn-x" aria-label="Fechar aviso"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
      bar.querySelector('button').onclick = () => { store('session', barKey, '1'); bar.remove(); };
      document.body.prepend(bar);
    }
    const popKey = 'fp_bn_pop_' + uid + '_' + day;
    if (store('local', popKey) === '1' || document.querySelector('dialog.fp-bn-pop')) return;
    const d = document.createElement('dialog'); d.className = 'fp-bn-pop'; d.setAttribute('aria-labelledby', 'fpBnTitle');
    d.innerHTML = '<h2 id="fpBnTitle">Aviso administrativo</h2><p>Há uma pendência administrativa ' + (net ? 'da rede' : 'da loja') + ' com o FicouPronto. Se não for resolvida, o sistema pode ficar indisponível a partir de <b>' + esc(when) + '</b>.</p>'
      + '<p>Nada muda nas vendas de hoje. Se tiver dúvidas, fale com ' + boss + '.</p><button type="button" class="fp-bn-ok">Entendi</button>';
    const close = () => { store('local', popKey, '1'); try { d.close(); } catch { } d.remove(); };
    d.querySelector('.fp-bn-ok').onclick = close; d.addEventListener('cancel', close);
    document.body.appendChild(d);
    try { d.showModal(); } catch { d.setAttribute('open', ''); }
  };
  window.fpBillingNotice = async ({ token }) => {
    try {
      if (!token) return;
      const r = await fetch('/api/billing/notice', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }); if (!r.ok) return;
      const d = await r.json(); if (!d?.notice?.suspend_on) return;
      show({ ...d.notice, today: d.today }, who(token));
    } catch { /* aviso é opcional */ }
  };
  // Nome antigo, mantido para páginas em cache: agora mostra o mesmo aviso administrativo.
  window.fpBillingBanner = ({ token }) => window.fpBillingNotice({ token });
  // Bloqueio pela cobrança: mostra o link para pagar (vem no 403 como pay_url).
  window.fpBlockedNotice = (target, err) => {
    if (!target || !err || !okUrl(err.pay_url)) return false;
    document.querySelectorAll('.fp-billing-banner,.fp-bn-bar').forEach(n => n.remove());
    const d = document.createElement('div'); d.className = 'fp-billing-banner'; d.setAttribute('role', 'status');
    d.style.cssText = 'margin:0 0 14px;padding:12px 16px;border-radius:14px;font-size:14px;line-height:1.45;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;background:#FEF2F2;color:#991B1B;border:1px solid #FCA5A5';
    d.innerHTML = '<span><b>' + esc(err.message || 'Acesso bloqueado por pagamento em atraso.') + '</b></span><a href="' + esc(err.pay_url) + '" target="_blank" rel="noopener" style="display:inline-block;padding:7px 14px;border-radius:10px;background:#111827;color:#fff;font-weight:600;text-decoration:none">Pagar agora</a>';
    target.before(d);
    return true;
  };
})();
