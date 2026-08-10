import asyncio
import json
import traceback
import io
import re
import numpy as np
from scipy.signal import resample_poly
import wave
from typing import Tuple
from pathlib import Path
from collections import deque
from fastapi import FastAPI, WebSocket, HTTPException
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from datetime import datetime
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.mediastreams import MediaStreamError
import os
from av.audio.resampler import AudioResampler
from dotenv import load_dotenv

# Load .env BEFORE reading any env vars — use explicit path so it works from any cwd
_env_path = Path(__file__).resolve().parent / ".env"
load_dotenv(_env_path)
print(f"🔧 Loaded .env from {_env_path} (exists={_env_path.exists()})")

# Whisper
from faster_whisper import WhisperModel

# LLM for field extraction
from openai import OpenAI

import ai_engine
import session_api
import supabase_client
from consultation_session import (
    LEGACY_FORM_FIELDS,
    LEGACY_FIELD_LABELS,
    LEGACY_FIELD_SECTIONS,
    TemplateFieldDef,
    session_manager,
)
from session_api import StartConsultationRequest

app = FastAPI()

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve frontend static files
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

# Mount frontend folder - check both local dev and deployed paths
frontend_path = Path(__file__).parent / "frontend"  # Deployed: backend/frontend
if not frontend_path.exists():
    frontend_path = Path(__file__).parent.parent / "frontend"  # Local dev: ../frontend

if frontend_path.exists():
    app.mount("/static", StaticFiles(directory=str(frontend_path)), name="static")
    print(f"📁 Serving frontend from: {frontend_path}")

@app.get("/")
async def serve_form():
    """Serve the main form page."""
    form_path = frontend_path / "form.html"
    if form_path.exists():
        return FileResponse(str(form_path))
    return {"message": "Rxmen Voice Agent API", "docs": "/docs"}

pcs = set()
form_ws_connections = set()

# ---------- Audio pipeline settings ----------
CHUNK_SECONDS     = 6.0      # 6s chunks for better context
OVERLAP_SECONDS   = 0.8      # 0.8s overlap to avoid cutting words
TARGET_SR         = 16000
SAMPLES_PER_CHUNK = int(CHUNK_SECONDS * TARGET_SR)
OVERLAP_SAMPLES   = int(OVERLAP_SECONDS * TARGET_SR)

# RMS gating thresholds
MIN_RMS_MIC    = 0.0008
MIN_RMS_SYSTEM = 0.001

# Speaker-wise queues
q_system = asyncio.Queue(maxsize=20)
q_mic    = asyncio.Queue(maxsize=20)

# Conversation memory
conversation: list = []
conversation_buffer = deque(maxlen=20)

# Mic mute state (global)
mic_muted = False

# Capture active flag  (used for graceful stop)
capture_active = False

# ---------- Form fields ----------
FORM_FIELDS = [
    "age",                          # 1
    "height",                       # 2
    "weight",                       # 3
    "city",                         # 4
    "occupation",                   # 5
    "relationship_status",          # 6
    "currently_having_sex",         # 7
    "first_consultation",           # 8
    "tried_earlier",                # 9
    "current_symptoms",             # 10
    "main_issue",                   # 11
    "ed_since_when",                # 12
    "ed_get_erections",             # 13
    "ed_time_to_erect",             # 14
    "ed_stays_hard",                # 15
    "ed_hard_enough",               # 16
    "ed_morning_erections",         # 17
    "ed_masturbation_erections",    # 18
    "pe_since_when",                # 19
    "pe_ejaculation_time",          # 20
    "pe_tip_sensitive",             # 21
    "pe_control_masturbation",      # 22
    "masturbation_method",          # 23
    "masturbation_grip",            # 24
    "masturbation_frequency",       # 25
    "porn_frequency",               # 26
    "performance_anxiety",          # 27
    "multiple_partners",            # 28
    "issue_with_partners",          # 29
    "partner_response",             # 30
    "chronic_conditions",           # 31
    "other_chronic_conditions",     # 32
    "current_medications",          # 33
    "other_medications",            # 34
    "surgery_injury",               # 35
    "alcohol_frequency",            # 36
    "smoking_frequency",            # 37
    "other_substances",             # 38
    "stress_level",                 # 39
    "sleep_quality",                # 40
    "physical_activity",            # 41
    "other_information",            # 42
]

medical_form = {f: [] for f in FORM_FIELDS}

# ---------- Whisper model ----------
# Use "small" for much better accuracy (downloads ~461 MB once)
# Fall back to "base" if small is unavailable
try:
    model = WhisperModel("small", device="cpu", compute_type="int8")
    print("✅ Loaded Whisper 'small' model")
except Exception:
    model = WhisperModel("base", device="cpu", compute_type="int8")
    print("⚠️  Fell back to Whisper 'base' model")

# ---------- LLM ----------
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
llm_client = OpenAI(api_key=OPENAI_API_KEY) if OPENAI_API_KEY else None
if llm_client:
    print(f"✅ OpenAI LLM client initialized (key: ...{OPENAI_API_KEY[-6:]})")
else:
    print("❌ WARNING: OPENAI_API_KEY not found — form filling DISABLED (LLM extraction will return empty)")

CONFIDENCE_HIGH   = 0.60
CONFIDENCE_MEDIUM = 0.40

RECORDS_DIR = Path("records")
RECORDS_DIR.mkdir(parents=True, exist_ok=True)

# ---------- helpers ----------

class RecordRequest(BaseModel):
    timestamp: str
    fields: dict


def dump_wav(path: str, pcm16_mono_16k: bytes):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm16_mono_16k)


def reduce_noise(audio: np.ndarray) -> np.ndarray:
    from scipy.signal import butter, filtfilt
    nyquist = TARGET_SR / 2
    low_cutoff = 80 / nyquist
    b, a = butter(4, low_cutoff, btype='high')
    audio = filtfilt(b, a, audio)
    fft = np.fft.rfft(audio)
    mag = np.abs(fft)
    phase = np.angle(fft)
    floor = np.percentile(mag, 20)
    thresh = floor * 2.5
    mag = np.where(mag > thresh, mag, mag * 0.3)
    cleaned = np.fft.irfft(mag * np.exp(1j * phase), len(audio))
    mx = np.abs(cleaned).max()
    if mx > 0.95:
        cleaned = cleaned * (0.95 / mx)
    return cleaned.astype(np.float32)


