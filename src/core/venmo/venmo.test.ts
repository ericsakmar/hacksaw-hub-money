import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { inspectFile } from '../inspect.ts'
import { readStatement } from '../read.ts'
import { parseCsv } from './csv.ts'
import { monthInName, parseVenmo } from './parse.ts'

const NAME = 'VenmoStatement_November_2026.csv'
const FILE = readFileSync(join(import.meta.dirname, '../../../fixtures', NAME), 'utf8')
const parse = (edit: (s: string) => string = (s) => s, name = NAME, downloadedOn = '2026-12-03') =>
  parseVenmo(edit(FILE), name, downloadedOn)
/** The same statement with no transactions in it. */
const quiet = (s: string) => s.replace(/^,41[\s\S]*?(?=^,,,,,,,,,,,,,,,,,\$)/m, '').replace('$50.35', '"$1,100.00"')

test('CSV: quotes, commas, line breaks and blanks', () => {
  expect(parseCsv('a,"b, ""c""\nd",\r\n,5" pipe\n')).toEqual([['a', 'b, "c"\nd', ''], ['', '5" pipe']])
  expect(parseCsv('a,')).toEqual([['a', '']])
  expect(() => parseCsv('a,"b')).toThrow('never ends')
})

test('month in the file name', () => {
  expect(monthInName(NAME)).toEqual({ start: '2026-11-01', end: '2026-11-30' })
  expect(monthInName('VenmoStatement_Feb_2028 (1).csv')).toEqual({ start: '2028-02-01', end: '2028-02-29' })
  expect(monthInName('summary2026.csv')).toBeNull()
})

test('a full statement', () => {
  const f = parse()
  expect(f).toMatchObject({
    format: 'venmo', isCard: false, startOn: '2026-11-01', endOn: '2026-11-30', downloadedOn: '2026-12-03',
    balance: { asOf: '2026-11-30', cents: 5035 }, warnings: ["1 payment that hasn't gone through was left out."],
  })
  expect(f.transactions.map((t) => [t.bankId.slice(18), t.cents, t.name])).toEqual([
    ['1', 2400, 'Sam Sample'],
    ['2', -4550, 'Alex Placeholder'],
    ['2-funding', 4550, 'Transfer from Example Bank Visa *4444'],
    ['3', -6025, 'Riley Pretend'],
    ['4', -1340, 'Noodle House'],
    ['6', -100000, 'Transfer to Example Bank Checking *5555'],
  ])
  expect(f.transactions[0]).toMatchObject({ postedOn: '2026-11-02', type: 'Payment', memo: 'Pizza, and "extras" 🍕' })
})

test('downloaded before the month was over', () => {
  expect(parse(undefined, NAME, '2026-11-21')).toMatchObject({
    endOn: '2026-11-21', downloadedOn: '2026-11-21', balance: { asOf: '2026-11-21' },
  })
})

test('a transaction a day outside the month stretches the dates', () => {
  expect(parse((s) => s.replace('2026-11-20T', '2026-12-01T'))).toMatchObject({
    endOn: '2026-12-01', balance: { asOf: '2026-12-01' },
  })
})

test('a name with no month, or the wrong one, falls back to the transactions', () => {
  for (const name of ['venmo.csv', 'VenmoStatement_June_2026.csv']) {
    const f = parse(undefined, name)
    expect(f).toMatchObject({ startOn: '2026-11-02', endOn: '2026-11-20' })
    expect(f.warnings.join()).toContain("file name doesn't give a month")
  }
  expect(() => parse(quiet, 'venmo.csv')).toThrow('Keep the name Venmo gave it')
})

test('a month with no transactions still has a balance', () => {
  expect(parse(quiet)).toMatchObject({ transactions: [], warnings: [], balance: { asOf: '2026-11-30', cents: 110000 } })
})

test('says when the balances do not add up', () => {
  expect(parse((s) => s.replace('$50.35', '$46.85')).warnings.join()).toContain('-$3.50 is left over')
})

test('IDs can have letters in them', () => {
  const ids = ['3f9a0c77b1e24d58', 'A1B2-C3D4', '4e18']
  for (const id of ids) {
    const f = parse((s) => s.replace('4100000000000000002', id))
    expect(f.transactions.slice(1, 3).map((t) => t.bankId)).toEqual([id, `${id}-funding`])
  }
})

test('rejects what it cannot trust', () => {
  expect(() => parse((s) => s.slice(0, s.indexOf(',,,,,,,,,,,,,,,,,$50')))).toThrow('no ending balance')
  for (const id of ['4.1E+18', '4E+18', '"4,1E+18"']) {
    expect(() => parse((s) => s.replace('4100000000000000001', id))).toThrow('fresh copy')
  }
  expect(() => parse((s) => s.replace('4100000000000000001', ''))).toThrow('no ID')
  expect(() => parse((s) => s.replace('+ $24.00', 'lots'))).toThrow("isn't an amount")
  expect(() => parse((s) => s.replace('2026-11-02T', '11/2/26 '))).toThrow("isn't a date")
  expect(() => parse((s) => s.replace('Funding Source', 'Source'))).toThrow('missing columns: Funding Source')
  expect(() => parse((s) => s + s)).toThrow('more than one statement')
})

test('picks the reader from the contents', () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  expect(readStatement(bytes(FILE), 'renamed.txt', '2026-12-03').format).toBe('venmo')
  expect(() => readStatement(bytes('Date,Amount\n1,2'), 'bank.csv', '2026-12-03')).toThrow("isn't a Venmo statement")
  expect(() => readStatement(bytes('hello'), 'x.qfx', '2026-12-03')).toThrow('no <OFX>')
})

describe('inspect', () => {
  const inspect = (s: string) => inspectFile(new TextEncoder().encode(s), NAME, '2026-12-03')
  test('shows no values', () => {
    const broken = [FILE, FILE.replace('+ $24.00', 'secret'), FILE.replace('2026-11-02T', 'Sam '), FILE.replace('Disclaimer', 'Sam'), FILE.replace('4100000000000000001', 'Sam4100')]
    for (const out of broken.map(inspect)) {
      for (const secret of ['Sam', 'Sample', 'Person', 'Pizza', 'Noodle', 'Example', 'secret', '4100', '4444', '5555', '2026', '24', '50.35', '1,1', '🍕']) {
        expect(out).not.toContain(secret)
      }
    }
  })
  test('shows what is needed to debug it', () => {
    const out = inspect(FILE)
    expect(out).toContain('Status: Complete x4 | Pending x1 | Issued x1')
    expect(inspect(FILE.replace('4100000000000000001', 'a1b2'))).toContain('ID: (empty) x2 | letters and digits x1 | digits x5')
    expect(out).toContain('Datetime: (empty) x2 | N-N-NAN:N:N x6')
    expect(out).toContain('adds up to the ending balance: yes')
    expect(inspect(FILE.replace('Funding Source', 'Source'))).toContain('FAILED: This Venmo statement is missing columns')
  })
})
