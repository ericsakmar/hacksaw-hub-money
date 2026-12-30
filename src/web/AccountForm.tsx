import { useState, type FormEvent } from 'react'
import { KINDS, type Account, type AccountDetail, type Kind } from '../shared/api.ts'
import { api } from './api.ts'
import { KIND_NAMES } from './format.ts'
import { Notice } from './ui.tsx'

const usuallyImported = (kind: Kind) => ['checking', 'savings', 'credit'].includes(kind)

export function AccountForm({ account, methodLocked, onSaved, onCancel }: {
  account?: Account
  /** It already has balances, so how it's updated can't change. */
  methodLocked?: boolean
  onSaved: (account: AccountDetail) => void
  onCancel?: () => void
}) {
  const [kind, setKind] = useState<Kind>(account?.kind ?? 'checking')
  const [method, setMethod] = useState(account?.updateMethod ?? 'import')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const value = (name: string) => String(f.get(name) ?? '')
    setBusy(true)
    setError(null)
    try {
      const body = {
        name: value('name'), institution: value('institution'), kind, updateMethod: method,
        updateUrl: value('updateUrl'), notes: value('notes'), closedOn: value('closedOn') || null,
      }
      onSaved(
        account
          ? await api<AccountDetail>('PATCH', `/accounts/${account.id}`, body)
          : await api<AccountDetail>('POST', '/accounts', body),
      )
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>
        Name
        <input name="name" data-key={account ? undefined : 'i'} required maxLength={100} defaultValue={account?.name} autoFocus={!account} />
      </label>
      <label>
        Type
        <select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as Kind
            setKind(next)
            if (!account) setMethod(usuallyImported(next) ? 'import' : 'manual')
          }}
        >
          {KINDS.map((k) => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}
        </select>
      </label>
      <fieldset disabled={methodLocked}>
        <legend>How you'll update it</legend>
        <label>
          <input type="radio" name="method" checked={method === 'import'} onChange={() => setMethod('import')} />
          Import files (QFX, or CSV from Venmo)
        </label>
        <label>
          <input type="radio" name="method" checked={method === 'manual'} onChange={() => setMethod('manual')} />
          Type in balances
        </label>
        {methodLocked && <p className="muted">This can't change now that the account has balances.</p>}
      </fieldset>
      <label>
        Bank or company <span className="muted">optional</span>
        <input name="institution" maxLength={100} defaultValue={account?.institution ?? ''} />
      </label>
      <label>
        Link to its {method === 'import' ? 'export' : 'balance'} page <span className="muted">optional</span>
        <input name="updateUrl" type="url" placeholder="https://" defaultValue={account?.updateUrl ?? ''} />
      </label>
      <label>
        Notes <span className="muted">optional</span>
        <textarea name="notes" rows={2} defaultValue={account?.notes ?? ''} />
      </label>
      {account && (
        <label>
          Closed on <span className="muted">leave empty while it's open</span>
          <input name="closedOn" type="date" defaultValue={account.closedOn ?? ''} />
        </label>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <button className="primary" disabled={busy}>{account ? 'Save changes' : 'Add account'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}
