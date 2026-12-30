import { expect, test } from 'vitest'
import { friendlyName, merchantMatcher, normalizeName, suggestPattern } from './merchants.ts'

test.each([
  ['CORNER COFFEE #123 SEATTLE WA', 'CORNER COFFEE'],
  ['SQ *CORNER COFFEE', 'CORNER COFFEE'],
  ['TST* Noodle House - Main St', 'NOODLE HOUSE MAIN ST'],
  ['POS PURCHASE 12/26 GREEN BASKET MKT 0042', 'GREEN BASKET MKT'],
  ['DEBIT CARD PURCHASE JOE\'S DINER PORTLAND OR', 'JOES DINER PORTLAND'],
  ['EXMPL MKTP US*2K4AB19Z3', 'EXMPL MKTP US'],
  ['PRETEND INTERNET CO', 'PRETEND INTERNET CO'],
  ['7-SAMPLE 33321', 'SAMPLE'],
  ['CITY POWER & LIGHT', 'CITY POWER & LIGHT'],
  ['CHECK 1042', 'CHECK 1042'],
  ['12345', '12345'],
  ['CAFÉ EXEMPLE 9', 'CAFÉ EXEMPLE'],
])('suggests a pattern for %s', (raw, pattern) => {
  expect(suggestPattern(raw)).toBe(pattern)
  // Whatever is suggested has to match the name it came from
  expect(merchantMatcher([{ pattern, merchantId: 1 }])(raw)).toBe(1)
})

test('matches whole words, and the longest pattern wins', () => {
  const match = merchantMatcher([
    { pattern: 'SHELL', merchantId: 1 },
    { pattern: 'TACO SHELL', merchantId: 2 },
  ])
  expect(match('Shell #55')).toBe(1)
  expect(match('THE TACO-SHELL 9')).toBe(2)
  expect(match('SHELLFISH SHACK')).toBeNull()
  expect(match(null)).toBeNull()
})

test('names', () => {
  expect(normalizeName("  joe's   Diner*12 ")).toBe('JOES DINER 12')
  expect(friendlyName('CITY POWER & LIGHT')).toBe('City Power & Light')
})
