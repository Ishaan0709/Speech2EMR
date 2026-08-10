import Link from "next/link";
import { cookies } from "next/headers";
import { PlusCircle, Users, FileText, Activity } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { DEMO_CLINIC_ID } from "@/lib/supabase/client";
import { DEMO_PROFILE } from "@/lib/demo-mode";
import type { Consultation, Profile } from "@/lib/types";

async function getDashboardData(userId: string) {
  const supabase = await createClient();

  let { data: profile } = await supabase.from("profiles").select("*").eq("id", userId).single();

  if (profile && !profile.clinic_id) {
    await supabase.from("profiles").update({ clinic_id: DEMO_CLINIC_ID }).eq("id", userId);
    profile = { ...profile, clinic_id: DEMO_CLINIC_ID };
  }

  const clinicId = profile?.clinic_id || DEMO_CLINIC_ID;

  const [patientsRes, consultationsRes, clinicRes] = await Promise.all([
    supabase.from("patients").select("id", { count: "exact", head: true }).eq("clinic_id", clinicId),
    supabase
      .from("consultations")
      .select("*, patients(full_name), form_templates(name)")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: false })
      .limit(8),
    supabase.from("clinics").select("*").eq("id", clinicId).single(),
  ]);

  return {
    profile: profile as Profile | null,
    clinic: clinicRes.data,
    patientCount: patientsRes.count || 0,
    consultations: (consultationsRes.data || []) as Consultation[],
  };
}

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const isDemo = cookieStore.get("speech2emr_demo")?.value === "1";

  if (isDemo) {
    return (
      <AppShell profile={DEMO_PROFILE as Profile}>
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
              <p className="text-slate-500">Speech2EMR Demo Clinic · Demo Mode</p>
            </div>
            <Link href="/consultations/new">
              <Button size="lg"><PlusCircle className="h-4 w-4" /> New Consultation</Button>
            </Link>
          </div>
          <Card>
            <CardContent className="p-6 text-sm text-slate-600">
              You are in <strong>Demo Mode</strong> — data is stored locally in your browser.
              Configure Supabase in <code>web/.env.local</code> for full persistence and multi-doctor support.
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { profile, clinic, patientCount, consultations } = await getDashboardData(user.id);
  const liveCount = consultations.filter((c) => c.status === "live").length;
  const todayCount = consultations.filter((c) => {
    const d = new Date(c.created_at);
    const now = new Date();
    return d.toDateString() === now.toDateString();
  }).length;

  return (
    <AppShell profile={profile}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
            <p className="text-slate-500">{clinic?.name || "Your Clinic"}</p>
          </div>
          <Link href="/consultations/new">
            <Button size="lg">
              <PlusCircle className="h-4 w-4" />
              New Consultation
            </Button>
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Patients", value: patientCount, icon: Users },
            { label: "Today's Consultations", value: todayCount, icon: FileText },
            { label: "Live Sessions", value: liveCount, icon: Activity },
            { label: "Total Recent", value: consultations.length, icon: FileText },
          ].map(({ label, value, icon: Icon }) => (
            <Card key={label}>
              <CardContent className="flex items-center gap-4 p-6">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-600">
                  <Icon className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{value}</p>
                  <p className="text-sm text-slate-500">{label}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Recent Consultations</CardTitle>
            <CardDescription>Latest patient sessions across your clinic</CardDescription>
          </CardHeader>
          <CardContent>
            {consultations.length === 0 ? (
              <p className="py-8 text-center text-slate-500">No consultations yet. Start your first session.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {consultations.map((c) => (
                  <Link
                    key={c.id}
                    href={`/consultations/${c.id}`}
                    className="flex items-center justify-between py-4 transition-colors hover:bg-slate-50 -mx-2 px-2 rounded-lg"
                  >
                    <div>
                      <p className="font-medium">{c.patients?.full_name || "Unknown Patient"}</p>
                      <p className="text-sm text-slate-500">
                        {c.form_templates?.name} · {c.type === "follow_up" ? "Follow-up" : "New visit"}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge variant={c.status === "live" ? "live" : c.status === "completed" ? "success" : "default"}>
                        {c.status}
                      </Badge>
                      <span className="text-xs text-slate-400">{formatDate(c.created_at)}</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
