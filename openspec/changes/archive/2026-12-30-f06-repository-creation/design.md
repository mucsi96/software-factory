# Design

## Context

- A goal's `project.json` has `target.repo` and `baseBranch`. `addProject` checks both on GitHub, asks the model for the ID and saves
  (`src/editor.ts`). The project then waits until its first `resume`.
- `cycle` (`src/factory.ts`) begins with `prepareWorkspace`, which clones, and `ensureBranch`, which makes the work branch from
  `origin/<baseBranch>`. An empty repository has no such branch.
- A cycle that throws is repeated at once, and after three errors `stop` opens an issue in the project's repository. That can't work
  while there is none. The reason would only be in the event list.
- An open-ended pause (`journalPause`, used for low disk space) is shown on the card and the page with its reason until the
  project does something again.
- `reset` replaces `state.json` and archives the journal. Neither can tell afterwards that the repository was created.
- The picker's rules are pure functions in `ui/index.html`, tested in `src/ui.test.ts` (F01).

## Goals / Non-Goals

**Goals:** a retry is safe at every point; everything after the creation works as today, without a second path.

**Non-Goals:** another owner, name or visibility; choosing a new repository when editing; a stack, tests or agent instructions
(F07); a boilerplate (F08); deleting a repository.

## Decisions

1. **`project.json` of a goal gets `"newRepository": true`.** `target.repo` and `baseBranch` have their final values from the
   beginning, so everything that reads them stays as it is. The setting is optional, only `true` is valid, only for a
   goal, and it stays after the creation: F07 needs to know such projects. It also works in a file written by hand.
   *Alternative:* no `target.repo` until the creation would need a case in every reader.

2. **In requests, `target.repo` is `new`.** That can't be a repository, which has a `/`. One value can't contradict another, as a
   separate field could, and an older process and a rewrite reject it by the existing rule. `addProject` recognizes it only for a goal.
   When editing it is rejected like any wrong name.

3. **Adding:** the login comes from `gh api user`, before the model is asked, so that an outage is noticed first. `settle` isn't
   used, since there is nothing to check on GitHub; the other fields are checked by `projectProblems` with a placeholder ID. A base
   branch other than empty or `main` is a problem at `baseBranch`. After the model's answer, a name is taken if `work/projects/<name>` exists or
   `repoInfo('<login>/<name>')` finds something. A renamed repository still answers to its old name, which counts as taken too.
   Branches and roadmaps aren't looked up. These calls are synchronous, so no other request gets in between.

4. **Editing before the start:** if the repository is unchanged and `newRepository` is set, GitHub isn't asked, and the base branch must
   stay `main`. With another repository, `newRepository` is dropped and `settle` runs as today. The edit form shows `o/film-search` as text.

5. **`src/repository.ts` creates it, called by `cycle` before `prepareWorkspace`,** only with `newRepository` and unless `state.json` says
   `repository: 'created'`. The steps:
   1. Wait for disk space like before a clone.
   2. Look the repository up. It exists only if GitHub's `full_name` is the wanted name, ignoring case: after a rename, the
      old name still answers, but is free.
   3. It exists and the state isn't `creating`: fail, because it isn't the factory's.
   4. It doesn't exist: save `creating`, then `gh repo create <owner/name> --private`.
   5. Without a branch `main` on GitHub: clone it with `gh` into a fresh temporary directory in the project's own directory,
      commit the two files on `main`, push without force, and delete the directory.
   6. Save `created` and journal `repository-created`.

   Every step can be repeated. `creating` is saved before the request, because GitHub may have done it although the answer got lost.
   `gh repo clone` gives the remote the protocol and login that `gh` is set up with, as for every clone.
   *Alternatives:* `gh repo create --source --push` does it in one command, but a retry after half of it needs the steps above anyway.
   GitHub's contents API makes one commit per file.

6. **The first pushed branch becomes the default branch** of an empty repository, whatever the account's setting for new ones is.
   So nothing has to be set.

