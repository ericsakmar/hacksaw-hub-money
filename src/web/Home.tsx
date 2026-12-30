import { useState } from 'react'
import { addMonths, today } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import { isDebt, type AccountSummary, type HistoryResponse } from '../shared/api.ts'
import { useApi } from './api.ts'
import { BigNumber } from './BigNumber.tsx'
import { HistoryChart } from './Chart.tsx'
import { fullDate, KIND_NAMES, signed } from './format.ts'
import { Flag, Freshness, Load, UpdateLink } from './ui.tsx'

const RANGES = {
  '1M': { months: 1, words: 'in the last month' },
  '3M': { months: 3, words: 'in the last 3 months' },
  '1Y': { months: 12, words: 'in the last year' },
  All: { months: 0, words: '' },
} as const
type RangeName = keyof typeof RANGES

export function Home() {
  const accounts = useApi<AccountSummary[]>('/accounts')
  const [range, setRange] = useState<RangeName>('3M')
  const names = Object.keys(RANGES) as RangeName[]
  const { months, words } = RANGES[range]
  const history = useApi<HistoryResponse>(`/history${months ? `?from=${addMonths(today(), -months)}` : ''}`)

  if (!accounts.data) return <Load error={accounts.error} />
  if (!accounts.data.length) {
    return (
      <section className="empty">
        <h1>Add your first account</h1>
        <p>Import its history from a QFX file or a Venmo statement, or type in a balance whenever you like. Everything stays on this computer.</p>
        <a className="button primary" href="#/accounts/new">Add an account</a>
      </section>
    )
  }

  const open = accounts.data.filter((a) => !a.closedOn)
  const closed = accounts.data.filter((a) => a.closedOn)
  const total = accounts.data.reduce((sum, a) => sum + (a.balanceCents ?? 0), 0)
  const known = accounts.data.some((a) => a.balanceCents !== null)
  const stale = open.filter((a) => a.stale).length
  const h = history.data
  const hasHistory = h?.days.some((d) => d.cents !== null)

  return (
    <div className="columns home">
      <div className="stack">
        <div className="ranges" role="group" aria-label="Date range">
          {names.map((r, i) => (
            <button key={r} data-key={i === names.indexOf(range) - 1 ? '<' : i === names.indexOf(range) + 1 ? '>' : undefined} aria-pressed={r === range} onClick={() => setRange(r)}>{r}</button>
          ))}
        </div>
        <section>
          <h1 className="label">Combined total</h1>
          <p className="hero">{known ? <BigNumber cents={total} cell={11} /> : '—'}</p>
          {h && hasHistory && (
            <p className="change">
              <b>{signed(h.changeCents)}</b> {words || `since ${fullDate(h.from)}`}
              {h.events.length > 0 && <span className="muted"> (not counting accounts added or closed)</span>}
            </p>
          )}
          {stale > 0 && (
            <p>
              <Flag>{stale === 1 ? '1 account needs' : `${stale} accounts need`} an update</Flag>
            </p>
          )}
          {history.error && <Load error={history.error} />}
          {h && (
            <div className={history.loading ? 'reloading' : undefined}>
              {hasHistory ? <HistoryChart history={h} /> : <p className="muted">No balances in this range yet.</p>}
            </div>
          )}
        </section>
      </div>
      <div className="stack">
        <AccountTable title="What you have" accounts={open.filter((a) => !isDebt(a.kind))} />
        <AccountTable title="What you owe" accounts={open.filter((a) => isDebt(a.kind))} />
        {closed.length > 0 && (
          <details className="closed">
            <summary>Closed accounts ({closed.length})</summary>
            <ul>
              {closed.map((a) => (
                <li key={a.id}>
                  <a href={`#/accounts/${a.id}`}>{a.name}</a> <span className="muted">closed {fullDate(a.closedOn!)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  )
}

function AccountTable({ title, accounts }: { title: string; accounts: AccountSummary[] }) {
  if (!accounts.length) return null
  const subtotal = accounts.reduce((sum, a) => sum + (a.balanceCents ?? 0), 0)
  return (
    <section>
      <table className="accounts">
        <thead>
          <tr>
            <th scope="col"><h2>{title}</h2></th>
            <th scope="col">Last updated</th>
            <th scope="col" className="num subtotal">{formatCents(subtotal)}</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.id} data-row>
              <td>
                <a href={`#/accounts/${a.id}`} className="name" data-open>{a.name}</a>
                <span className="muted">
                  {[a.institution, KIND_NAMES[a.kind]].filter(Boolean).join(' · ')}
                  {a.issues > 0 && <> · <a href={`#/accounts/${a.id}`}>{a.issues} to check</a></>}
                </span>
              </td>
              <td><Freshness account={a} /> <UpdateLink account={a} /></td>
              <td className={`num amount${(a.balanceCents ?? 0) < 0 ? ' minus' : ''}`}>
                {a.balanceCents === null ? '—' : formatCents(a.balanceCents)}
                {isDebt(a.kind) && (a.balanceCents ?? 0) > 0 && <span className="muted">They owe you</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

