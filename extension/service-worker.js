// OUR FLOW CONNECTOR — Manifest V3 service worker.
// Phase 1 intentionally implements only a safe connection handshake.
// No Google Flow selectors or generation automation are assumed yet.

const APP_TAB_URLS = ["http://localhost/", "http://127.0.0.1/"];

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "OFC_PING") {
    sendResponse({
      ok: true,
      connector: "OUR FLOW CONNECTOR",
      version: chrome.runtime.getManifest().version,
      phase: 1
    });
    return;
  }

  if (message.type === "OFC_FLOW_STATUS") {
    sendResponse({
      ok: true,
      connected: Boolean(sender.tab?.url?.startsWith("https://labs.google/")),
      tabId: sender.tab?.id ?? null
    });
    return;
  }

  if (message.type === "OFC_OPEN_FLOW") {
    chrome.tabs.create({ url: "https://labs.google/fx/tools/flow" })
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});
