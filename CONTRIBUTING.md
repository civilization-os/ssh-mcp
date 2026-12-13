# Contributing to SSH-MCP Desktop

Contributions that improve the reliability of interactive SSH sessions, operator control, MCP interoperability, and remote administration are welcome. You can also help by reporting reproducible issues, improving documentation, or translating user-facing text.

## Development setup

The packaged desktop application targets Windows 10/11 x64. The documented development prerequisites are Node.js 20.19 or newer and npm.

```powershell
git clone https://github.com/civilization-os/ssh-mcp.git
cd ssh-mcp
npm install
npm --prefix ui install
npm --prefix ui run lint
npm run typecheck
npm test
npm run desktop:dev
```

Use the current `README.md`, `README.zh-CN.md`, and `package.json` scripts as the source of truth if the setup changes. Run `npm run build` for a production build, and `npm run desktop:dist` for a local Windows installer when relevant.

## Working on a change

1. For a substantial change, open an issue or discuss the intended behavior before starting.
2. Create a focused branch from `main`. Keep unrelated formatting and generated-file changes out of the diff.
3. Add or update tests for changed behavior where practical. Run UI lint, type checking, and tests before opening a pull request.
4. Update both language versions of the README or relevant documentation when user-facing behavior or the MCP tool contract changes.
5. Open a pull request describing the problem, the change, and the evidence used to verify it. Mention limitations or checks that were not run.

## Testing interactive behavior

Use mock connections or disposable SSH hosts that you own or are explicitly authorized to operate. For changes involving the shared PTY, exercise terminal rendering, incremental reads, interactive input, and switching control between a human and an agent. For runtime or authorization changes, check both enabled and disabled states and app shutdown. For SFTP changes, verify error handling, path behavior, and interrupted transfers where applicable.

Do not include actual secrets, connection profiles, production logs, or private infrastructure addresses in tests, screenshots, or pull requests. Report security-sensitive issues using [SECURITY.md](SECURITY.md).

## Review and releases

The maintainer may request tests or revisions before merging. The README describes the tag-based Desktop release workflow; version changes should be coordinated with the maintainer. Do not create release tags or publish packages as part of an unrelated contribution.