def post_process_transcription(text: str) -> str:
    if not text:
        return text
    text = " ".join(text.split())
    
    # Remove initial prompt hallucinations (Whisper sometimes echoes the prompt on silence)
    prompt_hallucinations = [
        "This is a medical consultation between a doctor and a patient.",
        "This is a medical consultation between a doctor and a patient. This is a medical consultation between a doctor and a patient.",
        "Medical terms should be transcribed accurately.",
        "This is a medical consultation between a doctor and a patient. Medical terms should be transcribed accurately.",
    ]
    for ph in prompt_hallucinations:
        if text.strip() == ph or text.strip().startswith(ph):
            # Check if there's actual content after the prompt hallucination
            remaining = text.strip()[len(ph):].strip()
            if not remaining or remaining in prompt_hallucinations:
                return ""
            text = remaining
    
    # Remove common Whisper hallucinations on silence
    hallucinations = [
        "Thank you.", "Thanks for watching.", "Thanks for listening.",
        "Bye.", "Goodbye.", "See you next time.", "Subscribe.",
        "Please subscribe.", "you", "You", "Thank you for watching.",
    ]
    stripped = text.strip().rstrip(".")
    if stripped in [h.rstrip(".") for h in hallucinations]:
        if not is_meta_line(text):
            return ""
    return text


NORMALIZATION_MAP = [
    (r"\bsorcerer\b", "sore throat"),
    (r"\bchemist\b", "pharmacy"),
    (r"over the counter sort of stuff", "OTC medicines"),
]


def normalize_demo_text(text: str) -> str:
    if not text:
        return text
    out = text
    for pattern, replacement in NORMALIZATION_MAP:
        out = re.sub(pattern, replacement, out, flags=re.IGNORECASE)
    return out


META_PHRASES = [
    "medical consultation",
    "transcribed accurately",
    "key body systems",
    "subscribe",
    "thanks for watching",
]


def is_meta_line(text: str) -> bool:
    if not text:
        return False
    t = text.strip().lower()
    if any(p in t for p in META_PHRASES):
        return True
    # narrator framing / instructional tone
    if t.startswith(("this is", "in this video", "today we", "medical terms")):
        return True
    if "consultation between" in t and "doctor" in t and "patient" in t:
        return True
    return False


def get_confidence_action(confidence: float) -> str:
    if confidence >= CONFIDENCE_HIGH:
        return "auto_fill"
    elif confidence >= CONFIDENCE_MEDIUM:
        return "suggestion"
    return "note"


def validate_field(field: str, value) -> tuple:
    # Convert non-string values to string
    if value is None:
        return False, 0.0
    if not isinstance(value, str):
        value = str(value)
    if len(value.strip()) < 1:
        return False, 0.0
    return True, 1.0


# ---------- Speaker detection (mic-muted mode) ----------

DOCTOR_PATTERNS = [
    "have you", "do you", "are you", "is there", "any", "can you",
    "what about", "how often", "when did", "where", "tell me",
    "let me", "i'm going to", "i'd like to", "let's", "okay so",
    "right", "and do you", "and have you", "how long", "what kind",
    "does it", "did you", "would you", "could you", "shall we",
    "i want to", "i just want", "just want to",
    "going to ask", "go through", "body systems",
    "anything else", "what do you", "how would you",
    "on a scale", "describe", "elaborate",
]

PATIENT_PATTERNS = [
    "i ", "i'm ", "i've ", "i had ", "i have ", "i was ", "i feel ",
    "my ", "me ", "mine ",
    "yes", "no", "yeah", "nah", "not really", "nothing",
    "sometimes", "it hurts", "it's been", "about ",
    "a few days", "a week", "since ", "for the last",
    "the pain", "it feels", "it goes", "it comes",
    "i don't", "i can't", "i haven't", "i took", "i take",
    "probably", "maybe", "i think", "i guess",
    "paracetamol", "ibuprofen", "aspirin",
]


def _heuristic_speaker_label(text: str) -> tuple:
    """Heuristic-based speaker detection. Returns (role, confidence, is_question)."""
    t = text.strip()
    tl = t.lower()
    
    # Strong signals
    is_question = tl.endswith("?")
    
    doctor_score = 0
    patient_score = 0
    
    # Check question patterns
    for p in DOCTOR_PATTERNS:
        if tl.startswith(p) or (f" {p}" in tl and is_question):
            doctor_score += 2
    
    if is_question:
        doctor_score += 3
    
    # Check patient patterns
    for p in PATIENT_PATTERNS:
        if tl.startswith(p):
            patient_score += 2
    
    # Short answers are typically patient responses
    word_count = len(tl.split())
    if word_count <= 5 and not is_question:
        if tl.startswith(("yes", "no", "yeah", "nah", "not", "nothing", "sometimes")):
            patient_score += 3
    
    # Determine result
    if doctor_score > patient_score and doctor_score >= 2:
        conf = min(0.85, 0.60 + doctor_score * 0.05)
        return "doctor", conf, True
    elif patient_score > doctor_score and patient_score >= 2:
        conf = min(0.85, 0.60 + patient_score * 0.05)
        return "patient", conf, False
    elif is_question:
        return "doctor", 0.65, True
    else:
        return "unknown", 0.40, False


async def detect_speaker_llm(text: str, ctx: list) -> tuple:
    """Use LLM for more accurate speaker detection in mic-muted mode."""
    if not llm_client:
        return detect_speaker_heuristic(text, ctx)
    
    ctx_str = ""
    recent = [ev for ev in ctx if ev.get("speaker") in ("doctor", "patient")][-6:]
    for ev in recent:
        lbl = "DOCTOR" if ev["speaker"] == "doctor" else "PATIENT"
        ctx_str += f"{lbl}: {ev['text']}\n"
    
    prompt = f"""In a medical consultation between a doctor and a patient, identify the speaker of the LATEST utterance.

CONTEXT (previous conversation):
{ctx_str}

LATEST UTTERANCE: "{text}"

RULES for identification:
- DOCTOR: Asks questions, gives instructions, examines, uses medical terminology in questions, says things like "have you", "do you", "tell me about", "let me", "I'm going to ask you"
- PATIENT: Answers questions, describes symptoms, says "I feel", "I have", "yes", "no", gives personal medical info
- In a consultation, the doctor and patient typically alternate turns
- Short yes/no answers after a doctor's question = PATIENT
- Questions about symptoms/history = DOCTOR

Return ONLY a JSON object: {{"speaker": "doctor" or "patient", "confidence": 0.0-1.0}}"""

    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Speaker identification assistant. Return valid JSON only."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.0,
                max_tokens=50,
            )
        )
        raw = resp.choices[0].message.content.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        parsed = json.loads(raw)
        speaker = parsed.get("speaker", "unknown")
        conf = float(parsed.get("confidence", 0.5))
        if speaker in ("doctor", "patient"):
            return speaker, max(conf, 0.70)
        return "unknown", conf
    except Exception as e:
        print(f"⚠️  LLM speaker detection error: {e}")
        return detect_speaker_heuristic(text, ctx)


