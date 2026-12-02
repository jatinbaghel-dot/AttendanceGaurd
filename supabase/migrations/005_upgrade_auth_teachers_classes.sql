-- 005_upgrade_auth_teachers_classes.sql
-- Non-destructive upgrade migration:
-- 1. Adds teacher metadata & admin review columns to public.profiles.
-- 2. Adds public.subjects and public.teaching_assignments tables.
-- 3. Links public.class_sessions optionally to teaching_assignments & section.
-- 4. Adds RLS policies & grants while preserving all existing rows.

-- 1. Additive columns on public.profiles (all nullable; existing rows untouched)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS employee_id TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS designation TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_profiles_employee_id ON public.profiles(employee_id);

-- 2. Subjects catalog (managed by Admin)
CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  department TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Teaching assignments: assigns an active teacher to a room, subject, section, and schedule
CREATE TABLE IF NOT EXISTS public.teaching_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE RESTRICT,
  section TEXT NOT NULL DEFAULT 'A',
  schedule_day TEXT,
  start_time TIME,
  end_time TIME,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT teaching_assignments_unique UNIQUE (teacher_id, room_id, subject_id, section)
);

CREATE INDEX IF NOT EXISTS idx_teaching_assignments_teacher ON public.teaching_assignments(teacher_id);

-- 4. Additive columns on public.class_sessions (existing rows remain valid with NULLs)
ALTER TABLE public.class_sessions
  ADD COLUMN IF NOT EXISTS assignment_id UUID REFERENCES public.teaching_assignments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS section TEXT;

-- Preserve column-level protection on class_sessions while granting safe new columns
GRANT SELECT (id, room_id, teacher_id, subject, section, assignment_id, started_at, ended_at, is_open, created_at)
  ON public.class_sessions TO authenticated;
GRANT INSERT (room_id, teacher_id, subject, section, assignment_id, started_at, is_open)
  ON public.class_sessions TO authenticated;

-- 5. Enable RLS & policies on new tables
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teaching_assignments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.subjects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teaching_assignments TO authenticated;
GRANT ALL ON public.subjects TO service_role;
GRANT ALL ON public.teaching_assignments TO service_role;

DO $$ BEGIN
  CREATE POLICY "Authenticated users read subjects"
    ON public.subjects FOR SELECT TO authenticated USING (true);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Admins manage subjects"
    ON public.subjects FOR ALL TO authenticated
    USING (public.is_admin() AND public.current_user_status() = 'active')
    WITH CHECK (public.is_admin() AND public.current_user_status() = 'active');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Teachers read own assignments"
    ON public.teaching_assignments FOR SELECT TO authenticated
    USING (teacher_id = auth.uid() OR (public.is_admin() AND public.current_user_status() = 'active'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Admins manage teaching assignments"
    ON public.teaching_assignments FOR ALL TO authenticated
    USING (public.is_admin() AND public.current_user_status() = 'active')
    WITH CHECK (public.is_admin() AND public.current_user_status() = 'active');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 6. Strengthen admin profile policies so only ACTIVE admins can read/update all profiles
DO $$ BEGIN
  CREATE POLICY "Active admins update profiles"
    ON public.profiles FOR UPDATE TO authenticated
    USING (public.is_admin() AND public.current_user_status() = 'active')
    WITH CHECK (public.is_admin() AND public.current_user_status() = 'active');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
