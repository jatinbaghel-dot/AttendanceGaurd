import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogOut, AlertTriangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isSupabaseConfigured } from '../lib/supabase';
import { BrandLogo } from './BrandLogo';

export function Layout({ children }: { children: ReactNode }) {
  const { profile, user, hasFaceTemplate, signOut } = useAuth();
  const location = useLocation();

  const isInsecureRemoteContext =
    typeof window !== 'undefined' &&
    window.location.protocol !== 'https:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  const isFullWidthDashboard =
    profile?.role === 'admin' && location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f4fc] text-[#1e103c]">
      <header className="sticky top-0 z-30 border-b border-purple-200/70 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 font-semibold text-[#1e103c]">
            <BrandLogo size={38} />
            <span className="bg-gradient-to-r from-[#3b0764] via-[#7e22ce] to-[#c026d3] bg-clip-text text-lg sm:text-xl font-extrabold tracking-tight text-transparent">
              attendanceGaurd
            </span>
          </Link>

          <nav className="flex items-center gap-1.5 sm:gap-2.5 text-sm">
            {user && profile ? (
              <>
                <Link
                  to="/"
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    location.pathname === '/'
                      ? 'bg-purple-100 text-purple-800'
                      : 'text-slate-600 hover:bg-purple-50 hover:text-purple-800'
                  }`}
                >
                  Dashboard
                </Link>
                {profile.role === 'student' && !hasFaceTemplate && (
                  <Link
                    to="/enroll"
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      location.pathname === '/enroll'
                        ? 'bg-purple-100 text-purple-800'
                        : 'text-slate-600 hover:bg-purple-50 hover:text-purple-800'
                    }`}
                  >
                    Enroll Face
                  </Link>
                )}
                {profile.role === 'teacher' && profile.status === 'active' && (
                  <Link
                    to="/teacher"
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      location.pathname === '/teacher'
                        ? 'bg-purple-100 text-purple-800'
                        : 'text-slate-600 hover:bg-purple-50 hover:text-purple-800'
                    }`}
                  >
                    Teacher
                  </Link>
                )}
                {profile.role === 'admin' && profile.status === 'active' && (
                  <>
                    <Link
                      to="/teacher"
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        location.pathname === '/teacher'
                          ? 'bg-purple-100 text-purple-800'
                          : 'text-slate-600 hover:bg-purple-50 hover:text-purple-800'
                      }`}
                    >
                      Teacher
                    </Link>
                    <Link
                      to="/admin"
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        location.pathname === '/admin'
                          ? 'bg-purple-100 text-purple-800'
                          : 'text-slate-600 hover:bg-purple-50 hover:text-purple-800'
                      }`}
                    >
                      Admin
                    </Link>
                  </>
                )}

                {/* SECURITY: Never display student internal email in the navbar */}
                <div className="hidden md:flex items-center gap-2 rounded-full border border-purple-200 bg-purple-50/70 px-3 py-1 text-xs font-medium text-purple-950">
                  <span>
                    {profile.name ||
                      profile.roll_no ||
                      profile.employee_id ||
                      'User'}
                  </span>
                  <span className="rounded bg-purple-200/80 px-1.5 py-0.5 text-[10px] font-bold uppercase text-purple-900">
                    {profile.role}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      profile.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : profile.status === 'pending'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {profile.status}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 px-2.5 py-1.5 text-xs font-semibold text-purple-900 hover:bg-purple-50 transition"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                {location.pathname !== '/login' && (
                  <Link
                    to="/login"
                    className="rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold text-purple-900 hover:bg-purple-50"
                  >
                    Sign in
                  </Link>
                )}
                {location.pathname !== '/signup' && (
                  <Link
                    to="/signup"
                    className="rounded-xl bg-gradient-to-r from-[#6d28d9] to-[#a21caf] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white shadow-sm hover:opacity-95 transition"
                  >
                    Student Sign up
                  </Link>
                )}
              </div>
            )}
          </nav>
        </div>
      </header>

      {!isSupabaseConfigured && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs sm:text-sm text-amber-900">
          <div className="mx-auto flex max-w-7xl items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Supabase environment variables are missing. Copy{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5">.env.example</code> to{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5">.env</code> and set{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5">VITE_SUPABASE_URL</code> and{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5">VITE_SUPABASE_ANON_KEY</code>.
            </span>
          </div>
        </div>
      )}

      {isInsecureRemoteContext && (
        <div className="border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs sm:text-sm text-rose-900">
          <div className="mx-auto flex max-w-7xl items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>
              Camera and GPS require HTTPS on non-localhost origins. Run{' '}
              <code className="rounded bg-rose-100 px-1 py-0.5">npm run dev:https</code> or deploy
              behind HTTPS.
            </span>
          </div>
        </div>
      )}

      <main
        className={`mx-auto w-full flex-1 px-4 py-6 sm:px-6 sm:py-8 ${
          isFullWidthDashboard ? 'max-w-7xl' : 'max-w-6xl'
        }`}
      >
        {children}
      </main>
    </div>
  );
}
