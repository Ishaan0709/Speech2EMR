export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  return (
    Boolean(url && key) &&
    !url.includes("placeholder") &&
    !url.includes("your-project") &&
    key !== "placeholder-key" &&
    key !== "your-anon-key"
  );
}

export const DEMO_COOKIE = "speech2emr_demo";

export function isDemoMode(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.includes(`${DEMO_COOKIE}=1`);
}

export function enableDemoMode() {
  document.cookie = `${DEMO_COOKIE}=1; path=/; max-age=86400`;
}

export const DEMO_USER = {
  id: "demo-user-0001",
  email: "demo@speech2emr.local",
  user_metadata: { full_name: "Demo Doctor" },
};

export const DEMO_PROFILE = {
  id: "demo-user-0001",
  clinic_id: "00000000-0000-0000-0000-000000000001",
  full_name: "Demo Doctor",
  role: "admin" as const,
  specialty: "General Medicine",
  avatar_url: null,
};

export interface DemoPatient {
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

const PATIENTS_KEY = "speech2emr_demo_patients";

export function getDemoPatients(): DemoPatient[] {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(PATIENTS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveDemoPatient(p: Omit<DemoPatient, "id" | "created_at" | "clinic_id">) {
  const patients = getDemoPatients();
  const entry: DemoPatient = {
    ...p,
    id: crypto.randomUUID(),
    clinic_id: "00000000-0000-0000-0000-000000000001",
    created_at: new Date().toISOString(),
  };
  patients.push(entry);
  localStorage.setItem(PATIENTS_KEY, JSON.stringify(patients));
  return entry;
}

export interface DemoConsultation {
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
  patients?: { full_name: string };
  form_templates?: { name: string };
}

const CONSULTS_KEY = "speech2emr_demo_consultations";

export function getDemoConsultations(): DemoConsultation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(CONSULTS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveDemoConsultation(c: Omit<DemoConsultation, "id" | "created_at">) {
  const list = getDemoConsultations();
  const entry: DemoConsultation = {
    ...c,
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
  };
  list.unshift(entry);
  localStorage.setItem(CONSULTS_KEY, JSON.stringify(list));
  return entry;
}
