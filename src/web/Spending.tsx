import { addMonths, today } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import type { Category, Spending } from '../shared/api.ts'
import { useApi } from './api.ts'
import { BigNumber } from './BigNumber.tsx'
import { monthName, signed } from './format.ts'
import { Transactions } from './Transactions.tsx'
import { Load } from './ui.tsx'

const previous = (month: string) => addMonths(`${month}-01`, -1).slice(0, 7)

function Bar({ cents, of }: { cents: number; of: number }) {
  return <td className="bar" aria-hidden="true"><span style={{ width: `${of ? (cents / of) * 100 : 0}%` }} /></td>
}

export function SpendingPage({ month: wanted }: { month: string | null }) {
  const { data, error, loading } = useApi<Spending>(`/spending${wanted ? `?month=${wanted}` : ''}`)
  if (!data) return <Load error={error} />
  const { month, spent, earned, months } = data
  if (!month) {
    return (
      <section>
        <h1>Spending</h1>
        <p className="muted">This fills in after you import transactions.</p>
      </section>
    )
  }

  const spentCents = spent.reduce((sum, l) => sum + l.cents, 0)
  const earnedCents = earned.reduce((sum, l) => sum + l.cents, 0)
  const before = months.find((m) => m.month === previous(month))
  const at = months.findIndex((m) => m.month === month)
  const go = (to: string) => (location.hash = `#/spending/${to}`)
  const most = Math.max(...spent.map((l) => l.cents), 0)
  const mostInAMonth = Math.max(...months.map((m) => m.spentCents), 0)

  return (
    <div className={`columns spending${loading ? ' reloading' : ''}`}>
      <div className="stack">
        <section>
          <div className="month">
            <button data-key="<" aria-label="Month before" disabled={at <= 0} onClick={() => go(months[at - 1]!.month)}>&lt;</button>
            <h1>{monthName(month)}</h1>
            <button data-key=">" aria-label="Month after" disabled={at < 0 || at === months.length - 1} onClick={() => go(months[at + 1]!.month)}>&gt;</button>
          </div>
          <p className="label">Spent{month === today().slice(0, 7) && ' so far'}</p>
          <p className="hero"><BigNumber cents={spentCents} cell={7} /></p>
          <p>
            Earned <b>{formatCents(earnedCents)}</b>, so {earnedCents >= spentCents ? 'you kept' : 'you spent'}{' '}
            <b className={earnedCents >= spentCents ? 'plus' : 'minus'}>{formatCents(Math.abs(earnedCents - spentCents))}</b>
            {earnedCents < spentCents && ' more than you earned'}
          </p>
          {[...spent, ...earned].some((l) => l.categoryId === null) && (
            <p className="muted">
              Uncategorized money counts here too. Put card payments and money moved between your accounts in Transfer, or it's
              counted twice.
            </p>
          )}
        </section>

        {([['Spent', spent, spentCents, before?.spentCents], ['Earned', earned, earnedCents, before?.earnedCents]] as const).map(
          ([title, lines, total, totalBefore]) =>
            lines.length > 0 && (
              <section key={title}>
                <table className="flow">
                  <thead>
                    <tr>
                      <th><h2>{title}</h2></th>
                      <th />
                      <th className="num">{before ? `${monthName(before.month, 'short').slice(0, 3)} ${formatCents(totalBefore ?? 0)}` : ''}</th>
                      <th className="num subtotal">{formatCents(total)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.categoryId ?? 'none'} data-row>
                        <td>
                          <a className={`name${l.categoryId === null ? ' unset' : ''}`} data-open href={`#/spending/${month}/${l.categoryId ?? 'none'}`}>
                            {l.name}
                          </a>
                        </td>
                        {title === 'Spent' ? <Bar cents={l.cents} of={most} /> : <td />}
                        <td className="num muted">{before && (l.previousCents ? formatCents(l.previousCents) : '—')}</td>
                        <td className="num">{formatCents(l.cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ),
        )}
      </div>
      <div className="stack">
        <section>
          <h2>By month</h2>
          <div className="scroll">
            <table className="flow months">
              <thead>
                <tr><th>Month</th><th /><th className="num">Spent</th><th className="num">Earned</th><th className="num">Difference</th></tr>
              </thead>
              <tbody>
                {months.toReversed().map((m) => (
                  <tr key={m.month} data-row>
                    <td><a className="name" data-open href={`#/spending/${m.month}`} aria-current={m.month === month || undefined}>{monthName(m.month, 'short')}</a></td>
                    <Bar cents={m.spentCents} of={mostInAMonth} />
                    <td className="num">{formatCents(m.spentCents)}</td>
                    <td className="num">{formatCents(m.earnedCents)}</td>
                    <td className={`num ${m.earnedCents < m.spentCents ? 'minus' : 'plus'}`}>{signed(m.earnedCents - m.spentCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}

/** One category's transactions in one month, from every account. */
export function MonthCategoryPage({ month, category }: { month: string; category: string }) {
  const { data, error } = useApi<Category[]>('/categories')
  if (!data) return <Load error={error} />
  const name = category === 'none' ? 'Uncategorized' : data.find((c) => c.id === Number(category))?.name
  return (
    <div className="columns account">
      <section>
        <p><a href={`#/spending/${month}`} data-key="-">Back to {monthName(month)}</a></p>
        <h1>{name ?? 'Deleted category'}</h1>
      </section>
      <Transactions month={month} category={category} />
    </div>
  )
}
