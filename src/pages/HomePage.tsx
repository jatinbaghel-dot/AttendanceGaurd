import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Clock,
  CheckCircle2,
  XCircle,
  QrCode,
  UserCheck,
  BookOpen,
  CalendarCheck,
  ScanFace,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { LandingPage } from './LandingPage';
import { PendingApprovalPage } from './PendingApprovalPage';
import { CardSkeleton } from '../components/Skeleton';
import type { AttendanceRecord } from '../types/database';

interface StudentAttendanceItem extends AttendanceRecord {
  session?: {
    subject: string;
    section: string | null;
  } | null;
}

export function HomePage() {
  const { user, profile, hasFaceTemplate, loading } = useAuth();
  const [recentAttendance, setRecentAttendance] = useState<StudentAttendanceItem[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);

  useEffect(() => {
    if (!profile || profile.role !== 'student') return;
    setLoadingAttendance(true);
    supabase
      .from('attendance')
      .select(
        'id, session_id, student_id, marked_at, lat, lng, accuracy_m, distance_m, face_score, status, session:class_sessions(subject, section)',
      )
      .eq('student_id', profile.id)
      .order('marked_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        setRecentAttendance((data as unknown as StudentAttendanceItem[] | null) ?? []);
        setLoadingAttendance(false);
      });
  }, [profile]);

  if (loading) {
    return <CardSkeleton rows={4} />;
  }

  if (!user || !profile) {
    return <LandingPage />;
  }

  // Unapproved teachers are routed to the dedicated pending/rejected status screen
  if (profile.role === 'teacher' && profile.status !== 'active') {
    return <PendingApprovalPage />;
  }

  return (
    <div className="space-y-6">
      {/* Header summary card — SECURITY: never displays student email */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-purple-600">
              {profile.role} Dashboard
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              Welcome, {profile.name || profile.roll_no || profile.employee_id || 'User'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {profile.roll_no ? `Roll No: ${profile.roll_no}` : ''}
              {profile.employee_id ? `Employee ID: ${profile.employee_id}` : ''}
              {profile.department ? ` · ${profile.department}` : ''}
              {profile.role !== 'student' && profile.email ? ` · ${profile.email}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(profile.role === 'teacher' || profile.role === 'admin') &&
              profile.status === 'active' && (
                <Link
                  to="/teacher"
                  className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-700"
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Teacher Dashboard</span>
                </Link>
              )}
            {profile.role === 'admin' && profile.status === 'active' && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-2 rounded-xl border border-purple-200 bg-purple-50 px-4 py-2.5 text-sm font-semibold text-purple-700 hover:bg-purple-100"
              >
                <UserCheck className="h-4 w-4" />
                <span>Admin Panel</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {profile.role === 'student' && (
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Account Status</span>
              <UserCheck className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold capitalize text-slate-900">
              {profile.status}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Face Biometrics</span>
              <ScanFace className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold text-slate-900">
              {hasFaceTemplate ? 'Enrolled' : 'Not Enrolled'}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Sessions Attended</span>
              <CalendarCheck className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold text-slate-900">
              {recentAttendance.length}
            </p>
          </div>
        </section>
      )}

      {profile.role === 'student' && !hasFaceTemplate && (
        <section className="rounded-2xl border border-purple-200 bg-purple-50 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Camera className="mt-0.5 h-5 w-5 shrink-0 text-purple-600" />
              <div>
                <h2 className="font-semibold text-purple-950">
                  Step 2: Complete Face Setup
                </h2>
                <p className="mt-0.5 text-sm text-purple-900/80">
                  Complete your quick face verification setup so your institution administrator can activate your account.
                </p>
              </div>
            </div>
            <Link
              to="/enroll"
              className="inline-flex shrink-0 items-center justify-center rounded-xl bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700"
            >
              Enroll Face
            </Link>
          </div>
        </section>
      )}

      {profile.role === 'student' && hasFaceTemplate && profile.status === 'pending' && (
        <section className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <h2 className="font-semibold">Awaiting Administrator Approval</h2>
            <p className="mt-0.5 text-sm text-amber-800">
              Your face profile is verified and saved securely (zero raw photos stored). An
              administrator will review and activate your account shortly.
            </p>
          </div>
        </section>
      )}

      {profile.status === 'rejected' && (
        <section className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-900">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <h2 className="font-semibold">Account Rejected</h2>
            <p className="mt-0.5 text-sm text-rose-800">
              {profile.rejection_reason
                ? `Reason: ${profile.rejection_reason}`
                : 'Please contact your administrator to review or reset your registration.'}
            </p>
          </div>
        </section>
      )}

      {profile.role === 'student' && profile.status === 'active' && (
        <section className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <h2 className="font-semibold">Ready for Attendance Check-In</h2>
            <p className="mt-0.5 text-sm text-emerald-900/80">
              Scan the room QR code or your instructor&apos;s live rotating QR on screen to mark
              your attendance in seconds.
            </p>
          </div>
        </section>
      )}

      {profile.role === 'student' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Your Attendance History</h2>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              <QrCode className="h-3.5 w-3.5" />
              Verified records
            </span>
          </div>

          {loadingAttendance ? (
            <p className="text-sm text-slate-500">Loading attendance records...</p>
          ) : recentAttendance.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No attendance records yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Subject</th>
                    <th className="py-2 pr-4">Marked At</th>
                    <th className="py-2 pr-4">Distance</th>
                    <th className="py-2 pr-4">Face Score</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentAttendance.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-4 font-medium text-slate-900">
                        {row.session?.subject ?? 'Class Session'}
                        {row.session?.section ? ` (${row.session.section})` : ''}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        {new Date(row.marked_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4">{Math.round(row.distance_m)} m</td>
                      <td className="py-2.5 pr-4">{row.face_score.toFixed(3)}</td>
                      <td className="py-2.5">
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
