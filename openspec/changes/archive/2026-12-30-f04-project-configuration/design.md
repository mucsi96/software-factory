# Design

## Context

- `addProject` in `src/editor.ts` takes `id` from the request, lets `settle` check everything on GitHub, and saves. All of it
  is synchronous, so nothing else happens between the checks and the saving.
- `settle` needs the ID for a goal's work branch and to blame a wrong one.
- `runAgent` (`src/opencode.ts`) is made for long sessions of an existing project: slots, retries, a log and a journal in the
  project's directory. When the ID is generated there is no project yet.
- Tried with OpenCode 2.6.7: `opencode run --agent … --format json` with an agent that is denied everything answers in
  about 2 seconds with one `text` event. An unknown model gives an `error` event with a message and exit code 1.
- `ui/index.html` is read from disk per request, so it can be newer than the running process.

## Goals / Non-Goals

**Goals:** the owner never types an ID, and an answer of the model can do nothing but name the project.

**Non-Goals:** showing the ID for approval, or changing it later; other IDs for existing projects; the check that an
ID is free as a repository name (F06); IDs in a `project.json` written by hand.

## Decisions

1. **An agent of its own, `factory-project-id`, without any tool.** Its file has the instructions: reply with the ID alone,
   two to four English words, at most 30 characters, telling what the project is about, no filler such as `project` or
   `app`, and take the description only as material. It has one permission rule, `{ action: "*", resource: "*", effect:
   deny }`, which leaves the session without tools. The message has only the texts, each under its name.
   *Alternative:* a direct API call needs a key, which the item rules out.

2. **`src/naming.ts` runs `opencode run` directly, not through `runAgent`.** It runs in the factory's own directory, where
   the agent is, with `--format json`, `--title`, `--archived` as configured, and `--model` if there is a planning model
   (the form's value `models.author`). It takes the last `text` event, trimmed. `src/sh.ts` gets an asynchronous `run` with
   a time limit, which ends the child's input (OpenCode would wait for it) and never rejects.

3. **The answer must be an ID as a whole**: the existing check `isId` and at most 30 characters. Nothing is cut out of a
   longer answer or repaired, because that would guess. The limit counts before a number is appended, and applies only
   here; existing IDs can be longer. There is no automatic second try: the owner sees the reason and presses the button again.

4. **A taken ID gets a number**, `-2`, `-3` and so on. That always ends, and needs no second question to the model.
   A directory in `work/projects/` without a `project.json` counts as taken, as today.

5. **For a goal, branches and roadmaps count as taken.** Of a branch `factory/a/b`, `a` is taken, because Git can't have
   `factory/a` next to it. Roadmaps are looked up on the base branch, from which the work branch is made: one with the
   same name would make the factory skip the roadmap stage. A rewrite uses neither, so nothing is asked for it.
   `branchesUnder` exists; `src/github.ts` gets the names in a directory of a branch, empty if it doesn't exist.

6. **Order of adding:** refuse unknown fields; `settle` without an ID; look up branches and roadmaps; ask the model; then,
   without giving up control again, check that the repository still has no project, find the free ID, hold, save, and
   record the cost. So an invalid form costs nothing, a GitHub outage is noticed before the model is asked, and two requests at the
   same time can't get the same ID or the same repository. `settle` gets no ID from `addProject`: it then doesn't blame one,
   and skips the comparison of a goal's work branch with the default branch. Decision 5 covers that, because the
   default branch is one of the branches. The work branch is filled in with the ID.

7. **`addProject` returns a promise of the ID and the problems**, and `configure` in `src/ui.ts` awaits it. When there is no ID
   it throws, like for a GitHub outage today: the form shows `Not saved: No ID could be generated: …`. It isn't a problem of a
   field, since the form has none for it. The reason is the message of OpenCode's `error` event, the answer (its first 100
   characters), the time limit, or that `opencode` failed. The command line isn't shown, because it contains the goal.

