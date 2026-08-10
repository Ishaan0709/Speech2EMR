"""Supabase integration for consultation persistence."""

from __future__ import annotations

import os
from typing import Any

from consultation_session import TemplateFieldDef

try:
    from supabase import create_client, Client
except ImportError:
    create_client = None
    Client = None


SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")

_client: Client | None = None


def is_configured() -> bool:
    return bool(SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY and create_client)


def get_client() -> Client | None:
    global _client
    if not is_configured():
        return None
    if _client is None:
        _client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    return _client


def _table(name: str):
    client = get_client()
    if not client:
        return None
    return client.table(name)


async def load_consultation(consultation_id: str) -> dict | None:
    tbl = _table("consultations")
    if not tbl:
        return None
    resp = tbl.select(
        "*, patients(full_name, age, gender, phone, mrn), form_templates(name)"
    ).eq("id", consultation_id).single().execute()
    return resp.data if resp.data else None


async def load_template_fields(template_id: str) -> list[TemplateFieldDef]:
    tbl = _table("form_template_fields")
    if not tbl:
        return _legacy_template_fields()
    resp = tbl.select("*").eq("template_id", template_id).order("field_order").execute()
    if not resp.data:
        return _legacy_template_fields()
    return [
        TemplateFieldDef(
            field_key=row["field_key"],
            label=row["label"],
            section=row.get("section", "General"),
            field_type=row.get("field_type", "text"),
            field_order=row.get("field_order", 0),
            required=row.get("required", False),
            help_text=row.get("help_text"),
        )
        for row in resp.data
    ]


async def load_prior_consultation_fields(parent_id: str) -> tuple[dict[str, str], str | None]:
    fields_tbl = _table("consultation_fields")
    consult_tbl = _table("consultations")
    if not fields_tbl or not consult_tbl:
        return {}, None

    summary_resp = consult_tbl.select("ai_summary").eq("id", parent_id).single().execute()
    prior_summary = summary_resp.data.get("ai_summary") if summary_resp.data else None

    fields_resp = fields_tbl.select("field_key, value").eq("consultation_id", parent_id).execute()
    prior = {row["field_key"]: row["value"] for row in (fields_resp.data or []) if row.get("value")}
    return prior, prior_summary


async def update_consultation_status(consultation_id: str, status: str, **extra):
    tbl = _table("consultations")
    if not tbl:
        return
    payload = {"status": status, **extra}
    tbl.update(payload).eq("id", consultation_id).execute()


async def persist_consultation(
    consultation_id: str,
    medical_form: dict,
    conversation: list,
    field_labels: dict[str, str],
    field_sections: dict[str, str],
    dynamic_fields: list,
    ai_summary: str | None = None,
    prior_fields: dict[str, str] | None = None,
):
    fields_tbl = _table("consultation_fields")
    transcript_tbl = _table("transcript_entries")
    events_tbl = _table("dynamic_field_events")
    consult_tbl = _table("consultations")
    if not fields_tbl:
        return

    prior_fields = prior_fields or {}

    for field_key, entries in medical_form.items():
        if not entries:
            continue
        best = max(
            (e for e in entries if isinstance(e, dict)),
            key=lambda e: e.get("confidence", 0),
            default=None,
        )
        if not best or not best.get("value"):
            continue
        value = best["value"]
        previous = prior_fields.get(field_key)
        is_dynamic = any(d.get("field_key") == field_key for d in dynamic_fields)
        fields_tbl.upsert({
            "consultation_id": consultation_id,
            "field_key": field_key,
            "label": field_labels.get(field_key, field_key),
            "section": field_sections.get(field_key, "General"),
            "value": value,
            "previous_value": previous,
            "confidence": best.get("confidence", 0),
            "action": best.get("action", "auto_fill"),
            "is_dynamic": is_dynamic,
            "source": "manual" if best.get("action") == "manual" else "ai",
        }, on_conflict="consultation_id,field_key").execute()

    if transcript_tbl:
        transcript_tbl.delete().eq("consultation_id", consultation_id).execute()
        rows = [
            {
                "consultation_id": consultation_id,
                "speaker": ev.get("speaker", "unknown"),
                "text": ev.get("text", ""),
                "t_start": ev.get("t_start", 0),
                "t_end": ev.get("t_end", 0),
                "confidence": ev.get("confidence", 1.0),
                "use_for_form": ev.get("use_for_form", True),
            }
            for ev in conversation
            if ev.get("text")
        ]
        if rows:
            transcript_tbl.insert(rows).execute()

    if events_tbl and dynamic_fields:
        for d in dynamic_fields:
            key = d.get("field_key") if isinstance(d, dict) else d.field_key
            label = d.get("label") if isinstance(d, dict) else d.label
            section = d.get("section", "Follow-up Questions") if isinstance(d, dict) else d.section
            triggered = d.get("triggered_by", "") if isinstance(d, dict) else d.triggered_by
            events_tbl.upsert({
                "consultation_id": consultation_id,
                "field_key": key,
                "label": label,
                "section": section,
                "triggered_by": triggered,
            }, on_conflict="consultation_id,field_key").execute()

    if consult_tbl:
        update_payload: dict[str, Any] = {"status": "completed"}
        if ai_summary:
            update_payload["ai_summary"] = ai_summary
        consult_tbl.update(update_payload).eq("id", consultation_id).execute()


def _legacy_template_fields() -> list[TemplateFieldDef]:
    from consultation_session import LEGACY_FORM_FIELDS, LEGACY_FIELD_LABELS, LEGACY_FIELD_SECTIONS
    return [
        TemplateFieldDef(
            field_key=key,
            label=LEGACY_FIELD_LABELS.get(key, key.replace("_", " ").title()),
            section=LEGACY_FIELD_SECTIONS.get(key, "General"),
            field_order=i,
        )
        for i, key in enumerate(LEGACY_FORM_FIELDS, 1)
    ]


async def list_templates() -> list[dict]:
    tbl = _table("form_templates")
    if not tbl:
        return [{"id": "legacy", "name": "Sexual Health Consultation", "is_global": True}]
    resp = tbl.select("id, name, description, is_default, is_global, department_id").order("name").execute()
    return resp.data or []


async def list_departments(clinic_id: str | None = None) -> list[dict]:
    tbl = _table("departments")
    if not tbl:
        return []
    q = tbl.select("*")
    if clinic_id:
        q = q.eq("clinic_id", clinic_id)
    resp = q.order("name").execute()
    return resp.data or []
