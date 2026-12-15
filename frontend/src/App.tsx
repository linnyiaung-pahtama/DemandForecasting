import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import CommitsPage from './pages/CommitsPage'
import HistoryPage from './pages/HistoryPage'
import InputsPage from './pages/InputsPage'
import PlanPage from './pages/PlanPage'
import PurchaseOrdersPage from './pages/PurchaseOrdersPage'
import RunLayout from './pages/RunLayout'
import SettingsPage from './pages/SettingsPage'
import SupplierPage from './pages/SupplierPage'
import UploadPage from './pages/UploadPage'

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
