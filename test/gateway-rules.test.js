import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decide, pickDelayMs } from '../src/gateway/rules.js';

const CASES = [
  ['4000000000000001', 'approved', 2000, 5000],
  ['4000000000000002', 'declined', 2000, 5000],
  ['4000000000000003', 'approved', 30000, 40000],
  ['4000000000000004', 'declined', 30000, 40000],
  ['4000000000009999', 'declined', 2000, 5000],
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
    assert.equal(pickDelayMs(rule, 0.001, () => 0), 30);
    assert.equal(pickDelayMs(rule, 0.001, () => 1), 40);
    assert.equal(pickDelayMs(rule, undefined, () => 0), 30000);
    const random = pickDelayMs(rule);
    assert.ok(random >= 30000 && random <= 40000);
  });

  test('decide devolve cópia (não expõe a tabela interna)', () => {
    const a = decide('4000000000000001');
    a.result = 'declined';
    assert.equal(decide('4000000000000001').result, 'approved');
  });
});
