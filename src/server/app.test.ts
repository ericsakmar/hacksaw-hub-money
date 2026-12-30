import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { addDays, today } from '../core/dates.ts'
import type {
  AccountDetail, AccountInput, Category, HistoryResponse, ImportPreview, Merchants, MerchantMatches, Spending,
  TransactionPage,
} from '../shared/api.ts'
import { createApp } from './app.ts'
import { migrate, openDb, type Db } from './db/open.ts'

const FIXTURES = join(import.meta.dirname, '../../fixtures')
const ORIGIN = 'http://localhost:4823'
let dir: string
let db: Db
let app: ReturnType<typeof createApp>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hhm-test-'))
  db = openDb(dir)
  app = createApp({ db, ports: [4823] })
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true })
})

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const form = body instanceof FormData
  const res = await app.request(ORIGIN + path, {
    method,
    headers: { host: 'localhost:4823', origin: ORIGIN, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: (await res.json()) as T }
}
async function newAccount(a: Partial<AccountInput> = {}): Promise<number> {
  const { data } = await call<AccountDetail>('POST', '/api/accounts', {
    name: 'Everyday', kind: 'checking', updateMethod: 'import', ...a,
  })
  return data.id
}
function form(fixture: string, fields: Record<string, string>, edit: (s: string) => string = (s) => s): FormData {
  const f = new FormData()
  const bytes = edit(readFileSync(join(FIXTURES, fixture), 'latin1'))
  f.set('file', new File([Buffer.from(bytes, 'latin1')], fixture))
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}
const importFile = (accountId: number, fixture: string, fields = {}, edit?: (s: string) => string) =>
  call<{ id: number; error?: string }>('POST', '/api/imports', form(fixture, { accountId: String(accountId), ...fields }, edit))
const preview = async (fixture: string, accountId: number, edit?: (s: string) => string) =>
  (await call<ImportPreview>('POST', '/api/imports/preview', form(fixture, { accountId: String(accountId) }, edit))).data
const detail = async (id: number) => (await call<AccountDetail>('GET', `/api/accounts/${id}`)).data
const listed = async (id: number) => (await call<TransactionPage>('GET', `/api/transactions?account=${id}`)).data
async function totals(from: string, to: string) {
  const { data } = await call<HistoryResponse>('GET', `/api/history?from=${from}&to=${to}`)
  return Object.fromEntries(data.days.map((d) => [d.date, d.cents]))
}
const rows = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()

describe('local security', () => {
  const get = (headers: Record<string, string>, method = 'GET') =>
    app.request(`${ORIGIN}/api/accounts`, { method, headers })

  test('only answers to its own host name', async () => {
    expect((await get({ host: 'localhost:4823' })).status).toBe(200)
    expect((await get({ host: '127.0.0.1:4823' })).status).toBe(200)
    expect((await get({ host: 'evil.example:4823' })).status).toBe(403)
    expect((await get({ host: 'localhost:9999' })).status).toBe(403)
  })
  test('only accepts changes from its own pages', async () => {
    const host = 'localhost:4823'
    expect((await get({ host, origin: 'https://evil.example' }, 'POST')).status).toBe(403)
    expect((await get({ host, origin: 'null' }, 'POST')).status).toBe(403)
    expect((await get({ host }, 'POST')).status).toBe(403)
    expect((await get({ host, origin: ORIGIN }, 'POST')).status).toBe(400) // allowed through, but empty
  })
  test('sends no CORS headers and a strict content policy', async () => {
    const res = await get({ host: 'localhost:4823', origin: 'https://evil.example' })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'")
  })
})

test('migrations run once', () => {
  migrate(db)
  expect(db.pragma('user_version', { simple: true })).toBe(2)
  expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  expect(db.prepare('SELECT name FROM categories').pluck().all()).toEqual(['Transfer'])
})

describe('accounts and manual balances', () => {
  test('create, edit, close', async () => {
    const id = await newAccount({ updateUrl: 'https://bank.example/export' })
    const { data } = await call<AccountDetail>('PATCH', `/api/accounts/${id}`, { name: 'Joint', closedOn: '2026-01-31' })
    expect(data).toMatchObject({ name: 'Joint', closedOn: '2026-01-31', updateUrl: 'https://bank.example/export' })
  })
  test('rejects bad input', async () => {
    const base = { name: 'X', kind: 'cash', updateMethod: 'manual' }
    for (const bad of [{ updateUrl: 'javascript:alert(1)' }, { name: ' ' }, { kind: 'yacht' }, { closedOn: '2026-02-30' }]) {
      expect((await call('POST', '/api/accounts', { ...base, ...bad })).status).toBe(400)
    }
    expect((await call('GET', '/api/accounts/99')).status).toBe(404)
  })
  test('balances replace on the same day, and can be deleted', async () => {
    const id = await newAccount({ kind: 'retirement', updateMethod: 'manual' })
    const save = (asOf: string, cents: number) => call('POST', '/api/balances', { asOf, entries: [{ accountId: id, cents }] })
    await save('2026-01-01', 100)
    await save('2026-01-01', 200)
    await save('2026-01-05', 900)
    let d = await detail(id)
    expect(d.balances.map((b) => b.cents)).toEqual([900, 200])
    expect(d).toMatchObject({ balanceCents: 900, balanceAsOf: '2026-01-05', updatedAt: expect.any(String) })
    await call('DELETE', `/api/balances/${d.balances[0]!.id}`)
    d = await detail(id)
    expect(d.balanceCents).toBe(200)
    expect((await save(addDays(today(), 1), 1)).status).toBe(400)
    expect((await call('PATCH', `/api/accounts/${id}`, { updateMethod: 'import' })).status).toBe(409)
  })
  test('one bad entry saves nothing', async () => {
    const manual = await newAccount({ updateMethod: 'manual' })
    const imported = await newAccount()
    const entries = [{ accountId: manual, cents: 1 }, { accountId: imported, cents: 1 }]
    expect((await call('POST', '/api/balances', { asOf: '2026-01-01', entries })).status).toBe(400)
    expect(rows('balances')).toBe(0)
  })
  test('flags old balances', async () => {
    const id = await newAccount({ updateMethod: 'manual' })
    expect((await detail(id)).stale).toBe(true)
    const save = (asOf: string) => call('POST', '/api/balances', { asOf, entries: [{ accountId: id, cents: 1 }] })
    await save(addDays(today(), -36))
    expect((await detail(id)).stale).toBe(true)
    await save(addDays(today(), -35))
    expect((await detail(id)).stale).toBe(false)
  })
})

describe('imports', () => {
  test('preview saves nothing; import gives the worked example', async () => {
    const id = await newAccount()
    const p = await preview('checking-ofx1.qfx', id)
    expect(p).toMatchObject({ last4: '1111', warnings: [], added: 3, duplicates: 0, conflicts: [] })
    expect(rows('transactions')).toBe(0)

    expect((await importFile(id, 'checking-ofx1.qfx')).status).toBe(201)
    expect(await totals('2026-12-24', '2026-12-28')).toEqual({
      '2026-12-24': null, '2026-12-25': 164317, '2026-12-26': 163642, '2026-12-27': 154317, '2026-12-28': 254317,
    })
    expect(readdirSync(dir)).toEqual(['money.db']) // the file itself isn't kept
    expect(await detail(id)).toMatchObject({ last4: '1111', transactionsThrough: '2026-12-28', balanceAsOf: '2026-12-28' })
  })

  test('the same file twice does nothing', async () => {
    const id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    expect((await preview('checking-ofx1.qfx', id)).alreadyImported?.accountName).toBe('Everyday')
    expect((await importFile(id, 'checking-ofx1.qfx')).status).toBe(409)
    expect(rows('transactions')).toBe(3)
  })

  test('overlapping files add no duplicates, and a late transaction moves the earlier balance', async () => {
    const id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    expect(await preview('checking-overlap.qfx', id)).toMatchObject({ added: 2, duplicates: 1 })
    await importFile(id, 'checking-overlap.qfx')
    expect((await listed(id)).total).toBe(5)
    expect(await totals('2026-12-27', '2027-01-04')).toMatchObject({
      '2026-12-27': 154317, '2026-12-28': 252317, '2027-01-01': 252317, '2027-01-02': 250000, '2027-01-04': 250000,
    })
    expect(await detail(id)).toMatchObject({ gaps: [], mismatches: [] })
  })

  test('order of import does not matter', async () => {
    const id = await newAccount()
    await importFile(id, 'checking-overlap.qfx')
    await importFile(id, 'checking-ofx1.qfx')
    expect(await totals('2026-12-28', '2026-12-28')).toEqual({ '2026-12-28': 252317 })
    expect(await detail(id)).toMatchObject({ gaps: [], mismatches: [] })
  })

  test('gaps and unexplained changes are reported', async () => {
    const id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    // Starts a day later, so the afternoon of the 28th is never covered
    await importFile(id, 'checking-overlap.qfx', {}, (s) =>
      s.replace('<DTSTART>20261228', '<DTSTART>20261229').replace(/<STMTTRN>\n<TRNTYPE>\w+\n<DTPOSTED>20261228[\s\S]*?<\/STMTTRN>\n/g, ''),
    )
    expect(await detail(id)).toMatchObject({
      issues: 2,
      gaps: [{ start: '2026-12-28', end: '2026-12-28' }],
      mismatches: [{ from: '2026-12-28', to: '2027-01-04', cents: -2000 }],
    })
  })

  describe('a reused FITID', () => {
    const KEY = JSON.stringify(['1002', '2026-12-27', -4000])
    let id: number
    beforeEach(async () => {
      id = await newAccount()
      await importFile(id, 'checking-ofx1.qfx')
    })
    const resolve = (choice: string) => importFile(id, 'reused-fitid.qfx', { resolutions: JSON.stringify({ [KEY]: choice }) })
    const amounts = async () => (await listed(id)).transactions.map((t) => t.cents)

    test('needs a decision', async () => {
      const p = await preview('reused-fitid.qfx', id)
      expect(p.conflicts).toEqual([
        {
          key: KEY,
          incoming: { postedOn: '2026-12-27', cents: -4000, name: 'EXAMPLE FUEL' },
          existing: { postedOn: '2026-12-27', cents: -9325, name: 'EXAMPLE GROCERY' },
        },
      ])
      expect((await importFile(id, 'reused-fitid.qfx')).status).toBe(409)
      expect(rows('imports')).toBe(1) // rolled back
      expect(rows('transactions')).toBe(3)
    })
    test('two transactions', async () => {
      await resolve('both')
      expect(await amounts()).toEqual(expect.arrayContaining([-4000, -9325]))
      // The earlier balance shifts by the late $40, which explains the new one exactly
      expect((await detail(id)).mismatches).toEqual([])
    })
    test('use the new version, then undo', async () => {
      const { data } = await resolve('new')
      expect(await amounts()).toEqual([100000, -4000, -675])
      await call('DELETE', `/api/imports/${data.id}`)
      expect(await amounts()).toEqual([100000, -9325, -675])
      expect(await totals('2026-12-28', '2026-12-28')).toEqual({ '2026-12-28': 254317 })
    })
    test('keep the old version, and never ask again', async () => {
      await resolve('old')
      expect(await amounts()).toEqual([100000, -9325, -675])
      const again = await preview('reused-fitid.qfx', id, (s) => s.replace('2503.17', '2503.18'))
      expect(again).toMatchObject({ added: 0, duplicates: 2, conflicts: [] })
    })
  })

  test('undo keeps transactions that another file listed', async () => {
    const id = await newAccount()
    const first = await importFile(id, 'checking-ofx1.qfx')
    await importFile(id, 'checking-overlap.qfx')
    await call('DELETE', `/api/imports/${first.data.id}`)
    expect((await listed(id)).total).toBe(3)
    expect((await detail(id)).balances).toHaveLength(1)
    expect((await importFile(id, 'checking-ofx1.qfx')).status).toBe(201) // can try again
    expect((await listed(id)).total).toBe(5)
  })

  test('warns when the file looks like another account', async () => {
    const id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    expect((await preview('savings-ofx2.qfx', id)).previousLast4).toBe('1111')
    expect((await importFile(id, 'savings-ofx2.qfx')).status).toBe(409)
    expect((await importFile(id, 'savings-ofx2.qfx', { confirmedAccount: 'true' })).status).toBe(201)
  })

  test('warns when the file matches a different account', async () => {
    const checking = await newAccount()
    await importFile(checking, 'checking-ofx1.qfx')
    const other = await newAccount({ name: 'Savings', kind: 'savings' })
    expect((await preview('checking-overlap.qfx', other)).warnings.join()).toContain('the same as Everyday')
    expect((await preview('checking-overlap.qfx', checking)).warnings).toEqual([])
    expect((await call('POST', '/api/imports/preview', form('checking-overlap.qfx', {}))).status).toBe(400)
  })

  test('warns about a card file on a bank account, and explains files it cannot take', async () => {
    const id = await newAccount()
    expect((await preview('card-positive-owed.qfx', id)).warnings.join()).toContain('credit card file')
    const bad = await call<{ error: string }>('POST', '/api/imports/preview', form('two-accounts.qfx', { accountId: String(id) }))
    expect(bad).toMatchObject({ status: 400, data: { error: expect.stringContaining('2 accounts') } })
    const manual = await newAccount({ updateMethod: 'manual' })
    expect((await importFile(manual, 'checking-ofx1.qfx')).status).toBe(400)
  })

  describe('Venmo statements', () => {
    const NOVEMBER = 'VenmoStatement_November_2026.csv'
    const send = (id: number, name: string, content: string, downloadedOn = '2026-12-03', path = '') => {
      const f = new FormData()
      f.set('file', new File([content], name))
      f.set('accountId', String(id))
      f.set('downloadedOn', downloadedOn)
      return call<ImportPreview & { error?: string }>('POST', `/api/imports${path}`, f)
    }
    const november = readFileSync(join(FIXTURES, NOVEMBER), 'utf8')
    const empty = november.replace(/^,41[\s\S]*?(?=^,,,,,,,,,,,,,,,,,\$)/m, '').replace('$50.35', '"$1,100.00"')

    test('imports, keeps its names and works out history', async () => {
      const id = await newAccount({ name: 'Venmo' })
      const { data } = await send(id, NOVEMBER, november, '2026-12-03', '/preview')
      expect(data).toMatchObject({ format: 'venmo', added: 6, duplicates: 0, balance: { asOf: '2026-11-30', cents: 5035 } })
      expect((await send(id, NOVEMBER, november, '2026-12-03')).status).toBe(201)
      // The payment a card paid for on the 5th leaves the balance alone
      expect(await totals('2026-10-31', '2026-11-30')).toMatchObject({
        '2026-10-31': 110000, '2026-11-02': 112400, '2026-11-05': 112400, '2026-11-09': 106375, '2026-11-30': 5035,
      })
      expect((await send(id, NOVEMBER, november, '2026-12-03')).status).toBe(409)
    })

    test('identical files for different months are different imports', async () => {
      const id = await newAccount()
      const quiet = async (month: string, downloadedOn: string) =>
        (await send(id, `VenmoStatement_${month}_2026.csv`, empty, downloadedOn)).status
      expect(await quiet('September', '2026-10-02')).toBe(201)
      expect(await quiet('October', '2026-10-20')).toBe(201) // before the month was over
      expect(await quiet('October', '2026-11-02')).toBe(201)
      expect(await quiet('October', '2026-11-02')).toBe(409)
      await send(id, NOVEMBER, november)
      expect(await detail(id)).toMatchObject({ gaps: [], mismatches: [] })
    })

    test('explains a file it cannot take', async () => {
      const res = await send(await newAccount(), 'other.csv', 'Date,Amount\n', '2026-12-03', '/preview')
      expect(res).toMatchObject({ status: 400, data: { error: expect.stringContaining("isn't a Venmo statement") } })
    })
  })

  test('refuses huge uploads', async () => {
    const f = new FormData()
    f.set('file', new File([new Uint8Array(11 * 1024 * 1024)], 'big.qfx'))
    expect((await call('POST', '/api/imports/preview', f)).status).toBe(413)
  })
})

describe('categories', () => {
  const list = async () => (await call<Category[]>('GET', '/api/categories')).data
  const category = async (name: string) => {
    await call('POST', '/api/categories', { name })
    return (await list()).find((c) => c.name === name)!.id
  }
  const categorize = (id: number, categoryId: number | null) => call('PATCH', `/api/transactions/${id}`, { categoryId })
  const row = async (account: number, cents: number) => (await listed(account)).transactions.find((t) => t.cents === cents)!
  const source = (id: number) => db.prepare('SELECT category_source FROM transactions WHERE id = ?').pluck().get(id)

  let id: number
  let food: number
  beforeEach(async () => {
    id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    food = await category('Food')
  })

  test('add, rename and refuse duplicates', async () => {
    expect((await list()).map((c) => [c.name, c.countsAsFlow])).toEqual([['Food', true], ['Transfer', false]])
    expect((await call('POST', '/api/categories', { name: 'FOOD' })).status).toBe(409)
    expect((await call('POST', '/api/categories', { name: '  ' })).status).toBe(400)
    expect((await call('PATCH', `/api/categories/${food}`, { name: 'food', countsAsFlow: false })).status).toBe(200)
    expect((await list())[0]).toMatchObject({ name: 'food', countsAsFlow: false })
    expect((await call('PATCH', '/api/categories/99', { name: 'x' })).status).toBe(404)
  })

  test('set, filter and clear', async () => {
    const coffee = await row(id, -675)
    await categorize(coffee.id, food)
    expect((await row(id, -675)).categoryId).toBe(food)
    expect(source(coffee.id)).toBe('manual')
    expect((await list()).map((c) => c.transactions)).toEqual([1, 0])
    const count = async (c: unknown) =>
      (await call<TransactionPage>('GET', `/api/transactions?account=${id}&category=${c}`)).data.total
    expect([await count(food), await count('none')]).toEqual([1, 2])

    await categorize(coffee.id, null)
    expect((await row(id, -675)).categoryId).toBeNull()
    expect(source(coffee.id)).toBe('manual') // choosing nothing is still my choice
    expect((await categorize(coffee.id, 99)).status).toBe(404)
    expect((await categorize(9999, food)).status).toBe(404)
  })

  test('deleting one takes it off its transactions', async () => {
    const coffee = await row(id, -675)
    await categorize(coffee.id, food)
    await call('DELETE', `/api/categories/${food}`)
    expect((await row(id, -675)).categoryId).toBeNull()
    expect(source(coffee.id)).toBeNull()
  })

  test('a corrected transaction keeps its category, and so does the old one after undo', async () => {
    await categorize((await row(id, -9325)).id, food)
    const resolutions = JSON.stringify({ [JSON.stringify(['1002', '2026-12-27', -4000])]: 'new' })
    const { data } = await importFile(id, 'reused-fitid.qfx', { resolutions })
    expect((await row(id, -4000)).categoryId).toBe(food)
    expect((await list())[0]!.transactions).toBe(1)
    await call('DELETE', `/api/imports/${data.id}`)
    expect((await row(id, -9325)).categoryId).toBe(food)
  })

  test('says how many categorized transactions an undo would remove', async () => {
    await categorize((await row(id, -675)).id, food)
    await categorize((await row(id, 100000)).id, food)
    await importFile(id, 'checking-overlap.qfx') // also lists the 1,000.00
    const { imports } = await detail(id)
    expect(imports.map((i) => i.categorized)).toEqual([0, 1])
    await call('DELETE', `/api/imports/${imports[1]!.id}`)
    expect((await row(id, 100000)).categoryId).toBe(food)
    expect((await list())[0]!.transactions).toBe(1)
  })
})

describe('merchants', () => {
  const list = async () => (await call<Merchants>('GET', '/api/merchants')).data
  const add = (name: string, patterns: string[], categoryId: number | null = null) =>
    call<{ error?: string }>('POST', '/api/merchants', { name, patterns, categoryId })
  const row = async (cents: number) => (await listed(id)).transactions.find((t) => t.cents === cents)!
  const newCategory = async (name: string) => {
    await call('POST', '/api/categories', { name })
    return (await call<Category[]>('GET', '/api/categories')).data.find((c) => c.name === name)!.id
  }
  let id: number
  let food: number
  beforeEach(async () => {
    id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    food = await newCategory('Food')
  })

  test('names and categorizes past and future transactions, keeping the bank name', async () => {
    await add('The Grocer', ['Example Grocery'], food)
    expect(await row(-9325)).toMatchObject({ merchantName: 'The Grocer', name: 'EXAMPLE GROCERY', categoryId: food })
    await add('Pharmacy', ['example pharmacy'], food)
    await importFile(id, 'checking-overlap.qfx')
    expect(await row(-2317)).toMatchObject({ merchantName: 'Pharmacy', categoryId: food })
    expect((await list()).merchants.map((m) => [m.name, m.transactions])).toEqual([['Pharmacy', 1], ['The Grocer', 1]])
  })

  test('never changes a category picked by hand, even an empty one', async () => {
    const fun = await newCategory('Fun')
    await call('PATCH', `/api/transactions/${(await row(-9325)).id}`, { categoryId: fun })
    await call('PATCH', `/api/transactions/${(await row(-675)).id}`, { categoryId: null })
    await add('Everything', ['EXAMPLE', 'CORNER'], food)
    expect([(await row(-9325)).categoryId, (await row(-675)).categoryId, (await row(100000)).categoryId]).toEqual([fun, null, food])
    // Only what I did by hand would be lost by an undo
    expect((await detail(id)).imports[0]!.categorized).toBe(1)
  })

  test('adding to an existing name links them together', async () => {
    await add('Shop', ['EXAMPLE GROCERY'], food)
    await add('shop', ['CORNER COFFEE & TEA'])
    expect((await list()).merchants).toMatchObject([
      { name: 'Shop', categoryId: food, patterns: ['CORNER COFFEE & TEA', 'EXAMPLE GROCERY'], transactions: 2 },
    ])
    expect(await add('Other', ['example grocery'])).toMatchObject({ status: 409, data: { error: expect.stringContaining('Shop') } })
    expect((await add('Empty', [' * '])).status).toBe(400)
  })

  test('editing and deleting update its transactions', async () => {
    await add('Shop', ['EXAMPLE'], food)
    await add('Work', ['EXAMPLE PAYROLL']) // longer, so it wins
    expect((await row(100000)).merchantName).toBe('Work')
    const [shop, work] = (await list()).merchants
    await call('PATCH', `/api/merchants/${shop!.id}`, { name: 'Coffee', patterns: ['CORNER COFFEE'], categoryId: food })
    expect(await row(-9325)).toMatchObject({ merchantName: null, categoryId: null })
    expect(await row(-675)).toMatchObject({ merchantName: 'Coffee', categoryId: food })
    expect((await call('PATCH', `/api/merchants/${shop!.id}`, { name: 'work', patterns: ['X'], categoryId: null })).status).toBe(409)
    await call('DELETE', `/api/merchants/${shop!.id}`)
    await call('DELETE', `/api/merchants/${work!.id}`)
    expect(await row(-675)).toMatchObject({ merchantName: null, categoryId: null })
    expect(rows('merchant_aliases')).toBe(0)
  })

  test('deleting a category leaves the merchant', async () => {
    await add('Shop', ['EXAMPLE GROCERY'], food)
    await call('DELETE', `/api/categories/${food}`)
    expect((await list()).merchants[0]).toMatchObject({ name: 'Shop', categoryId: null })
    expect((await row(-9325)).categoryId).toBeNull()
  })

  test('suggests names, and previews what a pattern would match', async () => {
    await add('Shop', ['EXAMPLE GROCERY'])
    const { unnamed, unnamedTotal } = await list()
    expect(unnamedTotal).toBe(2)
    expect(unnamed).toContainEqual({ pattern: 'EXAMPLE PAYROLL', name: 'Example Payroll', example: 'EXAMPLE PAYROLL', transactions: 1, cents: 100000 })
    const { data } = await call<MerchantMatches>('GET', '/api/merchants/matches?pattern=example&pattern=')
    expect(data).toEqual({ transactions: 1, names: [{ name: 'EXAMPLE PAYROLL', transactions: 1 }], moreNames: 0 })
  })
})

describe('spending', () => {
  const get = async (month = '') => (await call<Spending>('GET', `/api/spending?month=${month}`)).data

  test('adds up by hand, leaving out transfers and unused versions', async () => {
    expect(await get()).toEqual({ month: null, spent: [], earned: [], months: [] })
    const id = await newAccount()
    await importFile(id, 'checking-ofx1.qfx')
    const old = JSON.stringify({ [JSON.stringify(['1002', '2026-12-27', -4000])]: 'old' })
    await importFile(id, 'reused-fitid.qfx', { resolutions: old })
    let s = await get()
    expect(s).toMatchObject({
      month: '2026-12',
      spent: [{ name: 'Uncategorized', cents: 675 + 9325, transactions: 2 }],
      earned: [{ name: 'Uncategorized', cents: 100000 }],
      months: [{ month: '2026-12', spentCents: 10000, earnedCents: 100000 }],
    })
    const transfer = (await call<Category[]>('GET', '/api/categories')).data[0]!
    const pay = (await listed(id)).transactions.find((t) => t.cents === 100000)!
    await call('PATCH', `/api/transactions/${pay.id}`, { categoryId: transfer.id })
    s = await get('2026-12')
    expect(s.earned).toEqual([])
    expect((await get('2026-11')).spent).toEqual([])
    expect((await call('GET', '/api/spending?month=2026-13')).status).toBe(400)
  })

  test('lists one month across accounts', async () => {
    await importFile(await newAccount(), 'checking-ofx1.qfx')
    await importFile(await newAccount({ name: 'Card', kind: 'credit' }), 'card-positive-owed.qfx')
    const { data } = await call<TransactionPage>('GET', '/api/transactions?month=2026-12&category=none')
    expect(data.total).toBe(6)
    expect(new Set(data.transactions.map((t) => t.accountName))).toEqual(new Set(['Everyday', 'Card']))
    expect((await call<TransactionPage>('GET', '/api/transactions?month=2026-11')).data.total).toBe(0)
  })
})