def detect_speaker_heuristic(text: str, ctx: list) -> tuple:
    """
    Turn/QA-based deterministic speaker inference for mic-muted mode.
    Uses heuristics + context alternation.
    """
    usable_ctx = [
        ev for ev in ctx
        if ev.get("speaker") in ("doctor", "patient")
        and not ev.get("is_meta", False)
    ]
    last_speaker = usable_ctx[-1]["speaker"] if usable_ctx else None

    speaker, conf, is_question = _heuristic_speaker_label(text)

    # Turn alternation smoothing
    if speaker == "unknown":
        if last_speaker == "doctor":
            speaker = "patient"
            conf = 0.60
        elif last_speaker == "patient":
            speaker = "doctor"
            conf = 0.60
        else:
            speaker = "doctor"  # Default: doctor starts
            conf = 0.50
    elif speaker == last_speaker and conf < 0.75:
        # Same speaker twice in a row with low confidence — might be alternation
        # Keep the heuristic result but lower confidence slightly
        conf = max(0.45, conf - 0.10)
    
    return speaker, conf


# ---------- LLM form extraction ----------

async def extract_fields_with_llm(text: str, ctx: list, speaker_role: str = "unknown", is_mic_muted: bool = False) -> list:
    if not llm_client:
        return []

    ctx_str = ""
    filtered_ctx = [
        ev for ev in ctx
        if ev.get("speaker") in ("doctor", "patient") and ev.get("use_for_form")
    ]
    for ev in filtered_ctx[-8:]:
        lbl = "Doctor" if ev.get("speaker") == "doctor" else "Patient"
        ctx_str += f"{lbl}: {ev.get('text','')}\n"

    speaker_label = "Doctor" if speaker_role == "doctor" else "Patient" if speaker_role == "patient" else "Unknown"

    prompt = f"""You are a medical scribe for a sexual health consultation (ED/PE clinic). You hear conversations between a doctor and a male patient describing their sexual health issues. Understand the context carefully. the conversation and extract relevant information into the form fields below.

CONVERSATION CONTEXT:
{ctx_str}

LATEST UTTERANCE ({speaker_label}): "{text}"

FORM FIELDS (use exact field names):
DEMOGRAPHICS:
1. age – patient age in years
2. height – patient height
3. weight – patient weight in kg
4. city – patient's city
5. occupation – patient's job/profession
6. relationship_status – single, married, in a relationship, etc.
7. currently_having_sex – Yes/No, is patient currently sexually active with a partner, this does not change the relationship status

CONSULTATION HISTORY:
8. first_consultation – Yes/No, is this their first consultation for this issue
9. tried_earlier – what treatments/medications were tried before
10. current_symptoms – any current symptoms or concerns
11. main_issue – the main problem (ED, PE, both, low libido, etc.) - it can only be either Erectile Dysfunction (ED) or Premature Ejaculation (PE) or both (ED & PE)

ERECTILE DYSFUNCTION (ED):
12. ed_since_when – how long they've had ED
13. ed_get_erections – do they get erections at all (Yes/No/Sometimes)
14. ed_time_to_erect – does it take long to get erections
15. ed_stays_hard – does erection stay hard till penetration/completion
16. ed_hard_enough – is erection hard enough for penetration
17. ed_morning_erections – morning erections (Regular/Occasional/Absent)
18. ed_masturbation_erections – erections during masturbation/fantasies

PREMATURE EJACULATION (PE):
19. pe_since_when – how long they've had PE
20. pe_ejaculation_time – ejaculation time during sex
21. pe_tip_sensitive – is penis tip very sensitive
22. pe_control_masturbation – can they control ejaculation during masturbation

MASTURBATION HABITS:
23. masturbation_method – usual method (hand, prone, etc.)
24. masturbation_grip – grip strength (normal/tight)
25. masturbation_frequency – how often per week
26. porn_frequency – how often they watch porn

PSYCHOLOGICAL:
27. performance_anxiety – nervous/anxious before or during sex
28. multiple_partners – have they had multiple partners
29. issue_with_partners – issue with all partners or only some
30. partner_response – how partner responds to the issue

MEDICAL HISTORY:
31. chronic_conditions – diabetes, hypertension, heart disease, etc.
32. other_chronic_conditions – other conditions
33. current_medications – medications currently taking
34. other_medications – other medications
35. surgery_injury – any spinal or genital surgery/injury

LIFESTYLE:
36. alcohol_frequency – how often they drink
37. smoking_frequency – how often they smoke
38. other_substances – other substances consumed, this includes alcohol, tobacco, drugs like cannabis, cocaine, or any other substances etc.
39. stress_level – daily stress level (Low/Moderate/High) - this is not the same as performance anxiety, performance anxiety is a psychological factor and stress level is a lifestyle factor
40. sleep_quality – sleep quality (Good/Average/Poor) 
41. physical_activity – activity level (Sedentary/Moderate/Active)
42. other_information – any other relevant info

RULES:
1. SUMMARISE & REPHRASE — write concisely like clinical notes. Remove filler words.
2. Confidence: 0.90-1.0 = explicit, 0.80-0.89 = clear context, 0.65-0.79 = inferred. Below 0.60 = status="uncertain".
3. EXTRACT from BOTH doctor AND patient utterances.
4. Each field value should be brief and clinical.
5. If not mentioned, DO NOT include it. Only return fields with actual information.
6. For Yes/No questions, normalize to "Yes", "No", or "Sometimes".

Return JSON array only (empty [] if nothing relevant):
[{{"field":"field_name","value":"extracted_value","confidence":0.0-1.0,"status":"answered|not_mentioned|uncertain"}}]
"""

    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Medical scribe assistant. Return valid JSON arrays."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.1,
                max_tokens=1000,  # Increased for longer responses
            )
        )
        raw = resp.choices[0].message.content.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        
        # Try to fix truncated JSON by completing it
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            # Try to salvage truncated JSON by closing brackets
            fixed = raw
            if fixed.count('[') > fixed.count(']'):
                fixed = fixed.rstrip(',} \n\t') + ']'
            if fixed.count('{') > fixed.count('}'):
                fixed = fixed.rstrip(', \n\t') + '}]'
            try:
                parsed = json.loads(fixed)
            except json.JSONDecodeError:
                print(f"⚠️  Could not parse LLM JSON (truncated): {raw[:100]}...")
                return []
        if isinstance(parsed, dict):
            for v in parsed.values():
                if isinstance(v, list):
                    parsed = v
                    break
            else:
                parsed = []
        results = []
        if isinstance(parsed, list):
            for item in parsed:
                if isinstance(item, dict) and "field" in item and "value" in item:
                    f = item["field"]
                    if f in FORM_FIELDS:
                        results.append({
                            "field": f,
                            "value": item["value"],
                            "confidence": float(item.get("confidence", 0.7)),
                            "status": item.get("status", "answered"),
                        })
        return results
    except Exception as e:
        print(f"⚠️  LLM extraction error: {e}")
        traceback.print_exc()
        return []


