export interface Department {
  id: string;
  clinic_id: string;
  name: string;
  description: string | null;
}

export const DOCTOR_SPECIALTIES = [
  "General Physician",
  "Sexual Health Specialist",
  "Cardiologist",
  "Dermatologist",
  "Pediatrician",
  "Psychiatrist",
  "Orthopedic Surgeon",
  "ENT Specialist",
  "Gynecologist",
  "Internal Medicine",
  "Emergency Medicine",
  "Other",
] as const;

export const CONSULTATION_MODES = [
  { id: "video_meet", label: "Video Call (Meet/Zoom)", icon: "video" },
  { id: "in_person", label: "In-Person", icon: "user" },
  { id: "phone", label: "Phone Consultation", icon: "phone" },
] as const;

export const PRIORITY_LEVELS = [
  { id: "routine", label: "Routine", color: "slate" },
  { id: "urgent", label: "Urgent", color: "amber" },
  { id: "emergency", label: "Emergency", color: "red" },
] as const;

export const LANGUAGES = [
  "English",
  "Hindi",
  "Tamil",
  "Telugu",
  "Bengali",
  "Marathi",
  "Other",
] as const;

// Map department names to default doctor specialty
export const DEPARTMENT_SPECIALTY_MAP: Record<string, string> = {
  "Sexual Health": "Sexual Health Specialist",
  "General Medicine": "General Physician",
  "Cardiology": "Cardiologist",
  "Dermatology": "Dermatologist",
  "Pediatrics": "Pediatrician",
  "Psychiatry": "Psychiatrist",
  "Orthopedics": "Orthopedic Surgeon",
  "ENT": "ENT Specialist",
  "Gynecology": "Gynecologist",
};

export interface FormTemplateOption {
  id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_global: boolean;
  department_id: string | null;
}

/** Match templates to a department — by ID first, then by name (handles migration ID mismatches). */
export function getTemplatesForDepartment(
  templates: FormTemplateOption[],
  department: Department | undefined
): FormTemplateOption[] {
  if (!department) return templates;

  const byId = templates.filter((t) => t.department_id === department.id);
  if (byId.length) return byId;

  const deptLower = department.name.toLowerCase();
  const byName = templates.filter((t) => {
    const nameLower = t.name.toLowerCase();
    return (
      nameLower.includes(deptLower) ||
      nameLower.startsWith(deptLower) ||
      deptLower.startsWith(nameLower.split(" ")[0])
    );
  });
  if (byName.length) return byName;

  // Unlinked global templates — show as fallback only for General Medicine
  if (department.name === "General Medicine") {
    return templates.filter((t) => !t.department_id);
  }

  return [];
}
