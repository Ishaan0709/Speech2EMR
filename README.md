# Speech2EMR — Clinical Intelligence Platform

Real-time medical conversation intelligence: capture Meet/Zoom audio, transcribe with Whisper, auto-fill dynamic consultation forms with AI, and manage patients across a multi-doctor clinic.

## Architecture

- **Web App** (`web/`) — Next.js 15 clinic dashboard (patients, consultations, admin)
- **Backend** (`backend/`) — FastAPI + Whisper + GPT real-time audio pipeline
- **Chrome Extension** — WebRTC audio capture linked to consultation sessions
- **Supabase** — Auth, PostgreSQL, RLS for clinic data

## Quick Start

### 1. Supabase Setup

1. Create a project at [supabase.com](https://supabase.com)
2. Run the migration: `supabase/migrations/001_initial_schema.sql` in the SQL Editor
3. Copy URL, anon key, and service role key

### 2. Backend

```powershell
cd backend
copy ..\.env.example .env
# Edit .env: OPENAI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
pip install -r requirements.txt
$env:PYTHONIOENCODING="utf-8"
py server.py
```

Backend runs at `http://localhost:8001`

### 3. Web App

```powershell
cd web
copy .env.local.example .env.local
# Edit .env.local with Supabase URL + anon key
npm install
npm run dev
```

Web app runs at `http://localhost:3000`

### 4. Chrome Extension

1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. **Load unpacked** → select project root folder
4. During a consultation, click **Connect Audio** → copy consultation ID → paste in extension

## Usage Flow

1. **Sign in** at `/login`
2. **Add patients** at `/patients`
3. **New Consultation** → select patient, specialty template, new/follow-up visit
4. In the **live consultation room**:
   - Click **Connect Audio** → open extension → paste consultation ID → Start Capture
   - Share Meet/Zoom tab audio
   - Form auto-fills in real time with crisp AI summaries
   - Follow-up questions from the doctor create **dynamic form fields**
5. **End Session** → data saves to Supabase with AI visit summary

## Key Features

- Multi-specialty form templates (Sexual Health, General Medicine seeded)
- Dynamic follow-up question fields detected by AI mid-consultation
- Follow-up visits pre-fill prior data with change highlighting
- Admin panel for clinic settings, departments, template editing
- Session-scoped audio pipeline (multiple consultations supported)

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/consultations/{id}/start` | Initialize live session |
| POST | `/api/consultations/{id}/stop` | Finalize + persist to Supabase |
| GET | `/api/consultations/{id}/status` | Session status for extension |
| GET | `/api/templates` | List form templates |
| WS | `/ws?consultation_id=` | WebRTC audio |
| WS | `/ws/form?consultation_id=` | Live form updates |

## Environment Variables

See `.env.example` (backend) and `web/.env.local.example` (frontend).
