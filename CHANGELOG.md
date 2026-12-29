# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.5] - 2026-12-29

### Fixed

- Verify dispatch mode, concurrency and persistence against a fresh queue read.
  Keep the selected settings if the host cannot confirm them.
- Check task titles, instructions, attachments and the original reservation
  after edits. Verify model, thinking mode, permission and target session
  after identity changes.
- Check the task, status and appointment after pausing or resuming. Reject
  inconsistent receipts and prevent duplicate submissions during verification.

### Added

- Show queue-wide concurrency, running and waiting counts in both views.
  Explain why tasks are waiting and preview the effect of changing the limit.
- Compare the old and new appointments and elapsed time after a single
  resumption. Compare conflicting edits, copy the draft or reload the latest
  version after confirmation.

### Changed

- Adapt progress messages, keyboard focus and long text to narrow panels.
  Respect motion preferences for counts, dispatch starts, mode selection,
  previews, task state changes, time comparisons and conflict notices.
- Scheduling, billing and the configuration format are unchanged.

## [1.1.4] - 2026-12-29

### Fixed

- Check explicit acceptance for immediate follow-ups and validate reservation
  IDs and times for off-peak follow-ups. Keep drafts on uncertain responses.
- Verify workspace folders and IDs against the refreshed list before selecting
  a workspace. Read back the saved model and thinking mode. Preserve the
  user's input when a change cannot be confirmed.
- Validate old and new appointment times in batch rescheduling. Use the same
  counts in notifications and details, including unconfirmed changes.

### Added

- Compare full dates, times and elapsed differences in batch results.
  Filter by outcome, review suggested next steps and locate affected tasks.

### Changed

- Limit global queue actions to unfiltered All and Pending views. Show the
  scope and eligible count before clearing the queue.
- Improve narrow layouts, keyboard focus and progress messages. Respect motion
  preferences when showing schedule changes, filters, task highlights,
  confirmations, workspace selections and input errors.
- Scheduling, billing and the configuration format are unchanged.

## [1.1.3] - 2026-12-29

### Fixed

- Check the schedule count, reservation ID and time before reporting that
  a new task was added. Retain drafts when the host response is inconsistent.
- Read back the effective budget and keep the entered amount on an
  unconfirmed save. Verify original and target times for individual changes.
- Keep unrelated archive selections and undo actions across windows. Reject
  conflicting changes and return focus when the active undo button expires.

### Added

- Show the remaining seconds to undo an archive. Look for matches in
  other views when a search returns no results, keeping the query intact.
- Expand the latest batch result in Tasks to review individual outcomes
  and locate tasks that remain in the queue.

### Changed

- Improve narrow layouts for long titles, match labels, notices and actions.
  Animate scope changes, task location, batch details, confirmed budget
  changes and error borders according to the user's motion settings.
- Scheduling policy, budget calculation and configuration format are unchanged.

## [1.1.2] - 2026-12-29

Scheduling and budget rules are unchanged.

### Fixed

- Check host responses before reporting success for clearing pending tasks,
  rescheduling, removing one task or deleting a batch of records. Reconcile
  affected and skipped IDs, then refresh the queue without repeating the write.
- If a refresh fails, block changes such as deletion and rescheduling until
  the next successful read. Offer a Retry button next to the error.

### Added

- Undo local archiving within eight seconds. Deletion remains permanent.
  Archive changes sync only across windows that share the same browser storage.
- Show which fields matched a search. Wait until the user finishes composing
  text with an input method editor before filtering results.
- Return to the previous position in Tasks after reviewing a delivery.

### Changed

- In Full mode, animate search results for 150 ms, archiving for 200 ms
  and undo for 220 ms. Show a checkmark on success and animate the connection
  status on recovery. Respect Reduced, Off and system motion preferences.

## [1.1.1] - 2026-12-29

### Fixed

- Keep filters, selected history records and open details when the user
  selects the current Tasks or Timeline view again.
- Check the host’s response and task ID before reporting a successful pause,
  resume, model or permission change. Keep an unconfirmed model or permission
  edit open for review.
- Keep selections when reselecting the current History or Archived tab or
  changing only the case, spacing or order of search terms.
- Point to Archived in the timeline when all records are archived.

### Changed

- Return focus to the task immediately when closing timeline details.
  In Full mode the panel exits over 160 ms.
