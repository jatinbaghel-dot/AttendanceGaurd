import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, XCircle, RefreshCw, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function PendingApprovalPage() {
  const { profile, refreshProfile } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  if (!profile) return null;

  async function handleCheckStatus() {
    setRefreshing(true);
    try {
      await refreshProfile();
    } finally {
      setRefreshing(false);
    }
  }

  if (profile.status === 'active') {
    const dest =
      profile.role === 'admin'
        ? '/admin'
        : profile.role === 'teacher'
          ? '/teacher'
          : '/';
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <h1 className="mt-3 text-xl font-bold text-emerald-950">Account Approved</h1>
        <p className="mt-1 text-sm text-emerald-900">
          Your {profile.role} account is now active.
        </p>
        <Link
          to={dest}
          className="mt-5 inline-flex rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Open Dashboard
        </Link>
      </div>
    );
  }

  const isRejected = profile.status === 'rejected';

  return (
    <div className="mx-auto max-w-lg py-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8">
        <div
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${
            isRejected
              ? 'bg-rose-100 text-rose-600'
              : 'bg-amber-100 text-amber-700'
          }`}
        >
          {isRejected ? <XCircle className="h-6 w-6" /> : <Clock className="h-6 w-6" />}
        </div>

        <h1 className="mt-4 text-xl font-bold text-slate-900">
          {isRejected ? 'Application Rejected' : 'Pending Administrator Approval'}
        </h1>

        <p className="mt-2 text-sm text-slate-600">
          {isRejected
            ? 'Your registration request was not approved by the administrator.'
            : `Your ${profile.role} account is currently under review. Protected features remain locked until an administrator approves your request.`}
        </p>

        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-xs text-slate-700 space-y-1.5">
          <div>
            <span className="font-semibold text-slate-500">Name:</span>{' '}
            {profile.name || '—'}
          </div>
          {profile.roll_no && (
            <div>
              <span className="font-semibold text-slate-500">Roll Number:</span>{' '}
              {profile.roll_no}
            </div>
          )}
          {profile.employee_id && (
            <div>
              <span className="font-semibold text-slate-500">Employee ID:</span>{' '}
              {profile.employee_id}
            </div>
          )}
          {profile.department && (
            <div>
              <span className="font-semibold text-slate-500">Department:</span>{' '}
              {profile.department}
            </div>
          )}
          <div>
            <span className="font-semibold text-slate-500">Status:</span>{' '}
            <span className="uppercase font-bold">{profile.status}</span>
          </div>
          {isRejected && profile.rejection_reason && (
            <div className="pt-1 text-rose-700">
              <span className="font-semibold">Reason:</span> {profile.rejection_reason}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleCheckStatus()}
          className="mt-5 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Check Application Status</span>
        </button>
      </div>
    </div>
  );
}
