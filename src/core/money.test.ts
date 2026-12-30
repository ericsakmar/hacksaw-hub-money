import { expect, test } from 'vitest'
import { formatCents, parseCents } from './money.ts'

test.each([
  ['2543.17', 254317],
  ['-6.75', -675],
  ['+1000.00', 100000],
  ['-.5', -50],
  ['12', 1200],
  ['12.', 1200],
  ['0.29', 29],
  ['10,254.10', 1025410],
  ['1,234', 123400],
  ['100,50', 10050],
  ['12.5000', 1250],
  ['$1,234.56', 123456],
  ['-$5', -500],
  ['-0.00', 0],
])('parses %s', (input, cents) => expect(parseCents(input)).toBe(cents))

test.each(['', '-', '.', 'abc', '1.234', '1,23,456', '1e5', '1.2.3', '99999999999999999'])('rejects %j', (input) =>
  expect(parseCents(input)).toBeNull(),
)

test('formats', () => expect(formatCents(-51240)).toBe('-$512.40'))
