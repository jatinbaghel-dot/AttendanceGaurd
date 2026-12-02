-- 004_enrollment_reset_rpc.sql
-- Enforces 5-10 embedding vectors in face_templates and provides an atomic
-- admin-only RPC to reset a student's face enrollment for re-enrollment.

DO $$ BEGIN
  ALTER TABLE public.face_templates
    ADD CONSTRAINT face_templates_embeddings_array_chk
    CHECK (
      jsonb_typeof(embeddings) = 'array'
      AND jsonb_array_length(embeddings) BETWEEN 5 AND 10
      AND frame_count BETWEEN 5 AND 10
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- SECURITY: SECURITY DEFINER allows an authenticated admin to atomically delete
-- face_templates, revert student status to 'pending', and write an audit_log entry
-- without granting direct client INSERT privileges on audit_log.
CREATE OR REPLACE FUNCTION public.admin_reset_enrollment(target_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  DELETE FROM public.face_templates
  WHERE user_id = target_user_id;

  UPDATE public.profiles
  SET status = 'pending'
  WHERE id = target_user_id
    AND role = 'student';

  INSERT INTO public.audit_log (user_id, action, outcome, metadata)
  VALUES (
    target_user_id,
    'admin_reset_enrollment',
    'success',
    jsonb_build_object('reset_by', auth.uid())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reset_enrollment(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_reset_enrollment(UUID) TO authenticated;
