// "Ver na mesa" — pratos em 3D simulados (three.js), por cima da câmera, de uma foto da mesa ou de uma mesa de madeira desenhada.
(function () {
  let span0 = 40, THREE, R, scene, cam, group, raf, ground, spin = false, baseScale = 1, userScale = 1, stream = null;
  const el = () => document.getElementById('ar');
  function loadThree() {
    if (window.THREE) return Promise.resolve();
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'three.min.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  }
  const M = (c, r = .7, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  function tex(fn, w = 256, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t; }
  function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function mesh(g, m, sh = true) { const x = new THREE.Mesh(g, m); x.castShadow = sh; x.receiveShadow = true; return x; }

  // ---------- topos das peças de sushi ----------
  function rollTop(kind) {
    return tex((g, w) => {
      const c = w / 2, r = rnd(kind.length * 99 + 7);
      const ring = (rad, col) => { g.fillStyle = col; g.beginPath(); g.arc(c, c, rad, 0, 7); g.fill(); };
      if (kind === 'hot') { ring(c, '#b5651d'); for (let i = 0; i < 260; i++) { g.fillStyle = r() > .5 ? '#d98a35' : '#8a4513'; g.fillRect(r() * w, r() * w, 3, 3); } ring(c * .82, '#f5f1e8'); }
      else if (kind === 'hosso') { ring(c, '#16251a'); ring(c * .86, '#f6f3ec'); }
      else { ring(c, '#f6f3ec'); for (let i = 0; i < 90; i++) { g.fillStyle = r() > .5 ? '#2b2b2b' : '#efe2bd'; g.beginPath(); g.ellipse(r() * w, r() * w, 3, 1.6, r() * 3, 0, 7); g.fill(); } ring(c * .8, '#f6f3ec'); }
      for (let i = 0; i < 160; i++) { g.fillStyle = '#e8e2d4'; g.beginPath(); g.ellipse(c + (r() - .5) * c * 1.4, c + (r() - .5) * c * 1.4, 4, 2, r() * 3, 0, 7); g.fill(); }
      g.fillStyle = kind === 'hosso' ? '#f06a4a' : '#f2804f'; g.beginPath(); g.arc(c + 6, c - 4, c * .34, 0, 7); g.fill();
      g.fillStyle = '#ffffffd0'; g.beginPath(); g.arc(c - c * .22, c + c * .18, c * .2, 0, 7); g.fill();
      if (kind === 'hot') { g.strokeStyle = '#3a1a0a'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(c * .3, c * .5); g.bezierCurveTo(c, c * .2, c * .9, c * 1.8, c * 1.7, c * 1.4); g.stroke(); }
    }, 128);
  }
  const TOP = {};
  function roll(kind, r = 1.6, h = 1.7) {
    TOP[kind] = TOP[kind] || rollTop(kind);
    const side = kind === 'hot' ? M(0xb0631f, .95) : kind === 'hosso' ? M(0x18261b, .8) : M(0xf2eee4, .9);
    const top = new THREE.MeshStandardMaterial({ map: TOP[kind], roughness: .75 });
    const m = mesh(new THREE.CylinderGeometry(r, r * 1.02, h, 28), [side, top, top]);
    m.position.y = h / 2; return m;
  }
  function niguiri() {
    const g = new THREE.Group();
    const rice = mesh(new THREE.SphereGeometry(1, 20, 14), M(0xf3efe6, .95)); rice.scale.set(1.75, .75, 1.05); rice.position.y = .7; g.add(rice);
    const st = tex((c, w, h) => { c.fillStyle = '#f07a45'; c.fillRect(0, 0, w, h); c.strokeStyle = '#ffd9c2'; c.lineWidth = 5; for (let x = -h; x < w; x += 22) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + h * .6, h); c.stroke(); } }, 128, 64);
    const fish = mesh(new THREE.BoxGeometry(4, .45, 2.2), new THREE.MeshStandardMaterial({ map: st, roughness: .45 })); fish.position.y = 1.45; fish.rotation.z = .06; g.add(fish);
    return g;
  }
  function sashimi() { const g = new THREE.Group(); for (let i = 0; i < 4; i++) { const s = mesh(new THREE.BoxGeometry(3.6, .6, 1.3), M(0xf0763f, .4)); s.position.set(i * .9 - 1.4, .5 + i * .15, 0); s.rotation.z = -.45; g.add(s); } return g; }
  function leaf(len = 10) { const l = mesh(new THREE.SphereGeometry(1, 20, 10), M(0x2f7d32, .6)); l.scale.set(len / 2, .12, len / 7); l.position.y = .2; return l; }
  function ball(r, c, y = 0) { const b = mesh(new THREE.SphereGeometry(r, 16, 12), M(c, .8)); b.position.y = y + r * .8; return b; }

  // ---------- pratos ----------
  function pizza() {
    const g = new THREE.Group();
    const wood = tex((c, w) => { c.fillStyle = '#a5713f'; c.fillRect(0, 0, w, w); const r = rnd(3); for (let i = 0; i < 70; i++) { c.strokeStyle = r() > .5 ? '#8c5d31' : '#b98451'; c.lineWidth = 1 + r() * 2; c.beginPath(); const y = r() * w; c.moveTo(0, y); c.bezierCurveTo(w / 3, y + 6, w * .6, y - 6, w, y + 2); c.stroke(); } });
    const board = mesh(new THREE.CylinderGeometry(20.5, 20.5, 1.6, 64), new THREE.MeshStandardMaterial({ map: wood, roughness: .8 })); board.position.y = .8; g.add(board);
    const handle = mesh(new THREE.BoxGeometry(9, 1.6, 5), new THREE.MeshStandardMaterial({ map: wood, roughness: .8 })); handle.position.set(24, .8, 0); g.add(handle);
    const base = mesh(new THREE.CylinderGeometry(17.4, 17.4, 1.1, 64), M(0xdfa45c, .9)); base.position.y = 2.15; g.add(base);
    const crust = mesh(new THREE.TorusGeometry(16.7, 1.35, 16, 72), M(0xd08b40, .85)); crust.rotation.x = -Math.PI / 2; crust.position.y = 2.75; g.add(crust);
    const cheese = tex((c, w) => {
      const r = rnd(11); c.fillStyle = '#c8371f'; c.fillRect(0, 0, w, w);
      for (let i = 0; i < 900; i++) { c.fillStyle = ['#f6d77a', '#f3c95c', '#fbe6a6', '#e9b44c'][i % 4]; c.globalAlpha = .55; c.beginPath(); c.arc(r() * w, r() * w, 6 + r() * 16, 0, 7); c.fill(); }
      c.globalAlpha = .5; for (let i = 0; i < 70; i++) { c.fillStyle = '#b06a22'; c.beginPath(); c.arc(r() * w, r() * w, 2 + r() * 5, 0, 7); c.fill(); }
      c.globalAlpha = 1; for (let i = 0; i < 60; i++) { c.fillStyle = '#3c7a2a'; c.fillRect(r() * w, r() * w, 2, 2); }
    }, 512);
    const sideC = M(0xdfa45c, .9);
    const top = mesh(new THREE.CylinderGeometry(16.2, 16.2, .5, 64), [sideC, new THREE.MeshStandardMaterial({ map: cheese, roughness: .55 }), sideC], false); top.position.y = 2.85; g.add(top);
    const r = rnd(5); const pep = M(0xa52a1c, .5);
    for (let i = 0; i < 16; i++) { const a = r() * 6.28, d = 3 + r() * 10.5; const p = mesh(new THREE.CylinderGeometry(1.8, 1.8, .3, 24), pep); p.position.set(Math.cos(a) * d, 3.2, Math.sin(a) * d); g.add(p); }
    const ol = M(0x1b1b1b, .3);
    for (let i = 0; i < 12; i++) { const a = r() * 6.28, d = 2 + r() * 12; const o = mesh(new THREE.TorusGeometry(.6, .3, 8, 16), ol); o.rotation.x = -Math.PI / 2; o.position.set(Math.cos(a) * d, 3.25, Math.sin(a) * d); g.add(o); }
    for (let i = 0; i < 6; i++) { const b = leaf(3.2); b.material = M(0x2e8b3a, .5); const a = r() * 6.28, d = 3 + r() * 9; b.position.set(Math.cos(a) * d, 3.3, Math.sin(a) * d); b.rotation.y = r() * 3; g.add(b); }
    for (let i = 0; i < 4; i++) { const cut = mesh(new THREE.BoxGeometry(33.5, .08, .18), M(0x7a3b12, .9), false); cut.position.y = 3.12; cut.rotation.y = i * Math.PI / 4; g.add(cut); }
    return g;
  }
  function barca() {
    const g = new THREE.Group();
    const sh = new THREE.Shape(); const L = 30, W = 11;
    sh.moveTo(-L, 0); sh.bezierCurveTo(-L * .7, W * 1.05, L * .7, W * 1.05, L, 0); sh.bezierCurveTo(L * .7, -W * 1.05, -L * .7, -W * 1.05, -L, 0);
    const hull = mesh(new THREE.ExtrudeGeometry(sh, { depth: 5, bevelEnabled: true, bevelSize: .8, bevelThickness: .8, bevelSegments: 3, curveSegments: 40 }), M(0x6b3b1c, .6));
    hull.rotation.x = -Math.PI / 2; hull.position.y = .8; g.add(hull);
    const deckS = new THREE.Shape(); const l = L * .9, w = W * .82;
    deckS.moveTo(-l, 0); deckS.bezierCurveTo(-l * .7, w * 1.05, l * .7, w * 1.05, l, 0); deckS.bezierCurveTo(l * .7, -w * 1.05, -l * .7, -w * 1.05, -l, 0);
    const deck = mesh(new THREE.ShapeGeometry(deckS, 40), M(0xb27b45, .7), false); deck.rotation.x = -Math.PI / 2; deck.position.y = 6.65; g.add(deck);
    for (const s of [-1, 1]) { const p = mesh(new THREE.CylinderGeometry(.9, 1.2, 9, 12), M(0x6b3b1c, .6)); p.position.set(s * (L + .2), 6, 0); p.rotation.z = s * -.5; g.add(p); const k = ball(1.3, 0x6b3b1c, 9.2); k.position.x = s * (L + 2.6); g.add(k); }
    const top = 6.7; const rows = [[-6.2, 'hosso'], [-2.2, 'ura'], [1.8, 'hot'], [5.8, 'nig']];
    for (const [z, k] of rows) {
      const n = k === 'nig' ? 7 : 11, span = k === 'nig' ? 30 : 36;
      for (let i = 0; i < n; i++) {
        const x = -span / 2 + i * span / (n - 1);
        if (Math.abs(z) > 5 && Math.abs(x) > 19) continue;
        const p = k === 'nig' ? niguiri() : roll(k); p.position.x = x; p.position.z = z; p.position.y += top; if (k === 'nig') p.rotation.y = .1; g.add(p);
      }
    }
    const s1 = sashimi(); s1.position.set(-22, top, 3); s1.rotation.y = .6; g.add(s1);
    const s2 = sashimi(); s2.position.set(21, top, -2.5); s2.rotation.y = -2.4; g.add(s2);
    const lf = leaf(11); lf.position.set(-21.5, top + .1, -2); lf.rotation.y = .5; g.add(lf);
    const gin = ball(1.6, 0xf4a6a0, top); gin.scale.set(1.3, .6, 1); gin.position.set(22, top, 3.6); g.add(gin);
    const was = ball(1, 0x8bbf3c, top); was.position.set(19.3, top, 4.6); g.add(was);
    return g;
  }
  function teppan() {
    const g = new THREE.Group();
    const base = mesh(new THREE.CylinderGeometry(15, 15, 2.2, 56), M(0x8a5a2f, .7)); base.scale.x = 1.5; base.position.y = 1.1; g.add(base);
    const iron = mesh(new THREE.CylinderGeometry(13.4, 13.4, 1.1, 56), M(0x1c1c1e, .35, .7)); iron.scale.x = 1.5; iron.position.y = 2.75; g.add(iron);
    const r = rnd(21); const y0 = 3.3;
    const beef = tex((c, w) => { c.fillStyle = '#5c2b16'; c.fillRect(0, 0, w, w); for (let i = 0; i < 200; i++) { c.fillStyle = r() > .5 ? '#3a170a' : '#7a3d1f'; c.fillRect(r() * w, r() * w, 4, 4); } }, 64);
    const bm = new THREE.MeshStandardMaterial({ map: beef, roughness: .6 });
    for (let i = 0; i < 24; i++) { const s = 2.1 + r() * .8; const b = mesh(new THREE.BoxGeometry(s, s * .85, s), bm); b.position.set(-1 + (r() - .5) * 18, y0 + s * .42, (r() - .5) * 15); b.rotation.set(r() * .3, r() * 3, r() * .3); g.add(b); }
    for (let i = 0; i < 6; i++) { const br = new THREE.Group(); const st = mesh(new THREE.CylinderGeometry(.35, .45, 1.6, 8), M(0x7fae4e)); st.position.y = .8; br.add(st); for (let j = 0; j < 6; j++) { const f = ball(.75, 0x2f6b26); f.position.set((r() - .5) * 1.4, 1.4 + r() * .5, (r() - .5) * 1.4); br.add(f); } br.position.set(12 + (r() - .5) * 5, y0, (r() - .5) * 14); g.add(br); }
    for (let i = 0; i < 9; i++) { const c = mesh(new THREE.CylinderGeometry(.75, .75, .35, 16), M(0xf08a24, .6)); c.position.set(-15 + (r() - .5) * 4, y0 + .2, (r() - .5) * 12); c.rotation.z = r() * .6; g.add(c); }
    for (let i = 0; i < 10; i++) { const o = mesh(new THREE.TorusGeometry(1, .22, 6, 18), M(0xe9e0c8, .6)); o.rotation.x = -Math.PI / 2 + r() * .3; o.position.set(-12 + (r() - .5) * 8, y0 + .3, (r() - .5) * 12); g.add(o); }
    const prof = [[0, 0], [3.2, 0], [4.8, 1], [5.6, 3.2], [5.8, 4.4], [5.4, 4.4], [5.1, 3.3], [4.3, 1.4], [0, 1.2]].map(p => new THREE.Vector2(p[0], p[1]));
    const bowl = mesh(new THREE.LatheGeometry(prof, 40), new THREE.MeshStandardMaterial({ color: 0x7a1414, roughness: .35, side: THREE.DoubleSide })); bowl.position.set(30, 0, 8); g.add(bowl);
    const soup = mesh(new THREE.CylinderGeometry(5.1, 5.1, .2, 40), M(0xc9a066, .3), false); soup.position.set(30, 3.7, 8); g.add(soup);
    for (let i = 0; i < 8; i++) { const t = mesh(new THREE.BoxGeometry(.7, .5, .7), M(0xf3eee0, .7)); t.position.set(30 + (r() - .5) * 5, 3.9, 8 + (r() - .5) * 5); g.add(t); }
    return g;
  }
  function slate(w, d) { const s = mesh(new THREE.BoxGeometry(w, .8, d), M(0x232326, .95)); s.position.y = .4; return s; }
  function temaki() {
    const g = new THREE.Group(); g.add(slate(28, 17));
    const nori = tex((c, w, h) => { c.fillStyle = '#17241a'; c.fillRect(0, 0, w, h); const r = rnd(4); for (let i = 0; i < 300; i++) { c.fillStyle = r() > .5 ? '#0e1811' : '#26382a'; c.fillRect(r() * w, r() * h, 2 + r() * 6, 1); } }, 128);
    const cone = mesh(new THREE.ConeGeometry(4.4, 14, 36, 1, true), new THREE.MeshStandardMaterial({ map: nori, roughness: .8, side: THREE.DoubleSide }));
    cone.rotation.z = 1.92; cone.position.set(-2, 5.2, 0); g.add(cone);
    const mx = 4.6, my = 7.6; const rice = ball(3.6, 0xf4f0e6); rice.position.set(mx, my - 1.6, 0); rice.scale.set(.6, 1, 1); g.add(rice);
    const r = rnd(8);
    for (let i = 0; i < 9; i++) { const f = mesh(new THREE.BoxGeometry(1.4, 1.1, 1.4), M(0xf07a45, .4)); f.position.set(mx + .6 + r() * 1.2, my - 1 + r() * 3.2, (r() - .5) * 5); f.rotation.set(r(), r(), r()); g.add(f); }
    for (let i = 0; i < 4; i++) { const cc = ball(.9, 0xfffbf2); cc.position.set(mx + 1.2, my - 2 + r() * 3.5, (r() - .5) * 4); g.add(cc); }
    for (let i = 0; i < 14; i++) { const ce = mesh(new THREE.CylinderGeometry(.18, .18, .6, 6), M(0x4caf50, .6)); ce.position.set(mx + 1.6 + r(), my + 1 + r() * 1.5, (r() - .5) * 4); ce.rotation.z = r() * 3; g.add(ce); }
    const dish = mesh(new THREE.CylinderGeometry(3, 2.4, 1.2, 32), M(0xf4f1ea, .3)); dish.position.set(9, 1.4, -4.5); g.add(dish);
    const sh = mesh(new THREE.CylinderGeometry(2.6, 2.6, .1, 32), M(0x2a1006, .1), false); sh.position.set(9, 1.95, -4.5); g.add(sh);
    const gin = ball(1.4, 0xf4a6a0, .8); gin.scale.set(1.4, .6, 1); gin.position.set(9.5, .8, 4.5); g.add(gin);
    return g;
  }
  function hotPlate() {
    const g = new THREE.Group(); g.add(slate(32, 21));
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) { const p = roll(j % 2 ? 'hot' : 'hot', 1.75, 1.6); p.position.x = -11 + i * 4.6; p.position.z = -6.6 + j * 4.4; p.position.y += .8; p.rotation.y = i * .7 + j; g.add(p); }
    const lf = leaf(9); lf.position.set(-13.5, .9, 7.5); lf.rotation.y = .4; g.add(lf);
    return g;
  }
  const BUILD = { pizza, barca, teppan, temaki, hot: hotPlate };

  // mesa de madeira desenhada (fundo padrão)
  function drawTable(cv) {
    const w = cv.width = innerWidth * Math.min(devicePixelRatio, 2), h = cv.height = innerHeight * Math.min(devicePixelRatio, 2);
    const c = cv.getContext('2d'); const r = rnd(9); const pw = w / 5.5;
    for (let i = 0; i < 7; i++) {
      const x = i * pw - pw * .3; const hue = 26 + r() * 6, l = 26 + r() * 8;
      c.fillStyle = `hsl(${hue},45%,${l}%)`; c.fillRect(x, 0, pw, h);
      for (let k = 0; k < 40; k++) { c.strokeStyle = `hsla(${hue},40%,${l - 8 + r() * 14}%,.6)`; c.lineWidth = 1 + r() * 2.5; c.beginPath(); const xx = x + r() * pw; c.moveTo(xx, 0); c.bezierCurveTo(xx + (r() - .5) * 30, h / 3, xx + (r() - .5) * 30, h * .66, xx + (r() - .5) * 20, h); c.stroke(); }
      c.fillStyle = '#0006'; c.fillRect(x + pw - 3, 0, 4, h);
    }
    const gr = c.createRadialGradient(w / 2, h * .55, h * .1, w / 2, h * .55, h * .9); gr.addColorStop(0, '#0000'); gr.addColorStop(1, '#000b'); c.fillStyle = gr; c.fillRect(0, 0, w, h);
    const t = c.createLinearGradient(0, 0, 0, h * .35); t.addColorStop(0, '#000a'); t.addColorStop(1, '#0000'); c.fillStyle = t; c.fillRect(0, 0, w, h * .35);
  }

  function frame() { const vf = cam.fov * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * cam.aspect); const dist = Math.max(45, span0 * .66 / Math.tan(Math.min(vf, hf) / 2)); cam.position.set(0, dist * .8, dist * .6); cam.lookAt(0, 0, 3); }
  function resize() { if (!R) return; const w = innerWidth, h = innerHeight; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); frame(); const tb = document.getElementById('arbg'); if (tb && !tb.classList.contains('hide')) drawTable(tb); }
  function applyScale() { group.scale.setScalar(baseScale * userScale); const s = document.getElementById('arsize'); if (s) s.textContent = Math.abs(userScale - 1) < .04 ? 'tamanho real' : (userScale > 1 ? 'ampliado ' : 'reduzido ') + Math.round(userScale * 100) + '%'; }

  window.openAR = async function (kind, title, sub, realFactor = 1) {
    const L = document.getElementById('layer');
    L.insertAdjacentHTML('beforeend', `<div id="ar"><canvas id="arbg"></canvas><video id="arv" class="hide" playsinline muted autoplay></video><img id="ari" class="hide" alt=""><canvas id="arc"></canvas>
      <div class="load" id="arload">Montando o prato em 3D…</div>
      <div class="ui tp"><div class="ttl"><b></b><span></span></div><button class="close" data-ar="x" aria-label="Fechar">×</button></div>
      <div class="size" id="arsize">tamanho real</div>
      <div class="help" id="arhelp">Arraste para mover · dois dedos para girar e aproximar</div>
      <div class="ui bt"><button class="ab" data-ar="cam">Câmera ao vivo</button><button class="ab" data-ar="foto">Foto da mesa</button><button class="ab dk" data-ar="real">Tamanho real</button><button class="ab dk" data-ar="spin">Girar</button>
      <input type="file" id="arfile" accept="image/*" capture="environment" class="hide"></div></div>`);
    const root = el(); root.querySelector('.ttl b').textContent = title; root.querySelector('.ttl span').textContent = sub;
    drawTable(document.getElementById('arbg'));
    try { await loadThree(); } catch (e) { document.getElementById('arload').textContent = 'Não consegui carregar o 3D.'; return; }
    THREE = window.THREE;
    const cv = document.getElementById('arc');
    R = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true, preserveDrawingBuffer: true });
    R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    
    scene = new THREE.Scene();
    cam = new THREE.PerspectiveCamera(52, 1, 1, 1000);
    scene.add(new THREE.HemisphereLight(0xfff2dd, 0x3b2a1c, 1.05));
    const sun = new THREE.DirectionalLight(0xffffff, .95); sun.position.set(-25, 70, 30); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 200 }); sun.shadow.radius = 4; scene.add(sun);
    ground = mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: .42 }), false); ground.rotation.x = -Math.PI / 2; scene.add(ground);
    group = BUILD[kind](); scene.add(group); if (kind === 'barca') group.rotation.y = -0.75;
    const box = new THREE.Box3().setFromObject(group); const sz = box.getSize(new THREE.Vector3());
    span0 = Math.max(sz.x, sz.z) * realFactor * (kind === 'barca' ? .72 : 1);
    baseScale = realFactor; userScale = 1; applyScale();
    resize(); addEventListener('resize', resize);
    document.getElementById('arload').remove();
    setTimeout(() => { const h = document.getElementById('arhelp'); if (h) h.style.opacity = 0; }, 4200);
    gestures(cv);
    let last = performance.now();
    const loop = (t) => { raf = requestAnimationFrame(loop); const dt = (t - last) / 1000; last = t; if (spin) group.rotation.y += dt * .5; R.render(scene, cam); };
    raf = requestAnimationFrame(loop);
    root.addEventListener('click', onUI);
    document.getElementById('arfile').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; stopCam(); const img = document.getElementById('ari'); img.src = URL.createObjectURL(f); img.classList.remove('hide'); document.getElementById('arbg').classList.add('hide'); document.getElementById('arv').classList.add('hide'); });
  };
  function stopCam() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }
  async function onUI(e) {
    const b = e.target.closest('[data-ar]'); if (!b) return; const a = b.dataset.ar;
    if (a === 'x') closeAR();
    if (a === 'real') { userScale = 1; group.position.set(0, 0, 0); applyScale(); }
    if (a === 'spin') { spin = !spin; b.textContent = spin ? 'Parar' : 'Girar'; }
    if (a === 'foto') document.getElementById('arfile').click();
    if (a === 'cam') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const v = document.getElementById('arv'); v.srcObject = stream; v.classList.remove('hide'); await v.play().catch(() => { });
        document.getElementById('arbg').classList.add('hide'); document.getElementById('ari').classList.add('hide');
      } catch (err) { window.toast && toast('Aqui dentro o navegador bloqueia a câmera ao vivo. Toque em "Foto da mesa" — no sistema da casa a câmera abre direto.'); }
    }
  }
  function closeAR() { cancelAnimationFrame(raf); stopCam(); removeEventListener('resize', resize); const r = el(); if (r) r.remove(); if (R) { R.dispose(); R = null; } spin = false; }
  window.closeAR = closeAR;

  function gestures(cv) {
    const P = new Map(); let start = null; const ray = new THREE.Raycaster(); const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); const v = new THREE.Vector3();
    const hit = (x, y) => { ray.setFromCamera({ x: x / innerWidth * 2 - 1, y: -(y / innerHeight) * 2 + 1 }, cam); return ray.ray.intersectPlane(plane, v) ? v.clone() : null; };
    const snap = () => { const pts = [...P.values()]; if (pts.length === 1) { const h = hit(pts[0].x, pts[0].y); start = { mode: 1, off: h ? group.position.clone().sub(h) : null }; } else if (pts.length >= 2) { const [a, b] = pts; start = { mode: 2, d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), s: userScale, r: group.rotation.y }; } else start = null; };
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); P.set(e.pointerId, { x: e.clientX, y: e.clientY }); snap(); });
    cv.addEventListener('pointermove', e => {
      if (!P.has(e.pointerId)) return; P.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (!start) return;
      const pts = [...P.values()];
      if (start.mode === 1 && pts.length === 1 && start.off) { const h = hit(pts[0].x, pts[0].y); if (h) { const p = h.add(start.off); p.x = Math.max(-60, Math.min(60, p.x)); p.z = Math.max(-70, Math.min(40, p.z)); group.position.set(p.x, 0, p.z); } }
      if (start.mode === 2 && pts.length >= 2) { const [a, b] = pts; const d = Math.hypot(a.x - b.x, a.y - b.y); userScale = Math.max(.4, Math.min(2.5, start.s * d / start.d)); group.rotation.y = start.r - (Math.atan2(b.y - a.y, b.x - a.x) - start.ang); applyScale(); }
    });
    const up = e => { P.delete(e.pointerId); snap(); };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); if (e.shiftKey) { group.rotation.y += e.deltaY * .004; return; } userScale = Math.max(.4, Math.min(2.5, userScale * (e.deltaY < 0 ? 1.06 : .94))); applyScale(); }, { passive: false });
  }
})();
