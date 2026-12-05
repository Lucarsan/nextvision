import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { interpretSlim } from '../src/tef.js';

// Carrega public/tef-client.js com um AutoTEF Slim de mentira (fetch) para reproduzir o que aconteceu
// em Maracanaú e Aquiraz (04/12/2026): G999 logo depois de um tempo esgotado.
const SRC = readFileSync(new URL('../public/tef-client.js', import.meta.url), 'utf8');

function setup(script) {
  const calls = [];
  const fetch = async (url, opt) => {
    const path = url.replace('http://127.0.0.1:8000', '');
    calls.push(path);
    const step = script(path, calls.filter(c => c === path).length);
    return { status: step[0], text: async () => JSON.stringify(step[1] || {}) };
  };
  const store = {};
  const ctx = { window: {}, fetch, AbortController, setTimeout, clearTimeout, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } } };
  vm.runInNewContext(SRC, ctx);
  const txs = [];
  const api = async (path, method, body) => {
    if (path === '/store/tef/transactions') { const t = { id: 't' + (txs.length + 1) }; txs.push(t); return t; }
    const m = path.match(/transactions\/(t\d+)\/result/);
    if (m) return { id: m[1], ...interpretSlim(body.kind, body.http, body.body) };
    throw Error('rota inesperada ' + path);
  };
  const tef = ctx.window.FpTef({ mode: 'production', stone_code: '137491539', partner_name: 'FICOUPRONTO 1.0', delays: { settle: 30, settleOk: 5, retry: 10, quickFail: 5000, afterActivate: 5 } }, api);
  return { tef, calls, txs };
}
const ACT = [200, { stoneCode: '137491539', serialNumber: '242716927011379338133077', connectionName: 'COM3' }];
const N012 = [400, { responseCode: 'N012', responseReason: 'The maximum time stipulated for the operation has expired', messageDisplay: '' }];
const G999 = [400, { responseCode: 'G999', responseReason: 'Undefined Error.', messageDisplay: '' }];
const OK = [200, { receipt: { acquirerTransactionKey: '999', authorisationCode: 'ABC123', brandName: 'VISA CREDITO', messageDisplay: 'Aprovado' } }];

test('healthcheck com G999 depois do tempo esgotado: espera, tenta de novo e cobra (sem erro na tela)', async () => {
  let hc = 0;
  const { tef, txs } = setup((path, n) => {
    if (path === '/api/Healthcheck') { hc++; return hc === 1 ? [400, { responseCode: 'G002' }] : hc <= 3 ? G999 : [200, {}]; }
    if (path === '/api/Activate') return ACT;
    if (path === '/api/Pay') return n === 1 ? N012 : OK;
  });
  const first = await tef.payCard('credit', 17900, 3);
  assert.equal(first.status, 'error'); assert.match(first.message, /Tempo esgotado/);
  const steps = [];
  const second = await tef.payCard('credit', 17900, 3, s => steps.push(s));
  assert.equal(second.status, 'approved');
  assert.ok(steps.some(s => /voltar à tela inicial|voltando da tentativa/.test(s)));
  assert.equal(txs.length, 2);
});

test('Healthcheck segue com erro mesmo depois de ativar: não cobra e avisa (Aquiraz, 05/12/2026)', async () => {
  let acts = 0;
  const { tef, txs, calls } = setup(path => {
    if (path === '/api/Healthcheck') return [400, { responseCode: 'N404' }];
    if (path === '/api/Activate') { acts++; return ACT; }
    if (path === '/api/Pay') return OK;
  });
  await assert.rejects(tef.payCard('debit', 900, 1), /não está enxergando o pinpad \(N404\)\. Nada foi cobrado/);
  assert.equal(txs.length, 0); assert.equal(calls.filter(c => c === '/api/Pay').length, 0);
  assert.ok(acts >= 1);
});

test('G999 persistente e ativação falha: mensagem clara, nada cobrado', async () => {
  const { tef, txs } = setup(path => {
    if (path === '/api/Healthcheck') return G999;
    if (path === '/api/Activate') return [400, { responseCode: 'N404' }];
  });
  await assert.rejects(tef.payCard('credit', 17900, 3), /Pinpad não encontrado em nenhuma porta/);
  assert.equal(txs.length, 0);
});

test('Pay devolve G999 na hora: o caixa tenta de novo sozinho uma vez', async () => {
  let hc = 0;
  const { tef, txs, calls } = setup((path, n) => {
    if (path === '/api/Healthcheck') { hc++; return hc === 1 ? [400, { responseCode: 'G002' }] : [200, {}]; }
    if (path === '/api/Activate') return ACT;
    if (path === '/api/Pay') return n === 1 ? G999 : OK;
  });
  const r = await tef.payCard('credit', 17900, 3);
  assert.equal(r.status, 'approved');
  assert.equal(calls.filter(c => c === '/api/Pay').length, 2);
  assert.equal(txs.length, 2);
});

