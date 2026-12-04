import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
  Percent,
  ArrowRight,
  RefreshCw,
  MapPin,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { LandingPage } from './LandingPage';
import { PendingApprovalPage } from './PendingApprovalPage';
import { CardSkeleton } from '../components/Skeleton';
import {
  QrTokenScannerModal,
  extractCheckinTargetFromQr,
} from '../components/QrTokenScannerModal';
import type { AttendanceRecord, Room } from '../types/database';

interface StudentAttendanceItem extends AttendanceRecord {
  session?: {
    subject: string;
    section: string | null;
  } | null;
}

interface AttendanceSummary {
  attended_sessions: number;
  total_sessions: number;
  attended_days: number;
  total_days: number;
  attendance_percentage: number;
}

interface OpenSessionRow {
  id: string;
  room_id: string;
  subject: string;
  section: string | null;
  started_at: string;
  room?: {
    id: string;
    code: string;
    name: string;
  } | null;
}

export function HomePage() {
  const { user, profile, hasFaceTemplate, loading } = useAuth();
  const navigate = useNavigate();

  const [recentAttendance, setRecentAttendance] = useState<StudentAttendanceItem[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [openSessions, setOpenSessions] = useState<OpenSessionRow[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const loadStudentDashboardData = useCallback(async () => {
    if (!profile || profile.role !== 'student') return;
    setLoadingAttendance(true);

    const [
      { data: attData },
      { data: summaryData },
      { data: openSessData },
      { data: roomData },
    ] = await Promise.all([
      supabase
        .from('attendance')
        .select(
          'id, session_id, student_id, marked_at, lat, lng, accuracy_m, distance_m, face_score, status, session:class_sessions(subject, section)',
        )
        .eq('student_id', profile.id)
        .order('marked_at', { ascending: false })
        .limit(20),
      supabase.rpc('get_student_attendance_summary'),
      supabase
        .from('class_sessions')
        .select('id, room_id, subject, section, started_at, room:rooms(id, code, name)')
        .eq('is_open', true)
        .order('started_at', { ascending: false }),
      supabase.from('rooms').select('*').order('code', { ascending: true }),
    ]);

    const attRows = (attData as unknown as StudentAttendanceItem[] | null) ?? [];
    setRecentAttendance(attRows);

    const rpcRow = Array.isArray(summaryData) ? summaryData[0] : summaryData;
    if (rpcRow) {
      setSummary({
        attended_sessions: Number(rpcRow.attended_sessions ?? 0),
        total_sessions: Number(rpcRow.total_sessions ?? 0),
        attended_days: Number(rpcRow.attended_days ?? 0),
        total_days: Number(rpcRow.total_days ?? 0),
        attendance_percentage: Number(rpcRow.attendance_percentage ?? 0),
      });
    } else {
      const uniqueDays = new Set(
        attRows.map((r) => new Date(r.marked_at).toISOString().slice(0, 10)),
      ).size;
      setSummary({
        attended_sessions: attRows.length,
        total_sessions: attRows.length,
        attended_days: uniqueDays,
        total_days: uniqueDays,
        attendance_percentage: attRows.length > 0 ? 100 : 0,
      });
    }

    setOpenSessions((openSessData as unknown as OpenSessionRow[] | null) ?? []);
    const loadedRooms = (roomData as Room[] | null) ?? [];
    setRooms(loadedRooms);
    if (loadedRooms.length > 0) {
      setSelectedRoomId((prev) => prev || loadedRooms[0].id);
    }

    setLoadingAttendance(false);
  }, [profile]);

  useEffect(() => {
    void loadStudentDashboardData();
  }, [loadStudentDashboardData]);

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

  const pct = summary?.attendance_percentage ?? 0;

  return (
    <div className="space-y-6">
      {/* Header summary card — SECURITY: never displays student email */}
      <section className="rounded-2xl border border-purple-200/70 bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-purple-700">
              {profile.role} Dashboard
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#1e103c]">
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
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-purple-200/70 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Account Status</span>
              <UserCheck className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold capitalize text-[#1e103c]">
              {profile.status}
            </p>
          </div>

          <div className="rounded-2xl border border-purple-200/70 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Face Biometrics</span>
              <ScanFace className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold text-[#1e103c]">
              {hasFaceTemplate ? 'Enrolled' : 'Not Enrolled'}
            </p>
          </div>

          <div className="rounded-2xl border border-purple-200/70 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>Sessions Attended</span>
              <CalendarCheck className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-xl font-bold text-[#1e103c]">
              {summary?.attended_sessions ?? recentAttendance.length}
              {summary && summary.total_sessions > 0 ? (
                <span className="ml-1.5 text-xs font-medium text-slate-500">
                  / {summary.total_sessions}
                </span>
              ) : null}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {summary?.attended_days ?? 0} day(s) marked
            </p>
          </div>

          {/* Overall Attendance Percentage Card */}
          <div className="rounded-2xl border border-purple-200/70 bg-gradient-to-br from-purple-50/80 to-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-purple-700">
              <span>Overall Attendance</span>
              <Percent className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-purple-900">
              {pct.toFixed(1)}%
            </p>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-purple-100">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  pct >= 75
                    ? 'bg-emerald-500'
                    : pct >= 50
                      ? 'bg-amber-500'
                      : 'bg-purple-600'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>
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

      {/* Mark Attendance Section for Active Enrolled Students */}
      {profile.role === 'student' && profile.status === 'active' && hasFaceTemplate && (
        <section className="rounded-2xl border border-purple-200/80 bg-white p-6 shadow-xs space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-[#1e103c]">
                  Mark Today&apos;s Attendance
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Scan your instructor&apos;s live rotating QR code or select an active classroom session below.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadStudentDashboardData()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#6d28d9] to-[#a21caf] px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-xs hover:opacity-95 transition"
              >
                <QrCode className="h-4 w-4" />
                <span>Scan QR to Mark Attendance</span>
              </button>
            </div>
          </div>

          {/* Currently Open Sessions */}
          {openSessions.length > 0 ? (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Live Open Sessions ({openSessions.length})
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {openSessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {sess.subject}
                        {sess.section ? ` · Sec ${sess.section}` : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {sess.room ? `${sess.room.code} — ${sess.room.name}` : 'Classroom'} · Started{' '}
                        {new Date(sess.started_at).toLocaleTimeString()}
                      </p>
                    </div>
                    <Link
                      to={`/class/${sess.room_id}`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <span>Mark Attendance</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs sm:text-sm text-slate-600">
              No live sessions are open right now. When your instructor starts a session, it will appear here—or select a room below.
            </div>
          )}

          {/* Direct Room Selector fallback */}
          {rooms.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 shrink-0">
                <MapPin className="h-4 w-4 text-purple-600" />
                <span>Or open classroom check-in:</span>
              </div>
              <div className="flex flex-1 gap-2">
                <select
                  value={selectedRoomId}
                  onChange={(e) => setSelectedRoomId(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm focus:border-purple-500 focus:outline-none"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedRoomId) navigate(`/class/${selectedRoomId}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-700 hover:bg-purple-100"
                >
                  <span>Go to Check-In</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {profile.role === 'student' && (
        <section className="rounded-2xl border border-purple-200/70 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#1e103c]">Your Attendance History</h2>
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

      {scannerOpen && (
        <QrTokenScannerModal
          acceptRoomUrl
          onDetected={(token, fullUrl) => {
            setScannerOpen(false);
            if (fullUrl) {
              const target = extractCheckinTargetFromQr(fullUrl);
              if (target?.roomId) {
                navigate(
                  target.token
                    ? `/class/${target.roomId}?token=${encodeURIComponent(target.token)}`
                    : `/class/${target.roomId}`,
                );
                return;
              }
            }
            if (selectedRoomId && token) {
              navigate(`/class/${selectedRoomId}?token=${encodeURIComponent(token)}`);
            }
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
