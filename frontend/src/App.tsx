import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import { lazy, Suspense } from 'react'
import AuditPage from './pages/AuditPage'
import CommitsPage from './pages/CommitsPage'
import DataHubPage from './pages/DataHubPage'
import EditsPage from './pages/EditsPage'
import HistoryPage from './pages/HistoryPage'
import InputsPage from './pages/InputsPage'
import PlanPage from './pages/PlanPage'
import PurchaseOrdersPage from './pages/PurchaseOrdersPage'
import RunLayout from './pages/RunLayout'
import SettingsPage from './pages/SettingsPage'
import SupplierPage from './pages/SupplierPage'
import UploadPage from './pages/UploadPage'
import WarehousesPage from './pages/WarehousesPage'

// Loaded on first visit: it brings the chart library, which the other pages don't need.
const CommandCenterPage = lazy(() => import('./pages/CommandCenterPage'))
const InventoryHealthPage = lazy(() => import('./pages/InventoryHealthPage'))
const ScenarioLabPage = lazy(() => import('./pages/ScenarioLabPage'))
const ForecastIntelligencePage = lazy(() => import('./pages/ForecastIntelligencePage'))

export default function App() {
  return (
    <BrowserRouter>
      <div className="shell">
        <Sidebar />
        <div className="shell-main">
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
              <Route path="edits" element={<EditsPage />} />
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
              path="/warehouses"
              element={
                <main className="page">
                  <WarehousesPage />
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
            <Route
              path="/center"
              element={
                <main className="page">
                  <Suspense fallback={<p className="cc-loading">Loading…</p>}>
                    <CommandCenterPage />
                  </Suspense>
                </main>
              }
            />
            <Route
              path="/inventory"
              element={
                <main className="page">
                  <Suspense fallback={<p className="cc-loading">Loading…</p>}>
                    <InventoryHealthPage />
                  </Suspense>
                </main>
              }
            />
            <Route
              path="/scenario"
              element={
                <main className="page">
                  <Suspense fallback={<p className="cc-loading">Loading…</p>}>
                    <ScenarioLabPage />
                  </Suspense>
                </main>
              }
            />
            <Route
              path="/forecast"
              element={
                <main className="page">
                  <Suspense fallback={<p className="cc-loading">Loading…</p>}>
                    <ForecastIntelligencePage />
                  </Suspense>
                </main>
              }
            />
            <Route
              path="/data"
              element={
                <main className="page">
                  <DataHubPage />
                </main>
              }
            />
            <Route
              path="/audit"
              element={
                <main className="page">
                  <AuditPage />
                </main>
              }
            />
            <Route
              path="/pos"
              element={
                <main className="page">
                  <PurchaseOrdersPage />
                </main>
              }
            />
          </Routes>
        </div>
      </div>
    </BrowserRouter>
  )
}
