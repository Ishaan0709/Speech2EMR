-- Fix template ↔ department links when IDs don't match (e.g. partial migration run)

-- Link templates to departments by name pattern
UPDATE form_templates t
SET department_id = d.id
FROM departments d
WHERE t.department_id IS DISTINCT FROM d.id
  AND d.clinic_id = '00000000-0000-0000-0000-000000000001'
  AND (
    t.name ILIKE d.name || '%'
    OR t.name ILIKE '%' || d.name || '%'
  );

-- Re-insert missing specialty templates (safe upsert)
INSERT INTO form_templates (id, clinic_id, department_id, name, description, is_default, is_global)
SELECT
  v.id, NULL, d.id, v.name, v.description, FALSE, TRUE
FROM (VALUES
  ('00000000-0000-0000-0000-000000000012'::uuid, 'Cardiology', 'Cardiology Consultation', 'Cardiac assessment and follow-up'),
  ('00000000-0000-0000-0000-000000000013'::uuid, 'Dermatology', 'Dermatology Consultation', 'Skin condition assessment'),
  ('00000000-0000-0000-0000-000000000014'::uuid, 'Pediatrics', 'Pediatrics Consultation', 'Pediatric outpatient visit'),
  ('00000000-0000-0000-0000-000000000015'::uuid, 'Psychiatry', 'Psychiatry Consultation', 'Mental health evaluation'),
  ('00000000-0000-0000-0000-000000000016'::uuid, 'Orthopedics', 'Orthopedics Consultation', 'Musculoskeletal assessment'),
  ('00000000-0000-0000-0000-000000000017'::uuid, 'ENT', 'ENT Consultation', 'ENT examination'),
  ('00000000-0000-0000-0000-000000000018'::uuid, 'Gynecology', 'Gynecology Consultation', 'Gynecological assessment')
) AS v(id, dept_name, name, description)
JOIN departments d ON d.name = v.dept_name AND d.clinic_id = '00000000-0000-0000-0000-000000000001'
ON CONFLICT (id) DO UPDATE SET
  department_id = EXCLUDED.department_id,
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  is_global = TRUE;
