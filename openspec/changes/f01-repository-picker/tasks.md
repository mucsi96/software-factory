# Tasks

Checks for every step: `npm run typecheck` and `npm test`. A factory may be running in this checkout: never touch
`work/` or start `run` there. Look at the page with a dashboard in a temporary directory with a fake `gh`, as the tests
have it, and with a browser that is already on the machine; add no dependency.

## 1. Choose the repository from a list

- [x] 1.1 Add `GET /api/repositories` (design 2-4): the login's repositories that can be pushed to, without archived ones and those of projects, latest push first, asked without blocking the process, and only with the access token. Reword "This change needs" to "This needs" in the reply. Name the list in the README's section "Access token". Verify with HTTP tests using the fake `gh` for every scenario of "Repositories offered", for "Repositories without a token" (401, no name, GitHub not asked), and for an outage followed by a recovery.
- [x] 1.2 Turn the Repository field for a new project into the picker, for both workflows (design 5, 7, 8, 10, 11): loaded when the form opens, opened by click and focus, narrowed by typing, chosen by mouse, touch and keyboard, with the loading, "no match" and "nothing to choose" texts. Without a list it is the plain text field of today. Describe it in the README where adding a project is explained. Verify with tests of the picker's rules for the scenarios of "Narrow the list by typing", "Choose with mouse, keyboard or touch", "Names that are not on the list", "Open the list before typing" and "Nothing to choose from", with an HTTP test for "Repository taken after the list was loaded", and with a browser walkthrough and screenshots (open, narrowed, no match, after a rejection) at 1400x900 and 390x844.

## 2. Say why there is no list

- [ ] 2.1 Show at the field why the list is missing (design 6, 9): the button to enter the access token, GitHub's failure, and the restart of an older factory; try again on the next click. Reword the token dialog to "This needs the token". Say in the README that the field is plain text without the token. Verify with tests of the picker's rules for a 401, 404 and 500 reply, and with a browser walkthrough and screenshots of the scenarios of "Plain text when the list is not available" at both sizes, including that typed values stay and that saving doesn't ask for the token again.
