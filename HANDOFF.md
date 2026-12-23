# HANDOFF

The state of the project for the next session. Keep it short and current.

## 2026-12-24: first use on Windows

Callsheet ran from source on Windows 11 for a day of real work. `README.md`
covers use.

Works on Windows: the window, the session list, reading a conversation, the
Docs view, and resuming Claude sessions in herdr. The sessions keep running
when the window closes.

Not verified: sending a reply on Windows, **Continue in a copy**, the Issues
and Browser views on Windows, a real iPhone, two linked computers, keys sent to
cmux.

### Fixed

- **Text could not be selected or copied.** `body { user-select: none }` in
  `src/renderer/style.css` covered the whole window. Messages and documents now
  allow selection. Checked in a real demo window: select, wait for a live
  update, Ctrl+C.

### Open problems, in the order to fix them

1. **Pictures cannot be added.** There are two causes:
   - The reply box is a text field, and `send` in `src/web/api.js` posts only
     `{ text }`. Nothing handles a pasted or dropped file.
   - In the Terminals view, `attachKeyHandler` in `src/renderer/renderer.js`
     takes Ctrl+V and calls `paste`, which is `clipboard.readText()` in
     `src/main/app.js`. A picture gives an empty string, so nothing happens and
     the agent never sees the key.

   Idea: save the picture to a private folder under `~/.stuntman/callsheet` and
   send its full path in the message, because agents on this computer can open
   a file by path. Check the type and size, and choose the file name in the
   service. A linked computer needs the file copied to it first.
   Done when: a screenshot pasted or dropped in the reply box reaches a Claude
   session, and Ctrl+V with a picture works in the Terminals view.
2. **Copying needs more than Ctrl+C.** There is no right-click menu on messages
   and no Copy button on a message or code block. Permission text, tool steps
   and the text of an agent question still need a check.
3. **Links do not open.** `src/main/app.js` denies every new window and blocks
   navigation, and nothing passes the address to `shell.openExternal`. Allow
   only `http` and `https`.
4. **File names are not links.** An agent often answers with a path such as
   `docs/report.md`. `src/web/markdown-view.js` makes links only from
   `[label](url)`. Open the file in the Docs view. `GET /v1/docs` resolves a
   relative path only when `project` is given, not with `session`
   (`src/node/routes/inspect.js`). Resolve it against the session folder too,
   and keep the allowed-folder check.
5. **Move to Callsheet fails on Windows.** The button shows, but
   `src/node/move.js` rejects `win32`. It also needs `/bin/ps` and `SIGTERM`.
   Hide the button until it works. Do not end Claude with `taskkill /F`: Claude
   then leaves mouse reporting on, and the old terminal prints codes such as
   `[555;192;8M` when the mouse moves.
6. **Terminal sessions of Codex, LLH and Antigravity are missing on Windows.**
   `src/node/adapters/cli.js` skips them on `win32`.
7. **OpenCode sessions are missing.** `src/node/adapters/opencode.js` expects an
   array or `{ sessions }`. The API now returns `{ data, cursor }`. On Windows
   the default `opencode` command may also not start through `execFile`; set
   `CS_OPENCODE` to the full path of the `.exe`. List only recent sessions,
   because the history can hold many short test runs.
8. **A resumed session can stop at "Trust this folder?".** It then waits in the
   Terminals view and is missing from the session list. Show it as waiting.
9. **Setup on Windows.** `npm ci` did not fetch Electron. This did:
   `npx --no-install install-electron`.
10. **Two tests fail on Windows** (439 of 441 pass). `readDoc` creates a symlink,
    which needs a special right. `createWorktree` gets `C:/Users/...` from git
    and expects `C:\Users\...`, also with a short folder name. Check whether the
    slashes cause trouble outside the test, where roots are compared.

### Gotchas

- `tailscale serve` also listens on port 4600. To stop the service, use the pid
  in `~/.stuntman/callsheet/node.json`, not whatever listens on the port.
- herdr-core sends several events in one frame, one per line.
- Codex outside cmux stores its threads as `vscode`, like the ChatGPT app.
  `originator` in the rollout tells them apart.
- The page tests use a small DOM stub that skips `patch()`. Check interface
  changes in a real window (`STUNTERM_FAKE=1`). For a second window beside the
  real one, also set `CS_HOME`, `CS_PORT` and `STUNTERM_HOME`, and pass
  `--user-data-dir`.
- The page does not draw while its window is hidden, so a hidden test window
  looks blank.
- A change in `src/renderer` or `src/web` needs a window reload. A change in
  `src/node` needs a restart of the service, which outlives the window.

### History

Callsheet moved here from `stuntman` (branch `feat/callsheet`, folder
`stunterm/`) on 2026-12-23, without its history. New work goes here.

Next: problem 1 (pictures), then 2 to 4, because they block daily use. Then
problem 5.
