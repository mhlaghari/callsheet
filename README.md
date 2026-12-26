<p align="center"><img src="src/web/icon-192.png" width="96" alt="Callsheet icon"></p>

# Callsheet

**One window for every coding agent you run. On your desk and on your phone.**

You start one agent in a terminal, another in an app, a third on the office
computer. An hour later one of them has waited 50 minutes for a "yes", and you
no longer know which. Callsheet finds the sessions you already have, puts the
ones that wait for you at the top, and lets you answer from one place.

On a film set, the call sheet says who is working today, where, and what is
next. This one does that for your agents.

![The Agents page: a session that needs a permission, and all others grouped by project](docs/agents.png)

## Why it is useful

- **You see who waits for you.** *Needs you*, *Your turn*, *Working* and
  *Stopped* are always counted on top.
- **You keep your own tools.** Claude Code, Codex, Antigravity, OpenCode and
  LLH, in the terminals you already use. No new agent and no new account.
- **You answer where you are.** Reply, allow a command or start an agent from
  the desktop, from your phone, or from another computer.
- **You clear your list.** *Done* puts a session away until something new
  happens. *Snooze* brings it back in an hour, tomorrow or when it asks.
- **You remember every project.** The next step, unsaved changes and two weeks
  of activity, also after an agent deleted its old conversations.
- **It stays with you.** Everything runs on your computers. Callsheet has no
  server of its own.

```mermaid
flowchart LR
  subgraph A[Your computer]
    T[Agents in your terminals] <--> C[Callsheet]
  end
  subgraph B[Your other computer]
    U[Agents there] <--> D[Callsheet]
  end
  C <-->|your Tailscale network| D
  C <--> W[Desktop window]
  C <-->|your Tailscale network| P[Phone app]
```

### Every project on one page

![The Projects page: one card for each project with its next step, state and activity](docs/projects.png)

### The phone app

![The phone app: the list, a conversation with an Allow button, and the projects](docs/phone.png)

The pictures show invented projects.

## What to expect

This is an early preview. It is used on a Mac and on Windows 11.

| | Mac | Windows |
| --- | --- | --- |
| Find sessions in any terminal | Claude Code, Codex, LLH, Antigravity | Claude Code |
| Reply to sessions | in herdr-core and cmux | in herdr-core, and Claude in an ordinary terminal |
| Start agents, Terminals view | with herdr-core | with herdr-core |

The phone app was tested in a phone-sized browser, not yet on a real iPhone.
`HANDOFF.md` lists the known gaps.

## Run

