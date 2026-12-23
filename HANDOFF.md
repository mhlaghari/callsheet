# HANDOFF

The state of the project for the next session. Keep it short and current.

## 2026-12-23: own repository

Callsheet moved here from `stuntman` (branch `feat/callsheet`, folder
`stunterm/`), without its history. New work goes here. `README.md` covers use.

Not verified: Windows, a real iPhone, two linked computers, keys sent to cmux,
**Continue in a copy** for Codex.

Gotchas:
- `tailscale serve` also listens on port 4600. To stop the service, use the pid
  in `~/.stuntman/callsheet/node.json`, not whatever listens on the port.
- herdr-core sends several events in one frame, one per line.
- Codex outside cmux stores its threads as `vscode`, like the ChatGPT app.
  `originator` in the rollout tells them apart.
- The page tests use a small DOM stub that skips `patch()`. Check interface
  changes in a real window (`STUNTERM_FAKE=1`).

Next: try it on Windows and on an iPhone.
