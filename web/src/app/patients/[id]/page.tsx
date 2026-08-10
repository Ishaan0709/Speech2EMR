import Link from "next/link";
import { ArrowLeft, PlusCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import type { Consultation, Patient, Profile } from "@/lib/types";

export default async function PatientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();

  const { data: patient } = await supabase.from("patients").select("*").eq("id", id).single();
  const { data: consultations } = await supabase
    .from("consultations")
    .select("*, form_templates(name)")
    .eq("patient_id", id)
    .order("created_at", { ascending: false });

  if (!patient) {
    return <AppShell profile={profile as Profile}><p>Patient not found</p></AppShell>;
  }

  return (
    <AppShell profile={profile as Profile}>
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Link href="/patients"><Button variant="ghost" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link>
          <div className="flex-1">
            <h1 className="text-2xl font-bold">{patient.full_name}</h1>
            <p className="text-slate-500">
              {patient.age ? `${patient.age} years` : ""} {patient.gender ? `· ${patient.gender}` : ""}
              {patient.phone ? ` · ${patient.phone}` : ""}
            </p>
          </div>
          <Link href={`/consultations/new?patient=${id}`}>
            <Button><PlusCircle className="h-4 w-4" /> New Consultation</Button>
          </Link>
        </div>

        <Card>
          <CardHeader><CardTitle>Consultation History</CardTitle></CardHeader>
          <CardContent>
            {(consultations as Consultation[])?.length === 0 ? (
              <p className="py-6 text-center text-slate-500">No consultations yet.</p>
            ) : (
              <div className="relative space-y-0">
                {(consultations as Consultation[]).map((c, i) => (
                  <div key={c.id} className="relative flex gap-4 pb-8">
                    {i < (consultations?.length || 0) - 1 && (
                      <div className="absolute left-[11px] top-6 h-full w-0.5 bg-slate-200" />
                    )}
                    <div className="relative z-10 mt-1 h-6 w-6 shrink-0 rounded-full border-2 border-teal-500 bg-white" />
                    <Link href={`/consultations/${c.id}`} className="flex-1 rounded-lg border border-slate-200 p-4 hover:bg-slate-50">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">{c.form_templates?.name || "Consultation"}</p>
                          <p className="text-sm text-slate-500">{formatDate(c.created_at)}</p>
                          {c.ai_summary && <p className="mt-2 text-sm text-slate-600 line-clamp-2">{c.ai_summary}</p>}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <Badge variant={c.status === "live" ? "live" : c.status === "completed" ? "success" : "default"}>{c.status}</Badge>
                          {c.type === "follow_up" && <Badge variant="info">Follow-up</Badge>}
                        </div>
                      </div>
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
