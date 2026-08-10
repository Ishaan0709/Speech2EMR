"""AI extraction engine — crisp summarization + dynamic follow-up fields."""

from __future__ import annotations

import asyncio
import json
import traceback
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from consultation_session import ConsultationSession

SUMMARIZATION_RULES = """
SUMMARIZATION RULES:
- Convert vague patient speech into crisp clinical documentation
- "yeah kind of sometimes" → "Occasional (patient-reported)"
- "it's been like a few months maybe" → "Approximately 3–4 months"
- Remove filler words: um, like, you know, sort of
- Use medical shorthand where appropriate
- Never invent facts not supported by the conversation
- Write in third-person clinical note style
"""


def build_fields_prompt(session: "ConsultationSession") -> str:
    lines = []
    for f in session.form_fields:
        lines.append(f"- {f.field_key}: {f.label} [{f.section}]")
    for d in session.dynamic_fields:
        lines.append(f"- {d.field_key}: {d.label} [{d.section}] (follow-up)")
    return "\n".join(lines)


async def extract_fields_with_llm(
    llm_client,
    session: "ConsultationSession",
    text: str,
    speaker_role: str = "unknown",
    is_mic_muted: bool = False,
) -> list[dict]:
    if not llm_client:
        return []

    ctx_str = ""
    filtered_ctx = [
        ev for ev in session.conversation_buffer
        if ev.get("speaker") in ("doctor", "patient") and ev.get("use_for_form")
    ]
    for ev in filtered_ctx[-8:]:
        lbl = "Doctor" if ev.get("speaker") == "doctor" else "Patient"
        ctx_str += f"{lbl}: {ev.get('text', '')}\n"

    speaker_label = {"doctor": "Doctor", "patient": "Patient"}.get(speaker_role, "Unknown")
    fields_block = build_fields_prompt(session)
    template_name = session.template_name or "Medical Consultation"

    prompt = f"""You are a medical scribe for a {template_name}. Extract relevant information into form fields.

{SUMMARIZATION_RULES}

CONVERSATION CONTEXT:
{ctx_str}

LATEST UTTERANCE ({speaker_label}): "{text}"

FORM FIELDS (use exact field_key names):
{fields_block}

RULES:
1. SUMMARISE & REPHRASE — write concisely like clinical notes.
2. Confidence: 0.90-1.0 = explicit, 0.80-0.89 = clear context, 0.65-0.79 = inferred. Below 0.60 = status="uncertain".
3. EXTRACT from BOTH doctor AND patient utterances.
4. Each field value should be brief and clinical.
5. If not mentioned, DO NOT include it. Only return fields with actual information.
6. For Yes/No questions, normalize to "Yes", "No", or "Sometimes".

Return JSON array only (empty [] if nothing relevant):
[{{"field":"field_key","value":"extracted_value","confidence":0.0-1.0,"status":"answered|not_mentioned|uncertain"}}]
"""

    return await _call_llm_json(llm_client, prompt, session.all_field_keys())


async def detect_dynamic_fields(
    llm_client,
    session: "ConsultationSession",
    text: str,
    speaker_role: str,
) -> list[dict]:
    """Detect new follow-up questions from doctor that don't map to existing fields."""
    if not llm_client or speaker_role != "doctor":
        return []
    if "?" not in text:
        return []

    existing = {f.field_key: f.label for f in session.form_fields}
    existing.update({d.field_key: d.label for d in session.dynamic_fields})
    existing_list = "\n".join(f"- {k}: {v}" for k, v in existing.items())

    prompt = f"""A doctor asked a follow-up question during a consultation. Determine if this question maps to an EXISTING form field or needs a NEW dynamic field.

EXISTING FIELDS:
{existing_list}

DOCTOR'S QUESTION: "{text}"

If the question clearly maps to an existing field, return [].
If it is a NEW follow-up question not covered by existing fields, return ONE new field:

[{{"field_key":"followup_snake_case_key","label":"Human-readable question label?","section":"Follow-up Questions","triggered_by":"brief description"}}]

Use snake_case for field_key prefixed with followup_. Return [] if not a meaningful clinical question.
Return JSON array only."""

    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Medical form assistant. Return valid JSON arrays."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.1,
                max_tokens=300,
            )
        )
        raw = _clean_json(resp.choices[0].message.content.strip())
        parsed = json.loads(raw)
        if not isinstance(parsed, list):
            return []
        results = []
        for item in parsed:
            if isinstance(item, dict) and item.get("field_key") and item.get("label"):
                key = item["field_key"]
                if key not in existing:
                    results.append({
                        "field_key": key,
                        "label": item["label"],
                        "section": item.get("section", "Follow-up Questions"),
                        "triggered_by": item.get("triggered_by", text[:120]),
                    })
        return results
    except Exception as e:
        print(f"Dynamic field detection error: {e}")
        return []