- Open the task’s More actions menu above or below its button according to
  available space. In Full mode it opens in 150 ms and closes in 100 ms.
- Let Esc close nested controls before collapsing a task in the list.
  Return keyboard focus to the task when its details close.
- Explain unavailable or failed session opens in the panel’s language.
  Keep errors visible for six seconds and use a 180 ms transition for
  ordinary notices in Full mode. Respect Reduced, Off and system motion settings.

### Added

- Match all space-separated terms across a task’s title, instructions,
  workspace name, path, model and ID (including short IDs like `#0007`).
  Highlight title matches. When nothing matches, clear the search and
  return focus to the search box in one click.
- Press Enter or ↓ in search to focus the first visible task. Move between
  titles with ↑ and ↓, press Enter to open details or press ↑ on the first
  title to return to search.

## [1.1.0] - 2026-12-29

### Changed

- Expand and collapse the schedule, budget editor, spending breakdown and
  task list details in place. A second click reverses the transition from
  its current position. Opening the chart preserves an unfinished budget edit.
- Move the underline between Tasks and Timeline while keeping the toolbar
  in place. Open timeline details from the right on wide screens and
  from below on narrow screens. Fade in just the content when switching tasks.
- Fade out the task dialog and its backdrop together. Return focus to the
  trigger as soon as the dialog closes.
- Keep only a brief fade for these transitions in Reduced mode. Skip them
  when motion is off or the system requests reduced motion.

## [1.0.2]

### Fixed

- Bind sidebar removal and clear confirmations to the tasks shown when
  the confirmation opened. Recheck the queue before deleting anything.
  Skip later changes during a clear and keep newly added tasks.
- Recheck the 60-second confirmation, the 30-second lead time, the price
  period and the budget day after slow host checks for an early start.
- Disable workspace creation and folder selection while a copied task
  is awaiting a decision about discarding its draft.
- Apply changes to host dispatch limits immediately when there is no
  saved override, including on hosts without a configuration editor.
- Keep small budgets editable at their original precision. Display a
  positive charge below the rounding threshold as `<$0.01` or `<¥0.01`.
- Preserve unreadable dispatch records and keep the warning visible.
  Store new holds separately during recovery. Restore only pauses whose
  ID, revision and scheduled time still match the host.

## [1.0.1]

### Added

- Choose serial, limited or staggered dispatch from the task list or
  timeline. Limited mode defaults to three simultaneous tasks. You can
  adjust the limit without interrupting work in progress.
- Show which tasks are waiting for dispatch. Keep them separate from
  manually paused tasks across restarts and mode changes.
- Label the settings button **Dispatch mode** even in narrow windows.
  Show restart instructions if the desktop still runs an older scheduler.
- Fit the mode, concurrency limit and actions into a compact toolbar.
  Keep controls in place when switching modes or wrapping translated hints.

### Changed

- Remove remaining capacity counts from Today's schedule and the task
  dialog. Explain a later start only when the current off-peak
  window is full and the scheduler has found another slot. The window
  capacity calculation is unchanged.
- Match the six-second Sunset animation when off-peak pricing starts.
  On Island, the sun or crescent moon sets below the horizon, leaving a
  shimmer on the water. In Aurora, the lights fade behind the snowy peaks.
- Group the toolbar and tasks on one surface. Show the workspace and task
  ID below the title and put dates above times on the timeline.
- Refine spacing, focus rings and button feedback across the three
  palettes. Keep status and actions together when space allows.

### Fixed

- Show non-zero sub-cent dollar amounts in budget refusal messages instead
  of rounding them to `$0.00`.
- Show one diagnostics summary per task in the timeline. Keep expanded
  sections in view. Esc closes the open picker, editor or summary before
  closing task details.
- Focus the selected tab or filter when opening the task list from the
  timeline. Keep keyboard focus in the list after clearing a filter or
  completing a bulk action. Arrow keys follow the visible tab order.
- Keep notifications inside the plugin panel when the host window is
  split or resized.
- Give the full attachment path its own line in narrow dialogs. After a
  replacement or removal, keep focus on the file, a nearby file or the
  Add files button.
- Keep the weekly spend label clear of the Island chart and improve text
  contrast in the dark Island and Aurora palettes.
