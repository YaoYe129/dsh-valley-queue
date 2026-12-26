# Contributing

Thanks for looking. This is a small, dependency-free DSH plugin, and keeping it that way
is the main design constraint: no runtime dependencies, no build step, no bundler. Plain
ES modules run straight from the repository.

## Project layout

| Path | What lives there |
| --- | --- |
| `index.js` | Host entry: the eleven `valley_*` tools, the loopback HTTP routes and the scheduled-task bookkeeping. |
| `client.js` | Web client entry: the sidebar panel, built with the host theme tokens and the DSH client module API. |
| `src/*.js` | Pure logic (window planning, cost estimates, delivery receipts). No `ctx`, no I/O, so it is testable on its own. |
| `test/plugin.test.mjs` | Host-side integration: registers the plugin against a fake `ctx` and drives every tool and route. |
| `test/client.test.mjs` | Panel behaviour against a fake DOM and a fake Host bridge. |
| `test/package.test.mjs` | Packaging contract: what npm must ship, and the DSH plugin-page rules (icon, preview, detail page, locale metadata, config documentation). |
| `test-support/` | Two stand-ins used only by the tests: a `defineTool` stub and a module resolver that maps the host package to it. |
| `cordis.patch.yml` | The bundle patch that registers the plugin and carries the shipped defaults. |
| `locale/*.json` | Plugin-page metadata (title, description, detail page) in English and Chinese. |
| `docs/` | The plugin detail page (one screenshot line per locale), the 640×300 preview SVG and panel screenshots. |

## Running it locally

1. Use Node.js 20 or newer.
2. Install the checkout into a DSH profile as a link, so edits are picked up without
   reinstalling, for example by adding `"dsh-valley-queue": "link:<absolute path>"` to the
   profile's `package.json` and restarting the Host.
3. After changing `index.js` or `src/`, disable and re-enable the plugin so the Host
   reloads it. After changing `client.js`, reload the page; with `pnpm run dev:web` running
   the client bundle rebuilds and the page reloads by itself.

## Tests

```powershell
npm test            # full suite, Node 20 / 22 / 24
npm run pack:check  # what npm would actually publish
```

The suite is dependency-free and runs on plain `node --test`; keep it that way, and keep
new tests in the same style (`node:test`, `node:assert/strict`, no fixtures on disk unless
they are real package files).

`test/package.test.mjs` is the guard rail for the plugin page and the tarball. It fails when:

- a path in `package.json#files` disappears, or a runtime file would not be shipped;
- a locale stops providing `meta.title`, `meta.description` or `meta.detail`;
- a detail page stops being exactly one image line, or points at a missing image;
- `docs/preview.svg` stops being 640×300, or grows text, scripts, embedded rasters or
  remote references;
- a configuration key in `cordis.patch.yml` is missing from the README table;
- the newest `CHANGELOG.md` entry no longer matches `package.json#version`;
- a README image is missing or would be left out of the tarball.

Those are DSH requirements, not preferences: the plugin list and detail page read them
directly, and a broken one shows up as a blank card in the app.

## Style

- ES modules, single quotes, no semicolons, two spaces, no tabs. `.editorconfig` encodes it.
- Code, comments and commit messages in English. The panel's user-facing copy is Chinese,
  like the rest of the app; the plugin-page metadata ships both languages.
- Behaviour changes update `README.md` and `README.en.md`, and user-visible changes get an
  entry under `[Unreleased]` in `CHANGELOG.md`.
- The tools and the panel call the same executors. Do not add a second code path for the
  panel: reuse `valley_preview`, `valley_repair` and friends so limits, budgets and
  rollback behave identically in chat and in the UI.

## Releasing

1. Bump the version in `package.json` (semver) and add the matching `CHANGELOG.md` section
   with today's date.
2. `npm test` and `npm run pack:check`.
3. Commit, then tag: `git tag -a vX.Y.Z -m vX.Y.Z` and `git push --follow-tags`.
4. Create the GitHub Release from that tag; paste the changelog section as the notes.
   Publishing the release also triggers `.github/workflows/publish.yml`, which publishes to
   npm when the `NPM_TOKEN` repository secret is set.
5. Without that secret, publish by hand: `npm login` against the official registry, then
   `npm publish` (2FA prompt). `publishConfig.registry` already pins the official registry,
   so a machine whose default registry is a mirror cannot publish to the mirror by mistake.
6. Confirm the package page and the version: `npm view dsh-valley-queue version
   --registry=https://registry.npmjs.org/`.
7. Add the plugin to the community market (`awesome-dsh-plugin/awesome-dsh-plugin`,
   `data/plugins/YaoYe129__dsh-valley-queue.yml`). Its CI requires the repository to be at
   least 24 hours old, so submit the day after the repository is created.