// Sincronização ao vivo das demos públicas (ex.: /reidosushi).
// Estado só em memória: some quando o servidor reinicia ou depois de 12 h sem uso.
// Não guarda nada de cliente real; serve para o celular, o tablet e a TV da demo
// verem os mesmos pedidos e chamados.

const ROOMS = new Map(); // nome -> {v, t, state}
const TTL = 12 * 60 * 60 * 1000;
const MAX_ROOMS = 40;
const MAX_ITEMS = 400;
const okRoom = r => typeof r === 'string' && /^[a-z0-9-]{3,40}$/.test(r);
const empty = () => ({ orders: [], calls: [], fb: [], products: [], menu: [], msgs: [], counter: 0 });

function mergeList(cur, inc, ver) {
  if (!Array.isArray(inc)) return cur;
  const map = new Map(cur.map(x => [x.id, x]));
  for (const x of inc) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || x.id.length > 64) continue;
    const old = map.get(x.id);
    if (!old || ver(x) >= ver(old)) map.set(x.id, x);
  }
  return [...map.values()].slice(-MAX_ITEMS);
}

function mergeState(s, d) {
  if (!d || typeof d !== 'object') return s;
  return {
    orders: mergeList(s.orders, d.orders, x => +x.u || 0),
    calls: mergeList(s.calls, d.calls, x => (x.done ? 1 : 0)),
    fb: mergeList(s.fb, d.fb, () => 0),
    products: mergeList(s.products, d.products, x => +x.u || 0),
    menu: mergeList(s.menu || [], d.menu, x => +x.u || 0),
    msgs: mergeList(s.msgs || [], d.msgs, x => +x.u || 0),
    counter: Math.max(+s.counter || 0, Math.min(+d.counter || 0, 1e6)),
  };
}

function live(name) {
  const r = ROOMS.get(name);
  if (r && Date.now() - r.t > TTL) { ROOMS.delete(name); return null; }
  return r || null;
}

export function registerDemoSync(app, { rateLimit }) {
  const lim = rateLimit({ windowMs: 60000, limit: 400, standardHeaders: 'draft-7', legacyHeaders: false });
  app.get('/api/demo-sync/:room', lim, (req, res) => {
    const name = req.params.room;
    if (!okRoom(name)) return res.status(400).json({ error: 'sala inválida' });
    res.set('Cache-Control', 'no-store');
    const r = live(name);
    const since = Number(req.query.v) || 0;
    if (!r) return res.json({ v: 0 });
    if (r.v <= since) return res.json({ v: r.v });
    res.json({ v: r.v, state: r.state });
  });
  app.post('/api/demo-sync/:room', lim, (req, res) => {
    const name = req.params.room;
    if (!okRoom(name)) return res.status(400).json({ error: 'sala inválida' });
    const body = req.body || {};
    let r = live(name);
    if (body.reset === true) { ROOMS.delete(name); return res.json({ v: 0 }); }
    if (!r) {
      if (ROOMS.size >= MAX_ROOMS) { const oldest = [...ROOMS.entries()].sort((a, b) => a[1].t - b[1].t)[0]; if (oldest) ROOMS.delete(oldest[0]); }
      r = { v: 0, t: Date.now(), state: empty() };
      ROOMS.set(name, r);
    }
    r.state = mergeState(r.state, body.state);
    r.v += 1; r.t = Date.now();
    res.json({ v: r.v });
  });
}
