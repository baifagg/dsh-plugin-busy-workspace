# DeepSeek Harness version support

Which DeepSeek Harness (`dsh`) releases this plugin runs on, how the harness
decides that for itself, what the plugin actually depends on, and what to do
when a release line is not listed yet.

中文版：[COMPATIBILITY.zh.md](COMPATIBILITY.zh.md)

## Current release 1.2.0

DSH reads top-level `engines.dsh` first. This plugin retains the previous range starting at `0.1.5-rc.1` and covers the `0.2.2`, `0.3` and `0.4` lines. The upper bound excludes `0.5` prereleases. Older loaders can still use `peerDependencies`.

| DSH | Checks for 1.2.0 |
| --- | --- |
| `0.2.2-rc.5` | Official compatibility check and sidebar source inspection |
| `0.3.0-rc.5`, `0.4.0-rc.1` | Official compatibility check, isolated Web install, sidebar marks in Chrome and settings API |

Chromium fixtures cover failed unread results, collapsed groups, overflow and status changes. Tests do not call a model.

The [official compatibility checker](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/boot/app-boot/src/plugin-compatibility.ts) checks DSH peers when `engines.dsh` is absent. With prerelease matching enabled, `<0.5.0-0` excludes every `0.5.0` candidate. The npm peer lists explicit prerelease branches.

## Regression tests

Run `npm test` from the plugin directory. With Playwright and Chromium installed, run `npm run test:e2e`. Install the output of `npm pack` in an isolated DSH Web profile and verify that the settings request returns 200 and workspace headers carry `data-busy-state`. Use temporary workspaces for these checks.

## Sidebar and host contracts

An `error` dot needs a hidden status label in the leading slot. Failed and successful unread results share a retention period. Failed runs skip the success animation.

| Contract | Used for | Sensitivity |
| --- | --- | --- |
| `data-state` on a session row's status dot, values `warning` / `ongoing` / `done` / `error` / `idle` | the whole attention model | **High** — absent or renamed, nothing is marked. The lookup also requires the primitive's own `aria-hidden="true"` and filters to those five values, so a foreign `data-state` in the same cell is not misread |
| `[class*="_sessionRow"]`, `[class*="_groupSection"]`, `[class*="_projectRow"]`, `[class*="_title"]`, `[class*="_slot"]`, `[class*="_visuallyHidden"]`, `[class*="_time"]` | finding rows, groups and labels | **High** — matched by the stable suffix of build-hashed CSS-module names; a rename on either side stops the match |
| `aria-selected` on the session row | "you are reading this row", which is what keeps a `seen` completion promoted | Medium — without it, a `seen` row lives for `seenHoldMinutes` instead of while selected |
| `data-row-key="workspace:<id>"` on the workspace header | the key a workspace's remembered phase is stored under | Medium — without it no group memory is kept, so a workspace whose rows are held back reports only what is still on screen |
| `data-row-key^="overflow:"` + its `aria-expanded` | telling that a workspace's list is holding rows back, which raises its header to the rows' weight and lets the remembered phase stand in | Low — without it the header stays a summary, and a held-back completion is no longer announced once its row leaves the screen |
| `aria-expanded` on the workspace header itself | a **folded workspace**, whose session rows the official renderer unmounts; the header is then the only row left and must keep the mark and the promoted position | Low — without it a folded folder loses its badge and its place in the promoted band, which is the reported regression |
| `localStorage` (any key of our own) | mirroring remembered phases so a reload with the folder still folded restores the mark | Low — storage is an optimisation; when it is unavailable the marks simply start empty after a reload |
| `data-busy-header` (written by this plugin) | the header-row hook every folder style keys off | **n/a** — plugin-owned; chosen precisely so the official renderer may wrap rows however it likes. An earlier revision keyed header styles off `group > direct-child row`, which matched nothing once 0.2.x wrapped each row in an animated `span` |
| the row's relative-time label, as a direct child, in the shipped locale | every age decision (`unreadHoldMinutes`, `seenHoldMinutes`, `staleRunMinutes`) | Medium — an unparsable label makes an age-based decision fall back to "no age", which keeps `warning` and `unread` promoted and never invents an `interrupted` |
| the hidden status label inside the row's leading cell (`子智能体` / `subagent(s)`, `待审批` / `Approval`, …) | the subagent chip and the workspace badge wording | Low — absent, the chip and the word are simply not drawn |
| `window.__ModuleLoader__.load({ id, factory })` + `dsh.client.platform: "web"` | loading the client half at all | **High** — this is the documented client-bundle contract; if it changed, the bundle would not execute |
| `webServer.register({ kind: "exact", auth: "required", path, handler })` | serving `GET/POST /busy-workspace/api/settings` | Low — the route is optional by design; without it the client half uses its built-in defaults |
| `--dsw-alias-*` / `--dsw-static-*` theme tokens | every colour, always with a literal fallback | Low — the fallbacks keep the plugin readable on a theme that defines fewer tokens |

Nothing else is assumed: no React component, no store, no internal module, no
class name in full, and no ARIA role for the list container. (An earlier version
did scope itself to `[class*="_list"][role="tree"]`; the official sidebar renders
no `role="tree"`, and both promotion and header tinting silently never ran. The
list is now reached structurally, as the groups' parent element.)

## Early DSH releases

Historical npm data as of 2026-10-11.

| Released | Version | | Released | Version |
| --- | --- | --- | --- | --- |
| 2026-08-10 | `0.0.1-rc.1` | | 2026-09-10 | `0.1.5-rc.1` |
| 2026-08-11 | `0.0.1-rc.2` | | 2026-09-10 | `0.1.5-rc.2` |
| 2026-08-12 | `0.0.1-rc.5` | | 2026-09-15 | `0.1.6-alpha.1` |
| 2026-08-13 | `0.1.0-rc.2` | | 2026-09-17 | `0.1.6-alpha.2` |
| 2026-08-13 | `0.1.0-rc.3` | | 2026-09-22 | `0.1.5-rc.3` |
| 2026-08-13 | `0.1.0-rc.6` | | 2026-09-22 | `0.1.7-alpha.1` |
| 2026-08-17 | `0.1.0-rc.7` | | 2026-09-22 | `0.1.7-alpha.2` |
| 2026-08-19 | `0.1.0-rc.8` | | 2026-09-23 | `0.1.7-rc.1` |
| 2026-08-21 | `0.1.1-rc.1` | | 2026-09-24 | `0.1.7-rc.2` |
| 2026-08-21 | `0.1.1-rc.2` | | 2026-09-28 | `0.2.0-rc.1` |
| 2026-08-30 | `0.1.2-alpha.2` | | 2026-09-29 | `0.2.0-rc.2` |
| 2026-08-31 | `0.1.2-alpha.3` | | 2026-10-03 | `0.2.1-alpha.1` |
| 2026-09-01 | `0.1.2-alpha.4` | | 2026-10-09 | `0.2.1-alpha.2` |
| 2026-09-02 | `0.1.2-alpha.5` | | | |
| 2026-09-03 | `0.1.2-rc.1` | | | |
| 2026-09-07 | `0.1.3-alpha.2` | | | |
| 2026-09-08 | `0.1.5-alpha.1` | | | |
| 2026-09-09 | `0.1.5-alpha.2` | | | |
