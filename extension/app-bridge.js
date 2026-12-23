// Runs only on local AlurStudio origins declared in manifest.json.
// Relays a validated shot packet to the extension service worker.

(() => {
  const CHANNEL = "OUR_FLOW_CONNECTOR";

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL) return;

    if (data.type === "PING") {
      chrome.runtime.sendMessage({ type: "OFC_PING" }, (response) => {
        window.postMessage({
          channel: CHANNEL,
          type: "PONG",
          requestId: data.requestId ?? null,
          payload: response ?? { ok: false, error: chrome.runtime.lastError?.message }
        }, window.location.origin);
      });
      return;
    }

    if (data.type === "QUEUE_SHOT") {
      chrome.runtime.sendMessage({
        type: "OFC_QUEUE_SHOT",
        payload: data.payload
      }, (response) => {
        window.postMessage({
          channel: CHANNEL,
          type: "SHOT_QUEUED",
          requestId: data.requestId ?? null,
          payload: response ?? { ok: false, error: chrome.runtime.lastError?.message }
        }, window.location.origin);
      });
    }
  });
})();