# ---------- Broadcast ----------

async def broadcast(update: dict, session=None):
    targets = set()
    if session is not None:
        targets = session.form_ws_connections
    else:
        targets = form_ws_connections
    if not targets:
        return
    msg = json.dumps(update)
    dead = set()
    for ws in targets:
        try:
            await ws.send_text(msg)
        except Exception:
            dead.add(ws)
    if session is not None:
        session.form_ws_connections.difference_update(dead)
    else:
        form_ws_connections.difference_update(dead)


def _get_session(consultation_id: str | None):
    if consultation_id:
        sess = session_manager.get(consultation_id)
        if sess:
            return sess
    return _legacy_session()


def _legacy_session():
    sess = session_manager.get_or_create("default", template_id="legacy")
    if not sess.form_fields:
        sess.init_form([
            TemplateFieldDef(
                field_key=key,
                label=LEGACY_FIELD_LABELS.get(key, key.replace("_", " ").title()),
                section=LEGACY_FIELD_SECTIONS.get(key, "General"),
                field_order=i,
            )
            for i, key in enumerate(LEGACY_FORM_FIELDS, 1)
        ])
    sess.medical_form = medical_form
    sess.conversation = conversation
    sess.conversation_buffer = conversation_buffer
    sess.mic_muted = mic_muted
    sess.capture_active = capture_active
    return sess


# ---------- Transcribe worker ----------

async def transcribe_worker(speaker: str, q: asyncio.Queue):
    counter = 0
    
    while True:
        item = await q.get()
        if item is None:
            break

        counter += 1
        t_start = item["t_start"]
        t_end   = item["t_end"]
        audio   = item["audio_16k"]
        label   = item.get("label", speaker)
        is_muted = item.get("mic_muted", False)
        consultation_id = item.get("consultation_id")
        session = _get_session(consultation_id)

        try:
            print(f"🔍 CHUNK [{label}] #{counter}: {len(audio)/16000:.2f}s  muted={is_muted}")

            # Debug dump
            debug_dir = "debug_audio"
            os.makedirs(debug_dir, exist_ok=True)
            try:
                clean = np.clip(audio - np.mean(audio), -1, 1)
                pcm = (clean * 32767).astype(np.int16)
                dump_wav(os.path.join(debug_dir, f"{label}_chunk_{counter:04d}.wav"), pcm.tobytes())
            except Exception:
                pass

            # -- Transcribe --
            def do_transcribe():
                a = audio - np.mean(audio)
                if label == "mic_doctor" or (is_muted and label == "system_mixed"):
                    a = reduce_noise(a)
                mx = np.abs(a).max()
                if mx > 0.95:
                    a = a * 0.9
                elif 0 < mx < 0.1:
                    a = a * min(2.0, 0.1 / mx)
                a = np.clip(a, -1, 1)

                segs, _ = model.transcribe(
                    a,
                    language="en",
                    vad_filter=True,
                    vad_parameters=dict(min_silence_duration_ms=600, threshold=0.35),
                    temperature=0.0,
                    condition_on_previous_text=True,
                    beam_size=5,
                    best_of=3,
                    patience=1.2,
                    length_penalty=1.0,
                    suppress_blank=True,
                    suppress_tokens=[-1],
                    initial_prompt=(
                        "This is a medical consultation between a doctor and a patient. "
                        "Medical terms should be transcribed accurately. "
                    ),
                )
                parts = [s.text.strip() for s in segs if s.text.strip()]
                txt = " ".join(parts).strip()
                return post_process_transcription(txt)

            text = await asyncio.to_thread(do_transcribe)
            if not text:
                q.task_done()
                continue
            text = normalize_demo_text(text)

            # -- Speaker attribution --
            is_meta = is_meta_line(text)
            if is_meta:
                detected_role = "unknown"
                spk_conf = 0.0
            elif is_muted and label == "system_mixed":
                detected_role, spk_conf = await detect_speaker_llm(text, list(session.conversation_buffer))
            else:
                detected_role = "doctor" if label == "mic_doctor" else "patient"
                spk_conf = 1.0

            use_for_form = (not is_meta) and detected_role in ("doctor", "patient")

            event = {
                "speaker": detected_role,
                "t_start": t_start,
                "t_end": t_end,
                "text": text,
                "confidence": spk_conf,
                "use_for_form": use_for_form,
                "is_meta": is_meta,
            }
            session.conversation.append(event)
            session.conversation_buffer.append(event)

            # Broadcast transcript update
            await broadcast({"type": "transcript_update", "entry": event}, session)

            print(f"📝 [{detected_role}] {t_start:.1f}–{t_end:.1f}: {text}")

            # -- Field extraction --
            # UNKNOWN utterances NEVER touch form fields.
            if not use_for_form or detected_role == "unknown":
                print(f"   🚫 UNKNOWN/META — transcript only, form untouched")
            else:
                # Extract from BOTH doctor and patient utterances
                # Doctor questions can contain info ("So you're 45 years old?")
                # Patient answers are the primary source
                try:
                    # Dynamic follow-up field detection for doctor questions
                    if detected_role == "doctor":
                        dynamic = await ai_engine.detect_dynamic_fields(llm_client, session, text, detected_role)
                        for df in dynamic:
                            if session.add_dynamic_field(df["field_key"], df["label"], df.get("section", "Follow-up Questions"), df.get("triggered_by", "")):
                                await broadcast({
                                    "type": "dynamic_field_add",
                                    "field_key": df["field_key"],
                                    "label": df["label"],
                                    "section": df.get("section", "Follow-up Questions"),
                                    "triggered_by": df.get("triggered_by", ""),
                                }, session)

                    results = await ai_engine.extract_fields_with_llm(
                        llm_client, session, text, speaker_role=detected_role, is_mic_muted=is_muted
                    )
                    valid_fields = set(session.all_field_keys())
                    for r in results:
                        field = r["field"]
                        if field not in valid_fields:
                            continue
                        value = r["value"]
                        # Ensure value is always a string
                        if value is not None and not isinstance(value, str):
                            value = str(value)
                        conf  = r["confidence"]
                        status = r.get("status", "answered")
                        if status == "not_mentioned":
                            continue  # Skip not_mentioned — don't clutter the form
                        ok, _ = validate_field(field, value)
                        if not ok:
                            continue
                        if status == "uncertain":
                            action = "suggestion"
                        else:
                            action = get_confidence_action(conf)
                        entry = {"value": value, "confidence": conf, "action": action, "timestamp": t_start, "status": status}

                        # Dedup — never overwrite with same or lower quality
                        existing_entries = [e for e in session.medical_form[field] if isinstance(e, dict)]
                        existing_vals = [e.get("value","").strip().lower() for e in existing_entries]
                        if value.strip().lower() in existing_vals:
                            continue

                        # Guard: don't downgrade
                        best_existing = max((e.get("confidence", 0) for e in existing_entries), default=0)
                        if best_existing >= 0.8 and conf < best_existing - 0.1:
                            print(f"   ⏭️  Skipping {field}: existing conf {best_existing:.0%} > new {conf:.0%}")
                            continue

                        session.medical_form[field].append(entry)
                        fields_payload = {
                            field: {"value": value, "confidence": conf, "status": status, "action": action}
                        }
                        print("broadcast form_update", list(fields_payload.keys()))
                        await broadcast({"type": "form_update", "fields": fields_payload}, session)
                        await broadcast({
                            "type": "field_update",
                            "field": field,
                            "value": value,
                            "confidence": conf,
                            "action": action,
                            "status": status,
                        }, session)
                        print(f"   📋 {field}: {value} ({conf:.0%} → {action})")
                except Exception as e:
                    print(f"⚠️  Extraction error: {e}")
                    traceback.print_exc()

        except Exception as e:
            print(f"❌ Worker error [{speaker}] {t_start:.1f}–{t_end:.1f}: {e}")
            traceback.print_exc()

        q.task_done()


