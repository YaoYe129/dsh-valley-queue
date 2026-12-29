# <img src="icon.svg" width="38" height="38" alt="" align="top"> Valley Queue

[中文](README.md) · [Configuration](#configuration) · [Chat tools](#chat-tools) · [Report a bug](#report-a-bug) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

Schedule work for off-peak hours in DeepSeek Harness (DSH). Valley Queue finds available start times and spaces tasks apart. New tasks start separate sessions. Follow-ups continue in the original conversation.

> **1.1.5** shows the concurrency limit, running count and reasons for waiting in both views. Preview dispatch changes, compare appointment times after resuming a task and keep your draft when another edit arrives. Scheduling, billing and the configuration format stay the same.

![Timeline with scheduled tasks and budget in the Chinese interface](docs/preview-timeline.png)

> **Keep the host running.** Off-peak hours determine when a task is scheduled to start. Long tasks can continue into peak hours. The budget check and optional wrap-up reminder cannot stop a running session.

## Install

Requires Node.js 20 or later and DSH `>=0.2.2-rc.5 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`. The sidebar is included. There is no frontend build step. Also check the Node.js requirement of the DSH release you use.

**Install 1.1.5** by downloading [`dsh-valley-queue-1.1.5.tgz`](https://github.com/YaoYe129/dsh-valley-queue/releases/download/v1.1.5/dsh-valley-queue-1.1.5.tgz). Open **Plugins → Add plugin** and enter the absolute path to the archive. Leave it compressed. Enable the plugin or reload the host when prompted. The preview and stable builds share a plugin ID, so check the target profile before installing.

Wait for active tasks to finish before upgrading. Reload the host and all open sidebars after installation. If you tested a build with the same version, install from a fresh directory to avoid reusing cached files.

You can also run this command from the archive directory. Replace `web` with your profile name if needed.

```sh
dsh plugin --profile web add "$PWD/dsh-valley-queue-1.1.5.tgz"
```

Entering the package name `dsh-valley-queue` installs the public npm release. Check the [GitHub releases](https://github.com/YaoYe129/dsh-valley-queue/releases) for published versions and checksums.

<details>
<summary>Build and install from source</summary>

Run these commands from the project root.

```sh
npm test
npm pack
dsh plugin --profile web add "$PWD/dsh-valley-queue-1.1.5.tgz"
```

</details>

The optional `dsh-cost-meter` provides pricing hours and billing data. If the price schedule is unavailable, the plugin uses the configured fallback, initially **00:30–08:30 in Asia/Shanghai**. Check the source and time zone in the pricing panel against your provider's pricing before scheduling work.

## Your first task

1. Open **Valley Queue** to see scheduled tasks. Expand **Today’s schedule** to see the estimated start for a new task, the countdown and today's spending. If the current off-peak window is full, the panel explains the delay when a later slot is available.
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

**Tasks** appears before **Timeline**. The first visit opens **Timeline**. Later visits restore the last view you selected. Clicking the current view again keeps your filters, selected history records and open details.

In either view, press Esc to close one layer at a time, starting with the open menu, editor or diagnostics summary. Closing the details returns focus to the task. You can also choose **Back to timeline** to restore the full timeline.

Select a task for details or **Review** to inspect a delivery. If you opened **Review** from **Tasks**, you can return to your place in the list. Check the host schedule and session before confirming non-delivery. The host must allow re-seating. Switching tasks or receiving a new record version clears the check.

**Tasks** offers queue and session filters. With a list tab focused, use the left and right arrow keys to switch tabs, or Home and End to jump to the first and last tabs. In **All**, the **Ended sessions** group includes both **Session ended** and **Session not found**. Expand it or open **History** to see each record’s status and charges. You can still filter the two statuses separately.

**Manage queue** applies to the entire pending queue. Select **All** or **Pending**, clear the search and any status filter, then expand **Manage queue** to check how many tasks you can clear. Choose **View full queue** to leave a status filter. History and Archived hide both global actions.

**Clear and remove.** The panel checks the entire pending queue before a clear. If another window adds, removes, pauses or edits a task, review the updated list and confirm again. A clear already in progress skips tasks that change. If a single task is edited or delivered before removal, review the latest record first.

**Check the result.** The panel checks the host’s response when you pause, resume, clear, reschedule or remove tasks, delete records in bulk, or change the model or permissions. It warns you if the response is incomplete, identifies the wrong task or lists the same task as both successful and skipped. The model and permission editor keeps your draft if the change is unconfirmed. Check the latest task status and session settings before retrying.

When you add a task, the panel checks the reservation ID, count and scheduled time. It checks the original and new times when you advance or re-seat a task. Review the latest queue before retrying an unconfirmed change. Saving a budget reads back the effective cap. If the amount or persistence cannot be confirmed, the editor keeps your input.

An immediate follow-up needs explicit acceptance. An off-peak follow-up needs a valid reservation ID and time. The panel keeps unconfirmed drafts so you can check the original session and queue. After creating a workspace, the panel checks its folder and ID against the refreshed workspace list. It keeps the entered name and path if it cannot confirm a unique match. Saving the queue defaults also checks the effective model and thinking mode and keeps your selection on an unconfirmed save.

**Batch results.** In **Tasks**, expand the latest result after clearing pending tasks, deleting history or rescheduling. Choose **All**, **Completed**, **Skipped**, **Failed** or **Unconfirmed**. The left and right arrow keys, Home and End skip empty filters. Press Esc to collapse the details.

- Compare the original and new dates and times in the host’s display time zone. The difference shows elapsed time, including across daylight saving changes. First assignments have no previous time. Unchanged reservations have a separate count.
- Review the suggested next step for each exception. **Locate task** clears the search, switches views and focuses the task without repeating the action. You cannot locate or restore a deleted task.
- If the host returns incomplete or inconsistent times for a batch, the panel marks the entire rescheduling result as unconfirmed. Refresh and check the host schedule. Results stay in this panel until dismissed, replaced or reloaded.

**If a refresh fails**, the panel shows the last sync time and disables actions such as deleting, clearing and rescheduling. Choose **Retry** or wait for the next successful refresh. Retrying sync reads the queue without repeating your last action.

Expand an ended session to see its status, cost and available session link in the heading. Long workspace paths and model names have room to wrap. Scheduled and delivered times share one entry when they match. Select **Diagnostics** at the bottom to review the shareable summary.

The schedule and spending appear side by side above both views and stack on narrow screens. Select **Today’s schedule** to see the time zone, a countdown in seconds and the estimated start time for a new task. Select **Host spend today** or **Last 7 days · Queue** to see price tiers, public holidays, daily totals, average cost and the queue count. Without a daily budget, **Queue spend today** counts only retained queue records.

If seven-day spending is unavailable, select **Reload** in the chart. This keeps your budget draft intact. The chart marks days with incomplete records with a dashed line and adds up only known charges.

**Holidays** lists the dates in the price table from today through the same date next month in the pricing time zone. When the next month is shorter, the list ends on its last day. Scheduling uses the full price table.

Use the header swatch to choose Island, Aurora or Sunset, switch modes or change currency. Island dark is the default. The dashboard and task dialog share the same landscape. View, palette, mode and currency are saved separately on this device.

The schedule and spending cards share a panorama when displayed side by side. On Island, the horizon marks zero spend and a small sailboat moves with the waves. Move the pointer across either card to sway the palms on Island, unfold the lights above the snowy peaks and pines in Aurora, or shift the layered ridges in Sunset. All three landscapes render locally in light and dark modes, with no remote images.

<details>
<summary>All six combinations</summary>

| Palette | Dark | Light |
| --- | --- | --- |
| Island | ![Island dark](docs/panel-dark.png) | ![Island light](docs/panel-light.png) |
| Aurora | ![Aurora dark](docs/panel-aurora-dark.png) | ![Aurora light](docs/panel-aurora-light.png) |
| Sunset | ![Sunset dark](docs/panel-sunset-dark.png) | ![Sunset light](docs/panel-sunset-light.png) |

</details>

The first response includes the queue, workspaces and off-peak hours. Spending, receipts and model choices follow without interrupting your draft. Check the last sync time in the footer or refresh from the toolbar.

### Search, duplicate and manage tasks

**Search tasks.** In either view, separate keywords with spaces. If you use an input method editor (IME), results update when you finish composing the text. Every word must match the same task, but matches can span the title, instructions, workspace name, path, model and task ID (including short IDs like `#0007`). Results highlight title matches and identify other fields that matched. If your current view has no results, choose a matching count in **All tasks** or **Archived** to keep your search and focus the first result there. Choose **Clear search** to clear the query and return focus to the search box.

**Keyboard navigation.** In the search box, press Enter or ↓ to focus the first visible task. Use ↑ and ↓ to move between titles and Enter to open details. Press ↑ on the first title to return to the search box.

**Select history records.** In **Tasks → History**, choose **Select** to archive ended records. The panel keeps your selection when you click the active **History** or **Archived** tab again or change only the case, spacing or order of search terms.

Archiving is local and keeps spending totals intact. Only windows that share the same browser storage area sync archive changes. The **Undo** button counts down from eight seconds. Changes to unrelated records in other windows preserve your selection and undo. A change to a record in the same batch invalidates its confirmation or undo. Check those records again. You can still restore records later from **Archived**. If all records are archived, the timeline points you there.

**Undo** applies only to local archiving. Deleting records is permanent and affects queue totals. The conversations remain available. Changed or unverified records require another check.

**Duplicate task** opens an editable new task with the original text, files and available settings. Verify the workspace before submitting. Use a follow-up to keep the conversation context. Finish creating a workspace or cancel that step before submitting. Closing an edited, duplicated or follow-up draft asks before discarding changes. Choose to continue editing before selecting a folder or creating a workspace while that confirmation is open.

If a reply is lost, check the queue and the original conversation or host schedule before retrying. Reopen the form and confirm whether the submission went through. Pending drafts and recent request IDs are held in memory. Reloading the plugin clears that protection.

### Adjust the daily budget

Select the budget amount on the spending card. The slider adjusts the amount from 0 to 100 in the currency shown when the editor opened. The amount updates as you drag. Type a decimal or a larger amount in the number field. Zero disables the limit. Leave the field empty to restore the default. Choose **Save** or press **Enter** in the amount field to apply changes. Press **Esc** to cancel.

The editor preserves small limits such as `$0.001`. After currency conversion, a positive charge that would round to zero appears as `<$0.01` or `<¥0.01`.

The panel stores the override in the plugin configuration or host profile directory when possible. Otherwise it flags the change as temporary. Amber indicates 80% used. At 100% the balance shows that the limit has been reached. Admission checks do not terminate running tasks.

### Choose a dispatch mode

Select **Dispatch mode** beside the search box in **Tasks** or **Timeline**, choose a mode and select **Save**. Changes apply to this whole queue, including pending tasks. When space allows, the button also shows the current mode, such as **Limit 3**.

The limit and running and waiting counts cover the entire queue, even during a search or filter. A task can still wait below the limit because reservation order and off-peak windows apply. A dash means the count is unavailable.

Review **After saving** before changing the policy. Lowering the cap lets running tasks finish. Raising it does not guarantee an immediate start. The panel checks the mode, limit and persistence against a fresh host read after saving. If the results disagree, it keeps your selections. Refresh and check them before trying again.

Only **Limited** mode has an editable concurrency limit. The same control shows **Fixed at 1** for serial dispatch and **No limit** for staggered dispatch. Switching back to **Limited** restores your previous number.

If you see a restart notice, wait for active tasks to finish, then quit and reopen DeepSeek Harness. Refreshing the panel fetches new data but leaves the running scheduler in place.

| Mode | When the scheduled time arrives |
| --- | --- |
| **Limited (default)** | Run up to three tasks at once. Use the stepper or type a positive whole number in **Concurrency limit**. Other tasks wait for an opening. |
| **Serial** | Start one task at a time. A task that finishes, fails or is interrupted releases its slot. |
| **Staggered** | Deliver at the scheduled times with no queue limit on overlapping work. |

Lowering the limit lets active tasks finish. Sessions waiting for approval or input still count. All modes respect scheduled times and off-peak rules. A free slot never advances a reservation. Tasks that miss their time wait in order for a suitable off-peak start. Early starts and immediate follow-ups cannot start another session when the limit is reached. A follow-up to a running session can still queue for its next turn.

Deleting a delivery record leaves the session running. The host may send a deletion notice to that session. Its slot stays occupied until it becomes idle. To stop a task, interrupt it in the session.

If another instance saves budget or dispatch settings during a reload, reopen the settings to review the current values. A damaged local budget file blocks new bookings until you save a valid limit or restore the default. A damaged dispatch file temporarily switches the queue to serial mode. Host dispatch changes apply immediately unless you have a separately saved preference.

Tasks **Waiting for a slot** still count toward the queue limit. The plugin temporarily pauses them in the host scheduler to prevent excess deliveries. Manage them in Valley Queue. Manual pauses stay paused. When a profile directory is available, a file ending in `.holds.json` records only reservation IDs, times and versions. An external edit invalidates the old record. The panel flags temporary settings. Work started directly in the host scheduler, other queues or other apps is outside this limit.

If dispatch hold records become unreadable, the warning stays visible. Check the host appointments before resubmitting anything. The plugin keeps the original file and stores newly confirmed holds in `.pending.holds.json`. After recovery it reclaims only undelivered pauses whose reservation ID, revision and scheduled time still match.

### Continue an existing conversation

Select a delivered task in the timeline or open **Tasks → History**. Choose **Add follow-up** in the details or the **•••** menu. Check the original task and session ID, then enter your instructions and attach any files. The original session keeps its context, workspace, model and permissions.

- **Off-peak** is the default. Select **Queue task** to schedule one message to the original session. The reservation has a ↪ marker. You can edit its text, pause it or cancel it without removing the conversation.
- **Send now** can incur peak rates. Select **Send message** to deliver directly to the original session without creating a reservation. A busy session queues the message for a later turn.

Both modes respect the configured daily spending and task limits. Acceptance confirms delivery only. If the session has been deleted, archived or cannot be verified, the plugin will not create a replacement. If the result is uncertain, check both the conversation and queue before sending again.

The latest retained delivery carries the session's cumulative bill. Earlier entries display **Shared bill** and still link to the conversation. Direct messages count toward the same session bill.

### Attach files to one task

In **Add task** or **Edit task**, choose **Add files** to select one or more files accessible to the machine that runs the task. If the host cannot provide local file paths, **Add files** is disabled. You can still view and remove existing attachments. Compatible hosts check paths when you choose, edit and submit files. Replace or remove missing and unreadable files. You still need access at execution time.

The task stores file paths only. The new session receives instructions to read the current files when it starts. Access depends on the session’s permissions and file format support. Moving or deleting a file may prevent access. Task details show the full paths. Edit a pending task to remove or replace an attachment. Removing an attachment leaves the original file intact.

### Model, thinking mode and workspace

In **Add task**, select a model and choose a **Thinking mode** from the levels advertised by that model. **Default** uses the model’s own level. Check the level again after changing models. If the host cannot verify a requested level, the entire batch stays out of the queue.

- **Set queue default** saves the model and thinking mode for new tasks submitted through the panel or chat. Existing reservations, permissions and global Harness settings stay unchanged. **Use host defaults** clears both queue settings.
- If the host cannot save plugin settings, **Save in browser** applies only to the panel in this browser.
- To change a waiting or paused task, expand its details and choose **Model / permission**.
- Each new task gets a separate session in the workspace you select. Choose the workspace again if it was removed or its folder changed. Existing sessions stay in place.

On Harness 0.4 the picker shows the main folder and directory count. If several workspaces share a main folder, choose the project by name. The scheduler keeps its ID. New sessions start in the main folder chosen by the host, and overlap checks include known secondary folders. Review the affected appointments if you remove a workspace.

### Motion and task alerts

Open the palette menu to select **Full**, **Reduced** or **Off**. Reduced mode keeps brief fades and stops landscape animation. With motion off or your system set to reduce motion, the panel switches views immediately.

In Full mode, animations last 150 ms for search results, 200 ms for archiving and 220 ms for undoing an archive. A checkmark confirms success. When sync resumes, the status at the bottom of the panel fades back to **Connected**.

Switching search scope fades in results over 160 ms and highlights the target for 600 ms. Batch details expand and collapse over 200 ms. After a confirmed budget update, the balance change and checkmark animate for 220 ms. Error borders fade in over 180 ms. The countdown stays readable as digits with reduced motion or animations turned off.

With full motion, a new appointment rolls into view over 240 ms. Filtering fades and repositions results over 180 ms. Locating an exception highlights it in amber for 800 ms. Confirmation panels expand over 200 ms. A confirmed workspace selection shows a 220 ms checkmark. Reduced mode keeps short fades. Off or a system request for reduced motion shows results immediately.

Dispatch counts roll over 220 ms. A waiting task that starts running gets a 400 ms pulse. Mode selection and pause or resume icons change over 200 ms. Concurrency previews expand and edit conflict borders fade in over 180 ms. A single rescheduled task uses the same 240 ms time comparison as batch results.

In Full mode, opening **Today’s schedule** moves the queue down smoothly. Select it again partway through to reverse the movement. You can also open the spending chart while editing your budget without losing the amount you typed.

The underline follows your selection as you switch between **Tasks** and **Timeline**. Timeline details slide in from the right on wide screens and from below on narrow screens. When you close the details, focus returns to the task immediately as the panel slides out. **More actions** opens above or below its button according to the available space. Closing the task dialog returns keyboard focus to the button that opened it.

The panel tells you if the host lacks **Open session** support or cannot open a session. Error messages stay visible for six seconds.

Toggle alerts for completed or ended sessions, execution issues, review and requests for input independently. Desktop notifications are off by default. Enabling them requires host support and permission. While the plugin is running it then checks about every 15 seconds outside the panel. Only counts and status appear in desktop notifications.

Check the conversation when the agent needs input. **Completed** means the host confirmed a completed turn. **Execution issue** indicates an error or interruption. **Session ended** means the host only confirmed that the session stopped.

### Automatic updates and checks

The timeline makes room for new tasks and highlights the new time when a task moves. The **now** line can cross a scheduled start while the task is still waiting. When the host confirms a task has started, the timeline node pulses green and a highlight travels once around the task row. Choose **Review** to follow the amber highlight from the selected row to the delivery details.

Moving the pointer near the schedule card’s edge lights up a short section of the border. Expanded tasks in the list have a short marker beside the title. With reduced motion enabled, the edge effects stay off and the marker and status text remain visible.

Only changed digits roll when the remaining budget updates on the same day in the same currency. When off-peak pricing starts with the schedule card visible, a six-second animation plays once. On Island, the sun or crescent moon sets below the horizon, leaving a shimmer on the water. In Aurora, the lights sweep across the snowy peaks and fade to a soft teal and violet glow. In Sunset, the sun slips behind the ridges. Refreshing unchanged data does not replay the animation. The landscape stays still when your system requests reduced motion.

While the panel is visible, it checks the host about every 4 seconds for queued, pending or running work and every 15 seconds when idle. It also checks when a start is due or you return to the window. Billing can lag behind session updates. A failed refresh leaves the last successful sync time in the footer.

The plugin preloads the queue once when the interface is idle. By default, closing the panel stops polling and lets the current read finish. Reopening shows the last queue and continues the countdown. If a refresh or a scheduled start is due, you can edit tasks as soon as the host confirms the schedule. Billing and model choices can arrive later. Automatic checks prefer the local ledger. A manual refresh requests the full meter reading.

The cache stays in memory for this plugin activation, even if the panel has been closed for more than five minutes. Changing tasks or the budget, disabling the plugin or reloading it clears the cache. If you open the panel before the preload finishes, the first visit still waits for the host to return the queue.

If a delivered session is missing from the list or its status is incomplete, the plugin checks its ID without waking it. It allows a minute for a new delivery to sync. When the host confirms **Session not found**, the panel keeps the delivery time and known charges, hides **Open session** and checks again on refresh. A charge alone cannot confirm completion.

**Check** flags a missing receipt, a start overdue by a minute, a paused start awaiting verification, a reservation still active after manual delivery, or an unknown session status. A newly delivered message may briefly show **Pending**. Open the session and verify delivery before retrying.

### Edit, review or start a task earlier

- **Edit a task.** Expand a waiting or paused task and choose **Edit task**. The panel checks the title, instructions, attachment paths and original appointment after saving. It keeps your draft if it cannot verify the changes. Check the queue before retrying.
- **Resolve an edit conflict.** Compare **Latest task** with **Your draft**. **Copy draft** includes the title, instructions and file paths. Check for private details before sharing. If clipboard access is blocked, copy from the draft box manually. For editable tasks, choose **Reload task** and confirm **Replace draft**. If the task changes again, your draft stays intact.
- **Change execution settings.** The panel checks the model, thinking mode, permission and target session against the refreshed task. Hosts with session readers also verify the live selections. On older hosts, checks are limited to the available receipts and schedule records. If a change is unconfirmed, check the target session before retrying.
- **Pause or resume.** The panel verifies the status and appointment before confirming the change. If your original slot expired or another task took it, compare both times and the elapsed delay in either view. Repeated clicks or Enter presses during verification send only one write.
- **Check progress.** Select a status count above the queue to see running sessions, pending responses, ended sessions or records that need review. A schedule can move to history while its session is still running. Open the session to check the actual outcome.
- **Verify a missed start.** A message can arrive before the host saves its receipt. Pause an overdue active reservation first. Check the host schedule and sessions before choosing **Verify and re-seat**. Only confirm if the message never arrived. This updates one existing, unarmed, one-time schedule. Incomplete history, a prior delivery or an unverifiable record prevents re-seating.
- **Start earlier.** For a verifiable one-time task more than 30 seconds away, choose **Start earlier** and review the price and budget. **Replace original start** moves the same appointment to about 10 seconds after the checks finish. The 60-second confirmation period includes time spent checking the host. The original appointment stays in place if confirmation expires, the start is now 30 seconds away or closer, or the task, price period, budget day or balance changes. Spacing and per-window limits still apply.
- **Check the folder.** The form and task details flag other scheduled, pending or running work in the same known directory. Staggering start times cannot guarantee serial execution. Pause the later task if both may modify the same file. This check compares known paths only. Aliases, symlinks and tasks outside the queue can go undetected.

An early start can fall in a peak period. With manual or fallback hours the actual rate is unknown. The budget is checked before the change. Actual delivery depends on host availability and final charges depend on the provider.

<details>
<summary>How the panel communicates with the host</summary>

The panel uses `POST followup` for continuations. The host checks the destination against the original delivery receipt.

The panel uses same-origin loopback routes under `/api/valley-queue/`. A regular `GET state` returns complete JSON. With `application/x-ndjson` support, the first line includes the queue, window, workspaces and task defaults. The `choices` and `costs` updates follow in either order, each with a four-second display deadline. Submission checks the current budget and capacity again.

`POST enqueue` checks request IDs for retries. The `check-files` endpoint checks local paths, `budget` stores panel settings and `cancel` checks `clearRevision` for the pending queue, `remove` for a single ID and revision, or `history` for batch removal of matching deliveries. The panel sends confirmed one-task changes to `POST reschedule`. The same repair executor serializes these changes. Chat tools cannot supply the confirmation. `POST model-default` checks for concurrent edits before writing this plugin’s model and thinking mode. The `workspace` and `pick-directory` routes rely on host services.

</details>

## Report a bug

Select **Report a bug** at the top of the panel to open GitHub. The link works even if the queue fails to load. If installation fails or the panel will not open, [go directly to the issue form](https://github.com/YaoYe129/dsh-valley-queue/issues/new?template=bug_report.yml).

To include troubleshooting information, open **Diagnostics** in a task row. Review the text and select **Copy summary**. It includes only the version, UTC timestamps, states, price source and known codes. It excludes titles, instructions, paths, accounts, session IDs, raw errors and keys. Paste it yourself if you choose to share it.

The panel only fills in the plugin version. Sign in to GitHub and include your Harness version, the steps you took, what you expected and what happened. You can write in English or Chinese. Your report becomes public when you submit it on GitHub. Redact credentials, account details, local paths and task content from screenshots or logs.

Use [Discussions](https://github.com/YaoYe129/dsh-valley-queue/discussions) for questions and ideas. [Report security vulnerabilities privately](https://github.com/YaoYe129/dsh-valley-queue/security/advisories/new).

## Scheduling and spending

- **Schedule first, then apply the dispatch mode.** New tasks take available slots in submission order within each batch. They can fill gaps between existing reservations. By default, the scheduler leaves at least one minute before the first start and five minutes between reservations. With an empty queue and enough off-peak time, three tasks submitted together at 20:00 are scheduled for 20:01, 20:06 and 20:11. With a limit of two, the third task waits if the first two are still running at 20:11. Keep steps that require the previous step to succeed in one task.
- **The margin applies at the actual transition to peak prices.** If peak pricing starts at 08:30, the default last start is 08:15. Adjacent or overlapping windows share a continuous off-peak period, with separate per-window limits. If enabled, the reminder goes out around 08:25 to confirmed running sessions that received tasks during that period. A missed reminder, unknown session state or unavailable automatic price schedule skips the message.
- **Pricing changes.** When following host prices, the queue checks off-peak hours before booking, scheduling a follow-up or resuming. Manual windows stay in effect when configured. Startup, pricing changes and bulk repair can move future reservations. Automatic moves stop in the last ten seconds. If no usable off-peak seat remains, the plugin tries to pause affected one-shots. Review the new hours before resuming. If automatic moves are disabled and a replacement is available, you have time to repair the seat manually. The plugin checks again near the original start.
- **Pause and resume.** Pausing releases a slot. Resuming tries the original start before moving later. Tasks waiting for dispatch keep their order if they miss their start times. During the same plugin run, you can edit a confirmed paused task after its scheduled start and still resume it. A restart or an external edit may require you to verify delivery first.
- **Clean restarts.** When the Host provides a profile directory and task versions, the plugin tries to pause waiting one-shots before unloading. A local `.dsh-valley-queue-*.json` file in the profile records only the ID, original time and paused version of each reservation. On restart the plugin restores only the unchanged reservations it parked and still manages. Manual pauses, edits, deliveries and cancellations are respected. Review paused tasks if the file is missing or unreadable.
- **Missed starts.** With startup repair enabled, an appointment missed during a clean shutdown can be rescheduled within the same continuous off-peak window if its complete history confirms no delivery and there is still room. A missed window leaves the appointment paused. Check Host history and sessions before rescheduling a task whose delivery is unclear.
- **Limits.** The plugin checks near the deadline and tries to pause invalid starts after sleep. Power loss, forced termination, storage or scheduler failures, or a Host dispatch that has already begun can still lead to peak-time execution. Before going offline, manually pause any work that must stay stopped and confirm its state in the Host scheduler.
- **Review the rules before submitting.** The form shows the source, rule time zone, holiday overrides and any reason for using fallback hours. If the rules change while you type, review the new times and resubmit your retained draft. Expand the latest pricing change above the queue to see affected appointments, including those that kept their original times.
- **New tasks have separate sessions.** Directory and agent preset precedence is task, batch, plugin configuration, then originating session. The sidebar falls back to host defaults. A model or permission pin creates the session up front. Other new tasks create it at delivery. Verify the target if a host restart removed a prepared session.
- **The budget applies at admission.** It is disabled by default. When enabled, the plugin checks today's total host spending and estimates the new batch using up to five recent completed runs with positive bills. Without a sample, only current spending is checked. An unreadable daily total blocks new submissions. Already queued and running work continues. Final charges depend on actual usage.
- **The seven-day chart uses delivery dates.** It includes retained queue records, so its scope differs from the host-wide daily total. Receipts can be cached for 20 seconds. If any bills are missing, the summary shows only known amounts and hides the trend line. Budgets are in USD. The CNY display uses a fixed rate of 7.2 per USD.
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
| `dispatchMode` | `limited` | Queue-wide dispatch policy. Choose `serial`, `limited` or `staggered`. |
| `maxConcurrency` | `3` | Maximum simultaneous tasks in limited mode. Use a positive integer. |
| `staggerSeconds` | `300` | Minimum gap in seconds between reservations, in all modes and across batches. |
| `minLeadSeconds` | `60` | Minimum lead time in seconds for a new start. A value that rounds to zero milliseconds uses one second so the host receives a future appointment. |
| `minWindowRemainingSeconds` | `900` | Seconds of continuous off-peak time required at launch. Use 0 to disable the margin. |
| `maxTasks` | `20` | Maximum tasks per request, capped at 50. |
| `maxPerWindow` | `0` | Cap shared by all batches within one window. Zero uses available slots. |
| `maxQueued` | `40` | Pending limit. Paused and ended tasks do not count. |
| `maxTasksPerDay` | `0` | Daily creation limit. Zero disables it. Resuming a task does not add to it. |
| `dailyBudgetUsd` | `0` | Daily budget in USD. Zero disables it. A positive limit requires today's spending data. |
| `panelBudgetUsd` | Unset | Saved override on hosts that support configuration editing. Clear in the panel to restore the default. |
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

**Check prefixes when upgrading or running multiple instances.** The queue manages one-time appointments. Recurring host rules with the same prefix stay outside the queue. Clearing the queue skips entries that start or change during the operation. Each instance recognises its current title prefix and only those previous prefixes explicitly listed in `titlePrefixHistory`. Avoid identical or overlapping prefixes. Include the previous prefix when renaming your queue. Editing titles or their trailing identity tags by hand can break task identification.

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
| `valley_budget` | Read without arguments. Set a temporary `dailyBudgetUsd`, use `0` to disable or `null` to restore the saved or configured value. |

### Recovering from errors

- A failed quantity or budget check rejects the batch. If time is limited, the planner fills available slots in input order across at most 14 windows. `taskNumber` in `scheduled` and `unscheduled` starts at 1. Retry only the unplaced tasks.
- For `create_unconfirmed`, timeouts or a dropped response, check the queue and the Host scheduler first. The panel preserves the draft and blocks another submission in that dialog. Tools list uncertain task numbers and possible IDs in `unconfirmed`. Even an empty `candidateIds` cannot prove the write failed. Retry only tasks you have verified are missing.
- The queue checks available slots and spending again after preparing sessions. An immediate follow-up stays unsent if the budget runs out while it waits for a dispatch slot.
- For `schedule_failed`, you can retry after the host recovers if every task is marked `not_attempted`. If some tasks were created, inspect `rolledBack` and `rollbackFailed`. Check any IDs whose removal was unconfirmed before retrying. The daily count keeps its high-water mark while running and is rebuilt from retained records after a reload.
- On `edit_unconfirmed`, refresh and inspect the original schedule before taking another action. The host may already have saved the change.
- Identity changes check the schedule version. Refresh on `edit_conflict`. Partial failures trigger an attempt to restore the prior settings. For `identity_unconfirmed`, check the target session before it runs or before retrying.

## Removal and development

DSH retains its scheduled tasks after you disable or uninstall the plugin. A clean unload may leave waiting tasks paused. Cancel pending work first or manage it from the host's scheduled tasks page.

Run `npm test` for the suite and `npm run pack:check` to inspect packaged files. See the [contribution guide](CONTRIBUTING.md) and [security policy](SECURITY.md) for maintenance and private reporting instructions.
