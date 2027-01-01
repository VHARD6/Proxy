-- =============================================================================
-- Migration 018: Supabase Security & Performance Advisor Hardening
-- Fixes:
--   1. Revoke default PUBLIC/anon EXECUTE on SECURITY DEFINER functions
--   2. Restrict internal trigger functions from authenticated callers
--   3. Add indexes for all 25 unindexed foreign keys
--   4. Drop redundant idx_pmt_date (covered by uq_timetable_date_class)
--   5. Move all RLS policies from {public} to {authenticated}
--   6. Wrap auth.uid() as (select auth.uid()) for InitPlan performance
--   7. Consolidate overlapping permissive policies (zero permission loosening)
-- =============================================================================

-- ─── 1. Lock down SECURITY DEFINER function EXECUTE privileges ───────────────
-- Postgres grants EXECUTE to PUBLIC by default; revoke explicitly.
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef = true
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', fn.sig);
    IF fn.proname IN (
      'check_professor_role_exclusivity',
      'check_profile_role_exclusivity',
      'check_student_role_exclusivity',
      'handle_new_user',
      'prevent_audit_log_modification',
      'protect_session_submission'
    ) THEN
      -- Trigger functions run under owner privileges automatically
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', fn.sig);
    ELSE
      -- Client RPCs and RLS helper functions require authenticated role
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn.sig);
    END IF;
  END LOOP;
END $$;

-- ─── 2. Index all 25 unindexed foreign keys ──────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_audit_log_changed_by
  ON public.attendance_audit_log (changed_by);
CREATE INDEX IF NOT EXISTS idx_audit_log_record_id
  ON public.attendance_audit_log (record_id);

CREATE INDEX IF NOT EXISTS idx_attendance_records_marked_by
  ON public.attendance_records (marked_by);
CREATE INDEX IF NOT EXISTS idx_attendance_records_student_id
  ON public.attendance_records (student_id);

CREATE INDEX IF NOT EXISTS idx_mt_columns_class_id
  ON public.master_timetable_columns (class_id);

CREATE INDEX IF NOT EXISTS idx_mt_entries_column_id
  ON public.master_timetable_entries (column_id);
CREATE INDEX IF NOT EXISTS idx_mt_entries_end_period_id
  ON public.master_timetable_entries (end_period_id);
CREATE INDEX IF NOT EXISTS idx_mt_entries_start_period_id
  ON public.master_timetable_entries (start_period_id);
CREATE INDEX IF NOT EXISTS idx_mt_entries_timetable_id
  ON public.master_timetable_entries (timetable_id);

CREATE INDEX IF NOT EXISTS idx_mt_subentries_batch_id
  ON public.master_timetable_subentries (batch_id);
CREATE INDEX IF NOT EXISTS idx_mt_subentries_entry_id
  ON public.master_timetable_subentries (entry_id);
CREATE INDEX IF NOT EXISTS idx_mt_subentries_professor_id
  ON public.master_timetable_subentries (professor_id);
CREATE INDEX IF NOT EXISTS idx_mt_subentries_subject_id
  ON public.master_timetable_subentries (subject_id);

CREATE INDEX IF NOT EXISTS idx_master_timetables_created_by
  ON public.master_timetables (created_by);

CREATE INDEX IF NOT EXISTS idx_professors_department_id
  ON public.professors (department_id);

CREATE INDEX IF NOT EXISTS idx_pmt_published_by
  ON public.published_master_timetables (published_by);

CREATE INDEX IF NOT EXISTS idx_sessions_submitted_by
  ON public.sessions (submitted_by);
CREATE INDEX IF NOT EXISTS idx_sessions_teaching_assignment_id
  ON public.sessions (teaching_assignment_id);

CREATE INDEX IF NOT EXISTS idx_students_batch_id
  ON public.students (batch_id);
CREATE INDEX IF NOT EXISTS idx_students_class_id
  ON public.students (class_id);

CREATE INDEX IF NOT EXISTS idx_subjects_department_id
  ON public.subjects (department_id);

CREATE INDEX IF NOT EXISTS idx_teaching_assignments_batch_id
  ON public.teaching_assignments (batch_id);