# ---------- Startup ----------

@app.on_event("startup")
async def startup_event():
    asyncio.create_task(transcribe_worker("system_patient", q_system))
    asyncio.create_task(transcribe_worker("mic_doctor", q_mic))
    print(f"✅ Workers started.  Form fields: {len(FORM_FIELDS)}")


# ---------- WebSocket: audio ----------

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    consultation_id = ws.query_params.get("consultation_id")
    session = _get_session(consultation_id)
    pc = RTCPeerConnection()
    pcs.add(pc)
    audio_count = 0
    global mic_muted, capture_active

    @pc.on("track")
    async def on_track(track):
        nonlocal audio_count
        if track.kind != "audio":
            return
        audio_count += 1

        track_index = audio_count
        initial_label = "system_patient" if track_index == 1 else "mic_doctor"
        print(f"Track #{track_index}: {initial_label} | consultation={consultation_id or 'default'}")

        buf = np.zeros((0,), dtype=np.float32)
        total = 0
        resampler = AudioResampler(format="fltp", layout="mono", rate=TARGET_SR)
        first = True

        try:
            while True:
                frame = await track.recv()
                if first:
                    print(f"📊 FRAME: sr={frame.sample_rate} fmt={getattr(frame.format,'name','?')} layout={getattr(frame.layout,'name','?')}")
                    first = False

                for f in resampler.resample(frame):
                    try:
                        arr = f.to_ndarray()
                        if arr.ndim == 2:
                            arr = arr[0] if arr.shape[0] == 1 else np.mean(arr, axis=0)
                        if arr.dtype != np.float32:
                            if arr.dtype == np.int16:
                                arr = arr.astype(np.float32) / 32768.0
                            elif arr.dtype == np.int32:
                                arr = arr.astype(np.float32) / 2147483648.0
                            else:
                                arr = arr.astype(np.float32)
                        arr = np.clip(arr, -1, 1)
                    except Exception:
                        try:
                            pb = f.planes[0].to_bytes()
                        except AttributeError:
                            pb = bytes(f.planes[0])
                        arr = np.frombuffer(pb, dtype=np.int16).astype(np.float32) / 32768.0

                    buf = np.concatenate([buf, arr])
                    total += len(arr)

                while len(buf) >= SAMPLES_PER_CHUNK:
                    chunk = buf[:SAMPLES_PER_CHUNK]
                    # Advance by (chunk - overlap) so next chunk overlaps by 0.8s
                    buf = buf[SAMPLES_PER_CHUNK - OVERLAP_SAMPLES:]
                    t_end = total / TARGET_SR
                    t_start = t_end - CHUNK_SECONDS

                    # DYNAMIC label: re-evaluate every chunk based on current mic_muted state
                    current_muted = session.mic_muted if consultation_id else mic_muted
                    if current_muted:
                        # When mic is muted, ALL audio from system track is mixed
                        # Mic track will have silence (track disabled), skip it
                        if track_index == 2:
                            continue  # mic track is silent when muted
                        effective_label = "system_mixed"
                    else:
                        effective_label = "system_patient" if track_index == 1 else "mic_doctor"

                    if effective_label == "mic_doctor" or effective_label == "system_mixed":
                        chunk = reduce_noise(chunk)

                    rms = float(np.sqrt(np.mean(chunk * chunk)) + 1e-12)
                    threshold = MIN_RMS_SYSTEM if effective_label in ("system_patient", "system_mixed") else MIN_RMS_MIC
                    if rms < threshold:
                        continue

                    payload = {"t_start": t_start, "t_end": t_end, "audio_16k": chunk,
                               "label": effective_label, "mic_muted": current_muted,
                               "consultation_id": consultation_id}

                    if current_muted:
                        if not q_system.full():
                            await q_system.put(payload)
                    else:
                        if effective_label == "system_patient":
                            if not q_system.full():
                                await q_system.put(payload)
                        else:
                            if not q_mic.full():
                                await q_mic.put(payload)

        except MediaStreamError:
            print(f"🛑 Track #{track_index} ({initial_label}) stream ended.")
            # Flush remaining buffer
            if len(buf) >= TARGET_SR:
                t_end = total / TARGET_SR
                t_start = t_end - len(buf) / TARGET_SR
                flush_muted = session.mic_muted if consultation_id else mic_muted
                flush_label = "system_mixed" if flush_muted else initial_label
                if flush_muted and track_index == 2:
                    pass
                else:
                    rms = float(np.sqrt(np.mean(buf * buf)) + 1e-12)
                    threshold = MIN_RMS_SYSTEM if flush_label in ("system_patient", "system_mixed") else MIN_RMS_MIC
                    if rms >= threshold:
                        payload = {"t_start": t_start, "t_end": t_end, "audio_16k": buf.copy(),
                                   "label": flush_label, "mic_muted": flush_muted,
                                   "consultation_id": consultation_id}
                        target_q = q_system if flush_label != "mic_doctor" else q_mic
                        if not target_q.full():
                            await target_q.put(payload)
                        print(f"🔄 Flushed {len(buf)/TARGET_SR:.1f}s tail for {flush_label}")
        except Exception as e:
            print(f"❌ Track error #{track_index}: {e}")
            traceback.print_exc()

    try:
        session.capture_active = True
        capture_active = True
        while True:
            msg = await ws.receive_text()
            data = json.loads(msg)

            if data["type"] == "offer":
                offer = RTCSessionDescription(sdp=data["sdp"], type=data["type"])
                await pc.setRemoteDescription(offer)
                answer = await pc.createAnswer()
                await pc.setLocalDescription(answer)
                await ws.send_text(json.dumps({
                    "type": pc.localDescription.type,
                    "sdp": pc.localDescription.sdp,
                }))

            elif data["type"] == "mic_mute_status":
                muted = data.get("muted", False)
                session.mic_muted = muted
                mic_muted = muted
                print(f"Mic {'MUTED' if muted else 'UNMUTED'} (session={consultation_id or 'default'})")

            elif data["type"] == "candidate":
                pass

            elif data["type"] == "stop_capture":
                print(f"Stop capture — session={consultation_id or 'default'}")
                session.capture_active = False
                capture_active = False
                await asyncio.sleep(5)
                if consultation_id:
                    summary = await ai_engine.run_finalization(llm_client, session, lambda u, s=None: broadcast(u, session))
                    await supabase_client.persist_consultation(
                        consultation_id=consultation_id,
                        medical_form=session.medical_form,
                        conversation=session.conversation,
                        field_labels=session.field_labels(),
                        field_sections=session.field_sections(),
                        dynamic_fields=[{"field_key": d.field_key, "label": d.label, "section": d.section, "triggered_by": d.triggered_by} for d in session.dynamic_fields],
                        ai_summary=summary,
                        prior_fields=session.prior_fields,
                    )
                else:
                    await run_finalization()
                await broadcast({"type": "capture_finished"}, session)
                print("Finalization complete")

    except Exception as e:
        print(f"⚠️  WS error: {e}")
    finally:
        capture_active = False
        try:
            await pc.close()
        except Exception:
            pass
        pcs.discard(pc)
        print("✅ Connection cleaned up")


