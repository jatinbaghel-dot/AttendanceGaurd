-- 002_rls_policies.sql
-- Row Level Security & Column Privileges for every table.

-- Ensure base schema and table grants exist for service_role and authenticated
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.students_master TO authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rooms TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.face_templates TO authenticated;
GRANT SELECT ON public.attendance TO authenticated;
GRANT SELECT ON public.audit_log TO authenticated;

-- Helper functions run as SECURITY DEFINER so RLS policies on other tables
-- can check the caller's role without hitting recursive RLS checks on profiles.
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_status()
RETURNS public.account_status
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT status FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() IN ('teacher', 'admin'), false);
$$;

-- Enable RLS on ALL tables
ALTER TABLE public.students_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 1. students_master
-- SECURITY: Only admins can manage/view the pre-loaded student roster.
-- Signup validation runs in the signup-student Edge Function via service_role.
-- ============================================================================
DROP POLICY IF EXISTS "Admins manage students_master" ON public.students_master;
CREATE POLICY "Admins manage students_master"
  ON public.students_master
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- 2. profiles
-- SECURITY: Users can read only their own profile. Teachers can read student
-- profiles only for students who have marked attendance in their sessions.
-- Only admins can update profiles (prevents self-promotion of role or status).
-- ============================================================================
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS "Admins read all profiles" ON public.profiles;
CREATE POLICY "Admins read all profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Teachers read attending student profiles" ON public.profiles;
CREATE POLICY "Teachers read attending student profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'teacher'
    AND EXISTS (
      SELECT 1
      FROM public.attendance a
      JOIN public.class_sessions cs ON cs.id = a.session_id
      WHERE a.student_id = profiles.id
        AND cs.teacher_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admins update profiles" ON public.profiles;
CREATE POLICY "Admins update profiles"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- 3. rooms
-- ============================================================================
DROP POLICY IF EXISTS "Authenticated users read rooms" ON public.rooms;
CREATE POLICY "Authenticated users read rooms"
  ON public.rooms
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins manage rooms" ON public.rooms;
CREATE POLICY "Admins manage rooms"
  ON public.rooms
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- 4. class_sessions
-- SECURITY: Revoke SELECT on current_token and token_expires_at from anon and
-- authenticated so students cannot read the live rotating token from Postgres.
-- Teachers receive the active token directly from the rotate-token Edge Function.
-- ============================================================================
REVOKE ALL ON public.class_sessions FROM anon, authenticated;
GRANT SELECT (id, room_id, teacher_id, subject, started_at, ended_at, is_open, created_at)
  ON public.class_sessions TO authenticated;
GRANT INSERT (room_id, teacher_id, subject, started_at, is_open)
  ON public.class_sessions TO authenticated;
GRANT UPDATE (is_open, ended_at)
  ON public.class_sessions TO authenticated;
GRANT DELETE
  ON public.class_sessions TO authenticated;

DROP POLICY IF EXISTS "Teachers read own sessions" ON public.class_sessions;
CREATE POLICY "Teachers read own sessions"
  ON public.class_sessions
  FOR SELECT
  TO authenticated
  USING (teacher_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Students read open sessions metadata" ON public.class_sessions;
CREATE POLICY "Students read open sessions metadata"
  ON public.class_sessions
  FOR SELECT
  TO authenticated
  USING (is_open = true);

DROP POLICY IF EXISTS "Teachers create own sessions" ON public.class_sessions;
CREATE POLICY "Teachers create own sessions"
  ON public.class_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_teacher_or_admin()
    AND public.current_user_status() = 'active'
    AND teacher_id = auth.uid()
  );

DROP POLICY IF EXISTS "Teachers update own sessions" ON public.class_sessions;
CREATE POLICY "Teachers update own sessions"
  ON public.class_sessions
  FOR UPDATE
  TO authenticated
  USING (teacher_id = auth.uid() OR public.is_admin())
  WITH CHECK (teacher_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Admins delete sessions" ON public.class_sessions;
CREATE POLICY "Admins delete sessions"
  ON public.class_sessions
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- ============================================================================
-- 5. face_templates
-- SECURITY: Students can read their own template metadata and insert their
-- initial template while account status is 'pending'. Once active, students
-- cannot overwrite their face template without an admin resetting enrollment.
-- ============================================================================
DROP POLICY IF EXISTS "Users read own face template" ON public.face_templates;
CREATE POLICY "Users read own face template"
  ON public.face_templates
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Pending students enroll face template" ON public.face_templates;
CREATE POLICY "Pending students enroll face template"
  ON public.face_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.current_user_role() = 'student'
    AND public.current_user_status() = 'pending'
  );

DROP POLICY IF EXISTS "Admins delete face templates for reset" ON public.face_templates;
CREATE POLICY "Admins delete face templates for reset"
  ON public.face_templates
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- ============================================================================
-- 6. attendance
-- SECURITY: NO INSERT/UPDATE/DELETE policies for anon or authenticated users.
-- Only the mark-attendance Edge Function (service_role) inserts records.
-- ============================================================================
DROP POLICY IF EXISTS "Students read own attendance" ON public.attendance;
CREATE POLICY "Students read own attendance"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (student_id = auth.uid());

DROP POLICY IF EXISTS "Teachers read session attendance" ON public.attendance;
CREATE POLICY "Teachers read session attendance"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.class_sessions cs
      WHERE cs.id = attendance.session_id
        AND cs.teacher_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admins read all attendance" ON public.attendance;
CREATE POLICY "Admins read all attendance"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- ============================================================================
-- 7. audit_log
-- SECURITY: Only admins can view audit_log; only service_role Edge Functions write to it.
-- ============================================================================
DROP POLICY IF EXISTS "Admins read audit_log" ON public.audit_log;
CREATE POLICY "Admins read audit_log"
  ON public.audit_log
  FOR SELECT
  TO authenticated
  USING (public.is_admin());
