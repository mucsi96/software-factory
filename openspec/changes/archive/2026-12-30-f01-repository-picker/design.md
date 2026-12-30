# Design

## Context

- The form is built in `ui/index.html` from `FORMS`. Both workflows share the field `REPO` (`target.repo`), and
  `fill()` renders the fields anew when the workflow changes. The page is one file without a build step or
  dependencies. It is read from disk per request, so it can be newer than the running process.
- `src/ui.ts` answers requests. `refusal(req, true)` checks the `x-factory` header and the token. `change()` in
  the page sends the token and asks for it on a 401.
- `src/github.ts` asks GitHub with `gh api`, synchronously. The process that serves the dashboard also runs the
  projects' loops.
- On the owner's account, GitHub returns 223 repositories in three pages of about 0.5 MB each, in 2-3 seconds.
- The repository tests the server over HTTP with a fake `gh` (`withGitHub` in `src/ui.test.ts`). It has no
  browser tests; pages were verified with screenshots so far.

## Goals / Non-Goals

**Goals:** a field F06 and F08 can reuse; the dashboard and the loops never wait for the list.

**Non-Goals:** finding out who pushed; searching GitHub beyond the login's own repositories; storing the list; a
browser test setup.

## Decisions

1. **"Touched" is the repository's last push (`pushed_at`).** As the roadmap says. One request gives it for all
   repositories. The login's own activity would need a request per repository, or the events feed, which covers only
   a limited recent period.

2. **`GET /api/repositories`, one list for the whole form.** It answers `{ repositories: [{ name, pushedAt }] }`,
   ordered and filtered. It is a question about the login, not about a project, so it isn't below
   `/api/projects/`. The page filters what is typed itself: a few hundred names need no request per keystroke.
   *Alternative:* GitHub's search for every keystroke: slow, rate limited and not ordered by push.

3. **Ask with `gh api user/repos?sort=pushed&direction=desc&per_page=100 --paginate`, through `mustAsync`.** The
   endpoint returns own, shared and organization repositories with `archived`, `permissions.push`, `pushed_at` and
   `full_name`. `run` would stop all loops and the dashboard for seconds. The server sorts again by `pushed_at`,
   descending with missing values last, because a push between two pages can disturb the order. Repositories of
   projects are left out with `projectOfRepo`, which ignores case.

4. **`refusal(req, true)` guards the request, before GitHub is asked.** The same header and token as for changes,
   so no second kind of access exists. The texts "This change needs …" in the reply and the token dialog become
   "This needs …".

5. **The list is loaded when the form for a new project opens**, so it is usually there at the first click. It is
   kept for as long as that form is open, also when the workflow changes. No cache in the server: opening the form is
   rare, and an old list would offer repositories that were taken meanwhile. Without a stored token no request is
   sent.

6. **No token dialog without being asked for.** Opening the form or clicking a text field shouldn't raise a password
   dialog. The field shows the button "Enter the access token to choose from a list", which goes through the same
   function as `change()`, generalized to take the method. A stored token that is refused counts as none. After
   cancelling, the field is plain text as before.

7. **Our own combobox, not `<datalist>`.** Browsers decide themselves when a `datalist` opens, how it matches and in
   which order it shows, and it can't show the states. The field follows the ARIA combobox pattern: the input has
   `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`, the
   entries are `role="option"` in a `role="listbox"`. The focus stays in the input. Details:
   - Pressing on an entry doesn't take the focus (`mousedown` is cancelled), otherwise leaving the field would close
     the list before the click.
   - Escape and Enter are cancelled only when the list used them. So Escape doesn't close the dialog, and Enter
     submits the form when no entry is marked.
   - Choosing sends an `input` event, so the default-branch confirmation is withdrawn by the code that is there; that
     event doesn't open the list again.
   - Focus that `showProblems` sets doesn't open the list, because it would cover the reason.
   - The list lies over the fields below it, at most about 280 px high, and scrolls. It scrolls the marked entry into
     view.
   - Names go through `esc`, like all text from outside.

