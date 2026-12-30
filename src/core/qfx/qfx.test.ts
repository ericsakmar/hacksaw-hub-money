import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { inspectQfx } from './inspect.ts'
import { parseQfx } from './parse.ts'

const DIR = join(import.meta.dirname, '../../../fixtures')
const load = (name: string) => readFileSync(join(DIR, name))
const qfx = (body: string) => new TextEncoder().encode(`<OFX>${body}</OFX>`)
const statement = (list: string) => qfx(`<STMTRS><BANKTRANLIST>${list}</BANKTRANLIST></STMTRS>`)

test('OFX 1.x checking', () => {
  const f = parseQfx(load('checking-ofx1.qfx'))
  expect(f).toMatchObject({
    isCard: false,
    last4: '1111',
    startOn: '2026-12-26',
    endOn: '2026-12-28',
    downloadedOn: '2026-12-28',
    balance: { asOf: '2026-12-28', cents: 254317 },
  })
  expect(f.transactions).toHaveLength(3)
  // The memo here is empty with no closing tag
  expect(f.transactions[0]).toEqual({
    bankId: '1001', postedOn: '2026-12-26', cents: -675, type: 'DEBIT',
    name: 'CORNER COFFEE & TEA', memo: null, sic: '5814',
  })
})

test('everything on one line gives the same result', () => {
  expect(parseQfx(load('one-line.qfx'))).toEqual(parseQfx(load('checking-ofx1.qfx')))
})

test('OFX 2.x savings', () => {
  const f = parseQfx(load('savings-ofx2.qfx'))
  expect(f.balance).toEqual({ asOf: '2026-12-28', cents: 1025410 })
  expect(f.transactions.map((t) => t.name)).toEqual(['Intérêt & dividends', 'Transfer <in>'])
})

test('credit card', () => {
  const f = parseQfx(load('card-positive-owed.qfx'))
  expect(f).toMatchObject({ isCard: true, last4: '3333', balance: { cents: 51240 } })
})

test('Windows-1252 names', () => {
  expect(parseQfx(load('windows-1252.qfx')).transactions[0]!.name).toBe('CAFÉ “EXAMPLE”')
})

test('rejects what it cannot import', () => {
  expect(() => parseQfx(load('two-accounts.qfx'))).toThrow('2 accounts')
  expect(() => parseQfx(load('investment.qfx'))).toThrow('Investment files')
  expect(() => parseQfx(new TextEncoder().encode('hello'))).toThrow('no <OFX>')
  expect(() => parseQfx(new TextEncoder().encode('<OFX><STMTRS>'))).toThrow('cut off')
  expect(() => parseQfx(qfx('<STATUS><SEVERITY>ERROR</STATUS>'))).toThrow('The bank put an error')
  expect(() => parseQfx(statement('<STMTTRN><DTPOSTED>20261201<TRNAMT>1</STMTTRN>'))).toThrow('no FITID')
})

test('a transaction listed twice counts once; a reused ID counts twice', () => {
  const t = (amount: string) => `<STMTTRN><FITID>1<DTPOSTED>20261201<TRNAMT>${amount}</STMTTRN>`
  const f = parseQfx(statement(t('1.00') + t('1.00') + t('2.00')))
  expect(f.transactions).toHaveLength(2)
  expect(f.repeated).toBe(1)
})

test("doesn't believe coverage from 1970", () => {
  const f = parseQfx(statement('<DTSTART>19700101<DTEND>20261228<STMTTRN><FITID>1<DTPOSTED>20261201<TRNAMT>1</STMTTRN>'))
  expect(f).toMatchObject({ startOn: '2026-12-01', startAdjusted: true })
})

test('values may contain a stray <', () => {
  const f = parseQfx(statement('<STMTTRN><FITID>1<DTPOSTED>20261201<TRNAMT>1<NAME>A < B</STMTTRN>'))
  expect(f.transactions[0]!.name).toBe('A < B')
})

describe('inspect', () => {
  test.each(readdirSync(DIR).filter((f) => f.endsWith('.qfx')))('%s shows no values', (file) => {
    const out = inspectQfx(load(file))
    expect(out).toContain('RESULT')
    for (const secret of [
      'COFFEE', 'EXAMPLE', 'Example', 'dividends', 'CAF', '1111', '2222', '3333', '0000', '9999', '1001', '5814',
      '2543', '543.17', '512', '10,254', '6.75', '93.25', '2026', '1226', '1228',
    ]) {
      expect(out).not.toContain(secret)
    }
  })
  test('shows what is needed to debug a bank', () => {
    const out = inspectQfx(load('card-positive-owed.qfx'))
    expect(out).toContain('balance: positive')
    expect(out).toContain('DTSTART to first transaction: 9 days')
    expect(out).toContain('STMTTRN x3')
    expect(inspectQfx(load('checking-ofx1.qfx'))).toContain('DTPOSTED x3  N.N[-N:A]')
  })
})
