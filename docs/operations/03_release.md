# Release Runbook

Installers are built on the maintainers' own machines and published with
[`joca/scripts/publicar-versao.sh`](../../joca/scripts/publicar-versao.sh); see
[ATUALIZAR.md](../joca/ATUALIZAR.md). GitHub only runs the checks in `.github/workflows/ci.yml`.

## Critical release invariants

- **Node pin:** `engines.node` in root `package.json` must stay exact (Node SEA builds reject mismatches).
- **Managed policy fixtures:** `apps/server/src/policy/fixtures/v*.json` are frozen policy snapshots from shipped releases—never edit or delete their keys on schema changes. On each stable release, copy `apps/server/src/policy/fixtures/current.json` to `vX.Y.Z.json` and freeze any new Windows Group Policy names in `apps/server/src/policy/policyTemplates.test.ts`.

## Windows payload topology and update validation

Windows packages the bundled server and its unpacked native modules in `resources/server.asar` (+ `server.asar.unpacked`) and embeds the matching-architecture Linux CLI archive as `resources/wsl-runtime.tar.gz` + SHA-256 sidecar (passed via `--wsl-runtime`). Avoid whole-package smart unpacking (keeps unpacked file counts and NSIS differential blockmaps bounded). `scripts/build-desktop-artifact.ts` enforces all structural, native-load, and WSL archive checks at build time.
