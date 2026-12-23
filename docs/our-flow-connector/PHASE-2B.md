# OUR FLOW CONNECTOR — Phase 2B: Shot Queue Bridge

Branch: `feature/our-flow-connector`

## What this phase implements

- AlurStudio's local content script accepts a `QUEUE_SHOT` message and forwards it to the extension service worker.
- The service worker validates the required shot identifiers, prompt, and up to four HTTP(S) reference URLs, then stores one pending shot in `chrome.storage.local`.
- The Google Flow content script can request the pending shot and receives it through a same-window `PENDING_SHOT_RESULT` message.
- A clear command removes the pending shot.
- Flow connection status recognizes both `flow.google.com` and the legacy `labs.google` host.

## Shot packet contract

```js
{
  jobId: "unique-job-id",
  sceneId: "scene_01",
  shotId: "primary", // or the exact extra_images[].id
  prompt: "Complete prompt for this exact shot",
  references: [
    { name: "Akari Mizuno", url: "https://.../akari-sheet.png" }
  ]
}
```

The service worker limits the prompt to 12,000 characters and references to four entries. It rejects missing identifiers, empty prompts, malformed URLs, and non-HTTP(S) URLs.

## Manual bridge smoke test

1. Reload OUR FLOW CONNECTOR in `chrome://extensions`.
2. Reload the AlurStudio tab.
3. In the AlurStudio DevTools console, queue a harmless test packet:

```js
window.postMessage({
  channel: "OUR_FLOW_CONNECTOR",
  type: "QUEUE_SHOT",
  requestId: "ofc-smoke-001",
  payload: {
    jobId: "ofc-smoke-001",
    sceneId: "scene_test",
    shotId: "primary",
    prompt: "Bridge smoke test only. Do not generate this prompt.",
    references: []
  }
}, location.origin);
```

4. Listen for the `SHOT_QUEUED` response in the AlurStudio console. It should report `ok: true`.
5. Open Google Flow and run:

```js
window.addEventListener("message", (event) => {
  if (event.source === window &&
      event.data?.channel === "OUR_FLOW_CONNECTOR" &&
      event.data?.type === "PENDING_SHOT_RESULT") {
    console.log("Pending shot:", event.data.payload);
  }
});
window.postMessage({
  channel: "OUR_FLOW_CONNECTOR",
  type: "OFC_GET_PENDING_SHOT"
}, location.origin);
```

6. Confirm the returned packet contains the same `jobId`, `sceneId`, `shotId`, and prompt. This is only a data-bridge test; it must not start generation.

To clear the queued packet from the Flow tab:

```js
window.postMessage({
  channel: "OUR_FLOW_CONNECTOR",
  type: "OFC_CLEAR_PENDING_SHOT"
}, location.origin);
```

## Not implemented yet

- AlurStudio UI action that builds a real packet from the selected scene and shot.
- Per-shot reference resolution and reference image transfer to Flow.
- Visible Flow composer automation (attach ingredients, fill prompt, submit).
- Detecting the completed result and importing it into the exact AlurStudio shot slot.

No generation is triggered by this phase. No private Google endpoints, cookies, tokens, or hidden APIs are used.
