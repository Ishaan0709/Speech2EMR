"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEMO_CLINIC_ID } from "@/lib/supabase/client";
import { DEMO_PROFILE, getDemoPatients, saveDemoPatient, isSupabaseConfigured } from "@/lib/demo-mode";
import type { Patient, Profile } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export default function PatientsPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ full_name: "", age: "", gender: "", phone: "", mrn: "" });

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    const demoRes = await fetch("/api/demo");
    const { demo } = await demoRes.json();
    if (demo) {
      setIsDemo(true);
      setProfile(DEMO_PROFILE as Profile);
      setPatients(getDemoPatients() as Patient[]);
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
    const { data } = await supabase.from("patients").select("*").eq("clinic_id", clinicId).order("full_name");
    setPatients(data || []);
  }

  async function createPatient(e: React.FormEvent) {
    e.preventDefault();
    if (isDemo) {
      saveDemoPatient({
        full_name: form.full_name,
        age: form.age ? parseInt(form.age) : null,
        gender: form.gender || null,
        phone: form.phone || null,
        email: null,
        mrn: form.mrn || null,
        notes: null,
      });
    } else {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const clinicId = profile?.clinic_id || DEMO_CLINIC_ID;
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from("patients").insert({
        clinic_id: clinicId,
        created_by: user?.id,
        full_name: form.full_name,
        age: form.age ? parseInt(form.age) : null,
        gender: form.gender || null,
        phone: form.phone || null,
        mrn: form.mrn || null,
      });
    }
    setShowForm(false);
    setForm({ full_name: "", age: "", gender: "", phone: "", mrn: "" });
    loadData();
  }

  const filtered = patients.filter((p) =>
    p.full_name.toLowerCase().includes(search.toLowerCase()) ||
    p.mrn?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AppShell profile={profile}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Patients</h1>
            <p className="text-slate-500">Manage clinic patient records</p>
          </div>
          <Button onClick={() => setShowForm(!showForm)}>
            <Plus className="h-4 w-4" /> Add Patient
          </Button>
        </div>

        {showForm && (
          <Card>
            <CardHeader><CardTitle>New Patient</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={createPatient} className="grid gap-4 sm:grid-cols-2">
                <Input placeholder="Full name *" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />
                <Input placeholder="Age" type="number" value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} />
                <Input placeholder="Gender" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} />
                <Input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                <Input placeholder="MRN" value={form.mrn} onChange={(e) => setForm({ ...form, mrn: e.target.value })} />
                <Button type="submit">Save Patient</Button>
              </form>
            </CardContent>
          </Card>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-10" placeholder="Search by name or MRN..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        <div className="grid gap-3">
          {filtered.map((p) => (
            <Link key={p.id} href={`/patients/${p.id}`}>
              <Card className="transition-shadow hover:shadow-md">
                <CardContent className="flex items-center justify-between p-4">
                  <div>
                    <p className="font-semibold">{p.full_name}</p>
                    <p className="text-sm text-slate-500">
                      {p.age ? `${p.age} yrs` : ""} {p.gender ? `· ${p.gender}` : ""} {p.mrn ? `· MRN: ${p.mrn}` : ""}
                    </p>
                  </div>
                  <span className="text-xs text-slate-400">Added {formatDate(p.created_at)}</span>
                </CardContent>
              </Card>
            </Link>
          ))}
          {filtered.length === 0 && <p className="py-12 text-center text-slate-500">No patients found.</p>}
        </div>
      </div>
    </AppShell>
  );
}
