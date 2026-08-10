-- Speech2EMR Clinic Platform — Initial Schema

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Enums
CREATE TYPE user_role AS ENUM ('admin', 'doctor');
CREATE TYPE consultation_status AS ENUM ('draft', 'live', 'completed');
CREATE TYPE consultation_type AS ENUM ('new', 'follow_up');
CREATE TYPE field_type AS ENUM ('text', 'yes_no', 'select', 'textarea', 'number');
CREATE TYPE field_source AS ENUM ('ai', 'manual');

-- Clinics
CREATE TABLE clinics (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  logo_url TEXT,
  settings JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Profiles (extends auth.users)
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'doctor',
  specialty TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Departments
CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Form templates
CREATE TABLE form_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  is_default BOOLEAN DEFAULT FALSE,
  is_global BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Form template fields
CREATE TABLE form_template_fields (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  template_id UUID NOT NULL REFERENCES form_templates(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT 'General',
  field_type field_type NOT NULL DEFAULT 'text',
  field_order INT NOT NULL DEFAULT 0,
  required BOOLEAN DEFAULT FALSE,
  help_text TEXT,
  options JSONB,
  UNIQUE(template_id, field_key)
);

-- Patients
CREATE TABLE patients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  age INT,
  gender TEXT,
  phone TEXT,
  email TEXT,
  mrn TEXT,
  date_of_birth DATE,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_patients_clinic ON patients(clinic_id);
CREATE INDEX idx_patients_name ON patients(clinic_id, full_name);

-- Consultations
CREATE TABLE consultations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES profiles(id) ON DELETE SET NULL,
  template_id UUID NOT NULL REFERENCES form_templates(id) ON DELETE RESTRICT,
  parent_consultation_id UUID REFERENCES consultations(id) ON DELETE SET NULL,
  status consultation_status NOT NULL DEFAULT 'draft',
  type consultation_type NOT NULL DEFAULT 'new',
  ai_summary TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_consultations_patient ON consultations(patient_id);
CREATE INDEX idx_consultations_doctor ON consultations(doctor_id);
CREATE INDEX idx_consultations_clinic ON consultations(clinic_id);

-- Consultation field values
CREATE TABLE consultation_fields (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  section TEXT DEFAULT 'General',
  value TEXT,
  previous_value TEXT,
  confidence FLOAT DEFAULT 0,
  action TEXT DEFAULT 'auto_fill',
  is_dynamic BOOLEAN DEFAULT FALSE,
  source field_source DEFAULT 'ai',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(consultation_id, field_key)
);

-- Transcript entries
CREATE TABLE transcript_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  speaker TEXT NOT NULL,
  text TEXT NOT NULL,
  t_start FLOAT NOT NULL DEFAULT 0,
  t_end FLOAT NOT NULL DEFAULT 0,
  confidence FLOAT DEFAULT 1.0,
  use_for_form BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_transcript_consultation ON transcript_entries(consultation_id);

-- Dynamic field events audit log
CREATE TABLE dynamic_field_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  section TEXT DEFAULT 'Follow-up Questions',
  triggered_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Helper: get user's clinic_id
CREATE OR REPLACE FUNCTION auth_clinic_id()
RETURNS UUID AS $$
  SELECT clinic_id FROM profiles WHERE id = auth.uid()
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

-- RLS
ALTER TABLE clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_template_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultation_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE dynamic_field_events ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (clinic_id = auth_clinic_id() OR id = auth.uid());
CREATE POLICY profiles_update ON profiles FOR UPDATE
  USING (id = auth.uid());

-- Clinics policies
CREATE POLICY clinics_select ON clinics FOR SELECT
  USING (id = auth_clinic_id());

-- Departments policies
CREATE POLICY departments_all ON departments FOR ALL
  USING (clinic_id = auth_clinic_id());

-- Form templates: global templates visible to all, clinic templates to clinic members
CREATE POLICY form_templates_select ON form_templates FOR SELECT
  USING (is_global = TRUE OR clinic_id = auth_clinic_id() OR clinic_id IS NULL);
CREATE POLICY form_templates_manage ON form_templates FOR ALL
  USING (clinic_id = auth_clinic_id());

-- Form template fields
CREATE POLICY form_template_fields_select ON form_template_fields FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM form_templates t
    WHERE t.id = template_id AND (t.is_global = TRUE OR t.clinic_id = auth_clinic_id() OR t.clinic_id IS NULL)
  ));
CREATE POLICY form_template_fields_manage ON form_template_fields FOR ALL
  USING (EXISTS (
    SELECT 1 FROM form_templates t WHERE t.id = template_id AND t.clinic_id = auth_clinic_id()
  ));

-- Patients policies
CREATE POLICY patients_all ON patients FOR ALL
  USING (clinic_id = auth_clinic_id());

