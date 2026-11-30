import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cnpjOk, classify, lineDiscount, lookupCnpj, parseRules } from '../src/wholesale.js';

// Tabela gravada pela migração 110 para a Audace (lida do próprio SQL, para o teste seguir o que vai para o banco).
const sql = readFileSync(new URL('../sql/110_wholesale_discount.sql', import.meta.url), 'utf8');
const RULES = parseRules(JSON.parse(sql.match(/wholesale_rules = '(\[[\s\S]*?\])'::jsonb/)[1]));

test('CNPJ: dígitos verificadores', () => {
  assert.equal(cnpjOk('19.131.243/0001-97'), true);
  assert.equal(cnpjOk('11222333000181'), true);
  assert.equal(cnpjOk('11222333000182'), false);
  assert.equal(cnpjOk('11111111111111'), false);
  assert.equal(cnpjOk('1122233300018'), false);
});

test('categorias da Audace pelo nome da peça (tabela do quiosque)', () => {
  assert.ok(RULES, 'regras válidas');
  const cat = (name, family) => { const r = classify(RULES, { name, family }); return r.label + ' ' + r.percent; };
  assert.equal(cat('ARGOLA AÇO CRAVEJADA G', 'BRINCOS'), 'Aço 20');
  assert.equal(cat('PULSEIRA INOX MALHA', 'PULSEIRA'), 'Aço 20');
  assert.equal(cat('BRINCO PRATA MÃO DE FÁTIMA', 'BRINCOS'), 'Prata 10');
  assert.equal(cat('ANEL PRATA 925 SOLITÁRIO', 'ANEIS'), 'Prata 10');
  assert.equal(cat('ANEL TUNGSTÊNIO BANHO OURO VARIADOS', 'ANEIS'), 'Tungstênio 10');
  assert.equal(cat('PAR DE ALIANÇAS 4MM', 'ALIANÇA'), 'Alianças 10');
  assert.equal(cat('ALIANÇA AÇO RETA', 'ANEIS'), 'Alianças 10');
  assert.equal(cat('RELOGIO CHELSEA GOLD 32MM SG', 'GERAL'), 'Relógios 5');
  assert.equal(cat('PULSEIRA RÓDIO BANHO DE OURO GRAVATINHA', 'PULSEIRA'), 'Semijoias 20');
  assert.equal(cat('COLAR PONTO DE LUZ', 'COLAR'), 'Semijoias 20');
  assert.equal(cat('VALE COMPRA', null), 'Vale-compra 0');
  // "AÇO" só como palavra: "PEDAÇO", "MAÇO" não são aço.
  assert.equal(cat('COLAR PEDAÇO DE MAR', 'COLAR'), 'Semijoias 20');
  assert.equal(lineDiscount(classify(RULES, { name: 'BRINCO PRATA' }), 5990), 599);
  assert.equal(lineDiscount(classify(RULES, { name: 'RELOGIO X' }), 19999), 999);
});

const res = (status, body) => ({ status, json: async () => body });

test('consulta: BrasilAPI, cai para CNPJ.ws e ReceitaWS quando a anterior está fora do ar', async () => {
  const calls = [];
  const ok = await lookupCnpj('11222333000181', async url => { calls.push(url); return res(200, { cnpj: '11222333000181', razao_social: 'JOIAS LOJISTA LTDA', nome_fantasia: 'BRILHO', descricao_situacao_cadastral: 'ATIVA', municipio: 'FORTALEZA', uf: 'CE' }); });
  assert.deepEqual([ok.found, ok.active, ok.name, ok.source, calls.length], [true, true, 'JOIAS LOJISTA LTDA', 'brasilapi', 1]);

  const down = await lookupCnpj('11222333000181', async url => {
    if (url.includes('brasilapi')) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    if (url.includes('cnpj.ws')) return res(429, {});
    return res(200, { status: 'OK', nome: 'EMPRESA BAIXADA ME', situacao: 'BAIXADA', municipio: 'SOBRAL', uf: 'CE' });
  });
  assert.deepEqual([down.found, down.active, down.status, down.source], [true, false, 'BAIXADA', 'receitaws']);

  const missing = await lookupCnpj('11222333000181', async () => res(404, { message: 'CNPJ 11222333000181 não encontrado.' }));
  assert.equal(missing.found, false);

  await assert.rejects(lookupCnpj('11222333000181', async () => res(503, {})), /fora do ar/);
});
