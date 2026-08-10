# Speech2EMR — Speak. Capture. Document.

**Turn a live doctor–patient conversation into a filled clinical form — automatically.**

Speech2EMR listens to a Google Meet / Zoom call, understands what was said, and fills the right medical form fields in real time. No typing. No copy-paste. Just a normal consultation.

This guide walks you through **everything** — from zero to your first live consultation — even if you are not a developer.

---

## Table of contents

1. [What is Speech2EMR?](#1-what-is-speech2emr)
2. [How the pieces fit together](#2-how-the-pieces-fit-together)
3. [What you need before starting](#3-what-you-need-before-starting)
4. [Step A — Get the code](#4-step-a--get-the-code)
5. [Step B — Create your Supabase database](#5-step-b--create-your-supabase-database)
6. [Step C — Set up the backend (AI + audio brain)](#6-step-c--set-up-the-backend-ai--audio-brain)
7. [Step D — Set up the website (doctor dashboard)](#7-step-d--set-up-the-website-doctor-dashboard)
8. [Step E — Install the Chrome extension](#8-step-e--install-the-chrome-extension)
9. [Step F — Create your doctor account](#9-step-f--create-your-doctor-account)
10. [Step G — Add a patient](#10-step-g--add-a-patient)
11. [Step H — Start a new consultation](#11-step-h--start-a-new-consultation)
12. [Step I — Open the live form + connect audio](#12-step-i--open-the-live-form--connect-audio)
13. [Step J — Use the Chrome extension during the call](#13-step-j--use-the-chrome-extension-during-the-call)
14. [Step K — Watch the form fill itself](#14-step-k--watch-the-form-fill-itself)
15. [Step L — End the session](#15-step-l--end-the-session)
16. [Everyday usage checklist](#16-everyday-usage-checklist)
17. [Specialties & form templates](#17-specialties--form-templates)
18. [Admin panel](#18-admin-panel)
19. [Troubleshooting](#19-troubleshooting)
20. [For developers (API & architecture)](#20-for-developers-api--architecture)

---

## 1. What is Speech2EMR?

Imagine this clinic visit:

1. Doctor opens Speech2EMR in the browser.
2. Doctor starts a consultation for a patient.
3. Doctor joins Google Meet / Zoom with the patient.
4. A small Chrome extension captures the call audio.
5. AI transcribes speech and fills the clinical form live.
6. Doctor reviews, edits if needed, and ends the session.
7. Everything is saved for that patient (and ready for follow-ups).

**In short:** Speech2EMR is your AI scribe + smart EMR form filler.

---

## 2. How the pieces fit together

Think of Speech2EMR as four teammates working together:

| Piece | Folder / Place | What it does | Address when running |
|--------|----------------|--------------|----------------------|
| **Website** | `web/` | Login, patients, consultations, live form | http://localhost:3000 |
| **Backend** | `backend/` | Audio, Whisper transcription, GPT form filling | http://localhost:8001 |
| **Chrome Extension** | project root (`manifest.json`, `capture.html`, …) | Captures Meet/Zoom tab audio + doctor mic | Chrome puzzle-piece icon |
| **Supabase** | cloud (supabase.com) | Login accounts, patients, saved consultations | Your project URL |

```
Doctor browser (website)
        │
        │  live form updates
        ▼
   Backend AI engine  ◄──── Chrome Extension (Meet/Zoom audio)
        │
        ▼
     Supabase (save patients + forms)
```

**Important:** For a live consultation, you usually need **all three local pieces running/installed**:
- Backend (`8001`)
- Website (`3000`)
- Chrome extension

---

## 3. What you need before starting

### Software to install once

1. **Google Chrome** (required for the extension)
2. **Git** — [https://git-scm.com/downloads](https://git-scm.com/downloads)
3. **Node.js (LTS)** — [https://nodejs.org](https://nodejs.org)  
   After install, open a new PowerShell and check:
   ```powershell
   node -v
   npm -v
   ```
4. **Python 3.10+** — [https://www.python.org/downloads](https://www.python.org/downloads)  
   While installing on Windows, tick **“Add python.exe to PATH”**.  
   Check:
   ```powershell
   py --version
   ```

### Accounts / keys you will need

1. **OpenAI API key** — [https://platform.openai.com/api-keys](https://platform.openai.com/api-keys)  
   Used for transcription + AI form filling.
2. **Supabase project** — free tier is fine — [https://supabase.com](https://supabase.com)  
   Used for login and storing clinic data.

### Optional but useful

- Google Meet or Zoom account (for a real call test)
- A second browser window/tab for the patient call

---

## 4. Step A — Get the code

Open **PowerShell** and run:

```powershell
cd "$env:USERPROFILE\OneDrive\Desktop"
git clone https://github.com/Ishaan0709/Speech2EMR.git
cd Speech2EMR
```

If you already have the folder (for example `audio_capture_demo`), just open that folder instead:

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo"
```

You should see folders like `web`, `backend`, `supabase`, and files like `manifest.json`, `capture.html`.

---

## 5. Step B — Create your Supabase database

This is where doctor accounts, patients, and consultations are stored.

### B1. Create a project

1. Go to [https://supabase.com](https://supabase.com) and sign in.
2. Click **New project**.
3. Choose a name (example: `speech2emr`).
4. Set a database password (save it somewhere safe).
5. Wait until the project is ready (green / healthy).

### B2. Open the SQL Editor

1. In the left sidebar, click **SQL Editor**.
2. Click **New query**.

### B3. Run the migrations (in this exact order)

Open each file from your computer, copy **all** of its contents, paste into the SQL Editor, then click **Run**:

1. `supabase/migrations/001_initial_schema.sql`  
   Creates tables, security rules, and starter templates.
2. `supabase/migrations/002_fix_auth_trigger.sql`  
   Fixes doctor signup so new accounts work correctly.
3. `supabase/migrations/003_departments_and_rls_fix.sql`  
   Adds more departments/specialties and consultation permissions.
4. `supabase/migrations/004_fix_template_department_links.sql`  
   Links each specialty template to the right department.

If a command says “already exists”, that is often okay for a re-run. If something fails badly, copy the error and fix that migration first before continuing.

### B4. Copy your Supabase keys

1. Go to **Project Settings → API**.
2. Copy these three values into a notepad temporarily:

| Name in Supabase | Where you will paste it |
|------------------|-------------------------|
| **Project URL** | Backend `.env` + Website `.env.local` |
| **anon / public key** (sometimes called publishable) | Website `.env.local` |
| **service_role key** (secret) | Backend `.env` only — never share this publicly |

---

## 6. Step C — Set up the backend (AI + audio brain)

The backend listens to audio, transcribes it, and decides which form fields to fill.

### C1. Create the backend env file

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\backend"
copy ..\.env.example .env
notepad .env
```

Fill it like this (use your real keys):

```env
OPENAI_API_KEY=sk-your-real-openai-key
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

CONFIDENCE_HIGH_THRESHOLD=0.6
CONFIDENCE_MEDIUM_THRESHOLD=0.4
```

Save and close Notepad.

### C2. Install Python packages

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\backend"
py -m pip install -r requirements.txt
```

First install can take several minutes (Whisper / torch downloads).

### C3. Start the backend

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\backend"
$env:PYTHONIOENCODING="utf-8"
py server.py
```

**Success looks like:**

```text
Uvicorn running on http://0.0.0.0:8001
```

Leave this PowerShell window open. Closing it stops the AI brain.

### Quick check

Open: [http://localhost:8001/docs](http://localhost:8001/docs)  
You should see an interactive API page.

### If you see “port 8001 already in use”

Another old backend is still running. In a new PowerShell:

```powershell
Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

Then start `py server.py` again.

---

## 7. Step D — Set up the website (doctor dashboard)

### D1. Create the website env file

Open a **second** PowerShell window (keep backend running in the first):

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\web"
copy .env.local.example .env.local
notepad .env.local
```

Fill it like this:

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-public-key
NEXT_PUBLIC_API_URL=http://localhost:8001
```

Save and close.

### D2. Install website packages

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\web"
npm install
```

### D3. Start the website

```powershell
npm run dev
```

**Success looks like:**

```text
Local: http://localhost:3000
```

### Open the app

Go to: **[http://localhost:3000](http://localhost:3000)**

You should land on the login / signup page.

---

## 8. Step E — Install the Chrome extension

This is the microphone + tab-audio bridge between Meet/Zoom and Speech2EMR.

### E1. Open Chrome Extensions page

In Chrome’s address bar, type exactly:

```text
chrome://extensions/
```

Press Enter.

### E2. Turn on Developer Mode

Top-right corner → toggle **Developer mode** ON.

### E3. Load the extension

1. Click **Load unpacked**.
2. Select the project root folder (the folder that contains `manifest.json`):

```text
C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo
```

3. Click **Select Folder**.

### E4. Confirm it installed

You should see an extension named something like:

**Speech2EMR Audio Capture**

Tip: click the puzzle-piece icon in Chrome → pin Speech2EMR so it is always easy to open.

---

## 9. Step F — Create your doctor account

1. Open [http://localhost:3000/login](http://localhost:3000/login)
2. Switch to **Sign up** (if you see both Sign in / Sign up).
3. Enter:
   - Full name (example: `Dr. Ishaan`)
   - Email
   - Password
4. Submit.

If signup fails with a vague error, re-check that migration `002_fix_auth_trigger.sql` was run in Supabase.

After signup/login you should see the **Dashboard**.

---

## 10. Step G — Add a patient

1. In the left sidebar, click **Patients**.
2. Add a new patient (name is required; age/gender/phone are optional).
3. Save.

You can open a patient later to see their consultation history timeline.

---

## 11. Step H — Start a new consultation

This is the guided wizard.

1. Click **New Consultation** in the sidebar.
2. Walk through the steps:

### Step 1 — Patient
- Select an existing patient **or**
- Register a new patient (name / age / gender)

Click **Continue**.

### Step 2 — Department & Specialty
- Choose **Department** (Cardiology, ENT, Pediatrics, Sexual Health, etc.)
- Choose **Doctor Specialty**
- Choose **Form Template** (filters by department)

Click **Continue**.

### Step 3 — Visit Details
- **New Visit** or **Follow-up**
- Consultation mode: Video / In-person / Phone
- Priority + language

Click **Continue**.

### Step 4 — Review & Start
- Check the summary card
- Click **Start Consultation**

You will be taken to the **live consultation room** (the form page).

URL looks like:

```text
http://localhost:3000/consultations/<consultation-id>
```

That page **is the form**.

---

## 12. Step I — Open the live form + connect audio

On the live consultation page you will see:

- Patient name
- Template name (example: ENT Consultation)
- A live form with sections/fields
- Transcript area (as speech arrives)
- Buttons like **Connect Audio** and **End Session**

### Connect Audio (important)

1. Click **Connect Audio**.
2. Speech2EMR copies the **Consultation ID** to your clipboard.
3. A popup explains the next steps.

Keep this browser tab open — this is where the form fills live.

---

## 13. Step J — Use the Chrome extension during the call

### J1. Open Meet / Zoom first

In another Chrome tab, open your Google Meet or Zoom call and join it.

### J2. Open the Speech2EMR extension

Click the Speech2EMR extension icon (puzzle piece → Speech2EMR).

A small capture window opens.

### J3. Paste the Consultation ID

1. In the extension window, find **Consultation ID**.
2. Paste the ID you copied from **Connect Audio**.
3. Patient name / specialty should appear once the backend is reachable.

### J4. Start Capture

1. Click **Start Capture**.
2. Chrome shows a screen/tab share picker.
3. Choose the **Meet/Zoom tab** (not the Speech2EMR tab).
4. Turn on **Share tab audio** (this is critical — patient’s voice comes from here).
5. Allow **microphone** access (doctor’s voice).

### What good status looks like

In the extension window:

- Capture badge: **Live**
- WebSocket badge: **Connected**
- Audio level bars moving
- Timer counting up

### Mic tip

- **Mic ON** → your microphone is treated as the doctor track
- **Mic OFF** → AI tries to detect speakers from the shared tab audio

---

## 14. Step K — Watch the form fill itself

Go back to the consultation page at:

```text
http://localhost:3000/consultations/<id>
```

As people talk:

1. Transcript lines appear.
2. Form fields update with clean clinical language (not messy raw speech).
3. If the doctor asks a new follow-up question, Speech2EMR can add a **dynamic field** on the fly.
4. You can manually edit any field if AI is slightly wrong.
5. You can lock a field if you do not want AI to overwrite it.

This is the “magic” moment of Speech2EMR.

---

## 15. Step L — End the session

When the consultation is done:

1. In the Chrome extension, click **Stop**.
2. In the website consultation room, click **End Session**.
3. Speech2EMR finalizes the visit, saves fields/transcript, and returns you toward the dashboard.

You can reopen the patient later to see history and start a **Follow-up** visit that pre-fills prior values.

---

## 16. Everyday usage checklist

Use this every morning / every consultation day:

### Start everything

**Window 1 — Backend**

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\backend"
$env:PYTHONIOENCODING="utf-8"
py server.py
```

**Window 2 — Website**

```powershell
cd "C:\Users\ISHAAN SHARMA\OneDrive\Desktop\audio_capture_demo\web"
npm run dev
```

**Browser**

1. Open http://localhost:3000 and sign in
2. Confirm Chrome extension is still loaded at `chrome://extensions/`

### Run one consultation

1. Patients → ensure patient exists  
2. New Consultation → complete wizard → Start  
3. Live form opens  
4. Connect Audio (copies ID)  
5. Join Meet/Zoom  
6. Extension → paste ID → Start Capture → share Meet tab + tab audio + mic  
7. Talk normally → watch form fill  
8. Stop extension → End Session on website  

---

## 17. Specialties & form templates

Speech2EMR is **not** limited to one doctor type.

After migrations, departments/templates typically include:

- Sexual Health
- General Medicine
- Cardiology
- Dermatology
- Pediatrics
- Psychiatry
- Orthopedics
- ENT
- Gynecology

Each department has a matching form template with relevant fields (chief complaint, vitals, exam notes, plan, etc.).

If a department shows **“No templates for this department”**:

1. Re-run `supabase/migrations/004_fix_template_department_links.sql`
2. Refresh the New Consultation page

---

## 18. Admin panel

If your account has admin access:

1. Open the **Admin** area from the app.
2. Manage:
   - Clinic settings
   - Departments
   - Form templates / field ordering

This is how clinics customize forms for their own workflows.

---

## 19. Troubleshooting

### “Failed to start consultation”
- Confirm you are logged in
- Confirm migrations `002` and `003` were run
- Confirm your profile has a clinic assigned (migrations help fix this)
- Read the red error text on screen (it is more useful than a blank alert)

### Website opens but login/signup fails
- Check `web/.env.local` values
- Confirm Supabase project is active
- Re-run `002_fix_auth_trigger.sql`

### Form does not fill / stays empty
- Backend must be running on port **8001**
- Extension must show **Connected**
- You must share the **Meet/Zoom tab audio**
- Stay on the live consultation page while capturing

### Extension shows Disconnected
- Start backend again
- Confirm `NEXT_PUBLIC_API_URL=http://localhost:8001` in `web/.env.local`
- Paste the correct consultation ID

### Port 8001 already in use

```powershell
Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

### Port 3000 already in use
Close the old `npm run dev` window, or stop the process using port 3000, then run `npm run dev` again.

### Chrome cannot load unpacked extension
- Make sure you selected the folder containing `manifest.json`
- Developer mode must be ON
- If files changed, click **Reload** on the extension card

### AI answers seem weak / missing
- Check your OpenAI key and billing/credits
- Speak clearly; avoid heavy background noise
- Confirm both patient tab audio and doctor mic are active

---

## 20. For developers (API & architecture)

### Project layout

```text
Speech2EMR/
├── web/                     # Next.js doctor dashboard + live form
├── backend/                 # FastAPI + Whisper + GPT pipeline
├── supabase/migrations/     # Database schema + seed templates
├── frontend/                # Legacy form UI (older path)
├── manifest.json            # Chrome extension manifest
├── background.js            # Extension service worker
├── capture.html / capture.js
├── popup.html / popup.js
└── README.md
```

### Useful API endpoints

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/consultations/{id}/start` | Start live AI session |
| POST | `/api/consultations/{id}/stop` | Stop + persist |
| GET | `/api/consultations/{id}/status` | Status for extension UI |
| GET | `/api/templates` | List form templates |
| GET | `/api/departments` | List departments |
| WS | `/ws?consultation_id=...` | Audio WebRTC channel |
| WS | `/ws/form?consultation_id=...` | Live form updates to website |

### Environment files

- Backend: `backend/.env` (from `.env.example`)
- Website: `web/.env.local` (from `web/.env.local.example`)

Never commit real keys. `.env` files are gitignored on purpose.

---

## One-page “first success” path

If you only remember one sequence, remember this:

```powershell
# 1) Backend
cd backend
$env:PYTHONIOENCODING="utf-8"
py server.py

# 2) Website (new terminal)
cd web
npm run dev
```

Then in Chrome:

1. Load unpacked extension from project root  
2. Open http://localhost:3000 → sign up/login  
3. Add patient  
4. New Consultation → Start  
5. Connect Audio  
6. Extension → paste ID → Start Capture → share Meet tab + audio  
7. Watch form fill → End Session  

---

## Support mindset

If something breaks, check these three lights first:

1. Is backend alive at http://localhost:8001/docs ?  
2. Is website alive at http://localhost:3000 ?  
3. Is the Chrome extension Loaded (not Errors) at chrome://extensions/ ?

When those three are green, Speech2EMR is ready for a real consultation.

---

**Speech2EMR** — less typing, more care.  
Repo: [https://github.com/Ishaan0709/Speech2EMR](https://github.com/Ishaan0709/Speech2EMR)
