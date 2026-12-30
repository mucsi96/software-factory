# Design

## Context

- `src/ui.ts` answers with text, asks for the token with `refusal`, and reads bodies of at most 64 KB in `readValues`.
- `runWithin` in `src/sh.ts` runs a command with a time limit without blocking, and never rejects.
- `change` in `ui/index.html` sends a request with the token, asks for it when needed, and sends again.
- The page's rules that need no page are in script elements that `src/ui.test.ts` runs (`scriptOf`).
- The fields of the form are written as HTML again when the workflow changes.

Tried on the factory's machine (i7-13700T, on the processor only, other work running) with whisper.cpp v1.9.6:

| Tried | Result |
|---|---|
| `large-v3-turbo-q5_0`, 8 threads, 11 s of speech | right text after 20 to 27 s, 0.8 GB of memory |
| the same, 3 minutes of speech | 99 s |
| the same with 16 threads | not faster |
| `small-q5_1`, 11 s of speech | 7 s |
| 5 s of silence, without voice detection | the text `you`; for quiet noise, `.` |
| the same with voice detection (`--vad`, silero) | no text, after 0.3 s |
| Chromium's recording (WebM, Opus, 32 kbit/s) through `ffmpeg` | right text; 11 s are 43 KB |
| MP4 through a pipe into `ffmpeg` | broken, but exit code 0; from a file it works |
| the page at the machine's LAN address | `navigator.mediaDevices` doesn't exist |
| a text area that was never clicked | its cursor is at the start |

## Goals / Non-Goals

**Goals:** a dictation can't lose or change text in the form, and nobody speaks for minutes before learning that it can't work.

**Non-Goals:** text while speaking; dictating other fields; choosing the language or the model; HTTPS for the dashboard;
installing Whisper by the factory; keeping a recording to try again.

## Decisions

1. **whisper.cpp's `whisper-cli`, started per recording.** One program without a runtime of its own, and no
   memory in use between dictations. Loading the model is a small part of the time (0.3 s for silence).
   *Alternatives:* `openai-whisper` or `faster-whisper` need a Python environment; `whisper-server` has to be kept running.

2. **The model `large-v3-turbo-q5_0`.** Its accuracy in languages other than English is worth the seconds: a wrong goal
   costs the owner more time than the wait. `small-q5_1` was about three times as fast, but
   smaller models are known to be weaker there; that wasn't compared here.

3. **Voice detection with `ggml-silero-v6.2.0.bin` is required**, because Whisper invents words for silence. An answer without
   any letter or digit also counts as nothing said.

4. **Fixed places, no setting:** `ffmpeg` and `whisper-cli` on the `PATH`, the two models under their original names in
   `work/whisper/`. `work/` is where everything local is, and not in git. A setting can come when somebody needs one.

5. **`src/dictation.ts`** has two functions:
   - `missingForDictation(factory)`: the names of what is missing. The programs are started with `-version` and
     `--version`, the files looked up. Nothing is remembered, so an installation counts at once.
   - `transcribe(factory, recording, timeoutMs)`: writes the recording to `work/dictation/`, runs
     `ffmpeg -nostdin -v error -y -protocol_whitelist file -i recording -t 200 -ar 16000 -ac 1 -c:a pcm_s16le speech.wav`,
     then `whisper-cli -m … -f speech.wav -l auto -nt -np -t <min(8, processors)> --vad -vm …`, and returns the text with every
     run of white space as one space. It goes through a file, because MP4 (Safari) can't be read from a pipe. The protocol list
     keeps a crafted file from making `ffmpeg` open addresses; `-t` limits what a small file can expand to.

6. **One transcription at a time**, the next one waits: two would take the machine's processors from the agents, for a dashboard with
   one owner. So the directory has one user; it is emptied before and removed after each one, which also removes what a killed process
   left. The 4 minutes count from the start of each one. They leave a reserve over the 99 s measured for the longest
   recording, and stay below the 5 minutes after which some browsers give up on a reply. A second recording that had to
   wait can exceed those; its browser then shows that the factory can't be reached.

7. **Outside the shared limits**, like the ID's session in F04: the owner waits at the form. It is no agent session, so
   it takes no slot, uses no quota and is in no cost ledger. The disk minimum doesn't stop it: a recording is a few MB.

8. **Requests.** `GET /api/dictation` answers `{ missing: […] }`; `POST /api/dictation` takes the recording as its body and
   answers `{ text }`, empty if nothing was said. Both need the token and the `x-factory` header. Reading a body moves out
   of `readValues` into a function with the limit as a parameter: 16 MB here, which 3 minutes stay below at any usual bit rate, and 64 KB
   elsewhere. A failure is a 500 with a sentence for the owner; the program's own output goes to the terminal, without the text.
   A transcription goes on when the browser has gone; that is at most 4 minutes, and simpler than ending it.

9. **Order after pressing "Dictate":** is there a microphone interface at all (`isSecureContext`, `navigator.mediaDevices`,
   `MediaRecorder`); then `GET /api/dictation` with `change`, which asks for the token; then the microphone; then recording. So every
   reason is known before the owner speaks. A 404 means an older process. The button is always shown: a hidden one would explain nothing.

