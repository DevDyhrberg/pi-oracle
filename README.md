![ORACLE-01 terminal banner](docs/w-tec-sys.svg)

# pi-oracle

**Session retrospectives for [Pi](https://pi.dev).** `pi-oracle` adds `/retro` to help identify where coding-agent sessions got stuck, repeated work, or needed correction—and to review possible guidance improvements.

For reviewing committed code, see [Black Casebook](https://github.com/DevDyhrberg/pi-black-casebook).

## Install and load

Install the package from a terminal where Pi is available:

```sh
pi install git:github.com/DevDyhrberg/pi-oracle
```

For a local checkout, run `pi install .` from its root. Review the package source before installing; Pi extensions run in-process with the host's permissions. Start (or restart) Pi in the project directory whose sessions you intend to review. If Pi is already open, run `/reload`. The package declares its extension and bundled skills through `package.json`; Pi package management handles installation and reload. `pi list` shows configured packages, and `pi remove <source>` removes a package declaration (not project edits previously approved through Oracle).

## Supported workflow

Oracle is a manual, TUI-based workflow. In an idle interactive Pi session, run `/retro` to select one session or review the available recent sessions, or specify a session file:

```text
/retro /path/to/session.jsonl
```

Review three per-session dimensions: efficiency, instruction compliance, and human effort. Each uses `good` (1), `acceptable` (0.8), `poor` (0.4), or `severe` (0.2); `insufficient_evidence` and `not_applicable` are null, not failures. A score below 0.5 is an extension-derived failure; there is no overall grade. Inspect cited evidence, grouped findings, and uncertainty. Missing historical instructions are not counted as violations. Compatible cached scores may be reused; changed source, rubric, selection, or effective judge identity prevents reuse. You may then inspect current guidance and stage a proposed rule, skill, or Markdown tool plan.

Rules and skills can target project or global guidance. Global scope requires its own explicit approval to inspect/select that scope; this does not approve drafting or writing. Any guidance write requires review of the exact staged preview and separate approval. Checks are repo-scope, agent-assisted work with separate approval; they are not exact preapproved diffs and their final diff is not guaranteed. Tool-plan approval saves a Markdown plan only—not implementation or installation. `/retro verify` is the explicit follow-up entry point: select a recorded intervention and later sessions, then inspect the reported observations and cited excerpts. It requires TUI mode; RPC is unsupported and fails closed before sending session data. Use `./verify` to select a file literally named `verify` rather than invoking the command.

Scoring describes observed session evidence, not productivity or causality. A score is not a verified intervention; a proposed edit is not an applied edit; an applied edit is not proof it was loaded or effective. Follow-up counts include only applicable outcomes with verified historical exposure. Unknown opportunity or exposure remains unknown and does not count as desired behavior, recurrence, or resolution. A missing recurrence is not proof a problem disappeared.

**Important Pi 1.7.0 limitation:** transcripts persist rendered prompt sections, but not independent per-file load provenance. Consequently `/retro verify` reports exposure as unknown, even when rendered text appears to contain the intervention. Verified exposure requires both (1) a host/session format that records independent per-file load provenance and (2) an Oracle verifier that validates that provenance against the applied intervention and cited behavior. Synthetic fixtures can exercise qualifying outcomes and proof validation, but they are not installed-Pi evidence of exposure or effectiveness. Gate C's verified-exposure requirement is not met on this host/version; do not treat synthetic qualifying outcomes as evidence that real sessions satisfy it.

## Evidence, model use, and local data

Oracle sends selected, bounded session excerpts to the model provider configured in Pi for per-session scoring, finding synthesis, proposal drafting, and follow-up classification. Drafting also includes the relevant cited evidence and inspected current guidance/target content; follow-up sends selected later-session evidence and intervention details. The configured provider may be remote; these calls are not guaranteed local or offline. Do not select sensitive sessions or guidance unless you accept that transmission. Evidence and model output are treated as untrusted; inspect citations and proposed content yourself.

Reports and intervention records are stored locally under `~/.pi/agent/retro/<project-key>/` (or under `PI_CODING_AGENT_DIR` when configured). Reports may contain excerpts; protect and inspect them before sharing. They are not automatically uploaded. Session availability and retention depend on Pi's local session files. Historical instructions are not inferred from today's files. Exact preview protects against stale target bytes, but does not make arbitrary agent-assisted checks exact or race-proof across processes.

If a run is cancelled or errors, inspect its report and target file before retrying; cancellation is not approval. A declined preview leaves target bytes unchanged, and an apply is recorded separately from any later verified command or observed behavior. Do not assume a draft or proposed action was applied. Before approval, make your own backup of existing guidance. If an approved edit is undesirable, manually restore that backup; removing or rolling back the extension does not revert prior edits. Keep the report/intervention evidence needed to understand what was changed. Reports are versioned and compatibility rules may prevent older score or follow-up data from being reused; inspect warnings rather than treating an unavailable cache as a new score.

## Reversible adoption

1. Back up the existing rule or skill you may edit.
2. Install/reload Oracle and try it first on synthetic or otherwise approved sessions.
3. Review evidence and score meanings; do not apply a suggestion solely because it recurs.
4. Inspect the full preview and destination, then explicitly approve or decline.
5. For follow-up, review selected later sessions and treat unsupported exposure as unknown.
6. To roll back, restore your backup manually, then remove the package with `pi remove <source>` if desired. Verify restored bytes yourself.

## Development and verification

```sh
npm ci
npm run typecheck
npm run check
node scripts/check-retro-pipeline.mjs
```

The automated scenarios use synthetic sessions and mocked judges/providers; they test deterministic orchestration, not model accuracy or real historical exposure. `npm run check` includes a direct Pi extension-loader integration fixture (`loadExtensions` against the checked-out extension), not a full installed-Pi startup walkthrough. Installed-Pi package discovery, TUI behavior, and reload checks are separate manual evidence and are recorded separately in the [Task 15 receipt](docs/retro-improvements/README.md#task-15-completion-receipt). Current limitations include model-judgment calibration, unknown Pi 1.7.0 historical exposure, unsupported RPC mode, source-retention limits, and cross-process filesystem races. No live-model quality claim is made.

See the [retrospective improvement plan](docs/retro-improvements/README.md) for implementation and verification receipts.