- Fit the last setting above the task dialog footer in shorter windows.
  Preserve selection indicators in high contrast mode and suppress hover
  movement when motion is off.
- Prevent hidden notifications from adding empty scrolling space.
- Keep task actions and appearance settings within the visible panel as it
  resizes. Clicking an alert label now toggles its switch. Opening details
  or cancelling a removal from the menu returns focus to the menu button.
- Keep search text, action labels, status and costs readable in narrow
  task lists. Keep history selection controls in view when they wrap.
- Keep focused fields and discard warnings clear of the action buttons in
  short task and follow-up dialogs. Open copied tasks at the prompt even
  when their identity settings are expanded.
- Keep running sessions counted after their delivery records are deleted.
  Reserve a slot before sending an immediate follow-up and release it when
  the host refuses the message or the turn finishes.
- Preserve the order of missed tasks after a restart or a scheduling conflict.
  Roll back short-lead batches even when the dispatcher paused a new task.
  Allow one second for a new reservation when the lead time rounds to zero.
- Recheck saved budgets and dispatch limits before replacing them. A stale
  save can no longer overwrite settings repaired during a reload.
- Verify the dispatch mode and limit before confirming a save. Recognize
  attachments with Windows line endings and keep known file errors until a
  successful check or removal.
- Verify reservation IDs, times and destinations before confirming a booking.
  Check deletion receipts before offering a retry. Allow a safe retry when
  the schedule could not be read before the first write.
- Recheck available slots and spending after session setup. Ignore readings
  from the previous day and stop a cancelled batch between tasks.
- Keep sessions with queued messages, pending approvals or new schedule
  references out of automatic cleanup. Recheck the dispatch limit when a
  short-lead booking loses its acknowledgement.
- Keep waiting tasks in order when a long run delays their starts. Use
  the remaining off-peak slots before moving to the next window.
- Check current prices before booking or resuming. Ignore older price
  responses that arrive late. Verify the start time after a resume and
  recount available places after a conflict.
- Keep a confirmed pause valid when editing a task after its original
  start time. Ask for a delivery check if another edit breaks that match.
- Leave recurring Host rules alone even when their titles share a queue
  prefix. Clearing the queue skips tasks that started or changed during
  the operation.

## [1.0.0]

### Added

- Search both views by title, content or workspace. Duplicate tasks into a
  new session. Archive or restore history locally and remove verified ended
  records in batches while retaining the conversations.
- Persist panel budgets where the host supports it. Warn at 80% and 100%
  and distinguish total host spending from retained queue spending.
- Add per-category alerts, optional desktop notifications, explicit turn
  outcomes and waiting-for-input states. Offer three motion levels, themed
  empty states and a loading skeleton.
- Check attachment paths before submission. Replace missing files, confirm
  workspace changes and preserve drafts when delivery is uncertain.
- Add follow-ups to a delivered task's original conversation. Schedule the
  next off-peak slot or send a queued message now without interrupting a
  busy session. Preserve the session's settings and count its bill once.
- Extend the Island, Aurora and Sunset landscapes across the schedule and
  spending cards in both modes. Align Island's zero-spend line with the sea
  and add a small sailboat. Match the budget slider and off-peak hours to
  the active palette, keeping the original daily bar gradients.
- Give dashboard cards a fine border that brightens near the pointer on the
  schedule card. Mark expanded task titles with a short accent and sweep the
  row edge once when a session starts. Both effects respect reduced motion.
- Animate new tasks, changed start times and the timeline's current-time marker.
  Pulse the running indicator when a session starts and highlight the details
  when opening a delivery review.
- Roll changed budget digits and play a six-second landscape animation once
  when off-peak pricing starts with the schedule card visible.
- Adjust a daily budget with a 0–100 slider and a live amount display.
  Type larger amounts or decimals and press Enter in the amount field to save.
- Add locally drawn Island tides, Aurora over snowy peaks and forest, and
  Sunset with mist and layered ridges to the dashboard and task dialog.
  Both light and dark modes support pointer interaction, pause hidden scenes,
  and respect the system preference for reduced motion.
- Choose **Add files** to attach files when creating or editing a task.
  New sessions receive file references and instructions to read them at run time.

### Fixed

- Keep the budget meter and its warning in sync just below 80% and 100%.
  Show a positive balance smaller than one cent without rounding it to zero.
