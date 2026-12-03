![ORACLE-01 terminal banner](docs/w-tec-sys.svg)

# pi-oracle

**Session retrospectives for [Pi](https://pi.dev).** Use `/retro` to see where coding-agent sessions got stuck, repeated work, or needed correction. For reviewing committed code instead, see [Black Casebook](https://github.com/DevDyhrberg/pi-black-casebook).

## Quick start

1. With Pi installed, install Oracle from the stable release branch:

   ```sh
   pi install git:github.com/DevDyhrberg/pi-oracle@stable
   ```

2. Start Pi in a project with an existing session, or run `/reload` if Pi is already open there.
3. Run `/retro` and choose **Select a session**. Start with a session you're comfortable sending excerpts from to Pi's configured model provider. See [Data and privacy](#data-and-privacy).
4. Read the summary and press `Ctrl+O` to expand the report. You can inspect the evidence or skip any suggested change. Reviewing a session doesn't edit your project.

Pi extensions run with your permissions, so review the source before installing. To pick up future stable releases, run `pi update --extensions`.

## Review more sessions

Choose **Latest 10 sessions** to review several sessions from the current project, or **Latest 10 sessions without a saved review** to skip snapshots that already have a saved score and fill the batch with older unreviewed sessions. Sessions with new work or no saved score can still be selected.

To bypass the picker, run `/retro /path/to/session.jsonl`. `/retro` and `/retro verify` both require Pi's terminal UI.

### Read the report

Each session is scored on **efficiency**, **instruction compliance**, and **human effort**. The labels are `good` (1), `acceptable` (0.8), `poor` (0.4), and `severe` (0.2). `insufficient_evidence` and `not_applicable` are unscored. There is no overall grade, and missing historical instructions are not treated as violations. For human effort, one material, avoidable correction can count as `poor`; a minor clarification or a genuine change in scope does not.

Oracle checks the model's response and citations before using them. Cited observations can support a preventive change even when the session scores well. Oracle looks for a concrete way to reduce avoidable friction, not for something to change in every session. Read the cited evidence: a score describes the session, not developer productivity or why the problem happened. An unreadable source or failed score is reported as an error, not given a grade.

An empty result does not mean the session couldn't be improved. The summary distinguishes no cited observations, no supported change found, and finding generation failure. Expand the report to see cited observations and evidence limitations.

A cached evaluation is reusable only when the source fingerprint, rubric, prompt version, evidence selection version, and judge identity match. If scoring is cancelled, the saved report may be incomplete. If the report can't be saved, Oracle won't offer implementation actions.

### Act on a finding (optional)

The action picker explains what happened, why it matters, and what to change. **Inspect cited evidence** shows the observation that supports the finding, with a session excerpt where available. **Review target** is a separate, read-only check of the file that would be edited today. It does not decide whether the finding is already covered. You can skip the finding or continue to draft review without writing anything.

| Action | What you approve |
| --- | --- |
| **Rule or skill** | Review the exact draft before approving the write. Project and global targets are supported. Global inspection requires its own permission, separate from approval to write. |
| **Tool plan** | Review and approve the Markdown draft. This saves a document; it does not build or install anything. |
| **Check** | Separately approve adding one opt-in `retro:check:*` script to the project's existing `package.json`. Existing scripts and other files are not writable in this turn, and the script is not run automatically. There is no exact final diff to approve in advance. |

CI, deployment, hooks, and remote changes are proposals only. Implementation cannot run shell commands or query external systems. The configured model call is separate: Oracle asks before sending session evidence for review.

The full colored diff appears above the approval prompt in Pi's transcript. Scroll back to review it; after deciding, use Pi's expand-output shortcut (usually `Ctrl+O`) to reopen it while it is still in memory. The session entry holds only a reference, not the diff. The draft stays in the private report and the preview is not sent to the model.

Declining leaves the target unchanged. Oracle rechecks the target before publishing, but the preview is not a lock against other processes. Back up guidance before approving; if you need to undo an edit, restore it manually. `pi remove <source>` removes the package declaration, not any edits. If an apply fails or is interrupted, check the target and report before retrying: a file may have changed even if Oracle couldn't save the result.

## Follow up on a change

Run `/retro verify`, choose a recorded change and later project sessions, then read the observations and cited excerpts in the original report. This never runs automatically. To review a file literally named `verify`, use `/retro ./verify`.

**Historical exposure is unverified.** Pi 1.7.0 stores rendered prompt text, not independent evidence that a specific file version was loaded. Oracle therefore reports exposure as unknown, even if the change appears in the prompt text. Supporting verified exposure requires Pi session records that identify the exact file version loaded and when, plus an Oracle verifier that checks it matches the applied change and was loaded before the cited behavior. A qualifying outcome requires both an opportunity to observe the behavior and verified exposure. An applied edit or a missing recurrence does not establish effectiveness.

## Data and privacy

Scoring, finding synthesis, drafting, and follow-up use tool-free requests to Pi's configured model provider, which may be remote. Scoring sends bounded session excerpts; synthesis sends validated observations; drafting sends cited evidence and inspected guidance; follow-up sends later excerpts and details of the recorded change. Try synthetic or approved sessions first, and only select data you're willing to send to that provider.

Reports are saved as `retro/<project-key>/runs/<run-id>/report.json` and change records as `retro/<project-key>/interventions/<intervention-id>.json`, under `~/.pi/agent` or `PI_CODING_AGENT_DIR` if configured. There is no database. Oracle doesn't upload these files automatically, but reports can contain excerpts and guidance, so inspect them before sharing. Only sessions still available in Pi's local files can be picked.

### Prune saved reports

If the project already has **20 or more stored reports**, `/retro` shows the count and suggests `/retro prune` before scoring starts. If the run reaches the threshold, the reminder appears when the report is saved instead. Nothing is deleted automatically.

Run `/retro prune` in an idle Pi terminal to preview how many reports and bytes would be removed. Oracle keeps the newest **10** runs, reports created or updated in the last **30 days**, implementation and follow-up history, recovery data, and reports referenced by another run. If it can't read a report or intervention record safely, it won't prune. After confirmation, eligible reports and their stored scores and evidence are permanently deleted. Pi sessions, project files, and other projects' reports are unaffected. To review a file literally named `prune`, use `/retro ./prune`.

## Cutting a release

On GitHub, open **Actions → Release → Run workflow** and leave the branch set to `main`. Choose `patch`, `minor`, or `major` to bump the version, or `current` if the version was already bumped but not released. The workflow runs CI checks before pushing the version bump (if any) and tag, publishes a GitHub Release with generated notes, and then advances `stable` to the released commit. It does not publish to npm.

You can also push a `vX.Y.Z` tag yourself; it must match `package.json` at the tagged commit. The workflow never force-pushes `stable`, so a release from older or divergent history cannot move it backward or sideways. If the tag was pushed but publication or the `stable` update failed, retry from that tag without bumping the version again: `gh workflow run release.yml --ref vX.Y.Z`.

## Development and verification

To load a local checkout in Pi, run `pi install .` from the repository root.

```sh
npm ci
npm run typecheck
npm run check
node scripts/check-retro-pipeline.mjs
```

Automated checks use synthetic sessions and mocked models. They cover the workflow and direct extension loading through Pi's `loadExtensions`, not full installed-Pi startup. A separate manual walkthrough in a disposable Pi 1.7.0 profile checked package discovery, startup and `/reload`, preview and apply, and follow-up with unknown exposure. Neither check establishes live-model accuracy or historical exposure.
