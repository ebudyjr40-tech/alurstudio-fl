// Runs only on local AlurStudio origins declared in manifest.json.
// The page can request a connector handshake through window.postMessage.
// Never accept arbitrary commands from the page in this phase.

(() => {
  const CHANNEL = "OUR_FLOW_CONNECTOR";

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.type !== "PING") return;

    chrome.runtime.sendMessage({ type: "OFC_PING" }, (response) => {
      window.postMessage({
        channel: CHANNEL,
        type: "PONG",
        requestId: data.requestId ?? null,
        payload: response ?? { ok: false, error: chrome.runtime.lastError?.message }
      }, window.location.origin);
    });
  });
})();
