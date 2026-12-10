# AutoQuestEnhanced — Unbound API port

This package keeps the original `AutoQuestEnhanced` class source and moves the
host integration into `src/compat.ts`.

## Changes limited to host integration
- CommonJS `module.exports` is replaced with a named ES-module export.
- The BetterDiscord `BdApi` surface is adapted to Unbound's `@unbound-app/api`.
- Settings are declared in Unbound's `settings.ts` and displayed by its generated panel.
- The original author attribution is retained.

## Compatibility caveats
This is a source-level port, not a device-tested release. Unbound runs in a
mobile React Native/Hermes environment; some original BetterDiscord browser
and desktop assumptions (DOM focus/visibility spoofing, desktop game/stream
presence, and writing updates into the desktop plugin folder) do not have a
direct Unbound equivalent. The update button therefore directs the user to
Unbound's Addons manager instead of writing into a BetterDiscord plugin folder.

The original QuestStore and internal Discord module shapes may also differ by
Discord build. The plugin may need runtime verification with Unbound's
Debugger before it can be considered working on a particular version.

## Build
```sh
bun install
bunx @unbound-app/cli build
```

Official docs:
- https://unbound.rip/docs/developer/getting-started/first-plugin
- https://unbound.rip/docs/developer/getting-started/lifecycle
- https://unbound.rip/docs/developer/plugins/flux
- https://unbound.rip/docs/developer/plugins/feedback

## Publish from GitHub on an iPhone

1. Create a **public** GitHub repository named `AutoQuestEnhanced-Unbound`.
2. Upload the *contents* of this folder (not the ZIP file) to the repository root, keeping the `.github/workflows/build-and-publish.yml` path.
3. In the repository, open **Settings → Pages** and set the build/deployment source to **GitHub Actions**.
4. Open **Actions** and run **Build and publish Unbound plugin**, or push a commit to `main`.
5. Wait for both workflow jobs to finish successfully. The workflow checks that `dist/manifest.json` and `dist/index.js` exist before publishing.
6. The install URL will be `https://<your-github-username>.github.io/AutoQuestEnhanced-Unbound/manifest.json`.

The workflow publishes only the CLI build output from `dist/`. It does not make the plugin compatible by itself; a successful build is required. If the build fails, do not use the URL as an install source.
