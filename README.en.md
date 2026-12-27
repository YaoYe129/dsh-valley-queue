# <img src="icon.svg" width="38" height="38" alt="" align="top"> Valley Queue

[中文](README.md) · [Configuration](#configuration) · [Chat tools](#chat-tools) · [Report a bug](#report-a-bug) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

Schedule work for off-peak hours in DeepSeek Harness (DSH). Valley Queue finds available start times, spaces tasks apart and delivers each task into its own session. Choose a workspace and execution identity, then open the target session to check the result.

> **1.0.0** opens with the timeline. Select a task to see its details. Expand the pricing and spending section to see public holidays in the coming month.

![Timeline with scheduled tasks and budget in the Chinese interface](docs/preview-timeline.png)

> **Keep the host running.** Off-peak hours determine when a task is scheduled to start. Long tasks can continue into peak hours. The budget check and optional wrap-up reminder cannot stop a running session.

## Install

Requires Node.js 20 or later and DSH `>=0.2.2-rc.5 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`. The sidebar is included. There is no frontend build step. Also check the Node.js requirement of the DSH release you use.

**Install the local 1.0.0 archive.** Open **Plugins → Add plugin** and enter the absolute path to `dsh-valley-queue-1.0.0.tgz`. Leave the archive compressed. Enable the plugin or reload the host when prompted. The preview and stable builds share a plugin ID, so check the target profile before installing.

You can also run this command from the archive directory. Replace `web` with your profile name if needed.

```sh
dsh plugin --profile web add "$PWD/dsh-valley-queue-1.0.0.tgz"
```

Entering the package name `dsh-valley-queue` installs the public npm release. Check the [GitHub releases](https://github.com/YaoYe129/dsh-valley-queue/releases) for published versions and checksums.

<details>
<summary>Build and install from source</summary>

Run these commands from the project root.

```sh
npm test
npm pack
dsh plugin --profile web add "$PWD/dsh-valley-queue-1.0.0.tgz"
```

</details>

The optional `dsh-cost-meter` provides pricing hours and billing data. If the price schedule is unavailable, the plugin uses the configured fallback, initially **00:30–08:30 in Asia/Shanghai**. Check the source and time zone in the pricing panel against your provider's pricing before scheduling work.

## Your first task

1. Open **Valley Queue** to see scheduled tasks. Expand **Today’s schedule** to see the next available start, countdown, remaining capacity and spending.
2. Choose **Add task**. The first line becomes the title if you leave the name blank. Include the paths, constraints and acceptance criteria the new session will need. It cannot see this conversation.
3. Verify the folder, model, thinking mode and permission. Choose **Queue task** or press `Ctrl / ⌘ + Enter` in the task instructions.
4. Check the pending list for waiting and paused work. After delivery, expand the row and open the target session to verify the result. A delivery receipt confirms only that the host sent the task.

You can also ask in chat.

> Preview two off-peak tasks. First, read the changes from the last week and draft release notes. Second, run the existing tests and report failures with reproduction commands. Do not commit code. Wait for me to confirm the schedule before adding either task.

<details>
<summary>Task files, workspace and execution identity</summary>

![Add task with two sample files](docs/panel-form.png)

</details>

## Appearance

[Task list screenshot](docs/preview-tasks.png) · [Delivery review screenshot](docs/preview-verify.png)

**Tasks** appears before **Timeline**. The first visit opens **Timeline**. Later visits restore the last view you selected. The timeline fills the panel until you select a task. Choose **Back to timeline** or press Esc to close the details.

Select a task for details or **Review** to inspect a delivery. Check the host schedule and session before confirming non-delivery. The host must allow re-seating. Switching tasks or receiving a new record version clears the check.

**Tasks** offers queue and session filters. Only confirmed ended sessions collapse under **All**. Open **Manage queue** to repair the queue or clear pending tasks. Pricing and spending appear below both views.

**Holidays** lists the dates in the price table from today through the same date next month in the pricing time zone. When the next month is shorter, the list ends on its last day. Scheduling uses the full price table.

Use the header swatch to choose Island, Aurora or Sunset, switch modes or change currency. Island dark is the default. Sunset uses the same sun and three ridges in both modes and in the task dialog. View, palette, mode and currency are saved separately on this device. The gallery below shows the published 0.15.1 design, including its previous light Sunset background.

<details>
<summary>All six combinations</summary>

| Palette | Dark | Light |
| --- | --- | --- |
| Island | ![Island dark](docs/panel-dark.png) | ![Island light](docs/panel-light.png) |
| Aurora | ![Aurora dark](docs/panel-aurora-dark.png) | ![Aurora light](docs/panel-aurora-light.png) |
| Sunset | ![Sunset dark](docs/panel-sunset-dark.png) | ![Sunset light](docs/panel-sunset-light.png) |

</details>

The first response includes the queue, workspaces and off-peak hours. Spending, receipts and model choices follow without interrupting your draft. Check the last sync time in the footer or refresh from the toolbar.

### Adjust the daily budget

Select the budget in the banner. The slider adjusts the amount from 0 to 100 in the currency shown when the editor opened. The amount updates as you drag. Type a decimal or a larger amount in the number field. Zero disables the limit. Leave the field empty to restore the default. Choose **Save** to apply changes.

### Attach files to one task

In **Add task** or **Edit task**, write the instructions and choose **Add files** to select one or more files. You can also choose **Enter path**, paste an absolute path and select **Add**. Hosts without a file picker show the path field directly. Use paths on the machine that runs the task.

The task stores file paths only. The new session receives instructions to read the current files when it starts. Access depends on the session’s permissions and file format support. Moving or deleting a file may prevent access. Task details show the full paths. Edit a pending task to remove or replace a path. Removing an attachment leaves the original file intact.

### Model, thinking mode and workspace

In **Add task**, select a model and choose a **Thinking mode** from the levels advertised by that model. **Default** uses the model’s own level. Check the level again after changing models. If the host cannot verify a requested level, the entire batch stays out of the queue.

- **Set queue default** saves the model and thinking mode for new tasks submitted through the panel or chat. Existing reservations, permissions and global Harness settings stay unchanged. **Use host defaults** clears both queue settings.
- If the host cannot save plugin settings, **Save in browser** applies only to the panel in this browser.
- To change a waiting or paused task, expand its details and choose **Model / permission**.
- Each task gets a separate session in the workspace you select. Choose the workspace again if it was removed or its folder changed. Existing sessions stay in place.

On Harness 0.4 the picker shows the main folder and directory count. If several workspaces share a main folder, choose the project by name. The scheduler keeps its ID. New sessions start in the main folder chosen by the host, and overlap checks include known secondary folders. Review the affected appointments if you remove a workspace.

### Automatic updates and checks

While the panel is visible, it checks the host about every 4 seconds for queued, pending or running work and every 15 seconds when idle. It also checks when a start is due or you return to the window. Billing can lag behind session updates. A failed refresh leaves the last successful sync time in the footer.

**Check** flags a missing receipt, a start overdue by a minute, a paused start awaiting verification, a reservation still active after manual delivery, or an unknown session status. A newly delivered message may briefly show **Pending**. Open the session and verify delivery before retrying.

### Edit, review or start a task earlier

- **Edit a task.** Expand a waiting or paused task and choose **Edit task**. Saving the title or instructions preserves the schedule ID, time, folder, identity and pause state. If another edit or a delivery intervenes, copy your draft before reopening the task.
- **Check progress.** Select a status count above the queue to see running sessions, pending responses, ended sessions or records that need review. A schedule can move to history while its session is still running. Open the session to check the actual outcome.
- **Verify a missed start.** A message can arrive before the host saves its receipt. Pause an overdue active reservation first. Check the host schedule and sessions before choosing **Verify and re-seat**. Only confirm if the message never arrived. This updates one existing, unarmed, one-time schedule. Incomplete history, a prior delivery or an unverifiable record prevents re-seating.
- **Start earlier.** For a verifiable one-time task more than 30 seconds away, choose **Start earlier** and review the price and budget. **Replace original start** moves the same appointment to about 10 seconds after confirmation. The original time is replaced. Confirmation expires after 60 seconds. A changed task, price or budget requires another review. Spacing and per-window limits still apply.
- **Check the folder.** The form and task details flag other scheduled, pending or running work in the same known directory. Staggering start times cannot guarantee serial execution. Pause the later task if both may modify the same file. This check compares known paths only. Aliases, symlinks and tasks outside the queue can go undetected.

An early start can fall in a peak period. With manual or fallback hours the actual rate is unknown. The budget is checked before the change. Actual delivery depends on host availability and final charges depend on the provider.

<details>
<summary>How the panel communicates with the host</summary>

The panel uses same-origin loopback routes under `/api/valley-queue/`. A regular `GET state` returns complete JSON. With `application/x-ndjson` support, the first line includes the queue, window, workspaces and task defaults. The `choices` and `costs` updates follow in either order, each with a four-second display deadline. Submission checks the current budget and capacity again.

`POST enqueue`, `preview`, `repair`, `budget`, `retask`, `pause`, `resume` and `cancel` share their implementation with the corresponding tools. The panel sends confirmed one-task changes to `POST reschedule`. The same repair executor serializes these changes. Chat tools cannot supply the confirmation. `POST model-default` checks for concurrent edits before writing this plugin’s model and thinking mode. The `workspace` and `pick-directory` routes rely on host services.

</details>

## Report a bug

Select **Report a bug** at the top of the panel to open GitHub. The link works even if the queue fails to load. If installation fails or the panel will not open, [go directly to the issue form](https://github.com/YaoYe129/dsh-valley-queue/issues/new?template=bug_report.yml).

To include troubleshooting information, open **Diagnostics** in a task row. Review the text and select **Copy summary**. It includes only the version, UTC timestamps, states, price source and known codes. It excludes titles, instructions, paths, accounts, session IDs, raw errors and keys. Paste it yourself if you choose to share it.

The panel only fills in the plugin version. Sign in to GitHub and include your Harness version, the steps you took, what you expected and what happened. You can write in English or Chinese. Your report becomes public when you submit it on GitHub. Redact credentials, account details, local paths and task content from screenshots or logs.

Use [Discussions](https://github.com/YaoYe129/dsh-valley-queue/discussions) for questions and ideas. [Report security vulnerabilities privately](https://github.com/YaoYe129/dsh-valley-queue/security/advisories/new).

## Scheduling and spending

- **The margin applies at the actual transition to peak prices.** If peak pricing starts at 08:30, the default last start is 08:15. Adjacent or overlapping windows share a continuous off-peak period, with separate per-window limits. If enabled, the reminder goes out around 08:25 to confirmed running sessions that received tasks during that period. A missed reminder, unknown session state or unavailable automatic price schedule skips the message.
- **Pricing changes.** Pausing releases a slot. Resuming tries the original start before moving later. Startup, pricing changes and bulk repair can move future reservations. Automatic moves stop in the last ten seconds. If no usable off-peak seat remains, the plugin tries to pause affected one-shots. Review the new hours before resuming. If automatic moves are disabled and a replacement is available, you have time to repair the seat manually. The plugin checks again near the original start.
- **Clean restarts.** When the Host provides a profile directory and task versions, the plugin tries to pause waiting one-shots before unloading. A local `.dsh-valley-queue-*.json` file in the profile records only the ID, original time and paused version of each reservation. On restart the plugin restores only the unchanged reservations it parked and still manages. Manual pauses, edits, deliveries and cancellations are respected. Review paused tasks if the file is missing or unreadable.
- **Missed starts.** With startup repair enabled, an appointment missed during a clean shutdown can be rescheduled within the same continuous off-peak window if its complete history confirms no delivery and there is still room. A missed window leaves the appointment paused. Check Host history and sessions before rescheduling a task whose delivery is unclear.
- **Limits.** The plugin checks near the deadline and tries to pause invalid starts after sleep. Power loss, forced termination, storage or scheduler failures, or a Host dispatch that has already begun can still lead to peak-time execution. Before going offline, manually pause any work that must stay stopped and confirm its state in the Host scheduler.
- **Review the rules before submitting.** The form shows the source, rule time zone, holiday overrides and any reason for using fallback hours. If the rules change while you type, review the new times and resubmit your retained draft. Expand the latest pricing change above the queue to see affected appointments, including those that kept their original times.
- **Tasks have separate sessions.** Directory and agent preset precedence is task, batch, plugin configuration, then originating session. The sidebar falls back to host defaults. A model or permission pin creates the session up front. Other tasks create it at delivery. Verify the target if a host restart removed a prepared session.
- **The budget applies at admission.** It is disabled by default. When enabled, the plugin checks today's total host spending and estimates the new batch using up to five recent completed runs with positive bills. Without a sample, only current spending is checked. An unreadable daily total blocks new submissions. Already queued and running work continues. Final charges depend on actual usage.
- **The seven-day chart uses delivery dates.** It includes retained queue records, so its scope differs from the host-wide daily total. Receipts can be cached for 20 seconds. Incomplete data shows only known spending. Budgets are in USD. The CNY display uses a fixed rate of 7.2 per USD.
- **Check the scope before deleting.** Clearing pending tasks skips delivered records. Removing an ended record keeps its session but may change the chart and average cost. Cancellation or rollback can archive a session only when the current instance can verify it created that session and the session is blank, idle and unreferenced.

## Configuration

See [cordis.patch.yml](cordis.patch.yml) for the bundled defaults. For custom hours, put the following fields in the plugin's `config` and re-enable the plugin. Set `windowsSource` explicitly so the host's price schedule does not override the custom hours.

```yaml
windowsSource: config
timeZone: Asia/Shanghai
windows:
  - start: '00:30'
    end: '08:30'
    weekdays: [1, 2, 3, 4, 5]
  - start: '00:00'
    end: '00:00'
    weekdays: [6, 7]
```

| Field | Default | Purpose |
| --- | --- | --- |
| `timeZone` | `Asia/Shanghai` | IANA zone for display and custom rules. Imported pricing may use its own zone. |
| `windows` | `00:30–08:30` | Custom or fallback rules. Use one or more intervals with optional seconds. End times at or before the start cross midnight. |
| `windows[].weekdays` | `[]` | ISO weekdays from 1 to 7. Empty means every day. |
| `windowsSource` | `costMeter` | Read the host price schedule every minute. Set `config` to use only your rules. |
| `staggerSeconds` | `300` | Minimum gap between starts in seconds, including across batches. |
| `minLeadSeconds` | `60` | Minimum lead time in seconds for a new start. |
| `minWindowRemainingSeconds` | `900` | Seconds of continuous off-peak time required at launch. Use 0 to disable the margin. |
| `maxTasks` | `20` | Maximum tasks per request, capped at 50. |
| `maxPerWindow` | `0` | Cap shared by all batches within one window. Zero uses available slots. |
| `maxQueued` | `40` | Pending limit. Paused and ended tasks do not count. |
| `maxTasksPerDay` | `0` | Daily creation limit. Zero disables it. Resuming a task does not add to it. |
| `dailyBudgetUsd` | `0` | Daily budget in USD. Zero disables it. A positive limit requires today's spending data. |
| `defaultModel` | `''` | A `provider/model` pin. Leave blank for the host default. |
| `defaultReasoningEffort` | `''` | Reasoning effort ID for the default model from `valley_options` → `efforts`. Leave blank for the model default. |
| `defaultPermission` | `''` | Host permission preset. Leave blank for the host default. |
| `windowEndReminder` | `false` | Optional wrap-up message about five minutes before peak pricing resumes. |
| `repairOnStart` | `true` | Check pending reservations and move invalid ones on startup. |
| `repairOnWindowChange` | `true` | Recheck reservations when the pricing rules change. |
| `titlePrefix` | `【谷价】` | Title prefix identifying this queue. Give each instance a distinct, non-overlapping prefix. |
| `titlePrefixHistory` | `[]` | Previous prefixes for this queue. List them explicitly when renaming. |
| `cwd` | `''` | Default working directory for new tasks. |
| `agentPreset` | `''` | Default agent preset for new sessions. |

**Check prefixes when upgrading or running multiple instances.** Each instance recognises its current title prefix and only those previous prefixes explicitly listed in `titlePrefixHistory`. Avoid identical or overlapping prefixes. Include the previous prefix when renaming your queue. Editing titles or their trailing identity tags by hand can break task identification.

## Chat tools

| Tool | Purpose |
| --- | --- |
| `valley_window` | Inspect time zones, pricing source, current and next windows, capacity and budget. |
| `valley_options` | List providers, models, supported reasoning levels (`efforts`), defaults and permission presets. |
| `valley_preview` | Preview a `count` of 1–50 tasks. Inspect `slots`, `shortfall`, `requiredBatches` and `admissionRefused`. |
| `valley_enqueue` | Pass a `tasks` array. Each item needs `prompt` and can include `title`, `cwd`, `workspaceId`, `agentPreset`, `model`, `reasoningEffort` and `permission`. Include the main folder as `cwd` when supplying a `workspaceId`. Supply the model’s `efforts[].id` or an empty string for its default. |
| `valley_queue` | List waiting tasks. Use `active: false` to include paused and ended records and `detail: true` for instructions. |
| `valley_pause` | Pause the supplied `ids` and free their slots. |
| `valley_resume` | Resume `ids` in order. An occupied slot moves the task later. |
| `valley_retask` | Send `id` with `title` or `prompt` to edit content. Change `model`, `reasoningEffort` or `permission` separately. Changing models clears the previous level. An empty effort selects the model default. Pass the queue’s `updatedAt` as `expectedUpdatedAt` to detect intervening changes. Omitted fields stay unchanged. Clearing a title uses the first instruction line. |
| `valley_cancel` | Delete selected schedule records by `ids`. Use `all: true` to clear only undelivered waiting and paused tasks. |
| `valley_repair` | Recheck future reservations, optionally limited to `ids`. Resolve `verify_delivery` in the panel. |
| `valley_budget` | Read without arguments. Set a temporary `dailyBudgetUsd`, use `0` to disable or `null` to restore configuration. |

### Recovering from errors

- A failed quantity or budget check rejects the batch. If time is limited, the planner fills available slots in input order across at most 14 windows. `taskNumber` in `scheduled` and `unscheduled` starts at 1. Retry only the unplaced tasks.
- For `create_unconfirmed`, timeouts or a dropped response, check the queue and the Host scheduler first. The panel preserves the draft and blocks another submission in that dialog. Tools list uncertain task numbers and possible IDs in `unconfirmed`. Even an empty `candidateIds` cannot prove the write failed. Retry only tasks you have verified are missing.
- For `schedule_failed`, inspect `rolledBack` and `rollbackFailed`. Check any IDs whose removal was unconfirmed before retrying. The daily count keeps its high-water mark while running and is rebuilt from retained records after a reload.
- On `edit_unconfirmed`, refresh and inspect the original schedule before taking another action. The host may already have saved the change.
- Identity changes check the schedule version. Refresh on `edit_conflict`. Partial failures trigger an attempt to restore the prior settings. For `identity_unconfirmed`, check the target session before it runs or before retrying.

## Removal and development

DSH retains its scheduled tasks after you disable or uninstall the plugin. A clean unload may leave waiting tasks paused. Cancel pending work first or manage it from the host's scheduled tasks page.

Run `npm test` for the suite and `npm run pack:check` to inspect packaged files. See the [contribution guide](CONTRIBUTING.md) and [security policy](SECURITY.md) for maintenance and private reporting instructions.