- Detect retries by request ID, lock submissions while in flight and keep
  ordinary legacy titles beginning with an arrow editable after an upgrade.
- Keep the panorama visible while switching palettes or light and dark modes.
  Reuse landscape textures and prepare the snow, aurora and ridges in small
  batches so a new selection can interrupt an earlier one.
- Check delivered sessions by ID when the host list is incomplete. Show
  “Session not found” only when the host confirms it. Keep recorded charges
  visible and hide the broken session link.
- Align the theme and currency controls in the palette menu.
- Let the host reload a changed profile while saving the queue's default
  model. Keep the same model and reasoning defaults throughout each batch.

### Changed

- Redesign the Harness plugin overview in Chinese and English with a shorter
  summary, an illustrated off-peak schedule and three steps for a first task.
- Preload the queue once during idle time and share in-flight reads across
  visits. Restore the list and countdown even after a long absence. Enable
  task edits as soon as the schedule arrives and finish loading billing and
  model choices in the background.
- Prefer the local ledger for automatic budget reads and defer landscape
  rendering until the first frame is visible.
- Show a delivered session's status, cost and available session link once in
  the expanded list row. Combine matching timestamps and give model names
  and paths room to wrap independently of short settings.
- Align the price and spending charts with the dashboard. Keep manual budget
  entry beside the slider and allow retrying unavailable spending data
  without losing a budget draft.
- Keep the schedule, budget and seven-day spending above both queue views.
  Select the spending summary to open pricing details and daily totals.
- Use the available panel width while keeping compact type sizes and row heights.
  Place Tasks before Timeline.
- Show only public holidays from today through the same date next month
  in the pricing time zone. Show an empty message if there are none.
- Open the timeline on first use and show details only for a selected task.
- Remove the panel’s slot preview, trial count and placeholder times. Keep
  the estimated start and cost in Add task and the existing chat tools.
- Group **Session not found** with ended sessions in **All** and keep both
  off the active timeline. Preserve separate status filters and recorded
  charges. Keep running sessions and records needing review visible.
- Keep the three palettes and independent light and dark modes. Both Sunset
  modes now share the same sun and ridges in the main panel and task dialog.

## [0.15.1] - 2026-12-27

### Fixed

- Pause invalid one-time appointments when a price change leaves no usable
  off-peak slot. Coalesce overlapping price checks and recheck near delivery.
- On a clean shutdown, park versioned appointments in the Host. Restore only
  unchanged reservations with matching local markers. Keep missed windows
  paused and preserve manual pauses, cancellations and edits.
- Report uncertain writes separately from tasks known to be unscheduled.
  Keep the panel draft and prevent another submit until the user reviews it.
- Protect batch rollback with the original reservation and Host version.
- Publish standard JSON Schema for all 11 tools, including workspace and
  thinking-mode fields and required fields on nested tasks.

## [0.15.0] - 2026-12-27

### Added

- Support Harness 0.4 workspaces with multiple directories. Identify each workspace
  by its registry ID, including when two workspaces share their main directory.
- Choose a model's supported thinking mode when adding or editing a task.
  Save the model and level as queue defaults. When the host cannot write
  plugin settings, the panel can keep a browser preference instead.
- Edit a waiting or paused task in place. The title and instructions share
  a version check and preserve the reservation, workspace and execution identity.
- Filter the queue by session progress, inspect missing receipts, and review
  a short copyable diagnostic summary before sharing it manually.
- Review the scheduling source, rule time zone, holiday overrides and fallback
  reason before adding work. The panel lists appointments affected by a price
  change and flags possible overlap in the same known folder.
- Move one start earlier after reviewing pricing and the daily budget. The
  panel replaces the original one-time appointment using a versioned edit.

### Changed

- Startup and bulk repairs leave expired reservations without receipts for
  manual review. Pause the original, check host sessions, then re-seat only
  after confirming no delivery. Incomplete history blocks the change.
- A price change during submission preserves the draft for review. Incomplete
  price and session data are no longer treated as all-day off-peak pricing or
  proof that work stopped.

### Fixed

- Join the selected workspace when preparing a pinned session and reuse
  registered folders. Reject stale workspace selections before scheduling.
