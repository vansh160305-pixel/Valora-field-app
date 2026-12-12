import React, { useEffect, useState } from 'react';
import { apiFetch } from './lib/api.js';
import LoginScreen from './components/LoginScreen.jsx';
import EmployeeApp from './components/EmployeeApp.jsx';
import TelecommApp from './components/TelecommApp.jsx';
import OwnerDashboard from './components/OwnerDashboard.jsx';

export default function App() {
  const [authState, setAuthState] = useState({ loading: true, needsOwnerSetup: false, user: null, orgProfile: null });

  async function checkAuth() {
    try {
      const status = await apiFetch('/api/auth/status');
      setAuthState({
        loading: false,
        needsOwnerSetup: status.needsOwnerSetup,
        user: status.user,
        orgProfile: status.orgProfile,
      });
    } catch {
      setAuthState({ loading: false, needsOwnerSetup: false, user: null, orgProfile: null });
    }
  }

  useEffect(() => {
    checkAuth();
  }, []);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await checkAuth();
  }

  if (authState.loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-3">
        <img src="/valora-logo.png" alt="Valora" className="w-16 h-16 object-contain animate-pulse" />
        <p className="text-xs font-semibold text-slate-500">Loading Valora Field Force...</p>
      </div>
    );
  }

  if (!authState.user) {
    return (
      <LoginScreen
        needsOwnerSetup={authState.needsOwnerSetup}
        orgProfile={authState.orgProfile}
        onSuccess={() => checkAuth()}
      />
    );
  }

  if (authState.user.role === 'owner') {
    return <OwnerDashboard user={authState.user} onLogout={handleLogout} />;
  }

  if (authState.user.department === 'telecomm') {
    return <TelecommApp user={authState.user} onLogout={handleLogout} />;
  }

  return <EmployeeApp user={authState.user} onLogout={handleLogout} />;
}
