# OUR FLOW CONNECTOR — Phase 1

## Objective
Create a reversible, isolated Chrome Extension (Manifest V3) scaffold for AlurStudio. The extension must not alter the existing image-generation providers or project persistence.

## Existing AlurStudio integration points
- A scene is identified by `scene_id`.
- A primary image is stored on `StoryScene.image_url` / `image_file`.
- Additional shots are stored in `StoryScene.extra_images[]`, each with its own `id`.
- `uploadSceneImage(sceneId, dataUrl)` posts to `/api/assets/upload-image` and returns `imageUrl` and `filename`.
- Existing UI upload logic in `GoogleFlowStep.tsx` updates the matching primary or extra-image slot and stores a browser backup.

## Phase 1 delivered
- `extension/manifest.json`: MV3 manifest and least-privilege initial host scope.
- `extension/service-worker.js`: connector ping, Flow tab status, and explicit open-Flow action.
- `extension/app-bridge.js`: restricted same-window handshake for local AlurStudio origins.
- `extension/flow-adapter.js`: Flow-page readiness signal only; no guessed selectors.

## Security and compatibility rules
1. Do not scrape cookies, local storage, authentication tokens, or private endpoints.
2. Use the visible Google Flow page and user-authenticated browser session.
3. Do not assume undocumented Google Flow APIs exist.
4. Do not inject arbitrary code from the app page into the extension.
5. Keep generated images associated by an explicit job ID, `scene_id`, and `shot_id`; never rely only on download order or filename.
6. Do not write into `main`; all work belongs on `feature/our-flow-connector`.
7. Do not modify existing project data structures until a complete round-trip test is defined.

## Phase 2 — required before generation automation
- Inspect the currently rendered Google Flow UI and verify the prompt input, submit action, result container, and image asset URL behavior.
- Add selectors only after confirming them against the live UI.
- Add a single-job state machine: queued → running → completed/failed.
- Require an explicit user-triggered test for one scene/shot.
- Transfer the resulting image bytes into AlurStudio using the existing upload contract, then update the exact scene/shot slot.
- Verify duplicate protection, retry behavior, and recovery after either tab reloads.

## Manual installation for the scaffold
1. Download this repository branch as ZIP or clone it.
2. Open `chrome://extensions` in desktop Chrome.
3. Enable Developer mode.
4. Choose **Load unpacked** and select the `extension` folder.
5. Open AlurStudio on `http://localhost` or `http://127.0.0.1`, then open Google Flow.
6. This phase only verifies the handshake. It does not yet submit prompts or import images.

## Android
Chrome on Android does not load desktop Chrome extensions. The AlurStudio web app remains usable on Android, while extension-controlled Flow automation is a Windows/desktop Chrome capability.
