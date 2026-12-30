import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { z } from 'zod'
import { minDate, today } from '../core/dates.ts'
import {
  accountSchema, balancesSchema, categorizeSchema, categorySchema, dateSchema, merchantSchema, monthSchema,
  resolutionsSchema,
} from '../shared/api.ts'
import * as accounts from './accounts.ts'
import * as categories from './categories.ts'
import type { Db } from './db/open.ts'
import { AppError } from './errors.ts'
import { previewImport, saveImport, undoImport } from './imports.ts'
import * as merchants from './merchants.ts'
import { localOnly } from './security.ts'
import { listTransactions, spending } from './transactions.ts'

const MAX_UPLOAD = 10 * 1024 * 1024

export interface AppOptions {
  db: Db
  ports: number[]
  /** Folder holding the built web app. */
  webRoot?: string
}

export function createApp({ db, ports, webRoot }: AppOptions): Hono {
  const app = new Hono()
  app.use(localOnly(ports))
  app.use(
    '/api/*',
    bodyLimit({ maxSize: MAX_UPLOAD, onError: (c) => c.json({ error: 'That file is too big (10 MB limit).' }, 413) }),
  )
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  app.get('/api/accounts', (c) => c.json(accounts.listAccounts(db, today())))
  app.post('/api/accounts', async (c) => {
    const id = accounts.createAccount(db, await body(c, accountSchema))
    return c.json(accounts.accountDetail(db, id, today()), 201)
  })
  app.get('/api/accounts/:id', (c) => c.json(accounts.accountDetail(db, idParam(c), today())))
  app.patch('/api/accounts/:id', async (c) => {
    const id = idParam(c)
    const changes = await json(c)
    // Fields left out keep their current value
    accounts.updateAccount(db, id, check(accountSchema, { ...accounts.getAccount(db, id), ...changes }))
    return c.json(accounts.accountDetail(db, id, today()))
  })
  app.get('/api/transactions', (c) => {
    const { account, category, month, limit, offset } = c.req.query()
    const filter = {
      accountId: account ? positive(account, 0) : null,
      category: !category ? null : category === 'none' ? ('none' as const) : positive(category, 0),
      month: month ? check(monthSchema, month) : null,
    }
    return c.json(listTransactions(db, filter, Math.min(positive(limit, 50), 200), positive(offset, 0)))
  })
  app.patch('/api/transactions/:id', async (c) => {
    categories.categorize(db, idParam(c), (await body(c, categorizeSchema)).categoryId)
    return c.json({ ok: true })
  })

  app.get('/api/categories', (c) => c.json(categories.listCategories(db)))
  app.post('/api/categories', async (c) => {
    categories.saveCategory(db, await body(c, categorySchema))
    return c.json({ ok: true }, 201)
  })
  app.patch('/api/categories/:id', async (c) => {
    categories.saveCategory(db, await body(c, categorySchema), idParam(c))
    return c.json({ ok: true })
  })
  app.delete('/api/categories/:id', (c) => {
    categories.deleteCategory(db, idParam(c))
    return c.json({ ok: true })
  })

  app.get('/api/merchants', (c) => c.json(merchants.listMerchants(db)))
  app.get('/api/merchants/matches', (c) => {
    const id = positive(c.req.query('merchant'), 0)
    return c.json(merchants.previewMatches(db, c.req.queries('pattern') ?? [], id || null))
  })
  app.post('/api/merchants', async (c) => {
    merchants.addMerchant(db, await body(c, merchantSchema))
    return c.json({ ok: true }, 201)
  })
  app.patch('/api/merchants/:id', async (c) => {
    merchants.updateMerchant(db, idParam(c), await body(c, merchantSchema))
    return c.json({ ok: true })
  })
  app.delete('/api/merchants/:id', (c) => {
    merchants.deleteMerchant(db, idParam(c))
    return c.json({ ok: true })
  })

  app.get('/api/spending', (c) => {
    const month = c.req.query('month')
    return c.json(spending(db, month ? check(monthSchema, month) : null))
  })

  app.post('/api/balances', async (c) => {
    accounts.saveBalances(db, await body(c, balancesSchema), today())
    return c.json({ ok: true })
  })
  app.delete('/api/balances/:id', (c) => {
    accounts.deleteBalance(db, idParam(c))
    return c.json({ ok: true })
  })

  app.get('/api/history', (c) => {
    const from = c.req.query('from')
    const to = c.req.query('to')
    return c.json(
      accounts.history(db, from ? check(dateSchema, from) : null, to ? check(dateSchema, to) : today()),
    )
  })

  app.post('/api/imports/preview', async (c) => {
    const { form, file } = await upload(c)
    return c.json(previewImport(db, file, toId(form.get('accountId'))))
  })
  app.post('/api/imports', async (c) => {
    const { form, file } = await upload(c)
    let resolutions: unknown
    try {
      resolutions = JSON.parse(String(form.get('resolutions') ?? '{}'))
    } catch {
      throw new AppError(400, 'The request was not valid.')
    }
    const id = saveImport(db, file, {
      accountId: toId(form.get('accountId')),
      resolutions: check(resolutionsSchema, resolutions),
      confirmedAccount: form.get('confirmedAccount') === 'true',
    })
    return c.json({ id }, 201)
  })
  app.delete('/api/imports/:id', (c) => {
    undoImport(db, idParam(c))
    return c.json({ ok: true })
  })

  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404))
  if (webRoot) app.use('*', serveStatic({ root: webRoot }))

  app.onError((e, c) => {
    if (e instanceof AppError) return c.json({ error: e.message }, e.status)
    console.error(e)
    return c.json({ error: 'Something went wrong. The details are in the terminal running the app.' }, 500)
  })
  return app
}

function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value)
  if (!result.success) throw new AppError(400, result.error.issues[0]?.message ?? 'The request was not valid.')
  return result.data
}

async function json(c: Context): Promise<Record<string, unknown>> {
  const value: unknown = await c.req.json().catch(() => null)
  if (!value || typeof value !== 'object') throw new AppError(400, 'The request was not valid.')
  return value as Record<string, unknown>
}

const body = async <S extends z.ZodType>(c: Context, schema: S) => check(schema, await json(c))

function toId(value: unknown): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(400, 'Pick an account.')
  return id
}

function idParam(c: Context): number {
  const id = Number(c.req.param('id'))
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(404, 'Not found.')
  return id
}

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value ?? fallback)
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback
}

async function upload(c: Context) {
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!form || !(file instanceof File)) throw new AppError(400, 'No file was sent.')
  const sent = form.get('downloadedOn')
  const downloadedOn = sent === null ? today() : minDate(check(dateSchema, sent), today())
  return {
    form,
    file: { name: file.name.slice(0, 255), bytes: new Uint8Array(await file.arrayBuffer()), downloadedOn },
  }
}
