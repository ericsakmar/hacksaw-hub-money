import { useState } from 'react'
import type { Category, Transaction, TransactionPage } from '../shared/api.ts'
import { api, useApi } from './api.ts'
import { shortDate, signed } from './format.ts'
import { Load, Notice } from './ui.tsx'

const PAGE = 50

export function Transactions({ accountId, onCategorized }: { accountId: number; onCategorized: () => void }) {
  const [offset, setOffset] = useState(0)
  /** 'all', 'none' for uncategorized, or a category's id. */
  const [filter, setFilter] = useState('all')
  const categoryList = useApi<Category[]>('/categories')
  const page = useApi<TransactionPage>(
    `/accounts/${accountId}/transactions?limit=${PAGE}&offset=${offset}${filter === 'all' ? '' : `&category=${filter}`}`,
  )
  // Rows I've changed stay on screen, even when they no longer match the filter
  const [changed, setChanged] = useState<Record<number, number | null>>({})
  const [error, setError] = useState<string | null>(null)

  if (!page.data || !categoryList.data) return <Load error={page.error ?? categoryList.error} />
  const categories = categoryList.data
  const { total } = page.data
  const rows = page.data.transactions.map((t): Transaction => ({ ...t, categoryId: t.id in changed ? changed[t.id]! : t.categoryId }))
  const stillMatch = rows.filter(
    (t) => filter === 'all' || (filter === 'none' ? t.categoryId === null : t.categoryId === Number(filter)),
  ).length

  async function categorize(t: Transaction, categoryId: number | null) {
    setError(null)
    setChanged((all) => ({ ...all, [t.id]: categoryId }))
    try {
      await api('PATCH', `/transactions/${t.id}`, { categoryId })
      onCategorized()
    } catch (e) {
      setChanged((all) => ({ ...all, [t.id]: t.categoryId }))
      setError((e as Error).message)
    }
  }

  return (
    <section>
      <div className="heading">
        <h2>Transactions <span className="muted">{total.toLocaleString()}</span></h2>
        {(total > 0 || filter !== 'all') && (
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
              const about = `${t.name ?? 'transaction'} on ${shortDate(t.postedOn)}`
              return (
                <tr key={t.id}>
                  <td className="date">{shortDate(t.postedOn)}</td>
                  <td>{t.name ?? t.type ?? '—'}{t.memo && t.memo !== t.name && <span className="muted">{t.memo}</span>}</td>
                  <td>
                    <select
                      className={`bare${t.categoryId === null ? ' unset' : ''}`} aria-label={`Category of ${about}`}
                      value={t.categoryId ?? ''} onChange={(e) => categorize(t, Number(e.target.value) || null)}
                    >
                      <option value="">Uncategorized</option>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </td>
                  <td className="num">{signed(t.cents)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {(offset > 0 || total > PAGE) && (
        <div className="actions">
          <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</button>
          {/* Rows that left the filter shift the rest up, so don't skip past them */}
          <button disabled={offset + rows.length >= total} onClick={() => setOffset(offset + stillMatch)}>Older</button>
          <span className="muted">{offset + 1} to {offset + rows.length} of {total.toLocaleString()}</span>
        </div>
      )}
    </section>
  )
}
