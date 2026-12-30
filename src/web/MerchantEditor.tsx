import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { Category, Merchant, MerchantInput, MerchantMatches, Merchants } from '../shared/api.ts'
import { api, useApi } from './api.ts'
import { count } from './format.ts'
import { Load, Notice } from './ui.tsx'

/** What to fill in for a merchant that doesn't exist yet. */
export interface NewMerchant {
  name: string
  pattern: string
  categoryId: number | null
}

interface Props {
  /** The merchant to change, or null to add one. */
  merchantId: number | null
  start: NewMerchant
  onSaved: () => void
  onCancel: () => void
}

/** Names a merchant, links bank names to it, and sets the category its transactions get. */
export function MerchantEditor({ merchantId, start, onSaved, onCancel }: Props) {
  const list = useApi<Merchants>('/merchants')
  const categories = useApi<Category[]>('/categories')
  const [separate, setSeparate] = useState(false)
  if (!list.data || !categories.data) return <Load error={list.error ?? categories.error} />
  const merchant = separate ? undefined : list.data.merchants.find((m) => m.id === merchantId)
  return (
    <MerchantForm
      key={merchant?.id ?? 'new'} merchant={merchant} merchants={list.data.merchants} categories={categories.data}
      start={start} onSaved={onSaved} onCancel={onCancel}
    >
      {merchant && start.pattern && (
        <button type="button" className="quiet" onClick={() => setSeparate(true)}>This is a different merchant</button>
      )}
    </MerchantForm>
  )
}

function MerchantForm({ merchant, merchants, categories, start, onSaved, onCancel, children }: {
  merchant: Merchant | undefined
  merchants: Merchant[]
  categories: Category[]
  start: NewMerchant
  onSaved: () => void
  onCancel: () => void
  children: ReactNode
}) {
  const [name, setName] = useState(merchant?.name ?? start.name)
  const [text, setText] = useState(merchant ? merchant.patterns.join('\n') : start.pattern)
  /** Undefined until I choose. */
  const [picked, setPicked] = useState<number | null>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const existing = merchant ? undefined : merchants.find((m) => m.name.toLowerCase() === name.trim().toLowerCase())
  const suggested = merchant ? merchant.categoryId : (existing?.categoryId ?? start.categoryId)
  const categoryId = picked === undefined ? suggested : picked
  const patterns = text.split('\n').filter((p) => p.trim())

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body: MerchantInput = { name, patterns, categoryId }
    try {
      await (merchant ? api('PATCH', `/merchants/${merchant.id}`, body) : api('POST', '/merchants', body))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={submit} className="category-form merchant-form"
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <label>
        Merchant
        <input
          autoFocus required maxLength={100} autoComplete="off" list="merchant-names" value={name}
          onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)}
        />
      </label>
      <datalist id="merchant-names">{!merchant && merchants.map((m) => <option key={m.id} value={m.name} />)}</datalist>
      <label>
        {merchant ? 'Bank names, one per line' : 'Bank names containing'}
        {merchant ? (
          <textarea required rows={merchant.patterns.length + 1} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        ) : (
          <input required maxLength={200} autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        )}
      </label>
      <label>
        Category
        <select value={categoryId ?? ''} onChange={(e) => setPicked(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Don't set one</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="hint">
        {existing && <p>You already have {existing.name}, so this links the bank name to it.</p>}
        <Matches patterns={patterns} merchantId={merchant?.id ?? null} />
      </div>
      <div className="actions">
        <button className="primary" disabled={busy}>{existing ? 'Link' : 'Save'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
        {children}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  )
}

/** Shows what the bank names would match, so a pattern that's too broad is obvious before saving. */
function Matches({ patterns, merchantId }: { patterns: string[]; merchantId: number | null }) {
  const query = new URLSearchParams(patterns.map((p) => ['pattern', p]))
  if (merchantId) query.set('merchant', String(merchantId))
  const wanted = query.toString()
  const [settled, setSettled] = useState(wanted)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), 150)
    return () => clearTimeout(timer)
  }, [wanted])
  const { data } = useApi<MerchantMatches>(`/merchants/matches?${settled}`)
  if (!data) return <p>&nbsp;</p>
  if (!data.transactions) return <p>Matches nothing so far.</p>
  return (
    <p>
      Matches {count(data.transactions, 'transaction')}: {data.names.map((n) => n.name).join(', ')}
      {data.moreNames > 0 && ` and ${count(data.moreNames, 'more name')}`}
    </p>
  )
}
