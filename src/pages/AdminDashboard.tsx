import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  BookOpen,
  ClipboardList,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  MapPin,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { requestBrowserGps } from '../lib/geo';
import {
  buildCsvContent,
  downloadCsvFile,
  generateInternalStudentEmail,
  parseStudentsMasterCsv,
  type ParsedStudentMasterRow,
} from '../lib/csv';
import { useToast } from '../components/Toast';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { KpiGridSkeleton } from '../components/Skeleton';
import { Pagination } from '../components/Pagination';
import type {
  AccountStatus,
  AuditLogEntry,
  Profile,
  Room,
  StudentMaster,
  Subject,
  TeachingAssignment,
} from '../types/database';

type AdminSection =
  | 'overview'
  | 'approvals'
  | 'students'
  | 'teachers'
  | 'attendance'
  | 'classes'
  | 'reports'
  | 'settings';

interface TemplateMeta {
  user_id: string;
  frame_count: number;
  created_at: string;
}

// SECURITY: Never query or display student internal email in attendance records.
interface ReportAttendanceRow {
  id: string;
  student_id: string;
  marked_at: string;
  distance_m: number;
  face_score: number;
  status: string;
  student: { roll_no: string | null; name: string; department: string | null } | null;
  session: { subject: string; section: string | null; room_id: string } | null;
}

interface ReviewDialogState {
  open: boolean;
  user: Profile | null;
  action: 'approve' | 'reject';
}

const PAGE_SIZE = 10;

