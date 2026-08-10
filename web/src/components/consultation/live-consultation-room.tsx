"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Mic, MicOff, Radio, Save, Square, Lock, Unlock, Check, X, ExternalLink,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { API_URL, getWsUrl } from "@/lib/utils";
import type {
  DynamicFieldMeta, FieldMeta, FormFieldValue, TranscriptEntry, WsMessage,
} from "@/lib/types";

interface Suggestion {
  field: string;
  label: string;
  value: string;
  confidence: number;
}

export function LiveConsultationRoom({
  consultationId,
  patientName,
  templateName,
}: {
  consultationId: string;
  patientName: string;
  templateName: string;
}) {
  const router = useRouter();
  const supabase = createClient();
  const wsRef = useRef<WebSocket | null>(null);

  const [connected, setConnected] = useState(false);
  const [templateFields, setTemplateFields] = useState<FieldMeta[]>([]);
  const [dynamicFields, setDynamicFields] = useState<DynamicFieldMeta[]>([]);
  const [formData, setFormData] = useState<Record<string, FormFieldValue[]>>({});
  const [priorFields, setPriorFields] = useState<Record<string, string>>({});
  const [priorSummary, setPriorSummary] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [lockedFields, setLockedFields] = useState<Set<string>>(new Set());
  const [elapsed, setElapsed] = useState(0);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [consultationType, setConsultationType] = useState<string>("new");

  const allFields = useMemo(() => {
    const dynamicAsMeta: FieldMeta[] = dynamicFields.map((d) => ({
      field_key: d.field_key,
      label: d.label,
      section: d.section,
    }));
    return [...templateFields, ...dynamicAsMeta];
  }, [templateFields, dynamicFields]);

  const sections = useMemo(() => {
    const map = new Map<string, FieldMeta[]>();
    for (const f of allFields) {
      const sec = f.section || "General";
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(f);
    }
    return map;
  }, [allFields]);

  const getFieldValue = useCallback((key: string) => {
    const entries = formData[key];
    if (!entries?.length) return "";
    const best = [...entries].reverse().find((e) => e.action === "auto_fill" || e.action === "manual") || entries[entries.length - 1];
    return best?.value || "";
  }, [formData]);

  const getFieldMeta = useCallback((key: string) => {
    const entries = formData[key];
    if (!entries?.length) return null;
    return entries[entries.length - 1];
  }, [formData]);

  useEffect(() => {
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    connectWs();
    return () => wsRef.current?.close();
  }, [consultationId]);

  function connectWs() {
    const ws = new WebSocket(getWsUrl("/ws/form", consultationId));
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setTimeout(connectWs, 3000);
    };

    ws.onmessage = (ev) => {
      const data = JSON.parse(ev.data) as WsMessage;
      if (data.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }
      handleMessage(data);
    };
  }

  function handleMessage(data: WsMessage) {
    switch (data.type) {
      case "form_state":
        if (data.template_fields) setTemplateFields(data.template_fields);
        if (data.dynamic_fields) setDynamicFields(data.dynamic_fields);
        if (data.form) setFormData(data.form);
        if (data.prior_fields) setPriorFields(data.prior_fields);
        if (data.prior_summary) setPriorSummary(data.prior_summary);
        if (data.conversation) setTranscript(data.conversation);
        if (data.consultation_type) setConsultationType(data.consultation_type);
        break;
      case "field_update":
        if (lockedFields.has(data.field)) return;
        setFormData((prev) => ({
          ...prev,
          [data.field]: [...(prev[data.field] || []), {
            value: data.value,
            confidence: data.confidence,
            action: data.action,
            status: data.status,
          }],
        }));
        if (data.action === "suggestion") {
          const label = allFields.find((f) => f.field_key === data.field)?.label || data.field;
          setSuggestions((prev) => {
            const filtered = prev.filter((s) => s.field !== data.field);
            return [...filtered, { field: data.field, label, value: data.value, confidence: data.confidence }];
          });
        }
        break;
      case "form_update":
        for (const [field, meta] of Object.entries(data.fields)) {
          if (lockedFields.has(field)) continue;
          setFormData((prev) => ({
            ...prev,
            [field]: [...(prev[field] || []), meta],
          }));
        }
        break;
      case "dynamic_field_add":
        setDynamicFields((prev) => {
          if (prev.some((d) => d.field_key === data.field_key)) return prev;
          return [...prev, {
            field_key: data.field_key,
            label: data.label,
            section: data.section,
            triggered_by: data.triggered_by,
          }];
        });
        break;
      case "transcript_update":
        setTranscript((prev) => [...prev, data.entry]);
        break;
      case "speaker_corrected":
        setTranscript((prev) =>
          prev.map((e) =>
            Math.abs(e.t_start - data.t_start) < 0.5 && e.text === data.text
              ? { ...e, speaker: data.new_speaker }
              : e
          )
        );
        break;
      case "capture_finished":
        if ("ai_summary" in data && data.ai_summary) setAiSummary(data.ai_summary as string);
        break;
      case "form_reset":
        setFormData({});
        setTranscript([]);
        setSuggestions([]);
        break;
    }
  }

  function updateField(field: string, value: string) {
    setFormData((prev) => ({
      ...prev,
      [field]: [...(prev[field] || []), { value, confidence: 1, action: "manual" }],
    }));
    wsRef.current?.send(JSON.stringify({ type: "field_manual_update", field, value }));
  }

  function acceptSuggestion(s: Suggestion) {
    updateField(s.field, s.value);
    setSuggestions((prev) => prev.filter((x) => x.field !== s.field));
  }

  function toggleLock(field: string) {
    setLockedFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  }

  function swapSpeaker(entry: TranscriptEntry) {
    const newSpeaker = entry.speaker === "doctor" ? "patient" : "doctor";
    wsRef.current?.send(JSON.stringify({
      type: "speaker_correction",
      t_start: entry.t_start,
      text: entry.text,
      old_speaker: entry.speaker,
      new_speaker: newSpeaker,
    }));
  }

  function openExtension() {
    const server = new URL(API_URL).host;
    navigator.clipboard.writeText(consultationId);
    alert(
      "Consultation ID copied!\n\n" +
      "1. Click the Speech2EMR extension icon\n" +
      "2. Paste the ID into the Consultation ID field\n" +
      "3. Click Start Capture and share your Meet/Zoom tab"
    );
  }

  async function endConsultation() {
    await fetch(`${API_URL}/api/consultations/${consultationId}/stop`, { method: "POST" });
    await supabase.from("consultations").update({ status: "completed", ended_at: new Date().toISOString() }).eq("id", consultationId);
    router.push("/dashboard");
    router.refresh();
  }

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <h1 className="text-xl font-bold">{patientName}</h1>
          <p className="text-sm text-slate-500">{templateName} · {consultationType === "follow_up" ? "Follow-up" : "New visit"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={connected ? "success" : "warning"}>{connected ? "Connected" : "Reconnecting..."}</Badge>
          <Badge variant="info">{formatTime(elapsed)}</Badge>
          <Button variant="outline" size="sm" onClick={openExtension}>
            <ExternalLink className="h-4 w-4" /> Connect Audio
          </Button>
          <Button variant="destructive" size="sm" onClick={endConsultation}>
            <Square className="h-4 w-4" /> End Session
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-12">
        {/* Form Panel */}
        <div className="lg:col-span-5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-4 text-lg font-semibold">Consultation Form</h2>
          {[...sections.entries()].map(([section, fields]) => (
            <div key={section} className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-teal-700">{section}</h3>
              <div className="space-y-4">
                {fields.map((f) => {
                  const meta = getFieldMeta(f.field_key);
                  const prior = priorFields[f.field_key];
                  const value = getFieldValue(f.field_key);
                  const isDynamic = dynamicFields.some((d) => d.field_key === f.field_key);
                  const changed = prior && value && prior !== value;
                  return (
                    <div key={f.field_key} className={`rounded-lg border p-3 ${lockedFields.has(f.field_key) ? "border-amber-200 bg-amber-50/50" : "border-slate-100"}`}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="text-sm font-medium text-slate-700">
                          {f.label}
                          {isDynamic && <Badge variant="info" className="ml-2">Follow-up</Badge>}
                        </label>
                        <button type="button" onClick={() => toggleLock(f.field_key)} className="text-slate-400 hover:text-slate-600">
                          {lockedFields.has(f.field_key) ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                        </button>
                      </div>
                      {prior && (
                        <p className="mb-1 text-xs text-slate-400">Previous: {prior}</p>
                      )}
                      {(f.field_type === "textarea" || f.field_key.includes("history") || f.field_key.includes("information")) ? (
                        <Textarea
                          value={value}
                          readOnly={lockedFields.has(f.field_key)}
                          onChange={(e) => updateField(f.field_key, e.target.value)}
                          className={changed ? "border-amber-300 bg-amber-50" : ""}
                        />
                      ) : (
                        <Input
                          value={value}
                          readOnly={lockedFields.has(f.field_key)}
                          onChange={(e) => updateField(f.field_key, e.target.value)}
                          className={changed ? "border-amber-300 bg-amber-50" : ""}
                        />
                      )}
                      {meta && (
                        <div className="mt-1 flex items-center gap-2">
                          <Badge variant={meta.action === "auto_fill" ? "success" : meta.action === "suggestion" ? "warning" : "default"}>
                            {meta.action === "auto_fill" ? "AI filled" : meta.action}
                          </Badge>
                          {meta.confidence > 0 && <span className="text-xs text-slate-400">{Math.round(meta.confidence * 100)}%</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Transcript Panel */}
        <div className="lg:col-span-4 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-4">
            <h2 className="font-semibold flex items-center gap-2"><Radio className="h-4 w-4 text-red-500" /> Live Transcript</h2>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {transcript.length === 0 && (
              <p className="text-center text-sm text-slate-400 py-8">Waiting for audio... Connect the Chrome extension to begin.</p>
            )}
            {transcript.map((entry, i) => (
              <button
                key={i}
                type="button"
                onClick={() => swapSpeaker(entry)}
                className={`w-full text-left rounded-lg p-3 text-sm transition-colors hover:ring-2 hover:ring-teal-200 ${
                  entry.speaker === "doctor" ? "bg-blue-50 border-l-4 border-blue-400" :
                  entry.speaker === "patient" ? "bg-emerald-50 border-l-4 border-emerald-400" :
                  "bg-slate-50 border-l-4 border-slate-300"
                }`}
                title="Click to swap speaker"
              >
                <span className="font-semibold capitalize">{entry.speaker}</span>
                <span className="ml-2 text-xs text-slate-400">{formatTime(Math.floor(entry.t_start))}</span>
                <p className="mt-1 text-slate-700">{entry.text}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Sidebar */}
        <div className="lg:col-span-3 space-y-4 overflow-y-auto">
          {priorSummary && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Prior Visit Summary</CardTitle></CardHeader>
              <CardContent><p className="text-sm text-slate-600">{priorSummary}</p></CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">AI Suggestions</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {suggestions.length === 0 && <p className="text-xs text-slate-400">No pending suggestions</p>}
              {suggestions.map((s) => (
                <div key={s.field} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                  <p className="font-medium">{s.label}</p>
                  <p className="text-slate-600">{s.value}</p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="default" onClick={() => acceptSuggestion(s)}><Check className="h-3 w-3" /></Button>
                    <Button size="sm" variant="outline" onClick={() => setSuggestions((p) => p.filter((x) => x.field !== s.field))}><X className="h-3 w-3" /></Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {aiSummary && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Visit Summary</CardTitle></CardHeader>
              <CardContent><p className="text-sm text-slate-600">{aiSummary}</p></CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-4 text-xs text-slate-500 space-y-2">
              <p className="flex items-center gap-2"><Mic className="h-3 w-3" /> System audio = Patient</p>
              <p className="flex items-center gap-2"><MicOff className="h-3 w-3" /> Microphone = Doctor</p>
              <p>Click transcript entries to correct speaker attribution.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
