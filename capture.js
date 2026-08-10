// Speech2EMR Audio Capture Extension
const params = new URLSearchParams(window.location.search);
let CONSULTATION_ID = params.get("consultation_id") || "";
let SERVER_URL = params.get("server") || "localhost:8001";
const WS_PROTOCOL = location.protocol === "https:" ? "wss" : "ws";
const HTTP_PROTOCOL = location.protocol === "https:" ? "https" : "http";

let audioCtx = null;
let systemAnalyser = null;
let micAnalyser = null;
let rafId = null;
let stream = null;
let pc = null;
let ws = null;
let displayStream = null;
let micStream = null;
let isMicMuted = false;
let isCapturing = false;
let timerInterval = null;
let elapsedSeconds = 0;
let reconnectAttempts = 0;

const logEl = document.getElementById("log");
const captureBadge = document.getElementById("captureBadge");
const wsBadge = document.getElementById("wsBadge");
const timerEl = document.getElementById("timer");

function log(msg) {
  if (logEl) logEl.textContent = msg;
  console.log(msg);
}

function setBadge(el, text, cls) {
  if (!el) return;
  el.textContent = text;
  el.className = "badge " + cls;
}

function getWsUrl() {
  let url = `${WS_PROTOCOL}://${SERVER_URL}/ws`;
  if (CONSULTATION_ID) url += `?consultation_id=${CONSULTATION_ID}`;
  return url;
}

function formatTime(s) {
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
}

function startTimer() {
  elapsedSeconds = 0;
  timerEl.textContent = "0:00";
  timerInterval = setInterval(() => {
    elapsedSeconds++;
    timerEl.textContent = formatTime(elapsedSeconds);
  }, 1000);
}

function stopTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}

async function loadSessionInfo() {
  if (!CONSULTATION_ID) {
    document.getElementById("patientName").textContent = "Legacy mode (no session)";
    return;
  }
  try {
    const res = await fetch(`${HTTP_PROTOCOL}://${SERVER_URL}/api/consultations/${CONSULTATION_ID}/status`);
    const data = await res.json();
    document.getElementById("patientName").textContent = data.patient_name || CONSULTATION_ID.slice(0, 8);
    document.getElementById("templateName").textContent = data.template_name || "Consultation";
  } catch {
    document.getElementById("patientName").textContent = CONSULTATION_ID.slice(0, 8) + "...";
  }
}

function connectWebSocket() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(getWsUrl());

    ws.onopen = () => {
      reconnectAttempts = 0;
      setBadge(wsBadge, "Connected", "badge-connected");
      resolve(ws);
    };

    ws.onclose = () => {
      setBadge(wsBadge, "Disconnected", "badge-disconnected");
      if (isCapturing && reconnectAttempts < 5) {
        reconnectAttempts++;
        setTimeout(() => connectWebSocket().then(setupWebRTC).catch(() => {}), 2000);
      }
    };

    ws.onerror = (e) => reject(e);
  });
}

async function setupWebRTC() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;

  if (pc) { try { pc.close(); } catch (e) {} pc = null; }

  pc = new RTCPeerConnection({ iceServers: [] });

  const sysTrack = displayStream.getAudioTracks()[0];
  if (sysTrack) pc.addTrack(sysTrack, displayStream);

  const micTrack = micStream.getAudioTracks()[0];
  if (micTrack) pc.addTrack(micTrack, micStream);

  pc.onicecandidate = (event) => {
    if (event.candidate && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "candidate", candidate: event.candidate }));
    }
  };

  const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
  await pc.setLocalDescription(offer);
  ws.send(JSON.stringify({ type: "offer", sdp: pc.localDescription.sdp }));

  ws.onmessage = async (message) => {
    const data = JSON.parse(message.data);
    if (data.type === "answer") {
      await pc.setRemoteDescription({ type: data.type, sdp: data.sdp });
      log("Streaming audio to server");
    }
  };
}

