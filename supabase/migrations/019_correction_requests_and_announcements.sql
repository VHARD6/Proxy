-- =============================================================================
-- Migration 019: Attendance Correction Requests & Targeted Announcements
-- =============================================================================

-- ─── 1. Attendance Correction Requests ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.attendance_correction_requests (
  id BIGSERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  attendance_record_id INTEGER REFERENCES public.attendance_records(id) ON DELETE SET NULL,
  requested_status TEXT NOT NULL DEFAULT 'present' CHECK (requested_status IN ('present', 'absent')),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 3 AND 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

-- One pending request per student per session
CREATE UNIQUE INDEX IF NOT EXISTS uq_correction_pending_student_session
  ON public.attendance_correction_requests (student_id, session_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_corr_req_student_id
  ON public.attendance_correction_requests (student_id);
CREATE INDEX IF NOT EXISTS idx_corr_req_session_id
  ON public.attendance_correction_requests (session_id);
CREATE INDEX IF NOT EXISTS idx_corr_req_record_id
  ON public.attendance_correction_requests (attendance_record_id);
CREATE INDEX IF NOT EXISTS idx_corr_req_reviewed_by
  ON public.attendance_correction_requests (reviewed_by);

ALTER TABLE public.attendance_correction_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS corr_req_select ON public.attendance_correction_requests;
CREATE POLICY corr_req_select ON public.attendance_correction_requests
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND student_id = (SELECT public.get_my_student_id())
    )
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND session_id IN (
        SELECT s.id
        FROM public.sessions s
        JOIN public.teaching_assignments ta ON ta.id = s.teaching_assignment_id
        WHERE ta.professor_id = (SELECT public.get_my_professor_id())
      )
    )
  );

-- RPC: Student submits a correction request for a submitted session
CREATE OR REPLACE FUNCTION public.request_attendance_correction(
  p_session_id INTEGER,
  p_reason TEXT
)
RETURNS public.attendance_correction_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_student public.students%ROWTYPE;
  v_session public.sessions%ROWTYPE;
  v_ta public.teaching_assignments%ROWTYPE;
  v_record_id INTEGER;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_result public.attendance_correction_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF char_length(v_clean_reason) < 3 OR char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Reason must be between 3 and 500 characters.';
  END IF;

  IF (SELECT public.get_my_role()) <> 'student' THEN
    RAISE EXCEPTION 'Only active students can submit correction requests.';
  END IF;

  SELECT * INTO v_student
  FROM public.students
  WHERE user_id = v_uid;

  IF NOT FOUND OR v_student.class_id IS NULL THEN
    RAISE EXCEPTION 'Student enrollment record not found.';
  END IF;

  SELECT * INTO v_session
  FROM public.sessions
  WHERE id = p_session_id AND status = 'submitted';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submitted session not found.';
  END IF;

  SELECT * INTO v_ta
  FROM public.teaching_assignments
  WHERE id = v_session.teaching_assignment_id
    AND class_id = v_student.class_id
    AND (batch_id IS NULL OR batch_id = v_student.batch_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You are not enrolled in this class session.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_correction_requests
    WHERE student_id = v_student.id AND session_id = p_session_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A correction request for this session is already pending.';
  END IF;

  SELECT id INTO v_record_id
  FROM public.attendance_records
  WHERE session_id = p_session_id AND student_id = v_student.id;

  INSERT INTO public.attendance_correction_requests (
    student_id, session_id, attendance_record_id, requested_status, reason, status
  )
  VALUES (
    v_student.id, p_session_id, v_record_id, 'present', v_clean_reason, 'pending'
  )
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

-- RPC: Assigned professor or admin approves or rejects a correction request
CREATE OR REPLACE FUNCTION public.resolve_attendance_correction(
  p_request_id BIGINT,
  p_approve BOOLEAN,
  p_review_note TEXT DEFAULT NULL
)
RETURNS public.attendance_correction_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_req public.attendance_correction_requests%ROWTYPE;
  v_prof_id INTEGER;
  v_old_status TEXT;
  v_record_id INTEGER;
  v_clean_note TEXT := NULLIF(trim(COALESCE(p_review_note, '')), '');
  v_audit_reason TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT public.get_my_role() INTO v_role;
  IF v_role NOT IN ('admin', 'professor') THEN
    RAISE EXCEPTION 'Only authorized faculty or administrators can review requests.';
  END IF;

  SELECT * INTO v_req
  FROM public.attendance_correction_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Correction request not found.';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'This correction request has already been resolved.';
  END IF;

  IF v_role = 'professor' THEN
    v_prof_id := public.get_my_professor_id();
    IF v_prof_id IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.sessions s
      JOIN public.teaching_assignments ta ON ta.id = s.teaching_assignment_id
      WHERE s.id = v_req.session_id AND ta.professor_id = v_prof_id
    ) THEN
      RAISE EXCEPTION 'You are not authorized to review requests for this session.';
    END IF;
  END IF;

  IF p_approve THEN
    SELECT id, status INTO v_record_id, v_old_status
    FROM public.attendance_records
    WHERE session_id = v_req.session_id AND student_id = v_req.student_id
    FOR UPDATE;

    IF v_record_id IS NULL THEN
      INSERT INTO public.attendance_records (session_id, student_id, status, marked_by)
      VALUES (v_req.session_id, v_req.student_id, v_req.requested_status, v_uid)
      RETURNING id INTO v_record_id;
    ELSE
      UPDATE public.attendance_records
      SET status = v_req.requested_status, marked_by = v_uid
      WHERE id = v_record_id;
    END IF;

    v_audit_reason := 'Approved correction request #' || v_req.id || ': ' || v_req.reason;
    IF v_clean_note IS NOT NULL THEN
      v_audit_reason := v_audit_reason || ' (Note: ' || v_clean_note || ')';
    END IF;

    INSERT INTO public.attendance_audit_log (record_id, old_status, new_status, changed_by, reason)
    VALUES (v_record_id, COALESCE(v_old_status, 'absent'), v_req.requested_status, v_uid, v_audit_reason);
  END IF;

  UPDATE public.attendance_correction_requests
  SET
    status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    attendance_record_id = COALESCE(v_record_id, attendance_record_id),
    reviewed_by = v_uid,
    review_note = v_clean_note,
    reviewed_at = now()
  WHERE id = v_req.id
  RETURNING * INTO v_req;

  RETURN v_req;
