import type { ReactNode } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import Icon from './components/Icon'
import { useReachable } from './useConnection'
import CollectionPage from './pages/Collection'
import Library from './pages/Library'
import ReadingNow from './pages/ReadingNow'
import Search from './pages/Search'
import SettingsPage from './pages/Settings'
import Reader from './reader/Reader'

const tabs = [
  { to: '/', label: 'Library', icon: 'library' },
  { to: '/reading', label: 'Reading now', icon: 'book' },
  { to: '/search', label: 'Search', icon: 'search' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
]

function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const inCollection = pathname.startsWith('/collection/')
  const reachable = useReachable()
  return (
    <div className="shell">
      <main className="shell-main">
        {!reachable && (
          <div className="offline-banner" role="status">
            <Icon name="offline" size={16} /> Can’t reach your PC — showing what’s downloaded to this device. Your progress and bookmarks will
            sync when you’re back home.
          </div>
        )}
        {children}
      </main>
      <nav className="tabbar">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end
            className={({ isActive }) => `tab${isActive || (inCollection && t.to === '/') ? ' active' : ''}`}
          >
            <span className="pill">
              <Icon name={t.icon} />
            </span>
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/read/:id" element={<Reader />} />
      <Route path="/" element={<Shell><Library /></Shell>} />
      <Route path="/collection/:id" element={<Shell><CollectionPage /></Shell>} />
      <Route path="/reading" element={<Shell><ReadingNow /></Shell>} />
      <Route path="/search" element={<Shell><Search /></Shell>} />
      <Route path="/settings" element={<Shell><SettingsPage /></Shell>} />
      <Route path="*" element={<Shell><Library /></Shell>} />
    </Routes>
  )
}
