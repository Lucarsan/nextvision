import test from 'node:test';
import assert from 'node:assert/strict';
import { saleWarranties } from '../src/warranty-rules.js';

// Regras da Audace (04/12/2026).
const AUDACE = [
  { label: 'Defeito de fabricação', days: 30 },
  { label: 'Cor do banho', days: 365 },
  { group: 'Relógios', match: '^RELOGIO\\b', rules: [{ label: 'Defeito de fabricação', days: 30 }, { label: 'Mecanismo', months: 6 }] },
  { group: 'Aliança de tungstênio', match: '\\bALIANCA\\b.*\\bTUNGST.*\\b(BANHO|DOURAD|BLACK|PRETO)', rules: [{ label: 'Defeito de fabricação', days: 30 }, { label: 'Cor do banho', months: 6 }] },
];
const w = (names, day = '2026-12-04') => saleWarranties(AUDACE, names.map(name => ({ name })), day).map(x => x.label + ' ' + x.until);

test('peça comum: 30 dias e 12 meses, como antes', () => {
  assert.deepEqual(w(['BRINCO ARGOLA BANHO DE OURO']), ['Defeito de fabricação 2027-01-03', 'Cor do banho 2027-12-04']);
});

test('relógio: 6 meses no mecanismo (pulseira "de relógio" não é relógio)', () => {
  assert.deepEqual(w(['RELOGIO CHELSEA GOLD 32MM SG']), ['Relógios · Defeito de fabricação 2027-01-03', 'Relógios · Mecanismo 2027-06-04']);
  assert.deepEqual(w(['PULSEIRA AÇO GOMOS RELOGIO BANHO DE OURO']), ['Defeito de fabricação 2027-01-03', 'Cor do banho 2027-12-04']);
});

test('aliança de tungstênio com banho de ouro ou black: 6 meses na cor; sem banho segue 12 meses', () => {
  for (const n of ['ALIANÇA TUNGSTENIO BANHO DE OURO 8MM', 'ALIANÇA TUNGSTENIO BLACK 6MM', 'AI1068 - ALIANCA IMP. TUNGSTENIO DOURADO 5 MM - TAM: 14', 'ALIANÇA TUNGST. BANHO DE OURO LATERAL RECART. 4 mm'])
    assert.deepEqual(w([n]), ['Aliança de tungstênio · Defeito de fabricação 2027-01-03', 'Aliança de tungstênio · Cor do banho 2027-06-04'], n);
  assert.deepEqual(w(['ALIANÇA TUNGSTENIO']), ['Defeito de fabricação 2027-01-03', 'Cor do banho 2027-12-04']);
  assert.deepEqual(w(['ANEL TUNGSTÊNIO REVEST BLACK']), ['Defeito de fabricação 2027-01-03', 'Cor do banho 2027-12-04'], 'anel não é aliança');
});

test('venda com relógio e brinco: cada prazo com o nome do grupo', () => {
  assert.deepEqual(w(['RELOGIO HUDSON FULL BLACK SG', 'BRINCO PRATA 925']), [
    'Relógios · Defeito de fabricação 2027-01-03', 'Relógios · Mecanismo 2027-06-04',
    'Demais peças · Defeito de fabricação 2027-01-03', 'Demais peças · Cor do banho 2027-12-04']);
});

test('6 meses a partir do dia 31 cai no último dia do mês; lista antiga (só dias) continua igual', () => {
  assert.equal(w(['RELOGIO X'], '2026-08-31')[1], 'Relógios · Mecanismo 2027-02-28');
  assert.deepEqual(saleWarranties([{ label: 'Defeito de fabricação', days: 30 }, { label: 'Cor do banho', days: 365 }], [{ name: 'RELOGIO X' }], '2026-12-04').map(x => x.until), ['2027-01-03', '2027-12-04']);
  assert.equal(saleWarranties(null, [{ name: 'x' }], '2026-12-04').length, 0);
});
