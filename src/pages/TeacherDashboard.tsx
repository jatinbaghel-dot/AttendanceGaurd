import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Download,
  Loader2,
  Play,
  Square,
  RefreshCw,
  Users,
  Clock,
  QrCode,
  AlertCircle,
  CheckCircle2,
  BookOpen,
  Calendar,
  Layers,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { buildCsvContent, downloadCsvFile } from '../lib/csv';
import { useToast } from '../components/Toast';
import { CardSkeleton } from '../components/Skeleton';
import type {
  AttendanceRecord,
  ClassSessionSafe,
  Room,
  Subject,
  TeachingAssignment,
} from '../types/database';

// SECURITY: Never query or display student internal email in teacher attendance lists/exports.
interface AttendanceWithStudent extends AttendanceRecord {
  student?: {
    roll_no: string | null;
    name: string;
    department: string | null;
  } | null;
}

interface AssignmentJoined extends TeachingAssignment {
  room?: Room | null;
  subject?: Subject | null;
}

const SESSION_SAFE_COLUMNS =
  'id, room_id, teacher_id, subject, section, assignment_id, started_at, ended_at, is_open, created_at';

export function TeacherDashboard() {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [rooms, setRooms] = useState<Room[]>([]);
  const [assignments, setAssignments] = useState<AssignmentJoined[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [subject, setSubject] = useState('');
  const [section, setSection] = useState('A');

  const [activeSession, setActiveSession] = useState<ClassSessionSafe | null>(null);
  const [pastSessions, setPastSessions] = useState<ClassSessionSafe[]>([]);
  const [attendanceRows, setAttendanceRows] = useState<AttendanceWithStudent[]>([]);

  const [liveToken, setLiveToken] = useState<string | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showStaticRoomQr, setShowStaticRoomQr] = useState(false);

  const roomById = useMemo(() => {
    const map = new Map<string, Room>();
    rooms.forEach((r) => map.set(r.id, r));
    return map;
  }, [rooms]);

  const assignedSubjects = useMemo(() => {
    const map = new Map<string, Subject>();
    assignments.forEach((a) => {
      if (a.subject) map.set(a.subject.id, a.subject);
    });
    return Array.from(map.values());
  }, [assignments]);

  const assignedSections = useMemo(() => {
    return Array.from(new Set(assignments.map((a) => a.section))).sort();
  }, [assignments]);

  const loadSessionAttendance = useCallback(async (sessionId: string) => {
    const { data, error: attErr } = await supabase
      .from('attendance')
      .select(
        'id, session_id, student_id, marked_at, lat, lng, accuracy_m, distance_m, face_score, status, student:profiles(roll_no, name, department)',
      )
      .eq('session_id', sessionId)
      .order('marked_at', { ascending: false });

    if (attErr) {
      console.error('Failed to fetch attendance:', attErr.message);
      return;
    }

    setAttendanceRows((data as unknown as AttendanceWithStudent[]) ?? []);
  }, []);

  const rotateSessionToken = useCallback(async (sessionId: string) => {
    setRotating(true);
    try {
      const res = await callEdgeFunction<{
        token: string;
        expiresAt: string;
        ttlSeconds: number;
      }>('rotate-token', { sessionId });

      setLiveToken(res.token);
      const expMs = new Date(res.expiresAt).getTime();
      setTokenExpiresAt(expMs);
      setSecondsLeft(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate session token.');
    } finally {
      setRotating(false);
    }
  }, []);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    async function init() {
      setLoading(true);
      const [
        { data: roomData, error: roomErr },
        { data: assignData, error: assignErr },
        { data: sessionData, error: sessErr },
      ] = await Promise.all([
        supabase.from('rooms').select('*').order('code', { ascending: true }),
        supabase
          .from('teaching_assignments')
          .select('*, room:rooms(*), subject:subjects(*)')
          .eq('teacher_id', profile!.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('class_sessions')
          .select(SESSION_SAFE_COLUMNS)
          .eq('teacher_id', profile!.id)
          .order('started_at', { ascending: false })
          .limit(20),
      ]);

      if (cancelled) return;

      if (roomErr) setError(roomErr.message);
      if (assignErr) setError(assignErr.message);
      if (sessErr) setError(sessErr.message);

      const loadedRooms = (roomData as Room[] | null) ?? [];
      setRooms(loadedRooms);
      if (loadedRooms.length > 0) {
        setSelectedRoomId((prev) => prev || loadedRooms[0].id);
      }

      const loadedAssignments = (assignData as unknown as AssignmentJoined[] | null) ?? [];
      setAssignments(loadedAssignments);

      const sessions = (sessionData as ClassSessionSafe[] | null) ?? [];
      const openOne = sessions.find((s) => s.is_open) ?? null;
      setActiveSession(openOne);
      setPastSessions(sessions.filter((s) => !s.is_open));

      if (openOne) {
        await Promise.all([
          loadSessionAttendance(openOne.id),
          rotateSessionToken(openOne.id),
        ]);
      }

      if (!cancelled) setLoading(false);
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [profile, loadSessionAttendance, rotateSessionToken]);

  useEffect(() => {
    if (!activeSession?.is_open) return;

    const rotateInterval = window.setInterval(() => {
      void rotateSessionToken(activeSession.id);
    }, 30_000);

    return () => window.clearInterval(rotateInterval);
  }, [activeSession?.id, activeSession?.is_open, rotateSessionToken]);

  useEffect(() => {
    if (!tokenExpiresAt || !activeSession?.is_open) {
      setSecondsLeft(0);
      return;
    }

    const tick = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((tokenExpiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
    }, 500);

    return () => window.clearInterval(tick);
  }, [tokenExpiresAt, activeSession?.is_open]);

  useEffect(() => {
    if (!activeSession?.id) return;

    const channel = supabase
      .channel(`attendance-${activeSession.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'attendance',
          filter: `session_id=eq.${activeSession.id}`,
        },
        () => {
          void loadSessionAttendance(activeSession.id);
        },
      )
      .subscribe();

    const pollInterval = window.setInterval(() => {
      void loadSessionAttendance(activeSession.id);
    }, 10_000);

    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(pollInterval);
    };
  }, [activeSession?.id, loadSessionAttendance]);

  async function startSessionFromParams(params: {
    roomId: string;
    subjectName: string;
    sectionName: string;
    assignmentId: string | null;
  }) {
    if (!profile) return;
    setError(null);
    setStarting(true);

    try {
      const { data: created, error: insertErr } = await supabase
        .from('class_sessions')
        .insert({
          room_id: params.roomId,
          teacher_id: profile.id,
          subject: params.subjectName,
          section: params.sectionName || null,
          assignment_id: params.assignmentId,
          started_at: new Date().toISOString(),
          is_open: true,
        })
        .select(SESSION_SAFE_COLUMNS)
        .single();

      if (insertErr || !created) {
        throw new Error(insertErr?.message ?? 'Could not start class session.');
      }

      const session = created as ClassSessionSafe;
      setActiveSession(session);
      setAttendanceRows([]);
      setSubject('');
      showToast('Class session started! Rotating QR is live.', 'success');
      await rotateSessionToken(session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start session.');
    } finally {
      setStarting(false);
    }
  }

  async function handleStartSession(e: FormEvent) {
    e.preventDefault();
    if (!selectedRoomId || !subject.trim()) return;
    await startSessionFromParams({
      roomId: selectedRoomId,
      subjectName: subject.trim(),
      sectionName: section.trim() || 'A',
      assignmentId: selectedAssignmentId || null,
    });
  }

  async function handleEndSession() {
    if (!activeSession) return;
    setError(null);
    setEnding(true);

    try {
      const endedAt = new Date().toISOString();
      const { data: updated, error: updateErr } = await supabase
        .from('class_sessions')
        .update({ is_open: false, ended_at: endedAt })
        .eq('id', activeSession.id)
        .select(SESSION_SAFE_COLUMNS)
        .single();

      if (updateErr) throw new Error(updateErr.message);

      setActiveSession(null);
      setLiveToken(null);
      setTokenExpiresAt(null);
      setPastSessions((prev) => [updated as ClassSessionSafe, ...prev]);
      showToast('Class session closed.', 'info');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end session.');
    } finally {
      setEnding(false);
    }
  }

  function exportAttendanceRowsCsv(
    session: ClassSessionSafe,
    rows: AttendanceWithStudent[],
  ) {
    const room = roomById.get(session.room_id);
    const headers = [
      'Roll No',
      'Student Name',
      'Department',
      'Subject',
      'Section',
      'Room',
      'Marked At',
      'Distance (m)',
      'GPS Accuracy (m)',
      'Face Score (Euclidean)',
      'Status',
    ];

    const dataRows = rows.map((r) => [
      r.student?.roll_no ?? '',
      r.student?.name ?? '',
      r.student?.department ?? '',
      session.subject,
      session.section ?? '',
      room ? `${room.code} (${room.name})` : session.room_id,
      new Date(r.marked_at).toISOString(),
      Math.round(r.distance_m),
      r.accuracy_m !== null ? Math.round(r.accuracy_m) : '',
      r.face_score.toFixed(4),
      r.status,
    ]);

    const dateSlug = session.started_at.slice(0, 10);
    const roomSlug = (room?.code ?? 'room').replace(/[^a-zA-Z0-9_-]/g, '_');
    const subjectSlug = session.subject.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
    downloadCsvFile(
      `attendance_${roomSlug}_${subjectSlug}_${dateSlug}.csv`,
      buildCsvContent(headers, dataRows),
    );
  }

  async function handleExportPastSession(session: ClassSessionSafe) {
    const { data, error: err } = await supabase
      .from('attendance')
      .select(
        'id, session_id, student_id, marked_at, lat, lng, accuracy_m, distance_m, face_score, status, student:profiles(roll_no, name, department)',
      )
      .eq('session_id', session.id)
      .order('marked_at', { ascending: true });

    if (err) {
      setError(err.message);
      return;
    }

    exportAttendanceRowsCsv(
      session,
      (data as unknown as AttendanceWithStudent[]) ?? [],
    );
  }

  if (!profile) return null;

  if (loading) {
    return <CardSkeleton rows={5} />;
  }

  const activeRoom = activeSession ? roomById.get(activeSession.room_id) : null;
  const rotatingQrUrl =
    activeSession && liveToken
      ? `${window.location.origin}/class/${activeSession.room_id}?token=${encodeURIComponent(liveToken)}`
      : '';
  const staticRoomQrUrl = activeSession
    ? `${window.location.origin}/class/${activeSession.room_id}`
    : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-purple-600">
            Faculty Portal {profile.department ? `· ${profile.department}` : ''}
          </p>
          <h1 className="text-2xl font-bold text-slate-900">Teacher Dashboard</h1>
        </div>
      </div>

      {/* Assigned Overview Cards */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Assigned Classes</span>
            <Calendar className="h-4 w-4 text-purple-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{assignments.length}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Assigned Subjects</span>
            <BookOpen className="h-4 w-4 text-purple-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {assignedSubjects.length}
          </p>
          {assignedSubjects.length > 0 && (
            <p className="mt-1 truncate text-xs text-slate-500">
              {assignedSubjects.map((s) => s.code).join(', ')}
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Assigned Sections</span>
            <Layers className="h-4 w-4 text-purple-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {assignedSections.length}
          </p>
          {assignedSections.length > 0 && (
            <p className="mt-1 truncate text-xs text-slate-500">
              Sections: {assignedSections.join(', ')}
            </p>
          )}
        </div>
      </section>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Today's Assigned Classes quick launch */}
      {!activeSession && assignments.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">
            Today&apos;s Assigned Classes
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            One-click start attendance for your assigned subjects, rooms, and sections.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {assignments.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-purple-700">
                    <span>{a.subject?.code ?? 'SUB'}</span>
                    <span className="rounded bg-purple-100 px-1.5 py-0.5">
                      Sec {a.section}
                    </span>
                  </div>
                  <p className="mt-1 font-semibold text-slate-900">
                    {a.subject?.name ?? 'Assigned Subject'}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {a.room ? `${a.room.code} · ${a.room.name}` : a.room_id}
                    {a.schedule_day ? ` · ${a.schedule_day}` : ''}
                    {a.start_time ? ` ${a.start_time.slice(0, 5)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={starting}
                  onClick={() =>
                    void startSessionFromParams({
                      roomId: a.room_id,
                      subjectName: a.subject
                        ? `${a.subject.code} — ${a.subject.name}`
                        : 'Class Session',
                      sectionName: a.section,
                      assignmentId: a.id,
                    })
                  }
                  className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Start Attendance</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {!activeSession ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">
            Start Ad-Hoc Class Session
          </h2>
          {rooms.length === 0 ? (
            <p className="mt-3 text-sm text-amber-700">
              No classrooms configured yet. Ask an administrator to add rooms first.
            </p>
          ) : (
            <form onSubmit={handleStartSession} className="mt-4 grid gap-4 sm:grid-cols-4">
              <div>
                <label
                  htmlFor="room-select"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500"
                >
                  Classroom
                </label>
                <select
                  id="room-select"
                  value={selectedRoomId}
                  onChange={(e) => {
                    setSelectedRoomId(e.target.value);
                    setSelectedAssignmentId('');
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-purple-500 focus:outline-none"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name} ({r.radius_m}m)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="subject-input"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500"
                >
                  Subject
                </label>
                <input
                  id="subject-input"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. CS301 — Algorithms"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="section-input"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500"
                >
                  Section
                </label>
                <input
                  id="section-input"
                  type="text"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="A"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm uppercase focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={starting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-60 transition"
                >
                  {starting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  <span>{starting ? 'Starting...' : 'Start Session'}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left column: Rotating Token QR */}
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
                  Session Open
                </span>
                <h2 className="mt-2 text-lg font-bold text-slate-900">
                  {activeSession.subject}
                  {activeSession.section ? ` · Sec ${activeSession.section}` : ''}
                </h2>
                <p className="text-sm text-slate-600">
                  {activeRoom ? `${activeRoom.code} · ${activeRoom.name}` : 'Classroom'} · Started{' '}
                  {new Date(activeSession.started_at).toLocaleTimeString()}
                </p>
              </div>

              <button
                type="button"
                disabled={ending}
                onClick={() => void handleEndSession()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                {ending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                <span>End Session</span>
              </button>
            </div>

            <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-5">
              {rotatingQrUrl ? (
                <div className="rounded-xl bg-white p-3 shadow-xs">
                  <QRCodeSVG value={rotatingQrUrl} size={220} level="M" />
                </div>
              ) : (
                <div className="flex h-[244px] w-[244px] items-center justify-center rounded-xl bg-white">
                  <Loader2 className="h-7 w-7 animate-spin text-purple-600" />
                </div>
              )}

              <div className="mt-4 w-full text-center">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Live Rotating Token
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-[0.22em] text-purple-700">
                  {liveToken ?? '--------'}
                </p>

                <div className="mt-3 flex items-center justify-center gap-2 text-xs text-slate-600">
                  <Clock className="h-3.5 w-3.5 text-purple-600" />
                  <span>Expires server-side in {secondsLeft}s</span>
                </div>

                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-purple-600 transition-all duration-500"
                    style={{ width: `${Math.min(100, (secondsLeft / 32) * 100)}%` }}
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={rotating}
                  onClick={() => void rotateSessionToken(activeSession.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${rotating ? 'animate-spin' : ''}`} />
                  <span>Rotate Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowStaticRoomQr((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>{showStaticRoomQr ? 'Hide Room QR' : 'Show Room Wall QR'}</span>
                </button>
              </div>

              {showStaticRoomQr && staticRoomQrUrl && (
                <div className="mt-4 w-full rounded-xl border border-slate-200 bg-white p-3 text-center">
                  <p className="mb-2 text-xs font-medium text-slate-600">
                    Static Classroom Link (<code className="text-[11px]">/class/{activeSession.room_id}</code>)
                  </p>
                  <div className="inline-block rounded-lg bg-white p-2">
                    <QRCodeSVG value={staticRoomQrUrl} size={120} level="M" />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Right column: Live Attendance List (NO student emails) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-purple-600" />
                <h2 className="text-lg font-semibold text-slate-900">
                  Live Present Students ({attendanceRows.length})
                </h2>
              </div>

              <button
                type="button"
                disabled={attendanceRows.length === 0}
                onClick={() => exportAttendanceRowsCsv(activeSession, attendanceRows)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                <span>Export CSV</span>
              </button>
            </div>

            {attendanceRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500">
                Waiting for students to scan the live QR and complete face + GPS check-in...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-3">Roll No</th>
                      <th className="py-2.5 pr-3">Name</th>
                      <th className="py-2.5 pr-3">Time</th>
                      <th className="py-2.5 pr-3">Distance</th>
                      <th className="py-2.5 pr-3">Face Dist</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {attendanceRows.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-slate-800">
                          {row.student?.roll_no ?? '—'}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900">
                          {row.student?.name ?? row.student_id}
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-600">
                          {new Date(row.marked_at).toLocaleTimeString()}
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-700">
                          {Math.round(row.distance_m)} m
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-700">
                          {row.face_score.toFixed(3)}
                        </td>
                        <td className="py-2.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                            <CheckCircle2 className="h-3 w-3" />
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
        </div>
      )}

      {/* Attendance History & Reports */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="mb-4 text-base font-bold text-slate-900">
          Attendance History &amp; Reports
        </h2>
        {pastSessions.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            No completed sessions yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Subject / Section</th>
                  <th className="py-2 pr-4">Room</th>
                  <th className="py-2 pr-4">Started</th>
                  <th className="py-2 pr-4">Ended</th>
                  <th className="py-2 text-right">Report CSV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pastSessions.map((sess) => {
                  const room = roomById.get(sess.room_id);
                  return (
                    <tr key={sess.id}>
                      <td className="py-2.5 pr-4 font-medium text-slate-900">
                        {sess.subject}
                        {sess.section ? (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                            Sec {sess.section}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600">
                        {room ? `${room.code} — ${room.name}` : sess.room_id}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        {new Date(sess.started_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        {sess.ended_at ? new Date(sess.ended_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleExportPastSession(sess)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Export CSV</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
