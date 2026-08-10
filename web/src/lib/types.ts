export type UserRole = "admin" | "doctor";

export interface Profile {
  id: string;
  clinic_id: string | null;
  full_name: string;
  role: UserRole;
  specialty: string | null;
  avatar_url: string | null;
}

export interface Clinic {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
}

export interface Patient {
  id: string;
  clinic_id: string;
  full_name: string;
  age: number | null;
  gender: string | null;
  phone: string | null;
  email: string | null;
  mrn: string | null;
  notes: string | null;
  created_at: string;
}

export interface FormTemplate {
  id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_global: boolean;
  department_id: string | null;
}

export interface FormTemplateField {
  id: string;
  template_id: string;
  field_key: string;
  label: string;
  section: string;
  field_type: string;
  field_order: number;
  required: boolean;
  help_text: string | null;
}

export interface Consultation {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string;
  template_id: string;
  parent_consultation_id: string | null;
  status: "draft" | "live" | "completed";
  type: "new" | "follow_up";
  ai_summary: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  patients?: Patient;
  form_templates?: FormTemplate;
}

export interface ConsultationField {
  id: string;
  consultation_id: string;
  field_key: string;
  label: string;
  section: string;
  value: string | null;
  previous_value: string | null;
  confidence: number;
  action: string;
  is_dynamic: boolean;
  source: string;
}

export interface TranscriptEntry {
  speaker: string;
  text: string;
  t_start: number;
  t_end: number;
  confidence: number;
  use_for_form?: boolean;
}

export interface FieldMeta {
  field_key: string;
  label: string;
  section: string;
  field_type?: string;
  field_order?: number;
}

export interface DynamicFieldMeta {
  field_key: string;
  label: string;
  section: string;
  triggered_by?: string;
}

export interface FormFieldValue {
  value: string;
  confidence: number;
  action: string;
  status?: string;
  previous_value?: string;
}

export interface WsFormState {
  type: "form_state";
  consultation_id?: string;
  template_name?: string;
  patient_name?: string;
  consultation_type?: string;
  form: Record<string, FormFieldValue[]>;
  template_fields: FieldMeta[];
  dynamic_fields: DynamicFieldMeta[];
  prior_fields?: Record<string, string>;
  prior_summary?: string | null;
  conversation: TranscriptEntry[];
}

export interface WsFieldUpdate {
  type: "field_update";
  field: string;
  value: string;
  confidence: number;
  action: string;
  status?: string;
}

export interface WsDynamicFieldAdd {
  type: "dynamic_field_add";
  field_key: string;
  label: string;
  section: string;
  triggered_by?: string;
}

export type WsMessage =
  | WsFormState
  | WsFieldUpdate
  | { type: "form_update"; fields: Record<string, FormFieldValue> }
  | { type: "transcript_update"; entry: TranscriptEntry }
  | { type: "form_reset" }
  | { type: "speaker_corrected"; t_start: number; text: string; new_speaker: string }
  | { type: "capture_finished" }
  | { type: "ping" }
  | WsDynamicFieldAdd;
