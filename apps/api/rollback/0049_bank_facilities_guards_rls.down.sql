-- ROLLBACK for migration 0049_bank_facilities_guards_rls (plan T-19g): removes the row-level security, grants, guards and the limit
-- check of bank facilities, utilisation notes, guarantees and letters of credit, and LC drawings. Run by hand, before the 0048 down
-- script, with the owner's approval; the tables and their rows stay (see 0048's down script). Nothing on the ledger is touched.
DROP TRIGGER IF EXISTS lc_drawings_limit_check ON lc_drawings;
DROP TRIGGER IF EXISTS bank_instruments_limit_check ON bank_instruments;
DROP TRIGGER IF EXISTS bank_facilities_limit_check ON bank_facilities;
DROP FUNCTION IF EXISTS bank_facility_limit_check();
DROP TRIGGER IF EXISTS lc_drawings_guard ON lc_drawings;
DROP FUNCTION IF EXISTS lc_drawing_guard();
DROP TRIGGER IF EXISTS bank_instruments_guard ON bank_instruments;
DROP FUNCTION IF EXISTS bank_instrument_guard();
DROP TRIGGER IF EXISTS facility_utilisation_notes_guard ON facility_utilisation_notes;
DROP FUNCTION IF EXISTS facility_utilisation_note_guard();
DROP TRIGGER IF EXISTS bank_facilities_guard ON bank_facilities;
DROP FUNCTION IF EXISTS bank_facility_guard();
DROP FUNCTION IF EXISTS bank_facility_utilisation(uuid);
DROP POLICY IF EXISTS bank_facilities_read ON bank_facilities;
DROP POLICY IF EXISTS bank_facilities_insert ON bank_facilities;
DROP POLICY IF EXISTS bank_facilities_update ON bank_facilities;
DROP POLICY IF EXISTS facility_utilisation_notes_read ON facility_utilisation_notes;
DROP POLICY IF EXISTS facility_utilisation_notes_insert ON facility_utilisation_notes;
DROP POLICY IF EXISTS bank_instruments_read ON bank_instruments;
DROP POLICY IF EXISTS bank_instruments_insert ON bank_instruments;
DROP POLICY IF EXISTS bank_instruments_update ON bank_instruments;
DROP POLICY IF EXISTS lc_drawings_read ON lc_drawings;
DROP POLICY IF EXISTS lc_drawings_insert ON lc_drawings;
DROP POLICY IF EXISTS lc_drawings_update ON lc_drawings;
REVOKE ALL ON bank_facilities, facility_utilisation_notes, bank_instruments, lc_drawings FROM afe_app;
ALTER TABLE bank_facilities DISABLE ROW LEVEL SECURITY;
ALTER TABLE facility_utilisation_notes DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_instruments DISABLE ROW LEVEL SECURITY;
ALTER TABLE lc_drawings DISABLE ROW LEVEL SECURITY;
