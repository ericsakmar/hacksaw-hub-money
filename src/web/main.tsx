import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AccountPage, NewAccountPage } from './Account.tsx'
import { CategoriesPage } from './Categories.tsx'
import { Home } from './Home.tsx'
import { Keys } from './Keys.tsx'
import { MerchantsPage } from './Merchants.tsx'
import { MonthCategoryPage, SpendingPage } from './Spending.tsx'
import './style.css'

function useRoute(): string {
  const read = () => location.hash.slice(1) || '/'
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => {
      setRoute(read())
      scrollTo(0, 0)
    }
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  return route
}

function App() {
  const route = useRoute()
  const account = /^\/accounts\/(\d+)$/.exec(route)
  const spending = /^\/spending(?:\/(\d{4}-\d{2})(?:\/(none|\d+))?)?$/.exec(route)
  const link = (to: string, text: string, key: string) => (
    <a href={`#${to}`} data-key={key} aria-current={route === to || (to === '/spending' && spending) ? 'page' : undefined}>
      {text}
    </a>
  )
  return (
    <>
      <header className="top">
        <a href="#/" className="brand">
          Hacksaw Hub Money
        </a>
        <nav>
          {link('/', 'Home', 'gh')}
          {link('/spending', 'Spending', 'gs')}
          {link('/merchants', 'Merchants', 'gm')}
          {link('/categories', 'Categories', 'gc')}
          {link('/accounts/new', 'Add account', 'ga')}
        </nav>
      </header>
      <main>
        {route === '/accounts/new' ? (
          <NewAccountPage />
        ) : route === '/categories' ? (
          <CategoriesPage />
        ) : route === '/merchants' ? (
          <MerchantsPage />
        ) : spending?.[2] ? (
          <MonthCategoryPage key={route} month={spending[1]!} category={spending[2]} />
        ) : spending ? (
          <SpendingPage month={spending[1] ?? null} />
        ) : account ? (
          <AccountPage key={account[1]} id={Number(account[1])} />
        ) : (
          <Home />
        )}
      </main>
      <Keys route={route} />
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
