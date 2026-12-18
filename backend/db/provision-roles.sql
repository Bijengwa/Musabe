-- Musabe: separate PostgreSQL accounts for migrations and for the running app.
-- See docs/database-roles.md for when and how to run this.
--
-- Run as a PostgreSQL superuser, connected to the Musabe database, e.g.:
--   psql -U postgres -d musabe_db -v ON_ERROR_STOP=1 -f backend/db/provision-roles.sql
--
-- Safe to run more than once. Run it again after every deployment that adds migrations,
-- so new tables get the right rights.
--
-- It does NOT: set or print passwords, change or delete any row, drop anything, or change who owns the database.
-- It DOES: create two roles if missing, make musabe_owner the owner of the existing Musabe tables
-- (takes a short lock on each table: run it in a quiet moment), and set the app's rights table by table.
--
-- Passwords: set them afterwards in psql with  \password musabe_owner  and  \password musabe_app
-- (psql asks for the password and does not show it or keep it in history).

\set ON_ERROR_STOP on
BEGIN;

-- 1. The two roles. No superuser, no create database, no create role, no replication, no row-security bypass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'musabe_owner') THEN
    CREATE ROLE musabe_owner LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'musabe_app') THEN
    CREATE ROLE musabe_app LOGIN;
  END IF;
END $$;
ALTER ROLE musabe_owner NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE musabe_app   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The app must never get the owner's rights through membership.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles a ON a.oid = m.member JOIN pg_roles o ON o.oid = m.roleid
             WHERE a.rolname = 'musabe_app' AND o.rolname = 'musabe_owner') THEN
    REVOKE musabe_owner FROM musabe_app;
  END IF;
END $$;

-- 2. Database and schema access.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO musabe_owner', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO musabe_app', current_database());
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;          -- nobody else may create tables here (default since PostgreSQL 15)
GRANT USAGE, CREATE ON SCHEMA public TO musabe_owner; -- migrations create and change tables
GRANT USAGE ON SCHEMA public TO musabe_app;           -- the app may use tables, not create them

-- 3. musabe_owner owns the existing Musabe tables (so migrations can change them). Rows are not touched.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
      AND pg_get_userbyid(c.relowner) <> 'musabe_owner'
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO musabe_owner',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, r.relname);
    RAISE NOTICE 'Owner of % is now musabe_owner', r.relname;
  END LOOP;
  -- Sequences not tied to a table column (tied ones moved with their table above).
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) <> 'musabe_owner'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                      AND d.deptype IN ('a', 'i') AND d.refobjsubid > 0)
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO musabe_owner', r.relname);
  END LOOP;
END $$;

