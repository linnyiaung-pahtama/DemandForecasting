import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { BrandMark } from './components/Icon'
import CommitsPage from './pages/CommitsPage'
import HistoryPage from './pages/HistoryPage'
import InputsPage from './pages/InputsPage'
import PlanPage from './pages/PlanPage'
import RunLayout from './pages/RunLayout'
import SettingsPage from './pages/SettingsPage'
import SupplierPage from './pages/SupplierPage'
import UploadPage from './pages/UploadPage'

/** The dark top bar. "Runs" is also the active item on a run's pages. */
function TopBar() {
  const { pathname } = useLocation()
  const onRun = pathname.startsWith('/runs/')
  return (
    <header className="topbar">
      <span className="brand">
        <BrandMark />
        Order Plan
      </span>
      <nav aria-label="Main">
        <NavLink to="/" end>
          New plan
        </NavLink>
        <NavLink to="/history" className={({ isActive }) => (isActive || onRun ? 'active' : undefined)}>
          Runs
        </NavLink>
        <NavLink to="/settings">Principal settings</NavLink>
      </nav>
    </header>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <TopBar />
      <Routes>
        <Route
          path="/"
          element={
            <main className="page page-form">
              <UploadPage />
            </main>
          }
        />
        <Route path="/runs/:id" element={<RunLayout />}>
          <Route index element={<PlanPage />} />
          <Route path="suppliers" element={<SupplierPage />} />
          <Route path="commits" element={<CommitsPage />} />
          <Route path="inputs" element={<InputsPage />} />
        </Route>
        <Route
          path="/settings"
          element={
            <main className="page">
              <SettingsPage />
            </main>
          }
        />
        <Route
          path="/history"
          element={
            <main className="page">
              <HistoryPage />
            </main>
          }
        />
      </Routes>
    </BrowserRouter>
  )
}