-- Consultations policies
CREATE POLICY consultations_all ON consultations FOR ALL
  USING (clinic_id = auth_clinic_id());

-- Consultation fields policies
CREATE POLICY consultation_fields_all ON consultation_fields FOR ALL
  USING (EXISTS (
    SELECT 1 FROM consultations c WHERE c.id = consultation_id AND c.clinic_id = auth_clinic_id()
  ));

-- Transcript policies
CREATE POLICY transcript_all ON transcript_entries FOR ALL
  USING (EXISTS (
    SELECT 1 FROM consultations c WHERE c.id = consultation_id AND c.clinic_id = auth_clinic_id()
  ));

-- Dynamic field events policies
CREATE POLICY dynamic_events_all ON dynamic_field_events FOR ALL
  USING (EXISTS (
    SELECT 1 FROM consultations c WHERE c.id = consultation_id AND c.clinic_id = auth_clinic_id()
  ));

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, role, clinic_id)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'doctor',
    '00000000-0000-0000-0000-000000000001'::uuid
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Seed: default clinic + departments + templates
INSERT INTO clinics (id, name, address) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Speech2EMR Demo Clinic', '123 Medical Center Drive');

INSERT INTO departments (clinic_id, name, description) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Sexual Health', 'ED/PE and sexual wellness consultations'),
  ('00000000-0000-0000-0000-000000000001', 'General Medicine', 'General outpatient consultations');

-- Sexual Health template (global)
INSERT INTO form_templates (id, clinic_id, name, description, is_default, is_global) VALUES
  ('00000000-0000-0000-0000-000000000010', NULL, 'Sexual Health Consultation', 'ED/PE clinic consultation form', TRUE, TRUE);

INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000010', 'age', 'Age', 'Demographics', 1),
  ('00000000-0000-0000-0000-000000000010', 'height', 'Height', 'Demographics', 2),
  ('00000000-0000-0000-0000-000000000010', 'weight', 'Weight (kg)', 'Demographics', 3),
  ('00000000-0000-0000-0000-000000000010', 'city', 'City', 'Demographics', 4),
  ('00000000-0000-0000-0000-000000000010', 'occupation', 'Occupation', 'Demographics', 5),
  ('00000000-0000-0000-0000-000000000010', 'relationship_status', 'Relationship Status', 'Demographics', 6),
  ('00000000-0000-0000-0000-000000000010', 'currently_having_sex', 'Currently sexually active?', 'Demographics', 7),
  ('00000000-0000-0000-0000-000000000010', 'first_consultation', 'First consultation for this issue?', 'Consultation History', 8),
  ('00000000-0000-0000-0000-000000000010', 'tried_earlier', 'Previous treatments tried', 'Consultation History', 9),
  ('00000000-0000-0000-0000-000000000010', 'current_symptoms', 'Current symptoms', 'Consultation History', 10),
  ('00000000-0000-0000-0000-000000000010', 'main_issue', 'Main issue (ED/PE/Both)', 'Consultation History', 11),
  ('00000000-0000-0000-0000-000000000010', 'ed_since_when', 'ED duration', 'Erectile Dysfunction', 12),
  ('00000000-0000-0000-0000-000000000010', 'ed_get_erections', 'Gets erections at all?', 'Erectile Dysfunction', 13),
  ('00000000-0000-0000-0000-000000000010', 'ed_time_to_erect', 'Time to get erection', 'Erectile Dysfunction', 14),
  ('00000000-0000-0000-0000-000000000010', 'ed_stays_hard', 'Erection stays hard?', 'Erectile Dysfunction', 15),
  ('00000000-0000-0000-0000-000000000010', 'ed_hard_enough', 'Hard enough for penetration?', 'Erectile Dysfunction', 16),
  ('00000000-0000-0000-0000-000000000010', 'ed_morning_erections', 'Morning erections', 'Erectile Dysfunction', 17),
  ('00000000-0000-0000-0000-000000000010', 'ed_masturbation_erections', 'Erections during masturbation', 'Erectile Dysfunction', 18),
  ('00000000-0000-0000-0000-000000000010', 'pe_since_when', 'PE duration', 'Premature Ejaculation', 19),
  ('00000000-0000-0000-0000-000000000010', 'pe_ejaculation_time', 'Ejaculation time during sex', 'Premature Ejaculation', 20),
  ('00000000-0000-0000-0000-000000000010', 'pe_tip_sensitive', 'Penis tip sensitivity', 'Premature Ejaculation', 21),
  ('00000000-0000-0000-0000-000000000010', 'pe_control_masturbation', 'Control during masturbation', 'Premature Ejaculation', 22),
  ('00000000-0000-0000-0000-000000000010', 'masturbation_method', 'Masturbation method', 'Masturbation Habits', 23),
  ('00000000-0000-0000-0000-000000000010', 'masturbation_grip', 'Grip strength', 'Masturbation Habits', 24),
  ('00000000-0000-0000-0000-000000000010', 'masturbation_frequency', 'Masturbation frequency', 'Masturbation Habits', 25),
  ('00000000-0000-0000-0000-000000000010', 'porn_frequency', 'Pornography frequency', 'Masturbation Habits', 26),
  ('00000000-0000-0000-0000-000000000010', 'performance_anxiety', 'Performance anxiety', 'Psychological', 27),
  ('00000000-0000-0000-0000-000000000010', 'multiple_partners', 'Multiple partners', 'Psychological', 28),
  ('00000000-0000-0000-0000-000000000010', 'issue_with_partners', 'Issue with all partners?', 'Psychological', 29),
  ('00000000-0000-0000-0000-000000000010', 'partner_response', 'Partner response to issue', 'Psychological', 30),
  ('00000000-0000-0000-0000-000000000010', 'chronic_conditions', 'Chronic conditions', 'Medical History', 31),
  ('00000000-0000-0000-0000-000000000010', 'other_chronic_conditions', 'Other chronic conditions', 'Medical History', 32),
  ('00000000-0000-0000-0000-000000000010', 'current_medications', 'Current medications', 'Medical History', 33),
  ('00000000-0000-0000-0000-000000000010', 'other_medications', 'Other medications', 'Medical History', 34),
  ('00000000-0000-0000-0000-000000000010', 'surgery_injury', 'Surgery/injury history', 'Medical History', 35),
  ('00000000-0000-0000-0000-000000000010', 'alcohol_frequency', 'Alcohol frequency', 'Lifestyle', 36),
  ('00000000-0000-0000-0000-000000000010', 'smoking_frequency', 'Smoking frequency', 'Lifestyle', 37),
  ('00000000-0000-0000-0000-000000000010', 'other_substances', 'Other substances', 'Lifestyle', 38),
  ('00000000-0000-0000-0000-000000000010', 'stress_level', 'Stress level', 'Lifestyle', 39),
  ('00000000-0000-0000-0000-000000000010', 'sleep_quality', 'Sleep quality', 'Lifestyle', 40),
  ('00000000-0000-0000-0000-000000000010', 'physical_activity', 'Physical activity', 'Lifestyle', 41),
  ('00000000-0000-0000-0000-000000000010', 'other_information', 'Other relevant information', 'Other', 42);

