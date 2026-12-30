import { useState, type FormEvent } from 'react'
import { today } from '../core/dates.ts'
import { formatCents, parseCents } from '../core/money.ts'
import { isDebt, type AccountSummary, type BalancesInput } from '../shared/api.ts'
import { api } from './api.ts'
import { balanceInWords, shortDate } from './format.ts'
import { Notice, UpdateLink } from './ui.tsx'

export function BalanceForm({ account, onSaved }: { account: AccountSummary; onSaved: () => Promise<void> }) {
  const debt = isDebt(account.kind)
  const [asOf, setAsOf] = useState(today)
  const [typed, setTyped] = useState('')
  const [result, setResult] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const parsed = parseCents(typed)
  // People type what they owe as a positive number
  const cents = parsed && debt ? -parsed : parsed
  const invalid = !!typed.trim() && cents === null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (cents === null) return
    setBusy(true)
    try {
      const body: BalancesInput = { asOf, entries: [{ accountId: account.id, cents }] }
      await api('POST', '/balances', body)
      await onSaved()
      setTyped('')
      setResult({ kind: 'success', text: `Saved ${formatCents(Math.abs(cents))} for ${shortDate(asOf)}.` })
    } catch (err) {
      setResult({ kind: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="balance-form">
      <label>
        {debt ? 'Amount owed' : 'New balance'}
        <input
          className="money" data-key="i" inputMode="decimal" autoComplete="off" required aria-invalid={invalid} value={typed}
          onChange={(e) => {
            setTyped(e.target.value)
            setResult(null)
          }}
        />
      </label>
      <label>
        As of
        <input type="date" required max={today()} value={asOf} onChange={(e) => setAsOf(e.target.value)} />
      </label>
      <button className="primary" disabled={busy || cents === null}>Save balance</button>
      <UpdateLink account={account} />
      <p className="hint">
        {invalid ? 'Enter an amount like 1234.56' : cents !== null && balanceInWords(cents, debt)}
      </p>
      {result && <Notice kind={result.kind}>{result.text}</Notice>}
    </form>
  )
}