You need Git, Python 3, [Node](https://nodejs.org) 22.13 or newer, and the
agent tools you use. Starting agents and the Terminals view also need
herdr-core (`hc`). Replies to sessions in cmux work without it, on a Mac.

```sh
git clone https://github.com/mhlaghari/callsheet.git
cd callsheet
npm ci
npm start
```

Run one Callsheet window at a time, and close herdr-app while it is open: two
viewers resize the same terminals.

## Everyday use

- **Pictures:** paste or drop one in the reply box, or choose **+**. In
  Terminals, paste it as you paste text. Callsheet saves it in
  `~/.stuntman/callsheet/pictures` and sends the agent its path.
- **Copy:** select text, right-click, or use **Copy** on a message or code block.
- **Links:** web links open in Callsheet's own browser, beside your work. That
  includes links in Terminals. To use your default browser, right-click a link
  in a conversation, or choose **↗** in the browser bar. Some sites, such as
  Google, refuse a login outside a normal browser. A Markdown file name opens in
  Docs.
- **Sidebar:** drag its edge to resize it. Double-click the edge to reset it.

## Start a session

Choose **New session** (Cmd/Ctrl+N) or the **+** beside a project. Write the
task, then pick an agent and a folder. herdr-core must be connected.

**Work in an isolated copy** creates a git worktree on a new branch, so two
agents in one project cannot overwrite each other. It is ticked for you when
another agent is busy in that project. Worktrees live in
`~/.stuntman/callsheet/worktrees/<repo>/<branch>`. They start from the last
commit, without uncommitted changes or ignored files such as `node_modules`.
Callsheet never removes them. Merge the branch, then run
`git worktree remove <path>` in the project.

## Which agents appear

On a Mac, sessions you started in any terminal appear by themselves: Claude
Code, Codex, LLH and Antigravity. So do Codex threads of the ChatGPT app from
the last 24 hours. Those are read-only: reply in that app, or choose
**Continue in a copy**. If two Codex terminals share a folder and Codex runs
through its background server, the conversations cannot be told apart. The
rows then show the terminal text only.

When an agent in herdr-core or cmux waits at a question, its terminal screen
appears with buttons for the choices and keys. A key is sent only if the
screen is still the one you saw.

## Projects

**Projects** has one card for each project an agent worked in. **Now** holds
the ones that need you, wait for your turn or have a working agent. After them
come this week, earlier and archived. A card shows the next step (or how the
last conversation ended), unsaved and unpushed changes, and one bar per day for
the commits and sessions of the last 14 days.

The cards are saved in `~/.stuntman/callsheet/projects.json`, so they stay when
an agent deletes its old conversations. Text shown there can also be read on a
paired phone.

The first scan goes back 30 days. In `~/.stuntman/callsheet/config.json`,
`projectsSince` sets another date, and `projectNotes` names a folder of
`<project>.md` files whose `description:` line replaces the README text.

### One project

Click a card or a project name. The page shows the next step from the project's
own notes, its agents, Git state, notes and recent sessions. **Start an agent on
this** opens a new session with that next step. **Pin** keeps the project at
the top. **Archive** moves it to the end of the page.

## Phone and other computers

Choose **Devices** in the sidebar, then **Connect phone** for a QR code. The
phone needs the Tailscale app on the same account. The button publishes port
4600 inside your tailnet with `tailscale serve`; other logins are refused.

To install the app on an iPhone:

1. Scan the code. Safari opens Callsheet.
2. Tap **Share**, then **Add to Home Screen**.
3. Open Callsheet from the home screen and enter the code there. An iPhone does
   not share the login between Safari and the app.
4. In **Settings**, turn on **Notifications**.

A paired phone can read, reply, press the choice keys and start agents, but only
in folders that are already projects. Slide a row to the left for Done and
Snooze.

**Notifications** arrive when an agent has waited for you for 20 seconds, so you
can answer at the desk first. **Finished agents too** adds the ones that are
your turn. Their text is encrypted on your computer for that one phone. The push
service of Apple, Google, Mozilla or Microsoft passes it on and cannot read it.

For another computer, install Callsheet and Tailscale there and choose
**Show address and code**. Enter both on this computer. The Mac must be awake
and the Callsheet service must run. It does not start at login; to add that,
see `tools/cs-service.js`.

## The list

Each session has one place: under its project. Reading it, answering it or a new
state does not move it. New sessions enter at the top of their project.
**Newest first** sorts everything again. Pinned projects stay on top.

The four buttons above the list show only one kind, still grouped by project:

| | |
| --- | --- |
| **Needs you** | It asks something, or it failed |
| **Your turn** | It finished, and you have not opened it since |
| **Working** | It is busy |
| **Stopped** | Its program is gone. You can still read it. **Continue** starts it again on its own computer |

A stopped agent stays for two days. One that ran for less than two minutes is
not kept. Sessions without news for two days fold away under **Older**, and
projects under **Quiet projects**. The arrow before a project name folds it; the
marks and counts stay visible.

**Done** (the check mark) folds a session away until it has something new.
**Snooze** (the clock) does it until the time you choose. It comes back earlier
if it asks something or fails, but not when it only finishes.

### Combine projects

- **One session:** the folder button moves it to another project, or to a new one.
- **A whole folder:** open its project page and press **Combine**. Folders under
  one name are one project in the list and one card on the Projects page.

No files move on disk. Folders with the same name on two computers are together
from the start. This computer keeps what you combine, snooze and finish, so its
paired phones show the same. A linked computer keeps its own.

## Read Claude sessions

Claude conversations come from the transcripts in `~/.claude/projects`,
including sessions started in another terminal app.

On a Mac you can reply to sessions that run in herdr-core or in cmux. For
cmux, Callsheet pastes your message into that session's own panel and submits
it. It first checks that the agent is still running there. If it is not,
nothing is sent. A half-typed draft in the panel may be sent along with your
message, so clear it first. Sessions in other terminal apps are read-only.

On Windows you can reply to sessions in herdr-core, and to Claude sessions in
an ordinary terminal. For those, Callsheet types into that terminal with a
small Python helper (`src/node/windows_console.py`). The same checks and the
same warning about drafts apply. A terminal opened as administrator refuses.
Claude background sessions have a hidden terminal and take a reply the same way;
that part is not tested on Windows yet.
Sessions that Remote Control started without a terminal stay read-only: reply
to those in the Claude app.

**Continue in a copy** forks the conversation into a new terminal and leaves
the original alone. Paired devices can read these transcripts too.

**Move to Callsheet** closes an idle Claude or Codex session in its own terminal and
resumes the same conversation in herdr-core. After that you can close the old
terminal. herdr-core keeps the session running when Callsheet is closed.
Text typed in the old terminal but not sent is lost, and so are the options
the agent was started with. LLH has no move, because it would lose its profile.
Callsheet refuses the move if the agent is busy, has
a background command running, or has no saved conversation for that folder.

A **Remote** label marks a session with a Remote Control link. The label comes
from Claude's local session file, which does not say if the link is still live.

## Search

Open **Search** with Cmd+K on Mac or Ctrl+K on Windows. Live sessions appear
immediately. Enter opens the first result. **Next request** or Cmd/Ctrl+Shift+U
cycles through waiting agents, oldest first. Drafts stay in memory per session
until sent or the window closes. Switching to another view pauses the dashboard.

History search covers local Codex index entries, the 80 most recently modified
Claude session files, Antigravity metadata returned by its most recent session
list, and configured vault notes. OpenCode and LLH appear in live search.
A local desktop can resume a historical conversation through herdr-core when
its folder is known. Remote sessions stay on their original computer. Use
Node 22.13+ for the optional read-only Codex SQLite folder lookup.

The desktop subscribes to events and checks for missed changes every 15 seconds.
Agent tools without hooks refresh on independent schedules. An empty provider
can take up to a minute to appear. Search snapshots expire after 30 seconds.
The background service stays available for paired devices after the window closes.

To measure search and session switching offline, run `node tools/cs-bench.js`.
It creates its own synthetic history and deletes it on exit. For a comparison,
pass the path to an earlier copy of the `src` directory as the first argument.

## Continue a task in another agent

Choose **Hand off** on a session with a working folder. Review the task, latest
agent reply, unresolved request, recent project notes and Git status. Callsheet
uses the context available on that host. It skips raw terminal output. You can
add an in-progress board issue and edit the next step. Check for secrets and
make sure the original agent has stopped editing before starting another one.

- On the host desktop, start Claude Code, Codex, Antigravity or OpenCode via
  herdr-core. The chosen CLI must be installed. Callsheet passes the path of a
  private Markdown file to the new CLI. If its sandbox cannot read that file,
  copy the draft into the agent yourself.
- A paired device can send to an idle, writable agent in the same folder on
  the source host. **Copy** also works without a destination. Changing agents
  leaves the original session open. Callsheet does not synchronize checkouts.
- Task type and recent quota readings determine the suggested destination.
  Change either selector before sending. CL means Claude and CX* means a Codex
  snapshot. The lower of the two remaining quota windows determines headroom.
  Stale or missing readings contribute no capacity estimate. The suggestion
  makes no model request.
- Preview IDs expire after 30 minutes and can be sent once. Sent notes and
  task links live in the host's Callsheet state directory, which defaults to
  `~/.stuntman/callsheet`. The history keeps up to 50 handoffs. The audit log
  contains identifiers only. Redaction is best effort.

## Catch up and focus

**Briefing** shows current requests first, then worker failures, completions,
agent stops, handoffs and ended sessions. It starts at the last 6 pm in the
viewer's time zone. Select 24 hours or seven days to go further back. The
report uses the last 512 KiB of the worker ledger and recent recorded events,
up to 500 results per machine. Hook events require the corresponding hook to
have been active. An agent stopping does not establish that a task passed.

Focus keeps this project's sessions, errors and requests for input visible.
Registered projects with matching keys share the view across machines. Other
folders use the selected working directory and its descendants. Turn it on from
Search with **Show only this project**. **Show all** returns to all sessions.

## Build private desktop previews

Install the app dependencies with `npm ci` first. The packaging tools have
their own lockfile.

```sh
npm ci --prefix packaging
npm run dist:mac
npm run dist:win
```

The build stages the application in a temporary directory and copies the
finished installers to `release/`. The Mac target builds an ad hoc signed
Apple Silicon DMG on macOS. The Windows target builds a per-user x64 NSIS
installer. Preview builds use the stock icon, skip publishing and have no
Developer ID notarization or Windows publisher signature. Test the EXE on
a Windows machine before distribution.

The desktop uses Electron's bundled Node runtime for the local service.
`CS_NODE` overrides it. Install herdr-core for terminal features, Python 3
for Issues, Git for repository context, and the agent CLIs you intend to use.
The installer leaves agent sessions, hooks, account setup and device pairing
alone. A running service is reused. Closing the window may leave the service
running for paired clients. Run one desktop viewer at a time.

## Testing without your live terminals

```bash
npm test                                                  # unit tests, fake hc
python3 -m unittest discover -s tests                     # issue board
STUNTERM_FAKE=1 npm start                                 # run against the fake hc
STUNTERM_FAKE=1 STUNTERM_SMOKE=<png path> npm start       # + a screenshot, then quit
```

- `STUNTERM_FAKE=1` runs `test/fake-hc.js` instead of the real `hc`. Never
  start the app without it on a machine with live terminals: two viewers
  resize the same terminal.
- `STUNTERM_SMOKE=<png path>` captures the window 2 s after the first state
  with a project, writes the PNG, and quits 0 (quit 1 after 20 s without
  one). `STUNTERM_SMOKE_TERMINAL=<address>` selects that terminal first.

## Gotcha

An agent started in herdr-core gets the login context herdr-core was started
in. If that was a background session, the macOS keychain refuses it, and LLH
stops with "API key auth failed". Restart herdr-core from a normal terminal.
That ends every session inside it.

## History and license

Callsheet grew out of [stuntman](https://github.com/mhlaghari/stuntman), where
its window was called Stunterm. Some names in the code and the
`~/.stuntman/callsheet` data folder still say so.

MIT. The bundled Geist Mono font uses the SIL Open Font License, see
`src/web/geist-OFL.txt`.
