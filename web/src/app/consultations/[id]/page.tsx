import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { LiveConsultationRoom } from "@/components/consultation/live-consultation-room";
import type { Profile } from "@/lib/types";

export default async function ConsultationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();

  const { data: consultation } = await supabase
    .from("consultations")
    .select("*, patients(full_name), form_templates(name)")
    .eq("id", id)
    .single();

  if (!consultation) {
    return <AppShell profile={profile as Profile}><p>Consultation not found</p></AppShell>;
  }

  return (
    <AppShell profile={profile as Profile}>
      <LiveConsultationRoom
        consultationId={id}
        patientName={consultation.patients?.full_name || "Patient"}
        templateName={consultation.form_templates?.name || "Consultation"}
      />
    </AppShell>
  );
}
