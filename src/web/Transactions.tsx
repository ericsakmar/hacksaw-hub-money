import { Fragment, useEffect, useState } from 'react'
import { friendlyName } from '../core/merchants.ts'
import type { Category, Transaction, TransactionPage } from '../shared/api.ts'
import { api, useApi } from './api.ts'
import { CategoryPicker } from './CategoryPicker.tsx'
import { shortDate, signed } from './format.ts'
import { isTaken, nextTodo } from './Keys.tsx'
import { MerchantEditor } from './MerchantEditor.tsx'
import { Load, Notice } from './ui.tsx'

const PAGE = 50

/** The last category picked, for repeating. Undefined until there is one. */
let lastPicked: number | null | undefined

/** One account's transactions, or one month and category from every account. */
export function Transactions({ accountId, month, category, onChanged }: {
  accountId?: number
  month?: string
  category?: string
  onChanged?: () => void
}) {
  const [offset, setOffset] = useState(0)
  /** 'all', 'none' for uncategorized, or a category's id. */
  const [filter, setFilter] = useState(category ?? 'all')
  const categoryList = useApi<Category[]>('/categories')
  const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset) })
  if (accountId) query.set('account', String(accountId))
  if (month) query.set('month', month)
  if (filter !== 'all') query.set('category', filter)
  const page = useApi<TransactionPage>(`/transactions?${query}`)
  // Rows I've changed stay on screen, even when they no longer match the filter
  const [changed, setChanged] = useState<Record<number, number | null>>({})
  /** The transaction whose merchant I'm naming. */
  const [naming, setNaming] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isTaken(e)) return
      if (e.key === 'f' && !category) {
        setFilter(filter === 'all' ? 'none' : 'all')
        setOffset(0)
      }
      const id = Number(document.querySelector('[data-cursor]')?.getAttribute('data-row'))
      const row = page.data?.transactions.find((t) => t.id === id)
      if (e.key === '.' && row && lastPicked !== undefined) void categorize(row, lastPicked)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  if (!page.data || !categoryList.data) return <Load error={page.error ?? categoryList.error} />
  const categories = categoryList.data
  const { total } = page.data
  const rows = page.data.transactions.map((t): Transaction => ({ ...t, categoryId: t.id in changed ? changed[t.id]! : t.categoryId }))
  const stillMatch = rows.filter(
    (t) => filter === 'all' || (filter === 'none' ? t.categoryId === null : t.categoryId === Number(filter)),
  ).length

  async function categorize(t: Transaction, categoryId: number | null) {
    const before = t.id in changed ? changed[t.id]! : t.categoryId
    lastPicked = categoryId
    nextTodo()
    setError(null)
    setChanged((all) => ({ ...all, [t.id]: categoryId }))
    try {
      await api('PATCH', `/transactions/${t.id}`, { categoryId })
      onChanged?.()
    } catch (e) {
      setChanged((all) => ({ ...all, [t.id]: before }))
      setError((e as Error).message)
    }
  }

  async function merchantSaved() {
    setNaming(null)
    // Any number of rows may have left the filter
    if (filter !== 'all') setOffset(0)
    await page.reload()
    setChanged({})
    onChanged?.()
  }

  return (
    <section>
      <div className="heading">
        <h2>Transactions <span className="muted">{total.toLocaleString()}</span></h2>
        {!category && (total > 0 || filter !== 'all') && (
          <select aria-label="Show" value={filter} onChange={(e) => { setFilter(e.target.value); setOffset(0) }}>
            <option value="all">All categories</option>
            <option value="none">Uncategorized</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
      {total > 0 && categories.length <= 1 && (
        <p className="muted">To sort these by what they were for, <a href="#/categories">set up your categories</a>.</p>
      )}
      {rows.length > 0 && categories.length > 1 && (
        <p className="keys-hint">
          <kbd>Enter</kbd> category <kbd>.</kbd> repeat <kbd>m</kbd> merchant{' '}
          {!category && <><kbd>f</kbd> uncategorized </>}<kbd>?</kbd> all keys
        </p>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {!rows.length ? (
        <p className="muted">{filter === 'all' ? 'None yet.' : filter === 'none' ? 'Everything has a category.' : 'None in this category.'}</p>
      ) : (
        <table className={`transactions${page.loading ? ' reloading' : ''}`}>
          <thead>
            <tr><th>Date</th><th>Description</th><th>Category</th><th className="num">Amount</th></tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const bankName = t.name ?? t.memo
              const about = `${t.merchantName ?? bankName ?? 'transaction'} on ${shortDate(t.postedOn)}`
              return (
                <Fragment key={t.id}>
                  <tr data-row={t.id} data-todo={t.categoryId === null || undefined}>
                    <td className="date">{shortDate(t.postedOn)}</td>
                    <td>
                      {bankName ? (
                        <button
                          className="bare" data-key="m" title={t.merchantName ? `The bank calls it ${bankName}` : 'Name this merchant'}
                          onClick={() => setNaming(t.id)}
                        >
                          {t.merchantName ?? bankName}
                        </button>
                      ) : (
                        (t.type ?? '—')
                      )}
                      {!t.merchantName && t.name && t.memo && t.memo !== t.name && <span className="muted">{t.memo}</span>}
                      {!accountId && <span className="muted">{t.accountName}</span>}
                    </td>
                    <td>
                      <CategoryPicker categories={categories} value={t.categoryId} about={about} onPick={(id) => categorize(t, id)} />
                    </td>
                    <td className={`num ${t.cents < 0 ? '' : 'plus'}`}>{signed(t.cents)}</td>
                  </tr>
                  {naming === t.id && (
                    <tr>
                      <td colSpan={4}>
                        <MerchantEditor
                          merchantId={t.merchantId} onSaved={merchantSaved} onCancel={() => setNaming(null)}
                          start={{ name: friendlyName(t.suggestedPattern), pattern: t.suggestedPattern, categoryId: t.categoryId }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      {(offset > 0 || total > PAGE) && (
        <div className="actions">
          <button data-key="N" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</button>
          {/* Rows that left the filter shift the rest up, so don't skip past them */}
          <button data-key="n" disabled={offset + rows.length >= total} onClick={() => setOffset(offset + stillMatch)}>Older</button>
          <span className="muted">{offset + 1} to {offset + rows.length} of {total.toLocaleString()}</span>
        </div>
      )}
    </section>
  )
}
