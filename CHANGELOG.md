# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.12.0] - 2026-11-27

First public release.

### Added

- Eleven tools: `valley_window`, `valley_options`, `valley_enqueue`, `valley_queue`,
  `valley_preview`, `valley_pause`, `valley_resume`, `valley_retask`, `valley_cancel`,
  `valley_repair` and `valley_budget`.
- Queue entries are ordinary DSH persistent scheduled tasks (`ctx.schedule`), so a queue
  survives restarts and stays visible on the built-in automation page.
- Off-peak windows follow the `dsh-cost-meter` peak sheet when it is installed (re-read
  every 60 seconds) and fall back to the configured `windows`. Windows are computed in an
  IANA time zone, including midnight crossings, DST gaps and repeated hours.
- Sidebar panel for `dsh web`: live window and budget state, an enqueue form with a
  workspace picker and optional model/permission pins, a schedule preview, per-row pause,
  resume, retarget, cancel and delete, plus a repair action that moves stale entries.
- Spending guards: a daily budget checked against `costMeter` before anything is enqueued,
  an end-of-window reminder delivered to the sessions started in that window, and a
  per-task estimate taken from the actual bills of the five most recently finished tasks.
- Automatic repair on start-up and whenever the peak sheet changes: entries that expired,
  fell outside a valley window or collided with another task are moved later, never earlier.
- Staggered starts and slot-aware scheduling: new tasks reuse gaps left earlier in the
  queue, and available capacity counts slots other tasks already hold.
- Localised panel metadata and detail pages for English and Chinese, with screenshots in
  both themes.

### Notes

- Delivery is a receipt, not a success verdict: the plugin reports that a task was handed
  to a session, not that the session succeeded. The Host has to be running to deliver.
- `dsh-cost-meter` is optional. Without it the plugin uses its own configured windows and
  cannot show measured spend.

[Unreleased]: https://github.com/YaoYe129/dsh-valley-queue/compare/v0.12.0...HEAD
[0.12.0]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.12.0