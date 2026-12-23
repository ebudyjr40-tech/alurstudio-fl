// Google Flow page adapter — visible UI diagnostics + shot composer automation.
// Uses visible Google Flow UI controls. Starts generation by sending Enter after verification.

(() => {
  if (window.__OFC_FLOW_ADAPTER_READY__) return;
  window.__OFC_FLOW_ADAPTER_READY__ = true;

  const CHANNEL = "OUR_FLOW_CONNECTOR";
  let applyingShot = false;

  const isVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity || 1) > 0;
  };

  const cleanLabel = (value) => String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);

  const safeImageLocation = (raw) => {
    try {
      const url = new URL(raw, location.href);
      return { origin: url.origin, path: url.pathname.slice(0, 180) };
    } catch {
      return null;
    }
  };

  const postResult = (type, payload, requestId = null) => {
    window.postMessage({
      channel: CHANNEL,
      type,
      requestId,
      payload
    }, location.origin);
  };

  const waitFor = async (predicate, label, timeoutMs = 5000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const value = predicate();
      if (value) return value;
      await new Promise(resolve => window.setTimeout(resolve, 120));
    }
    throw new Error(label);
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
      channel: CHANNEL,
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

  const requestPendingShot = () => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: "OFC_GET_PENDING_SHOT" }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.ok || !response.shot) {
        reject(new Error(response?.error || "Tidak ada paket shot yang menunggu."));
        return;
      }
      resolve(response.shot);
    });
  });

  const referenceCandidates = (ref) => {
    const values = [
      ref?.assetName,
      ref?.displayName,
      ref?.name,
      ref?.slotId,
      ...(Array.isArray(ref?.aliases) ? ref.aliases : [])
    ];
    if (typeof ref?.url === "string") {
      try {
        const path = new URL(ref.url, location.href).pathname;
        const last = path.split("/").filter(Boolean).pop();
        if (last) values.push(decodeURIComponent(last));
      } catch {}
    }
    return [...new Set(values.map(value => String(value || "").trim()).filter(Boolean))];
  };

  const normalizeAssetLabel = (value) => String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/\\.[a-z0-9]{2,5}$/i, "")
    .replace(/[^\\p{L}\\p{N}]+/gu, " ")
    .trim();

  const findIngredientsButton = () => {
    return [...document.querySelectorAll("button")]
      .filter(isVisible)
      .find(button => {
        const label = button.getAttribute("aria-label") || "";
        return label.includes("Tambahkan bahan") ||
          label.includes("Add ingredients") ||
          label.includes("Add to prompt");
      });
  };

  const openIngredientsMenu = async () => {
    const existingMenu = [...document.querySelectorAll(".cdk-overlay-container .asset-title")]
      .some(isVisible);
    if (existingMenu) return;

    const button = await waitFor(
      findIngredientsButton,
      "Tombol Ingredients tidak ditemukan pada halaman Flow.",
      5000
    );
    button.click();

    await waitFor(
      () => [...document.querySelectorAll(".cdk-overlay-container .asset-title")].some(isVisible),
      "Menu Ingredients tidak terbuka atau daftar gambar belum muncul.",
      5000
    );
  };

  const findReferenceTitle = (ref) => {
    const candidates = referenceCandidates(ref);
    return [...document.querySelectorAll(".cdk-overlay-container .asset-title")]
      .filter(isVisible)
      .find(el => {
        const normalizedTitle = normalizeAssetLabel(el.textContent);
        return candidates.some(candidate => {
          const normalizedCandidate = normalizeAssetLabel(candidate);
          return normalizedCandidate &&
            (normalizedTitle === normalizedCandidate ||
             normalizedTitle.startsWith(normalizedCandidate + " ") ||
             normalizedCandidate.startsWith(normalizedTitle + " "));
        });
      }) || null;
  };

  const uploadReference = async (ref) => {
    if (!ref?.dataUrl || !/^data:image\\/[a-z0-9.+-]+;base64,/i.test(ref.dataUrl)) {
      throw new Error(`Data gambar Character Sheet ${ref?.displayName || ref?.name || ""} tidak tersedia. Kirim ulang Shot dari AlurStudio.`);
    }

    const filename = ref.assetName || `${ref.slotId || "character"}-reference.png`;
    const uploadButton = await waitFor(() => [...document.querySelectorAll("button")]
      .filter(isVisible)
      .find(button => cleanLabel(button.innerText) === "Upload media" ||
        cleanLabel(button.getAttribute("aria-label")) === "Upload media") || null,
      "Tombol Upload media tidak ditemukan di Google Flow.", 8000);

    const requestId = `ofc-upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ack = new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error(`Flow tidak menerima file ${filename}. Dialog file tidak dibuka otomatis atau hook upload tidak aktif.`));
      }, 10000);
      const onMessage = (event) => {
        if (event.source !== window || event.origin !== location.origin) return;
        const data = event.data;
        if (data?.channel !== CHANNEL || data?.type !== "OFC_UPLOAD_INPUT_FILLED" ||
            data?.requestId !== requestId) return;
        window.clearTimeout(timeout);
        window.removeEventListener("message", onMessage);
        if (!data.payload?.ok) reject(new Error(data.payload?.error || `Gagal memasukkan ${filename} ke input Flow.`));
        else resolve(data.payload);
      };
      window.addEventListener("message", onMessage);
    });

    window.postMessage({
      channel: CHANNEL,
      type: "OFC_PREPARE_UPLOAD",
      requestId,
      payload: {
        files: [{
          name: filename,
          mimeType: ref.mimeType || "image/png",
          dataUrl: ref.dataUrl
        }]
      }
    }, location.origin);

    uploadButton.click();
    const result = await ack;
    console.info("[OUR FLOW CONNECTOR] File diserahkan ke input upload Flow:", result.files);

    // Reopen the Ingredients menu after the upload event; wait for Flow to index the asset.
    await waitFor(async () => true, "Upload event belum selesai.", 100);
  };

  const ensureReferenceUploaded = async (ref) => {
    await openIngredientsMenu();
    if (findReferenceTitle(ref)) return { uploaded: false, alreadyExists: true };

    const ingredientsButton = findIngredientsButton();
    if (ingredientsButton) ingredientsButton.click();

    await uploadReference(ref);
    await openIngredientsMenu();

    await waitFor(
      () => findReferenceTitle(ref),
      `Character Sheet ${ref.displayName || ref.name || ref.assetName} belum muncul setelah upload. Tunggu upload Flow selesai lalu coba lagi.`,
      30000
    );
    return { uploaded: true, alreadyExists: false };
  };

  const attachReference = async (ref) => {
    const candidates = referenceCandidates(ref);
    if (!candidates.length) {
      throw new Error("Referensi tidak memiliki assetName, name, atau nama file URL.");
    }

    await openIngredientsMenu();

    const title = await waitFor(
      () => findReferenceTitle(ref),
      `Character sheet tidak ditemukan di Ingredients. Nama yang dicari: ${candidates.join(" / ")}`,
      4500
    );

    const card = title.closest("button.asset-item");
    if (!card) throw new Error(`Kartu ${title.textContent.trim()} bukan tombol asset yang dapat dipilih.`);

    const image = card.querySelector("img.asset-thumbnail-image");
    const imageSrc = image?.currentSrc || image?.src || "";
    if (!imageSrc) throw new Error(`Thumbnail asset ${title.textContent.trim()} tidak memiliki sumber gambar.`);

    const getAttachedImages = () => [...document.querySelectorAll('img[alt="Gambar bahan"]')]
      .filter(isVisible);

    const sameImage = (img) => {
      const attachedLocation = safeImageLocation(img.currentSrc || img.src);
      const cardLocation = safeImageLocation(imageSrc);
      return Boolean(attachedLocation && cardLocation &&
        attachedLocation.origin === cardLocation.origin &&
        attachedLocation.path === cardLocation.path);
    };

    const attachedBefore = getAttachedImages();
    if (attachedBefore.some(sameImage)) {
      return { name: title.textContent.trim(), alreadyAttached: true };
    }

    card.click();

    const addButton = await waitFor(() => {
      return [...document.querySelectorAll(".cdk-overlay-container button")]
        .filter(isVisible)
        .find(button => button.innerText.trim() === "Tambahkan ke perintah" ||
          button.innerText.trim() === "Add to prompt") || null;
    }, "Tombol Tambahkan ke perintah tidak muncul setelah memilih character sheet.", 4000);

    const countBeforeAdd = getAttachedImages().length;
    addButton.click();

    await waitFor(() => {
      const attachedNow = getAttachedImages();
      return attachedNow.some(sameImage) || attachedNow.length > countBeforeAdd;
    }, `Thumbnail ${title.textContent.trim()} belum terlihat di kotak prompt.`, 5000);

    return { name: title.textContent.trim(), alreadyAttached: false };
  };

  const findPromptEditor = () => {
    return [...document.querySelectorAll('[role="textbox"][contenteditable="true"], [contenteditable="true"][role="textbox"]')]
      .filter(isVisible)
      .find(el => el.getAttribute("aria-label")?.includes("Apa yang ingin Anda buat") ||
        el.getAttribute("data-placeholder") ||
        el.classList.contains("ProseMirror")) || null;
  };

  const fillPrompt = async (prompt) => {
    const editor = await waitFor(
      findPromptEditor,
      "Editor prompt Google Flow tidak ditemukan.",
      5000
    );

    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);

    const inserted = document.execCommand("insertText", false, prompt);
    if (!inserted || editor.innerText.trim() !== prompt.trim()) {
      throw new Error("Teks prompt tidak berhasil dimasukkan dengan aman ke editor Flow.");
    }

    return editor.innerText.trim();
  };

  const applyShot = async (shot) => {
    if (!shot || typeof shot.prompt !== "string" || !shot.prompt.trim()) {
      throw new Error("Paket shot tidak memiliki prompt.");
    }

    const attached = [];
    const refs = Array.isArray(shot.references) ? shot.references.slice(0, 8) : [];

    for (const ref of refs) {
      await ensureReferenceUploaded(ref);
      attached.push(await attachReference(ref));
    }

    const promptText = await fillPrompt(shot.prompt);
    if (promptText !== shot.prompt.trim()) {
      throw new Error("Verifikasi prompt gagal; Enter tidak dikirim.");
    }
    if (attached.length !== refs.length) {
      throw new Error("Tidak semua Character Sheet berhasil dipasang; Enter tidak dikirim.");
    }

    const editor = findPromptEditor();
    if (!editor || editor.innerText.trim() !== shot.prompt.trim()) {
      throw new Error("Editor prompt berubah sebelum Enter; proses generate dibatalkan.");
    }

    // Send Enter to the visible prompt editor only after prompt and all references are verified.
    editor.focus();
    const enterInit = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    editor.dispatchEvent(new KeyboardEvent("keydown", enterInit));
    editor.dispatchEvent(new KeyboardEvent("keypress", enterInit));
    editor.dispatchEvent(new KeyboardEvent("keyup", enterInit));

    return {
      ok: true,
      jobId: shot.jobId,
      sceneId: shot.sceneId,
      shotId: shot.shotId,
      referenceCount: attached.length,
      references: attached,
      promptFilled: true,
      generatePressed: true,
      generateMethod: "Enter"
    };
  };

  const applyPendingShot = async (requestId) => {
    if (applyingShot) {
      postResult("SHOT_APPLY_RESULT", {
        ok: false,
        error: "Proses pemasangan shot lain masih berjalan."
      }, requestId);
      return;
    }

    applyingShot = true;
    postResult("SHOT_APPLY_STATUS", { stage: "fetching", message: "Mengambil paket shot dari AlurStudio." }, requestId);

    try {
      const shot = await requestPendingShot();
      postResult("SHOT_APPLY_STATUS", {
        stage: "applying",
        jobId: shot.jobId,
        sceneId: shot.sceneId,
        shotId: shot.shotId
      }, requestId);

      const result = await applyShot(shot);
      postResult("SHOT_APPLY_RESULT", result, requestId);
      if (result.ok) {
        chrome.runtime.sendMessage({ type: "OFC_CLEAR_PENDING_SHOT" }, () => {
          if (chrome.runtime.lastError) {
            console.warn("[OUR FLOW CONNECTOR] Paket selesai dipasang, tetapi antrean belum dapat dibersihkan:", chrome.runtime.lastError.message);
          }
        });
      }
    } catch (error) {
      postResult("SHOT_APPLY_RESULT", {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        generatePressed: false
      }, requestId);
    } finally {
      applyingShot = false;
    }
  };

  const clearPendingShot = () => {
    chrome.runtime.sendMessage({ type: "OFC_CLEAR_PENDING_SHOT" }, (response) => {
      postResult("PENDING_SHOT_CLEARED",
        response ?? { ok: false, error: chrome.runtime.lastError?.message });
    });
  };

  window.__OFC_SCAN_FLOW_UI__ = scan;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "OFC_APPLY_QUEUED_SHOT") return;
    if (applyingShot) {
      sendResponse({ accepted: false, error: "Proses pemasangan shot lain masih berjalan." });
      return;
    }
    sendResponse({ accepted: true });
    void applyPendingShot(message.requestId ?? null);
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL) return;
    if (data.type === "OFC_SCAN_REQUEST") scan();
    if (data.type === "OFC_APPLY_PENDING_SHOT") applyPendingShot(data.requestId ?? null);
    if (data.type === "OFC_CLEAR_PENDING_SHOT") clearPendingShot();
  });

  chrome.runtime.sendMessage({ type: "OFC_FLOW_STATUS" }, (response) => {
    postResult("FLOW_PAGE_READY", response ?? {
      ok: false,
      error: chrome.runtime.lastError?.message
    });
  });

  window.setTimeout(scan, 1800);
})();
