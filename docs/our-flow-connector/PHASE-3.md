# OUR FLOW CONNECTOR — Phase 3: Visible Composer Automation

Branch: `feature/our-flow-connector`

## What this phase adds

- An explicit `OFC_APPLY_PENDING_SHOT` command from the Flow page console/page world.
- Retrieves the queued packet from the extension service worker.
- Finds up to four existing Flow Ingredients assets by exact visible title.
- Uses the visible Ingredients UI: select the matching asset, then click `Tambahkan ke perintah`.
- Fills the visible ProseMirror prompt editor using an editor input command.
- Verifies that each selected reference thumbnail is visible in the prompt and that the prompt text matches.
- Reports `SHOT_APPLY_RESULT` without pressing Generate.

## Reference contract

Each reference should include a Flow library asset title in `assetName`. `name` is retained as a fallback exact title. Example:

```js
references: [
  {
    name: "Akari Mizuno",
    assetName: "akari.jpeg"
  }
]
```

The URL is optional metadata; this phase does not upload remote files into Flow. The matching asset must already exist in the current Flow project's Ingredients library. If no exact title matches, automation stops instead of selecting a different image.

## Manual smoke test

1. Reload OUR FLOW CONNECTOR at `chrome://extensions`.
2. Refresh the Google Flow tab.
3. In the AlurStudio DevTools Console, register a queue-result listener and queue a harmless test packet:

```js
window.addEventListener("message", (event) => {
  if (event.source === window &&
      event.data?.channel === "OUR_FLOW_CONNECTOR" &&
      event.data?.type === "SHOT_QUEUED") {
    console.log("[OFC QUEUE]", event.data.payload);
  }
});
window.postMessage({
  channel: "OUR_FLOW_CONNECTOR",
  type: "QUEUE_SHOT",
  requestId: "ofc-apply-smoke-001",
  payload: {
    jobId: "ofc-apply-smoke-001",
    sceneId: "scene_test",
    shotId: "primary",
    prompt: "Integration smoke test only. Preserve the attached Akari character sheet exactly. Do not generate yet.",
    references: [{ name: "Akari Mizuno", assetName: "akari.jpeg" }]
  }
}, location.origin);
```

4. Confirm `SHOT_QUEUED` reports `ok: true`. Then switch to the Flow tab and register the result listener:

```js
window.addEventListener("message", (event) => {
  if (event.source !== window ||
      event.data?.channel !== "OUR_FLOW_CONNECTOR") return;
  if (event.data.type === "SHOT_APPLY_STATUS" ||
      event.data.type === "SHOT_APPLY_RESULT") {
    console.log("[OFC APPLY]", event.data.type, event.data.payload);
  }
});
```

5. Request application of the pending packet:

```js
window.postMessage({
  channel: "OUR_FLOW_CONNECTOR",
  type: "OFC_APPLY_PENDING_SHOT",
  requestId: "ofc-apply-smoke-001"
}, location.origin);
```

6. Confirm that the intended character thumbnail and exact prompt text are visible in the composer. Do not press Generate during this smoke test.

## Safety and current limitations

- Uses visible DOM controls in the active Flow tab; no private Google APIs, cookies, tokens, or hidden endpoints.
- Does not press Generate.
- Does not upload an image from the AlurStudio URL; the matching asset must already be present in the Flow Ingredients library.
- Exact asset-title matching is intentional to prevent attaching the wrong character.
- This phase does not yet add an AlurStudio UI button or detect/download/import generated results.


## Manual acceptance test — user confirmed

On 2026-12-24, the user confirmed the Phase 3 result in the active Google Flow project:

- The selected character reference thumbnail appeared in the prompt composer.
- The requested prompt text appeared in the prompt editor.
- The composer was ready for the user to submit manually.
- The connector did not press Generate.

This confirms the visible-composer handoff for the tested reference and prompt. It does not yet validate generated-result capture or return to AlurStudio; those are Phase 4 work.

## AlurStudio one-click handoff update

- Added a per-shot **Kirim ke Flow** button in the AlurStudio Google Flow panel.
- The button builds the current shot prompt with the existing Lock DNA prompt builder and resolves the scene's character references from `CharacterMeta.reference_sheet_url`.
- The extension service worker queues the shot and forwards an apply command to the single open Google Flow tab.
- The Flow adapter attaches exact-title matching Ingredients assets and fills the visible prompt editor. It never presses Generate.
- The pending packet is cleared after successful composer application.
- If no Flow tab is open, the packet remains queued and AlurStudio reports that the user should open/refresh Flow and retry. If multiple Flow tabs are open, the connector asks the user to leave one Flow tab open.
- This handoff assumes each character's `reference_sheet_url` filename exactly matches an asset title already present in the current Flow project's Ingredients library. The extension does not upload character-sheet files to Flow.
- This update does not implement automatic generated-image capture/return; Phase 4 still requires that work and a real acceptance test.

## Phase 3 acceptance boundary

Accepted: queue packet, retrieve pending shot, attach the tested existing Ingredients asset, and fill the prompt composer.

Not yet accepted: generated image detection, image transfer, AlurStudio upload, and exact target-slot update.
