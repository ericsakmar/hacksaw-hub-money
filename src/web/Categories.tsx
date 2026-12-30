import { useState, type FormEvent } from 'react'
import { STARTER_CATEGORIES, type Category } from '../shared/api.ts'
import { api, useApi } from './api.ts'
import { Load, Notice } from './ui.tsx'

export function CategoriesPage() {
  const { data: categories, error: loadError, reload } = useApi<Category[]>('/categories')
  const [editing, setEditing] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!categories) return <Load error={loadError} />

  async function attempt(action: () => Promise<unknown>) {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    }
    await reload()
  }

  function remove(c: Category) {
    const n = c.transactions
    const effect = n ? ` ${n === 1 ? '1 transaction' : `${n} transactions`} will become uncategorized.` : ''
    if (confirm(`Delete the category ${c.name}?${effect}`)) void attempt(() => api('DELETE', `/categories/${c.id}`))
  }

  return (
    <div className="columns">
      <section>
        <h1>Categories</h1>
        <p className="muted">What a transaction was for. Each one gets a single category.</p>
        {categories.length <= 1 && (
          <div className="actions">
            <button onClick={() => attempt(async () => { for (const c of STARTER_CATEGORIES) await api('POST', '/categories', c) })}>
              Add common categories
            </button>
            <span className="muted">{STARTER_CATEGORIES.slice(0, 4).map((c) => c.name).join(', ')} and so on. You can change them later.</span>
          </div>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        {categories.length > 0 && (
          <table>
            <thead>
              <tr><th scope="col">Name</th><th scope="col" className="num">Transactions</th><th /></tr>
            </thead>
            <tbody>
              {categories.map((c) =>
                editing === c.id ? (
                  <tr key={c.id} data-row>
                    <td colSpan={3}>
                      <CategoryForm category={c} onCancel={() => setEditing(null)} onSaved={async () => { await reload(); setEditing(null) }} />
                    </td>
                  </tr>
                ) : (
                  <tr key={c.id} data-row>
                    <td>
                      <b>{c.name}</b>
                      {(c.description || !c.countsAsFlow) && (
                        <span className="muted">
                          {[c.description, !c.countsAsFlow && 'Left out of spending and income'].filter(Boolean).join('. ')}
                        </span>
                      )}
                    </td>
                    <td className="num">{c.transactions.toLocaleString()}</td>
                    <td className="num">
                      <span className="actions end">
                        <button className="quiet" data-open aria-label={`Edit ${c.name}`} onClick={() => setEditing(c.id)}>Edit</button>
                        <button className="quiet" aria-label={`Delete ${c.name}`} onClick={() => remove(c)}>Delete</button>
                      </span>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </section>
      <section>
        <h2>New category</h2>
        <CategoryForm onSaved={reload} />
      </section>
    </div>
  )
}

function CategoryForm({ category, onSaved, onCancel }: {
  category?: Category
  onSaved: () => Promise<void>
  onCancel?: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const body = { name: String(f.get('name')), description: String(f.get('description')), countsAsFlow: !f.has('leaveOut') }
    setBusy(true)
    setError(null)
    try {
      await (category ? api('PATCH', `/categories/${category.id}`, body) : api('POST', '/categories', body))
      if (!category) form.reset()
      await onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="category-form">
      <label>
        Name
        <input name="name" data-key={category ? undefined : 'i'} autoFocus={!!category} required maxLength={60} autoComplete="off" defaultValue={category?.name} />
      </label>
      <label>
        <span>Description <span className="muted">optional</span></span>
        <input name="description" maxLength={200} autoComplete="off" defaultValue={category?.description ?? ''} />
      </label>
      <label className="check">
        <input type="checkbox" name="leaveOut" defaultChecked={category && !category.countsAsFlow} />
        Leave out of spending and income
      </label>
      <div className="actions">
        <button className={category ? 'primary' : undefined} disabled={busy}>{category ? 'Save' : 'Add category'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  )
}
