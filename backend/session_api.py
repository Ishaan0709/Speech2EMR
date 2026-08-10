"""Consultation session API endpoints."""

from __future__ import annotations

import traceback
from datetime import datetime, timezone

from fastapi import HTTPException
from pydantic import BaseModel

import ai_engine
import supabase_client
from consultation_session import (
    LEGACY_FORM_FIELDS,
    LEGACY_FIELD_LABELS,
    LEGACY_FIELD_SECTIONS,
    TemplateFieldDef,
    session_manager,
)


class StartConsultationRequest(BaseModel):
    template_id: str | None = None
    patient_name: str = ""
    patient_id: str = ""
    clinic_id: str = ""
    doctor_id: str = ""
    consultation_type: str = "new"
    parent_consultation_id: str | None = None


async def start_consultation_session(consultation_id: str, body: StartConsultationRequest, llm_client):
    consult_data = await supabase_client.load_consultation(consultation_id)

    template_id = body.template_id
    patient_name = body.patient_name
    patient_id = body.patient_id
    clinic_id = body.clinic_id
    doctor_id = body.doctor_id
    consultation_type = body.consultation_type
    parent_id = body.parent_consultation_id
    template_name = "Medical Consultation"

    if consult_data:
        template_id = consult_data.get("template_id") or template_id
        patient_id = consult_data.get("patient_id") or patient_id
        clinic_id = consult_data.get("clinic_id") or clinic_id
        doctor_id = consult_data.get("doctor_id") or doctor_id
        consultation_type = consult_data.get("type") or consultation_type
        parent_id = consult_data.get("parent_consultation_id") or parent_id
        if consult_data.get("patients"):
            patient_name = consult_data["patients"].get("full_name", patient_name)
        if consult_data.get("form_templates"):
            template_name = consult_data["form_templates"].get("name", template_name)

    if not template_id:
        template_id = "legacy"

    session = session_manager.get_or_create(
        consultation_id,
        template_id=template_id,
        template_name=template_name,
        patient_name=patient_name,
        patient_id=patient_id,
        clinic_id=clinic_id,
        doctor_id=doctor_id,
        consultation_type=consultation_type,
        parent_consultation_id=parent_id,
    )

    if template_id == "legacy":
        template_fields = [
            TemplateFieldDef(
                field_key=key,
                label=LEGACY_FIELD_LABELS.get(key, key.replace("_", " ").title()),
                section=LEGACY_FIELD_SECTIONS.get(key, "General"),
                field_order=i,
            )
            for i, key in enumerate(LEGACY_FORM_FIELDS, 1)
        ]
    else:
        template_fields = await supabase_client.load_template_fields(template_id)

    prior_fields: dict[str, str] = {}
    prior_summary = None
    if parent_id:
        prior_fields, prior_summary = await supabase_client.load_prior_consultation_fields(parent_id)
        session.prior_fields = prior_fields
        session.prior_summary = prior_summary

    session.init_form(template_fields, prior=prior_fields if consultation_type == "follow_up" else None)
    session.conversation.clear()
    session.conversation_buffer.clear()
    session.dynamic_fields.clear()
    session.mic_muted = False
    session.capture_active = False

    await supabase_client.update_consultation_status(
        consultation_id, "live", started_at=datetime.now(timezone.utc).isoformat()
    )

    return session.get_form_state()


async def stop_consultation_session(consultation_id: str, llm_client, broadcast_fn):
    session = session_manager.get(consultation_id)
    if not session:
        raise HTTPException(404, "Session not found")

    summary = await ai_engine.run_finalization(llm_client, session, broadcast_fn)

    dynamic_payload = [
        {"field_key": d.field_key, "label": d.label, "section": d.section, "triggered_by": d.triggered_by}
        for d in session.dynamic_fields
    ]

    await supabase_client.persist_consultation(
        consultation_id=consultation_id,
        medical_form=session.medical_form,
        conversation=session.conversation,
        field_labels=session.field_labels(),
        field_sections=session.field_sections(),
        dynamic_fields=dynamic_payload,
        ai_summary=summary,
        prior_fields=session.prior_fields,
    )

    session.capture_active = False
    await broadcast_fn({"type": "capture_finished", "ai_summary": summary}, session)
    return {"ok": True, "ai_summary": summary}


def get_consultation_status(consultation_id: str):
    session = session_manager.get(consultation_id)
    if not session:
        return {"active": False, "consultation_id": consultation_id}
    return {
        "active": True,
        "consultation_id": consultation_id,
        "patient_name": session.patient_name,
        "template_name": session.template_name,
        "capture_active": session.capture_active,
        "mic_muted": session.mic_muted,
        "conversation_length": len(session.conversation),
        "form_fields_count": len(session.all_field_keys()),
    }
