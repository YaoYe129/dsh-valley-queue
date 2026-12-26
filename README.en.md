# Valley queue (dsh-valley-queue)

[![CI](https://github.com/YaoYe129/dsh-valley-queue/actions/workflows/ci.yml/badge.svg)](https://github.com/YaoYe129/dsh-valley-queue/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-valley-queue.svg)](https://www.npmjs.com/package/dsh-valley-queue)
[![license](https://img.shields.io/npm/l/dsh-valley-queue.svg)](LICENSE)

Queue tasks ahead of time and let them run themselves inside the model's **off-peak (cheap) price window**, each one in a fresh session.

![Tasks waiting above a price curve, dropping one by one into the flat off-peak stretch where they run](docs/preview.svg)

> **中文** — [README.md](README.md)：提前把任务排进队列，让它们在模型谷价（错峰低价）时段自动执行。

## Panel overview

**Island** is the default palette. Click a colour swatch at the top of the panel to switch to **Aurora**, **Sunset** or back to **Island**. Your light or dark mode and display currency stay the same.

The gradient summary shows the current or next off-peak window, a countdown to its end or start, the expected start time for a task added now, remaining capacity and today’s budget. Expand **Price tiers and spending** below it to see the 24-hour price chart, recent average cost per task, an estimate of how many tasks the remaining budget covers and spending over the last seven days.

<details>
<summary>Screenshots of the previous layout (dark mode, light mode and Add task)</summary>

| Dark | Light |
| --- | --- |
| ![The Valley queue panel: the current window, today's budget and the queue](docs/panel-dark.png) | ![The same panel in the light theme](docs/panel-light.png) |

![The add-task dialog: description, workspace and execution identity](docs/panel-form.png)

</details>

## Install

- **In the app** (desktop and `dsh web`): open **Plugins** → **Add plugin** → enter `dsh-valley-queue` → **Install** → **Enable now**.
- **Command line** (`dsh web`): `dsh plugin --profile web add dsh-valley-queue`, then restart the host (use your own profile name instead of `web` if you have one).
- No configuration is needed after installing: the default window is 00:30–08:30 Beijing time, and when `dsh-cost-meter` is installed the window follows its peak schedule automatically.
- **Optional dependency** `dsh-cost-meter` provides pricing hours and spending data. Without it, the plugin uses its configured windows. The default budget is off. If you enable a daily budget, the queue needs a valid reading of today's spend before accepting new work.
- Requirements: DSH `0.2.2-rc.5` through `0.3.x` (below `0.4.0`), Node.js 20+. The host model catalogue is read from the new `modelController.catalog()`, falling back to `sessionController.modelCatalog()` on older hosts.

- The plugin runs on the Host only. It needs no front-end code and starts no resident process.
- The queue has no storage of its own: every task is registered as a built-in DSH persistent scheduled task (`ctx.schedule`), so it survives a restart and shows up on the **Automation tasks** page where it can also be triggered by hand.
- Windows are computed in an IANA time zone and support midnight crossings and daylight saving. The default is DeepSeek's off-peak stretch: **00:30–08:30 Beijing time** (16:30–00:30 UTC).
- v0.3 introduced the daily budget and wrap-up message. The message is now opt-in.
- v0.4 added the sidebar panel: window and budget, adding tasks and cancelling them from the **Valley queue** entry in the sidebar. The panel's endpoints answer loopback requests only.
- v0.5 made queueing precise and controllable: new tasks **skip slots that are already taken** (and may fill the gaps between existing tasks), the panel shows a live **"where would it land if I added it now"** preview, tasks can be **paused and resumed**, and the window-end reminder only goes to sessions that are **still running**.
- v0.6 made pause really give the seat up: **pausing frees its slot** (a new task may take it) and **resuming re-plans** — back to the original seat if it is still free, otherwise the next free seat in this or a later window, never quietly earlier. Added `valley_preview` and the panel's schedule preview, which show where N tasks would land and whether the queue, daily or budget limit would refuse them, without creating anything.
- v0.7 rebuilt the panel so it looks like part of DSH rather than a widget bolted on: every colour, radius and focus ring now comes from host theme tokens (`--dsw-*`), with a centred 960px column, 20/28 headings, 8px list padding with 12px radii, 18px status chips, 40px inputs and 36/28px buttons — the same spec as the built-in **Automation tasks** page, so it follows light and dark themes on its own.
- v0.8 filled in three invisible facts: **remaining capacity is now real** (taken slots are subtracted, not just the length of the window), **ended tasks show their delivery record** (which session, at what time; tasks that ended before delivery say "no delivery record" explicitly), and **the queue can be cleared in one step** (`valley_cancel` accepts `all: true`, which clears pending and paused tasks and keeps the ended records).
- v0.9 let windows follow the price schedule and rescued wrongly planned tasks: **off-peak hours now come straight from `dsh-cost-meter`'s peak schedule** (re-read every 60 seconds, so a DeepSeek schedule change needs no plugin update), and **the plugin re-plans on start** any task that has gone stale, fallen outside the off-peak window, or collided with another task (only ever later, never earlier). `valley_repair` and the panel's **Re-plan** button trigger the same repair by hand. If the schedule marks every hour as peak, admission returns `no_valley_window` instead of quietly scheduling into peak time.
- v0.10 gave the phase after admission its own information and handed execution identity to the user: **each task can pin a model and a permission** (`model` / `permission` on `valley_enqueue`, two dropdowns in the panel); a pinned task writes those settings into a **pre-created session** before delivery; **delivered tasks show a receipt** (running / waiting to start / ended, plus what that session actually cost) and **can open that session**; **the estimated unit price became a measured one** (the real cost of the most recently delivered tasks in `costMeter`, falling back to the configured value only when there is no history); and **holidays finally take effect** (`peakHolidays` in the peak schedule now becomes a date-based all-day off-peak window instead of only being counted and ignored).
- v0.11 covered what can still change after admission: **a queued task's model and permission can be changed** (`valley_retask`, or **Change model/permission** on the row) — it edits the task's pre-created session and **does not move its slot** — and **any row can be deleted**: waiting and paused ones by cancelling as before, **ended records individually** (`valley_cancel` with a specific id; ended rows in the panel now offer **Delete** instead of no button at all).
- v0.12 removed the "estimated unit price", a number that could be made up: `estimatedCostPerTaskUsd` / `estimateFromHistory` in the config, the **estimated unit price** field in the panel and the same-named `valley_budget` argument are all gone. **What a task costs is now only the real bill of the last five completed tasks** in `costMeter` (fewer if that is all there is), and "how many more fit" is the remaining allowance divided by that real average. **With no completed task there is no number**: the panel says there is no reference yet, and admission only refuses on the fact that today's spend has already reached the budget.

## Usage

Once installed and enabled, just talk to the model:

> Queue these three tasks for the off-peak window:
> 1. Expand `docs/report.md` into a 2000-word weekly report
> 2. Run `pnpm test` and fix the failing cases
> 3. Summarise this week's `git log` into a changelog

The model calls `valley_enqueue`, which creates one scheduled task per task:

- time = the next free slot after the existing queue (gaps are used where they fit, otherwise the task rolls over to later windows, looking up to 14 windows ahead);
- tasks start `staggerSeconds` apart (300 seconds by default) so sessions do not open all at once;
- each delivered task gets a **new session** whose working directory and agent preset default to the ones of the task that created the queue entry.

Eleven tools:

| Tool | What it does |
| --- | --- |
| `valley_window` | Read-only: whether now is off-peak, when this window ends, when the next one starts, how many tasks each can really still take (taken slots subtracted), and whether today is a holiday in the peak schedule. With a budget configured it also reports today's spend, the remaining allowance, the **real average cost of the last five completed runs and its sample count** (`averageRunCostUsd` / `runSamples`, `null` with no samples) and how many more tasks that budget covers. |
| `valley_options` | Read-only: the models this Host can route (`models`, each with `value` = `provider/model`, plus `provider` — the route id — and `providerName`, the name the route registered) and the available permission presets (`permissions`). Call it before asking the user which model or permission a task should use, so the question never offers something that does not exist. A field is `null` when the Host cannot enumerate that setting at all, which is not the same as "there are none". |
| `valley_enqueue` | Submit `tasks: [{ prompt, title?, cwd?, agentPreset?, model?, permission? }]`. Results identify scheduled and unscheduled tasks by input number. Use `provider/model` for the model. Ask before pinning a model or permission because the plugin pre-creates a session and applies those settings. |
| `valley_queue` | Read-only: the tasks this plugin has queued (recognised by title prefix), pending/paused/ended counts, and a preview of when one more added now would run (`nextSlot`); each row carries `model`/`permission` (non-empty only when pinned) and `sessionId`; delivered tasks carry `delivery` (which session, at what local time) and `receipt` (`state`: `running`/`pending`/`done`/`unknown`, with `costUsd`/`apiCostUsd` from real `costMeter` bills). The response also carries `estimate` (the average of the last five real bills with its sample count, `{ costUsd, samples }`; `null` when nothing has completed — the plugin will not dress a config value up as one). |
| `valley_preview` | Estimate 1–50 tasks without creating them. Returns planned times in `slots`, remaining capacity in `windows`, the `shortfall`, any `admissionRefused` reason and the `maxTasksPerBatch` limit. |
| `valley_pause` | Pause: `ids: [...]`. Tasks stay on the scheduled tasks page but are no longer delivered, and they **give up the slot they occupied** for later tasks; already paused or ended tasks are skipped with a reason. |
| `valley_resume` | Resume in the order of `ids`. An unavailable start moves forward to a free slot. See `moved` for both times. Skipped tasks stay paused with a reason such as `queue_full` or `capacity_exceeded`. |
| `valley_retask` | Change execution identity: `id` plus `model` (`provider/model`) and/or `permission` (preset name). An absent field means "leave it alone", an empty string `""` clears that pin (back to the Host default). It only changes the model and permission the task will use and **does not move its slot**; ended tasks return `ended`, unknown models or permissions return `unknown_model` / `unknown_permission` with the available list. |
| `valley_cancel` | Delete the named queue entries by `ids`. Deleting an ended entry keeps its session. Use `all: true` to clear waiting and paused tasks that have yet to be delivered. |
| `valley_repair` | Repair: `ids?` re-plans queue tasks that are **overdue, no longer inside an off-peak window, or colliding** with another task (later only). Without `ids` it checks every pending task and returns `keptCount` and `moved` (old and new local times); the plugin also runs it once on start. |
| `valley_budget` | With no argument, returns the effective daily limit. Set `dailyBudgetUsd` to a non-negative number to override the limit for this plugin instance until it reloads. Use `0` to disable the check or `null` to restore the configured value. See `valley_window` for today's spend and remaining allowance. |

To change a time or delete a task by hand, the built-in `schedule_edit` / `schedule_view` still work, as does the **Automation tasks** page. The `id` returned by `valley_queue` is the scheduled task id.

## Sidebar panel

After installing and reloading, click **Valley queue** in the sidebar (a crescent over a row of dots) to open the panel.

The first view shows the queue, off-peak hours and workspaces. You can type a task while the same request loads receipts, spending and identity options. The identity picker becomes available when the choices arrive. With a budget enabled, submitting a task still requires a fresh daily total.

The panel saves your palette in `localStorage` under `vq-palette` and restores it the next time you open the panel. If local storage is disabled, you can still switch palettes for the current session.

- Use the three colour swatches in the header to change the palette. The adjacent controls switch currency and light or dark mode, refresh the queue and open the **Add task** dialog.
- The summary shows remaining space in the current off-peak window, or in the next one during peak hours. New tasks can fill gaps in the schedule. Check the estimated start time before submitting.
- **Refresh** starts a new read and ignores older responses. Automatic reads run roughly every four seconds with active tasks, every five seconds near a price transition, and every 15 seconds otherwise or after a failed read. The footer shows the last sync time.
- Cost estimates use up to five recent tasks with recorded costs. The panel shows how many tasks the remaining budget might cover when it has both an average cost and a spending reading.
- Expand **Price tiers and spending** to check the time zone and source of off-peak hours. If the peak schedule is unavailable, the panel indicates when it falls back to the plugin configuration. Times include the day or date. The chart shows the exact start and end minutes, including overnight hours carried over from the previous day.
- In **Add task**, enter the instructions. The optional name defaults to the first line. Submit with `Ctrl / ⌘ + Enter` in the instructions or `Enter` in the name field.
- **Workspace** shows the folder the task will use. Your selection takes precedence over the plugin's `cwd`, then the host default. **New workspace** lets you register a path and name. Hosts with a directory picker also offer **Browse**. The panel selects the new workspace when creation succeeds.
- **Execution identity** groups models by provider and lists the host's permission presets. Blank fields use `defaultModel` and `defaultPermission` when configured, then the host defaults. Any resulting model or permission pin creates a session at queue time. The panel uses `agentPreset` or the host default.
- For tasks submitted through chat, the working directory and agent preset come from the individual task, the batch, the plugin configuration or the originating session, in that order.
- **Pending** includes waiting and paused tasks. The price section lists their counts separately.
- Click a **task title or the arrow beside it** to expand the description, workspace, agent preset, model and permissions. **Open session** appears when the task has a session. For ended tasks, details include the delivery time, receipt and actual cost when available. Expand the row to see its full title and estimated cost in a narrow panel.
- Use **Model / permission** in the details of a waiting or paused task to change its settings without moving its slot. Choose the host default to clear a pin.
- Pause or resume a task from its row. **Remove** takes a waiting or paused task out of the queue. **Delete** removes an ended record. Both require confirmation.
- In the list footer, open **Slot preview**, enter 1–50 and click **Preview**. Check how many fit, the first and last start times, the shortfall and the per-batch limit. With the default limit of 20, previewing 21 tasks shows that you need two batches. A preview never submits or splits work automatically.
- The footer also offers **Re-seat** to reschedule overdue or conflicting tasks and tasks outside off-peak hours. **Clear pending** removes waiting and paused tasks after confirmation and keeps ended records.
- If the initial sync fails, click **Retry**. Later failures leave the previous snapshot visible with the time of the last successful sync.
- Invalid budgets show the reason below the field. Press Esc to dismiss the budget editor, slot preview or pending confirmation. A failed submission keeps its explanation in **Add task** until you edit, retry or close the dialog.
- An empty queue gets guidance (where to add tasks, that the schedule preview can show times first) instead of a blank slab.

The panel accepts local loopback requests and rejects cross-site requests. All routes are under `/api/valley-queue/`.

- `GET state` returns a complete JSON response by default. For the first view the panel can request `Accept: application/x-ndjson`. The first line includes the window, queue, workspaces and `taskDefaults`. Lines for `choices` and `costs` follow in either order. Hosts without streaming support return a single JSON response. Each optional group has a four-second deadline for display. Refresh to retry.
- `POST enqueue`, `preview`, `repair` and `budget` share checks with the chat tools. `retask` updates only supplied fields, with an empty string clearing the pin. `cancel`, `pause` and `resume` take task IDs. `cancel` also accepts `{ "all": true }`.
- `POST workspace` registers a workspace and `POST pick-directory` uses the host's directory picker.

After editing `client.js` or `index.js`, disable and re-enable the plugin once, then reload the page.

## Configuration

Configuration lives in the bundle's `cordis.patch.yml` (merged from the profile's patch layer after installing):

| Field | Default | Meaning |
| --- | --- | --- |
| `timeZone` | `Asia/Shanghai` | IANA zone for display and local wall-clock times. When the window follows the peak schedule the calculation may be in UTC internally, but the interface still shows this zone. |
| `windows` | `[{ start: '00:30', end: '08:30' }]` | Off-peak windows in local wall-clock time; an `end` not later than `start` crosses midnight. Several windows are allowed. With `windowsSource: costMeter` these are only the fallback used when the schedule cannot be read. |
| `windowsSource` | `costMeter` | Where the off-peak hours come from: `costMeter` follows `dsh-cost-meter`'s peak schedule (re-read every 60 seconds); `config` uses only the `windows` written here. |
| `windows[].weekdays` | `[]` | ISO weekdays (1 = Monday … 7 = Sunday); empty means every day. |
| `staggerSeconds` | `300` | Minimum gap between pending starts, including tasks from earlier batches. |
| `minLeadSeconds` | `60` | A window starting sooner than this is not used, so nothing is scheduled to start the moment it is created. |
| `minWindowRemainingSeconds` | `900` | Reserve 15 minutes before off-peak pricing ends. Set `0` to remove the extra margin. |
| `maxTasks` | `20` | Tasks per `valley_enqueue` call (hard limit 50). |
| `maxPerWindow` | `0` | Shared cap on pending tasks in one window. With `0`, only usable time and spacing limit the number of starts. |
| `maxQueued` | `40` | Maximum pending tasks across new submissions and resumes. Paused and ended entries take no places. |
| `maxTasksPerDay` | `0` | Daily creation limit. Use `0` for no limit. Deleting tasks does not refund the daily quota while the plugin is running. After a restart, the count comes from retained records. |
| `dailyBudgetUsd` | `0` | Daily limit in US dollars. Set `0` to disable checks. Save an empty field or pass `null` to `valley_budget` to restore the configured value. When enabled, an unreadable daily total blocks new submissions and preserves the limit and queue. |
| `defaultModel` | empty | Model pinned to every task (`provider/model`); empty follows the host. **Do not get it wrong**: a bad pin makes admission return `pin_failed` with the reason instead of being silently ignored. |
| `defaultPermission` | empty | Permission preset pinned to every task (for example `read-only`); empty follows the host. |
| `windowEndReminder` | `false` | Set `true` to queue one wrap-up message for each confirmed running session about five minutes before peak pricing starts. |
| `repairOnStart` | `true` | When the plugin is enabled, re-plan overdue, out-of-window or colliding tasks into the nearest off-peak window (later only). |
| `repairOnWindowChange` | `true` | When the peak schedule changes the off-peak hours while running (the schedule signature is compared every 60 seconds and acted on only when it really changed), re-plan the same stale tasks. |
| `titlePrefix` | `【谷价】` | Task title prefix; `valley_queue` and `valley_cancel` recognise the queue by it. |
| `titlePrefixHistory` | `[]` | Earlier prefixes for this queue. List only its own previous prefixes so the plugin can recognise these tasks after a restart. |
| `cwd` | empty | Default working directory of the new session; empty uses the directory of the session that queued it. |
| `agentPreset` | empty | Default agent preset of the new session; empty inherits the one of the queueing session. |

To switch providers or hours, change only `windows` and `timeZone` — for example Claude's night hours or a Volcengine night discount. After changing the configuration, disable and re-enable the plugin in Plugin Manager (its HMR re-reads the patch); reinstalling is not needed.

## Behaviour

- **Window computation**: windows are defined in local wall-clock time and converted to absolute times; a local time that DST skips falls after the gap, and a repeated local time uses the earlier occurrence.
- **Off-peak hours follow the peak schedule**: with `windowsSource: costMeter` (the default) the plugin does not keep its own table but reads `costMeter`'s peak configuration every 60 seconds (`peakEnabled` / `peakWindows` / `peakSchedule` / `peakHolidays`) and turns the complement of the peak hours into off-peak windows. Hours in the schedule are **UTC**, may be fractional, and `start > end` crosses midnight; every preset except `daily` treats Saturday and Sunday as all-day off-peak, and the `deepseek` preset also treats the holidays in `peakHolidays` as all-day off-peak. When `costMeter` is missing or throws, the hand-written `windows` are used (`peakSource: 'unavailable'`) rather than stopping the queue.
- **Holidays are date-based windows**: `peakHolidays` is now turned into an all-day off-peak window carrying `dates: ['2026-10-01', …]` (`00:00–00:00` crossing to the next midnight) instead of only being counted in `holidaysIgnored`. The judgement uses the same Beijing dates as the peak schedule, so "cheap all holiday, back to normal the next day" lines up exactly; each window in the list also carries `dates` (non-empty means it applies only on those dates, and `weekdays` is then ignored). Adding or removing a holiday changes the available seats, so the schedule signature includes them and triggers a re-plan just like a changed schedule.
- **Pinning a model and a permission**: a built-in scheduled task's session specification only carries a working directory and an agent preset — it cannot express a model or a permission. So when a task names a `model` or `permission` the plugin **creates a session first** (`sessionController.create`), writes the settings with `selectModel` and `permissionPresets.set`, and hands that session to the scheduled task as `target: { kind: 'session' }`. To recognise what a task pinned after a restart, the pin is encoded in the task title suffix ` ·[provider/model · permission]` (cropping the task text first at 120 characters, because the pin is the part that cannot be rebuilt elsewhere); `valley_queue` parses it back out and strips it from the displayed title. Tasks with nothing pinned still take the original "create the session when the time comes" path — that is the path that really survives a host restart.
- **Before submission** the plugin checks the per-call limit, pending count, daily creation count and budget. A failed check rejects the entire request. In previews, `requiresSplit` flags requests above the per-call limit and `requiredBatches` gives the minimum number of calls based on size. Each call checks the limits again. A failed model or permission pin returns `pin_failed` before any schedules are created.
- **When only some starts fit**, tasks are scheduled in input order. If 13 of 16 fit, `scheduledCount` is 13 and both `unscheduledCount` and `shortfall` are 3. Entries in `scheduled` and `unscheduled` carry a one-based `taskNumber` and title. Unscheduled items also include a reason. Retry only items 14–16. If nothing fits, the result is `capacity_exceeded`.
- **If creation fails midway**, the plugin attempts to undo previous creates and returns `schedule_failed`. Check `rolledBack` for removed IDs and `rollbackFailed` for IDs whose removal could not be confirmed. Those IDs remain in `scheduled`. Check them in the Host before retrying any work.
- **Schedule repair** runs on startup, when the pricing schedule changes, or on a manual request. It skips paused and delivered entries. Valid starts are protected even within `minLeadSeconds`. Overdue, conflicting, peak-time and late starts move forward to an available slot, respecting existing reservations. If no slot fits, the original entry remains and the repair report lists the failure.
- **Concurrent submissions** within one plugin instance run in order. Each write rechecks the Host queue, fills gaps between existing reservations and moves on to later windows when needed. The planner looks at up to 14 windows.
- **Tasks are independent**: each has its own scheduled task and its own session; they neither block each other nor does one failure affect the rest.
- **Daily budget** checks today's spending and the average of up to five recent completed tasks with positive costs. Without an average, the guard rejects a batch only if spending has reached the limit (`budget_exceeded`). Zero spend is a valid reading. When the budget is enabled, a missing meter, failed read or invalid daily total returns `budget_unavailable`. The panel keeps your draft so you can retry once the meter recovers.
- **Receipts**: a delivered task shows its session's state (`running` / `pending` / `done`) and real cost. The numbers come from `sessionController.list` and `costMeter.getTopSessions`, cached in memory for 20 seconds and never written to disk — so the plugin needs no storage of its own and cannot drift from the Host's ledger. **It answers "what is the session doing and what did it cost", not "did the work succeed"**: the Host does not record task success and the panel will not guess it.
- **Pause and resume** recheck availability. Pausing releases both the time slot and the place in the queue. Resumes run in request order. Only a confirmed update consumes a place. Resuming does not count toward `maxTasksPerDay`.

- **Changing identity does not move the seat**: `valley_retask` (the panel's **Change model/permission**) only changes the model and permission the task will use; its slot is untouched — it uses `schedule.edit` to write the title and `target` and never touches `timing`. Clearing a pin (empty string) drops that field back to the host default (the model from `modelController.catalog().default`, falling back to `sessionController.modelCatalog().default` on older hosts; the permission from `permissionPresets`' `defaultPreset`); when the default cannot be read it returns `pin_failed` rather than clearing the label while still running the old settings. A task without a pre-created session gets one; an ended task is refused with `ended`.
- **Off-peak cutoff** works independently of messages. For an 08:30 transition to peak pricing, the default latest start is 08:15. The minute-by-minute price check looks for late starts near the cutoff and recovers missed deliveries after the transition. Pending work moves to available off-peak slots. Sessions already started continue normally.
- **Wrap-up messages** are off by default. With `windowEndReminder: true`, the 08:25 poll queues one message per confirmed running session started in this uninterrupted off-peak period. It asks the session to save progress and note unfinished work. Adjacent or overlapping intervals count as one period. The plugin skips idle sessions, unknown states, unavailable automatic pricing, missed reminders and late loads. An existing explicit `true` setting stays enabled.
- **Remaining window capacity** is the smaller of free staggered starts and the remaining `maxPerWindow` allowance. The panel also accounts for remaining room under `maxQueued`.
- **The prompt must stand alone**: a new session cannot see the current conversation, so `prompt` has to carry the context, paths and acceptance criteria in full.

## Limitations

- **The Host must be running**: DSH delivers scheduled tasks; a delivery missed while the machine is off or the app is closed is only made up (the latest one) on the next start.
- **Delivered is not done**: the time arriving only writes the prompt into a new session's inbox and starts it. What the plugin can report is what the Host remembers: the **delivery receipt** (which session, at what time), that session's **current state** (running / waiting to start / ended) and its **real cost** — none of which is "it worked". The Host does not record task success; to judge the result, press **Open session** and see what it actually did.
- **Deleting history** removes the selected schedule entry and keeps its session. Clearing pending work skips ended and delivered entries. Removing history may change the seven-day spending chart and cost estimate based on remaining records.
- **A pinned model or permission needs a pre-created session**: tasks with a model or permission specified in the task or plugin configuration take the "create the session, then deliver" path. Those sessions are created at admission time, so **if the Host restarts and they are gone, the task will fail to deliver when its time comes**. Tasks with nothing pinned are unaffected (their session is created when the time comes). Also, because a `ScheduleRecord` only stores title, prompt, time and target, a pin can only live in the title suffix — **changing that suffix loses the task's pin record** (execution itself is unaffected, but the panel and `valley_queue` no longer know what it pinned).
- **Session cleanup** only applies to cancelled, undelivered work and failed submissions or edits. The plugin may archive a blank, idle session it created during the current load if no other schedule references it. Uncertain ownership or state, including after a reload, leaves the session intact.
- **Budget checks apply to new submissions.** Samples may be scarce and unbilled work may affect the final cost. Existing tasks and live sessions continue even if the meter becomes unavailable or spending reaches the limit.
- **Peak charges remain possible.** Scheduling relies on the Host and periodic checks. A sleeping Host, an already dispatched task or a lack of future capacity may prevent rescheduling. A wrap-up message uses `mode: 'queue'`. A busy session may read the message only after completing its current turn.
- **Resuming may find no seat**: if the planned horizon (14 windows ahead at most) is full, resuming fails with `capacity_exceeded` and the task stays paused instead of being forced into peak hours.
- **Task ownership** depends on title prefixes. Renaming a task can hide it from the plugin. The current process also remembers prefixes from other instances. If instances share a schedule, verify ownership before bulk operations.
- **Changing identity** can leave a stale title if the host updates a session and then rejects the schedule edit. Check the target session before the task runs.
- **Adjacent windows** each reserve an end margin for new tasks. The original-slot check on resume and the wrap-up reminder use the full continuous off-peak period.
- **Extreme combinations of midnight and holidays**: holidays are now date-based all-day windows and repeated and date-based windows apply separately, but if a peak window happens to straddle local midnight and a holiday boundary the worst case puts a task at a neighbouring instant that is still cheap — never into peak hours.
- **An unreadable peak schedule is not announced**: `peakSource: 'unavailable'` (shown in the panel as "peak schedule unavailable, using plugin configuration") only appears in `valley_window` and the panel's status area; there is no separate notification. If you set `windowsSource: config` it never reads the schedule anyway.

## Uninstall

Disable or remove `dsh-valley-queue` in Plugin Manager. Queued scheduled tasks are not deleted: they are ordinary scheduled tasks, so clean them up on the **Automation tasks** page or with `schedule_edit`.

## Development

- Layout, the local dev loop and the release steps are in [CONTRIBUTING.md](CONTRIBUTING.md).
- `npm test` runs the full suite on Node 20, 22 and 24. `npm run pack:check` previews what npm would publish. The checks in `test/package.test.mjs` cover the icon, 640×300 preview, one-image detail page, locale metadata and configuration table.
- Release history is in [CHANGELOG.md](CHANGELOG.md); security reports go through [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
