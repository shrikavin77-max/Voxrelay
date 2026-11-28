# Sanjeevani-108 repair notes

## Changes made

- Fixed the hospital voice-reply path so it captures a hospital directive and sends it as a hospital reply. It no longer enters the paramedic clinical-update/read-back flow.
- Fixed same-tab split-view messaging: hospital replies now update the local paramedic banner and spoken feedback immediately, while still broadcasting to other same-origin tabs.
- Fixed duplicate paramedic transcript processing when push-to-talk is stopped. The speech-recognition `onFinalResult` callback is now the single parsing path.
- Changed pre-send read-back labels from `CONFIRMED` to `STATED • REVIEW`. A value is not described as confirmed before the paramedic reviews and confirms the report.
- Removed fabricated default acknowledgement timing and the unsupported 30-second performance-target claim.
- Replaced the fixed `18 Handover Packets` figure with the actual count of synthetic demo cases currently loaded.
- Removed external Google Fonts loading so the visual prototype does not need that font request to render.
- Corrected claims about local sync, audit logging, and verification. The app now describes these as local demo capabilities rather than secure, immutable, or latency-guaranteed infrastructure.
- Reworked the in-app verification runner: parser checks can pass automatically; workflow and architecture checks are explicitly marked `MANUAL` instead of being falsely reported as verified.
- Documented prototype limitations, including limited transliterated-language parser coverage, browser speech support, and same-origin local synchronization.

## Verification performed

- `node --experimental-strip-types test-acceptance.mjs` — **28/28 parser assertions passed**.
- A full production build and Oxlint run could not be completed in this Linux inspection environment because the uploaded `node_modules` contained Windows-specific native optional dependencies. Reinstall dependencies on the development machine with `npm install` before running `npm run build` and `npm run lint`.

## Before presenting

1. Run `npm install`, `npm run build`, and `npm run test:parser` on the Windows development machine.
2. Open two same-origin browser tabs and manually verify report delivery, acknowledgement, hospital reply, and offline queue/reconnect behavior.
3. Test actual microphone permissions and the chosen browser's speech recognition support. Keep the typed transcript demo available as a fallback.
4. Use synthetic data only. Do not connect this prototype to real patient or hospital systems.
