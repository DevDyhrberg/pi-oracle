![WayneTech terminal: Oracle](docs/waynetech.svg)

# pi-oracle

**Session retrospectives for [Pi](https://pi.dev).** `pi-oracle` adds `/retro` to help you spot where coding-agent sessions got stuck, where you had to repeat yourself, and what you could change before the next session.

Part of **WayneTech**. For reviewing committed code, see [Black Casebook](https://github.com/DevDyhrberg/pi-black-casebook).

## Quick start

Install the extension from a terminal where `pi` is available:

```sh
pi install git:github.com/DevDyhrberg/pi-oracle
```

Open Pi in the same directory where you ran the sessions you want to review, with a model configured. If Pi is already open, run `/reload`. Then, when the agent is idle, run:

```text
/retro
```

Pick one session for a closer look, or review up to ten recent sessions to look for recurring problems. Oracle sends selected excerpts to your configured model provider; see [Session data](#session-data) before reviewing sensitive work.

Already cloned the repo? Run `pi install .` from its root instead. If you're switching from a local install to GitHub, use `pi list` to find the old source and `pi remove <old-source>` to unregister it after the GitHub install succeeds. This doesn't delete your checkout. If the GitHub repository is private, Git needs access from the terminal where you install it.

## How `/retro` works

1. **Scores each selected session.** Oracle uses your active Pi model to assess avoidable rework, adherence to instructions, and how much correction the user had to do. Missing historical instructions aren't counted as violations.
2. **Groups findings and cites the evidence.** Inspect cited excerpts before deciding whether the suggestion fits. For example, if several sessions stalled on the same test command, Oracle might suggest documenting the working command in the repo's instructions.
3. **Leaves implementation up to you.** Skip a finding or ask Pi to implement a suggested rule, skill, check, or tool plan. Scoring doesn't edit your project files. If you choose implementation, you're authorizing an agent turn, not approving an exact diff. Global changes require separate confirmation.

To bypass the picker, pass a Pi session file directly:

```text
/retro /path/to/session.jsonl
```

## Session data

Scoring can send selected session excerpts, including tool output, to your configured model provider. Oracle saves reports at `~/.pi/agent/retro/<project-key>/runs/<run-id>/report.json` by default, or under `PI_CODING_AGENT_DIR` if set. Reports may contain session excerpts; review them before sharing or committing them.

## Development

```sh
npm ci
npm run typecheck
npm run check
```

See the [retrospective improvement plan](docs/retro-improvements/README.md) for planned work.
