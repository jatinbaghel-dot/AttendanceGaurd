import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, KeyRound, Mail, Hash } from 'lucide-react';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';

type LoginMode = 'student' | 'staff';

export function LoginPage() {
  const [mode, setMode] = useState<LoginMode>('student');
  const [rollNo, setRollNo] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshProfile } = useAuth();
  const { showToast } = useToast();

  const redirectTo = searchParams.get('redirect') || '/';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === 'student') {
        const cleanRoll = rollNo.trim().toUpperCase();
        if (!cleanRoll) {
          throw new Error('Please enter your college roll number.');
        }

        // SECURITY: Server-side roll_no -> session authentication; internal email
        // is never exposed to the browser.
        const res = await callEdgeFunction<{
          ok: boolean;
          session: { access_token: string; refresh_token: string };
        }>('student-login', {
          rollNo: cleanRoll,
          password,
        });

        const { error: sessErr } = await supabase.auth.setSession({
          access_token: res.session.access_token,
          refresh_token: res.session.refresh_token,
        });
        if (sessErr) throw new Error(sessErr.message);

        await refreshProfile();
        showToast('Signed in successfully.', 'success');
        navigate(redirectTo, { replace: true });
      } else {
        const loginEmail = email.trim().toLowerCase();
        if (!loginEmail) {
          throw new Error('Please enter your official email address.');
        }

        const { data, error: signInErr } = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password,
        });

        if (signInErr) {
          throw new Error(signInErr.message);
        }

        await refreshProfile();

        if (data.user?.id) {
          const { data: prof } = await supabase
            .from('profiles')
            .select('role, status')
            .eq('id', data.user.id)
            .maybeSingle();

          if (prof?.role === 'teacher' && prof.status !== 'active') {
            navigate('/pending-approval', { replace: true });
            return;
          }
          if (prof?.role === 'admin' && redirectTo === '/') {
            navigate('/admin', { replace: true });
            return;
          }
          if (prof?.role === 'teacher' && redirectTo === '/') {
            navigate('/teacher', { replace: true });
            return;
          }
        }

        showToast('Signed in successfully.', 'success');
        navigate(redirectTo, { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Welcome back
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Sign in to your attendanceGaurd portal
          </p>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs sm:text-sm font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('student');
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === 'student'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Student (Roll No)
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('staff');
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === 'staff'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Teacher / Admin
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'student' ? (
            <div>
              <label
                htmlFor="rollNo"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                College Roll Number
              </label>
              <div className="relative">
                <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="rollNo"
                  type="text"
                  autoComplete="username"
                  required
                  value={rollNo}
                  onChange={(e) => setRollNo(e.target.value)}
                  placeholder="e.g. CS2026001"
                  className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm uppercase focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                />
              </div>
            </div>
          ) : (
            <div>
              <label
                htmlFor="email"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Official Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="faculty@college.edu"
                  className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="password"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Password
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-60 transition"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
          </button>
        </form>

        <div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-center text-xs sm:text-sm text-slate-600">
          <p>
            New student?{' '}
            <Link to="/signup" className="font-semibold text-purple-600 hover:text-purple-700">
              Register with Roll Number
            </Link>
          </p>
          <p>
            New faculty member?{' '}
            <Link
              to="/teacher-register"
              className="font-semibold text-purple-600 hover:text-purple-700"
            >
              Teacher Registration
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