export function AdminDashboard() {
  const { profile: currentAdmin } = useAuth();
  const { showToast } = useToast();

  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Core state
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [templateMap, setTemplateMap] = useState<Map<string, TemplateMeta>>(new Map());
  const [roster, setRoster] = useState<StudentMaster[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [assignments, setAssignments] = useState<TeachingAssignment[]>([]);
  const [flaggedLogs, setFlaggedLogs] = useState<AuditLogEntry[]>([]);
  const [attendanceReports, setAttendanceReports] = useState<ReportAttendanceRow[]>([]);

  // Approval confirmation modal
  const [reviewDialog, setReviewDialog] = useState<ReviewDialogState>({
    open: false,
    user: null,
    action: 'approve',
  });
  const [reviewBusy, setReviewBusy] = useState(false);

  // Student Management filters + CSV
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState<AccountStatus | 'all'>('all');
  const [studentPage, setStudentPage] = useState(1);
  const [parsedCsv, setParsedCsv] = useState<ParsedStudentMasterRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');
  const [manualRoll, setManualRoll] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualDept, setManualDept] = useState('');
  const [manualBatch, setManualBatch] = useState('');
  const [addingMaster, setAddingMaster] = useState(false);

  // Teacher Management filters
  const [teacherSearch, setTeacherSearch] = useState('');
  const [teacherStatusFilter, setTeacherStatusFilter] = useState<AccountStatus | 'all'>('all');
  const [teacherPage, setTeacherPage] = useState(1);

  // Attendance Records filters
  const [attSearch, setAttSearch] = useState('');
  const [attRoomFilter, setAttRoomFilter] = useState('all');
  const [attPage, setAttPage] = useState(1);

  // Class & Subject Management state
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [roomCode, setRoomCode] = useState('');
  const [roomName, setRoomName] = useState('');
  const [roomLat, setRoomLat] = useState('');
  const [roomLng, setRoomLng] = useState('');
  const [roomRadius, setRoomRadius] = useState('50');
  const [savingRoom, setSavingRoom] = useState(false);
  const [gpsLocating, setGpsLocating] = useState(false);
  const [qrRoom, setQrRoom] = useState<Room | null>(null);
  const qrWrapperRef = useRef<HTMLDivElement | null>(null);

  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subDept, setSubDept] = useState('');
  const [savingSub, setSavingSub] = useState(false);

  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignRoomId, setAssignRoomId] = useState('');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignSection, setAssignSection] = useState('A');
  const assignDay = 'Mon/Wed/Fri';
  const [savingAssign, setSavingAssign] = useState(false);

  // Reports filters
  const [reasonFilter, setReasonFilter] = useState('all');
  const [logsPage, setLogsPage] = useState(1);

  const profileById = useMemo(() => {
    const m = new Map<string, Profile>();
    profiles.forEach((p) => m.set(p.id, p));
    return m;
  }, [profiles]);

  const roomById = useMemo(() => {
    const m = new Map<string, Room>();
    rooms.forEach((r) => m.set(r.id, r));
    return m;
  }, [rooms]);

  const subjectById = useMemo(() => {
    const m = new Map<string, Subject>();
    subjects.forEach((s) => m.set(s.id, s));
    return m;
  }, [subjects]);

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const [
        { data: profData, error: profErr },
        { data: tplData, error: tplErr },
        { data: rosterData, error: rosterErr },
        { data: roomData, error: roomErr },
        { data: subData, error: subErr },
        { data: assignData, error: assignErr },
        { data: logData, error: logErr },
        { data: attData, error: attErr },
      ] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('face_templates').select('user_id, frame_count, created_at'),
        supabase.from('students_master').select('*').order('roll_no', { ascending: true }).limit(500),
        supabase.from('rooms').select('*').order('code', { ascending: true }),
        supabase.from('subjects').select('*').order('code', { ascending: true }),
        supabase.from('teaching_assignments').select('*').order('created_at', { ascending: false }),
        supabase
          .from('audit_log')
          .select('*')
          .in('outcome', ['failed', 'blocked'])
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('attendance')
          .select(
            'id, student_id, marked_at, distance_m, face_score, status, student:profiles(roll_no, name, department), session:class_sessions(subject, section, room_id)',
          )
          .order('marked_at', { ascending: false })
          .limit(300),
      ]);

      const firstErr =
        profErr || tplErr || rosterErr || roomErr || subErr || assignErr || logErr || attErr;
      if (firstErr) throw new Error(firstErr.message);

      const loadedProfiles = (profData as Profile[] | null) ?? [];
      setProfiles(loadedProfiles);

      const tMap = new Map<string, TemplateMeta>();
      ((tplData as TemplateMeta[] | null) ?? []).forEach((t) => tMap.set(t.user_id, t));
      setTemplateMap(tMap);

      setRoster((rosterData as StudentMaster[] | null) ?? []);
      const loadedRooms = (roomData as Room[] | null) ?? [];
      setRooms(loadedRooms);
      const loadedSubjects = (subData as Subject[] | null) ?? [];
      setSubjects(loadedSubjects);
      setAssignments((assignData as TeachingAssignment[] | null) ?? []);
      setFlaggedLogs((logData as AuditLogEntry[] | null) ?? []);
      setAttendanceReports((attData as unknown as ReportAttendanceRow[] | null) ?? []);

      const activeTeachers = loadedProfiles.filter(
        (p) => p.role === 'teacher' && p.status === 'active',
      );
      if (activeTeachers.length > 0 && !assignTeacherId) {
        setAssignTeacherId(activeTeachers[0].id);
      }
      if (loadedRooms.length > 0 && !assignRoomId) {
        setAssignRoomId(loadedRooms[0].id);
      }
      if (loadedSubjects.length > 0 && !assignSubjectId) {
        setAssignSubjectId(loadedSubjects[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    } finally {
      setLoading(false);
    }
  }, [assignRoomId, assignSubjectId, assignTeacherId]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // Derived role groups & KPIs
  const students = useMemo(
    () => profiles.filter((p) => p.role === 'student'),
    [profiles],
  );
  const teachers = useMemo(
    () => profiles.filter((p) => p.role === 'teacher'),
    [profiles],
  );
  const pendingStudents = useMemo(
    () => students.filter((s) => s.status === 'pending'),
    [students],
  );
  const pendingTeachers = useMemo(
    () => teachers.filter((t) => t.status === 'pending'),
    [teachers],
  );
  const activeTeachers = useMemo(
    () => teachers.filter((t) => t.status === 'active'),
    [teachers],
  );

  const presentTodayCount = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const presentIds = new Set<string>();
    attendanceReports.forEach((r) => {
      if (new Date(r.marked_at).getTime() >= todayMs) {
        presentIds.add(r.student_id);
      }
    });
    return presentIds.size;
  }, [attendanceReports]);

  const activeStudentsCount = useMemo(
    () => students.filter((s) => s.status === 'active').length,
    [students],
  );
  const absentTodayCount = Math.max(0, activeStudentsCount - presentTodayCount);

  // Secure server-side Approve / Reject via Edge Function
  async function handleConfirmReview(reason?: string) {
    if (!reviewDialog.user) return;
    setReviewBusy(true);
    try {
      const res = await callEdgeFunction<{
        ok: boolean;
        status: AccountStatus;
        reviewedAt: string;
        reviewedBy: string;
        rejectionReason: string | null;
      }>('review-registration', {
        targetUserId: reviewDialog.user.id,
        action: reviewDialog.action,
        rejectionReason: reason,
      });

      setProfiles((prev) =>
        prev.map((p) =>
          p.id === reviewDialog.user!.id
            ? {
                ...p,
                status: res.status,
                reviewed_at: res.reviewedAt,
                reviewed_by: res.reviewedBy,
                rejection_reason: res.rejectionReason,
              }
            : p,
        ),
      );
      showToast(
        `${reviewDialog.user.name || 'User'} ${
          res.status === 'active' ? 'approved' : 'rejected'
        }.`,
        res.status === 'active' ? 'success' : 'info',
      );
      setReviewDialog({ open: false, user: null, action: 'approve' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Review failed.', 'error');
    } finally {
      setReviewBusy(false);
    }
  }

  async function handleResetEnrollment(userId: string, label: string) {
    try {
      const { error: rpcErr } = await supabase.rpc('admin_reset_enrollment', {
        target_user_id: userId,
      });
      if (rpcErr) throw new Error(rpcErr.message);

      setTemplateMap((prev) => {
        const next = new Map(prev);
        next.delete(userId);
        return next;
      });
      setProfiles((prev) =>
        prev.map((p) =>
          p.id === userId && p.role === 'student' ? { ...p, status: 'pending' } : p,
        ),
      );
      showToast(`Reset face enrollment for ${label}.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset enrollment.', 'error');
    }
  }

  // CSV handlers
  async function handleCsvFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { rows, errors } = parseStudentsMasterCsv(text);
    setParsedCsv(rows);
    setCsvErrors(errors);
  }

  async function handleUploadParsedCsv() {
    if (parsedCsv.length === 0) return;
    setUploadingCsv(true);
    try {
      const { error: upsertErr } = await supabase
        .from('students_master')
        .upsert(parsedCsv, { onConflict: 'roll_no' });
      if (upsertErr) throw new Error(upsertErr.message);

      showToast(`Imported/updated ${parsedCsv.length} student records.`, 'success');
      setParsedCsv([]);
      setCsvErrors([]);
      await loadAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'CSV import failed.', 'error');
    } finally {
      setUploadingCsv(false);
    }
  }

  async function handleAddManualMasterStudent(e: FormEvent) {
    e.preventDefault();
    const roll_no = manualRoll.trim().toUpperCase();
    const name = manualName.trim().replace(/\s+/g, ' ');
    if (!roll_no || !name) {
      showToast('Roll number and full name are required.', 'error');
      return;
    }

    if (roster.some((r) => r.roll_no.toUpperCase() === roll_no)) {
      showToast(`Duplicate roll number: ${roll_no} already exists in the master list.`, 'error');
      return;
    }

    setAddingMaster(true);
    try {
      const { error: insErr } = await supabase.from('students_master').insert({
        roll_no,
        name,
        college_email: generateInternalStudentEmail(roll_no),
        department: manualDept.trim() || null,
        batch: manualBatch.trim() || null,
      });
      if (insErr) {
        if (insErr.code === '23505') {
          throw new Error(`Duplicate roll number: ${roll_no} already exists.`);
        }
        throw new Error(insErr.message);
      }

      setManualRoll('');
      setManualName('');
      setManualDept('');
      setManualBatch('');
      showToast(`Added ${name} (${roll_no}) to college master list.`, 'success');
      await loadAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add student.', 'error');
    } finally {
      setAddingMaster(false);
    }
  }

  async function handleDeleteRosterRow(rollNo: string) {
    const { error: delErr } = await supabase
      .from('students_master')
      .delete()
      .eq('roll_no', rollNo);
    if (delErr) {
      showToast(delErr.message, 'error');
      return;
    }
    setRoster((prev) => prev.filter((r) => r.roll_no !== rollNo));
    showToast(`Removed ${rollNo} from master list.`, 'info');
  }

  // Room CRUD
  function resetRoomForm() {
    setEditingRoomId(null);
    setRoomCode('');
    setRoomName('');
    setRoomLat('');
    setRoomLng('');
    setRoomRadius('50');
  }

  async function handleUseCurrentGpsForRoom() {
    setGpsLocating(true);
    try {
      const pos = await requestBrowserGps();
      setRoomLat(pos.lat.toFixed(6));
      setRoomLng(pos.lng.toFixed(6));
      showToast(`Coordinates captured (±${Math.round(pos.accuracy)}m).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'GPS failed.', 'error');
    } finally {
      setGpsLocating(false);
    }
  }

  async function handleSaveRoom(e: FormEvent) {
    e.preventDefault();
    const lat = Number(roomLat);
    const lng = Number(roomLng);
    const radius_m = Math.round(Number(roomRadius));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast('Enter valid latitude and longitude.', 'error');
      return;
    }
    setSavingRoom(true);
    try {
      const payload = {
        code: roomCode.trim().toUpperCase(),
        name: roomName.trim(),
        lat,
        lng,
        radius_m,
      };
      if (editingRoomId) {
        const { error: updErr } = await supabase
          .from('rooms')
          .update(payload)
          .eq('id', editingRoomId);
        if (updErr) throw new Error(updErr.message);
        showToast(`Updated classroom ${payload.code}.`, 'success');
      } else {
        const { error: insErr } = await supabase.from('rooms').insert(payload);
        if (insErr) throw new Error(insErr.message);
        showToast(`Created classroom ${payload.code}.`, 'success');
      }
      resetRoomForm();
      await loadAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save room.', 'error');
    } finally {
      setSavingRoom(false);
    }
  }

  async function handleDeleteRoom(room: Room) {
    const { error: delErr } = await supabase.from('rooms').delete().eq('id', room.id);
    if (delErr) {
      showToast(delErr.message, 'error');
      return;
    }
    setRooms((prev) => prev.filter((r) => r.id !== room.id));
    showToast(`Deleted classroom ${room.code}.`, 'info');
  }

  // Subjects & Teaching Assignments CRUD
  async function handleAddSubject(e: FormEvent) {
    e.preventDefault();
    setSavingSub(true);
    try {
      const { error: insErr } = await supabase.from('subjects').insert({
        code: subCode.trim().toUpperCase(),
        name: subName.trim(),
        department: subDept.trim() || null,
      });
      if (insErr) throw new Error(insErr.message);
      setSubCode('');
      setSubName('');
      setSubDept('');
      showToast('Subject added.', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add subject.', 'error');
    } finally {
      setSavingSub(false);
    }
  }

  async function handleAddAssignment(e: FormEvent) {
    e.preventDefault();
    if (!assignTeacherId || !assignRoomId || !assignSubjectId) return;
    setSavingAssign(true);
    try {
      const { error: insErr } = await supabase.from('teaching_assignments').insert({
        teacher_id: assignTeacherId,
        room_id: assignRoomId,
        subject_id: assignSubjectId,
        section: assignSection.trim().toUpperCase() || 'A',
        schedule_day: assignDay.trim() || null,
      });
      if (insErr) throw new Error(insErr.message);
      showToast('Teaching assignment saved.', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to assign class.', 'error');
    } finally {
      setSavingAssign(false);
    }
  }

  async function handleDeleteAssignment(id: string) {
    const { error: delErr } = await supabase
      .from('teaching_assignments')
      .delete()
      .eq('id', id);
    if (delErr) {
      showToast(delErr.message, 'error');
      return;
    }
    setAssignments((prev) => prev.filter((a) => a.id !== id));
    showToast('Assignment removed.', 'info');
  }

  function downloadRoomQrSvg(room: Room) {
    const svgEl = qrWrapperRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgStr = new XMLSerializer().serializeToString(svgEl);
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `room_qr_${room.code}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Filtered & paginated lists
  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter((s) => {
      if (studentStatusFilter !== 'all' && s.status !== studentStatusFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.roll_no ?? '').toLowerCase().includes(q) ||
        (s.department ?? '').toLowerCase().includes(q)
      );
    });
  }, [students, studentSearch, studentStatusFilter]);

  const pagedStudents = filteredStudents.slice(
    (studentPage - 1) * PAGE_SIZE,
    studentPage * PAGE_SIZE,
  );

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    return teachers.filter((t) => {
      if (teacherStatusFilter !== 'all' && t.status !== teacherStatusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        (t.employee_id ?? '').toLowerCase().includes(q) ||
        (t.department ?? '').toLowerCase().includes(q)
      );
    });
  }, [teachers, teacherSearch, teacherStatusFilter]);

  const pagedTeachers = filteredTeachers.slice(
    (teacherPage - 1) * PAGE_SIZE,
    teacherPage * PAGE_SIZE,
  );

  const filteredAttendance = useMemo(() => {
    const q = attSearch.trim().toLowerCase();
    return attendanceReports.filter((a) => {
      if (attRoomFilter !== 'all' && a.session?.room_id !== attRoomFilter) return false;
      if (!q) return true;
      return (
        (a.student?.roll_no ?? '').toLowerCase().includes(q) ||
        (a.student?.name ?? '').toLowerCase().includes(q) ||
        (a.session?.subject ?? '').toLowerCase().includes(q)
      );
    });
  }, [attendanceReports, attSearch, attRoomFilter]);

  const pagedAttendance = filteredAttendance.slice(
    (attPage - 1) * PAGE_SIZE,
    attPage * PAGE_SIZE,
  );

  const filteredLogs = useMemo(() => {
    if (reasonFilter === 'all') return flaggedLogs;
    return flaggedLogs.filter((l) => (l.reason ?? '') === reasonFilter);
  }, [flaggedLogs, reasonFilter]);

  const pagedLogs = filteredLogs.slice(
    (logsPage - 1) * PAGE_SIZE,
    logsPage * PAGE_SIZE,
  );

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (r) =>
        r.roll_no.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q),
    );
  }, [roster, rosterSearch]);

  const totalPending = pendingStudents.length + pendingTeachers.length;

  const navItems: { id: AdminSection; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    {
      id: 'approvals',
      label: 'Pending Approvals',
      icon: <UserCheck className="h-4 w-4" />,
      badge: totalPending,
    },
    { id: 'students', label: 'Student Management', icon: <GraduationCap className="h-4 w-4" /> },
    { id: 'teachers', label: 'Teacher Management', icon: <Users className="h-4 w-4" /> },
    { id: 'attendance', label: 'Attendance Records', icon: <ClipboardList className="h-4 w-4" /> },
    { id: 'classes', label: 'Class & Subjects', icon: <BookOpen className="h-4 w-4" /> },
    {
      id: 'reports',
      label: 'Reports & Flags',
      icon: <ShieldAlert className="h-4 w-4" />,
      badge: flaggedLogs.length,
    },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  if (loading) {
    return <KpiGridSkeleton count={6} />;
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      {/* Sidebar navigation */}
      <aside className="w-full shrink-0 lg:w-64">
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="mb-2 px-3 pt-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Admin Console
            </p>
          </div>
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-medium transition ${
                  section === item.id
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      section === item.id
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </aside>

      {/* Main content */}
      <div className="min-w-0 flex-1 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {navItems.find((n) => n.id === section)?.label}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Manage campus users, approvals, classrooms, and verified attendance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAllData()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {/* OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <KpiCard label="Total Students" value={students.length} tone="indigo" />
              <KpiCard label="Total Teachers" value={teachers.length} tone="indigo" />
              <KpiCard label="Total Present Today" value={presentTodayCount} tone="emerald" />
              <KpiCard label="Total Absent Today" value={absentTodayCount} tone="slate" />
              <KpiCard
                label="Pending Student Requests"
                value={pendingStudents.length}
                tone="amber"
                onClick={() => setSection('approvals')}
              />
              <KpiCard
                label="Pending Teacher Requests"
                value={pendingTeachers.length}
                tone="amber"
                onClick={() => setSection('approvals')}
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    Pending Approvals Queue
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('approvals')}
                    className="text-xs font-semibold text-purple-600 hover:text-purple-700"
                  >
                    Review all ({totalPending}) →
                  </button>
                </div>
                {totalPending === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    All student and teacher requests have been reviewed.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-slate-100 text-sm">
                    {[...pendingTeachers, ...pendingStudents].slice(0, 5).map((u) => (
                      <li key={u.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-semibold text-slate-900">{u.name || '—'}</p>
                          <p className="text-xs text-slate-500">
                            {u.role.toUpperCase()} · {u.roll_no ?? u.employee_id ?? '—'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSection('approvals')}
                          className="rounded-lg bg-purple-50 px-2.5 py-1 text-xs font-semibold text-purple-700 hover:bg-purple-100"
                        >
                          Review
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    Recent Security Flags
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('reports')}
                    className="text-xs font-semibold text-purple-600 hover:text-purple-700"
                  >
                    View all →
                  </button>
                </div>
                {flaggedLogs.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No security blocks or failed attempts logged.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-slate-100 text-xs">
                    {flaggedLogs.slice(0, 5).map((l) => (
                      <li key={l.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <span className="font-semibold text-slate-800">{l.action}</span>
                          <span className="ml-2 text-slate-500">
                            {new Date(l.created_at).toLocaleString()}
                          </span>
                        </div>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                          {l.reason ?? l.outcome}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PENDING APPROVALS */}
        {section === 'approvals' && (
          <div className="space-y-6">
            {/* Pending Teachers */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Pending Teachers ({pendingTeachers.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Verify faculty employee IDs and official college emails before granting access.
                  </p>
                </div>
              </div>

              {pendingTeachers.length === 0 ? (
                <EmptyState icon={<Clock className="h-6 w-6" />} text="No pending teacher requests." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2.5 pr-3">Name</th>
                        <th className="py-2.5 pr-3">Employee ID</th>
                        <th className="py-2.5 pr-3">Email</th>
                        <th className="py-2.5 pr-3">Department / Designation</th>
                        <th className="py-2.5 pr-3">Registered</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pendingTeachers.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 pr-3 font-semibold text-slate-900">
                            {t.name || '—'}
                          </td>
                          <td className="py-3 pr-3 font-mono text-xs font-semibold">
                            {t.employee_id ?? '—'}
                          </td>
                          <td className="py-3 pr-3 text-xs text-slate-600">{t.email}</td>
                          <td className="py-3 pr-3 text-xs text-slate-600">
                            {t.department ?? '—'}
                            {t.designation ? ` · ${t.designation}` : ''}
                          </td>
                          <td className="py-3 pr-3 text-xs text-slate-500">
                            {new Date(t.created_at).toLocaleDateString()}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewDialog({ open: true, user: t, action: 'approve' })
                                }
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewDialog({ open: true, user: t, action: 'reject' })
                                }
                                className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                              >
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Pending Students (NO student email displayed) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="mb-4">
                <h2 className="text-base font-bold text-slate-900">
                  Pending Students ({pendingStudents.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Students must complete 6-frame face enrollment before approval.
                </p>
              </div>

              {pendingStudents.length === 0 ? (
                <EmptyState icon={<Clock className="h-6 w-6" />} text="No pending student requests." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2.5 pr-3">Name</th>
                        <th className="py-2.5 pr-3">Roll Number</th>
                        <th className="py-2.5 pr-3">Department</th>
                        <th className="py-2.5 pr-3">Registered</th>
                        <th className="py-2.5 pr-3">Face Enrollment</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pendingStudents.map((s) => {
                        const tpl = templateMap.get(s.id);
                        return (
                          <tr key={s.id}>
                            <td className="py-3 pr-3 font-semibold text-slate-900">
                              {s.name || '—'}
                            </td>
                            <td className="py-3 pr-3 font-mono text-xs font-semibold">
                              {s.roll_no ?? '—'}
                            </td>
                            <td className="py-3 pr-3 text-xs text-slate-600">
                              {s.department ?? '—'}
                            </td>
                            <td className="py-3 pr-3 text-xs text-slate-500">
                              {new Date(s.created_at).toLocaleDateString()}
                            </td>
                            <td className="py-3 pr-3 text-xs">
                              {tpl ? (
                                <span className="font-semibold text-emerald-700">
                                  ✓ {tpl.frame_count} embeddings
                                </span>
                              ) : (
                                <span className="text-amber-700">Not enrolled</span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={!tpl}
                                  title={
                                    !tpl
                                      ? 'Student must complete face enrollment first'
                                      : 'Approve student'
                                  }
                                  onClick={() =>
                                    setReviewDialog({ open: true, user: s, action: 'approve' })
                                  }
                                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReviewDialog({ open: true, user: s, action: 'reject' })
                                  }
                                  className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                >
                                  Reject
                                </button>
                              </div>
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
        )}

        {/* STUDENT MANAGEMENT */}
        {section === 'students' && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'pending', 'active', 'rejected'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setStudentStatusFilter(st);
                        setStudentPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase ${
                        studentStatusFilter === st
                          ? 'bg-purple-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={studentSearch}
                  onChange={(e) => {
                    setStudentSearch(e.target.value);
                    setStudentPage(1);
                  }}
                  placeholder="Search roll no, name, or department..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm sm:w-64 focus:border-purple-500 focus:outline-none"
                />
              </div>

              {pagedStudents.length === 0 ? (
                <EmptyState icon={<GraduationCap className="h-6 w-6" />} text="No students match your filters." />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2.5 pr-3">Roll No</th>
                          <th className="py-2.5 pr-3">Name</th>
                          <th className="py-2.5 pr-3">Department</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 pr-3">Biometrics</th>
                          <th className="py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedStudents.map((s) => {
                          const tpl = templateMap.get(s.id);
                          return (
                            <tr key={s.id}>
                              <td className="py-3 pr-3 font-mono text-xs font-semibold">
                                {s.roll_no ?? '—'}
                              </td>
                              <td className="py-3 pr-3 font-semibold text-slate-900">
                                {s.name || '—'}
                              </td>
                              <td className="py-3 pr-3 text-xs text-slate-600">
                                {s.department ?? '—'}
                              </td>
                              <td className="py-3 pr-3">
                                <StatusBadge status={s.status} />
                              </td>
                              <td className="py-3 pr-3 text-xs">
                                {tpl ? (
                                  <span className="text-emerald-700 font-medium">
                                    ✓ {tpl.frame_count} embeddings
                                  </span>
                                ) : (
                                  <span className="text-amber-700">Not enrolled</span>
                                )}
                              </td>
                              <td className="py-3 text-right">
                                <div className="inline-flex gap-1.5">
                                  {s.status !== 'active' && (
                                    <button
                                      type="button"
                                      disabled={!tpl}
                                      onClick={() =>
                                        setReviewDialog({ open: true, user: s, action: 'approve' })
                                      }
                                      className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                                    >
                                      Approve
                                    </button>
                                  )}
                                  {s.status !== 'rejected' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReviewDialog({ open: true, user: s, action: 'reject' })
                                      }
                                      className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                    >
                                      Reject
                                    </button>
                                  )}
                                  {tpl && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleResetEnrollment(s.id, s.roll_no ?? s.name)
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>Reset Face</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={studentPage}
                    totalItems={filteredStudents.length}
                    pageSize={PAGE_SIZE}
                    onPageChange={setStudentPage}
                  />
                </>
              )}
            </section>

            {/* College Master List Management */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    College Master List (<code className="rounded bg-slate-100 px-1">students_master</code>)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Add students manually or upload CSV (<code>roll_no, name, department, batch</code>) to authorize student sign-ups.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsvFile(
                        'students_master_template.csv',
                        buildCsvContent(
                          ['roll_no', 'name', 'department', 'batch'],
                          [['CS2026003', 'Neha Verma', 'CS', '2026']],
                        ),
                      )
                    }
                    className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Sample CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={roster.length === 0}
                    onClick={() =>
                      downloadCsvFile(
                        `students_master_${new Date().toISOString().slice(0, 10)}.csv`,
                        buildCsvContent(
                          ['roll_no', 'name', 'department', 'batch'],
                          roster.map((r) => [
                            r.roll_no,
                            r.name,
                            r.department ?? '',
                            r.batch ?? '',
                          ]),
                        ),
                      )
                    }
                    className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Manual Add Individual Student */}
              <form
                onSubmit={handleAddManualMasterStudent}
                className="mt-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-5"
              >
                <input
                  type="text"
                  required
                  value={manualRoll}
                  onChange={(e) => setManualRoll(e.target.value)}
                  placeholder="Roll No (e.g. CS2026010)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs uppercase focus:border-purple-500 focus:outline-none"
                />
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Official Full Name"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-purple-500 focus:outline-none sm:col-span-2"
                />
                <input
                  type="text"
                  value={manualDept}
                  onChange={(e) => setManualDept(e.target.value)}
                  placeholder="Department (opt.)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-purple-500 focus:outline-none"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualBatch}
                    onChange={(e) => setManualBatch(e.target.value)}
                    placeholder="Batch"
                    className="w-20 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-purple-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={addingMaster}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                  >
                    {addingMaster ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    <span>Add</span>
                  </button>
                </div>
              </form>

              <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:border-purple-400">
                <Upload className="h-5 w-5 text-purple-600" />
                <span className="mt-1.5 text-sm font-medium text-slate-700">
                  Select a .csv file to preview and import
                </span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void handleCsvFileChange(e)}
                  className="hidden"
                />
              </label>

              {csvErrors.length > 0 && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {csvErrors.slice(0, 5).map((m, idx) => (
                    <div key={idx}>{m}</div>
                  ))}
                </div>
              )}

              {parsedCsv.length > 0 && (() => {
                const existingSet = new Set(roster.map((r) => r.roll_no.toUpperCase()));
                const dupCount = parsedCsv.filter((r) => existingSet.has(r.roll_no)).length;
                const newCount = parsedCsv.length - dupCount;
                return (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-200 bg-purple-50 p-3">
                    <span className="text-xs font-semibold text-purple-900">
                      {newCount} new row(s)
                      {dupCount > 0 ? ` · ${dupCount} existing roll number(s) will update` : ''}
                    </span>
                    <button
                      type="button"
                      disabled={uploadingCsv}
                      onClick={() => void handleUploadParsedCsv()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-700"
                    >
                      {uploadingCsv && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Import Now</span>
                    </button>
                  </div>
                );
              })()}

              <div className="mt-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Authorized Roll Numbers ({filteredRoster.length})
                  </span>
                  <input
                    type="search"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Search roll no or name..."
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div className="max-h-60 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="py-2 pr-3">Roll No</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">Dept / Batch</th>
                        <th className="py-2 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRoster.map((r) => (
                        <tr key={r.roll_no}>
                          <td className="py-2 pr-3 font-mono font-semibold">{r.roll_no}</td>
                          <td className="py-2 pr-3">{r.name}</td>
                          <td className="py-2 pr-3 text-slate-500">
                            {[r.department, r.batch].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteRosterRow(r.roll_no)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Remove from master list"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TEACHER MANAGEMENT */}
        {section === 'teachers' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'pending', 'active', 'rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setTeacherStatusFilter(st);
                      setTeacherPage(1);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase ${
                      teacherStatusFilter === st
                        ? 'bg-purple-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={teacherSearch}
                onChange={(e) => {
                  setTeacherSearch(e.target.value);
                  setTeacherPage(1);
                }}
                placeholder="Search name, email, employee ID..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm sm:w-64 focus:border-purple-500 focus:outline-none"
              />
            </div>

            {pagedTeachers.length === 0 ? (
              <EmptyState icon={<Users className="h-6 w-6" />} text="No teachers match your filters." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2.5 pr-3">Faculty</th>
                        <th className="py-2.5 pr-3">Employee ID</th>
                        <th className="py-2.5 pr-3">Department / Designation</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedTeachers.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900">{t.name || '—'}</div>
                            <div className="text-xs text-slate-500">{t.email}</div>
                          </td>
                          <td className="py-3 pr-3 font-mono text-xs font-semibold">
                            {t.employee_id ?? '—'}
                          </td>
                          <td className="py-3 pr-3 text-xs text-slate-600">
                            {t.department ?? '—'}
                            {t.designation ? ` · ${t.designation}` : ''}
                          </td>
                          <td className="py-3 pr-3">
                            <StatusBadge status={t.status} />
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex gap-1.5">
                              {t.status !== 'active' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReviewDialog({ open: true, user: t, action: 'approve' })
                                  }
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  Approve
                                </button>
                              )}
                              {t.status !== 'rejected' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReviewDialog({ open: true, user: t, action: 'reject' })
                                  }
                                  className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={teacherPage}
                  totalItems={filteredTeachers.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setTeacherPage}
                />
              </>
            )}
          </section>
        )}

        {/* ATTENDANCE RECORDS (NO STUDENT EMAIL) */}
        {section === 'attendance' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-2">
                <input
                  type="search"
                  value={attSearch}
                  onChange={(e) => {
                    setAttSearch(e.target.value);
                    setAttPage(1);
                  }}
                  placeholder="Search roll no, student, subject..."
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-purple-500 focus:outline-none"
                />
                <select
                  value={attRoomFilter}
                  onChange={(e) => {
                    setAttRoomFilter(e.target.value);
                    setAttPage(1);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
                >
                  <option value="all">All rooms</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={filteredAttendance.length === 0}
                onClick={() =>
                  downloadCsvFile(
                    `attendance_records_${new Date().toISOString().slice(0, 10)}.csv`,
                    buildCsvContent(
                      ['Marked At', 'Roll No', 'Name', 'Department', 'Room', 'Subject', 'Section', 'Distance (m)', 'Face Score', 'Status'],
                      filteredAttendance.map((a) => {
                        const rm = a.session?.room_id ? roomById.get(a.session.room_id) : null;
                        return [
                          new Date(a.marked_at).toISOString(),
                          a.student?.roll_no ?? '',
                          a.student?.name ?? '',
                          a.student?.department ?? '',
                          rm?.code ?? a.session?.room_id ?? '',
                          a.session?.subject ?? '',
                          a.session?.section ?? '',
                          Math.round(a.distance_m),
                          a.face_score.toFixed(4),
                          a.status,
                        ];
                      }),
                    ),
                  )
                }
                className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
            </div>

            {pagedAttendance.length === 0 ? (
              <EmptyState icon={<FileSpreadsheet className="h-6 w-6" />} text="No attendance records found." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Marked At</th>
                        <th className="py-2 pr-3">Roll No</th>
                        <th className="py-2 pr-3">Student</th>
                        <th className="py-2 pr-3">Room / Subject</th>
                        <th className="py-2 pr-3">Distance</th>
                        <th className="py-2">Face Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedAttendance.map((row) => {
                        const rm = row.session?.room_id
                          ? roomById.get(row.session.room_id)
                          : null;
                        return (
                          <tr key={row.id}>
                            <td className="py-2.5 pr-3 text-xs text-slate-600">
                              {new Date(row.marked_at).toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-xs font-semibold">
                              {row.student?.roll_no ?? '—'}
                            </td>
                            <td className="py-2.5 pr-3 font-medium text-slate-900">
                              {row.student?.name ?? '—'}
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-slate-700">
                              {rm ? `${rm.code} · ` : ''}
                              {row.session?.subject ?? ''}
                              {row.session?.section ? ` (Sec ${row.session.section})` : ''}
                            </td>
                            <td className="py-2.5 pr-3 text-xs">{Math.round(row.distance_m)} m</td>
                            <td className="py-2.5 text-xs">{row.face_score.toFixed(3)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={attPage}
                  totalItems={filteredAttendance.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setAttPage}
                />
              </>
            )}
          </section>
        )}

        {/* CLASS & SUBJECT MANAGEMENT */}
        {section === 'classes' && (
          <div className="space-y-6">
            {/* Rooms */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  {editingRoomId ? 'Edit Classroom' : 'Classrooms & Geofences'}
                </h2>
                <button
                  type="button"
                  disabled={gpsLocating}
                  onClick={() => void handleUseCurrentGpsForRoom()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-100"
                >
                  {gpsLocating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" />
                  )}
                  <span>Use Current GPS</span>
                </button>
              </div>

              <form onSubmit={handleSaveRoom} className="mt-4 grid gap-3 sm:grid-cols-5">
                <input
                  type="text"
                  required
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  placeholder="Code (LH-101)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase"
                />
                <input
                  type="text"
                  required
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Room Name"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
                />
                <input
                  type="number"
                  step="any"
                  required
                  value={roomLat}
                  onChange={(e) => setRoomLat(e.target.value)}
                  placeholder="Latitude"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  required
                  value={roomLng}
                  onChange={(e) => setRoomLng(e.target.value)}
                  placeholder="Longitude"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  min={5}
                  max={2000}
                  required
                  value={roomRadius}
                  onChange={(e) => setRoomRadius(e.target.value)}
                  placeholder="Radius (m)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <div className="flex gap-2 sm:col-span-4 sm:justify-end">
                  {editingRoomId && (
                    <button
                      type="button"
                      onClick={resetRoomForm}
                      className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingRoom}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{editingRoomId ? 'Update Room' : 'Add Room'}</span>
                  </button>
                </div>
              </form>

              <div className="mt-5 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Code</th>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Coordinates</th>
                      <th className="py-2 pr-3">Radius</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rooms.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold">{r.code}</td>
                        <td className="py-2.5 pr-3 font-medium">{r.name}</td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                          {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
                        </td>
                        <td className="py-2.5 pr-3 text-xs">{r.radius_m} m</td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setQrRoom(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <QrCode className="h-3.5 w-3.5 text-purple-600" />
                              <span>QR</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRoomId(r.id);
                                setRoomCode(r.code);
                                setRoomName(r.name);
                                setRoomLat(String(r.lat));
                                setRoomLng(String(r.lng));
                                setRoomRadius(String(r.radius_m));
                              }}
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRoom(r)}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Subjects */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <h2 className="text-base font-bold text-slate-900">Subjects Catalog</h2>
              <form onSubmit={handleAddSubject} className="mt-4 grid gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  required
                  value={subCode}
                  onChange={(e) => setSubCode(e.target.value)}
                  placeholder="Code (e.g. CS301)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase"
                />
                <input
                  type="text"
                  required
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="Subject Name"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={subDept}
                  onChange={(e) => setSubDept(e.target.value)}
                  placeholder="Department (optional)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={savingSub}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Subject</span>
                </button>
              </form>

              {subjects.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {subjects.map((s) => (
                    <span
                      key={s.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <strong className="font-mono text-purple-700">{s.code}</strong> · {s.name}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Teaching Assignments */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <h2 className="text-base font-bold text-slate-900">
                Assign Teachers to Classes &amp; Sections
              </h2>
              {activeTeachers.length === 0 || rooms.length === 0 || subjects.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  Ensure at least one active teacher, classroom, and subject exist before creating assignments.
                </p>
              ) : (
                <form onSubmit={handleAddAssignment} className="mt-4 grid gap-3 sm:grid-cols-5">
                  <select
                    value={assignTeacherId}
                    onChange={(e) => setAssignTeacherId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {activeTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.employee_id ?? t.email})
                      </option>
                    ))}
                  </select>
                  <select
                    value={assignSubjectId}
                    onChange={(e) => setAssignSubjectId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={assignRoomId}
                    onChange={(e) => setAssignRoomId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={assignSection}
                    onChange={(e) => setAssignSection(e.target.value)}
                    placeholder="Section (A)"
                    className="rounded-xl border border-slate-300 px-3 py-2 text-xs uppercase"
                  />
                  <button
                    type="submit"
                    disabled={savingAssign}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Assign</span>
                  </button>
                </form>
              )}

              {assignments.length > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Teacher</th>
                        <th className="py-2 pr-3">Subject</th>
                        <th className="py-2 pr-3">Room</th>
                        <th className="py-2 pr-3">Section</th>
                        <th className="py-2 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {assignments.map((a) => {
                        const tch = profileById.get(a.teacher_id);
                        const sub = subjectById.get(a.subject_id);
                        const rm = roomById.get(a.room_id);
                        return (
                          <tr key={a.id}>
                            <td className="py-2 pr-3 font-medium">{tch?.name ?? a.teacher_id}</td>
                            <td className="py-2 pr-3">
                              {sub ? `${sub.code} — ${sub.name}` : a.subject_id}
                            </td>
                            <td className="py-2 pr-3">{rm ? rm.code : a.room_id}</td>
                            <td className="py-2 pr-3 font-semibold">{a.section}</td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() => void handleDeleteAssignment(a.id)}
                                className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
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
        )}

        {/* REPORTS & FLAGGED ATTEMPTS */}
        {section === 'reports' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Flagged Attempts &amp; Audit Log ({filteredLogs.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Failed face verification, outside geofence, expired tokens, and rate limits.
                </p>
              </div>
              <select
                value={reasonFilter}
                onChange={(e) => {
                  setReasonFilter(e.target.value);
                  setLogsPage(1);
                }}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
              >
                <option value="all">All reasons</option>
                <option value="face_mismatch">face_mismatch</option>
                <option value="outside_geofence">outside_geofence</option>
                <option value="gps_accuracy_too_low">gps_accuracy_too_low</option>
                <option value="token_expired">token_expired</option>
                <option value="invalid_token">invalid_token</option>
                <option value="duplicate_attendance">duplicate_attendance</option>
                <option value="rate_limit_exceeded">rate_limit_exceeded</option>
              </select>
            </div>

            {pagedLogs.length === 0 ? (
              <EmptyState icon={<ShieldAlert className="h-6 w-6" />} text="No flagged attempts match this filter." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Time</th>
                        <th className="py-2 pr-3">User / IP</th>
                        <th className="py-2 pr-3">Action</th>
                        <th className="py-2 pr-3">Reason</th>
                        <th className="py-2">Metadata</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedLogs.map((log) => {
                        const usr = log.user_id ? profileById.get(log.user_id) : null;
                        return (
                          <tr key={log.id}>
                            <td className="py-2.5 pr-3 text-xs text-slate-600 whitespace-nowrap">
                              {new Date(log.created_at).toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 text-xs">
                              <div className="font-medium text-slate-800">
                                {usr ? `${usr.roll_no ?? usr.employee_id ?? usr.name}` : 'Anonymous'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {log.ip_address ?? 'unknown'}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-xs">{log.action}</td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                  log.outcome === 'blocked'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {log.reason ?? log.outcome}
                              </span>
                            </td>
                            <td className="py-2.5 font-mono text-[11px] text-slate-600">
                              {Object.keys(log.metadata ?? {}).length > 0
                                ? JSON.stringify(log.metadata)
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={logsPage}
                  totalItems={filteredLogs.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setLogsPage}
                />
              </>
            )}
          </section>
        )}

        {/* SETTINGS */}
        {section === 'settings' && (
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">
              System &amp; Security Configuration
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 text-sm">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Signed-In Administrator
                </p>
                <p className="mt-1 font-semibold text-slate-900">{currentAdmin?.name || 'Admin'}</p>
                <p className="text-xs text-slate-600">{currentAdmin?.email}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Origin Security Context
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {typeof window !== 'undefined' && window.isSecureContext
                    ? '✓ Secure Context (Camera & GPS Ready)'
                    : '⚠ Insecure HTTP Context'}
                </p>
                <p className="text-xs text-slate-600">
                  Thresholds (`FACE_MATCH_THRESHOLD`, `MAX_GPS_ACCURACY_M`) are configured via
                  Supabase Edge Function secrets.
                </p>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Approve / Reject Confirmation Dialog */}
      <ConfirmDialog
        open={reviewDialog.open}
        title={
          reviewDialog.action === 'approve'
            ? `Approve ${reviewDialog.user?.role ?? 'User'}?`
            : `Reject ${reviewDialog.user?.role ?? 'User'}?`
        }
        description={
          reviewDialog.action === 'approve'
            ? `Grant active access to ${reviewDialog.user?.name || 'this user'} (${
                reviewDialog.user?.roll_no ?? reviewDialog.user?.employee_id ?? ''
              }).`
            : `Deny access for ${reviewDialog.user?.name || 'this user'}. They will remain blocked from protected features.`
        }
        confirmLabel={reviewDialog.action === 'approve' ? 'Confirm Approve' : 'Confirm Reject'}
        confirmTone={reviewDialog.action === 'approve' ? 'primary' : 'danger'}
        showReasonInput={reviewDialog.action === 'reject'}
        reasonPlaceholder="Optional reason shown to the applicant (e.g. Invalid Employee ID)..."
        busy={reviewBusy}
        onConfirm={(reason) => void handleConfirmReview(reason)}
        onCancel={() => setReviewDialog({ open: false, user: null, action: 'approve' })}
      />

      {/* Room Static QR Modal */}
      {qrRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold text-slate-900">
                {qrRoom.code} — {qrRoom.name}
              </h3>
              <button
                type="button"
                onClick={() => setQrRoom(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div
              ref={qrWrapperRef}
              className="mx-auto inline-block rounded-xl border border-slate-200 bg-white p-4"
            >
              <QRCodeSVG
                value={`${window.location.origin}/class/${qrRoom.id}`}
                size={210}
                level="M"
              />
            </div>
            <p className="mt-3 break-all font-mono text-[11px] text-slate-500">
              {window.location.origin}/class/{qrRoom.id}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(
                    `${window.location.origin}/class/${qrRoom.id}`,
                  );
                  showToast(`Copied link for ${qrRoom.code}.`, 'info');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Link</span>
              </button>
              <button
                type="button"
                onClick={() => downloadRoomQrSvg(qrRoom)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white hover:bg-purple-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download SVG</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  tone,
  onClick,
}: {
  label: string;
  value: number;
  tone: 'indigo' | 'emerald' | 'amber' | 'slate';
  onClick?: () => void;
}) {
  const toneClasses =
    tone === 'emerald'
      ? 'text-emerald-600'
      : tone === 'amber'
        ? 'text-amber-600'
        : tone === 'indigo'
          ? 'text-purple-600'
          : 'text-slate-600';

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-xs transition ${
        onClick ? 'hover:border-purple-300 cursor-pointer' : ''
      }`}
    >
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className={`mt-2 text-3xl font-extrabold ${toneClasses}`}>{value}</p>
    </Tag>
  );
}

function StatusBadge({ status }: { status: AccountStatus }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
        status === 'active'
          ? 'bg-emerald-100 text-emerald-800'
          : status === 'pending'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-rose-100 text-rose-800'
      }`}
    >
      {status}
    </span>
  );
}

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 py-10 text-center text-slate-500">
      <div className="mb-2 text-slate-400">{icon}</div>
      <p className="text-sm">{text}</p>
    </div>
  );
}