- Apply model choices to the target session without changing host defaults.
- Refresh session progress independently of cached billing data, including
  after the scheduler finishes delivery. Refresh on return to the panel,
  show the last sync time and explain which records need a manual check.

## [0.14.1] - 2026-12-26

### Added

- The panel toolbar opens the GitHub bug report form even when the queue fails
  to load. The link fills in only the plugin version. The form and issue chooser
  now include Chinese and English instructions.

### Changed

- Island shows a palm-lined shore with sun or moonlight. Aurora brings soft
  northern lights over snowy peaks. Both scenes adapt to light and dark modes
  in the dashboard and task dialog.
- Dark Sunset uses cooler surfaces, layered hills and softer price and spending
  charts. Light Sunset keeps its original colors and waves.
- The toolbar keeps the feedback link visible in narrow panels. Existing palette,
  theme and currency choices carry over from 0.13.0.

## [0.13.0] - 2026-12-26

### Upgrade notes

- Queue ownership follows the current title prefix and explicit `titlePrefixHistory`.
  When renaming a queue, list its old prefixes before enabling the new settings.
  Give each instance distinct, non-overlapping prefixes.
- Leave 15 minutes before a transition to peak prices by default. Wrap-up messages
  are opt-in. Existing configurations with `windowEndReminder: true` remain enabled.
- A positive daily budget now requires a readable daily total for new submissions.
  Existing schedules continue when the billing service is unavailable.

### Added

- Island, Aurora and Sunset palettes, each with light and dark modes. The panel
  remembers palette, theme and currency independently.
- Progressive panel loading with a complete JSON fallback. The first response
  carries the actual queue, window, workspaces and configured defaults.

### Changed

- Use the same moon and wave mark for the plugin icon, themed panel and monochrome sidebar.
- Group pricing rules by day, show exact tier boundaries and distinguish missing
  receipts from confirmed zero spending on the seven-day chart.
- Share schedule and billing reads, load independent services concurrently and
  stop planning once the requested slots have been found. Drafts survive partial
  updates, refreshes and theme changes.
- Simplify task entry. The optional name defaults to the first line. Show the
  effective folder, provider, model and permission. Group models by provider
  using the current DSH catalogue with a fallback for older hosts.
- Group waiting and paused tasks under Pending. Expand a row to verify its
  instructions, identity, cost and delivery target. Confirm destructive actions
  individually. Deleting an ended record retains its conversation.
- Show preview limits and per-task outcomes. Preserve valid reservations when
  recovering missed work. Only move invalid starts forward.
- Read the host price sheet every minute. Send an optional reminder only to
  confirmed running sessions about five minutes before a real peak transition.

### Fixed

- Read the last model and permission tag without repeated searches through the title.
  Keep earlier bracketed text intact and preserve incomplete titles.
- Isolate task prefixes across instances. Check schedule versions before
  modifying live sessions. Compensate for partial identity changes and flag
  uncertain results when the host cannot confirm recovery.
- Apply the launch margin across adjacent or overlapping off-peak periods.
  Keep each window's own limit. Preserve nonzero seconds in rules and labels.
- Respect explicit task and batch folders and agent presets before plugin
  defaults. Keep the original reservation when changing execution identity.
- Align queue limits, admission checks, window capacity and budget overrides
  between chat, previews and submissions. Handle concurrent requests, partial
  creation failures and schedules spanning multiple host pages.
- Calculate estimates from up to five recent priced, completed runs. Distinguish
  missing bills from zero spend and partial totals from complete totals.
- Prevent delayed responses from overwriting newer state. Surface failed
  reads and allow a retry. Skip initial entry animations for existing rows.
- Only archive a known unused prepared session after checking that no schedule
  still refers to it. Retain sessions after a reload when ownership is uncertain.

## 0.12.0 - 2026-11-27

Initial local distribution.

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

[Unreleased]: https://github.com/YaoYe129/dsh-valley-queue/compare/v1.1.5...HEAD
[1.1.5]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.5
[1.1.4]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.4
[1.1.3]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.3
[1.1.2]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.2
[1.1.1]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.1
[1.1.0]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.1.0
[1.0.2]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.0.2
[1.0.1]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v1.0.1
[1.0.0]: README.en.md#install
[0.15.1]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.15.1
[0.15.0]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.15.0
[0.14.1]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.14.1
[0.13.0]: https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.13.0