CREATE INDEX IF NOT EXISTS idx_teaching_assignments_class_id
  ON public.teaching_assignments (class_id);
CREATE INDEX IF NOT EXISTS idx_teaching_assignments_subject_id
  ON public.teaching_assignments (subject_id);

CREATE INDEX IF NOT EXISTS idx_timetable_slots_teaching_assignment_id
  ON public.timetable_slots (teaching_assignment_id);

-- ─── 3. Drop redundant index covered by uq_timetable_date_class ──────────────
DROP INDEX IF EXISTS public.idx_pmt_date;

-- ─── 4. Consolidate & scope RLS policies to {authenticated} with InitPlan ────

-- attendance_audit_log
DROP POLICY IF EXISTS audit_admin_read ON public.attendance_audit_log;
DROP POLICY IF EXISTS audit_prof_read ON public.attendance_audit_log;
DROP POLICY IF EXISTS audit_read ON public.attendance_audit_log;
CREATE POLICY audit_read ON public.attendance_audit_log
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND record_id IN (
        SELECT ar.id
        FROM public.attendance_records ar
        JOIN public.sessions s ON s.id = ar.session_id
        JOIN public.teaching_assignments ta ON ta.id = s.teaching_assignment_id
        WHERE ta.professor_id = (SELECT public.get_my_professor_id())
      )
    )
  );

-- attendance_policy
DROP POLICY IF EXISTS policy_admin ON public.attendance_policy;
DROP POLICY IF EXISTS policy_read ON public.attendance_policy;
CREATE POLICY policy_read ON public.attendance_policy
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY policy_admin_insert ON public.attendance_policy
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY policy_admin_update ON public.attendance_policy
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY policy_admin_delete ON public.attendance_policy
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- attendance_records
DROP POLICY IF EXISTS ar_admin_manage ON public.attendance_records;
DROP POLICY IF EXISTS ar_admin_read ON public.attendance_records;
DROP POLICY IF EXISTS ar_prof_read ON public.attendance_records;
DROP POLICY IF EXISTS ar_student_read ON public.attendance_records;
CREATE POLICY ar_select ON public.attendance_records
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND session_id IN (
        SELECT s.id
        FROM public.sessions s
        JOIN public.teaching_assignments ta ON ta.id = s.teaching_assignment_id
        WHERE ta.professor_id = (SELECT public.get_my_professor_id())
      )
    )
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND student_id = (SELECT public.get_my_student_id())
    )
  );
CREATE POLICY ar_admin_insert ON public.attendance_records
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY ar_admin_update ON public.attendance_records
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY ar_admin_delete ON public.attendance_records
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- batches
DROP POLICY IF EXISTS batches_admin ON public.batches;
DROP POLICY IF EXISTS batches_read ON public.batches;
CREATE POLICY batches_read ON public.batches
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY batches_admin_insert ON public.batches
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY batches_admin_update ON public.batches
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY batches_admin_delete ON public.batches
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- classes
DROP POLICY IF EXISTS classes_admin ON public.classes;
DROP POLICY IF EXISTS classes_read ON public.classes;
CREATE POLICY classes_read ON public.classes
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY classes_admin_insert ON public.classes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY classes_admin_update ON public.classes
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY classes_admin_delete ON public.classes
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- departments
DROP POLICY IF EXISTS dept_admin ON public.departments;
DROP POLICY IF EXISTS dept_read ON public.departments;
CREATE POLICY dept_read ON public.departments
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY dept_admin_insert ON public.departments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY dept_admin_update ON public.departments
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY dept_admin_delete ON public.departments
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- master_timetables
DROP POLICY IF EXISTS mt_admin_all ON public.master_timetables;
DROP POLICY IF EXISTS mt_read_published ON public.master_timetables;
CREATE POLICY mt_read_published ON public.master_timetables
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND (status = 'published' OR (SELECT public.get_my_role()) = 'admin')
  );
