import React, { useState } from 'react';
import { Lock, Phone, ShieldCheck, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.js';

export default function LoginScreen({ needsOwnerSetup, orgProfile, onSuccess }) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [ownerName, setOwnerName] = useState('Vaibhav Owner');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (needsOwnerSetup) {
        const res = await apiFetch('/api/auth/setup-owner', {
          method: 'POST',
          body: JSON.stringify({ name: ownerName, phone, password }),
        });
        onSuccess(res.user);
      } else {
        const res = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ phone, password }),
        });
        onSuccess(res.user);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-violet-50 via-white to-orange-50 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-100 p-6 sm:p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-20 h-20 rounded-2xl bg-white shadow-sm border border-slate-100 p-2 flex items-center justify-center mb-3">
            <img src="/valora-logo.png" alt="Valora Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            {orgProfile?.brandName || 'Valora'} Field Force
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {orgProfile?.companyName || 'Vaibhav Electronics and Trading Company'}
          </p>
        </div>

        {needsOwnerSetup ? (
          <div className="mb-5 rounded-2xl bg-violet-50 border border-violet-200 p-3.5 text-xs text-violet-900 flex gap-2.5 items-start">
            <ShieldCheck className="w-5 h-5 text-violet-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">First-Time Owner Setup</p>
              <p className="text-violet-700 mt-0.5">
                Create the primary Owner/Admin account. Once created, you can onboard field employees from the dashboard.
              </p>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsOwnerSetup && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Owner Name</label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Enter owner name"
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-violet-500 focus:ring-2 focus:ring-violet-200 outline-none text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Mobile Number</label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                inputMode="numeric"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile number"
                autoComplete="username"
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-violet-500 focus:ring-2 focus:ring-violet-200 outline-none text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsOwnerSetup ? 'Create strong admin password (min 6 chars)' : 'Enter your password'}
                autoComplete={needsOwnerSetup ? 'new-password' : 'current-password'}
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-violet-500 focus:ring-2 focus:ring-violet-200 outline-none text-sm"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 font-medium">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 rounded-xl bg-violet-700 hover:bg-violet-800 active:scale-[0.99] text-white font-semibold text-sm shadow-md shadow-violet-200 transition disabled:opacity-60"
          >
            {loading
              ? 'Please wait...'
              : needsOwnerSetup
                ? 'Create Owner Account & Enter'
                : 'Sign In'}
          </button>
        </form>

        <p className="text-[11px] text-center text-slate-400 mt-5 leading-relaxed">
          Role-based access enforced server-side. Employees log in with their registered mobile number.
        </p>
      </div>
    </div>
  );
}