10. **On the LAN: explain, don't offer a file** (the item's open question). The message has the `ssh -L` command with the
    page's host name. A file of the phone's recorder would need a second way through the form with its own states, and phones
    have dictation in their keyboards. The endpoint would accept such a file, so it can be added later.

11. **Recording:** `getUserMedia({ audio: true })` and `MediaRecorder` with `audioBitsPerSecond: 32000`, in the format the browser
    prefers; `ffmpeg` recognizes it. It ends by the button, after 180 seconds, or when the microphone goes away. In every case the
    tracks are stopped first, then the recording is sent. `change` gets an option for a body that isn't JSON.

12. **Inserting** is a rule without the page, `insertSpoken(text, at, said)`, which returns the text and the new cursor. `at` is
    `selectionEnd`, read when the text arrives. A space is added before it unless `at` is at the start or after white space, and after it
    unless `at` is at the end or before white space or one of `.,;:!?)`. When the field is created, its cursor is set to the end, because
    browsers start at the beginning. An `input` event follows, as after typing. The focus isn't moved if the owner is in another field.

13. **During a dictation** (from pressing "Dictate" until its text or a reason is shown) the workflow choice is `inert`, because changing it
    replaces the text area. "Save" stays enabled and answers with a message: its `disabled` already means "saving" to the
    repository list. `mayClose` asks as if something was entered. Closing the dialog in any way stops the tracks and
    marks the dictation as abandoned, so that nothing later touches a new form.

14. **What is shown:** below the text area, the button "🎤 Dictate" (then "■ Stop", then "🎤 Dictate" with `aria-disabled`, which keeps
    the focus) and next to it a line with `role="status"`. The running time is outside that line, so that screen readers don't
    read every second. Reasons use the same line in the color of problems. The field gets `dictate: true` in `FORMS.goal`.

15. **Two steps:** the factory's side with the installation in the README, which can be tried with `curl`; then the button.

## Tests

`src/dictation.test.ts` has a dashboard in a temporary directory with a fake `ffmpeg` and `whisper-cli`, which record their arguments,
and give a settable output, exit code or delay. The `PATH` has only these when something has to be missing. CI needs neither program.
"Rules" are tests in `src/ui.test.ts` of a new script element `dictation-rules`. "Browser" is a walkthrough with Chromium's fake
microphone (`--use-fake-device-for-media-stream`, `--use-file-for-fake-audio-capture`) and the fake programs, with screenshots.

| Requirement | Scenario | Proof |
|---|---|---|
| Dictate at the goal | New goal project, Keyboard | browser |
| | Existing goal project, Other fields | rules: of all fields in `FORMS`, only `goal` has `dictate`; browser |
| Insert at the cursor | Cursor in the middle, Text selected, On a new line | rules: table for `insertSpoken`, also at the start, before punctuation and in an empty text |
| | Cursor not placed, Typed meanwhile | the same table; browser |
| Progress of a dictation | Recording, Transcribing | browser with a delayed fake |
| | Longest recording | browser with a page clock that is moved forward |
| Saving or closing during a dictation | all three | browser; no request to save, and no recording sent after closing |
| Transcription on the factory's machine | Language detected | `-l auto` and no `--translate` in the arguments; once by hand with the real program |
| | Recording deleted | after a text, a failure and a time limit, `work/dictation/` doesn't exist |
| | Other requests | the overview is answered while the fake is held |
| | Two recordings | two requests while the fake is held: it runs once, then again; each gets its text |
| Whisper not installed | Nothing installed, Installed afterwards | `GET` with an empty `PATH` and without models, then with them; rules: the message; browser |
| | Running factory older than the page | rules: the message for a 404 |
| Microphone not available | all three | rules: the message per cause and host name; LAN and denied permission also in the browser |
| Failed dictation | Nothing said | empty output, ` .` and white space give an empty text; rules: the message; browser |
| | Transcription fails, Unusable recording | exit codes of the two fakes; no path and no program output in the reply; after the second, `whisper-cli` wasn't called |
| | Transcription takes too long | a short limit; the fake's process has ended |
| | Recording too large | 17 MB give a 413, no program was called; 65 KB to `/api/projects` still give a 413 |
| | Factory not reachable | browser: the server is stopped while recording |
| Access token for dictation | Token not known yet, Token not given | browser |
| | Recording without a token | `GET` and `POST` without and with a wrong token give a 401, no program was called |
| Access token for configuration | the existing ones | the existing tests |

## Risks / Trade-offs

- [A failed transcription loses what was said] → at most 3 minutes; everything that can be checked is checked before the recording.
- [Slow while agents build] → the form shows that it is transcribing, and typing goes on.
- [Whisper mishears names and terms] → the text is in the text area, not saved, so the owner corrects it.
- [About 1 GB of memory next to builds] → one at a time, and only while it runs. If the system ends the program, the form shows a failure.
- [A later whisper.cpp changes its options] → the README names v1.9.6.
- [`localhost` is another address to the browser, so it asks for the token once more] → the README says so.

## Migration Plan

It takes effect with the next restart of the factory. Until Whisper is installed, only the button's message is new. Going back is
reverting the commits; `work/whisper/` can then be deleted.

**Archive:** `parallel-projects`, finished but not archived, still has an older text of "Access token for configuration". Whoever archives it
must keep the main specs' text, as for F01 to F04.
