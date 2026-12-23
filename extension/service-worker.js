// OUR FLOW CONNECTOR — Manifest V3 service worker.
// Relays validated AlurStudio shot packets to the visible Google Flow tab.
// UI automation runs only in the Flow content script and never presses Generate.

const APP_ALLOWED_ORIGINS = new Set([
  "http://localhost",
  "http://127.0.0.1",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
]);
const FLOW_TAB_PREFIXES = ["https://flow.google.com/", "https://labs.google/"];
const QUEUE_KEY = "ofc_pending_shot_v1";

function isAllowedAppUrl(url = "") {
  try {
    return APP_ALLOWED_ORIGINS.has(new URL(url).origin);
  } catch {
    return false;
  }
}

function isFlowUrl(url = "") {
  return FLOW_TAB_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function cleanText(value, max = 12000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function validateShot(payload) {
  if (!payload || typeof payload !== "object") return null;
  const jobId = cleanText(payload.jobId, 120);
  const sceneId = cleanText(payload.sceneId, 160);
  const shotId = cleanText(payload.shotId, 160);
  const prompt = cleanText(payload.prompt, 12000);
  if (!jobId || !sceneId || !shotId || !prompt) return null;

  const references = Array.isArray(payload.references)
    ? payload.references.slice(0, 8).map((ref) => {
        const name = cleanText(ref?.name, 120);
        const displayName = cleanText(ref?.displayName, 180);
        const slotId = cleanText(ref?.slotId, 40);
        const aliases = Array.isArray(ref?.aliases)
          ? ref.aliases.slice(0, 6).map((value) => cleanText(value, 180)).filter(Boolean)
          : [];
        const assetName = cleanText(ref?.assetName, 180);
        const url = cleanText(ref?.url, 2000);
        const dataUrl = typeof ref?.dataUrl === "string" && ref.dataUrl.length <= 7_000_000
          ? ref.dataUrl
          : "";
        const mimeType = cleanText(ref?.mimeType, 80);
        if (!name && !assetName && !displayName) return null;
        if (!dataUrl || !/^data:image\\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) return null;
        if (url) {
          try {
            const parsed = new URL(url);
            if (!["https:", "http:"].includes(parsed.protocol)) return null;
          } catch {
            return null;
          }
        }
        return {
          name: name || displayName || assetName,
          displayName,
          slotId,
          aliases,
          assetName,
          mimeType,
          dataUrl,
          ...(url ? { url } : {})
        };
      }).filter(Boolean)
    : [];

  return {
    jobId,
    sceneId,
    shotId,
    prompt,
    references,
    queuedAt: new Date().toISOString(),
    status: "queued"
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "OFC_PING") {
    sendResponse({
      ok: true,
      connector: "OUR FLOW CONNECTOR",
      version: chrome.runtime.getManifest().version,
      phase: 3
    });
    return;
  }

  if (message.type === "OFC_FLOW_STATUS") {
    sendResponse({
      ok: true,
      connected: isFlowUrl(sender.tab?.url || ""),
      tabId: sender.tab?.id ?? null
    });
    return;
  }

  if (message.type === "OFC_QUEUE_SHOT") {
    const senderUrl = sender.url || sender.tab?.url || "";
    if (!isAllowedAppUrl(senderUrl)) {
      sendResponse({ ok: false, error: "Permintaan harus berasal dari AlurStudio lokal yang diizinkan." });
      return;
    }
    const shot = validateShot(message.payload);
    if (!shot) {
      sendResponse({ ok: false, error: "Paket shot tidak valid atau prompt kosong." });
      return;
    }
    chrome.storage.local.set({ [QUEUE_KEY]: shot })
      .then(async () => {
        const flowTabs = await chrome.tabs.query({
          url: ["https://flow.google.com/*", "https://labs.google/*"]
        });
        if (flowTabs.length === 0) {
          sendResponse({
            ok: true,
            jobId: shot.jobId,
            referenceCount: shot.references.length,
            flowApplyRequested: false,
            message: "Shot tersimpan. Buka Google Flow lalu refresh tab agar paket dapat dipasang."
          });
          return;
        }
        if (flowTabs.length > 1) {
          sendResponse({
            ok: false,
            error: "Ada lebih dari satu tab Google Flow. Sisakan satu tab Flow saja, lalu kirim ulang Shot."
          });
          return;
        }
        const tab = flowTabs[0];
        try {
          const applied = await chrome.tabs.sendMessage(tab.id, {
            type: "OFC_APPLY_QUEUED_SHOT",
            requestId: shot.jobId
          });
          sendResponse({
            ok: true,
            jobId: shot.jobId,
            referenceCount: shot.references.length,
            flowApplyRequested: Boolean(applied?.accepted),
            message: applied?.accepted
              ? "Paket dikirim ke tab Google Flow."
              : "Paket tersimpan, tetapi adapter Flow belum siap. Refresh tab Flow dan kirim ulang."
          });
        } catch {
          sendResponse({
            ok: true,
            jobId: shot.jobId,
            referenceCount: shot.references.length,
            flowApplyRequested: false,
            message: "Paket tersimpan, tetapi tab Flow belum siap. Refresh tab Flow dan kirim ulang."
          });
        }
      })
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "OFC_GET_PENDING_SHOT") {
    if (!isFlowUrl(sender.tab?.url || "")) {
      sendResponse({ ok: false, error: "Paket hanya dapat diambil dari tab Google Flow." });
      return;
    }
    chrome.storage.local.get(QUEUE_KEY)
      .then((data) => sendResponse({ ok: true, shot: data[QUEUE_KEY] || null }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "OFC_CLEAR_PENDING_SHOT") {
    if (!isFlowUrl(sender.tab?.url || "")) {
      sendResponse({ ok: false, error: "Paket hanya dapat dihapus dari tab Google Flow." });
      return;
    }
    chrome.storage.local.remove(QUEUE_KEY)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "OFC_OPEN_FLOW") {
    chrome.tabs.create({ url: "https://flow.google.com/" })
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});