END;
$$;

REVOKE ALL ON FUNCTION public.request_attendance_correction(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_attendance_correction(INTEGER, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.resolve_attendance_correction(BIGINT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_attendance_correction(BIGINT, BOOLEAN, TEXT) TO authenticated;

-- ─── 2. Targeted Announcements ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.announcements (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 140),
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 2 AND 2000),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id INTEGER REFERENCES public.departments(id) ON DELETE CASCADE,
  class_id INTEGER REFERENCES public.classes(id) ON DELETE CASCADE,
  batch_id INTEGER REFERENCES public.batches(id) ON DELETE CASCADE,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_announcements_created_by ON public.announcements (created_by);
CREATE INDEX IF NOT EXISTS idx_announcements_department_id ON public.announcements (department_id);
CREATE INDEX IF NOT EXISTS idx_announcements_class_id ON public.announcements (class_id);
CREATE INDEX IF NOT EXISTS idx_announcements_batch_id ON public.announcements (batch_id);
CREATE INDEX IF NOT EXISTS idx_announcements_created_at ON public.announcements (created_at DESC);

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS announcements_select ON public.announcements;
CREATE POLICY announcements_select ON public.announcements
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND (
        created_by = (SELECT auth.uid())
        OR (department_id IS NULL AND class_id IS NULL)
        OR department_id IN (
          SELECT p.department_id FROM public.professors p WHERE p.user_id = (SELECT auth.uid())
        )
      )
    )
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND (expires_at IS NULL OR expires_at > now())
      AND (
        (department_id IS NULL AND class_id IS NULL AND batch_id IS NULL)
        OR (
          class_id = (SELECT public.get_my_student_class_id())
          AND (batch_id IS NULL OR batch_id = (SELECT public.get_my_student_batch_id()))
        )
        OR (
          class_id IS NULL
          AND batch_id IS NULL
          AND department_id IN (
            SELECT c.department_id FROM public.classes c
            WHERE c.id = (SELECT public.get_my_student_class_id())
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS announcements_insert ON public.announcements;
CREATE POLICY announcements_insert ON public.announcements
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.get_my_role()) IN ('admin', 'professor')
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS announcements_update ON public.announcements;
CREATE POLICY announcements_update ON public.announcements
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND created_by = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND created_by = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS announcements_delete ON public.announcements;
CREATE POLICY announcements_delete ON public.announcements
  FOR DELETE TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND created_by = (SELECT auth.uid())
    )
  );
