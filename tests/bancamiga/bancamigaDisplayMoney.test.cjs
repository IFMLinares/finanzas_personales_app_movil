const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('../binance/binance-harness.cjs');

const load = () => loader({})('utils/bancamigaDisplayMoney.ts');

test('VES is displayed as Bs while every other currency keeps its own label', () => {
  const { bancamigaCurrencyLabel } = load();
  assert.equal(bancamigaCurrencyLabel('VES'), 'Bs');
  assert.equal(bancamigaCurrencyLabel('ves'), 'Bs');
  assert.equal(bancamigaCurrencyLabel('USD'), 'USD');
  assert.equal(bancamigaCurrencyLabel(''), '');
  assert.equal(bancamigaCurrencyLabel(null), '');
});

test('amounts always show exactly two decimals with dot grouping and comma decimals', () => {
  const { formatBancamigaAmount } = load();
  assert.equal(formatBancamigaAmount('10000'), '10.000,00');
  assert.equal(formatBancamigaAmount('10000.00'), '10.000,00');
  assert.equal(formatBancamigaAmount('10000.5'), '10.000,50');
  assert.equal(formatBancamigaAmount('1234.5600'), '1.234,56');
  assert.equal(formatBancamigaAmount('25.50'), '25,50');
  assert.equal(formatBancamigaAmount('123'), '123,00');
  assert.equal(formatBancamigaAmount('1232'), '1.232,00');
  assert.equal(formatBancamigaAmount('0'), '0,00');
  assert.equal(formatBancamigaAmount('0.00'), '0,00');
  assert.equal(formatBancamigaAmount('0001234.5600'), '1.234,56');
  assert.equal(formatBancamigaAmount('999'), '999,00');
  assert.equal(formatBancamigaAmount('1000'), '1.000,00');
});

test('rounding and signs stay deterministic without floating point', () => {
  const { formatBancamigaAmount } = load();
  assert.equal(formatBancamigaAmount('0.005'), '0,01');
  assert.equal(formatBancamigaAmount('0.004'), '0,00');
  assert.equal(formatBancamigaAmount('1.2399'), '1,24');
  assert.equal(formatBancamigaAmount('-1.005'), '-1,01');
  assert.equal(formatBancamigaAmount('-0.004'), '0,00');
  assert.equal(formatBancamigaAmount('-1234.5600'), '-1.234,56');
  assert.equal(formatBancamigaAmount('9007199254740993.03'), '9.007.199.254.740.993,03');
});

test('unparsable values never pretend to be money', () => {
  const { formatBancamigaAmount } = load();
  for (const value of ['', ' ', 'abc', '1,00', '1e3', '--1', '+1.00', '.5', '1.', null, undefined, 12, {}]) {
    assert.equal(formatBancamigaAmount(value), null, `unexpected format for ${JSON.stringify(value)}`);
  }
});

test('money and balance labels append the display currency, never the wire code', () => {
  const { formatBancamigaMoney, formatBancamigaBalance } = load();
  assert.equal(formatBancamigaMoney('10000.00', 'VES'), '10.000,00 Bs');
  assert.equal(formatBancamigaMoney('1234.5600', 'VES'), '1.234,56 Bs');
  assert.equal(formatBancamigaMoney('25.50', 'USD'), '25,50 USD');
  assert.equal(formatBancamigaMoney('25.50', ''), '25,50');
  assert.equal(formatBancamigaMoney('no-es-numero', 'VES'), null);
  assert.equal(formatBancamigaBalance('10000.00', 'VES'), 'Saldo: 10.000,00 Bs');
  assert.equal(formatBancamigaBalance('1025.50', 'USD'), 'Saldo: 1.025,50 USD');
  assert.equal(formatBancamigaBalance('x', 'VES'), null);
});

test('a negative saldo renders with its sign and the same grouping and currency conventions', () => {
  const { formatBancamigaAmount, formatBancamigaMoney, formatBancamigaBalance } = load();
  assert.equal(formatBancamigaAmount('-12.34'), '-12,34');
  assert.equal(formatBancamigaAmount('-1234.5600'), '-1.234,56', 'transport precision is preserved with the sign');
  assert.equal(formatBancamigaAmount('-0.50'), '-0,50');
  assert.equal(formatBancamigaMoney('-1234.5600', 'VES'), '-1.234,56 Bs');
  assert.equal(formatBancamigaBalance('-1234.5600', 'VES'), 'Saldo: -1.234,56 Bs');
});
