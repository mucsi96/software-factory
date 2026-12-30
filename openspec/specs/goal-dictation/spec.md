# goal-dictation Specification

## Purpose

Lets the owner say the goal of a project instead of typing it, with speech recognition that runs on the factory's own
machine.

## Requirements

### Requirement: Dictate at the goal
The goal's text area SHALL have a button that starts a recording with the microphone and, pressed again, stops it. What was said SHALL then be added to the text area. The button SHALL be there when adding and when editing a goal project, also after its start. Dictating SHALL NOT save the form.

#### Scenario: New goal project
- **WHEN** the owner opens the form for a new project, chooses Goal, presses "Dictate", says "Visitors can search the films by title." and presses "Stop"
- **THEN** the empty text area gets `Visitors can search the films by title.`
- **AND** no project is created yet

#### Scenario: Existing goal project
- **WHEN** the owner opens the form of the started goal project `film-search`
- **THEN** the goal's text area has the button "Dictate"

#### Scenario: Other fields
- **WHEN** the owner opens the form for a rewrite
- **THEN** no field has the button

#### Scenario: Keyboard
- **WHEN** the owner moves to the button with Tab and presses Space, speaks, and presses Space again
- **THEN** what was said is added like after two clicks

### Requirement: Insert at the cursor
The text SHALL be inserted where the cursor of the text area is when the text arrives, and SHALL replace nothing. If text is selected, it SHALL be inserted after the selection. If the owner hasn't placed the cursor, it SHALL be added at the end. A space SHALL separate it from a word before or after it. The cursor SHALL be after the inserted text.

#### Scenario: Cursor in the middle
- **WHEN** the text area has `Search films. Rate films.` with the cursor after `Search films.` and `Sort them by year.` was said
- **THEN** it has `Search films. Sort them by year. Rate films.`

#### Scenario: Text selected
- **WHEN** `Search` is selected in `Search films.` and `and rate` was said
- **THEN** the text is `Search and rate films.`

#### Scenario: Cursor not placed
- **WHEN** the owner opens the form of a project with the goal `Search films.`, never clicks the text area and says `Rate films.`
- **THEN** the text is `Search films. Rate films.`

#### Scenario: On a new line
- **WHEN** the text is `Search films.` followed by a line break, the cursor is at the end and `Rate films.` was said
- **THEN** the second line is `Rate films.`, without a space before it

#### Scenario: Typed meanwhile
- **WHEN** the owner types ` Fast.` at the end of `Search films.` while the recording is transcribed, and `Rate films.` was said
- **THEN** the text is `Search films. Fast. Rate films.`

### Requirement: Progress of a dictation
The form SHALL show whether it is recording, with the time since the start, or transcribing. A recording SHALL end by itself after 3 minutes and then be transcribed like one that was stopped. The text area SHALL stay editable. The microphone SHALL be released as soon as the recording ends.

#### Scenario: Recording
- **WHEN** the owner has pressed "Dictate" 5 seconds ago and allowed the microphone
- **THEN** the button says "Stop" and the form shows that it is recording, with `0:05`

#### Scenario: Transcribing
- **WHEN** the owner presses "Stop"
- **THEN** the form says that the recording is transcribed, the button has no effect until the text is there, and the browser no longer shows that the microphone is in use

#### Scenario: Longest recording
- **WHEN** the owner is still speaking 3 minutes after the start
- **THEN** the recording ends, its text is inserted, and the form says that a recording ends after 3 minutes and that "Dictate" continues

### Requirement: Saving or closing during a dictation
While the form is recording or transcribing, it SHALL NOT be saved and its workflow SHALL NOT change. Closing the form SHALL ask first, then end the recording and discard it.

#### Scenario: Save while recording
- **WHEN** the owner presses "Add project" while recording
- **THEN** nothing is saved, the recording goes on, and the form says that the dictation has to be finished first

#### Scenario: Close while recording
- **WHEN** the owner presses "Cancel" while recording and confirms that what was entered is discarded
- **THEN** the form closes, the microphone is released and nothing is transcribed

#### Scenario: Closed while transcribing
- **WHEN** the owner closes the form while a recording is transcribed and opens the form of another project
- **THEN** the text of that recording appears nowhere

### Requirement: Transcription on the factory's machine
The factory SHALL transcribe a recording with Whisper on its own machine, in the language that was spoken, without translating it. It SHALL NOT send the recording or the text to another service. It SHALL delete the recording when the transcription has ended, also when it failed. Meanwhile, the dashboard SHALL answer other requests.