async def generate_consultation_summary(llm_client, session: "ConsultationSession") -> str:
    if not llm_client or not session.conversation:
        return ""

    transcript_str = ""
    for ev in session.conversation:
        if ev.get("speaker") not in ("doctor", "patient") or not ev.get("use_for_form"):
            continue
        lbl = "Doctor" if ev["speaker"] == "doctor" else "Patient"
        transcript_str += f"{lbl}: {ev['text']}\n"

    filled = {}
    for key, entries in session.medical_form.items():
        vals = [e.get("value") for e in entries if isinstance(e, dict) and e.get("value")]
        if vals:
            label = session.field_labels().get(key, key)
            filled[label] = vals[-1]

    fields_str = "\n".join(f"- {k}: {v}" for k, v in filled.items())

    prompt = f"""Write a crisp clinical consultation summary for the doctor's records.

TRANSCRIPT:
{transcript_str}

EXTRACTED FIELDS:
{fields_str}

Write 3-5 sentences covering: chief concern, key findings, relevant history, and plan if discussed.
Use professional clinical language. Do not invent information."""

    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Clinical documentation assistant."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.2,
                max_tokens=400,
            )
        )
        return resp.choices[0].message.content.strip()
    except Exception as e:
        print(f"Summary generation error: {e}")
        return ""


async def run_finalization(llm_client, session: "ConsultationSession", broadcast_fn) -> str | None:
    if not llm_client or not session.conversation:
        return None

    transcript_str = ""
    for ev in session.conversation:
        if ev.get("speaker") not in ("doctor", "patient") or not ev.get("use_for_form"):
            continue
        lbl = "Doctor" if ev["speaker"] == "doctor" else "Patient"
        transcript_str += f"{lbl}: {ev['text']}\n"

    empty_fields = []
    for f in session.all_field_keys():
        vals = [
            e.get("value", "") for e in session.medical_form.get(f, [])
            if isinstance(e, dict) and e.get("action") in ("auto_fill", "manual")
        ]
        if not vals:
            empty_fields.append(f)

    if empty_fields:
        fields_list = ", ".join(empty_fields)
        labels = session.field_labels()
        fields_block = build_fields_prompt(session)

        prompt = f"""Medical scribe finalization pass. Fill remaining empty fields from transcript.

{SUMMARIZATION_RULES}

TRANSCRIPT:
{transcript_str}

EMPTY FIELDS: {fields_list}

ALL FIELDS:
{fields_block}

For each empty field: if mentioned → fill with clinical notes; if not → value="Not mentioned", status="not_mentioned".
Return JSON array: [{{"field":"field_key","value":"...","confidence":0.0-1.0,"status":"answered|not_mentioned"}}]
"""
        parsed = await _call_llm_json(llm_client, prompt, session.all_field_keys())
        for item in parsed:
            f = item.get("field")
            if f not in session.all_field_keys():
                continue
            v = item.get("value", "")
            status = item.get("status", "answered")
            if status == "not_mentioned":
                v = "Not mentioned"
            c = float(item.get("confidence", 0.7))
            action = "auto_fill" if status == "answered" else "note"
            session.medical_form.setdefault(f, []).append({
                "value": v, "confidence": c, "action": action, "timestamp": 0, "status": status,
            })
            payload = {f: {"value": v, "confidence": c, "status": status, "action": action}}
            await broadcast_fn({"type": "form_update", "fields": payload})
            await broadcast_fn({
                "type": "field_update", "field": f, "value": v,
                "confidence": c, "action": action, "status": status,
            })

    summary = await generate_consultation_summary(llm_client, session)
    return summary


async def _call_llm_json(llm_client, prompt: str, valid_fields: list[str]) -> list[dict]:
    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Medical scribe assistant. Return valid JSON arrays."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.1,
                max_tokens=1200,
            )
        )
        raw = _clean_json(resp.choices[0].message.content.strip())
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            fixed = raw
            if fixed.count("[") > fixed.count("]"):
                fixed = fixed.rstrip(",} \n\t") + "]"
            parsed = json.loads(fixed)

        if isinstance(parsed, dict):
            for v in parsed.values():
                if isinstance(v, list):
                    parsed = v
                    break
            else:
                parsed = []

        results = []
        valid = set(valid_fields)
        if isinstance(parsed, list):
            for item in parsed:
                if isinstance(item, dict) and "field" in item and "value" in item:
                    f = item["field"]
                    if f in valid:
                        results.append({
                            "field": f,
                            "value": item["value"],
                            "confidence": float(item.get("confidence", 0.7)),
                            "status": item.get("status", "answered"),
                        })
        return results
    except Exception as e:
        print(f"LLM extraction error: {e}")
        traceback.print_exc()
        return []


def _clean_json(raw: str) -> str:
    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
        raw = raw.strip()
    return raw
