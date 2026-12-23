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
    assetName: "akari.jpeg",
    url: "https://your-alurstudio-host/reference-sheet"
  }
]
```

The URL is retained as reference metadata; this phase does not upload remote files into Flow. The matching asset must already exist in the current Flow project's Ingredients library. If no exact title matches, automation stops instead of selecting a different image.

## Manual smoke test

1. Reload OUR FLOW CONNECTOR at `chrome://extensions`.
2. Refresh the Google Flow tab.
3. Queue a shot from AlurStudio using the existing bridge.
4. In the Flow DevTools Console, register the result listener:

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
