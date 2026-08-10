const statusEl = document.getElementById("status");
const muteMicBtn = document.getElementById("muteMicBtn");
const micStatusEl = document.getElementById("micStatus");

let isMicMuted = false;

muteMicBtn.addEventListener("click", () => {
  isMicMuted = !isMicMuted;
  micStatusEl.textContent = `Mic: ${isMicMuted ? "Off" : "On"}`;

  chrome.runtime.sendMessage({ type: "TOGGLE_MIC", muted: isMicMuted }, (res) => {
    if (!res?.ok) {
      micStatusEl.textContent = "Mic: Error";
    }
  });
});

document.getElementById("startBtn").addEventListener("click", async () => {
  statusEl.textContent = "Status: Opening capture page...";

  // Get display info to center the window
  const displays = await chrome.system.display.getInfo();
  const primaryDisplay = displays[0];
  const screenWidth = primaryDisplay.workArea.width;
  const screenHeight = primaryDisplay.workArea.height;

  const windowWidth = 400;
  const windowHeight = 400;
  const left = Math.floor((screenWidth - windowWidth) / 2);
  const top = Math.floor((screenHeight - windowHeight) / 2);

  // Open capture page in a centered square popup window
  chrome.windows.create({
    url: chrome.runtime.getURL("capture.html"),
    type: 'popup',
    width: windowWidth,
    height: windowHeight,
    left: left,
    top: top
  }, () => {
    statusEl.textContent = "Status: Capture page opened ✅";
  });
});

document.getElementById("stopBtn").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "STOP_CAPTURE" }, (res) => {
    statusEl.textContent = res?.ok ? "Status: Stopped 🛑" : "Status: Stop failed ❌";
  });
});
