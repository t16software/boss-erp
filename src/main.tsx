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
import { installViewportFit } from './services/viewportFit'
import { installPullToRefresh } from './services/pullToRefresh'
import { installNumberInputFix } from './services/numberInputs'
import { installAppUpdate } from './services/appUpdate'

// After a deploy, a page still on the old version reloads itself instead of failing to load code
installStaleBuildRecovery()

// Stay on the latest deploy — also the installed app, where a cached page would keep the old version
installAppUpdate()

// Browser errors go to the platform error log (Super Admin → Error Log)
installErrorReporting()

// Phones: the page fits the screen again after a form (no zoom left behind, no sideways shift)
installViewportFit()

// Installed app (Home Screen / PWA): pull down at the top of a page to refresh — there's no browser reload there
installPullToRefresh()
installNumberInputFix()   // "01" → "1" in every number box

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
