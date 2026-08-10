"""Consultation session state — replaces global singleton for multi-session support."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any


@dataclass
class TemplateFieldDef:
    field_key: str
    label: str
    section: str = "General"
    field_type: str = "text"
    field_order: int = 0
    required: bool = False
    help_text: str | None = None


@dataclass
class DynamicFieldDef:
    field_key: str
    label: str
    section: str = "Follow-up Questions"
    triggered_by: str = ""


@dataclass
class ConsultationSession:
    consultation_id: str
    template_id: str
    template_name: str = ""
    patient_name: str = ""
    patient_id: str = ""
    clinic_id: str = ""
    doctor_id: str = ""
    consultation_type: str = "new"
    parent_consultation_id: str | None = None
    prior_summary: str | None = None
    prior_fields: dict[str, str] = field(default_factory=dict)

    form_fields: list[TemplateFieldDef] = field(default_factory=list)
    dynamic_fields: list[DynamicFieldDef] = field(default_factory=list)
    medical_form: dict[str, list] = field(default_factory=dict)
    conversation: list = field(default_factory=list)
    conversation_buffer: deque = field(default_factory=lambda: deque(maxlen=20))

    mic_muted: bool = False
    capture_active: bool = False
    form_ws_connections: set = field(default_factory=set)

    def all_field_keys(self) -> list[str]:
        keys = [f.field_key for f in self.form_fields]
        keys.extend(d.field_key for d in self.dynamic_fields)
        return keys

    def field_labels(self) -> dict[str, str]:
        labels = {f.field_key: f.label for f in self.form_fields}
        labels.update({d.field_key: d.label for d in self.dynamic_fields})
        return labels

    def field_sections(self) -> dict[str, str]:
        sections = {f.field_key: f.section for f in self.form_fields}
        sections.update({d.field_key: d.section for d in self.dynamic_fields})
        return sections

    def init_form(self, template_fields: list[TemplateFieldDef], prior: dict[str, str] | None = None):
        self.form_fields = template_fields
        self.medical_form = {f.field_key: [] for f in template_fields}
        if prior:
            for key, value in prior.items():
                if key in self.medical_form and value:
                    self.medical_form[key].append({
                        "value": value,
                        "confidence": 1.0,
                        "action": "manual",
                        "timestamp": 0,
                        "status": "answered",
                        "previous_value": value,
                    })

    def add_dynamic_field(self, field_key: str, label: str, section: str = "Follow-up Questions", triggered_by: str = ""):
        if field_key in self.all_field_keys():
            return False
        self.dynamic_fields.append(DynamicFieldDef(field_key, label, section, triggered_by))
        self.medical_form[field_key] = []
        return True

    def get_form_state(self) -> dict[str, Any]:
        return {
            "consultation_id": self.consultation_id,
            "template_id": self.template_id,
            "template_name": self.template_name,
            "patient_name": self.patient_name,
            "patient_id": self.patient_id,
            "consultation_type": self.consultation_type,
            "prior_summary": self.prior_summary,
            "form": self.medical_form,
            "template_fields": [
                {
                    "field_key": f.field_key,
                    "label": f.label,
                    "section": f.section,
                    "field_type": f.field_type,
                    "field_order": f.field_order,
                }
                for f in self.form_fields
            ],
            "dynamic_fields": [
                {
                    "field_key": d.field_key,
                    "label": d.label,
                    "section": d.section,
                    "triggered_by": d.triggered_by,
                }
                for d in self.dynamic_fields
            ],
            "prior_fields": self.prior_fields,
            "conversation": self.conversation[-30:],
        }


class SessionManager:
    def __init__(self):
        self._sessions: dict[str, ConsultationSession] = {}
        self._active_id: str | None = None

    def get(self, consultation_id: str | None) -> ConsultationSession | None:
        if not consultation_id:
            return self._sessions.get(self._active_id) if self._active_id else None
        return self._sessions.get(consultation_id)

    def get_or_create(self, consultation_id: str, **kwargs) -> ConsultationSession:
        if consultation_id not in self._sessions:
            self._sessions[consultation_id] = ConsultationSession(consultation_id=consultation_id, **kwargs)
        self._active_id = consultation_id
        return self._sessions[consultation_id]

    def remove(self, consultation_id: str):
        self._sessions.pop(consultation_id, None)
        if self._active_id == consultation_id:
            self._active_id = next(iter(self._sessions), None)

    def list_ids(self) -> list[str]:
        return list(self._sessions.keys())


session_manager = SessionManager()

# Legacy fallback fields when Supabase is unavailable
LEGACY_FORM_FIELDS = [
    "age", "height", "weight", "city", "occupation", "relationship_status",
    "currently_having_sex", "first_consultation", "tried_earlier", "current_symptoms",
    "main_issue", "ed_since_when", "ed_get_erections", "ed_time_to_erect", "ed_stays_hard",
    "ed_hard_enough", "ed_morning_erections", "ed_masturbation_erections", "pe_since_when",
    "pe_ejaculation_time", "pe_tip_sensitive", "pe_control_masturbation", "masturbation_method",
    "masturbation_grip", "masturbation_frequency", "porn_frequency", "performance_anxiety",
    "multiple_partners", "issue_with_partners", "partner_response", "chronic_conditions",
    "other_chronic_conditions", "current_medications", "other_medications", "surgery_injury",
    "alcohol_frequency", "smoking_frequency", "other_substances", "stress_level", "sleep_quality",
    "physical_activity", "other_information",
]

LEGACY_FIELD_LABELS = {
    "age": "Age", "height": "Height", "weight": "Weight (kg)", "city": "City",
    "occupation": "Occupation", "relationship_status": "Relationship Status",
    "currently_having_sex": "Currently sexually active?", "first_consultation": "First consultation?",
    "tried_earlier": "Previous treatments", "current_symptoms": "Current symptoms",
    "main_issue": "Main issue", "other_information": "Other information",
}

LEGACY_FIELD_SECTIONS = {
    "age": "Demographics", "height": "Demographics", "weight": "Demographics",
    "city": "Demographics", "occupation": "Demographics", "relationship_status": "Demographics",
    "currently_having_sex": "Demographics", "first_consultation": "Consultation History",
    "tried_earlier": "Consultation History", "current_symptoms": "Consultation History",
    "main_issue": "Consultation History",
}
