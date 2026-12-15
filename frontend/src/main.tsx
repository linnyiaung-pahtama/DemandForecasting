import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import App from './App.tsx'
import { applyTheme, loadTheme } from './lib/theme'

applyTheme(loadTheme(), false) // before the first paint, so a light-theme user never sees a dark flash

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
