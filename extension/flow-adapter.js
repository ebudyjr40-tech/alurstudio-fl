// Google Flow page adapter — Phase 2A diagnostics.
// This file observes the visible UI only. It does not click, type, download,
// inspect prompt values, read cookies/storage, or call private endpoints.

(() => {
  if (window.__OFC_FLOW_ADAPTER_READY__) return;
  window.__OFC_FLOW_ADAPTER_READY__ = true;

  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity || 1) > 0;
  };

  const cleanLabel = (value) => String(value || "")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, 100);

  const safeImageLocation = (raw) => {
    try {
      const url = new URL(raw, location.href);
      // Never expose query strings or fragments; Flow asset URLs can be signed.
      return { origin: url.origin, path: url.pathname.slice(0, 180) };
    } catch {
      return null;
    }
  };

  const scan = () => {
    const selectors = [
      "button", '[role="button"]', "input", "textarea",
      '[role="textbox"]', '[contenteditable="true"]'
    ].join(",");

    const controls = [...document.querySelectorAll(selectors)]
      .filter(isVisible)
      .map((el, index) => ({
        index,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role"),
        label: cleanLabel(
          el.getAttribute("aria-label") ||
          el.getAttribute("title") ||
          el.innerText
        ),
        placeholder: cleanLabel(el.getAttribute("placeholder")),
        contenteditable: el.getAttribute("contenteditable") === "true",
        // Deliberately do not read input.value or editable text.
        disabled: Boolean(el.disabled),
        testId: cleanLabel(el.getAttribute("data-testid"))
      }));

    const images = [...document.querySelectorAll("img")]
      .filter(isVisible)
      .map((img, index) => ({
        index,
        alt: cleanLabel(img.getAttribute("alt")),
        width: Math.round(img.getBoundingClientRect().width),
        height: Math.round(img.getBoundingClientRect().height),
        source: safeImageLocation(img.currentSrc || img.src)
      }))
      .filter((img) => img.width >= 80 && img.height >= 80)
      .slice(0, 40);

    const snapshot = {
      channel: "OUR_FLOW_CONNECTOR",
      type: "FLOW_UI_DIAGNOSTICS",
      page: location.origin + location.pathname,
      capturedAt: new Date().toISOString(),
      controls,
      images
    };

    console.group("[OUR FLOW CONNECTOR] UI diagnostics");
    console.info("Page:", snapshot.page);
    console.table(controls);
    console.table(images);
    console.info("Snapshot (safe metadata only):", snapshot);
    console.groupEnd();

    window.postMessage(snapshot, location.origin);
    return snapshot;
  };

  window.__OFC_SCAN_FLOW_UI__ = scan;

  // DevTools page context cannot directly call globals from an isolated
  // content-script world. Accept a same-window message as a safe scan trigger.
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== "OUR_FLOW_CONNECTOR" || data.type !== "OFC_SCAN_REQUEST") return;
    scan();
  });

  chrome.runtime.sendMessage({ type: "OFC_FLOW_STATUS" }, (response) => {
    window.postMessage({
      channel: "OUR_FLOW_CONNECTOR",
      type: "FLOW_PAGE_READY",
      payload: response ?? {
        ok: false,
        error: chrome.runtime.lastError?.message
      }
    }, window.location.origin);
  });

  // One initial scan after the application has rendered.
  window.setTimeout(scan, 1800);
})();
