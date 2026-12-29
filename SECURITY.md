# Security policy

## Supported versions

Fixes land on `main`. Use the latest release available for your DSH version.

| Version | Supported |
| --- | --- |
| 1.1.x | Yes |
| 1.0.x | Yes |
| 0.15.x | Yes |
| 0.14.x | Yes |
| 0.13.x | Yes |
| 0.12.x | Yes |
| < 0.12 | No |

## Reporting a vulnerability

If you find a security issue, use **Report a vulnerability** under
[Security](https://github.com/YaoYe129/dsh-valley-queue/security) when available.
Keep details private and redact credentials, personal paths and task content from examples.

A useful report includes:

- the plugin version and the DSH version it ran on;
- what an attacker gains, and what they need to start with (a prompt, a local process, a
  rogue workspace, a remote page in the browser?);
- the smallest reproduction you can manage, with the exact request or tool call;
- whether the issue is in this repository or in DSH itself.

You can expect an acknowledgement within a few days. Any fix is released as a patch version
and credited in `CHANGELOG.md` unless you prefer to stay anonymous. Please give the
maintainer a reasonable window to ship a fix before publishing details.

## What this plugin does with your machine

- The scheduler runs in the DSH host process. The sidebar runs in the web client.
  The plugin uses host services and in-process timers.
- A queue identifies tasks by their title prefix. Use distinct, non-overlapping
  prefixes on a shared scheduler and restrict historical prefixes to the same queue.
  A prefix is a naming convention. It does not provide access control.
- New tasks and duplicates use new sessions. Follow-ups address the original
  conversation and inherit its workspace, permissions and context.
- The attachment check sends paths to the local host to check file availability.
  Paths are stored in the task prompt. The session reads the files at run time
  under its own permissions. Check the destination before adding sensitive files.
- Archived record identifiers and alert preferences are stored in the browser.
  Windows that share browser storage also share the archive. Undoing an
  archive changes only those local identifiers. It cannot undo a deletion.
  The latest batch report can show task titles, short IDs and the original
  and new appointment times. It stays in the open panel's memory and is
  cleared on dismissal, replacement or reload.
  Desktop alerts are optional and contain only status labels and counts.
  Budget settings use the plugin configuration or the host profile directory.
- Starting with 1.0.2, if the host profile's dispatch hold file is unreadable,
  new holds can use a separate `.pending.holds.json` file. Both files contain
  only reservation IDs, revision timestamps and scheduled times.
  Sidebar removal requests use revision fingerprints so the client does
  not need to send task content back to confirm a deletion.
- The sidebar panel talks to the Host over same-origin, loopback-only endpoints under
  `/api/valley-queue/*`. Requests from a remote address or marked cross-site are rejected
  with `403`.
- If the panel cannot confirm a change to a task's model or permissions,
  check the target session's actual settings before retrying. The editor
  retains the requested values for review.
- If a follow-up is unconfirmed, check the original session and schedule
  before submitting again. The panel keeps the draft for review. When
  creating a workspace, it checks the folder and ID against the refreshed
  workspace list before selecting the destination.
- The plugin holds no credentials and makes no outbound network calls of its own. Selecting
  **Report a bug** opens GitHub in your browser. The link contains a form name and plugin
  version. The panel does not attach logs, workspace paths, prompts or session data. Anything
  a task does (web access, shell commands) is the session doing it, governed by DSH's own
  permission model.
- `dsh-cost-meter` is optional. When it is installed, the plugin reads the peak sheet and
  the recorded spend from it; nothing is sent anywhere.
- Delivering a task is a receipt, not a success verdict. A task can be delivered to a
  session and still fail there.

## Out of scope

- The plugin obeying a prompt that asks it to queue something: that is the user's own
  instruction.
- Damage a queued task does inside its own session, within the permissions the user chose.
- Vulnerabilities in DSH itself or in `dsh-cost-meter`; please report those to their own
  repositories.
