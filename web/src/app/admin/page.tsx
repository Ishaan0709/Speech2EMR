"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, GripVertical, Trash2 } from "lucide-react";
import { DEMO_CLINIC_ID } from "@/lib/supabase/client";
import { DEMO_PROFILE, isSupabaseConfigured } from "@/lib/demo-mode";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { FormTemplate, FormTemplateField, Profile } from "@/lib/types";

export default function AdminPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("");
  const [fields, setFields] = useState<FormTemplateField[]>([]);
  const [clinicName, setClinicName] = useState("");
  const [newDept, setNewDept] = useState("");
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [newField, setNewField] = useState({ field_key: "", label: "", section: "General" });

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (selectedTemplate) loadFields(selectedTemplate);
  }, [selectedTemplate]);

  async function load() {
    const demoRes = await fetch("/api/demo");
    const { demo } = await demoRes.json();
    if (demo) {
      setProfile(DEMO_PROFILE as Profile);
      setClinicName("Speech2EMR Demo Clinic");
      return;
    }
    if (!isSupabaseConfigured()) return;
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data: prof } = await supabase.from("profiles").select("*").eq("id", user.id).single();
    setProfile(prof);
    const clinicId = prof?.clinic_id || DEMO_CLINIC_ID;

    const [clinicRes, tplRes, deptRes] = await Promise.all([
      supabase.from("clinics").select("name").eq("id", clinicId).single(),
      supabase.from("form_templates").select("*").or(`clinic_id.eq.${clinicId},is_global.eq.true`),
      supabase.from("departments").select("*").eq("clinic_id", clinicId),
    ]);
    setClinicName(clinicRes.data?.name || "");
    setTemplates(tplRes.data || []);
    setDepartments(deptRes.data || []);
    if (tplRes.data?.length) setSelectedTemplate(tplRes.data[0].id);
  }

  async function loadFields(templateId: string) {
    const { data } = await supabase.from("form_template_fields").select("*").eq("template_id", templateId).order("field_order");
    setFields(data || []);
  }

  async function saveClinicName() {
    const clinicId = profile?.clinic_id || DEMO_CLINIC_ID;
    await supabase.from("clinics").update({ name: clinicName }).eq("id", clinicId);
  }

  async function addDepartment() {
    if (!newDept) return;
    const clinicId = profile?.clinic_id || DEMO_CLINIC_ID;
    await supabase.from("departments").insert({ clinic_id: clinicId, name: newDept });
    setNewDept("");
    load();
  }

  async function addField() {
    if (!newField.field_key || !newField.label || !selectedTemplate) return;
    await supabase.from("form_template_fields").insert({
      template_id: selectedTemplate,
      field_key: newField.field_key,
      label: newField.label,
      section: newField.section,
      field_order: fields.length + 1,
    });
    setNewField({ field_key: "", label: "", section: "General" });
    loadFields(selectedTemplate);
  }

  async function deleteField(id: string) {
    await supabase.from("form_template_fields").delete().eq("id", id);
    loadFields(selectedTemplate);
  }

  async function createTemplate() {
    const clinicId = profile?.clinic_id || DEMO_CLINIC_ID;
    const { data } = await supabase.from("form_templates").insert({
      clinic_id: clinicId,
      name: "New Template",
      description: "Custom consultation template",
    }).select().single();
    if (data) {
      setTemplates((prev) => [...prev, data]);
      setSelectedTemplate(data.id);
    }
  }

  if (profile && profile.role !== "admin") {
    return (
      <AppShell profile={profile}>
        <p className="text-slate-500">Admin access required. Contact your clinic administrator.</p>
      </AppShell>
    );
  }

  return (
    <AppShell profile={profile}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Admin Settings</h1>
          <p className="text-slate-500">Manage clinic, departments, and form templates</p>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Clinic Profile</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label>Clinic Name</Label>
                <Input value={clinicName} onChange={(e) => setClinicName(e.target.value)} />
              </div>
              <Button onClick={saveClinicName}>Save</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Departments</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {departments.map((d) => (
                <div key={d.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">{d.name}</div>
              ))}
              <div className="flex gap-2">
                <Input placeholder="New department" value={newDept} onChange={(e) => setNewDept(e.target.value)} />
                <Button onClick={addDepartment}><Plus className="h-4 w-4" /></Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Form Templates</CardTitle>
              <CardDescription>Edit consultation form fields per specialty</CardDescription>
            </div>
            <Button variant="outline" onClick={createTemplate}><Plus className="h-4 w-4" /> New Template</Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <Select value={selectedTemplate} onChange={(e) => setSelectedTemplate(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name} {t.is_global ? "(Global)" : ""}</option>
              ))}
            </Select>

            <div className="space-y-2">
              {fields.map((f) => (
                <div key={f.id} className="flex items-center gap-3 rounded-lg border border-slate-100 p-3">
                  <GripVertical className="h-4 w-4 text-slate-300" />
                  <div className="flex-1">
                    <p className="text-sm font-medium">{f.label}</p>
                    <p className="text-xs text-slate-400">{f.section} · {f.field_key}</p>
                  </div>
                  {!templates.find((t) => t.id === selectedTemplate)?.is_global && (
                    <Button variant="ghost" size="icon" onClick={() => deleteField(f.id)}>
                      <Trash2 className="h-4 w-4 text-red-400" />
                    </Button>
                  )}
                </div>
              ))}
            </div>

            {!templates.find((t) => t.id === selectedTemplate)?.is_global && (
              <div className="grid gap-3 border-t pt-4 sm:grid-cols-4">
                <Input placeholder="field_key" value={newField.field_key} onChange={(e) => setNewField({ ...newField, field_key: e.target.value })} />
                <Input placeholder="Label" value={newField.label} onChange={(e) => setNewField({ ...newField, label: e.target.value })} />
                <Input placeholder="Section" value={newField.section} onChange={(e) => setNewField({ ...newField, section: e.target.value })} />
                <Button onClick={addField}>Add Field</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
