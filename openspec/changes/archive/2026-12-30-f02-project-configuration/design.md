# Design

## Context

- `schedule` is a setting like the others: a default in `factory.json`, an override in `project.json` (`OVERRIDES` in
  `src/projects.ts`), two values in the form (`src/editor.ts`, `FORMS` in `ui/index.html`).
- `projectProblems` rejects every key of `project.json` it doesn't know, and a project with a problem stops working.
  Just deleting the setting would therefore stop every project that has it.
- All code reads `project.json` through `readProject`: loading, editing, the search for a repository's project, and the
  loop's check for changes.
- `pauseReason` in `src/supervisor.ts` waits for the window, or for the quota.
- `ui/index.html` is read from disk per request, so it can be newer than the running process.

## Goals / Non-Goals

**Goals:** no trace of the setting in the types, so that the compiler finds every use.

**Non-Goals:** a general mechanism for retired settings; rewriting `project.json` files at the start.

## Decisions

1. **`readProject` leaves `schedule` out.** One place then covers everything: the checks don't see it, whatever it
   contains; the config doesn't have it; and the next save doesn't write it, because an edit starts from what was read.
   `readProject` returns content that isn't an object unchanged, so its problem is reported as today.
   *Alternatives:* keeping `schedule` as an allowed key needs a second place that drops it when saving. Rewriting the
   files at the start changes files the owner didn't touch, for no benefit.

2. **`loadFactory` leaves `schedule` out of the defaults**, the way it already does with the former `name`. An owner's
   own `factory.json` keeps working after the update.

3. **Requests that set it are rejected** by the check that exists for unknown fields ("can't be set here"). Ignoring
   them would tell the sender that the hours were saved.

4. **The loop keeps looking for changes of `project.json` while it waits.** The comment in `rest` gives the schedule as
   the reason, but a changed quota limit or a repaired file ends a wait the same way. Only the comment changes.
   `pauseReason` goes, and `turn` calls `quotaPauseOf` directly.

5. **No message about a dropped schedule.** The owner asked for its removal; the README and the form no longer have it.

6. **One step.** The setting's type ties the loop, the editor and the form together. Removing the wait first would leave
   fields without effect; removing the fields first would leave a wait nobody can end on the dashboard.

## Tests

| Requirement | Scenario | Proof |
|---|---|---|
| Work at any time | Form without working hours | `src/ui.test.ts`: `/api/defaults` (both workflows) and the config of an existing project have no `schedule.*` value; screenshots of both forms |
| | Request with working hours | `src/ui.test.ts`: a row in "every problem of a new project names its field, and nothing is saved" replaces the three rows about times |
| Schedule from an earlier version | Started project outside its former working hours | `src/supervisor.test.ts`: two projects with the windows 00:00-12:00 and 12:00-00:00 in their files both get cycles and journal no `paused`. One of them is always outside its window, in any time zone |
| | Unusable schedule | `src/projects.test.ts`: the file is written by hand, `loadProject` gives the same config as without the setting |
| | Dropped at the next save | `src/ui.test.ts`: the file is written by hand, then only the title is saved |
| | Schedule left in the shared defaults | `src/projects.test.ts`: `loadFactory` with it gives the same defaults as without |
| Edit a project | Change the model while running | `src/supervisor.test.ts`: "a changed project counts from its next cycle, also while it waits …", see below |
| | Change the repository after the start | the existing test in `src/ui.test.ts` |

"A changed project counts from its next cycle, also while it waits for its schedule" uses a window only to make the
project wait. It keeps its assertions and waits after `done` instead (`blockedPollMinutes`, 5 minutes in the test): the
change must count within 20 seconds.

## Risks / Trade-offs

- [A project that worked only at night to spare the subscription now works by day] → that is the item. `pauseAtQuota`
  still keeps a part of the quota free, and **Pause** stops a project.
- [A dashboard page that was opened before the factory was restarted still sends the two fields, and saving is rejected
  at them] → reloading the page helps; nothing typed is saved wrongly.
- [The new page with a process that wasn't restarted] → adding and editing work, because fields that aren't given keep
  their value. An existing schedule applies until the restart.

## Migration Plan

It takes effect with the next restart of the factory. A project that was waiting for its window then gets a cycle at
once; what that cycle journals replaces "Paused until …" on the dashboard. Going back is reverting the commit: schedules
in files that weren't saved in between apply again.

**Archive:** `openspec/specs/project-configuration` exists since F01 was archived, so the sync the roadmap describes
isn't needed anymore. The finished change `parallel-projects` still has the old text of "Edit a project" in its delta.
Whoever archives it must keep the main spec's text, as already for the requirement that F01 changed.
