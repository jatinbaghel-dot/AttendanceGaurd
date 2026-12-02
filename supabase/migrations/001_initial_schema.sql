-- 001_initial_schema.sql
-- Core schema for QR + Face + Location Attendance System.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Roles and account statuses
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('student', 'teacher', 'admin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.account_status AS ENUM ('pending', 'active', 'rejected');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Pre-loaded student roster uploaded by Admin via CSV.
-- SECURITY: Only admins and service_role Edge Functions may read this table,
-- preventing unauthorized scraping of college roll numbers and emails.
CREATE TABLE IF NOT EXISTS public.students_master (
  roll_no TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  college_email TEXT NOT NULL UNIQUE,
  department TEXT,
  batch TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. User profiles linked 1:1 to Supabase Auth users.
-- SECURITY: role defaults to 'student' and status defaults to 'pending'.
-- Only admins (or service_role) can activate accounts or promote roles.
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  roll_no TEXT UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role public.user_role NOT NULL DEFAULT 'student',
  status public.account_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Physical classrooms with geofence coordinates and radius.
CREATE TABLE IF NOT EXISTS public.rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 50 CHECK (radius_m > 0 AND radius_m <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Live and historical teacher class sessions.
-- SECURITY: current_token and token_expires_at are stored server-side and hidden
-- from student SELECTs via column-level REVOKE/GRANT in 002_rls_policies.sql.
CREATE TABLE IF NOT EXISTS public.class_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  teacher_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  subject TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  is_open BOOLEAN NOT NULL DEFAULT true,
  current_token TEXT,
  token_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Biometric face templates (128-D embeddings only; NEVER raw images or videos).
CREATE TABLE IF NOT EXISTS public.face_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  embeddings JSONB NOT NULL,
  frame_count INTEGER NOT NULL DEFAULT 0 CHECK (frame_count >= 0),
  consent_accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Verified attendance records.
-- SECURITY: UNIQUE(session_id, student_id) enforces one attendance record per student per session.
-- Only Edge Functions using service_role can insert into this table.
CREATE TABLE IF NOT EXISTS public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.class_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  distance_m DOUBLE PRECISION NOT NULL,
  face_score DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'manual', 'flagged')),
  CONSTRAINT attendance_unique_session_student UNIQUE (session_id, student_id)
);

-- 8. Security & verification audit trail (also powers server-side rate limiting).
CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  session_id UUID REFERENCES public.class_sessions(id) ON DELETE SET NULL,
  room_id UUID REFERENCES public.rooms(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failed', 'blocked')),
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Helpful indexes for attendance queries, open session lookup, and rate limiting
CREATE INDEX IF NOT EXISTS idx_profiles_roll_no ON public.profiles(roll_no);
CREATE INDEX IF NOT EXISTS idx_profiles_status_role ON public.profiles(status, role);
CREATE INDEX IF NOT EXISTS idx_class_sessions_room_open ON public.class_sessions(room_id, is_open);
CREATE INDEX IF NOT EXISTS idx_class_sessions_teacher ON public.class_sessions(teacher_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_session ON public.attendance(session_id, marked_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON public.attendance(student_id, marked_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_rate_limit ON public.audit_log(action, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_ip_rate_limit ON public.audit_log(action, ip_address, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_outcome ON public.audit_log(outcome, created_at DESC);

-- Automatic updated_at maintenance
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_rooms_updated_at ON public.rooms;
CREATE TRIGGER trg_rooms_updated_at
  BEFORE UPDATE ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_face_templates_updated_at ON public.face_templates;
CREATE TRIGGER trg_face_templates_updated_at
  BEFORE UPDATE ON public.face_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-create profile row when a new auth.users entry is created.
-- SECURITY: Never trust client-supplied raw_user_meta_data for role or status;
-- always initialize as ('student', 'pending').
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, name, role, status)
  VALUES (
    NEW.id,
    LOWER(NEW.email),
    COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''), ''),
    'student',
    'pending'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Enable Supabase Realtime for live teacher attendance monitoring
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