#### Scenario: Language detected
- **WHEN** the owner says "Besucher können Filme suchen."
- **THEN** the text is German, without the owner having chosen a language

#### Scenario: Recording deleted
- **WHEN** a transcription has ended, with a text or with a failure
- **THEN** no file of the recording is left on the factory's machine

#### Scenario: Other requests
- **WHEN** a transcription takes 60 seconds and the overview is requested meanwhile
- **THEN** the overview is answered before the transcription has ended

#### Scenario: Two recordings
- **WHEN** a second browser sends a recording while one is transcribed
- **THEN** it is transcribed after the first one, and each browser gets its own text

### Requirement: Whisper not installed
When something that the transcription needs is missing on the factory's machine, pressing the button SHALL start no recording and SHALL name what is missing and the section of the README that explains the installation. After the installation, the button SHALL work without a restart of the factory.

#### Scenario: Nothing installed
- **WHEN** the machine has `ffmpeg` but not `whisper-cli` nor the model files, and the owner presses "Dictate"
- **THEN** the form names `whisper-cli`, `ggml-large-v3-turbo-q5_0.bin` and `ggml-silero-v6.2.0.bin` as missing, and the README's section "Dictation"
- **AND** the browser doesn't ask for the microphone

#### Scenario: Installed afterwards
- **WHEN** the owner installs them while the factory runs and presses "Dictate" again
- **THEN** the recording starts

#### Scenario: Running factory older than the page
- **WHEN** the running factory process doesn't know dictation and the owner presses "Dictate"
- **THEN** the form says that the factory needs a restart

### Requirement: Microphone not available
When the browser gives no microphone, the form SHALL say why and what helps. A page that was opened neither on `localhost` nor over HTTPS SHALL say that browsers allow the microphone only there, and how to reach the dashboard on `localhost` from another machine.

#### Scenario: Dashboard on the LAN
- **WHEN** the owner presses "Dictate" at `http://factory-box:4545`
- **THEN** the form says that the microphone needs `localhost` or HTTPS, and shows `ssh -L 4545:localhost:4545 factory-box` and `http://localhost:4545`

#### Scenario: Permission denied
- **WHEN** the owner denies the browser's question for the microphone
- **THEN** the form says that the browser doesn't allow the microphone for this page and that its site settings can change that

#### Scenario: No microphone
- **WHEN** the machine with the browser has no microphone
- **THEN** the form says that none was found

### Requirement: Failed dictation
When a dictation gives no text, the form SHALL show the reason, keep the text area's text unchanged and let the owner dictate again. A transcription SHALL be given up after 4 minutes. A recording of more than 16 MB SHALL be rejected. The size limit of other requests SHALL stay as it is.

#### Scenario: Nothing said
- **WHEN** the owner records 5 seconds of silence while the text area has `Search films.`
- **THEN** the form says that nothing was understood, and the text area still has `Search films.`

#### Scenario: Transcription fails
- **WHEN** `whisper-cli` ends with an error
- **THEN** the form says that the transcription failed, the text area is unchanged, and the button says "Dictate" again

#### Scenario: Transcription takes too long
- **WHEN** a transcription hasn't ended after 4 minutes
- **THEN** it is ended and the form says that it took too long

#### Scenario: Unusable recording
- **WHEN** a request sends something that isn't audio
- **THEN** it is answered with the reason that the recording can't be read, and Whisper isn't started

#### Scenario: Recording too large
- **WHEN** a request sends a recording of 17 MB
- **THEN** it is rejected as too long, and nothing is transcribed

#### Scenario: Factory not reachable
- **WHEN** the factory is stopped while the owner records
- **THEN** after "Stop" the form says that the factory can't be reached, and everything typed is still there

### Requirement: Access token for dictation
Dictating SHALL need the access token. The form SHALL ask for a missing token before the recording starts, not after it.

#### Scenario: Token not known yet
- **WHEN** a browser that doesn't know the token opens the form and the owner presses "Dictate"
- **THEN** the token is asked for, and the recording starts after the correct one was entered

#### Scenario: Token not given
- **WHEN** the owner cancels that question
- **THEN** nothing is recorded, and the form says that dictating needs the access token

#### Scenario: Recording without a token
- **WHEN** a browser on the LAN sends a recording without the token
- **THEN** it is refused and nothing is transcribed
