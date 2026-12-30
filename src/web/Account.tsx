import { useState } from 'react'
import { formatCents } from '../core/money.ts'
import { isDebt, type AccountDetail, type ImportRecord } from '../shared/api.ts'
import { AccountForm } from './AccountForm.tsx'
import { api, useApi } from './api.ts'
import { BigNumber } from './BigNumber.tsx'
import { BalanceForm } from './BalanceForm.tsx'
import { ago, balanceInWords, count, fullDate, KIND_NAMES, localDate, signed } from './format.ts'
import { ImportFiles } from './ImportFiles.tsx'
import { Transactions } from './Transactions.tsx'
import { Freshness, Load, Notice } from './ui.tsx'

export function NewAccountPage() {
  return (
    <section className="narrow">
      <h1>Add an account</h1>
      <AccountForm
        onSaved={(a) => (location.hash = `#/accounts/${a.id}`)}
        onCancel={() => history.back()}
      />
    </section>
  )
}

function undoQuestion(i: ImportRecord): string {
  const n = i.categorized
  const loss = n ? `\n\n${n === 1 ? '1 of those transactions has a category' : `${n} of those transactions have categories`} you'd lose.` : ''
  return `Undo the import of ${i.fileName}? This removes its balance and any transactions no other file has. You can import it again later.${loss}`
}

export function AccountPage({ id }: { id: number }) {
  /** Goes up when the transactions may have changed, to start their list over. */
  const [version, setVersion] = useState(0)
  const account = useApi<AccountDetail>(`/accounts/${id}`)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const a = account.data
  if (!a) return <Load error={account.error} />
  const debt = isDebt(a.kind)
  const imported = a.updateMethod === 'import'

  async function refresh() {
    await account.reload()
    setVersion((v) => v + 1)
  }

  async function remove(path: string, question: string) {
    if (!confirm(question)) return
    setError(null)
    try {
      await api('DELETE', path)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const balances = (
    <section>
      <h2>Recorded balances</h2>
      {!a.balances.length ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr><th>Balance as of</th><th>{imported ? 'Imported' : 'Entered'}</th><th className="num">Balance</th>{!imported && <th />}</tr>
            </thead>
            <tbody>
              {a.balances.map((b) => (
                <tr key={b.id}>
                  <td className="date">{fullDate(b.asOf)}</td>
                  <td>{ago(localDate(b.recordedAt))}</td>
                  <td className="num">{balanceInWords(b.cents, debt)}</td>
                  {!imported && (
                    <td className="num">
                      <button
                        className="quiet"
                        onClick={() => remove(`/balances/${b.id}`, `Delete the ${fullDate(b.asOf)} balance of ${formatCents(b.cents)}?`)}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )

  return (
    <div className="columns account">
      <div className="stack">
        <section>
          <h1>{a.name}</h1>
          <p className="muted">
            {[a.institution, KIND_NAMES[a.kind], a.last4 && `ends in ${a.last4}`].filter(Boolean).join(' · ')}
          </p>
          <p className="hero small">
            {a.closedOn ? (
              `Closed ${fullDate(a.closedOn)}`
            ) : a.balanceCents === null ? (
              '—'
            ) : (
              <>
                {debt && a.balanceCents !== 0 && <span className="muted">{a.balanceCents < 0 ? 'You owe' : 'The bank owes you'}</span>}
                <BigNumber cents={debt ? Math.abs(a.balanceCents) : a.balanceCents} cell={7} />
              </>
            )}
          </p>
          <p><Freshness account={a} /></p>
          {a.notes && <p className="notes">{a.notes}</p>}
        </section>

        {!a.closedOn && (
          <section>
            <h2>{imported ? 'Import transactions' : 'Update the balance'}</h2>
            {imported ? <ImportFiles account={a} onChange={refresh} /> : <BalanceForm account={a} onSaved={refresh} />}
          </section>
        )}

        {error && <Notice kind="error">{error}</Notice>}
        {a.gaps.map((g) => (
          <Notice key={g.start}>
            Transactions may be missing {g.start === g.end ? `on ${fullDate(g.start)}` : `from ${fullDate(g.start)} to ${fullDate(g.end)}`}.
            Import a file that covers {g.start === g.end ? 'that day' : 'those days'} to fill the gap.
          </Notice>
        ))}
        {a.mismatches.map((m) => (
          <Notice key={m.to}>
            Between {fullDate(m.from)} and {fullDate(m.to)}, the transactions don't explain <b>{signed(m.cents)}</b> of the
            change in balance. One may be missing or counted twice.
          </Notice>
        ))}
      </div>
      <div className="stack beside">
        {imported ? <Transactions key={version} accountId={id} onChanged={account.reload} /> : balances}
      </div>
      <div className="stack">
        {imported && balances}
        {a.imports.length > 0 && (
          <section>
            <h2>Imported files</h2>
            <table>
              <tbody>
                {a.imports.map((i) => (
                  <tr key={i.id}>
                    <td className="file">
                      {i.fileName}
                      <span className="muted">{i.startOn && i.endOn ? `${fullDate(i.startOn)} to ${fullDate(i.endOn)}` : 'No dates'}</span>
                      <span className="muted" title={new Date(i.importedAt).toLocaleString()}>
                        {count(i.transactions, 'transaction')}, imported {ago(localDate(i.importedAt))}
                      </span>
                    </td>
                    <td className="num">
                      <button className="quiet" onClick={() => remove(`/imports/${i.id}`, undoQuestion(i))}>Undo</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <details className="settings">
          <summary data-key="s">Settings</summary>
          <div className="narrow">
            <AccountForm
              account={a}
              methodLocked={a.balances.length > 0 || a.imports.length > 0}
              onSaved={() => {
                setSaved(true)
                void account.reload()
              }}
            />
            {saved && <Notice kind="success">Changes saved.</Notice>}
          </div>
        </details>
      </div>
    </div>
  )
}
