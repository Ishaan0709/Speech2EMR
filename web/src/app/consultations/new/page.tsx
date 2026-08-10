"use client";

import { useEffect, useMemo, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { AppShell } from "@/components/layout/app-shell";
import { StepIndicator } from "@/components/consultation/step-indicator";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { DEMO_CLINIC_ID } from "@/lib/supabase/client";
import { API_URL, cn } from "@/lib/utils";
import {
  CONSULTATION_MODES,
  DEPARTMENT_SPECIALTY_MAP,
  DOCTOR_SPECIALTIES,
  getTemplatesForDepartment,
  LANGUAGES,
  PRIORITY_LEVELS,
  type Department,
} from "@/lib/consultation-options";
import type { FormTemplate, Patient, Profile, Consultation } from "@/lib/types";

function NewConsultationWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedPatient = searchParams.get("patient");
  const supabase = createClient();

  const [step, setStep] = useState(1);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [priorConsultations, setPriorConsultations] = useState<Consultation[]>([]);
  const [error, setError] = useState("");

  const [patientId, setPatientId] = useState(preselectedPatient || "");
  const [departmentId, setDepartmentId] = useState("");
  const [doctorSpecialty, setDoctorSpecialty] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [visitType, setVisitType] = useState<"new" | "follow_up">("new");
  const [consultationMode, setConsultationMode] = useState("video_meet");
  const [priority, setPriority] = useState("routine");
  const [language, setLanguage] = useState("English");
  const [parentId, setParentId] = useState("");
  const [newPatient, setNewPatient] = useState({ full_name: "", age: "", gender: "" });
  const [loading, setLoading] = useState(false);

  const selectedDepartment = departments.find((d) => d.id === departmentId);
  const filteredTemplates = useMemo(
    () => getTemplatesForDepartment(templates, selectedDepartment),
    [templates, selectedDepartment]
  );
  const selectedTemplate = templates.find((t) => t.id === templateId);
  const patientName =
    patients.find((p) => p.id === patientId)?.full_name || newPatient.full_name;

  useEffect(() => {
    loadInitial();
  }, []);

  useEffect(() => {
    if (patientId) loadPriorConsultations(patientId);
  }, [patientId]);

  useEffect(() => {
    if (!departmentId) return;
    const dept = departments.find((d) => d.id === departmentId);
    if (dept && DEPARTMENT_SPECIALTY_MAP[dept.name]) {
      setDoctorSpecialty(DEPARTMENT_SPECIALTY_MAP[dept.name]);
    }
    const deptTemplates = getTemplatesForDepartment(
      templates,
      departments.find((d) => d.id === departmentId)
    );
    if (deptTemplates.length) {
      const preferred = deptTemplates.find((t) => t.is_default) || deptTemplates[0];
      setTemplateId(preferred.id);
    } else {
      setTemplateId("");
    }
  }, [departmentId, departments, templates]);

  async function ensureClinicId(userId: string): Promise<string> {
    let clinicId = profile?.clinic_id || DEMO_CLINIC_ID;
    if (!profile?.clinic_id) {
      const { data } = await supabase
        .from("profiles")
        .update({ clinic_id: DEMO_CLINIC_ID })
        .eq("id", userId)
        .select()
        .single();
      if (data) {
        setProfile(data);
        clinicId = data.clinic_id || DEMO_CLINIC_ID;
      }
    }
    return clinicId;
  }

  async function loadInitial() {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    let prof: Profile | null = null;
    const { data: profData } = await supabase.from("profiles").select("*").eq("id", user.id).single();
    prof = profData;

    if (prof && !prof.clinic_id) {
      const { data: updated } = await supabase
        .from("profiles")
        .update({ clinic_id: DEMO_CLINIC_ID })
        .eq("id", user.id)
        .select()
        .single();
      prof = updated || prof;
    }

    setProfile(prof);
    if (prof?.specialty) setDoctorSpecialty(prof.specialty);

    const clinicId = prof?.clinic_id || DEMO_CLINIC_ID;
    const [patRes, deptRes, tplRes] = await Promise.all([
      supabase.from("patients").select("*").eq("clinic_id", clinicId).order("full_name"),
      supabase.from("departments").select("*").eq("clinic_id", clinicId).order("name"),
      supabase
        .from("form_templates")
        .select("id, name, description, is_default, is_global, department_id")
        .order("name"),
    ]);

    setPatients(patRes.data || []);
    const depts = (deptRes.data as Department[]) || [];
    setDepartments(depts);
    const tpls = tplRes.data || [];
    setTemplates(tpls);

    if (depts.length) {
      setDepartmentId(depts[0].id);
    } else if (tpls.length) {
      setTemplateId(tpls.find((t: FormTemplate) => t.is_default)?.id || tpls[0].id);
    }
  }

  async function loadPriorConsultations(pid: string) {
    const { data } = await supabase
      .from("consultations")
      .select("id, created_at, ai_summary, form_templates(name)")
      .eq("patient_id", pid)
      .eq("status", "completed")
      .order("created_at", { ascending: false });
    setPriorConsultations((data as unknown as Consultation[]) || []);
  }

  async function startConsultation() {
    setLoading(true);
    setError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in");

      const clinicId = await ensureClinicId(user.id);
      let pid = patientId;

      if (!pid && newPatient.full_name) {
        const { data: created, error: patErr } = await supabase
          .from("patients")
          .insert({
            clinic_id: clinicId,
            created_by: user.id,
            full_name: newPatient.full_name,
            age: newPatient.age ? parseInt(newPatient.age) : null,
            gender: newPatient.gender || null,
          })
          .select()
          .single();
        if (patErr) throw new Error(patErr.message);
        pid = created!.id;
      }

      if (!pid) throw new Error("Please select or create a patient");
      if (!templateId) throw new Error("Please select a form template");

      const { data: consultation, error: consultErr } = await supabase
        .from("consultations")
        .insert({
          clinic_id: clinicId,
          patient_id: pid,
          doctor_id: user.id,
          template_id: templateId,
          status: "draft",
          type: visitType,
          parent_consultation_id: visitType === "follow_up" && parentId ? parentId : null,
        })
        .select()
        .single();

      if (consultErr) throw new Error(consultErr.message);

      const startRes = await fetch(`${API_URL}/api/consultations/${consultation!.id}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template_id: templateId,
          patient_id: pid,
          patient_name: patientName,
          clinic_id: clinicId,
          doctor_id: user.id,
          consultation_type: visitType,
          parent_consultation_id: visitType === "follow_up" ? parentId : null,
        }),
      });

      if (!startRes.ok) {
        const body = await startRes.json().catch(() => ({}));
        throw new Error(body.detail || `Backend error (${startRes.status})`);
      }

      router.push(`/consultations/${consultation!.id}`);
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : "Failed to start consultation");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell profile={profile}>
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">New Consultation</h1>
          <p className="mt-1 text-slate-500">Configure patient, specialty, and visit details</p>
        </div>

        <StepIndicator current={step} />

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {step === 1 && (
          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle>Patient</CardTitle>
              <CardDescription>Choose an existing patient or register a new one</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label>Existing Patient</Label>
                <Select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
                  <option value="">— Select patient —</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} {p.mrn ? `(MRN: ${p.mrn})` : ""}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-white px-2 text-slate-400">or register new</span>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-2 sm:col-span-3">
                  <Label>Full Name</Label>
                  <Input
                    placeholder="Patient full name"
                    value={newPatient.full_name}
                    onChange={(e) => setNewPatient({ ...newPatient, full_name: e.target.value })}
                    disabled={!!patientId}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Age</Label>
                  <Input
                    placeholder="Age"
                    value={newPatient.age}
                    onChange={(e) => setNewPatient({ ...newPatient, age: e.target.value })}
                    disabled={!!patientId}
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>Gender</Label>
                  <Select
                    value={newPatient.gender}
                    onChange={(e) => setNewPatient({ ...newPatient, gender: e.target.value })}
                    disabled={!!patientId}
                  >
                    <option value="">— Select —</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                    <option value="Prefer not to say">Prefer not to say</option>
                  </Select>
                </div>
              </div>
              <Button
                className="w-full"
                onClick={() => setStep(2)}
                disabled={!patientId && !newPatient.full_name}
              >
                Continue
              </Button>
            </CardContent>
          </Card>
        )}

        {step === 2 && (
          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle>Department & Specialty</CardTitle>
              <CardDescription>Select clinical department, your specialty, and form template</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Department</Label>
                  <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                    <option value="">— Select department —</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                  {selectedDepartment?.description && (
                    <p className="text-xs text-slate-500">{selectedDepartment.description}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Doctor Specialty</Label>
                  <Select value={doctorSpecialty} onChange={(e) => setDoctorSpecialty(e.target.value)}>
                    <option value="">— Select specialty —</option>
                    {DOCTOR_SPECIALTIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Form Template</Label>
                <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {filteredTemplates.length === 0 ? (
                    <option value="">No templates for this department</option>
                  ) : (
                    filteredTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))
                  )}
                </Select>
                {filteredTemplates.length === 0 && (
                  <p className="text-xs text-amber-600">
                    No form template linked to this department yet. Run migration{" "}
                    <code className="rounded bg-amber-50 px-1">004_fix_template_department_links.sql</code>{" "}
                    in Supabase SQL Editor, then refresh.
                  </p>
                )}
                {selectedTemplate?.description && (
                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    {selectedTemplate.description}
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <Button variant="outline" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button className="flex-1" onClick={() => setStep(3)} disabled={!templateId}>
                  Continue
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {step === 3 && (
          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle>Visit Details</CardTitle>
              <CardDescription>Visit type, consultation mode, and preferences</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label>Visit Type</Label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setVisitType("new")}
                    className={cn(
                      "rounded-xl border-2 px-4 py-3 text-left transition-all",
                      visitType === "new"
                        ? "border-teal-600 bg-teal-50 text-teal-900"
                        : "border-slate-200 hover:border-slate-300"
                    )}
                  >
                    <p className="font-semibold">New Visit</p>
                    <p className="text-xs text-slate-500">First consultation or new complaint</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisitType("follow_up")}
                    disabled={priorConsultations.length === 0}
                    className={cn(
                      "rounded-xl border-2 px-4 py-3 text-left transition-all disabled:opacity-40",
                      visitType === "follow_up"
                        ? "border-teal-600 bg-teal-50 text-teal-900"
                        : "border-slate-200 hover:border-slate-300"
                    )}
                  >
                    <p className="font-semibold">Follow-up</p>
                    <p className="text-xs text-slate-500">Continuing prior care</p>
                  </button>
                </div>
              </div>

              {visitType === "follow_up" && (
                <div className="space-y-2">
                  <Label>Prior Consultation</Label>
                  <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
                    <option value="">— Select prior visit —</option>
                    {priorConsultations.map((c) => (
                      <option key={c.id} value={c.id}>
                        {(c as Consultation & { form_templates?: { name: string } }).form_templates?.name} —{" "}
                        {new Date(c.created_at).toLocaleDateString()}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="space-y-2">
                <Label>Consultation Mode</Label>
                <div className="grid gap-2 sm:grid-cols-3">
                  {CONSULTATION_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setConsultationMode(mode.id)}
                      className={cn(
                        "rounded-lg border px-3 py-2.5 text-sm font-medium transition-all",
                        consultationMode === mode.id
                          ? "border-teal-600 bg-teal-600 text-white"
                          : "border-slate-200 text-slate-600 hover:border-slate-300"
                      )}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Priority</Label>
                  <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
                    {PRIORITY_LEVELS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Consultation Language</Label>
                  <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="flex gap-3">
                <Button variant="outline" onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button
                  className="flex-1"
                  onClick={() => setStep(4)}
                  disabled={visitType === "follow_up" && !parentId}
                >
                  Continue
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {step === 4 && (
          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle>Review & Start</CardTitle>
              <CardDescription>Audio capture begins when you open the consultation room</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { label: "Patient", value: patientName },
                  { label: "Department", value: selectedDepartment?.name || "—" },
                  { label: "Doctor Specialty", value: doctorSpecialty || "—" },
                  { label: "Form Template", value: selectedTemplate?.name || "—" },
                  {
                    label: "Visit Type",
                    value: visitType === "follow_up" ? "Follow-up consultation" : "New consultation",
                  },
                  {
                    label: "Mode",
                    value: CONSULTATION_MODES.find((m) => m.id === consultationMode)?.label || "—",
                  },
                  { label: "Priority", value: PRIORITY_LEVELS.find((p) => p.id === priority)?.label || "—" },
                  { label: "Language", value: language },
                ].map((row) => (
                  <div key={row.label} className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{row.label}</p>
                    <p className="mt-0.5 text-sm font-medium text-slate-800">{row.value}</p>
                  </div>
                ))}
              </div>

              <div className="flex gap-3">
                <Button variant="outline" onClick={() => setStep(3)}>
                  Back
                </Button>
                <Button className="flex-1" onClick={startConsultation} disabled={loading}>
                  {loading ? "Starting..." : "Start Consultation"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}

export default function NewConsultationPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center">Loading...</div>}>
      <NewConsultationWizard />
    </Suspense>
  );
}
