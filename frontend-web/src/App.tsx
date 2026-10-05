import { useEffect, useState, useSyncExternalStore } from 'react';
import { announceWebSession, setWebAccessToken, WEB_SESSION_KEY } from './modules/core/api/sessionSignal';
import { refreshAccessToken } from './modules/core/api/api';
import { clearQueryCache } from './modules/core/utils/queryCache';
import { mountRealtime } from './modules/core/realtime/client';
import './App.css'
import { BrowserRouter } from 'react-router-dom'
import AppScreen from './modules/app/screen/AppScreen'
import { ThemeProvider } from './modules/core/context/ThemeContext'
import { getStoredUser, getWebSessionEpoch, isAuthenticated } from './modules/auth/api/authApi'

function sessionScope() {
  const account = isAuthenticated() ? getStoredUser()?.id : undefined
  return account ? account + ':' + getWebSessionEpoch() : 'signed-out'
}

function subscribeSession(update: () => void) {
  window.addEventListener('finora:session', update)
  return () => {
    window.removeEventListener('finora:session', update)
  }
}

export default function App() {
  const [restoring, setRestoring] = useState(() => !!localStorage.getItem(WEB_SESSION_KEY))
  useEffect(() => {
    if (!localStorage.getItem(WEB_SESSION_KEY)) localStorage.removeItem('user')
    localStorage.removeItem('access_token')
    localStorage.removeItem('refresh_token')
    localStorage.removeItem('admin_caxp_access_token')
    localStorage.removeItem('admin_caxp_user')
    let mounted = true
    const restore = () => {
      if (!localStorage.getItem(WEB_SESSION_KEY)) {
        if (mounted) setRestoring(false)
        return
      }
      void refreshAccessToken().catch(() => {}).finally(() => { if (mounted) setRestoring(false) })
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== WEB_SESSION_KEY) return
      setWebAccessToken(null)
      clearQueryCache()
      announceWebSession(true)
      restore()
    }
    window.addEventListener('storage', onStorage)
    restore()
    const disposeRealtime = mountRealtime()
    return () => {
      mounted = false
      window.removeEventListener('storage', onStorage)
      disposeRealtime()
    }
  }, [])
  const accountScope = useSyncExternalStore(subscribeSession, sessionScope)
  return (
    <ThemeProvider>
      <BrowserRouter>
        {restoring ? <main aria-busy="true" /> : <AppScreen key={accountScope} />}
      </BrowserRouter>
    </ThemeProvider>
  )
}