7. **A failure is an open-ended pause, not an error.** `cycle` catches what `src/repository.ts` throws, journals the pause with
   the reason unless the last event is the same one, and returns `blocked`. The loop then waits `blockedPollMinutes` (5) or until `project.json`
   changes, and isn't busy, so the project can be removed. No issue is opened. The reason is one line, `The repository o/film-search can't be
   created: …` with the output of `gh` or `git`, not the command, because the card shows only the first line. For a taken name it says to
   rename or delete that repository, or to remove the project and add it again. The banner's text "checks every minute" becomes "tries again by itself", which is right for both pauses.

8. **`reset` keeps `repository` in `state.json`.** Without it, the project would take its own repository for somebody else's. Removing needs no
   change: it never asks GitHub, and the kept repository makes the name taken for later projects.

9. **The first commit.** `README.md` has the project's ID as its title and a sentence that the software factory created the repository. The goal
   isn't in it, because it can change. `.github/workflows/check.yml` is named `Check`, runs on `pull_request` without a branch filter, with
   `contents: read`, and has one job: `git grep` for lines that begin with `<<<<<<<` or `>>>>>>>` followed by a space or the end. It fails on a match (code 0), passes without one (code 1) and
   fails on an error. A comment says that the project's build and tests replace it. The check says something true about any content, and needs no toolchain.
   `=======` isn't searched, because it underlines headings in Markdown. The commit uses the machine's Git identity, like that of a rewrite's empty branch.

10. **The choice in the picker.** `pickerView` gets whether a new repository is on offer, and puts an entry with the text "Create a new repository" before the
    matching repositories, filtered by the same rule. It is there in every state of the list. The input has the combobox role whenever there
    are entries or can be. Choosing it puts its text into the field like any entry; the form sends `new` for it. With this text in the
    field, the notice says what will be created instead of the state of the list. Typing the text has the same effect.
    *Alternative:* a checkbox next to the field; the item asks for a choice in the field.

11. **The base branch** is hidden and disabled while the choice is in the field, so it isn't sent. What was typed there stays. The values that
    move along between the workflows leave the choice out: Rewrite begins with an empty field, and an empty field doesn't replace the choice when going back.

12. **An older process:** `GET /api/defaults` gets `newRepository: true`. Without it, the notice for the choice says that the factory needs a
    restart. Saving is then rejected at the field, and everything typed stays.

13. **The page:** `state` gets `factory.repoUrl`, the address on GitHub, or `null` while `newRepository` is set and the state isn't `created`.
    With an address, the header's repository is a link. With `null`, it is text with "(not created yet)", and the banner before the start says that starting creates
    the private repository. Without the property (an older process) it is text as today. The overview stays without links.

14. **Three steps:** the creation at the first start, usable with a `project.json` written by hand; then adding by request; then the form and
    the page.

## Tests

`src/goal.test.ts` runs real cycles with a local "GitHub". Its fake `gh` gets `repo create`, which makes an empty bare repository, records the
call and can be told to fail, and the description of a repository that doesn't exist, exists or was renamed. A push fails through a hook in the bare repository.
`withGitHub` in `src/ui.test.ts` gets the login `o` and a repository `o/watchlist`. "Rules" are the tests of the page's script elements,
"browser" is a walkthrough with screenshots.

| Requirement | Scenario | Proof |
|---|---|---|
| Choose a new repository | First choice, Without a list | rules: `pickerView` in every state, with and without the offer; browser |
| | Chosen | rules: the notice and the value sent; browser |
| | Rewrite | rules: what moves along; browser |
| | Request for a rewrite | a row in "every problem of a new project" |
| | Running factory older than the page | rules: the notice without `newRepository` in the defaults |
| Nothing on GitHub before the first start | Project added | new test: the saved file; `gh` was asked only to read |
| | Another base branch | a row in "every problem of a new goal project" |
| | Goal changed, Existing repository before the start | new test of editing; GitHub isn't asked for the first |
| Created at the first start | First start | new test in `src/goal.test.ts`: `once` creates it with `--private`; commit count, files and default branch; the roadmap's session |
| | Check on a pull request | the same test takes the script out of the pushed workflow and runs it in a clone, with and without markers and with a `=======` heading; the trigger has no filter |
| | Restart, Repository deleted later | further `once` runs, with one `repo create` in all |
| Creation fails | GitHub refuses | new test: the journal's pause with the reason, no clone, no session, no issue; `phaseOf` gives `paused`; a second try journals nothing new |
| | First commit not pushed | the hook refuses once; then one commit and one `repo create` |
| | Interrupted after the push | `state.json` is set back to `creating`; the same commit afterwards |
| | Name taken since the project was added | an existing repository keeps its commits; renamed, the wanted one is created |
| | others go on, removable | the outcome `blocked` isn't busy: existing tests of `src/supervisor.test.ts` |
| Repository on the project's page | all three | new test: `repoUrl` in `state`; browser |
| Repository is kept | Start over | `reset` in the test of the first start, then `once` |
| | Remove the project | existing test: removing never asks GitHub; the ID: the table below |
| Validation before saving | Repository to be created | the test of "Project added" |
| | the others | the existing tests |
| Valid and unused ID | Name of a repository, Goal in an existing repository with such a name | rows with `watchlist` in the test "a taken ID gets the first free number" |
| | the others | the existing rows |
| Open the list before typing, Narrow the list by typing, Plain text when the list is not available | changed ones | rules: the existing tests, once more with the offer; browser |
| Work branch | First start | the existing test of a goal's delivery |
| | First start in a new repository | the test of the first start |

`src/projects.test.ts`: `newRepository` is accepted as `true` for a goal, and rejected with another value or for a rewrite.

Not tested automatically: that GitHub itself accepts the calls. No session creates a repository there to try it.

## Risks / Trade-offs

- [The creation fails at GitHub, and the owner makes a repository with this name by hand before the next try] → the factory takes it for its own.
  It pushes to `main` only if that doesn't exist, and works on `factory/<id>`, so nothing is lost.
- [`gh` lacks the scope `workflow`, so GitHub refuses the push] → the reason says so. The README names the scopes and `gh auth refresh -s workflow`.
- [Checks of private repositories use the account's Actions minutes] → the check takes seconds; the README mentions it.
- [The first check says little about the code] → the other gates run as always; F07 replaces it.
- [GitHub knows a new repository only after a moment] → the step fails, and the next try continues.

## Migration Plan

It takes effect with the next restart. Existing projects have no `newRepository` and don't change. Going back is reverting the commits;
an earlier version rejects a `project.json` with `newRepository`, so remove the setting there after the repository was created.

**Archive:** the finished change `parallel-projects` still has older texts of the modified requirements of `project-configuration` and
`goal-workflow` in its deltas. Whoever archives it must keep the main specs' text, as already for F01 to F05.
