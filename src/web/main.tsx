import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AccountPage, NewAccountPage } from './Account.tsx'
import { CategoriesPage } from './Categories.tsx'
import { Home } from './Home.tsx'
import { Keys } from './Keys.tsx'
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
  const link = (to: string, text: string, key: string) => (
    <a href={`#${to}`} data-key={key} aria-current={route === to ? 'page' : undefined}>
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
          {link('/categories', 'Categories', 'gc')}
          {link('/accounts/new', 'Add account', 'ga')}
        </nav>
      </header>
      <main>
        {route === '/accounts/new' ? (
          <NewAccountPage />
        ) : route === '/categories' ? (
          <CategoriesPage />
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
