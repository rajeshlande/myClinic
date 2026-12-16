import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router';
// Spike: src/boardui.css is the single CSS entry and imports src/styles.css
// into the base layer. Importing styles.css directly as well would put an
// unlayered copy on top of every utility.
import './boardui.css';
import App from './App.jsx';
import { AuthProvider } from './lib/auth-context.jsx';
import { applyTheme, readTheme, readAccent, watchSystemTheme } from './lib/theme.js';
import { ToastProvider } from './components/ui.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { PWAProvider } from './lib/pwa.jsx';
import { PWAWidgets } from './components/PWAWidgets.jsx';
import FaultWatcher from './components/FaultWatcher.jsx';
import { announcePreviewFrame, blockedByFrame, refuseToRun } from './lib/framing.mjs';
import { noteFault } from './lib/global-errors.mjs';
import { APP_VERSION } from './lib/version.js';

// S-2, before any paint of the app: if this document is sitting inside somebody else's page,
// replace it with a notice and never mount. A mitigation, not a guarantee — the header that would
// be a guarantee cannot be sent by GitHub Pages. See src/lib/framing.mjs.
//
// The one build allowed to run framed is a preview build, and it has to say so at build time:
// `VITE_PREVIEW_FRAMING=1`. Without it this expression is the constant `false`, the branch folds
// away, and the shipped bundle refuses exactly as it did before. `X-Frame-Options: DENY` in
// public/_headers still refuses a flagged build on any host that reads that file.
const PREVIEW_FRAMING = import.meta.env?.VITE_PREVIEW_FRAMING === '1';

const framed = blockedByFrame(window);
if (framed && !PREVIEW_FRAMING) {
  refuseToRun(window);
} else {
  if (framed) announcePreviewFrame(window);
  applyTheme(readTheme(), readAccent());
  watchSystemTheme(() => { if (readTheme() === 'system') applyTheme('system', readAccent()); });
  // Restore a cached accent immediately so the first paint matches the clinic's colour.
  document.documentElement.dataset.accent ??= readAccent();
}

function Boot() {
  const [online, setOnline] = useState(navigator.onLine);
  // The AppLayout badge is the richer one; this is only a fallback for screens
  // that render outside the store (login, landing, setup).
  const [hasStoreBadge, setHasStoreBadge] = useState(false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const check = () => setHasStoreBadge(Boolean(document.querySelector('.syncbar[data-store="1"]')));
    const timer = setInterval(check, 600);
    check();
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      clearInterval(timer);
    };
  }, []);
  if (hasStoreBadge) return null;
  // Deliberately store-free: this renders outside <StoreProvider>, so it can only
  // use the browser's own connectivity. The richer sync badge lives in AppLayout.
  return online ? null : (
    <div className="syncbar offline" style={{ cursor: 'default', position: 'fixed' }}>
      <span className="syncbar-icon"><WifiOff size={14} /></span>
      <span className="syncbar-text">Working offline — changes are saved on this device</span>
    </div>
  );
}

// A data-aware hash router supports blocking in-app navigation while an
// unsaved consultation is open, without changing public or Pages URLs.
const router = createHashRouter([{
  path: '*',
  element: (
    <AuthProvider>
      <PWAProvider>
        <ToastProvider>
          <ErrorBoundary><App /></ErrorBoundary>
          <PWAWidgets />
          {/* Inside ToastProvider on purpose — its whole job is to say "that failed"
              through the toast stack the app already has. It renders nothing itself. */}
          <FaultWatcher />
          <Boot />
        </ToastProvider>
      </PWAProvider>
    </AuthProvider>
  ),
}]);

// Nothing mounts behind the notice: the root element has been replaced, and mounting into it would
// throw a second failure on top of the first.
if (!framed || PREVIEW_FRAMING) {
  createRoot(document.getElementById('root')).render(
    <React.StrictMode><RouterProvider router={router} /></React.StrictMode>,
  );
  // Phase 8: measure this page load's three Core Web Vitals and keep them on this device. The module is
  // fetched, not imported: it is a chunk of its own, and so is the metric library it pulls, so a
  // measurement can never be the reason a screen is slow — the same rule 1.91.1 applied to the Supabase
  // SDK. Nothing here is transmitted; the header of src/lib/vitals.mjs says what is kept and what is
  // deliberately not. A chunk that fails to arrive measures nothing, which is the correct failure.
  const idle = window.requestIdleCallback ?? ((fn) => window.setTimeout(fn, 1500));
  idle(() => {
    import('./lib/vitals.mjs')
      .then(({ startVitals }) => startVitals({ app: APP_VERSION }))
      // A chunk that does not arrive measures nothing, which is the correct outcome — but it is a real
      // failure and it belongs in the fault ring the diagnostics screen already reads, not in a swallowed
      // promise. `noteFault` never throws and never shows anything by itself.
      .catch((error) => noteFault(error, 'Loading the speed measurement'));
  }, { timeout: 3000 });
}