CREATE POLICY mt_admin_insert ON public.master_timetables
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_admin_update ON public.master_timetables
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_admin_delete ON public.master_timetables
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- master_timetable_columns
DROP POLICY IF EXISTS mt_columns_admin ON public.master_timetable_columns;
DROP POLICY IF EXISTS mt_columns_read ON public.master_timetable_columns;
CREATE POLICY mt_columns_read ON public.master_timetable_columns
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.master_timetables mt
      WHERE mt.id = master_timetable_columns.timetable_id
        AND (mt.status = 'published' OR (SELECT public.get_my_role()) = 'admin')
    )
  );
CREATE POLICY mt_columns_admin_insert ON public.master_timetable_columns
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_columns_admin_update ON public.master_timetable_columns
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_columns_admin_delete ON public.master_timetable_columns
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- master_timetable_entries
DROP POLICY IF EXISTS mt_entries_admin ON public.master_timetable_entries;
DROP POLICY IF EXISTS mt_entries_read ON public.master_timetable_entries;
CREATE POLICY mt_entries_read ON public.master_timetable_entries
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.master_timetables mt
      WHERE mt.id = master_timetable_entries.timetable_id
        AND (mt.status = 'published' OR (SELECT public.get_my_role()) = 'admin')
    )
  );
CREATE POLICY mt_entries_admin_insert ON public.master_timetable_entries
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_entries_admin_update ON public.master_timetable_entries
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_entries_admin_delete ON public.master_timetable_entries
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- master_timetable_periods
DROP POLICY IF EXISTS mt_periods_admin ON public.master_timetable_periods;
DROP POLICY IF EXISTS mt_periods_read ON public.master_timetable_periods;
CREATE POLICY mt_periods_read ON public.master_timetable_periods
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.master_timetables mt
      WHERE mt.id = master_timetable_periods.timetable_id
        AND (mt.status = 'published' OR (SELECT public.get_my_role()) = 'admin')
    )
  );
CREATE POLICY mt_periods_admin_insert ON public.master_timetable_periods
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_periods_admin_update ON public.master_timetable_periods
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_periods_admin_delete ON public.master_timetable_periods
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- master_timetable_subentries
DROP POLICY IF EXISTS mt_subentries_admin ON public.master_timetable_subentries;
DROP POLICY IF EXISTS mt_subentries_read ON public.master_timetable_subentries;
CREATE POLICY mt_subentries_read ON public.master_timetable_subentries
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.master_timetable_entries mte
      JOIN public.master_timetables mt ON mt.id = mte.timetable_id
      WHERE mte.id = master_timetable_subentries.entry_id
        AND (mt.status = 'published' OR (SELECT public.get_my_role()) = 'admin')
    )
  );
CREATE POLICY mt_subentries_admin_insert ON public.master_timetable_subentries
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_subentries_admin_update ON public.master_timetable_subentries
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY mt_subentries_admin_delete ON public.master_timetable_subentries
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- professors
DROP POLICY IF EXISTS professors_admin ON public.professors;
DROP POLICY IF EXISTS professors_read ON public.professors;
CREATE POLICY professors_read ON public.professors
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY professors_admin_insert ON public.professors
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY professors_admin_update ON public.professors
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY professors_admin_delete ON public.professors
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- profiles
DROP POLICY IF EXISTS profiles_academic_read ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_manage ON public.profiles;
DROP POLICY IF EXISTS profiles_self_read ON public.profiles;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR (SELECT public.get_my_role()) = 'admin'
    OR public.can_read_academic_profile(id) = true
  );
CREATE POLICY profiles_admin_insert ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY profiles_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (id = (SELECT auth.uid()) AND is_active = true)
  )
  WITH CHECK (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      id = (SELECT auth.uid())
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
      AND is_active = true
    )
  );