# ---------- Finalization ----------

async def run_finalization():
    """Run final LLM pass over full transcript to fill remaining gaps + generate summary."""
    if not llm_client or not conversation:
        return

    # Build full transcript
    transcript_str = ""
    for ev in conversation:
        if ev.get("speaker") not in ("doctor", "patient") or not ev.get("use_for_form"):
            continue
        lbl = "Doctor" if ev["speaker"] == "doctor" else "Patient"
        transcript_str += f"{lbl}: {ev['text']}\n"

    # Determine which fields are still empty
    empty_fields = []
    for f in FORM_FIELDS:
        vals = [e.get("value","") for e in medical_form[f] if isinstance(e, dict) and e.get("action") in ("auto_fill","manual")]
        if not vals:
            empty_fields.append(f)

    if not empty_fields:
        # Everything filled
        return

    fields_list = ", ".join(empty_fields)

    prompt = f"""You are a medical scribe for a sexual health consultation (ED/PE clinic). Below is the full transcript.

TRANSCRIPT:
{transcript_str}

The following form fields are STILL EMPTY: {fields_list}

FORM FIELDS (use exact names):
DEMOGRAPHICS: age, height, weight, city, occupation, relationship_status, currently_having_sex
CONSULTATION: first_consultation, tried_earlier, current_symptoms, main_issue
ED: ed_since_when, ed_get_erections, ed_time_to_erect, ed_stays_hard, ed_hard_enough, ed_morning_erections, ed_masturbation_erections
PE: pe_since_when, pe_ejaculation_time, pe_tip_sensitive, pe_control_masturbation
MASTURBATION: masturbation_method, masturbation_grip, masturbation_frequency, porn_frequency
PSYCHOLOGICAL: performance_anxiety, multiple_partners, issue_with_partners, partner_response
MEDICAL: chronic_conditions, other_chronic_conditions, current_medications, other_medications, surgery_injury
LIFESTYLE: alcohol_frequency, smoking_frequency, other_substances, stress_level, sleep_quality, physical_activity
OTHER: other_information

For each empty field, decide:
- If the information WAS mentioned → fill it with brief clinical notes
- If the information was NOT mentioned → set value to "Not mentioned"

Return JSON array:
[{{"field":"field_name","value":"...", "confidence":0.0-1.0, "status":"answered" or "not_mentioned"}}]
"""

    try:
        resp = await asyncio.to_thread(
            lambda: llm_client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": "Medical scribe. Return valid JSON array."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.1,
                max_tokens=800,
            )
        )
        raw = resp.choices[0].message.content.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        parsed = json.loads(raw)
        if not isinstance(parsed, list):
            for v in (parsed.values() if isinstance(parsed, dict) else []):
                if isinstance(v, list):
                    parsed = v
                    break
            else:
                parsed = []

        for item in parsed:
            if not isinstance(item, dict):
                continue
            f = item.get("field")
            v = item.get("value", "")
            c = float(item.get("confidence", 0.7))
            status = item.get("status", "answered")
            if f not in FORM_FIELDS:
                continue

            if status == "not_mentioned":
                v = "Not mentioned"
            action = "auto_fill" if status == "answered" else "note"
            entry = {"value": v, "confidence": c, "action": action, "timestamp": 0, "status": status}
            medical_form[f].append(entry)
            fields_payload = {f: {"value": v, "confidence": c, "status": status, "action": action}}
            print("broadcast form_update", list(fields_payload.keys()))
            await broadcast({"type": "form_update", "fields": fields_payload})
            await broadcast({
                "type": "field_update",
                "field": f,
                "value": v,
                "confidence": c,
                "action": action,
                "status": status,
            })
            print(f"   📝 Final: {f} = {v} ({status})")

    except Exception as e:
        print(f"⚠️  Finalization error: {e}")
        traceback.print_exc()


# ---------- WebSocket: form ----------

