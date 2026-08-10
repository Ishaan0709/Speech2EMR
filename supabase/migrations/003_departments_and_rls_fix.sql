-- More departments + specialty templates + fix consultation RLS

-- Ensure all profiles belong to demo clinic
UPDATE profiles SET clinic_id = '00000000-0000-0000-0000-000000000001' WHERE clinic_id IS NULL;

-- Additional departments
INSERT INTO departments (id, clinic_id, name, description) VALUES
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000001', 'Cardiology', 'Heart and cardiovascular consultations'),
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000001', 'Dermatology', 'Skin and dermatological consultations'),
  ('00000000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-000000000001', 'Pediatrics', 'Child and adolescent care'),
  ('00000000-0000-0000-0000-000000000023', '00000000-0000-0000-0000-000000000001', 'Psychiatry', 'Mental health consultations'),
  ('00000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-000000000001', 'Orthopedics', 'Bone, joint and musculoskeletal care'),
  ('00000000-0000-0000-0000-000000000025', '00000000-0000-0000-0000-000000000001', 'ENT', 'Ear, nose and throat consultations'),
  ('00000000-0000-0000-0000-000000000026', '00000000-0000-0000-0000-000000000001', 'Gynecology', 'Women''s health consultations')
ON CONFLICT DO NOTHING;

-- Link existing templates to departments (by name — seed IDs are auto-generated)
UPDATE form_templates SET department_id = (
  SELECT id FROM departments WHERE name = 'Sexual Health' AND clinic_id = '00000000-0000-0000-0000-000000000001' LIMIT 1
) WHERE id = '00000000-0000-0000-0000-000000000010';

UPDATE form_templates SET department_id = (
  SELECT id FROM departments WHERE name = 'General Medicine' AND clinic_id = '00000000-0000-0000-0000-000000000001' LIMIT 1
) WHERE id = '00000000-0000-0000-0000-000000000011';

-- New specialty templates
INSERT INTO form_templates (id, clinic_id, department_id, name, description, is_default, is_global) VALUES
  ('00000000-0000-0000-0000-000000000012', NULL, '00000000-0000-0000-0000-000000000020', 'Cardiology Consultation', 'Cardiac assessment and follow-up', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000013', NULL, '00000000-0000-0000-0000-000000000021', 'Dermatology Consultation', 'Skin condition assessment', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000014', NULL, '00000000-0000-0000-0000-000000000022', 'Pediatrics Consultation', 'Pediatric outpatient visit', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000015', NULL, '00000000-0000-0000-0000-000000000023', 'Psychiatry Consultation', 'Mental health evaluation', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000016', NULL, '00000000-0000-0000-0000-000000000024', 'Orthopedics Consultation', 'Musculoskeletal assessment', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000017', NULL, '00000000-0000-0000-0000-000000000025', 'ENT Consultation', 'ENT examination', FALSE, TRUE),
  ('00000000-0000-0000-0000-000000000018', NULL, '00000000-0000-0000-0000-000000000026', 'Gynecology Consultation', 'Gynecological assessment', FALSE, TRUE)
ON CONFLICT DO NOTHING;

-- Cardiology fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000012', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000012', 'chest_pain', 'Chest Pain Details', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000012', 'dyspnea', 'Shortness of Breath', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000012', 'palpitations', 'Palpitations', 'Present Illness', 4),
  ('00000000-0000-0000-0000-000000000012', 'cardiac_history', 'Cardiac History', 'History', 5),
  ('00000000-0000-0000-0000-000000000012', 'current_medications', 'Current Medications', 'History', 6),
  ('00000000-0000-0000-0000-000000000012', 'vitals_bp', 'Blood Pressure', 'Vitals', 7),
  ('00000000-0000-0000-0000-000000000012', 'vitals_hr', 'Heart Rate', 'Vitals', 8),
  ('00000000-0000-0000-0000-000000000012', 'ecg_findings', 'ECG Findings', 'Examination', 9),
  ('00000000-0000-0000-0000-000000000012', 'assessment', 'Assessment', 'Plan', 10),
  ('00000000-0000-0000-0000-000000000012', 'plan', 'Plan', 'Plan', 11);

-- Dermatology fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000013', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000013', 'skin_lesion_location', 'Lesion Location', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000013', 'duration', 'Duration', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000013', 'associated_symptoms', 'Associated Symptoms', 'Present Illness', 4),
  ('00000000-0000-0000-0000-000000000013', 'allergies', 'Allergies', 'History', 5),
  ('00000000-0000-0000-0000-000000000013', 'current_medications', 'Current Medications', 'History', 6),
  ('00000000-0000-0000-0000-000000000013', 'physical_exam', 'Skin Examination', 'Examination', 7),
  ('00000000-0000-0000-0000-000000000013', 'assessment', 'Assessment', 'Plan', 8),
  ('00000000-0000-0000-0000-000000000013', 'plan', 'Treatment Plan', 'Plan', 9);

