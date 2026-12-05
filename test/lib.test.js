import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { html, raw } from '../src/app/http/html.js';
import { formatDateTimeBR, parseLocalDateTime, toIsoWithOffset, toLocalInputValue } from '../src/app/lib/dates.js';
import { CODE_ALPHABET, newId, randomCode } from '../src/app/lib/ids.js';
import { centsToInput, formatBRL, parsePriceToCents } from '../src/app/lib/money.js';
import { hashPassword, verifyPassword } from '../src/app/lib/password.js';
import { isValidEmail } from '../src/app/lib/validation.js';

describe('F01 utilitários', () => {
  test('html escapa interpolações e respeita raw/html aninhado', () => {
    const name = '<script>alert("x")</script>';
    const out = html`<p>${name}</p>${raw('<b>ok</b>')}${html`<i>${'&'}</i>`}${['a', '<'].map((x) => html`<li>${x}</li>`)}`;
    assert.equal(
      String(out),
      '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p><b>ok</b><i>&amp;</i><li>a</li><li>&lt;</li>',
    );
  });

  test('preço em reais vira centavos', () => {
    assert.equal(parsePriceToCents('100'), 10000);
    assert.equal(parsePriceToCents('150,00'), 15000);
    assert.equal(parsePriceToCents('150.5'), 15050);
    assert.equal(parsePriceToCents('R$ 1.500,99'), 150099);
    assert.equal(parsePriceToCents('1.500'), 150000);
    assert.equal(parsePriceToCents('0,01'), 1);
    assert.equal(parsePriceToCents('abc'), null);
    assert.equal(parsePriceToCents('-5'), null);
    assert.equal(parsePriceToCents('1,234'), null);
    assert.equal(parsePriceToCents(''), null);
  });

  test('formatação em reais', () => {
    assert.equal(formatBRL(35000), 'R$ 350,00');
    assert.equal(formatBRL(0), 'R$ 0,00');
    assert.equal(formatBRL(123456789), 'R$ 1.234.567,89');
    assert.equal(centsToInput(150050), '1500,50');
  });

  test('datas no fuso fixo -03:00', () => {
    const d = parseLocalDateTime('2027-01-05T21:00');
    assert.equal(d.toISOString(), '2027-01-06T00:00:00.000Z');
    assert.equal(toIsoWithOffset(d), '2027-01-05T21:00:00-03:00');
    assert.equal(toLocalInputValue(d), '2027-01-05T21:00');
    assert.equal(formatDateTimeBR(d), '05/01/2027 21:00');
    assert.equal(parseLocalDateTime('2027-02-30T10:00'), null);
    assert.equal(parseLocalDateTime('ontem'), null);
    assert.equal(parseLocalDateTime('2027-01-05T21:00:00Z').toISOString(), '2027-01-05T21:00:00.000Z');
  });

  test('ids com prefixo e códigos no alfabeto sem ambíguos', () => {
    assert.match(newId('evt'), /^evt_[0-9a-z]{12}$/);
    for (let i = 0; i < 200; i += 1) {
      const code = randomCode();
      assert.equal(code.length, 8);
      for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch));
    }
    assert.ok(!CODE_ALPHABET.includes('Z'));
  });

  test('senha com scrypt', async () => {
    const stored = await hashPassword('segredo1');
    assert.match(stored, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    assert.equal(await verifyPassword('segredo1', stored), true);
    assert.equal(await verifyPassword('errado', stored), false);
    assert.equal(await verifyPassword('x', 'lixo'), false);
  });

  test('validação de e-mail', () => {
    assert.ok(isValidEmail('ana@example.com'));
    assert.ok(!isValidEmail('ana@'));
    assert.ok(!isValidEmail('ana example.com'));
    assert.ok(!isValidEmail(123));
  });
});
