# Design

## Context

- `target.branch` is a required field of `project.json`; everything after the form reads it from there
  (`config.target.branch`). It stays.
- `src/editor.ts` turns the form's values into a project. `valuesOf` lists the values a form has, `refused` rejects all
  others, and `settle` fills in what was left empty, already with `factory/<id>` or `rewrite` for the work branch.
- The confirmation (`confirmDefaultBranch`) is a pseudo field: `settle` asks for it, and `ui/index.html` shows a
  checkbox for it.
- The header of the project's page and its card on the overview show `repo · branch`, also before the start.
- `ui/index.html` is read from disk per request, so it can be newer than the running process.

## Goals / Non-Goals

**Goals:** the owner never has to think about the work branch when adding a project.

**Non-Goals:** changing the format of `project.json`, or what its loader accepts; moving existing projects to
another branch; any change to the base branch.

## Decisions

1. **`target.branch` is no longer a value of the form.** It leaves `valuesOf` and `FIXED`. Then the existing check for
   unknown values rejects requests that set it ("can't be set here"), as for the working hours in F02. The exception
   for `confirmDefaultBranch` in `refused` goes too. Ignoring them instead would tell the sender that the branch was
   accepted.

2. **The work branch is stored when the project is saved**, not computed when it is loaded. `project.json` keeps its
   format, and existing projects keep their branch without a migration.
   *Alternative:* leaving it out for new projects and computing it from the ID would need a second rule for old files.

3. **`settle` gets the branch to keep, or none.** `addProject` has none. `editProject` passes the stored branch, unless
   the repository was changed. The comparison is the typed name against the stored one, ignoring case. Without a branch
   to keep, the factory chooses it. A started project always keeps its stored branch, without asking GitHub, as today.

4. **Another repository means a new choice of the branch.** A stored `main` was confirmed for one repository. Kept
   after a change of the repository, it could be the default branch there too, and nobody would have agreed to that.
   A custom name that is lost this way is only possible for a project that hasn't been started.

5. **The default branch is refused at `target.repo`**, the only field the owner can change to solve it. The rule is the
   same for a goal: `factory/<id>` as a default branch is unlikely, but without the confirmation nothing else would
   stop the factory from merging there. Only a goal's kept branch may be the default branch. A rewrite's never can,
   because the factory empties it. The reason: `` can't be used: its default branch is `rewrite`, the branch the
   factory would work on ``.

6. **The clash with the old application is reported at `legacy.ref`**, because `target.branch` has no field anymore:
   `` can't be `rewrite`: the new application is built on that branch ``. As today, it isn't reported in addition
   to decision 5, and only when both are in the same repository.

7. **A problem of a chosen branch is never reported.** An unusable ID makes `factory/<id>` unusable too, but the ID is
   blamed already. That exists for goals (`derived`) and now covers every project.

8. **The form doesn't mention the branch.** The page that opens after saving shows it, and the README explains it.
   A read-only line in the form would keep the topic the owner wanted gone. The README also takes over what the field's
   hint said: an existing branch of that name is continued.

9. **The loader still accepts any branch**, so a `project.json` written by hand can name one. The README doesn't
   offer this. It says only that existing projects keep theirs, and that one on its default branch can't start over.

10. **One step.** Without the field, the server's old rules have no use, and with the new rules the field would only
    produce rejections. The diff is mostly removal.

## Tests

All in `src/ui.test.ts`, with its fake `gh`, unless named otherwise. `GITHUB` there gets a repository with
`rewrite` and one with `factory/film-search` as the default branch.

| Requirement | Scenario | Proof |
|---|---|---|
| Work branch chosen by the factory | New rewrite | "a new project is saved with the branches filled in …" exists; it also checks the branch in `/api/projects` and in the project's `state` before the start |
| | New goal project | "a new goal project gets the default branch as its base …": the second project there no longer sets `target.branch` and gets `factory/other` |
| | Forms without a work branch | "the settings in every form …" also checks that no form has `target.branch`, and which other branches it has; screenshots of the forms |
| | Request with a work branch | a row in both "every problem of a new … project" tests |
| Work branch apart from the repository's own branches | Rewrite of a repository with `rewrite` as its default branch | a row in "every problem of a new project …", with `target.repo` as the only field |
| | Goal in a repository with the work branch as its default branch | a row in "every problem of a new goal project …" |
| | Old application on the work branch | a row in "every problem of a new project …", at `legacy.ref` |
| | Old application in another repository | a new assertion that such a project is saved |
| Work branch of an existing project | Started project with a branch of its own | "a started goal project keeps its repository and branches …", with `next` as its work branch |
| | Waiting project on the default branch | replaces "a goal project works on the default branch only after …": the file is written with `saveProject` and `holdUntilStarted` |
| | Other repository before the start | the same test, afterwards |
| Project definition | both | the existing tests |
| Choose an entry with mouse, keyboard or touch | all | unchanged behavior; the existing tests of `pickerKey` and `pickerView` |

Removed with their behavior: the test of the confirmation, the rows with `target.branch` `main`, `develop` and
`--force`, and the changes of `target.branch` in "before the start, repository and branches can still change". The
loader's tests for unusable branches (`src/projects.test.ts`) and the refusal to start over on the default branch
(`src/goal.test.ts`) stay as they are.

## Risks / Trade-offs

- [`rewrite` or `factory/<id>` already exists with other content] → it is continued, as today when the field was left
  empty. The README says so. F04 makes the ID unique among the repository's branches.
- [A form opened before the factory was restarted still sends the work branch, and saving is rejected at that field]
  → reloading the page helps; nothing is saved wrongly.
- [The new page with a process that wasn't restarted] → adding works, because an empty work branch is filled in the
  same way. A problem it still reports for `target.branch` is shown above the buttons, like every problem without a field.

## Migration Plan

It takes effect with the next restart of the factory. Going back is reverting the commit.

**Archive:** `repository-picker` gets a requirement under a new name, because OpenSpec refuses a modified requirement
that drops a scenario. Put it where the old one was.

The finished change `parallel-projects` still has the removed requirement and the old text of "Project
definition" in its deltas. Whoever archives it must keep the main specs' text, as already for F01 and F02.
