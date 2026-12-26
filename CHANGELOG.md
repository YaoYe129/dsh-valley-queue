# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Click a swatch in the panel header to switch between Island (the default),
  Aurora and Sunset. The panel remembers your choice in `localStorage` under
  `vq-palette`, independently of light or dark mode and display currency.
  With local storage disabled, the choice lasts for the current session.

### Changed

- Show the queue and off-peak hours on the first response chunk. Fetch
  choices, receipts and spending concurrently. The panel shares a single
  schedule snapshot and billing sample, preserves drafts, and accepts
  complete JSON from older hosts. Budget checks still read current totals.
- Stop the slot search when enough openings are found. Skip receipt reads
  before the first delivery and defer optional display-name lookups.

- The default 15-minute margin protects queued work near a transition to
  peak pricing. Missed and late tasks move forward when a slot is available.
  Repair protects existing reservations and skips delivered and paused tasks.
- Wrap-up messages are now opt-in. The price check queues one message about
  five minutes before a real switch to peak pricing, only for confirmed
  running sessions from the same continuous off-peak period. Missed messages
  are skipped. An explicit `windowEndReminder: true` remains enabled.

- Budget editing and slot previews now open below their summaries, with
  inline validation and the same button order as the task editor. Removal
  and bulk clearing use one confirmation at a time.
- The Pending tab includes paused tasks. The chart lists queued and paused
  counts separately. Expanded rows reveal the full title and estimated cost
  even when the panel is too narrow for the cost column.
- Island, Aurora and Sunset each have dedicated light and dark colors for the
  panel, dialogs, focus rings, and selection menus. The workspace picker shows
  its folder path. The model and permission controls share the same layout
  when adding a task and editing an existing task.
- **Add task** opens with the cursor in the task description. The name is
  optional and defaults to the first line. The dialog shows the estimated
  start and cost. A task can fill a gap in the schedule, so the dialog no
  longer predicts its position from the queue length.
- The header and empty state keep their add buttons. Queue totals appear
  on the tabs. The summary and dialog show remaining space in the current
  or next window, with no separate capacity figure in the spending chart.
- **Price tiers and spending** groups recurring hours by day, lists holiday dates
  on demand, and separates the hourly schedule from seven days of actual spend.
  Days without spending no longer show positive bars. Both views follow the
  selected palette and light or dark mode.
- The gradient summary shows the off-peak window and countdown, the estimated
  start time for a new task, remaining capacity and today’s budget. Expand
  **Price tiers and spending** for the 24-hour chart, average task cost, budget
  estimate and seven-day spending history.
- Click a task title or its arrow to see details. **Slot preview** remains in
  the list footer.
- The panel still refreshes every 4 seconds during execution, every 5 seconds
  near a window change and every 15 seconds when idle or after a failed
  read. The footer shows connection status and the last sync time, including
  seconds. The refresh interval and fixed queue instructions are hidden.
- The model picker groups its choices by provider instead of listing one flat column of
  `provider/model` strings. Two routes can serve the same model id — an account route and a
  self-hosted one — and a flat list made the reader work the boundary out of the prefix while
  repeating the provider on every line. Each group is headed by the name its provider
  registered, and the account route is named "DeepSeek 账号" / "DeepSeek Account" the way the
  composer's own model menu names it. `valley_options` and `/state` now carry the provider's
  display name next to its id for this.
- Permission choices read in the panel's language instead of showing the Host's preset keys.
  The Host reports `workspace-write` and friends with no label of their own, so the panel maps
  them to the words the settings page uses (仅可查看 / 工作区内修改 / 完全权限, plus 自动审查 and
  自定义), in English too (Read Only / Workspace Write / Full access). A preset the panel does
  not know keeps whatever name it was given, and the same wording is used in a task's detail
  line, which used to print the raw key.
- A task's model reads as the model and the supplier that serves it (`DeepSeek-V4-Pro · jcj`)
  instead of the stored `provider/model` route key, which is the longest string on the page and
  names a supplier nobody configured. The panel also falls back to the model catalog the Host
  serves for its own picker when `/state` arrives without provider names, so a Host that started
  before this release still heads each group with the registered name rather than a route id.

### Fixed

- Honour explicit task and batch directories and agent presets before plugin
  defaults. Show the effective default folder, model and permission on entry.
- Suppress predicted start times when the pending queue is full. Keep seconds
  in configured window rules, schedule comparisons and panel labels.

- Deleting ended schedules preserves their conversations. Cancellation and
  rollback only archive verified blank, idle, unreferenced sessions created
  by the current plugin instance.
- Preview, enqueue, resume, repair and panel capacity share the per-window cap
  across batches and Host schedule pages. Queue writes run in order. Resuming
  counts only successful updates against the pending limit.
- An enabled budget now blocks new submissions when today's spend cannot be
  read. The dialog keeps the draft for retry. A zero reading remains valid.
- Previews show the configured batch size and the number of calls required.
  Partial submissions identify scheduled and unscheduled inputs by number.
  Failed creates list confirmed rollbacks and IDs that need verification.
- The price chart, tooltips and accessible summary follow the exact minute
  boundaries, including overnight windows that start on the previous day.
  Full calendar days have an explicit all-day label.
- Failed reads show a retry control and distinguish stale data from an
  empty queue. A rejected submission keeps its explanation inside the dialog.
- Slot previews no longer change invalid counts silently or display a previous
  result after an edit. Task details distinguish the session from its delivery time.
- The budget shown in the panel now governs both preview and enqueue, even when
  the configured limit was zero. Edits stay local to the plugin instance. The
  editor preserves the input currency and rejects invalid amounts. A missing
  spend reading leaves the limit visible without reporting zero spend.
- Cost estimates use the latest five priced deliveries in time order and skip
  sessions known to be running or pending. A batch that exactly fits a decimal
  budget is accepted and counted consistently.
- Preview and enqueue keep the same daily creation count after a task is
  deleted. Paused tasks no longer reduce the panel's remaining queue capacity.

- Compatibility with DSH 0.3.x: the Host model catalogue is now read from
  `modelController.catalog()` (falling back to `sessionController.modelCatalog()` on older
  Hosts), the panel reads provider names from the new `models.catalog` remote endpoint (with
  the old `session.modelCatalog` as a fallback, retrying if the namespace is still mounting),
  and the declared DSH engine range now includes 0.3.x.
- A provider whose route id is a generated key (`power-copy-copy-copy-copy-copy`) is no longer
  printed at the reader when the Host has a display name configured for it.

- A manual refresh no longer joins a read that started before the click. It always asks the
  Host again, and an answer from an older read that lands afterwards is dropped instead of
  putting the staler payload back on screen — previously a click made 14 seconds into a poll
  could show data up to 14 seconds older than the click.
- Refreshing no longer stalls for the length of the spinner animation. The toast appears the
  moment the answer lands, the icon turns continuously for as long as a read is out and is
  stopped on a whole turn, and the success message no longer takes a row inside the page —
  which used to push everything below it down and back for as long as it was shown.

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
