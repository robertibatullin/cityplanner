---
name: close
description: "Close the session: test, record findings, bump version, commit, push. Use when Robert says /close or asks to close, finish or wrap up the session."
---
1. Run `npm test` and `npm run typecheck` with PowerShell, if not already done. If anything fails, stop and report.
2. Update TODO.md: remove done items, record open questions and deferred work for the next session. Update docs/ARCHITECTURE.md if the session changed what it says.
3. Bump the patch version in package.json (and package-lock.json, if it has one). Keep the encoding (no BOM, keep line endings).
4. git add, then commit with message 'vX.Y.Z: <summary of session work>'.
5. git push. Report the version and the test count.
