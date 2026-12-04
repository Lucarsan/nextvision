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
  const tef = ctx.window.FpTef({ mode: 'production', stone_code: '137491539', partner_name: 'FICOUPRONTO 1.0', delays: { settle: 30, settleOk: 5, retry: 10, quickFail: 5000 } }, api);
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

test('G999 persistente no healthcheck: ativa de novo (procura a porta) antes de desistir', async () => {
  let acts = 0;
  const { tef } = setup(path => {
    if (path === '/api/Healthcheck') return G999;
    if (path === '/api/Activate') { acts++; return ACT; }
    if (path === '/api/Pay') return OK;
  });
  await tef.ready();
  assert.equal(acts, 1);
});

test('G999 persistente e ativação falha: mensagem clara, nada cobrado', async () => {
  const { tef, txs } = setup(path => {
    if (path === '/api/Healthcheck') return G999;
    if (path === '/api/Activate') return [400, { responseCode: 'N404' }];
  });
  await assert.rejects(tef.payCard('credit', 17900, 3), /G999\). Nada foi cobrado\. Tire e recoloque o cabo USB/);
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
