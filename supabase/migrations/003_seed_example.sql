-- 003_seed_example.sql
-- Optional sample seed data for local testing (safe to re-run).

INSERT INTO public.students_master (roll_no, name, college_email, department, batch)
VALUES
  ('CS2026001', 'Aarav Sharma', 'aarav.sharma@college.edu', 'Computer Science', '2026'),
  ('CS2026002', 'Priya Patel', 'priya.patel@college.edu', 'Computer Science', '2026')
ON CONFLICT (roll_no) DO NOTHING;

INSERT INTO public.rooms (code, name, lat, lng, radius_m)
VALUES
  ('LH-101', 'Lecture Hall 101', 28.6139, 77.2090, 50)
ON CONFLICT (code) DO NOTHING;

-- To promote an existing user (created via Supabase Auth Dashboard or signup) to admin or teacher:
-- UPDATE public.profiles SET role = 'admin', status = 'active' WHERE email = 'admin@college.edu';
-- UPDATE public.profiles SET role = 'teacher', status = 'active' WHERE email = 'teacher@college.edu';
