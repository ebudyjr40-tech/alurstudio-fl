# OUR FLOW CONNECTOR — Phase 2A (UI diagnostics)

## Status
The user has supplied visual references for:
- `flow.png` — Flow landing/generation interface.
- `flow-results.png` — generated-results gallery.
- `flow-detail.png` — generated-image detail view.

These screenshots establish the visible workflow, but they do not establish DOM selectors or the exact downloadable asset behavior.

## Delivered in Phase 2A
- `extension/flow-adapter.js` now captures a safe snapshot of visible controls and substantial visible images.
- The scan reports semantic metadata (tag, role, accessible label, placeholder, disabled state, test ID) and image dimensions/alt text.
- It does not read prompt field values, editable text, cookies, local storage, authentication tokens, or signed URL query parameters.
- It does not click controls, submit prompts, or download assets.
- A manual scan is available in the Flow page console as `window.__OFC_SCAN_FLOW_UI__()`.

## How to run diagnostics
1. Reload OUR FLOW CONNECTOR at `chrome://extensions`.
2. Reload the Google Flow tab.
3. Open DevTools → Console.
4. Find the `[OUR FLOW CONNECTOR] UI diagnostics` group.
5. To scan again after opening a project or image detail, run:
   `window.__OFC_SCAN_FLOW_UI__()`
6. Copy the resulting `controls` and `images` tables or the safe snapshot object.

The scan deliberately omits field values and URL query strings. Do not paste account details or private content into public repository files.

## Next implementation gate — Phase 2B
Before generation automation is enabled, validate the live DOM for:
- Prompt editor and its accessible label/role.
- Image mode/model selection controls.
- Generate action and its enabled/busy states.
- Result card identity and transition from queued/running to completed.
- Detail view's official download action and the resulting image bytes.

Then implement one explicitly user-triggered job at a time, keyed by a generated `jobId`, `scene_id`, and `shot_id`. Do not associate results by gallery order or filename alone.

## Import contract
Reuse AlurStudio's existing image upload flow:
- `uploadSceneImage(sceneId, dataUrl)`
- Update the matching primary image or `extra_images[]` slot using the exact `scene_id` and `shot_id`.
- Preserve existing image backup behavior.
- Do not add a parallel project persistence format.

## Safety and reliability
- Use only the visible, authenticated Google Flow UI.
- Do not read Google cookies, local/session storage, auth tokens, or private endpoints.
- Do not guess selectors from screenshots alone.
- Do not auto-run a generation merely because the page loads.
- Add duplicate protection, explicit cancellation, retry/recovery, and tab-reload handling before enabling batch use.
- All work stays on `feature/our-flow-connector`; never modify `main`.
