let lastStreamId = null;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "REGISTER_STREAM") {
    lastStreamId = msg.streamId;
    sendResponse({ ok: true });
  }

  if (msg.type === "STOP_CAPTURE") {
    // Stop command broadcast to all extension pages
    chrome.runtime.sendMessage({ type: "FORCE_STOP" });
    sendResponse({ ok: true });
  }

  if (msg.type === "TOGGLE_MIC") {
    // Relay mic mute toggle to capture page
    chrome.runtime.sendMessage({ type: "MIC_MUTE_TOGGLE", muted: msg.muted });
    sendResponse({ ok: true });
  }
});

// Open capture window when extension icon is clicked
chrome.action.onClicked.addListener(async (tab) => {
  const stored = await chrome.storage.local.get(["pending_consultation_id", "server_url"]);
  const consultationId = stored.pending_consultation_id || "";
  const server = stored.server_url || "localhost:8001";

  const displays = await chrome.system.display.getInfo();
  const primaryDisplay = displays[0];
  const screenWidth = primaryDisplay.workArea.width;
  const screenHeight = primaryDisplay.workArea.height;

  const windowWidth = 420;
  const windowHeight = 520;
  const left = Math.round((screenWidth - windowWidth) / 2);
  const top = Math.round((screenHeight - windowHeight) / 2);

  let captureUrl = chrome.runtime.getURL("capture.html");
  if (consultationId) {
    captureUrl += `?consultation_id=${consultationId}&server=${server}`;
  }

  chrome.windows.create({
    url: captureUrl,
    type: "popup",
    width: windowWidth,
    height: windowHeight,
    left: left,
    top: top,
  });
});