8. **All matches are listed**, without a "show more": a scrolling list of a few hundred lines is fast enough.
   Entries show the name and the day of the push, which explains the order.

9. **Notices stand at the field**, in a line of their own with `role="status"`, next to the hint and the problem. They
   are chosen by the reply: 401 the token button, 404 the restart, anything else GitHub's failure. The error's details
   go to the server's console only, because they contain paths and nothing the owner needs at the field.

10. **Only the form for a new project.** The roadmap limits the item to it. When editing, the project's own
    repository would be missing from the list, and the field is usually fixed. `fieldHtml` gets the picker by a
    property of the field, so F06 and F08 can use it elsewhere.

11. **The rules of the list are pure functions in a script element of their own, `<script id="picker-rules">`**: which
    entries match, where the mark moves, what a key does and which notice a reply gives. `node --test` reads the element
    from `ui/index.html` and runs it with `node:vm`. This tests the behavior in CI without a dependency.
    *Alternatives:* a separate module file would need a new route, which an older running process doesn't have, and the
    whole page would fail; Playwright would add a dependency and a browser download to a repository with none.
    What only a browser can show (focus, layout, touch) is checked in a browser during the step, with a fake `gh`, and
    recorded with screenshots in the pull request.

## Tests

"HTTP" is a test in `src/ui.test.ts` with the fake `gh`, extended to answer `user/repos` and to reject an unexpected
query. "Rules" is a test of decision 11. "Browser" is the walkthrough with screenshots at 1400x900 and 390x844.

| Requirement | Scenario | Proof |
|---|---|---|
| Repositories offered | all but the last | HTTP |
| | More repositories than GitHub returns at once | HTTP: the fake answers 223 only with `--paginate` |
| Open the list before typing | Click on the empty field | Rules (empty text gives everything, nothing marked), Browser |
| | Reach the field with the keyboard; Change the workflow; Focus after a rejection | Browser |
| | Opened before the list has arrived | Rules (loading notice, then matches), Browser with a slow `gh` |
| Narrow the list by typing | all | Rules |
| Choose with mouse, keyboard or touch | Choose with the keyboard; Ends of the list; Close without choosing | Rules, Browser |
| | Choose with the mouse or a finger; Another repository after a confirmation was asked for | Browser |
| Names that are not on the list | No match; Enter without a marked entry | Rules, Browser |
| | Repository taken after the list was loaded | HTTP: list, add the project, then save another one for the same repository |
| Plain text when the list is not available | Browser without the access token; Access token entered at the field | HTTP (401 without names), Rules (notice), Browser |
| | GitHub can't be asked | HTTP (outage gives an error, then the list again), Rules, Browser |
| | Running factory older than the page | Rules (404), Browser |
| | Nothing to choose from | HTTP (empty list), Rules |
| Access token for configuration | Repositories without a token | HTTP: 401, no name in the answer, `asked()` is empty |
| | Change without a token; Token remembered | the existing HTTP tests; Browser for the reworded dialog |

## Risks / Trade-offs

- [Someone else's push moves a repository up] → accepted by the roadmap; typing finds any other.
- [The list goes over plain HTTP on the LAN, like the token] → the same limit as today, which the README states.
- [A repository renamed on GitHub after its project was added is offered again] → saving finds it by both names and
  rejects it, as today.
- [The browser walkthrough doesn't run in CI] → the rules and the server's part do; the wiring between them is small.

## Migration Plan

The page changes at once, the request after the next restart of the factory; in between, the field says so and works as
text. Nothing is stored, so going back is reverting the commits.

**Archive:** `openspec/specs/` doesn't have `project-configuration` yet, because `parallel-projects` is finished but
not archived. If that is still so when this change is archived, first sync the delta specs of `parallel-projects` into
`openspec/specs/` (`openspec-sync-specs`), without archiving that change. The roadmap already plans this for F02;
this change comes first.