async function startCapture() {
  try {
    log("Opening screen share picker...");
    setBadge(captureBadge, "Starting...", "badge-idle");

    displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });

    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: { ideal: 48000, min: 44100 },
      },
    });

    document.getElementById("micTest").srcObject = micStream;

    await connectWebSocket();
    await setupWebRTC();

    isCapturing = true;
    setBadge(captureBadge, "Live", "badge-live");
    startTimer();
    log("Capturing — Patient=system audio, Doctor=mic");

    setupMeters();

    const audioTrack = displayStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.onended = () => stopCapture();
    }

    try {
      const win = await chrome.windows.getCurrent();
      await chrome.windows.update(win.id, { width: 420, height: 520, state: "normal" });
    } catch (e) {}

  } catch (err) {
    log(`Error: ${err.message}`);
    setBadge(captureBadge, "Error", "badge-disconnected");
  }
}

function setupMeters() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();

  if (displayStream.getAudioTracks().length) {
    const src = audioCtx.createMediaStreamSource(displayStream);
    systemAnalyser = audioCtx.createAnalyser();
    systemAnalyser.fftSize = 2048;
    src.connect(systemAnalyser);
  }
  if (micStream.getAudioTracks().length) {
    const src = audioCtx.createMediaStreamSource(micStream);
    micAnalyser = audioCtx.createAnalyser();
    micAnalyser.fftSize = 2048;
    src.connect(micAnalyser);
  }

  const systemData = systemAnalyser ? new Uint8Array(systemAnalyser.fftSize) : null;
  const micData = micAnalyser ? new Uint8Array(micAnalyser.fftSize) : null;

  function tick() {
    if (systemAnalyser && systemData) {
      systemAnalyser.getByteTimeDomainData(systemData);
      let sum = 0;
      for (let i = 0; i < systemData.length; i++) {
        const v = (systemData[i] - 128) / 128;
        sum += v * v;
      }
      const pct = Math.min(100, Math.floor(Math.sqrt(sum / systemData.length) * 300));
      document.getElementById("systemBar").style.width = pct + "%";
      document.getElementById("systemPct").textContent = pct + "%";
    }
    if (micAnalyser && micData) {
      micAnalyser.getByteTimeDomainData(micData);
      let sum = 0;
      for (let i = 0; i < micData.length; i++) {
        const v = (micData[i] - 128) / 128;
        sum += v * v;
      }
      const pct = Math.min(100, Math.floor(Math.sqrt(sum / micData.length) * 300));
      document.getElementById("micBar").style.width = pct + "%";
      document.getElementById("micPct").textContent = pct + "%";
    }
    rafId = requestAnimationFrame(tick);
  }
  tick();
}

function stopCapture() {
  isCapturing = false;
  stopTimer();
  setBadge(captureBadge, "Stopped", "badge-idle");

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "stop_capture" }));
  }

  stopAllStreams();

  if (rafId) cancelAnimationFrame(rafId);
  if (audioCtx) { audioCtx.close(); audioCtx = null; }

  setTimeout(() => closeConnections(), 6000);
  log("Stopped — finalizing consultation...");
}

function stopAllStreams() {
  [displayStream, micStream, stream].forEach((s) => {
    if (s) s.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} });
  });
  displayStream = micStream = stream = null;
}

function closeConnections() {
  if (pc) { try { pc.close(); } catch (e) {} pc = null; }
  if (ws) { try { ws.close(); } catch (e) {} ws = null; }
  setBadge(wsBadge, "Disconnected", "badge-disconnected");
}

document.getElementById("start").addEventListener("click", startCapture);
document.getElementById("stop").addEventListener("click", stopCapture);

const muteMicBtn = document.getElementById("muteMicBtn");
muteMicBtn.addEventListener("click", () => {
  isMicMuted = !isMicMuted;
  muteMicBtn.textContent = isMicMuted ? "Mic OFF — AI speaker detection" : "Mic ON — Doctor audio";
  muteMicBtn.classList.toggle("muted", isMicMuted);

  if (micStream) {
    const t = micStream.getAudioTracks()[0];
    if (t) t.enabled = !isMicMuted;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "mic_mute_status", muted: isMicMuted }));
  }
  log(isMicMuted ? "Mic muted — AI detects speakers" : "Mic on — Doctor=mic, Patient=system");
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "FORCE_STOP") stopCapture();
});

loadSessionInfo();

const consultInput = document.getElementById("consultationInput");
if (consultInput) {
  consultInput.value = CONSULTATION_ID;
  consultInput.addEventListener("change", () => {
    CONSULTATION_ID = consultInput.value.trim();
    loadSessionInfo();
  });
}
