import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decide, pickDelayMs } from '../src/gateway/rules.js';

const CASES = [
  ['4000000000000001', 'approved', 2000, 4500],
  ['4000000000000002', 'declined', 2000, 4500],
  ['4000000000000003', 'approved', 31000, 39000],
  ['4000000000000004', 'declined', 31000, 39000],
  ['4000000000009999', 'declined', 2000, 4500],
];

describe('F03 regras do gateway (CA-F03-01)', () => {
  for (const [card, result, minMs, maxMs] of CASES) {
    test(`final ${card.slice(-4)} → ${result} entre ${minMs} e ${maxMs} ms`, () => {
      const rule = decide(card);
      assert.deepEqual(rule, { result, minMs, maxMs });
      assert.equal(pickDelayMs(rule, 1, () => 0), minMs);
      assert.equal(pickDelayMs(rule, 1, () => 1), maxMs);
      const middle = pickDelayMs(rule, 1, () => 0.5);
      assert.ok(middle > minMs && middle < maxMs);
    });
  }

  test('escala multiplica o atraso; padrão é 1', () => {
    const rule = decide('4000000000000003');
    assert.ok(Math.abs(pickDelayMs(rule, 0.001, () => 0) - 31) < 1e-9);
    assert.ok(Math.abs(pickDelayMs(rule, 0.001, () => 1) - 39) < 1e-9);
    assert.equal(pickDelayMs(rule, undefined, () => 0), 31000);
    const random = pickDelayMs(rule);
    assert.ok(random >= 31000 && random <= 39000);
  });

  test('janelas ficam dentro das faixas do brief com folga para a latência', () => {
    for (const [card] of CASES) {
      const { minMs, maxMs } = decide(card);
      const slow = minMs >= 30000;
      const [briefMin, briefMax] = slow ? [30000, 40000] : [2000, 5000];
      assert.ok(minMs >= briefMin, `final ${card.slice(-4)}: mínimo ${minMs} abaixo de ${briefMin}`);
      assert.ok(maxMs <= briefMax - 500, `final ${card.slice(-4)}: máximo ${maxMs} sem folga até ${briefMax}`);
      if (slow) assert.ok(minMs >= briefMin + 1000, 'compra lenta continua pendente antes de 30 s, com folga');
    }
  });

  test('decide devolve cópia (não expõe a tabela interna)', () => {
    const a = decide('4000000000000001');
    a.result = 'declined';
    assert.equal(decide('4000000000000001').result, 'approved');
  });
});