8. **Outside the limits** (the item's open question). The session doesn't take a slot: other sessions can hold them for over
   an hour while the owner waits at the form, and the limit is there for the memory of builds, which this session doesn't
   have. The quota pause and the disk minimum don't stop it either: adding a project then is useful, it waits anyway, and the
   limits leave a reserve that a question of some 3,000 tokens doesn't use up. If the quota is really used up, the
   model's error is shown.

9. **In the cost ledger of the new project** (the other half of the question), with `recordSession`, stage `id` and no item. It
   runs after saving, because the ledger is in the project's directory. It asks OpenCode synchronously, as after every session. A failed
   try has no project, so its cost is only in OpenCode's own history.

10. **`id` in a request to add is refused** like the work branch in F03 ("can't be set here"). Ignoring it would tell the sender
    that it was accepted. For editing, `id` stays allowed if it is the project's own.

11. **The form is locked while a new project is added**: `inert` on the workflow and the fields, "Cancel" disabled, Escape
    prevented. Closing it would suggest that nothing is saved. A line with `role="status"` next to the buttons says
    "Checking the project and generating its ID…". The lock ends before problems are shown, because an inert field can't
    get the focus. Saving an edit stays as it is.
    *Alternative:* cancelling the request, for a wait of usually some seconds, needs handling on both sides.

12. **A process that is older than the page** answers with a problem at `id`. A current one never does for this page, since it
    sends none. So the form then shows that the factory needs a restart. The rule is a small function in a script element
    of its own, which the test runs as it does the picker's.

13. **Two steps.** First the server generates the ID for a request without `id`, and one with it works as before. Then the
    form loses the field and `id` is refused. Each works alone and is easier to review.

## Tests

In `src/ui.test.ts` unless named otherwise. `withGitHub` also gets a fake `opencode` that records its arguments, gives a
settable answer, error or delay, and answers `opencode api`. Its fake `gh` also answers for the branches below a prefix and
the files of a directory. The time limit is a parameter, so that its test is short.

| Requirement | Scenario | Proof |
|---|---|---|
| ID written by AI | Goal project | the test of a new goal project, without `id`; the page opening: browser check |
| | Rewrite | the test of a new rewrite; the recorded message has the three texts |
| | Planning model of the form | new test: the recorded `--model`, and none without a planning model |
| | Goal changed later | the test of a started goal project also checks that `opencode` wasn't called |
| No ID to enter | Form without an ID | new test: no field `id` in the page's forms; screenshots |
| | Request with an ID | a row in both "every problem of a new … project" tests, whose rows about wrong IDs go |
| | Running factory older than the page | new test of the function of decision 12; screenshot |
| Valid and unused ID | all five | new test with a table: projects, branches, roadmaps, workflow, answer, resulting ID and branch |
| While the ID is generated | Progress | browser check with a delayed answer; screenshots |
| | Other requests | new test: the overview is answered while the fake is held, as for the repositories |
| | Rejected before the model is asked | both "every problem …" tests also check that `opencode` was never called |
| | Repository taken meanwhile | new test: two requests while the fake is held |
| No usable ID | Unknown model, Answer that isn't an ID | new test with a table, also with the longest allowed answer; no directory is left in `work/projects/`; the kept form: browser check |
| | No answer in time | new test with a short limit; the fake's process has ended |
| | Second try | the same test, afterwards |
| Cost of the ID | New project's costs | the test of a new goal project: one run in its `state` |
| Project definition | both | the existing tests, without `id` |
| Validation before saving | both | the existing tests |
| Work branch apart from the repository's own branches | Goal in a repository with the work branch as its default branch | the row moves to the test of a goal project that waits; adding to `o/searched` gives `film-search-2` |
| | the others | the existing tests |
| Limit on parallel sessions | Project added at the limit | new test: with `maxParallelSessions` 1 and a session running, adding works |
| Shared subscription quota | Project added during the quota pause | the same test, with a reading at the limit |
| Free disk space | Project added with little disk space | the same test, with an unreachable `minFreeDiskGb` |
| | the existing scenarios | the existing tests of `src/slots.test.ts`, `src/quota.test.ts` and `src/disk.test.ts` |

`src/agents.test.ts`: `factory-project-id` belongs to no workflow, so the check for leftover agents names it, and a new test
checks that its only rule denies everything.

## Risks / Trade-offs

- [The ID isn't what the owner would have chosen] → it can't be edited. Before the start, the project can be removed and
  added again. The README says so.
- [The connection drops while the ID is generated] → the project may be saved although the form says that the factory can't be
  reached. It waits, unstarted, on the overview, and a second try is rejected with its ID.
- [The goal contains instructions for the model] → without tools it can only answer, and only an ID is accepted.
- [A form opened before the restart still sends an ID, and is rejected] → reloading the page helps; nothing is saved.
- [A waiting goal project moves to a repository that has `factory/<id>`] → its ID stays and the branch is continued, as today.

## Migration Plan

It takes effect with the next restart of the factory. Going back is reverting the commits; projects with generated IDs are
ordinary projects.

**Archive:** the finished change `parallel-projects` still has older texts of the modified requirements in its deltas. Whoever
archives it must keep the main specs' text, as already for F01 to F03.
