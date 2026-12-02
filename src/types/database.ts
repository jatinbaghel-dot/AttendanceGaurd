export type UserRole = 'student' | 'teacher' | 'admin';
export type AccountStatus = 'pending' | 'active' | 'rejected';

export interface Profile {
  id: string;
  roll_no: string | null;
  email: string;
  name: string;
  employee_id: string | null;
  department: string | null;
  designation: string | null;
  role: UserRole;
  status: AccountStatus;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudentMaster {
  roll_no: string;
  name: string;
  college_email: string;
  department: string | null;
  batch: string | null;
  created_at: string;
}

export interface Room {
  id: string;
  code: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  created_at: string;
  updated_at: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  department: string | null;
  created_at: string;
}

export interface TeachingAssignment {
  id: string;
  teacher_id: string;
  room_id: string;
  subject_id: string;
  section: string;
  schedule_day: string | null;
  start_time: string | null;
  end_time: string | null;
  created_at: string;
}

export interface ClassSessionSafe {
  id: string;
  room_id: string;
  teacher_id: string;
  subject: string;
  section: string | null;
  assignment_id: string | null;
  started_at: string;
  ended_at: string | null;
  is_open: boolean;
  created_at: string;
}

export interface FaceTemplate {
  id: string;
  user_id: string;
  embeddings: number[][];
  frame_count: number;
  consent_accepted_at: string;
  created_at: string;
  updated_at: string;
}

export interface AttendanceRecord {
  id: string;
  session_id: string;
  student_id: string;
  marked_at: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  distance_m: number;
  face_score: number;
  status: 'present' | 'manual' | 'flagged';
}

export interface AuditLogEntry {
  id: string;
  user_id: string | null;
  session_id: string | null;
  room_id: string | null;
  action: string;
  outcome: 'success' | 'failed' | 'blocked';
  reason: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}