-- General Medicine template (global)
INSERT INTO form_templates (id, clinic_id, name, description, is_default, is_global) VALUES
  ('00000000-0000-0000-0000-000000000011', NULL, 'General Medicine Consultation', 'Standard outpatient consultation', FALSE, TRUE);

INSERT INTO form_template_fields (template_id, field_key, label, section, field_order) VALUES
  ('00000000-0000-0000-0000-000000000011', 'chief_complaint', 'Chief Complaint', 'Present Illness', 1),
  ('00000000-0000-0000-0000-000000000011', 'history_present_illness', 'History of Present Illness', 'Present Illness', 2),
  ('00000000-0000-0000-0000-000000000011', 'onset_duration', 'Onset & Duration', 'Present Illness', 3),
  ('00000000-0000-0000-0000-000000000011', 'associated_symptoms', 'Associated Symptoms', 'Present Illness', 4),
  ('00000000-0000-0000-0000-000000000011', 'past_medical_history', 'Past Medical History', 'History', 5),
  ('00000000-0000-0000-0000-000000000011', 'past_surgical_history', 'Past Surgical History', 'History', 6),
  ('00000000-0000-0000-0000-000000000011', 'current_medications', 'Current Medications', 'History', 7),
  ('00000000-0000-0000-0000-000000000011', 'allergies', 'Allergies', 'History', 8),
  ('00000000-0000-0000-0000-000000000011', 'family_history', 'Family History', 'History', 9),
  ('00000000-0000-0000-0000-000000000011', 'social_history', 'Social History', 'History', 10),
  ('00000000-0000-0000-0000-000000000011', 'vitals_bp', 'Blood Pressure', 'Vitals', 11),
  ('00000000-0000-0000-0000-000000000011', 'vitals_hr', 'Heart Rate', 'Vitals', 12),
  ('00000000-0000-0000-0000-000000000011', 'vitals_temp', 'Temperature', 'Vitals', 13),
  ('00000000-0000-0000-0000-000000000011', 'physical_exam', 'Physical Examination', 'Examination', 14),
  ('00000000-0000-0000-0000-000000000011', 'assessment', 'Assessment / Diagnosis', 'Assessment', 15),
  ('00000000-0000-0000-0000-000000000011', 'plan', 'Plan / Recommendations', 'Plan', 16);
