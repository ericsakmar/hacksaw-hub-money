import { useState } from 'react'
import type { Category, Merchant, Merchants } from '../shared/api.ts'
import { api, useApi } from './api.ts'
import { count } from './format.ts'
import { MerchantEditor } from './MerchantEditor.tsx'
import { Load, Notice } from './ui.tsx'

const FIRST = 10

export function MerchantsPage() {
  const list = useApi<Merchants>('/merchants')
  const categories = useApi<Category[]>('/categories')
  /** A merchant's id, or the pattern of an unnamed one. */
  const [editing, setEditing] = useState<number | string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!list.data || !categories.data) return <Load error={list.error ?? categories.error} />
  const { merchants, unnamed, unnamedTotal } = list.data
  const categoryName = new Map(categories.data.map((c) => [c.id, c.name]))

  async function saved() {
    await list.reload()
    setEditing(null)
  }

  async function remove(m: Merchant) {
    const effect = m.transactions
      ? ` ${count(m.transactions, 'transaction')} will go back to the bank's name and lose any category that came from this merchant.`
      : ''
    if (!confirm(`Delete the merchant ${m.name}?${effect}`)) return
    setError(null)
    try {
      await api('DELETE', `/merchants/${m.id}`)
    } catch (e) {
      setError((e as Error).message)
    }
    await list.reload()
  }

  return (
    <>
      <section>
        <h1>Merchants</h1>
        <p className="muted">
          Give a merchant your own name and a category, and its transactions get both, including ones you import later.
          A category you pick on a transaction yourself always stays.
        </p>
        {error && <Notice kind="error">{error}</Notice>}
      </section>

      {!merchants.length && !unnamed.length && <p className="muted">Merchants show up here after you import transactions.</p>}

      <div className="columns naming">
        {unnamed.length > 0 && (
          <section>
            <h2>Not named yet <span className="muted">{unnamedTotal.toLocaleString()}</span></h2>
            <table className="unnamed">
              <thead>
                <tr><th>Bank name</th><th className="num">Transactions</th></tr>
              </thead>
              <tbody>
                {unnamed.slice(0, showAll ? undefined : FIRST).map((u) =>
                  editing === u.pattern ? (
                    <tr key={u.pattern} data-row>
                      <td colSpan={2}>
                        <MerchantEditor
                          merchantId={null} start={{ name: u.name, pattern: u.pattern, categoryId: null }}
                          onSaved={saved} onCancel={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={u.pattern} data-row>
                      <td>
                        <button className="bare" data-open title={`For example, ${u.example}`} onClick={() => setEditing(u.pattern)}>
                          {u.pattern}
                        </button>
                      </td>
                      <td className="num">{u.transactions.toLocaleString()}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
            {unnamed.length > FIRST && !showAll && (
              <div className="actions"><button onClick={() => setShowAll(true)}>Show more</button></div>
            )}
            {showAll && unnamedTotal > unnamed.length && (
              <p className="muted">These are the {unnamed.length} most common. More appear as you name them.</p>
            )}
          </section>
        )}

        {merchants.length > 0 && (
          <section>
            <h2>Named <span className="muted">{merchants.length.toLocaleString()}</span></h2>
            <table className="merchants">
              <thead>
                <tr><th>Merchant</th><th>Category</th><th className="num">Transactions</th><th /></tr>
              </thead>
              <tbody>
                {merchants.map((m) =>
                  editing === m.id ? (
                    <tr key={m.id} data-row>
                      <td colSpan={4}>
                        <MerchantEditor
                          merchantId={m.id} start={{ name: '', pattern: '', categoryId: null }}
                          onSaved={saved} onCancel={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={m.id} data-row>
                      <td><b>{m.name}</b><span className="muted">{m.patterns.join(', ')}</span></td>
                      <td>{m.categoryId === null ? <span className="unset">None</span> : categoryName.get(m.categoryId)}</td>
                      <td className="num">{m.transactions.toLocaleString()}</td>
                      <td className="num">
                        <span className="actions end">
                          <button className="quiet" data-open aria-label={`Edit ${m.name}`} onClick={() => setEditing(m.id)}>Edit</button>
                          <button className="quiet" aria-label={`Delete ${m.name}`} onClick={() => remove(m)}>Delete</button>
                        </span>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </>
  )
}
