# Security policy

## Supported versions

The plugin ships as a single npm package; fixes land on `main` and are released as a new
patch version.

| Version | Supported |
| --- | --- |
| 0.12.x | Yes |
| < 0.12 | No |

## Reporting a vulnerability

Please do **not** open a public issue for a security problem. Report it privately through
GitHub: open the [Security tab](https://github.com/YaoYe129/dsh-valley-queue/security) →
**Report a vulnerability**. That opens a private advisory visible only to the maintainer.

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

Knowing the trust model makes reports easier to judge:

- The plugin runs inside the DSH Host process. It has no daemon, no timer process and no
  background service of its own.
- Queue entries are ordinary DSH persistent scheduled tasks. A task delivers a prompt to a
  new session; the session then runs with the model, permission preset and workspace that
  the task carries.
- The sidebar panel talks to the Host over same-origin, loopback-only endpoints under
  `/api/valley-queue/*`. Requests from a remote address or marked cross-site are rejected
  with `403`.
- The plugin holds no credentials and makes no outbound network calls of its own. Anything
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