-- 4. What the running app may do, table by table (only what the code needs, checked on commit f44a4f9).
--    Audit and price history: add and read only, never change or delete.
--    Migration bookkeeping: no access.
DO $$
DECLARE
  r record;
  spec jsonb := '{
    "schools":              "SELECT, INSERT, UPDATE",
    "users":                "SELECT, INSERT, UPDATE, DELETE",
    "sessions":             "SELECT, INSERT, UPDATE, DELETE",
    "audit_log":            "SELECT, INSERT",
    "items":                "SELECT, INSERT, UPDATE",
    "item_prices":          "SELECT, INSERT, UPDATE, DELETE",
    "item_price_changes":   "SELECT, INSERT",
    "item_imports":         "SELECT, INSERT, UPDATE",
    "receipts":             "SELECT, INSERT, UPDATE",
    "receipt_lines":        "SELECT, INSERT, UPDATE",
    "gives":                "SELECT, INSERT",
    "give_lines":           "SELECT, INSERT",
    "classes":              "SELECT, INSERT, UPDATE, DELETE",
    "students":             "SELECT, INSERT, UPDATE",
    "admission_interviews": "SELECT, INSERT, UPDATE",
    "academic_subjects": "SELECT, INSERT, UPDATE",
    "class_subjects": "SELECT, INSERT, UPDATE, DELETE",
    "academic_timetable_entries": "SELECT, INSERT, UPDATE, DELETE",
    "timetable_periods": "SELECT, INSERT, UPDATE, DELETE",
    "timetable_layouts": "SELECT, INSERT, UPDATE",
    "academic_lesson_plans": "SELECT, INSERT, UPDATE",
    "academic_syllabus_topics": "SELECT, INSERT, UPDATE",
    "academic_syllabus_progress": "SELECT, INSERT, UPDATE",
    "academic_exam_papers": "SELECT, INSERT, UPDATE",
    "academic_exam_questions": "SELECT, INSERT, UPDATE, DELETE",
    "academic_exam_marks": "SELECT, INSERT, UPDATE",
    "academic_mark_corrections": "SELECT, INSERT",
    "academic_teaching_logs": "SELECT, INSERT, UPDATE",
    "academic_quizzes": "SELECT, INSERT, UPDATE",
    "academic_quiz_documents": "SELECT, INSERT",
    "academic_exam_timetable": "SELECT, INSERT, UPDATE, DELETE",
    "academic_mark_reviews": "SELECT, INSERT",
    "academic_teaching_logs": "SELECT, INSERT, UPDATE",
    "academic_quizzes": "SELECT, INSERT, UPDATE",
    "academic_quiz_documents": "SELECT, INSERT",
    "academic_exam_timetable": "SELECT, INSERT, UPDATE, DELETE",
    "academic_primary_report_cards": "SELECT, INSERT, UPDATE",
    "syllabi": "SELECT, INSERT",
    "syllabus_topics": "SELECT, INSERT",
    "syllabus_items": "SELECT",
    "duty_rosters": "SELECT, INSERT, UPDATE",
    "lesson_records": "SELECT, INSERT",
    "lesson_files": "SELECT, INSERT",
    "student_class_history": "SELECT, INSERT, UPDATE",
    "school_year_log": "SELECT, INSERT",
    "year_decisions": "SELECT, INSERT, UPDATE, DELETE",
    "subject_plans":        "SELECT, INSERT, UPDATE",
    "student_topic_cover": "SELECT, INSERT",
    "topic_coverage": "SELECT, INSERT",
    "school_tests": "SELECT, INSERT, UPDATE",
    "roll_calls": "SELECT, INSERT, UPDATE",
    "roll_call_marks": "SELECT, INSERT, UPDATE",
    "duty_reports": "SELECT, INSERT, UPDATE",
    "suppliers":             "SELECT, INSERT, UPDATE",
    "price_lists":           "SELECT, INSERT, UPDATE",
    "price_list_lines":      "SELECT, INSERT",
    "lpos":                  "SELECT, INSERT, UPDATE",
    "lpo_lines":             "SELECT, INSERT, UPDATE",
    "supplier_payments":     "SELECT, INSERT",
    "contracts":             "SELECT, INSERT, UPDATE",
    "contract_payments":     "SELECT, INSERT",
    "payroll_settings":      "SELECT, UPDATE",
    "payroll_employees":     "SELECT, INSERT, UPDATE",
    "payroll_items":         "SELECT, INSERT, UPDATE",
    "payroll_runs":          "SELECT, INSERT, UPDATE",
    "payroll_lines":         "SELECT, INSERT, UPDATE, DELETE",
    "bank_questions":        "SELECT, INSERT, UPDATE",
    "bank_papers":           "SELECT, INSERT, UPDATE",
    "support_plans":         "SELECT, INSERT, UPDATE",
    "support_notes":         "SELECT, INSERT",
    "discipline_cases":      "SELECT, INSERT, UPDATE",
    "discipline_notes":      "SELECT, INSERT",
    "prefect_posts":         "SELECT, INSERT, UPDATE",
    "prefect_elections":     "SELECT, INSERT, UPDATE",
    "prefect_candidates":    "SELECT, INSERT, UPDATE",
    "prefects":              "SELECT, INSERT, UPDATE",
    "holiday_packages":      "SELECT, INSERT, UPDATE",
    "holiday_files":         "SELECT, INSERT",
    "holiday_works":         "SELECT, INSERT, UPDATE",
    "holiday_marks":         "SELECT, INSERT, UPDATE",
    "absence_settings":      "SELECT, INSERT, UPDATE",
    "absence_alerts":        "SELECT, INSERT, UPDATE",
    "parent_message_templates": "SELECT, INSERT, UPDATE",
    "parent_messages":       "SELECT, INSERT",
    "parent_message_children": "SELECT, INSERT",
    "parent_message_shares": "SELECT, INSERT",
    "secondary_grade_scales": "SELECT, INSERT, UPDATE",
    "primary_grade_scales": "SELECT, INSERT, UPDATE",
    "secondary_report_cards": "SELECT, INSERT, UPDATE",
    "exam_sets":             "SELECT, INSERT, UPDATE",
    "fee_awards":            "SELECT, INSERT, UPDATE",
    "fee_refunds":           "SELECT, INSERT, UPDATE",
    "money_accounts":        "SELECT, INSERT, UPDATE",
    "cashbook_entries":      "SELECT, INSERT",
    "cash_days":             "SELECT, INSERT, UPDATE",
    "bank_statements":       "SELECT, INSERT, UPDATE",
    "bank_statement_lines":  "SELECT, INSERT, UPDATE, DELETE",
    "vehicles":              "SELECT, INSERT, UPDATE",
    "issue_notes":           "SELECT, INSERT, UPDATE",
    "issue_note_lines":      "SELECT, INSERT, UPDATE",
    "issue_note_gives":      "SELECT, INSERT",
    "grns":                  "SELECT, INSERT, UPDATE",
    "grn_lines":             "SELECT, INSERT",
    "fee_lines":             "SELECT, INSERT, UPDATE",
    "fee_payments":          "SELECT, INSERT, UPDATE",
    "audit_findings":        "SELECT, INSERT, UPDATE",
    "school_terms":          "SELECT, INSERT, UPDATE",
    "school_holidays":       "SELECT, INSERT, UPDATE",
    "school_events":         "SELECT, INSERT, UPDATE, DELETE",
    "school_calendar_approvals": "SELECT, INSERT, UPDATE",
    "school_calendar_comments": "SELECT, INSERT, UPDATE, DELETE",
    "school_event_files":    "SELECT, INSERT, DELETE",
    "holiday_programs":      "SELECT, INSERT, UPDATE",
    "holiday_program_classes": "SELECT, INSERT, DELETE",
    "holiday_program_items": "SELECT, INSERT, DELETE",
    "lipa_numbers":          "SELECT, INSERT, UPDATE",
    "audit_finding_notes":   "SELECT, INSERT",
    "vehicle_drivers":       "SELECT, INSERT, UPDATE",
    "student_imports":      "SELECT, INSERT, UPDATE",
    "stock_levels":         "SELECT, INSERT, UPDATE",
    "stock_moves":          "SELECT, INSERT",
    "stock_requests":       "SELECT, INSERT, UPDATE",
    "stock_request_lines":  "SELECT, INSERT, UPDATE",
    "deliveries":           "SELECT, INSERT, UPDATE",
    "delivery_lines":       "SELECT, INSERT, UPDATE",
    "damages":              "SELECT, INSERT, UPDATE",
    "bills":                "SELECT, INSERT, UPDATE",
    "bill_lines":           "SELECT, INSERT",
    "money_checks":         "SELECT, INSERT",
    "alerts_sent":          "SELECT, INSERT",
    "item_barcodes":        "SELECT, INSERT",
    "item_copies":          "SELECT, INSERT, UPDATE",
    "signatures":           "SELECT, INSERT",
    "sign_codes":           "SELECT, INSERT, UPDATE",
    "issues":               "SELECT, INSERT",
    "issue_lines":          "SELECT, INSERT, UPDATE",
    "purchases":            "SELECT, INSERT, UPDATE",
    "purchase_lines":       "SELECT, INSERT, UPDATE",
    "stock_counts":         "SELECT, INSERT, UPDATE",
    "stock_count_lines":    "SELECT, INSERT",
    "id_cards":             "SELECT, INSERT, UPDATE",
    "requisitions":         "SELECT, INSERT, UPDATE",
    "requisition_lines":    "SELECT, INSERT, UPDATE",
    "photos":               "SELECT, INSERT, UPDATE",
    "parent_notices":       "SELECT, INSERT, UPDATE",
    "parents":              "SELECT, INSERT, UPDATE",
    "parent_push_tokens":   "SELECT, INSERT, UPDATE",
    "fee_charges":          "SELECT, INSERT, UPDATE",
    "weekly_test_plans":    "SELECT, INSERT, UPDATE",
    "parent_sessions":      "SELECT, INSERT, UPDATE, DELETE",
    "parent_codes":         "SELECT, INSERT, UPDATE, DELETE",
    "parent_requests":      "SELECT, INSERT, UPDATE",
    "feedback":             "SELECT, INSERT, UPDATE",
    "guide_comments":       "SELECT, INSERT, UPDATE",
    "payment_requests":     "SELECT, INSERT, UPDATE",
    "payment_lines":        "SELECT, INSERT",
    "login_codes":          "SELECT, INSERT, UPDATE, DELETE",
    "student_guardians":    "SELECT, INSERT, UPDATE, DELETE",
    "bsmart_files":         "SELECT, INSERT, UPDATE",
    "bsmart_bills":         "SELECT, INSERT, UPDATE",
    "bsmart_payments":      "SELECT, INSERT, UPDATE",
    "bsmart_students":      "SELECT, INSERT, UPDATE",
    "question_bank":        "SELECT, INSERT, UPDATE",
    "question_topics":      "SELECT, INSERT, DELETE",
    "support_plans":        "SELECT, INSERT, UPDATE",
    "academic_years":       "SELECT, INSERT, UPDATE",
    "student_enrolments":   "SELECT, INSERT",
    "promotion_lists":      "SELECT, INSERT, UPDATE",
    "promotion_lines":      "SELECT, INSERT, DELETE",
    "school_curriculum_settings": "SELECT, INSERT, UPDATE",
    "assessment_weights":   "SELECT, INSERT, UPDATE",
    "continuous_assessments": "SELECT, INSERT, UPDATE",
    "student_subjects":     "SELECT, INSERT, DELETE",
    "grading_presets":      "SELECT",
    "grading_bands":        "SELECT",
    "orders":               "SELECT, INSERT, UPDATE",
    "order_lines":          "SELECT, INSERT, UPDATE",
    "user_roles":           "SELECT, INSERT, UPDATE",
    "store_folders":        "SELECT, INSERT, UPDATE",
    "store_book_items":     "SELECT, INSERT, UPDATE",
    "store_book_entries":   "SELECT, INSERT",
    "mcc_costs":            "SELECT, INSERT, UPDATE, DELETE",
    "mcc_usage":            "SELECT, INSERT",
    "knex_migrations":      "",
    "knex_migrations_lock": ""
  }';
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM musabe_app', r.relname);
    IF spec ? r.relname THEN
      IF spec ->> r.relname <> '' THEN
        EXECUTE format('GRANT %s ON TABLE public.%I TO musabe_app', spec ->> r.relname, r.relname);
      END IF;
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO musabe_app', r.relname);
      RAISE WARNING 'Table % is not in the list in provision-roles.sql. It got normal read/write rights. Add it to the list.', r.relname;
    END IF;
  END LOOP;
END $$;

-- Sequences (for auto-numbered ids).
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO musabe_app;
DO $$
BEGIN
  IF to_regclass('public.knex_migrations_id_seq') IS NOT NULL THEN REVOKE ALL ON SEQUENCE public.knex_migrations_id_seq FROM musabe_app; END IF;
  IF to_regclass('public.knex_migrations_lock_index_seq') IS NOT NULL THEN REVOKE ALL ON SEQUENCE public.knex_migrations_lock_index_seq FROM musabe_app; END IF;
END $$;

-- 5. Tables that future migrations create (as musabe_owner) get normal read/write rights for the app
--    until this script is run again and applies the list above. A new append-only table must be added to the list.
ALTER DEFAULT PRIVILEGES FOR ROLE musabe_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO musabe_app;
ALTER DEFAULT PRIVILEGES FOR ROLE musabe_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO musabe_app;

COMMIT;
