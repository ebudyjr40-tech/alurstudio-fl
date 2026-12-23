// MAIN-world bridge for Google Flow's temporary file input.
// It only supplies files explicitly prepared by OUR FLOW CONNECTOR, then lets
// Flow's own input/change handlers perform the normal visible UI upload.
(() => {
  if (window.__OFC_FLOW_PAGE_HOOK__) return;
  window.__OFC_FLOW_PAGE_HOOK__ = true;

  const CHANNEL = "OUR_FLOW_CONNECTOR";
  let pendingFiles = null;
  const originalClick = HTMLInputElement.prototype.click;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.type !== "OFC_PREPARE_UPLOAD") return;

    const files = Array.isArray(data.payload?.files) ? data.payload.files : [];
    if (!files.length || files.length > 8) {
      window.postMessage({
        channel: CHANNEL,
        type: "OFC_UPLOAD_INPUT_FILLED",
        requestId: data.requestId,
        payload: { ok: false, error: "Paket file upload kosong atau melebihi batas 8 gambar." }
      }, location.origin);
      return;
    }

    try {
      pendingFiles = files.map((item) => {
        if (typeof item?.dataUrl !== "string" ||
            !/^data:image\\/[a-z0-9.+-]+;base64,/i.test(item.dataUrl)) {
          throw new Error("Data gambar tidak valid.");
        }
        const [header, encoded] = item.dataUrl.split(",", 2);
        const mimeType = header.match(/^data:(image\\/[a-z0-9.+-]+);base64$/i)?.[1] || item.mimeType || "image/png";
        const binary = atob(encoded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new File([bytes], String(item.name || "character-sheet.png"), { type: mimeType });
      });
      window.__OFC_PENDING_UPLOAD_REQUEST__ = data.requestId;
    } catch (error) {
      pendingFiles = null;
      window.postMessage({
        channel: CHANNEL,
        type: "OFC_UPLOAD_INPUT_FILLED",
        requestId: data.requestId,
        payload: { ok: false, error: error instanceof Error ? error.message : String(error) }
      }, location.origin);
    }
  });

  HTMLInputElement.prototype.click = function (...args) {
    if (this instanceof HTMLInputElement && this.type === "file" && pendingFiles?.length) {
      try {
        const transfer = new DataTransfer();
        for (const file of pendingFiles) transfer.items.add(file);
        this.files = transfer.files;
        this.dispatchEvent(new Event("input", { bubbles: true }));
        this.dispatchEvent(new Event("change", { bubbles: true }));

        const requestId = window.__OFC_PENDING_UPLOAD_REQUEST__;
        const files = pendingFiles.map(file => ({ name: file.name, size: file.size, type: file.type }));
        pendingFiles = null;
        window.__OFC_PENDING_UPLOAD_REQUEST__ = null;
        window.postMessage({
          channel: CHANNEL,
          type: "OFC_UPLOAD_INPUT_FILLED",
          requestId,
          payload: { ok: true, files }
        }, location.origin);
        return;
      } catch (error) {
        const requestId = window.__OFC_PENDING_UPLOAD_REQUEST__;
        pendingFiles = null;
        window.__OFC_PENDING_UPLOAD_REQUEST__ = null;
        window.postMessage({
          channel: CHANNEL,
          type: "OFC_UPLOAD_INPUT_FILLED",
          requestId,
          payload: { ok: false, error: error instanceof Error ? error.message : String(error) }
        }, location.origin);
        return;
      }
    }
    return originalClick.apply(this, args);
  };
})();
