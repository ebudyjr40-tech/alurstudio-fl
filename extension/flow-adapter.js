// Google Flow page adapter.
// IMPORTANT: DOM selectors and result extraction are deliberately not guessed.
// The next implementation step must validate the live Flow UI before adding
// selectors. This script currently reports page readiness only.

(() => {
  if (window.__OFC_FLOW_ADAPTER_READY__) return;
  window.__OFC_FLOW_ADAPTER_READY__ = true;

  chrome.runtime.sendMessage({
    type: "OFC_FLOW_STATUS"
  }, (response) => {
    window.postMessage({
      channel: "OUR_FLOW_CONNECTOR",
      type: "FLOW_PAGE_READY",
      payload: response ?? { ok: false, error: chrome.runtime.lastError?.message }
    }, window.location.origin);
  });
})();
