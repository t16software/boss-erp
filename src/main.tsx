import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './i18n'
import { bootLook } from './services/lookCache'
import App from './App.tsx'
import { ErrorBoundary } from './modules/shared/ErrorBoundary'
import { installErrorReporting } from './services/errorReporter'
import { installStaleBuildRecovery } from './services/staleBuild'

// After a deploy, a page still on the old version reloads itself instead of failing to load code
installStaleBuildRecovery()

// Browser errors go to the platform error log (Super Admin → Error Log)
installErrorReporting()

// The signed-in organisation's theme, language and wording — before anything is drawn
bootLook()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
)
