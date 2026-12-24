# Security

## Reporting a vulnerability

**Please don't open a public issue for a security problem.** Use GitHub's private reporting instead:
[Security → Report a vulnerability](../../security/advisories/new). Only the maintainers can see it.

Include what you found, how to reproduce it, and what an attacker could do with it. We'll answer within a week, keep
you informed, and credit you in the release notes if you wish.

## What matters most

Waver plays local files and talks to online services, so we care especially about:

- anything that lets a file, a playlist link or a web page run code or read files outside what Waver needs;
- escaping the renderer sandbox (`contextIsolation`, preload bridge, `waver://` protocol, IPC in `src/main/ipc.js`);
- the signed updates and the installer (`src/main/updater.js`, `src/main/update-signature.js`, `scripts/build-setup.mjs`).

## Supported versions

Only the latest release gets security fixes.