@app.websocket("/ws/form")
async def form_websocket_endpoint(ws: WebSocket):
    await ws.accept()
    consultation_id = ws.query_params.get("consultation_id")
    session = _get_session(consultation_id)
    if consultation_id:
        session.form_ws_connections.add(ws)
    else:
        form_ws_connections.add(ws)
    print(f"Form WS connected session={consultation_id or 'default'}")

    async def keepalive():
        try:
            while True:
                await asyncio.sleep(15)
                await ws.send_text(json.dumps({"type": "ping"}))
        except Exception:
            pass

    ping_task = asyncio.create_task(keepalive())

    try:
        state = session.get_form_state() if consultation_id else {
            "type": "form_state",
            "form": medical_form,
            "conversation": conversation[-30:],
        }
        if consultation_id:
            state["type"] = "form_state"
        await ws.send_text(json.dumps(state))
        while True:
            try:
                msg = await ws.receive_text()
                data = json.loads(msg)
                if data.get("type") == "pong":
                    continue
                if data.get("type") == "field_manual_update":
                    f = data.get("field")
                    v = data.get("value")
                    target_form = session.medical_form if consultation_id else medical_form
                    valid = session.all_field_keys() if consultation_id else FORM_FIELDS
                    if f in valid:
                        target_form.setdefault(f, []).append({"value": v, "confidence": 1.0, "action": "manual", "timestamp": 0})
                        fields_payload = {f: {"value": v, "confidence": 1.0, "status": "answered", "action": "manual"}}
                        await broadcast({"type": "form_update", "fields": fields_payload}, session if consultation_id else None)
                        await broadcast({"type": "field_update", "field": f, "value": v, "confidence": 1.0, "action": "manual"}, session if consultation_id else None)
                if data.get("type") == "speaker_correction":
                    t_start = data.get("t_start", 0)
                    text = data.get("text", "")
                    old_speaker = data.get("old_speaker")
                    new_speaker = data.get("new_speaker")
                    conv = session.conversation if consultation_id else conversation
                    buf = session.conversation_buffer if consultation_id else conversation_buffer
                    for ev in conv:
                        if abs(ev.get("t_start", -1) - t_start) < 0.5 and ev.get("text") == text:
                            ev["speaker"] = new_speaker
                            ev["confidence"] = 1.0
                            print(f"Speaker corrected: {old_speaker} -> {new_speaker}")
                            break
                    for ev in buf:
                        if abs(ev.get("t_start", -1) - t_start) < 0.5 and ev.get("text") == text:
                            ev["speaker"] = new_speaker
                            ev["confidence"] = 1.0
                            break
                    await broadcast({
                        "type": "speaker_corrected",
                        "t_start": t_start,
                        "text": text,
                        "new_speaker": new_speaker,
                    }, session if consultation_id else None)
            except Exception:
                break
    except Exception:
        pass
    finally:
        ping_task.cancel()
        if consultation_id:
            session.form_ws_connections.discard(ws)
        else:
            form_ws_connections.discard(ws)
        print(f"Form WS disconnected session={consultation_id or 'default'}")


# ---------- REST: records ----------

@app.get("/api/status")
async def get_status():
    return {
        "llm_active": llm_client is not None,
        "api_key_set": bool(OPENAI_API_KEY),
        "form_ws_connections": len(form_ws_connections),
        "conversation_length": len(conversation),
        "mic_muted": mic_muted,
        "capture_active": capture_active,
        "form_fields_count": len(FORM_FIELDS),
        "medical_form_filled": {k: len(v) for k, v in medical_form.items() if v},
    }

@app.post("/api/records")
async def save_record(record: RecordRequest):
    try:
        rid = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
        full = {
            "record_id": rid,
            "timestamp": record.timestamp,
            "fields": record.fields,
            "conversation": conversation.copy(),
            "form_data": {k: v.copy() for k, v in medical_form.items()},
        }
        p = RECORDS_DIR / f"{rid}.json"
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(full, fh, indent=2, ensure_ascii=False)
        print(f"✅ Saved: {rid}")
        return {"record_id": rid, "message": "Record saved"}
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(500, detail=str(e))


@app.post("/api/finalize")
async def api_finalize():
    """Trigger finalization from frontend."""
    await run_finalization()
    return {"ok": True}


@app.post("/api/reset")
async def api_reset():
    """Reset server state for a new consultation."""
    global conversation, medical_form, mic_muted, capture_active
    
    # Clear conversation history
    conversation.clear()
    conversation_buffer.clear()
    
    # Reset medical form
    for field in FORM_FIELDS:
        medical_form[field] = []
    
    # Reset state flags
    mic_muted = False
    capture_active = False
    
    # Broadcast reset to all connected form clients
    await broadcast({"type": "form_reset"})
    
    print("🔄 Server state reset for new consultation")
    return {"ok": True, "message": "Server state reset successfully"}


@app.get("/api/records/{record_id}/export")
async def export_record(record_id: str, format: str = "json"):
    p = RECORDS_DIR / f"{record_id}.json"
    if not p.exists():
        raise HTTPException(404, "Record not found")

    with open(p, "r", encoding="utf-8") as fh:
        data = json.load(fh)

    if format == "json":
        return JSONResponse(content=data, headers={
            "Content-Disposition": f'attachment; filename="consultation_{record_id}.json"'
        })

    elif format == "pdf":
        pdf_bytes = generate_pdf(data, record_id)
        return StreamingResponse(
            io.BytesIO(pdf_bytes),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="consultation_{record_id}.pdf"'},
        )
    else:
        raise HTTPException(400, f"Unsupported format: {format}")


@app.post("/api/generate_pdf")
async def api_generate_pdf(record: RecordRequest):
    """Generate PDF directly from form fields without saving first."""
    rid = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    data = {
        "record_id": rid,
        "timestamp": record.timestamp,
        "fields": record.fields,
        "conversation": conversation.copy(),
    }
    pdf_bytes = generate_pdf(data, rid)
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="consultation_{rid}.pdf"'},
    )