CREATE POLICY profiles_admin_delete ON public.profiles
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- published_master_timetables
DROP POLICY IF EXISTS pmt_admin_delete ON public.published_master_timetables;
DROP POLICY IF EXISTS pmt_admin_insert ON public.published_master_timetables;
DROP POLICY IF EXISTS pmt_admin_update ON public.published_master_timetables;
DROP POLICY IF EXISTS pmt_read_all ON public.published_master_timetables;
CREATE POLICY pmt_read_all ON public.published_master_timetables
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY pmt_admin_insert ON public.published_master_timetables
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY pmt_admin_update ON public.published_master_timetables
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY pmt_admin_delete ON public.published_master_timetables
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- sessions
DROP POLICY IF EXISTS sessions_admin_read ON public.sessions;
DROP POLICY IF EXISTS sessions_prof_read ON public.sessions;
DROP POLICY IF EXISTS sessions_student_read ON public.sessions;
CREATE POLICY sessions_select ON public.sessions
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND teaching_assignment_id IN (
        SELECT ta.id FROM public.teaching_assignments ta
        WHERE ta.professor_id = (SELECT public.get_my_professor_id())
      )
    )
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND status = 'submitted'
      AND teaching_assignment_id IN (
        SELECT ta.id FROM public.teaching_assignments ta
        WHERE ta.class_id = (SELECT public.get_my_student_class_id())
          AND (ta.batch_id IS NULL OR ta.batch_id = (SELECT public.get_my_student_batch_id()))
      )
    )
  );

-- students
DROP POLICY IF EXISTS students_admin ON public.students;
DROP POLICY IF EXISTS students_admin_manage ON public.students;
DROP POLICY IF EXISTS students_prof_roster_read ON public.students;
DROP POLICY IF EXISTS students_self_read ON public.students;
CREATE POLICY students_select ON public.students
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR user_id = (SELECT auth.uid())
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND public.can_access_student_roster(class_id, batch_id) = true
    )
  );
CREATE POLICY students_admin_insert ON public.students
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY students_admin_update ON public.students
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY students_admin_delete ON public.students
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- subjects
DROP POLICY IF EXISTS subjects_admin ON public.subjects;
DROP POLICY IF EXISTS subjects_read ON public.subjects;
CREATE POLICY subjects_read ON public.subjects
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY subjects_admin_insert ON public.subjects
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY subjects_admin_update ON public.subjects
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY subjects_admin_delete ON public.subjects
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- teaching_assignments
DROP POLICY IF EXISTS ta_admin ON public.teaching_assignments;
DROP POLICY IF EXISTS ta_admin_manage ON public.teaching_assignments;
DROP POLICY IF EXISTS ta_prof_read ON public.teaching_assignments;
DROP POLICY IF EXISTS ta_student_read ON public.teaching_assignments;
CREATE POLICY ta_select ON public.teaching_assignments
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND professor_id = (SELECT public.get_my_professor_id())
    )
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND class_id = (SELECT public.get_my_student_class_id())
      AND (batch_id IS NULL OR batch_id = (SELECT public.get_my_student_batch_id()))
    )
  );
CREATE POLICY ta_admin_insert ON public.teaching_assignments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY ta_admin_update ON public.teaching_assignments
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY ta_admin_delete ON public.teaching_assignments
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');

-- timetable_slots
DROP POLICY IF EXISTS tt_admin ON public.timetable_slots;
DROP POLICY IF EXISTS tt_admin_manage ON public.timetable_slots;
DROP POLICY IF EXISTS tt_prof_read ON public.timetable_slots;
DROP POLICY IF EXISTS tt_student_read ON public.timetable_slots;
CREATE POLICY tt_select ON public.timetable_slots
  FOR SELECT TO authenticated
  USING (
    (SELECT public.get_my_role()) = 'admin'
    OR (
      (SELECT public.get_my_role()) = 'professor'
      AND teaching_assignment_id IN (
        SELECT ta.id FROM public.teaching_assignments ta
        WHERE ta.professor_id = (SELECT public.get_my_professor_id())
      )
    )
    OR (
      (SELECT public.get_my_role()) = 'student'
      AND teaching_assignment_id IN (
        SELECT ta.id FROM public.teaching_assignments ta
        WHERE ta.class_id = (SELECT public.get_my_student_class_id())
          AND (ta.batch_id IS NULL OR ta.batch_id = (SELECT public.get_my_student_batch_id()))
      )
    )
  );
CREATE POLICY tt_admin_insert ON public.timetable_slots
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY tt_admin_update ON public.timetable_slots
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin')
  WITH CHECK ((SELECT public.get_my_role()) = 'admin');
CREATE POLICY tt_admin_delete ON public.timetable_slots
  FOR DELETE TO authenticated
  USING ((SELECT public.get_my_role()) = 'admin');
