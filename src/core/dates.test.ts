import { expect, test } from 'vitest'
import { addDays, addMonths, daysBetween, isDate } from './dates.ts'

test('crosses years, leap days and clock changes', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31)
})
test('months clamp to the last day', () => {
  expect(addMonths('2026-03-31', -1)).toBe('2026-02-28')
  expect(addMonths('2026-01-15', -3)).toBe('2025-10-15')
})
test('rejects impossible dates', () => {
  expect(isDate('2026-02-30')).toBe(false)
  expect(isDate('2026-2-3')).toBe(false)
  expect(isDate('2026-02-03')).toBe(true)
})