def generate_pdf(data: dict, rid: str) -> bytes:
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
    from reportlab.lib import colors

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=letter, topMargin=0.6*inch, bottomMargin=0.6*inch)
    styles = getSampleStyleSheet()
    story = []

    title_s = ParagraphStyle("T", parent=styles["Heading1"], fontSize=18,
                             textColor=colors.HexColor("#1a73e8"), spaceAfter=16)
    section_s = ParagraphStyle("S", parent=styles["Heading2"], fontSize=13,
                               textColor=colors.HexColor("#374151"), spaceBefore=14, spaceAfter=6)
    normal_s = ParagraphStyle("N", parent=styles["Normal"], fontSize=10, leading=14)

    story.append(Paragraph("Consultation Report", title_s))
    story.append(Paragraph(f"<b>Date:</b> {data.get('timestamp','N/A')}", normal_s))
    story.append(Spacer(1, 0.15*inch))

    fields = data.get("fields", {})

    sections = [
        ("Patient Demographics", ["age", "height", "weight", "city", "occupation", "relationship_status", "currently_having_sex"]),
        ("Consultation History", ["first_consultation", "tried_earlier", "current_symptoms", "main_issue"]),
        ("Erectile Dysfunction (ED)", ["ed_since_when", "ed_get_erections", "ed_time_to_erect", "ed_stays_hard", "ed_hard_enough", "ed_morning_erections", "ed_masturbation_erections"]),
        ("Premature Ejaculation (PE)", ["pe_since_when", "pe_ejaculation_time", "pe_tip_sensitive", "pe_control_masturbation"]),
        ("Masturbation Habits", ["masturbation_method", "masturbation_grip", "masturbation_frequency", "porn_frequency"]),
        ("Psychological Factors", ["performance_anxiety", "multiple_partners", "issue_with_partners", "partner_response"]),
        ("Medical History", ["chronic_conditions", "other_chronic_conditions", "current_medications", "other_medications", "surgery_injury"]),
        ("Lifestyle", ["alcohol_frequency", "smoking_frequency", "other_substances", "stress_level", "sleep_quality", "physical_activity"]),
        ("Additional Information", ["other_information"]),
    ]

    labels = {
        "age": "Age",
        "height": "Height",
        "weight": "Weight (kg)",
        "city": "City",
        "occupation": "Occupation",
        "relationship_status": "Relationship Status",
        "currently_having_sex": "Currently Having Sex",
        "first_consultation": "First Consultation",
        "tried_earlier": "Tried Earlier",
        "current_symptoms": "Current Symptoms",
        "main_issue": "Main Issue",
        "ed_since_when": "ED: Since When",
        "ed_get_erections": "ED: Get Erections",
        "ed_time_to_erect": "ED: Time to Erect",
        "ed_stays_hard": "ED: Stays Hard",
        "ed_hard_enough": "ED: Hard Enough",
        "ed_morning_erections": "ED: Morning Erections",
        "ed_masturbation_erections": "ED: Masturbation Erections",
        "pe_since_when": "PE: Since When",
        "pe_ejaculation_time": "PE: Ejaculation Time",
        "pe_tip_sensitive": "PE: Tip Sensitive",
        "pe_control_masturbation": "PE: Control During Masturbation",
        "masturbation_method": "Masturbation Method",
        "masturbation_grip": "Masturbation Grip",
        "masturbation_frequency": "Masturbation Frequency",
        "porn_frequency": "Porn Frequency",
        "performance_anxiety": "Performance Anxiety",
        "multiple_partners": "Multiple Partners",
        "issue_with_partners": "Issue With Partners",
        "partner_response": "Partner Response",
        "chronic_conditions": "Chronic Conditions",
        "other_chronic_conditions": "Other Chronic Conditions",
        "current_medications": "Current Medications",
        "other_medications": "Other Medications",
        "surgery_injury": "Surgery/Injury History",
        "alcohol_frequency": "Alcohol Frequency",
        "smoking_frequency": "Smoking Frequency",
        "other_substances": "Other Substances",
        "stress_level": "Stress Level",
        "sleep_quality": "Sleep Quality",
        "physical_activity": "Physical Activity",
        "other_information": "Other Information",
    }

    unanswered = []

    for sec_name, sec_fields in sections:
        story.append(Paragraph(sec_name, section_s))
        rows = [["Field", "Value"]]
        for f in sec_fields:
            val = fields.get(f, "").strip()
            lbl = labels.get(f, f.replace("_", " ").title())
            if not val or val.lower() in ("not mentioned", "not answered", ""):
                val = "Not mentioned"
                unanswered.append(lbl)
            rows.append([lbl, val])
        t = Table(rows, colWidths=[2*inch, 4.5*inch])
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1a73e8")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, 0), 10),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 8),
            ("BACKGROUND", (0, 1), (-1, -1), colors.HexColor("#f8fafc")),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#d1d5db")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("FONTSIZE", (0, 1), (-1, -1), 9),
        ]))
        story.append(t)
        story.append(Spacer(1, 0.1*inch))

    # Unanswered section
    if unanswered:
        story.append(Paragraph("Unanswered / Not Mentioned", section_s))
        story.append(Paragraph(", ".join(unanswered), normal_s))
        story.append(Spacer(1, 0.15*inch))

    # Transcript
    conv = data.get("conversation", [])
    if conv:
        story.append(Paragraph("Conversation Transcript", section_s))
        for ev in conv:
            spk = "Doctor" if ev.get("speaker") in ("doctor", "mic_doctor") else "Patient"
            t_s = int(ev.get("t_start", 0))
            mins, secs = divmod(t_s, 60)
            story.append(Paragraph(f"<b>{spk}</b> ({mins}:{secs:02d}): {ev.get('text','')}", normal_s))
            story.append(Spacer(1, 0.04*inch))

    doc.build(story)
    return buf.getvalue()


def format_time(seconds):
    m = int(seconds // 60)
    s = int(seconds % 60)
    return f"{m}:{s:02d}"


@app.post("/api/consultations/{consultation_id}/start")
async def api_start_consultation(consultation_id: str, body: StartConsultationRequest):
    try:
        state = await session_api.start_consultation_session(consultation_id, body, llm_client)
        return state
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(500, detail=str(e))


@app.post("/api/consultations/{consultation_id}/stop")
async def api_stop_consultation(consultation_id: str):
    try:
        return await session_api.stop_consultation_session(
            consultation_id, llm_client, lambda u, s=None: broadcast(u, _get_session(consultation_id))
        )
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(500, detail=str(e))


@app.get("/api/consultations/{consultation_id}/state")
async def api_consultation_state(consultation_id: str):
    session = session_manager.get(consultation_id)
    if not session:
        raise HTTPException(404, "Session not found")
    return session.get_form_state()


@app.get("/api/consultations/{consultation_id}/status")
async def api_consultation_status(consultation_id: str):
    return session_api.get_consultation_status(consultation_id)


@app.get("/api/templates")
async def api_list_templates():
    return await supabase_client.list_templates()


@app.get("/api/departments")
async def api_list_departments(clinic_id: str | None = None):
    return await supabase_client.list_departments(clinic_id)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)