test('Pay com G999 duas vezes: só uma nova tentativa automática, depois mostra o erro', async () => {
  const { tef, calls } = setup(path => {
    if (path === '/api/Healthcheck') return [200, {}];
    if (path === '/api/Activate') return ACT;
    if (path === '/api/Pay') return G999;
  });
  await tef.initialize();
  const r = await tef.payCard('credit', 17900, 3);
  assert.equal(r.status, 'error'); assert.match(r.message, /Espere 10 segundos/);
  assert.equal(calls.filter(c => c === '/api/Pay').length, 2);
});

test('tempo esgotado (N012) não é repetido sozinho', async () => {
  const { tef, calls } = setup(path => {
    if (path === '/api/Healthcheck') return [200, {}];
    if (path === '/api/Activate') return ACT;
    if (path === '/api/Pay') return N012;
  });
  await tef.initialize();
  const r = await tef.payCard('credit', 17900, 3);
  assert.equal(r.error_code, 'N012');
  assert.equal(calls.filter(c => c === '/api/Pay').length, 1);
});

// Maracanaú, 05/12/2026: pinpad caiu (tela da Ingenico); tiraram e recolocaram o cabo. A vigia do caixa refaz a
// ativação (logon + carga de tabelas) sozinha quando ele volta, sem ninguém tocar em "Inicializar pinpad".
test('vigia: pinpad desconectado e reconectado → carga de tabelas automática', async () => {
  let phase = 'up', acts = 0;
  const { tef } = setup(path => {
    if (path === '/api/Healthcheck') return phase === 'up' ? [200, {}] : [400, { responseCode: 'N404' }];
    if (path === '/api/Activate') { acts++; return phase === 'up' ? ACT : [400, { responseCode: 'N404' }]; }
    if (path === '/api/Pay') return OK;
  });
  const seen = [];
  const stop = tef.watch(st => seen.push(st.status + (st.recovered ? '+' : '')), { every: 20, retryEvery: 20 });
  try {
  const until = async f => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 10)); assert.ok(f(), seen.join(',')); };
  await until(() => tef.state.status === 'ok');
  assert.equal(acts, 1, 'ativa ao abrir o caixa');
  phase = 'down';
  // Cobrança falha com o pinpad fora (N404): a vigia passa a reconectar.
  await tef.payCard('credit', 1000, 1).catch(() => {});
  await until(() => tef.state.status === 'off');
  phase = 'up';
  await until(() => tef.state.status === 'ok');
  assert.ok(seen.includes('ok+'), 'avisou que reconectou sozinho: ' + seen.join(','));
  const r = await tef.payCard('credit', 1000, 1);
  assert.equal(r.status, 'approved');
  } finally { stop(); }
});

test('vigia não roda no meio de uma cobrança', async () => {
  let inPay = false, hcDuringPay = 0;
  const { tef } = setup(path => {
    if (path === '/api/Healthcheck') { if (inPay) hcDuringPay++; return [200, {}]; }
    if (path === '/api/Activate') return ACT;
    if (path === '/api/Pay') return OK;
  });
  await tef.ready();
  const stop = tef.watch(() => {}, { every: 5, retryEvery: 5 });
  inPay = true; const p = tef.payCard('credit', 1000, 1); await p; inPay = false;
  stop();
  // A própria cobrança faz 1 healthcheck (ready); a vigia não pode somar outros nesse meio-tempo.
  assert.ok(hcDuringPay <= 1, 'healthchecks durante a cobrança: ' + hcDuringPay);
});

// Aquiraz, 05/12/2026: G999 na cobrança NÃO pode levar a uma nova ativação seguida de cobrança (o G999 se repetia).
test('G999 na cobrança: espera e tenta de novo sem reativar o pinpad', async () => {
  let acts = 0, lastAct = 0, payAfterAct = [];
  const { tef, calls } = setup((path, n) => {
    if (path === '/api/Healthcheck') return [200, {}];
    if (path === '/api/Activate') { acts++; lastAct = Date.now(); return ACT; }
    if (path === '/api/Pay') { payAfterAct.push(Date.now() - lastAct); return n === 1 ? G999 : OK; }
  });
  const steps = [];
  const r = await tef.payCard('debit', 900, 1, t => steps.push(t));
  assert.equal(r.status, 'approved');
  assert.equal(acts, 1, 'ativou só uma vez');
  assert.ok(steps.includes('Pinpad ativado. Conferindo a conexão…'), 'a 1ª cobrança esperou o pinpad depois da ativação: ' + steps.join(' | '));
  assert.equal(calls.filter(c => c === '/api/Pay').length, 2);
  // Próxima venda: sem nova ativação.
  await tef.payCard('debit', 900, 1);
  assert.equal(acts, 1);
});
