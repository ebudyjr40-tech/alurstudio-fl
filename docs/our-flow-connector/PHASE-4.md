# OUR FLOW CONNECTOR — Phase 4: Generated Result Return

Branch: `feature/our-flow-connector`

## Goal

Return a user-generated Google Flow image to the exact AlurStudio scene and shot that initiated the request.

## Safety and interaction boundaries

- The user manually presses Google Flow's Generate/Submit control.
- The connector must never press Generate.
- Interact only with visible Google Flow result controls and visible result media.
- Do not use private/undocumented Google APIs, cookies, auth tokens, or hidden endpoints.
- Use the user's visible Google Flow Copy action and the existing AlurStudio clipboard paste flow as the primary transfer path. Do not use hidden APIs, result URLs, or download interception.
- Preserve the originating `jobId`, `sceneId`, and `shotId` throughout the return path.
- Do not overwrite a different scene/shot if the target no longer exists. Report a clear error instead.

## Existing AlurStudio integration points

- `uploadSceneImage(sceneId, dataUrl)` uploads an image through the app's existing `/api/assets/upload-image` helper.
- `GoogleFlowStep.tsx` already has `handleUploadToActiveSlot(scene, shotIndex, files)`, which uploads a File and updates the primary slot or the matching `extra_images` entry.
- The existing clipboard-paste workflow also targets an armed scene/shot. Phase 4 should reuse the existing upload/update contract rather than create a parallel asset endpoint.

## Proposed stages

1. **Live UI reconnaissance** — after the user manually generates one test image, inspect visible controls, result cards, image elements, and their accessible labels. Record only safe DOM metadata. Determine whether Flow exposes a visible Download or Copy image action and whether the result can be read from the rendered page without private APIs.
2. **Result identification** — correlate the completed result with the pending shot packet. Do not assume the newest visible image belongs to the queued job if multiple results are present.
3. **Transfer design** — choose the least fragile visible-UI route based on the actual inspection: visible Download action, visible Copy image action, or another documented user-visible control. Avoid hidden endpoints.
4. **App handoff** — pass the image bytes plus `jobId`, `sceneId`, and `shotId` to the AlurStudio content script. Convert the target `shotId` to the current shot index only after verifying that the scene and shot still exist.
5. **Reuse upload logic** — call the existing `handleUploadToActiveSlot` path (or a small wrapper around it) so image upload, backup, and project state updates remain consistent with AlurStudio.
6. **Acceptance test** — generate one image manually, return it, and verify that it appears in the exact originating shot. Then test a non-primary `extra_images` shot. Test duplicate delivery and missing-target handling.

## Current status

- Live Google Flow result page inspected. The visible result detail UI exposes `Download media`; the user confirmed that Google Flow's visible Copy action is available and prefers Copy → Paste.
- Existing AlurStudio clipboard paste path has been tested for the paste button and keyboard Ctrl+V, including stale-clipboard protection and scene switching.
- Commit `f447dad` hardened keyboard paste against stale clipboard data.
- Commit `c1ae26f` binds paste to the exact armed scene ID and shot ID, re-resolves the current shot index immediately before upload, and rejects missing targets rather than falling back to another shot.
- The full Google Flow → AlurStudio round trip still requires a user acceptance test after the latest commit. Do not mark Phase 4 complete until that test passes.
