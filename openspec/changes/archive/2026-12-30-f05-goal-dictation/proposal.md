# Proposal

Roadmap item **F05 `goal-dictation` (new)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

A goal is the longest text the owner writes for the factory, and saying it is easier than typing it. The goal's fourth
point is "Allow whisper based dictation in the goal text area".

## What Changes

- The goal's text area gets a button "Dictate", when adding and when editing a goal project. Press it to record and again
  to stop; what was said is inserted at the cursor. The spoken language is detected.
- Whisper runs on the factory's machine. No audio leaves it, no API key is needed, and the recording is deleted afterwards.
- Whisper is optional: without it, the button says what is missing, and the README how to install it.
- Where the browser gives no microphone, as at `http://<hostname>:4545` on the LAN, the button says why and how to open
  the dashboard instead.
- A recording needs the access token, ends by itself after 3 minutes, and has a size limit of its own (16 MB). Other
  requests keep theirs (64 KB).

Unchanged: everything else in the form, and a goal can still be typed.

## Capabilities

### New Capabilities

- `goal-dictation`: turning speech into text at the goal's text area.

### Modified Capabilities

- `project-configuration`: "Access token for configuration" also names dictation.

## Impact

- New: `src/dictation.ts` with `src/dictation.test.ts`.
- `src/ui.ts` (two requests at `/api/dictation`), `ui/index.html`, `README.md`.
- On the factory's machine, only for dictation: `ffmpeg`, `whisper-cli` of whisper.cpp, and two model files (550 MB) in
  `work/whisper/`. No new npm dependency.
- A transcription takes about 1 GB of memory and up to 8 threads while it runs.
