// Página do acompanhamento: "Quer adicionar algo?" enquanto o pet está na loja.
// O tutor toca em "Quero"; a loja recebe o aviso no painel e lança no caixa. Some quando o atendimento termina.
(() => {
  const token = location.pathname.split('/').filter(Boolean).pop();
  const box = document.getElementById('offersLive'); if (!box || !token) return;
  const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const cap = s => String(s || '').toLocaleLowerCase('pt-BR').replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('pt-BR'));
  let data = null, sending = '';
  async function load() {
    try { const r = await fetch('/api/public/orders/' + encodeURIComponent(token) + '/offers'); if (!r.ok) { box.hidden = true; return; } data = await r.json(); draw(); } catch { /* tenta de novo depois */ }
  }
  function draw() {
    if (!data || !data.open || !data.offers.length) { box.hidden = true; return; }
    box.hidden = false;
    const pet = cap(data.pet_name), asked = id => data.asked.filter(a => a.offer_id === id);
    box.innerHTML = `<h3>Quer adicionar algo${pet ? ' para o(a) ' + safe(pet) : ''}?</h3><p class="ol-sub">A loja recebe na hora e acrescenta no atendimento. Você paga junto, na loja.</p>
      <div class="ol-list">${data.offers.map(o => { const a = asked(o.id), n = a.reduce((s, x) => s + x.qty, 0), st = a.length ? a[a.length - 1].status : '';
        return `<div class="ol-item">${o.photo ? `<img src="${safe(o.photo)}" alt="" loading="lazy">` : '<span class="ol-ph">🐾</span>'}<div class="ol-t"><b>${safe(o.title)}</b>${o.description ? `<small>${safe(o.description)}</small>` : ''}<span>${brl(o.price_cents)}</span>
          ${n ? `<em class="${st === 'declined' ? 'no' : 'ok'}">${st === 'added' ? '✓ A loja já adicionou' : st === 'declined' ? 'A loja não conseguiu adicionar' : '✓ Pedido enviado à loja'}${n > 1 ? ' (' + n + 'x)' : ''}</em>` : ''}</div>
          <button type="button" class="ol-btn" data-ol="${safe(o.id)}"${sending === o.id ? ' disabled' : ''}>${n ? 'Mais 1' : 'Quero'}</button></div>`; }).join('')}</div>`;
  }
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-ol]'); if (!b) return;
    sending = b.dataset.ol; draw();
    try {
      const r = await fetch('/api/public/orders/' + encodeURIComponent(token) + '/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offer_id: b.dataset.ol, qty: 1 }) });
      if (!r.ok) { const d = await r.json().catch(() => ({})); alert(d.error || 'Não foi possível pedir agora.'); }
    } catch { alert('Sem conexão. Tente de novo.'); }
    sending = ''; await load();
  });
  const css = document.createElement('style');
  css.textContent = `#offersLive{background:var(--card,#fff);border-radius:20px;padding:16px}#offersLive h3{margin:0 0 2px;font-size:17px}.ol-sub{margin:0 0 12px;color:var(--muted,#5B6576);font-size:13px}.ol-list{display:grid;gap:10px}
    .ol-item{display:flex;gap:12px;align-items:center;border:1px solid var(--line,#E2E6EC);border-radius:14px;padding:10px}.ol-item img,.ol-ph{width:60px;height:60px;border-radius:12px;object-fit:cover;flex:none;background:#F1F5F9;display:grid;place-items:center;font-size:24px}
    .ol-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.ol-t small{color:var(--muted,#5B6576);font-size:13px}.ol-t span{font-weight:700}.ol-t em{font-style:normal;font-size:12px;font-weight:700}.ol-t em.ok{color:#15803D}.ol-t em.no{color:#B42318}
    .ol-btn{border:0;background:var(--accent,#F26B1D);color:#fff;border-radius:12px;padding:11px 14px;font:inherit;font-weight:700;cursor:pointer;flex:none}.ol-btn:disabled{opacity:.5}`;
  document.head.append(css);
  load(); setInterval(() => { if (!document.hidden) load(); }, 45000);
})();
