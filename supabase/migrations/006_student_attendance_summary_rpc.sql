-- 006_student_attendance_summary_rpc.sql
-- Provides an aggregate attendance summary (sessions & daily attendance percentage)
-- for the currently authenticated student without exposing closed session details.

CREATE OR REPLACE FUNCTION public.get_student_attendance_summary()
RETURNS TABLE (
  attended_sessions BIGINT,
  total_sessions BIGINT,
  attended_days BIGINT,
  total_days BIGINT,
  attendance_percentage NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_joined_at TIMESTAMPTZ;
  v_att_sessions BIGINT := 0;
  v_tot_sessions BIGINT := 0;
  v_att_days BIGINT := 0;
  v_tot_days BIGINT := 0;
  v_pct NUMERIC := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT 0::BIGINT, 0::BIGINT, 0::BIGINT, 0::BIGINT, 0::NUMERIC;
    RETURN;
  END IF;

  SELECT created_at INTO v_joined_at FROM public.profiles WHERE id = v_uid;

  SELECT
    COUNT(DISTINCT session_id),
    COUNT(DISTINCT DATE(marked_at AT TIME ZONE 'UTC'))
  INTO v_att_sessions, v_att_days
  FROM public.attendance
  WHERE student_id = v_uid
    AND status IN ('present', 'manual');

  SELECT
    COUNT(*),
    COUNT(DISTINCT DATE(started_at AT TIME ZONE 'UTC'))
  INTO v_tot_sessions, v_tot_days
  FROM public.class_sessions
  WHERE v_joined_at IS NULL OR started_at >= (v_joined_at - INTERVAL '1 day');

  v_tot_sessions := GREATEST(v_tot_sessions, v_att_sessions);
  v_tot_days := GREATEST(v_tot_days, v_att_days);

  IF v_tot_sessions > 0 THEN
    v_pct := ROUND((v_att_sessions::NUMERIC / v_tot_sessions::NUMERIC) * 100, 1);
  ELSE
    v_pct := 0;
  END IF;

  RETURN QUERY SELECT v_att_sessions, v_tot_sessions, v_att_days, v_tot_days, v_pct;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_student_attendance_summary() TO authenticated;