-- Pediatrics fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000014', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000014', 'guardian_present', 'Guardian Present', 'Demographics', 2),
  ('00000000-0000-0000-0000-000000000014', 'development_history', 'Development History', 'History', 3),
  ('00000000-0000-0000-0000-000000000014', 'immunization_status', 'Immunization Status', 'History', 4),
  ('00000000-0000-0000-0000-000000000014', 'vitals_temp', 'Temperature', 'Vitals', 5),
  ('00000000-0000-0000-0000-000000000014', 'vitals_weight', 'Weight', 'Vitals', 6),
  ('00000000-0000-0000-0000-000000000014', 'physical_exam', 'Physical Examination', 'Examination', 7),
  ('00000000-0000-0000-0000-000000000014', 'assessment', 'Assessment', 'Plan', 8),
  ('00000000-0000-0000-0000-000000000014', 'plan', 'Plan', 'Plan', 9);

-- Psychiatry fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000015', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000015', 'mood_symptoms', 'Mood Symptoms', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000015', 'sleep_patterns', 'Sleep Patterns', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000015', 'psychiatric_history', 'Psychiatric History', 'History', 4),
  ('00000000-0000-0000-0000-000000000015', 'substance_use', 'Substance Use', 'History', 5),
  ('00000000-0000-0000-0000-000000000015', 'current_medications', 'Current Medications', 'History', 6),
  ('00000000-0000-0000-0000-000000000015', 'mental_status_exam', 'Mental Status Exam', 'Examination', 7),
  ('00000000-0000-0000-0000-000000000015', 'assessment', 'Assessment', 'Plan', 8),
  ('00000000-0000-0000-0000-000000000015', 'plan', 'Plan', 'Plan', 9);

-- Orthopedics fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000016', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000016', 'pain_location', 'Pain Location', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000016', 'mechanism_of_injury', 'Mechanism of Injury', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000016', 'range_of_motion', 'Range of Motion', 'Examination', 4),
  ('00000000-0000-0000-0000-000000000016', 'physical_exam', 'Musculoskeletal Exam', 'Examination', 5),
  ('00000000-0000-0000-0000-000000000016', 'assessment', 'Assessment', 'Plan', 6),
  ('00000000-0000-0000-0000-000000000016', 'plan', 'Plan', 'Plan', 7);

-- ENT fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000017', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000017', 'hearing_changes', 'Hearing Changes', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000017', 'nasal_symptoms', 'Nasal Symptoms', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000017', 'throat_symptoms', 'Throat Symptoms', 'Present Illness', 4),
  ('00000000-0000-0000-0000-000000000017', 'physical_exam', 'ENT Examination', 'Examination', 5),
  ('00000000-0000-0000-0000-000000000017', 'assessment', 'Assessment', 'Plan', 6),
  ('00000000-0000-0000-0000-000000000017', 'plan', 'Plan', 'Plan', 7);

-- Gynecology fields
INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000018', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000018', 'menstrual_history', 'Menstrual History', 'History', 2),
  ('00000000-0000-0000-0000-000000000018', 'obstetric_history', 'Obstetric History', 'History', 3),
  ('00000000-0000-0000-0000-000000000018', 'current_medications', 'Current Medications', 'History', 4),
  ('00000000-0000-0000-0000-000000000018', 'physical_exam', 'Physical Examination', 'Examination', 5),
  ('00000000-0000-0000-0000-000000000018', 'assessment', 'Assessment', 'Plan', 6),
  ('00000000-0000-0000-0000-000000000018', 'plan', 'Plan', 'Plan', 7);

-- Allow reading departments even when profile clinic_id was missing
DROP POLICY IF EXISTS departments_all ON departments;
CREATE POLICY departments_select ON departments FOR SELECT
  USING (clinic_id = auth_clinic_id() OR clinic_id = '00000000-0000-0000-0000-000000000001'::uuid);
CREATE POLICY departments_manage ON departments FOR ALL
  USING (clinic_id = auth_clinic_id());

DROP POLICY IF EXISTS consultations_insert ON consultations;
CREATE POLICY consultations_insert ON consultations FOR INSERT
  WITH CHECK (
    doctor_id = auth.uid() AND
    (clinic_id = auth_clinic_id() OR clinic_id = '00000000-0000-0000-0000-000000000001'::uuid)
  );

DROP POLICY IF EXISTS patients_insert ON patients;
CREATE POLICY patients_insert ON patients FOR INSERT
  WITH CHECK (
    clinic_id = auth_clinic_id() OR clinic_id = '00000000-0000-0000-0000-000000000001'::uuid
  );
