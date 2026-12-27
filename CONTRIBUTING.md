# Contributing

The plugin uses plain ES modules and the host's React runtime. Run the tests
directly from a checkout. No dependencies or frontend build are required.

## Project layout

| Path | What lives there |
| --- | --- |
| `index.js` | Eleven tools, loopback HTTP handlers, admission checks and schedule updates. |
| `client.js` | The sidebar, themes, English and Chinese copy, and progressive state reader. |
| `src/*.js` | Time and queue logic, pricing rules, model discovery and session operations. |
| `test/plugin.test.mjs` | Host-side integration: registers the plugin against a fake `ctx` and drives every tool and route. |
| `test/client.test.mjs` | Panel behaviour against a fake DOM and a fake Host bridge. |
| `test/package.test.mjs` | Packaging contract: what npm must ship, and the DSH plugin-page rules (icon, preview, detail page, locale metadata, config documentation). |
| `test-support/` | Two stand-ins used only by the tests: a `defineTool` stub and a module resolver that maps the host package to it. |
| `cordis.patch.yml` | The bundle patch that registers the plugin and carries the shipped defaults. |
| `locale/*.json` | Plugin-page metadata (title, description, detail page) in English and Chinese. |
| `docs/` | Localized Harness overviews, the 640×300 market preview SVG and panel screenshots. |

## Running it locally

1. Use a Node.js version supported by your DSH installation. The standalone plugin tests run on Node 20, 22 and 24.
2. Run `npm test` and `npm run pack:check`. For local development, add
   `"dsh-valley-queue": "link:<absolute path>"` to the dependencies of a test profile and restart DSH.
3. Re-enable the plugin after editing the host code and reload the sidebar after changing `client.js`.
4. Use fictional tasks and workspaces when capturing screenshots. Check the image, test fixtures
   and commit history for local account names, credentials and private folder paths before sharing.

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
- an overview loses its local schedule illustration, alt text or first-task instructions;
- `docs/preview.svg` stops being 640×300, or grows text, scripts, embedded rasters or
  remote references;
- a configuration key in `cordis.patch.yml` is missing from the README table;
- the newest `CHANGELOG.md` entry no longer matches `package.json#version`;
- a README image is missing or would be left out of the tarball.

The host renders the overview as Markdown. Keep the steps and the reminder in
native text so they reflow in a narrow pane. Check both languages in light and
dark mode. After changing the panel, check all three palettes as well.

## Style

- ES modules, single quotes, no semicolons, two spaces, no tabs. `.editorconfig` encodes it.
- Code, comments and commit messages in English. The panel's user-facing copy is Chinese,
  like the rest of the app; the plugin-page metadata ships both languages.
- Behaviour changes update `README.md` and `README.en.md`, and user-visible changes get an
  entry in the unreleased section of `CHANGELOG.md`.
- The tools and the panel call the same executors. Do not add a second code path for the
  panel: reuse `valley_preview`, `valley_repair` and friends so limits, budgets and
  rollback behave identically in chat and in the UI.

## Releasing
1. Update `package.json`, `CHANGELOG.md`, `SECURITY.md`, both README install examples
   and the version in `client.js`'s `REPORT_URL`. Keep the `plugin-version` input ID in
   `.github/ISSUE_TEMPLATE/bug_report.yml` stable for users of older releases.
2. Run the CI matrix and `npm run pack:check`. Unpack the archive into an empty directory
   and rerun the tests there. Check the diff and make sure the repository URL is correct.
3. Check that the release commit and intended tag agree. Never replace an existing
   public tag or publish a local branch with unreviewed private history.
4. Publish a GitHub Release for the matching version tag. The Publish workflow
   tests that tag and attaches the npm archive and its SHA-256 file. It never
   publishes to npm on a release event. Verify the archive before publishing it
   from an authenticated terminal with `npm publish ./dsh-valley-queue-X.Y.Z.tgz --access public`.
   Replace X.Y.Z with the tag version. Alternatively, dispatch Publish on that
   version tag with npm authentication configured for the repository. Pick one method to avoid a duplicate publish.
5. After release, compare `npm view dsh-valley-queue version --registry=https://registry.npmjs.org/`
   with the version in the public tag. Verify installation in a clean profile.
6. For the community catalogue, use the public repository URL, the bilingual
   description and the current requirements from the catalogue maintainers.
