# HANDOFF

The state of the project for the next session. Keep it short and current.

## To do on a linked Windows computer

For the agent there, when its owner asks for it:

1. Check that this folder has no uncommitted changes. Then run `git pull` on
   `main` and `npm install`.
2. Restart Callsheet: its window, and the service with the pid in
   `~/.stuntman/callsheet/node.json`. Start it with the owner's normal settings.
   Do not close terminals or agent sessions.
3. Open **Projects** at once. The first scan may take some seconds. During the
   scan, the session list must still answer. Report how long both took.
4. Check that project cards show activity bars.

Do not type into real sessions, change security settings, or use administrator
rights. Report the result to the owner. Remove this section when it is done.

## 2026-12-26: one project tree, Stopped, combined projects

On the branch `feat/one-project-tree`. Designed with Codex and Antigravity, and
both reviewed the change. Checked in a real window and a phone-sized browser with
simulated agents. **Not checked:** **Continue** on a real stopped agent, and
Stopped on Windows.

- **The list:** `renderQueue`, `sections` and `keepOrder` in `src/web/view.js`.
  The page keeps the order in `state.order`; only new rows and **Newest first**
  change it. A filter (`state.only`) keeps the rows that you read or answer.
- **Stopped:** `src/node/ended.js` remembers running agents in `ended.json`. A
  row stops only when its process is gone, not when a list misses it. Claude also
  lists background sessions without a process; `mapStatus` reads their `state`.
- **Combined projects:** `src/node/groups.js`, `groups.json`, `POST /v1/groups`.
  Kept where you look, like `later.json`.
- **Kept on purpose:** folders with the same name are one section, also when they
  are different projects.
- A linked computer shows Stopped only after it has this version.

## 2026-12-26: Done and Snooze, Projects page, phone app

On `main`. Checked in a real window and a phone-sized browser with
simulated agents. **Not checked:** a real iPhone and a real notification. A reply
to a throwaway background session on Windows arrived complete, with one line and
with two.

- **Done and Snooze:** `src/node/later.js` keeps the list in `later.json` on the
  computer you look at. It compares with the session's own time, because the
  clock of a linked computer can differ. `POST /v1/sessions/:id/later`.
- **Projects** is its own page (rail, phone tab). `src/node/catalog.js` adds Git
  state and 14 days of activity. Git makes a scan take seconds with many
  repositories, so the route answers after 2 seconds with the saved cards and
  sends `project.upsert` when the scan ends. A linked computer must answer
  within 4 seconds. On Windows the first scan after a start took 13 seconds with
  38 projects, because each new folder waits for Git; later scans take 2.
- **Phone app:** `src/web/phone.js`, `sw.js`, icons made from `icon.svg`. The
  service worker stores the page files only, never conversations.
- **Notifications:** `src/node/push.js`, Web Push without a library. Checked
  against the example in RFC 8291. Only known push services are accepted.
- **Links** open in the built-in browser, not the default one: `browser:link`
  from `src/main/app.js`, and `@xterm/addon-web-links` in Terminals. The browser
  has no tabs, so new-tab links load in place. Pages get no camera, microphone,
  location or notifications (`guardPage`).
- **Background sessions on Windows** (`kind: "bg"`) now get the reply box. The
  helper is the same as for an ordinary terminal.

Next step: try the phone app and one notification on a real iPhone.

## 2026-12-25: reply to Claude in an ordinary Windows terminal

Tested on Windows 11 with throwaway sessions: a one-line reply, a reply with
line breaks, a permission question and its refusal of a new message. Not tested:
a picture, the choice keys pressed from the window, a reply from a linked
computer.

- `src/node/adapters/console.js` gives Claude sessions in a normal Windows
  terminal a reply box, and the choice keys for an open question. It runs
  `src/node/windows_console.py`, which attaches to the console of that one
  process and writes key events (a bracketed paste, then Enter).
- Before it types it checks that Claude's session file exists and has no open
  question, and that the process is still Claude and not a later process with
  the same number.
- A turn that is over while a background command still runs now shows as idle.
  `claude agents --json` calls it busy; the session file says `shell`.

Known limits:

- Sessions that `claude remote-control` starts run with `--print` and have no
  terminal. They cannot get a reply this way.
- A send during an open question returns `unsupported`, not `dialog_open`.
- After a cancelled question the session showed as waiting for about 14 seconds.
- Emoji in the screen text show as a replacement character.

## 2026-12-25: pictures, copy, links and a new look

Checked in a real window on a Mac with simulated
agents. A picture path sent through herdr-core was read correctly by Claude Code
and by Codex. Not checked: Windows, a real iPhone, a picture sent to a cmux
session or to a linked computer.

- **Pictures:** paste, drop or **+** in the reply box (`src/web/pictures.js`),
  and paste in Terminals. `src/node/pictures.js` saves the file. The agent gets
  its path. Saved pictures are never deleted. The New session dialog does not
  take pictures.
- **Copy:** right-click menu, and a Copy button on messages and code blocks. All
  text in a conversation can be selected.
- **Links:** web addresses open in a browser (see 2026-12-26). Markdown file names open in
  Docs, from the session folder, the repository or the document with the link.
  Other file types are not links.
- **Look:** the system font replaces Geist, text is larger, and both sidebars
  share one width that you drag (`src/web/side.js`, 240 to 640 px).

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

1. **Move to Callsheet fails on Windows.** The button shows, but
   `src/node/move.js` rejects `win32`. It also needs `/bin/ps` and `SIGTERM`.
   Hide the button until it works. Do not end Claude with `taskkill /F`: Claude
   then leaves mouse reporting on, and the old terminal prints codes such as
   `[555;192;8M` when the mouse moves.
2. **Terminal sessions of Codex, LLH and Antigravity are missing on Windows.**
   `src/node/adapters/cli.js` skips them on `win32`.
3. **OpenCode sessions are missing.** `src/node/adapters/opencode.js` expects an
   array or `{ sessions }`. The API now returns `{ data, cursor }`. On Windows
   the default `opencode` command may also not start through `execFile`; set
   `CS_OPENCODE` to the full path of the `.exe`. List only recent sessions,
   because the history can hold many short test runs.
4. **A resumed session can stop at "Trust this folder?".** It then waits in the
   Terminals view and is missing from the session list. Show it as waiting.
5. **Setup on Windows.** `npm ci` did not fetch Electron. This did:
   `npx --no-install install-electron`.
6. **Two tests fail on Windows** (439 of 441 pass). `readDoc` creates a symlink,
    which needs a special right. `createWorktree` gets `C:/Users/...` from git
    and expects `C:\Users\...`, also with a short folder name. Check whether the
    slashes cause trouble outside the test, where roots are compared.

### Gotchas

- Electron 45 has an asynchronous clipboard without `readImage`. `readText()`
  returns a promise.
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

Next: replies to Claude background sessions on Windows, then problem 1 (Move to
Callsheet).
