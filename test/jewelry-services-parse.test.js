// Leitura da planilha antiga de OS no layout de Aquiraz: "Nº OS", "TELEFONE", valores em texto ("R$159,00")
// e serviços como "Foto gravação" e "troca por tam fora do prazo".
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseSheet, moneyNum } from '../src/jewelry-services.js';

test('moneyNum entende número e texto em reais', () => {
  assert.deepEqual(['R$159,00', 'R$ 1.159,90', 219, '143.1', '89,5'].map(moneyNum), [159, 1159.9, 219, 143.1, 89.5]);
  assert.ok(Number.isNaN(moneyNum(''))); assert.ok(Number.isNaN(moneyNum(null)));
});

test('planilha no layout de Aquiraz', async () => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('ORDENS DE SERVIÇO');
  ws.addRow(['   ']);
  ws.addRow(['DATA', 'Nº OS', 'CLIENTE', 'TELEFONE', 'DESCRIÇÃO', 'VALOR', 'SERVIÇO', 'STATUS']);
  ws.addRow([new Date('2025-12-12T00:00:00Z'), 1212, 'mariana', '85992532554', 'anel prata caiu a pedra', 'R$159,00', 'Conserto/quebra', 'Entregue ao cliente']);
  ws.addRow([new Date('2025-12-10T00:00:00Z'), 1215, 'HENRY', '85999015908', 'foto gravação ping banho', 'R$119,00', 'Foto gravação', 'Entregue ao cliente']);
  ws.addRow([new Date('2026-11-26T00:00:00Z'), 1038, 'Vitoria', '88981876493', 'anel soli semi joia', 143.1, 'Banho/revestimento', 'Em loja (retornou)']);
  ws.addRow([new Date('2026-12-04T00:00:00Z'), 1040, 'Jaqueline', '85 9 91930563', 'analise de banho colar', 149, 'Banho/revestimento', 'Recolhido']);
  ws.addRow([new Date('2026-02-20T00:00:00Z'), 1172, 'Laura', '85 8755-2113', 'troca fora do prazo', 638, 'troca por tam fora do prazo', 'Entregue ao cliente']);
  const rows = await parseSheet(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(rows.map(r => [r.number, r.price_cents, r.kind, r.status, r.phone]), [
    ['1212', 15900, 'conserto', 'entregue', '85992532554'],
    ['1215', 11900, 'outro', 'entregue', '85999015908'],
    ['1038', 14310, 'banho', 'pronta', '88981876493'],
    ['1040', 14900, 'banho', 'aguardando', '85991930563'],
    ['1172', 63800, 'outro', 'entregue', '8587552113'],
  ]);
});

test('planilha no layout de Benfica (código do produto, data da compra, peças da mesma OS em linhas separadas)', async () => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('OS CLIENTES');
  ws.addRow(['ORDENS DE SERVIÇO CLIENTE - BENFICA']);
  ws.addRow(['DATA', 'Nº', 'CLIENTE', 'TELEFONE', 'DESCRIÇÃO', 'CÓDIGO', 'DATA COMPRA', 'VALOR', 'SERVIÇO', 'STATUS', 'RETORNO AO CLIENTE']);
  ws.addRow([new Date('2026-08-28T00:00:00Z'), 3948, 'FRANCISCO', 85981043733, 'solitario coração', 1541, new Date('2026-08-07T00:00:00Z'), null, 'BANHO', 'ENTREGUE']);
  ws.addRow([new Date('2026-08-28T00:00:00Z'), 3948, 'FRANCISCO', 85981043733, 'anel regulável ramos', 2238, new Date('2026-08-05T00:00:00Z'), null, 'BANHO', 'ENTREGUE']);
  ws.addRow([new Date('2026-10-08T00:00:00Z'), 3583, 'Marilia', 85999959366, 'Conjunto prata', null, null, null, 'LIMPEZA', 'ENTREGUE']);
  ws.addRow([new Date('2026-12-02T00:00:00Z'), 3010, 'Michelle', 85991007949, 'Colar semijoia letra M', 3739, new Date('2026-11-19T00:00:00Z'), 149, 'BANHO', null]);
  const rows = await parseSheet(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(rows.map(r => [r.number, r.product_code, r.purchased_on, r.price_cents, r.kind, r.status, r.received_on]), [
    ['3948', '1541', '2026-08-07', 0, 'banho', 'entregue', '2026-08-28'],
    ['3948', '2238', '2026-08-05', 0, 'banho', 'entregue', '2026-08-28'],
    ['3583', '', null, 0, 'limpeza', 'entregue', '2026-10-08'],
    ['3010', '3739', '2026-11-19', 14900, 'banho', 'aguardando', '2026-12-02'],
  ]);
});

test('planilha no layout de Cascavel (abas por mês, não autorizada, OS da loja, ano errado, valor "?")', async () => {
  const wb = new ExcelJS.Workbook();
  const head = ['DATA', 'Nº OS', 'CLIENTE', 'FONE', 'DESCRIÇÃO', 'VALOR', 'SERVIÇO', 'STATUS'];
  const m = wb.addWorksheet('Março 26'); m.addRow(['ORDENS DE SERVIÇO']); m.addRow(head);
  m.addRow([new Date('2026-03-05T00:00:00Z'), 0, 'loja', '-', 'conj semijoia', 179, 'BANHO', 'EM LOJA - RETORNOU']);
  m.addRow([new Date('2026-03-19T00:00:00Z'), 3748, 'Lidia', 86986220106, 'escapulário aço', '?', 'CONSERTO', 'ENTREGUE AO CLIENTE']);
  m.addRow([new Date('2026-03-21T00:00:00Z'), 3749, 'Rafaela', 85992697807, 'aliança tung 848', 299, 'BANHO', 'N AUTORIZADO']);
  const o = wb.addWorksheet('Outubro 26'); o.addRow(['ORDENS DE SERVIÇO']); o.addRow(head);
  o.addRow([new Date('2025-10-05T00:00:00Z'), 3794, 'Vastilia', null, 'Conjunto semijoia', 219, 'BANHO', 'ENTREGUE AO CLIENTE']);
  o.addRow([new Date('2026-07-01T00:00:00Z'), 'loja', 'loja', '-', 'brinco prata', "159,00'", 'CONSERTO', 'AGUARDANDO']);
  const rows = await parseSheet(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(rows.map(r => [r.number, r.status, r.received_on, r.price_cents, r.phone]), [
    ['S/N', 'pronta', '2026-03-05', 17900, ''],
    ['3748', 'entregue', '2026-03-19', 0, '86986220106'],
    ['3749', 'cancelada', '2026-03-21', 29900, '85992697807'],
    ['3794', 'entregue', '2026-10-05', 21900, ''],
    ['S/N', 'aguardando', '2026-07-01', 15900, ''],
  ]);
  assert.match(rows[1].note, /valor não informado/);
  assert.equal(rows[2].cancel_reason, 'Não autorizado pela cliente'); assert.ok(rows[2].canceled_ts); assert.equal(rows[2].ready_ts, null); assert.equal(rows[2].delivered_ts, null);
  assert.match(rows[3].note, /ano corrigido.*2025/);
});
