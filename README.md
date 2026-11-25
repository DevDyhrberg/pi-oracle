# Oracle

Oracle is a Pi extension for reviewing coding-agent sessions. Run `/retro` to review one session or the ten most recent sessions for the current workspace. Oracle scores selected sessions using the active Pi model, keeps local reports, and groups recurring findings into suggested improvements.

## Install from GitHub

Once the repository is published, replace `OWNER` with the GitHub account or organization that owns it:

```sh
pi install git:github.com/OWNER/oracle-pi
```

If you previously installed the development checkout, remove its entry after the GitHub install succeeds. Use `pi list` to find the old source, then pass it to `pi remove`. This unregisters a local-path install without deleting its source folder. Restart Pi and run `/retro`.

For a private repository, Git must already be able to authenticate to GitHub from the terminal where you run Pi.

## Session data

Oracle reads Pi session history. Evaluation can send selected session excerpts and tool output to your configured model provider. Local reports may also contain excerpts; do not commit or share them without reviewing their contents.

## Development

```sh
npm ci
npm run typecheck
npm run check
```

See the [retrospective improvement plan](docs/retro-improvements/README.md) for planned work.
