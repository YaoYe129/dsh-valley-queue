/**
 * Valley queue — arm user-approved tasks as durable Host scheduled tasks that
 * fire at the next off-peak model-price window. A follow-up uses the
 * original delivery's Session, while ordinary tasks start a fresh one.
 *
 * The plugin owns no daemon or separate queue. Every scheduled task becomes a
 * one-shot `at` task in `ctx.schedule`, so it survives a Host restart and shows
 * up in the built-in Automation tasks page. The task title carries the
 * configured prefix so `valley_queue` can list the queue without extra state.
 */
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { readRestarts, restartFile, samePause, waitingOnce, writeRestarts } from './src/valley-restart.js'
import { createDispatcher, DISPATCH_DEFAULTS, dispatchPreferences, dispatchSettings } from './src/valley-dispatch.js'
import {
  clockText, continuousValleyEnd, formatLocal, nextValleyStart, normalizeWindows, startOfLocalDay, valleyState,
} from './src/valley-window.js'
import {
  admissionRefusal, affordableTasks, claimedInstants, createdToday, freeSeats, isQueuedTask, LIST_LIMIT,
  planAroundClaims, planResume, queueSummary, queuedTasks,
} from './src/valley-queue.js'
import { valleyWindowsFromPeak } from './src/valley-peak.js'
import { checkFollowupSession, sendFollowup } from './src/valley-followup.js'
import { checkAttachments, INVALID_PROFILE_SETTING, readProfileBudget, writeProfileSettings } from './src/valley-panel.js'
import {
  applyTaskPin, averageTaskCost, deliveredSessionIds, latestSessionDeliveries, matchesTaskPin, modelLabel, parseModelRef, prepareTaskSession,
  readModelCatalog, readPermissionCatalog, readSessionIndex, readSessionTraces, receiptFor, resolveTaskWorkspace, workspaceDetails,
} from './src/valley-session.js'

// Linked bundles cannot import the Host's node_modules. The registry accepts
// JSON Schema as-is, including for the generated run_code parameter types.
function defineTool({ parameters, required = [], ...definition }) {
  return {
    ...definition,
    parameters: {
      type: 'object', properties: parameters, additionalProperties: false,
      ...(required.length ? { required } : {}),
    },
  }
}

export const name = 'valley-queue'
export const inject = ['tools']

/** Hard ceiling on one `valley_enqueue` call. */
const MAX_TASKS_PER_CALL = 50

/** Host limit on a scheduled task title, counted in characters. */
const MAX_TITLE_LENGTH = 120

/** The live config survives price refreshes and belongs to just one plugin instance. */
const budgetOverrides = new WeakMap()
const panelBudgets = new WeakMap()
const dispatchers = new WeakMap()
const dispatchByConfig = new WeakMap()
const queueSchedule = ctx => dispatchers.get(ctx)?.schedule ?? ctx.schedule

// Tool calls, panel requests and automatic repair share a Host schedule. Read
// its current occupancy only after the previous write has finished, even if
// that write rejected. Separate plugin contexts do not block one another.
const pendingWrites = new WeakMap()
// A normal model-facing repair cannot supply a human confirmation via JSON.
const PANEL_TIMING = Symbol('panel timing confirmation')
function serializeWrite(owner, operation) {
  const previous = pendingWrites.get(owner) ?? Promise.resolve()
  const result = previous.then(async () => {
    try {
      return await operation()
    } finally {
      // Rebalance before admitting another write, including a partial batch.
      await dispatchers.get(owner)?.flush()
    }
  })
  pendingWrites.set(owner, result.then(() => {}, () => {}))
  return result
}

/**
 * Effective budget values: overrides take precedence over config.
 * @param {object} config - Resolved configuration.
 * @returns {{dailyBudgetUsd: number}}
 */
function effectiveBudget(config) {
  return { dailyBudgetUsd: budgetOverrides.get(config) ?? panelBudgets.get(config)?.amount ?? config.dailyBudgetUsd }
}

// Keep the billing day out of the public payload. A reading may arrive
// after midnight, or be held across midnight by a session or schedule check.
const budgetDays = new WeakMap()
function budgetSnapshotChanged(config, budget, now = Date.now()) {
  return panelBudgets.get(config)?.failed || (budget && (
    budget.dailyBudgetUsd !== effectiveBudget(config).dailyBudgetUsd ||
    budgetDays.get(budget) !== startOfLocalDay(now, config.timeZone)))
}

/** Fallback configuration, in the user's own time zone for DeepSeek off-peak pricing. */
const DEFAULT_CONFIG = {
  timeZone: 'Asia/Shanghai',
  windows: [{ start: '00:30', end: '08:30', weekdays: [] }],
  // `costMeter` derives the windows from the peak-pricing schedule the cost
  // meter plugin already keeps, so a provider price change is followed without
  // editing this row. `config` pins the literal `windows` above instead.
  windowsSource: 'costMeter',
  ...DISPATCH_DEFAULTS,
  staggerSeconds: 300,
  minLeadSeconds: 60,
  minWindowRemainingSeconds: 900,
  maxTasks: 20,
  maxPerWindow: 0,
  maxQueued: 40,
  maxTasksPerDay: 0,
  dailyBudgetUsd: 0,
  windowEndReminder: false,
  // Re-seat queued tasks whose instant is no longer usable as soon as the
  // plugin starts: a Host that slept through an instant, or a price sheet that
  // moved a window, leaves armed tasks that would never run off-peak.
  repairOnStart: true,
  // The price sheet can also move while the plugin is running. A tick that
  // actually changes the hours re-seats the tasks that no longer fit, so a
  // running Host does not keep executing on a stale schedule.
  repairOnWindowChange: true,
  titlePrefix: '【谷价】',
  // Prefixes this Host used before the current one. A scheduled task carries no
  // metadata of its own, so the title prefix is the only ownership record there
  // is; without this list, renaming `titlePrefix` orphans every task already in
  // the queue — they keep firing, but the panel cannot list them and
  // pause/cancel/retask/repair all answer `not_queued`.
  titlePrefixHistory: [],
  cwd: '',
  agentPreset: '',
  // A task that names no model runs on whatever the Host resolves for the new
  // Session, which is the only choice that keeps working after a Host restart.
  defaultModel: '',
  defaultReasoningEffort: '',
  defaultPermission: '',
}

/** Only the final five minutes of an uninterrupted off-peak period qualify. */
const REMINDER_LEAD_MS = 5 * 60_000

/**
 * Tasks this process armed since the local start of the day.
 *
 * `admissionRefusal` counts `maxTasksPerDay` from the schedule list, but that
 * list shrinks whenever a task is deleted, so a user could raise the daily
 * ceiling by cancelling finished work. This tally only goes up within a run; a
 * Host restart re-seeds it from whatever the list still holds.
 */
const dailyTallies = new WeakMap()

/** Keep the highest creation count seen today, including tasks from before startup. */
function dailyTally(config, nowMs, listed) {
  const dayStart = startOfLocalDay(nowMs, config.timeZone)
  let tally = dailyTallies.get(config)
  if (tally?.dayStart !== dayStart) {
    tally = { dayStart, count: 0 }
    dailyTallies.set(config, tally)
  }
  if (listed) {
    tally.count = Math.max(tally.count, createdToday(listed, nowMs, config.timeZone))
  }
  return tally
}

/** Preview and enqueue must use the same daily count, even after a cancellation. */
function checkAdmission(config, tasks, batchSize, nowMs, budget, immediate = false) {
  if (budgetSnapshotChanged(config, budget, nowMs)) return { code: 'budget_unavailable' }
  return admissionRefusal({
    config: { ...config, ...effectiveBudget(config), maxQueued: immediate ? Infinity : config.maxQueued },
    tasks, batchSize, nowMs, budget,
    createdToday: config.maxTasksPerDay > 0 ? dailyTally(config, nowMs, tasks).count : undefined,
  })
}

/** The preview horizon can exceed the configured size of one submission. */
function batchLimits(count, maxTasksPerBatch) {
  const requiredBatches = Math.ceil(count / maxTasksPerBatch)
  return { maxTasksPerBatch, requiredBatches, requiresSplit: requiredBatches > 1 }
}

/** Stable one-based input positions distinguish identical titles across a partial result. */
function batchOutcome(tasks, scheduled, reasonFor) {
  const kept = new Set(scheduled.map(entry => entry.taskNumber))
  const unscheduled = []
  for (const [index, task] of tasks.entries()) {
    const taskNumber = index + 1
    if (kept.has(taskNumber)) continue
    const reason = typeof reasonFor === 'function' ? reasonFor(index) : reasonFor
    unscheduled.push({ taskNumber, title: task.title, reason })
  }
  return {
    scheduled, scheduledCount: scheduled.length, unscheduled,
    unscheduledCount: unscheduled.length, shortfall: unscheduled.length,
  }
}

// A title prefix establishes schedule membership, never ownership of a
// conversation. Lose the in-memory association on reload and keep the session.
const preparedByHost = new WeakMap()
function preparedSessions(ctx) {
  if (!preparedByHost.has(ctx)) preparedByHost.set(ctx, new Map())
  return preparedByHost.get(ctx)
}

function idleForCleanup(item, id, listed) {
  if (!item || item.code || (item.sessionId != null && item.sessionId !== id)) return false
  const projected = item.projections?.values?.sessionListMetadata?.blank
  if ((listed && item.blank !== true) || (item.blank !== undefined && item.blank !== true) ||
      (projected !== undefined && projected !== true)) return false
  for (const pending of [item.queue, item.pendingInput]) {
    if (pending != null && (!Array.isArray(pending) || pending.length)) return false
  }
  const statuses = [item.status, item.state].filter(value => value != null)
  return statuses.every(value => value === 'idle') &&
    (item.running === false || (item.running == null && statuses.includes('idle')))
}

/** Archive only unreferenced, explicitly blank and idle sessions we created. */
async function discardSessions(ctx, sessionIds) {
  const archived = []
  const candidates = new Set([...sessionIds].filter(id => typeof id === 'string' && id))
  if (!candidates.size) return archived
  try {
    const registry = ctx.get?.('workspaceRegistry')
    const controller = ctx.get?.('sessionController')
    if (typeof registry?.archiveSession !== 'function' || typeof controller?.list !== 'function') return archived
    // Never use cached receipts for a destructive decision. Bound the whole
    // inspection even if a Host ignores the abort signal.
    const signal = AbortSignal.timeout(4000)
    const timeout = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }))
    const inspect = operation => Promise.race([operation, timeout])
    const sessions = await inspect(controller.list({}, signal))
    const items = sessions?.items ?? sessions?.sessions ?? sessions?.data?.items ?? sessions?.data?.sessions
    if (!Array.isArray(items)) return archived
    for (const id of candidates) {
      const matches = items.filter(item => (item?.sessionId ?? item?.id) === id)
      if (matches.length !== 1 || !idleForCleanup(matches[0], id, true)) {
        candidates.delete(id)
        continue
      }
      if (typeof controller.state === 'function') {
        if (signal.aborted) return archived
        try {
          const state = await inspect(controller.state({ sessionId: id }, signal))
          if (!idleForCleanup(state, id, false)) candidates.delete(id)
        } catch {
          candidates.delete(id)
        }
      }
    }
    if (!candidates.size || signal.aborted) return archived
    // A new schedule can claim the same session during a slow state read.
    // Inspect all owners, including other plugins, immediately before archival.
    const page = await inspect(ctx.schedule.list({ limit: LIST_LIMIT }))
    if (!Array.isArray(page?.items) || page.items.length >= LIST_LIMIT) return archived
    indexSchedulePage(page, 0, page.items.length, new Set())
    for (const task of page.items) {
      candidates.delete(task.target?.sessionId)
      candidates.delete(task.lastDelivery?.targetSessionId)
    }
    for (const id of candidates) {
      if (signal.aborted) break
      try {
        await registry.archiveSession(id)
        archived.push(id)
      } catch {
        // A cleanup failure must not hide the outcome of cancellation or rollback.
      }
    }
  } catch {
    // Missing or stale host state is not evidence that a session is disposable.
  }
  return archived
}

/** The Host's durable workspace registry, when this Host has one. */
function workspaceRegistryOf(ctx) {
  return typeof ctx?.get === 'function' ? ctx.get('workspaceRegistry') : undefined
}

/** Keep malformed environments local to their own row. */
function listWorkspaces(ctx) {
  const out = []
  try {
    const registry = workspaceRegistryOf(ctx)
    const entries = registry?.list?.()
    for (const entry of Array.isArray(entries) ? entries : []) {
      try {
        const details = workspaceDetails(registry, entry)
        if (details) out.push(details)
      } catch {
        // An inaccessible workspace must not hide the other choices.
      }
    }
  } catch {
    // A Host without a workspace service can still open the form.
  }
  return out
}

function queuedWorkspace(ctx, workspaceId, sessionId) {
  try {
    const registry = workspaceRegistryOf(ctx)
    if (!registry?.environments && !workspaceId) return null
    const entry = workspaceId ? registry?.get?.(workspaceId) : registry?.resolveBySession?.(sessionId)
    if (workspaceId && entry?.id !== workspaceId) return null
    return workspaceDetails(registry, entry)
  } catch {
    return null
  }
}

// Resolve every destination before creating the first Session. 0.4 supports
// a workspace target in the schedule itself. A bare directory there starts
// an independent Session. Older schedulers join a workspace by path.
async function taskDestinations(ctx, tasks, args, config, exec) {
  const batch = typeof args.cwd === 'string' ? args.cwd.trim() : ''
  const inherited = exec?.agent?.session
  const fallback = batch || config.cwd || inherited?.header?.cwd || ''
  if (args.workspaceId !== undefined && (typeof args.workspaceId !== 'string' || !args.workspaceId.trim() || !batch)) {
    return { code: 'workspace_changed' }
  }
  const registry = workspaceRegistryOf(ctx)
  const modern = typeof registry?.environments?.mainDirectory === 'function'
  const paths = new Map()
  for (const [index, task] of tasks.entries()) {
    const cwd = task.cwd || fallback
    let id = task.workspaceId ?? (task.cwd ? undefined : args.workspaceId)
    try {
      if (modern && !id && !task.cwd && !batch && !config.cwd && inherited?.id) {
        id = registry.resolveBySession?.(inherited.id)?.id
      }
      if (!id && (!cwd || !modern)) {
        task.cwd = cwd
        continue
      }
      const key = JSON.stringify([cwd, id])
      if (!paths.has(key)) paths.set(key, await resolveTaskWorkspace(ctx, cwd, id))
      const selected = paths.get(key)
      task.cwd = selected?.path || cwd
      task.workspaceId = selected?.id
      task.workspaceTarget = Boolean(selected?.directories)
    } catch (error) {
      return {
        code: error?.code === 'workspace_ambiguous' ? error.code : 'workspace_changed',
        taskNumber: index + 1,
      }
    }
  }
  return null
}

/**
 * The directory a Session would run in when the task names none.
 * @param {object} ctx - Scoped plugin context.
 * @returns {string} The Host default directory, or '' when it cannot be read.
 */
function defaultDirectoryOf(ctx) {
  try {
    const workingDirectory = ctx?.get?.('workingDirectory')
    return typeof workingDirectory?.defaultDirectory === 'string' ? workingDirectory.defaultDirectory : ''
  } catch {
    return ''
  }
}

/**
 * Whether the panel can open the Host's folder chooser for a new workspace.
 * @param {object} ctx - Scoped plugin context.
 * @returns {boolean} True when a directory picker is mounted.
 */
function canPickDirectory(ctx) {
  try {
    return typeof ctx?.get?.('directoryPickerController')?.pick === 'function'
  } catch {
    return false
  }
}

/**
 * Turn a failed `workspaceRegistry.create` into a reason the panel can phrase in
 * the user's language, so a register refusal is not reported as a raw
 * `ENOENT: ... realpath '...'` string.
 * @param {unknown} error - Whatever the registry threw.
 * @returns {string} One of 'missing', 'not-directory', 'denied', 'duplicate', 'unknown'.
 */
function workspaceFailureReason(error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  if (code === 'ENOENT') return 'missing'
  if (code === 'ENOTDIR') return 'not-directory'
  if (code === 'EACCES' || code === 'EPERM') return 'denied'
  if (code === 'EEXIST') return 'duplicate'
  if (code === 'workspace_ambiguous') return 'ambiguous'
  return 'unknown'
}

/**
 * Every prefix that still marks a task as this plugin's work.
 * @param {object} config - Resolved configuration.
 * @returns {string[]} Current prefix first, then the ones it replaced.
 */
function ownershipPrefixes(config) {
  return [config.titlePrefix, ...(config.titlePrefixHistory ?? [])]
}

function indexSchedulePage(page, offset, total, ids) {
  const count = page.items.length
  if (!Number.isSafeInteger(total) || offset + count > total || (!count && offset < total) ||
      (page.offset != null && page.offset !== offset) || (page.shown != null && page.shown !== count) ||
      (page.total != null && page.total !== total)) {
    throw new Error('Schedule list incomplete or changed. Please retry.')
  }
  // Check the entire page before filtering by ownership. A repeated ID
  // could hide a live task, and no old ID can confirm a new reservation.
  for (const task of page.items) {
    if (!task?.id || ids.has(task.id)) throw new Error('Schedule list incomplete or changed. Please retry.')
    ids.add(task.id)
  }
}

/** A page of finished or unrelated entries may hide active reservations. */
async function readQueue(ctx, config, { raw = false, ids = new Set() } = {}) {
  const prefixes = ownershipPrefixes(config)
  const dispatcher = !raw && dispatchers.get(ctx)
  const queued = []
  let total, offset = 0
  do {
    const page = await ctx.schedule.list(offset ? { limit: LIST_LIMIT, offset } : { limit: LIST_LIMIT })
    if (!Array.isArray(page?.items)) throw new Error('Schedule list unavailable')
    const count = page.items.length
    if (!offset) total = page.total ?? count
    indexSchedulePage(page, offset, total, ids)
    for (const task of queuedTasks(page, prefixes)) {
      if (task.lastDelivery || task.status === 'ended') preparedByHost.get(ctx)?.delete(task.id)
      queued.push(dispatcher ? dispatcher.project(task) : task)
    }
    offset += count
  } while (offset < total)
  const pauses = editedPauses.get(config)
  if (pauses?.size) {
    for (const task of queued) {
      if (!samePause(task, pauses.get(task.id))) pauses.delete(task.id)
    }
    for (const id of pauses.keys()) if (!ids.has(id)) pauses.delete(id)
  }
  return queued
}

/**
 * Remove whichever ownership prefix a title carries.
 * @param {unknown} title - Task title as the Host stores it.
 * @param {ReadonlyArray<string>} prefixes - Ownership prefixes in force.
 * @returns {string} The title without its prefix, or the title unchanged when it carries none.
 */
function titleWithoutPrefix(title, prefixes) {
  if (typeof title !== 'string') return ''
  for (const prefix of prefixes) {
    if (prefix !== '' && title.startsWith(prefix)) return title.slice(prefix.length)
  }
  return title
}

/**
 * Whether one scheduled task belongs to this plugin.
 *
 * Only prefixes explicitly configured for this instance confer ownership.
 * @param {object} task - Host schedule entry.
 * @param {object} config - Resolved configuration.
 * @returns {boolean} True when the title carries an ownership prefix.
 */
function ownsTask(task, config) {
  return isQueuedTask(task, ownershipPrefixes(config))
}

/**
 * Merge the row config with the defaults and validate every field.
 * @param {unknown} raw - Config object supplied by the Loader.
 * @returns {{timeZone: string, windows: ReturnType<typeof normalizeWindows>, staggerSeconds: number,
 *   minLeadSeconds: number, minWindowRemainingSeconds: number, maxTasks: number, maxPerWindow: number,
 *   maxQueued: number, maxTasksPerDay: number, titlePrefix: string, cwd: string, agentPreset: string,
 *   defaultModel: string, defaultReasoningEffort: string, defaultPermission: string}}
 *   Resolved configuration.
 */
function resolveConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const merged = { ...DEFAULT_CONFIG, ...source }
  const windows = Array.isArray(merged.windows) && merged.windows.length > 0 ? merged.windows : DEFAULT_CONFIG.windows
  const timeZone = typeof merged.timeZone === 'string' && merged.timeZone.trim() !== ''
    ? merged.timeZone.trim()
    : DEFAULT_CONFIG.timeZone
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0)
  } catch {
    throw new Error(`valley-queue: invalid IANA time zone "${timeZone}"`)
  }
  const number = (value, fallback, minimum) => (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : fallback
  )
  const lead = number(merged.minLeadSeconds, DEFAULT_CONFIG.minLeadSeconds, 0)
  // A Host can mount multiple queues. Never adopt titles seen by other
  // instances or by an earlier configuration without explicit opt-in.
  const titlePrefix = typeof merged.titlePrefix === 'string' && merged.titlePrefix.trim() !== ''
    ? merged.titlePrefix
    : DEFAULT_CONFIG.titlePrefix
  const titlePrefixHistory = Array.isArray(merged.titlePrefixHistory)
    ? [...new Set(merged.titlePrefixHistory.filter(prefix =>
      typeof prefix === 'string' && prefix.trim() !== '' && prefix !== titlePrefix))]
    : []
  return {
    timeZone,
    // Instants are computed in `timeZone` (the zone the windows are written in)
    // but shown in the user's own zone, which stays `displayZone` even when the
    // derived windows use a different frame (UTC for some peak presets).
    displayZone: timeZone,
    windowsSource: merged.windowsSource === 'config' ? 'config' : 'costMeter',
    windows: normalizeWindows(windows),
    ...dispatchSettings(merged),
    staggerSeconds: number(merged.staggerSeconds, DEFAULT_CONFIG.staggerSeconds, 0),
    // Host appointments must be strictly in the future. Keep previews,
    // enqueues and resumes aligned when the configured lead rounds to zero.
    minLeadSeconds: Math.round(lead * 1000) > 0 ? lead : 1,
    minWindowRemainingSeconds: number(merged.minWindowRemainingSeconds, DEFAULT_CONFIG.minWindowRemainingSeconds, 0),
    maxTasks: Math.min(MAX_TASKS_PER_CALL, Math.round(number(merged.maxTasks, DEFAULT_CONFIG.maxTasks, 1))),
    maxPerWindow: Math.max(0, Math.round(number(merged.maxPerWindow, DEFAULT_CONFIG.maxPerWindow, 0))),
    maxQueued: Math.max(1, Math.round(number(merged.maxQueued, DEFAULT_CONFIG.maxQueued, 1))),
    maxTasksPerDay: Math.max(0, Math.round(number(merged.maxTasksPerDay, DEFAULT_CONFIG.maxTasksPerDay, 0))),
    dailyBudgetUsd: number(merged.dailyBudgetUsd, DEFAULT_CONFIG.dailyBudgetUsd, 0),
    windowEndReminder: merged.windowEndReminder === true,
    repairOnStart: merged.repairOnStart !== false,
    repairOnWindowChange: merged.repairOnWindowChange !== false,
    titlePrefix,
    titlePrefixHistory,
    cwd: typeof merged.cwd === 'string' ? merged.cwd : '',
    agentPreset: typeof merged.agentPreset === 'string' ? merged.agentPreset : '',
    // Kept as written (`provider/model`) rather than parsed here: a config row
    // that names a model this Host cannot route should fail on the task, with
    // the reason, not silently drop the pin while the plugin starts up.
    defaultModel: typeof merged.defaultModel === 'string' ? merged.defaultModel.trim() : '',
    defaultReasoningEffort: typeof merged.defaultReasoningEffort === 'string' ? merged.defaultReasoningEffort.trim() : '',
    defaultPermission: typeof merged.defaultPermission === 'string' ? merged.defaultPermission.trim() : '',
    // Literal windows never carry holidays: `dates` is how a holiday is written
    // when it comes from the price schedule, and a pinned window is the user's
    // own list. Stated here so a later refresh always overwrites the key — a
    // stale holiday must not survive a fall back to the literal config.
    holidayDays: [],
  }
}

/** How often the derived valley windows are re-read from the cost meter. */
const WINDOWS_REFRESH_MS = 60_000
const priceReads = new WeakMap()

/** Refusal message for a price schedule with no off-peak hour at all. */
const NO_VALLEY_MESSAGE = 'the peak-pricing schedule marks every hour as peak, so there is no off-peak seat to plan in; widen the valley windows or set windowsSource: config'

/**
 * Resolve where the valley windows come from.
 *
 * With `windowsSource: 'costMeter'` the windows are derived from the peak
 * pricing schedule the `dsh-cost-meter` plugin already maintains: one rule owns
 * "is this billed at peak price", so a provider price change is followed without
 * editing this plugin. Any failure — the plugin is absent, the service throws,
 * the state shape is unknown — silently falls back to the literal `windows`
 * config, which is why the fallback is reported as `peakSource` rather than
 * hidden: a stale schedule and a strict hand-written one look identical
 * otherwise.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} base - Static configuration.
 * @returns {Promise<object>} Effective configuration for planning and display.
 */
async function deriveConfig(ctx, base) {
  // `windowsSource` stays the user's setting; `peakSource` carries the outcome of
  // trying to follow it. Overwriting the setting with the outcome is what makes a
  // degraded schedule indistinguishable from a deliberately pinned one — and once
  // overwritten, a later refresh would never try to follow the schedule again.
  const fallback = { ...base, peakSource: 'config', fallbackReason: null, peakSchedule: null, holidayDays: [] }
  const unavailable = fallbackReason => ({ ...fallback, peakSource: 'unavailable', fallbackReason })
  if (base.windowsSource !== 'costMeter') return fallback
  let meter
  try {
    meter = ctx.get('costMeter')
  } catch {
    meter = undefined
  }
  if (meter == null) return unavailable('meter_missing')
  let state
  try {
    // `getLocalState` never waits on a balance or quota query; scheduling does
    // not need the network, only the price policy.
    const read = typeof meter.getLocalState === 'function' ? meter.getLocalState() : meter.getState()
    state = await panelRead(read, null)
  } catch {
    return unavailable('read_failed')
  }
  if (state == null) return unavailable('read_failed')
  const peak = state.config
  // An unreadable policy must not turn into "off-peak all day". An explicit
  // disabled policy and an explicitly empty window list are both valid.
  if (typeof peak?.peakEnabled !== 'boolean') return unavailable('invalid_policy')
  if (peak.peakEnabled) {
    const ranges = peak.peakWindows
    const hour = n => Number.isFinite(n) && n >= 0 && n <= 24
    if (ranges == null ? peak.peakSchedule !== 'ollama'
      : !Array.isArray(ranges) || ranges.some(range => !hour(range?.start) || !hour(range?.end))) {
      return unavailable('invalid_policy')
    }
  }
  const derived = valleyWindowsFromPeak({
    enabled: peak.peakEnabled === true,
    windows: peak.peakWindows,
    schedule: peak.peakSchedule,
    holidays: peak.peakHolidays,
  })
  const shared = {
    ...base,
    windowsSource: 'costMeter',
    peakSource: 'costMeter',
    fallbackReason: null,
    peakSchedule: derived.schedule,
    // `holidaysIgnored` is now always zero because a holiday *can* be expressed
    // as a dated window; the live list is what the panel shows instead of a count.
    holidaysIgnored: derived.holidaysIgnored,
    holidayDays: derived.holidayDays ?? [],
    timeZone: derived.zone,
    displayZone: base.displayZone ?? base.timeZone,
  }
  if (derived.windows.length === 0) return { ...shared, windows: [] }
  return { ...shared, windows: normalizeWindows(derived.windows) }
}

/**
 * Copy a freshly derived configuration into the object every reader shares.
 *
 * The live object is mutated in place on purpose: tools, the reminder tick and
 * the HTTP layer all captured the same reference, so a price change reaches all
 * of them without threading a new object through every call site.
 * @param {object} ctx - Scoped plugin context.
 * @param {object} target - Live configuration object.
 * @param {ReturnType<typeof resolveConfig>} base - Static configuration.
 * @returns {Promise<object>} The same live object.
 */
async function refreshConfig(ctx, target, base) {
  // Always derive from the static configuration. Deriving from `target` would feed
  // an already-derived result back in, so one transient failure would pin the
  // fallback windows for the rest of the process.
  const source = base?.staticBase ?? (base === target ? { ...base } : base)
  // The minute poll can overlap a user's submission. Never publish an
  // older response after a more recent read has already taken effect.
  const reads = priceReads.get(target) ?? { started: 0, applied: 0 }
  priceReads.set(target, reads)
  const revision = ++reads.started
  const next = await deriveConfig(ctx, source)
  if (revision < reads.applied) return target
  reads.applied = revision
  // A settings write may finish while the price lookup is pending.
  Object.assign(target, next, {
    ...dispatchSettings(source), defaultModel: source.defaultModel, defaultReasoningEffort: source.defaultReasoningEffort,
  })
  target.staticBase = source
  return target
}

// A manual operation can fall between the monitor's price checks.
async function refreshPrices(ctx, config) {
  if (config.windowsSource === 'costMeter') await refreshConfig(ctx, config, config)
}

/**
 * Derive the windows once and then keep following the cost meter.
 * @param {object} ctx - Scoped plugin context.
 * @param {object} target - Live configuration object.
 * @param {ReturnType<typeof resolveConfig>} base - Static configuration.
 * @param {{manual?: boolean, onRefresh?: Function}} [options] - Callback after a successful price read.
 * @returns {{ready: Promise<void>, tick: Function}} Initial load and a single refresh.
 */
function startConfigRefresh(ctx, target, base, options = {}) {
  // Run the clock even when the price sheet stays the same. Only a changed
  // signature or an initial load calls for a full repair.
  let signature = null
  // One derivation at a time: a slow price-sheet read must not let the next tick
  // start a parallel sweep over the same queue.
  let inFlight = null
  let again = false
  let disposed = false
  const isActive = () => !disposed
  const run = async () => {
    do {
      again = false
      try {
        await refreshConfig(ctx, target, base)
        if (disposed) return
        const next = windowSignature(target)
        const initial = signature === null
        const changed = !initial && next !== signature
        await options.onRefresh?.({ initial, changed, isActive })
        signature = next
      } catch (error) {
        debugReminder('window check failed', String(error))
      }
    } while (again && !disposed)
  }
  const sync = () => {
    if (disposed) return
    if (inFlight) {
      again = true
      return inFlight
    }
    inFlight = run().finally(() => { inFlight = null })
    return inFlight
  }
  const ready = sync()
  if (options.manual !== true) {
    ctx.effect(() => {
      const timer = setInterval(sync, WINDOWS_REFRESH_MS)
      timer.unref?.()
      return () => {
        disposed = true
        clearInterval(timer)
      }
    })
  }
  // The handle exposes one tick so the test suite can drive a price-sheet
  // change without waiting a minute.
  return { ready, tick: sync }
}

/**
 * A compact fingerprint of the hours currently in force.
 *
 * Compared between ticks, it answers "did the price sheet actually move?" so the
 * repair sweep runs on a real change rather than on every poll.
 * @param {object} config - Live configuration.
 * @returns {string} Stable signature of the zone and the windows.
 */
function windowSignature(config) {
  const windows = Array.isArray(config.windows) ? config.windows : []
  return `${config.timeZone ?? ''}|${windows.map(window => [
    clockText(window.start),
    clockText(window.end),
    (window.weekdays ?? []).join('.'),
    // Dated windows carry their holidays in the signature too: adding or
    // removing one changes which seats exist, so the seats have to be re-planned.
    (window.dates ?? []).join('.'),
  ].join('/')).join(',')}`
}

// Compare the selected source as well as every effective date and time.
// Equal hours from the fallback must still require a fresh confirmation.
function pricingKey(config) {
  return [config.windowsSource, config.peakSource, config.fallbackReason, windowSignature(config)].join('|')
}

/**
 * Describe the current and next valley window.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {number} nowMs - Current instant.
 * @param {ReadonlyArray<number>} [claimed] - Instants already held by armed tasks.
 * @returns {object} Model-facing window state.
 */
function windowInfo(config, nowMs, claimed = []) {
  const current = valleyState(nowMs, config.windows, config.timeZone)
  const next = nextValleyStart(nowMs, config.windows, config.timeZone, config.minLeadSeconds * 1000)
  const nextEnd = next === null
    ? null
    : (valleyState(next.start + 1, config.windows, config.timeZone)?.end ?? next.start)
  const capacityFrom = (startMs, endMs) => freeSeats({
    windowStart: startMs,
    windows: config.windows,
    timeZone: config.timeZone,
    maxPerWindow: config.maxPerWindow,
    fromMs: Math.max(startMs, nowMs + config.minLeadSeconds * 1000),
    toMs: endMs,
    staggerSeconds: config.staggerSeconds,
    minWindowRemainingSeconds: config.minWindowRemainingSeconds,
    claimed,
  })
  return {
    nowUtc: new Date(nowMs).toISOString(),
    nowLocal: formatLocal(nowMs, config.displayZone),
    // The window rules below are wall clocks in `windowZone`; the panel needs a
    // reading in that same zone to decide which day the 24-hour band shows and
    // where to put the now-marker. Sending it avoids a second zone library in
    // the browser and keeps `timeZone` purely a display concern.
    nowWindow: formatLocal(nowMs, config.timeZone),
    timeZone: config.displayZone, windowZone: config.timeZone,
    // Where the window rules came from: `costMeter` means they follow the price
    // schedule another plugin maintains, `config` means they are the literal row
    // config, and `unavailable` means the derivation failed and the config was
    // used instead. That distinction is the only way to tell a schedule that is
    // quietly stale from one that is deliberately pinned.
    windowsSource: config.windowsSource ?? 'config',
    peakSource: config.peakSource ?? 'config',
    // One field the panel can switch on, so the renderer never has to re-derive
    // the pair above. `auto`: the hours follow the price schedule; `config`: the
    // user pinned the literal windows; `fallback`: following was requested but
    // the schedule could not be read, so the literal windows are standing in — 
    // the case that has to look different from a deliberate pin.
    hoursOrigin: config.windowsSource !== 'costMeter'
      ? 'config'
      : (config.peakSource === 'costMeter' ? 'auto' : 'fallback'),
    peakSchedule: config.peakSchedule ?? null,
    fallbackReason: config.fallbackReason ?? null,
    pricingKey: pricingKey(config),
    lastPriceChange: config.lastPriceChange ?? null,
    holidaysIgnored: config.holidaysIgnored ?? 0,
    // The holiday dates that are in force as whole-day valleys. Exposed as the
    // list itself rather than as a count: "10 holidays ignored" told the user
    // nothing they could act on, while the dates let the panel say which days
    // are priced off-peak all day.
    holidayDays: config.holidayDays ?? [],
    lastRepair: config.lastRepair ?? null,
    policy: {
      ...dispatchSettings(config),
      staggerSeconds: config.staggerSeconds,
      minLeadSeconds: config.minLeadSeconds,
      minWindowRemainingSeconds: config.minWindowRemainingSeconds,
      maxTasks: config.maxTasks,
      maxPerWindow: config.maxPerWindow,
      maxQueued: config.maxQueued,
      maxTasksPerDay: config.maxTasksPerDay,
      // Tells the panel whether a missing budget reading means "the guard is
      // switched off" or "the guard is on but its data is unreadable".
      dailyBudgetUsd: effectiveBudget(config).dailyBudgetUsd,
      windowEndReminder: config.windowEndReminder,
    },
    windows: config.windows.map(window => ({
      start: clockText(window.start),
      end: clockText(window.end),
      weekdays: window.weekdays,
      // Empty for a recurring window; the days it fires on for a dated one.
      dates: window.dates ?? [],
    })),
    insideValley: current !== null,
    currentValley: current === null ? null : {
      startUtc: new Date(current.start).toISOString(),
      startLocal: formatLocal(current.start, config.displayZone),
      endsAtUtc: new Date(current.end).toISOString(),
      endsAtLocal: formatLocal(current.end, config.displayZone),
      secondsRemaining: Math.max(0, Math.round((current.end - nowMs) / 1000)),
      capacityRemaining: capacityFrom(current.start, current.end),
    },
    nextValley: next === null ? null : {
      startUtc: new Date(next.start).toISOString(),
      startLocal: formatLocal(next.start, config.displayZone),
      endsAtUtc: new Date(nextEnd).toISOString(),
      endsAtLocal: formatLocal(nextEnd, config.displayZone),
      secondsUntilStart: Math.max(0, Math.round((next.start - nowMs) / 1000)),
      capacity: capacityFrom(next.start, nextEnd),
    },
  }
}

/**
 * Marks a task's pinned model, effort and permission at the end of its title.
 *
 * A scheduled task can only carry a title, a prompt, an instant, and a target,
 * and a target that names an existing Session has nowhere to record anything
 * else. Writing the pins into the title keeps them readable after a Host restart
 * and visible in the built-in Automation page, which is where a user checks what
 * a queued task will actually run as. U+00B7 rather than ASCII punctuation so
 * the tag cannot be confused with the task text itself.
 */
const PIN_OPEN = ' ·['
const PIN_CLOSE = ']'
// A leading arrow is ordinary user text in 0.15.1. Store the continuation's
// type in the reserved pin slot instead. It survives text edits and restarts.
const FOLLOWUP_TAG = PIN_OPEN + '↪' + PIN_CLOSE

function followupPrefix(task, config) {
  if (task.target?.kind !== 'session' || !parsePin(task.title).followup) return null
  return ownershipPrefixes(config).sort((a, b) => b.length - a.length)
    .find(prefix => task.title?.startsWith(prefix)) ?? null
}
const PIN_SEP = ' · '

/**
 * Render the pin tag for a task, or the empty string when nothing is pinned.
 * @param {{model?: string | null, reasoningEffort?: string, permission?: string | null, followup?: boolean} | null} pin - Pinned settings.
 * @returns {string} Tag to append to the task title.
 */
function pinTag(pin) {
  if (pin?.followup) return FOLLOWUP_TAG
  const parts = []
  if (typeof pin?.model === 'string' && pin.model !== '') parts.push(pin.model)
  if (typeof pin?.permission === 'string' && pin.permission !== '') parts.push(pin.permission)
  if (pin?.model && pin.reasoningEffort) parts.push('effort=' + encodeURIComponent(pin.reasoningEffort))
  return parts.length === 0 ? '' : `${PIN_OPEN}${parts.join(PIN_SEP)}${PIN_CLOSE}`
}

/**
 * Split a task title back into the text the user wrote and the pins that were
 * appended to it.
 *
 * The tag is written with the model first and the permission second, so a
 * single part is a model when it looks like one (`provider/model`) and a
 * permission otherwise. A bare model id such as `deepseek-v4.1-flash` therefore
 * reads as a permission: both `valley_enqueue` and `valley_retask` require the
 * `provider/model` form before they write a tag, so a tag that carries one part
 * without a slash can only have come from a permission preset.
 * @param {unknown} title - Task title as the Host stores it.
 * @returns {{title: string, model: string | null, permission: string | null, followup?: boolean}}
 */
function parsePin(title) {
  const text = typeof title === 'string' ? title : ''
  const trimmed = text.trimEnd()
  if (trimmed.endsWith(FOLLOWUP_TAG)) {
    return { title: trimmed.slice(0, -FOLLOWUP_TAG.length), model: null, permission: null, followup: true }
  }
  if (!trimmed.endsWith(PIN_CLOSE)) return { title: text, model: null, permission: null }

  // Only the last closing bracket can finish a pin. Find the first opener
  // after the preceding bracket so earlier tags stay in the task title.
  const body = trimmed.slice(0, -PIN_CLOSE.length)
  const start = body.indexOf(PIN_OPEN, body.lastIndexOf(PIN_CLOSE) + 1)
  if (start === -1) return { title: text, model: null, permission: null }

  const label = body.slice(0, start)
  const parts = body.slice(start + PIN_OPEN.length).split(PIN_SEP).map(part => part.trim()).filter(Boolean)
  if (parts.length === 0) return { title: label, model: null, permission: null }
  const model = parts[0].includes('/') ? parts[0] : null
  let reasoningEffort
  if (model && parts.length > 1 && parts.at(-1).startsWith('effort=')) {
    try {
      reasoningEffort = decodeURIComponent(parts.at(-1).slice(7))
      if (reasoningEffort) parts.pop()
    } catch {
      // An older or hand-edited title is still readable.
    }
  }
  const permission = model === null ? parts[0] : (parts[1] ?? null)
  return { title: label, model, permission, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

// The schedule scope is a child of the plugin. Only the owning entry may
// persist queue defaults. Never route this operation to agentDefaultModel.
const configOwners = new WeakMap()

function defaultsEditor(config) {
  try {
    const owner = configOwners.get(config)
    const entry = owner?.fiber?.entry
    const editor = entry && owner.get?.('configEditor')
    return typeof editor?.edit === 'function' ? { entry, editor } : null
  } catch {
    return null
  }
}

function setModelDefaults(config, selection) {
  config.defaultModel = selection.defaultModel
  config.defaultReasoningEffort = selection.defaultReasoningEffort
  if (config.staticBase) {
    config.staticBase.defaultModel = selection.defaultModel
    config.staticBase.defaultReasoningEffort = selection.defaultReasoningEffort
  }
}

function panelAmount(raw) {
  const value = raw?.panelBudgetUsd
  return Number.isFinite(value) && value >= 0 ? value : null
}

function applyStoredBudget(state, stored) {
  state.lastStored = stored
  // Keep the last known amount for reference, but block new bookings
  // until a damaged cap is repaired or explicitly reset.
  if (stored === INVALID_PROFILE_SETTING) {
    state.failed = true
    return
  }
  state.amount = stored === undefined ? state.configured : stored
  state.failed = stored === undefined && state.invalidConfig
}

function updateBudgetConfig(state, raw) {
  state.configured = panelAmount(raw)
  state.invalidConfig = raw?.panelBudgetUsd != null && state.configured === null
  if (!state.file || state.lastStored === undefined) applyStoredBudget(state, undefined)
}

// The row default, the saved sidebar value and a temporary valley_budget
// override are independent. A blank sidebar field returns to the row default.
function bindPanelBudget(config, raw, restart) {
  const state = { file: null }
  updateBudgetConfig(state, raw)
  panelBudgets.set(config, state)
  if (!restart) return
  const file = restart.replace(/\.json$/, '.budget.json')
  try {
    const prior = readProfileBudget(file)
    // Keep using the same storage if a Host upgrade adds the editor.
    if (prior !== undefined || !defaultsEditor(config)) state.file = file
    if (prior !== undefined) applyStoredBudget(state, prior)
  } catch {
    state.file = file
    applyStoredBudget(state, INVALID_PROFILE_SETTING)
  }
}

async function savePanelBudget(config, tool, body) {
  const daily = body?.dailyBudgetUsd
  if (daily !== null && (!Number.isFinite(daily) || daily < 0)) return { code: 'invalid_input' }
  const state = panelBudgets.get(config)
  const target = defaultsEditor(config)
  if (body?.expectedDailyBudgetUsd !== undefined && body.expectedDailyBudgetUsd !== effectiveBudget(config).dailyBudgetUsd) {
    return { code: 'budget_changed' }
  }
  if (!state || (!state.file && !target)) {
    return { ...await tool.execute({ dailyBudgetUsd: daily }), persistent: false }
  }
  let conflict = false
  const before = state.amount
  try {
    if (state.file) {
      const written = await writeProfileSettings(state.file, { dailyBudgetUsd: daily }, () => {
        const stored = readProfileBudget(state.file)
        if (stored === state.lastStored) return true
        applyStoredBudget(state, stored)
        return false
      })
      if (!written) return { code: 'budget_changed' }
      state.lastStored = daily
    } else {
      await target.editor.edit(target.entry, current => {
        if (panelAmount(current) !== before || resolveConfig(current).dailyBudgetUsd !== config.dailyBudgetUsd) {
          conflict = true
          throw new Error('queue budget changed')
        }
        const next = { ...current }
        if (daily === null) delete next.panelBudgetUsd
        else next.panelBudgetUsd = daily
        return next
      })
    }
  } catch {
    return { code: conflict ? 'budget_changed' : 'budget_save_failed' }
  }
  state.amount = daily
  state.failed = false
  budgetOverrides.delete(config)
  return { ...effectiveBudget(config), persistent: true }
}

// An edit of either queue default should not restart the scheduler, lose an
// in-memory budget override or re-run startup repair on existing reservations.
function bindModelDefaults(owner, config, raw) {
  configOwners.set(config, owner)
  const otherSettings = value => {
    const rest = { ...value }
    delete rest.defaultModel
    delete rest.defaultReasoningEffort
    delete rest.panelBudgetUsd
    delete rest.dispatchMode
    delete rest.maxConcurrency
    return rest
  }
  const original = otherSettings(raw)
  owner.on?.('internal/update', (candidate, next) => {
    if (!isDeepStrictEqual(otherSettings(candidate), original)) return next()
    setModelDefaults(config, resolveConfig(candidate))
    const dispatcher = dispatchByConfig.get(config)
    if (dispatcher) {
      const previous = dispatchSettings(config)
      dispatcher.preferences.update(candidate)
      if (!isDeepStrictEqual(previous, dispatchSettings(config))) dispatcher.request()
    }
    const budget = panelBudgets.get(config)
    if (budget) updateBudgetConfig(budget, candidate)
  })
}

async function saveModelDefaults(ctx, config, body) {
  const target = defaultsEditor(config)
  if (!target) return { code: 'defaults_unavailable' }
  if (['model', 'reasoningEffort', 'expectedModel', 'expectedReasoningEffort'].some(key =>
    typeof body?.[key] !== 'string')) return { code: 'invalid_input' }
  const model = body.model.trim()
  const effort = body.reasoningEffort.trim()
  const matches = value => value.defaultModel === body.expectedModel &&
    value.defaultReasoningEffort === body.expectedReasoningEffort
  if (!matches(config)) return { code: 'defaults_changed' }
  if (model) {
    const catalog = await panelRead(readModelCatalog(ctx, true), null)
    if (!parseModelRef(model) || !catalog?.models.some(entry => entry.label === model)) return { code: 'unknown_model' }
    if (!supportsEffort(catalog, model, effort)) return { code: 'unknown_effort' }
    const pin = { model, reasoningEffort: effort }
    if (!validPinTitle(taskTitle(config.titlePrefix, 'x', '', pin), config.titlePrefix, pin)) return { code: 'invalid_title' }
  } else if (effort) return { code: 'invalid_input' }
  const selection = { defaultModel: model, defaultReasoningEffort: effort }
  let conflict = false
  try {
    await target.editor.edit(target.entry, current => {
      if (!matches(resolveConfig(current))) {
        conflict = true
        throw new Error('queue defaults changed')
      }
      return { ...current, ...selection }
    })
    setModelDefaults(config, selection)
    return { model, reasoningEffort: effort }
  } catch {
    return { code: conflict ? 'defaults_changed' : 'defaults_save_failed' }
  }
}

function modelSelection(label, effort) {
  const selection = parseModelRef(label)
  if (selection && effort) selection.reasoningEffort = effort
  return selection
}

function supportsEffort(catalog, label, effort) {
  return !effort || Boolean(catalog?.models.find(entry => entry.label === label)?.efforts.some(choice => choice.id === effort))
}

// Never silently drop an explicit effort or carry it to a different model.
// A request for an effort alone resolves the default route once, before
// constructing the schedule, so later changes cannot reinterpret the pin.
async function taskModel(task, config, catalog) {
  if ((task.model !== undefined && task.model !== null && typeof task.model !== 'string') ||
      (task.reasoningEffort != null && typeof task.reasoningEffort !== 'string')) return { code: 'invalid_input' }
  const explicit = task.model?.trim()
  let label = explicit || config.defaultModel
  const effort = task.reasoningEffort === undefined
    ? (explicit && explicit !== config.defaultModel ? '' : config.defaultReasoningEffort)
    : (task.reasoningEffort ?? '').trim()
  if (effort) {
    const options = await catalog()
    label ||= options?.defaultModel
    if (!label || !supportsEffort(options, label, effort)) return { code: 'unknown_effort' }
  }
  const model = modelSelection(label, effort)
  if (label && !model) return { code: 'invalid_input', message: 'model must be written "provider/model"' }
  return { model }
}

function validPinTitle(title, prefix, pin) {
  const parsed = parsePin(title)
  return title.startsWith(prefix) && title.length <= MAX_TITLE_LENGTH &&
    parsed.model === (pin.model || null) && parsed.permission === (pin.permission || null) &&
    parsed.reasoningEffort === (pin.reasoningEffort || undefined) && parsed.followup === pin.followup &&
    parsed.title.startsWith(prefix) && title === parsed.title + pinTag(pin)
}

/**
 * Derive a bounded task title from the configured prefix, the task text, and the
 * pinned model or permission.
 * @param {string} prefix - Configured title prefix.
 * @param {unknown} title - Optional task title supplied by the caller.
 * @param {string} prompt - Full task instruction.
 * @param {{model?: string | null, reasoningEffort?: string, permission?: string | null} | null} [pin] - Pins to record in the title.
 * @returns {string} Non-empty title of at most {@link MAX_TITLE_LENGTH} characters.
 */
function taskTitle(prefix, title, prompt, pin = null) {
  const tag = pinTag(pin)
  const explicit = typeof title === 'string' ? title.trim() : ''
  const firstLine = prompt.split(/\r?\n/, 1)[0].trim()
  const suffix = explicit !== '' ? explicit : (firstLine !== '' ? firstLine.slice(0, 60) : '任务')
  const full = `${prefix}${suffix}`
  // The pin is the part the queue cannot reconstruct from anywhere else, so it
  // is reserved first and the task text is what gets shortened.
  const room = MAX_TITLE_LENGTH - tag.length
  if (room <= 0) return tag.slice(0, MAX_TITLE_LENGTH)
  return full.length <= room ? `${full}${tag}` : `${full.slice(0, room - 1)}…${tag}`
}

/**
 * Read the composed preset of a calling Agent, if the Host records one.
 * @param {object | undefined} agent - Tool execution Agent.
 * @returns {string | undefined} Preset id.
 */
function composedPresetOf(agent) {
  try {
    const presets = agent?.ctx?.get?.('agentPresets')
    const composed = presets?.composedPreset?.(agent.ctx)
    return typeof composed === 'string' && composed !== '' ? composed : undefined
  } catch {
    return undefined
  }
}

/** Render one tool result as canonical JSON text. */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

function todayCost(state) {
  const spent = state?.today?.cost
  return Number.isFinite(spent) && spent >= 0 ? spent : null
}

/**
 * Read the optional `costMeter` service for today's spend and a per-task
 * estimate.
 *
 * A missing ledger matters only when the effective daily limit is positive.
 * A missing history estimate never invalidates a readable daily total.
 *
 * The per-task estimate is measured, never configured: it is the average of what
 * the most recent five delivered tasks actually cost. A Host that has not run
 * anything yet reports `averageRunCostUsd: null` rather than a made-up price —
 * "no reference yet" and "a task costs 0.15" lead to different decisions, and
 * only one of them is true.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {ReadonlyArray<object>} [tasks] - Queued tasks, for their delivered Sessions.
 * @param {Promise<object>} [sample] - Shared receipt lookup for this response only.
 * @param {boolean} [preferLocal] - Use the local ledger for automatic panel reads.
 * @returns {Promise<{spentTodayUsd: number, dailyBudgetUsd: number, remainingUsd: number,
 *   averageRunCostUsd: number | null, runSamples: number,
 *   affordableTasks: number | null} | null>} Budget snapshot, or null when unavailable or disabled.
 */
async function readBudget(ctx, config, tasks = [], sample, preferLocal = false) {
  const eff = effectiveBudget(config)
  if (!(eff.dailyBudgetUsd > 0)) return null
  try {
    const day = startOfLocalDay(Date.now(), config.timeZone)
    const costMeter = ctx.get?.('costMeter')
    let local = null
    if (preferLocal) {
      // Both methods refresh the same daily ledger. The local one leaves
      // balance and quota requests in the background on a cold start.
      try {
        local = todayCost(await costMeter?.getLocalState?.())
      } catch {
        // Some hosts expose only the full meter or a partial local snapshot.
      }
    }
    const spent = local ?? todayCost(await costMeter?.getState?.())
    if (spent === null) return null
    const remainingUsd = Math.max(0, eff.dailyBudgetUsd - spent)
    let history = null
    try {
      history = (await (sample ?? taskHistory(ctx, tasks))).history
    } catch {
      // Only the projection is unavailable. The daily total can still be checked.
    }
    const averageRunCostUsd = history === null ? null : history.costUsd
    const budget = {
      spentTodayUsd: spent,
      dailyBudgetUsd: eff.dailyBudgetUsd,
      remainingUsd,
      // What past tasks cost. Null means "nothing has run yet", which the panel
      // says out loud instead of quoting a price nobody measured.
      averageRunCostUsd,
      runSamples: history === null ? 0 : history.samples,
      // What the remaining budget still buys at this measured average. `null`
      // rather than Infinity when there is no measurement to divide by, because
      // "unlimited" would be a claim the queue cannot make.
      affordableTasks: affordableTasks(eff.dailyBudgetUsd, spent, averageRunCostUsd),
    }
    if (day !== startOfLocalDay(Date.now(), config.timeZone)) return null
    budgetDays.set(budget, day)
    return budget
  } catch {
    return null
  }
}

/** Only explicit, consistent signs of running work justify a queued message. */
function runningSessionIds(page) {
  const items = page?.sessions ?? page?.items ?? page?.data?.sessions ?? page?.data?.items
  const ids = new Set()
  for (const item of Array.isArray(items) ? items : []) {
    const id = item?.sessionId ?? item?.id
    if (typeof id !== 'string' || !id || item.running === false || item.blank === true) continue
    const status = item.status ?? item.state
    if (status === 'running' || status === 'agent-busy' || status === 'busy' ||
        (status == null && item.running === true)) ids.add(id)
  }
  return ids
}

/** Opt-in tracing for the window-end reminder; set VALLEY_DEBUG=1 to see it. */
function debugReminder(...args) {
  if (process.env.VALLEY_DEBUG === '1') console.log('[valley-debug]', ...args)
}

// The first price poll at or after T−5 minutes has one polling interval to
// deliver. A sleeping Host must not send a last-second or post-peak message.
function reminderDue(endMs, time) {
  const remaining = endMs - time
  return remaining <= REMINDER_LEAD_MS && remaining > REMINDER_LEAD_MS - WINDOWS_REFRESH_MS
}

/** Send at most one non-interrupting request per live session and closing time. */
async function remindWindowEnd(ctx, config, queued, endMs, sent, now, isActive) {
  const controller = ctx.get?.('sessionController')
  if (typeof controller?.prompt !== 'function' || typeof controller.list !== 'function') return
  const targets = new Set()
  for (const task of queued) {
    const delivery = task.lastDelivery
    const id = delivery?.targetSessionId
    if (typeof id !== 'string' || !id || targets.has(id) || sent.has(id)) continue
    const at = Date.parse(delivery.deliveredAt ?? delivery.scheduledAt)
    if (!Number.isFinite(at) || at > now()) continue
    // Sessions started before an adjoining midnight still belong to this run.
    if (continuousValleyEnd(at, endMs, config.windows, config.timeZone) === endMs) targets.add(id)
  }
  if (targets.size === 0) return
  const running = runningSessionIds(await controller.list({}))
  const text = [
    `【谷价】本次谷价时段将于 ${formatLocal(endMs, config.displayZone)} 结束。`,
    '请优先完成当前步骤，保存工作成果，暂缓新的长任务。',
    '如果无法及时完成，请记录当前进度和剩余工作。',
  ].join('\n')
  for (const sessionId of targets) {
    if (!running.has(sessionId)) continue
    // Listing sessions and prompting earlier targets can outlast the window.
    const time = now()
    if (!isActive() || !reminderDue(endMs, time)) return
    if (sent.has(sessionId)) continue
    sent.add(sessionId) // A timeout may still mean the Host accepted the request.
    try {
      await controller.prompt({
        requestId: `valley-reminder-${endMs}-${sessionId}`,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
      }, AbortSignal.timeout(Math.min(15_000, endMs - time)))
      debugReminder('prompted', sessionId)
    } catch (error) {
      debugReminder('prompt failed', sessionId, String(error))
    }
  }
}

// Keep a manual early start separate from a reservation invalidated by a
// price change. The permission expires with that exact, short-lived seat.
const earlyStarts = new WeakMap()
function allowedEarlyStart(config, task, now) {
  const starts = earlyStarts.get(config)
  if (!starts) return false
  const at = Date.parse(task.scheduledAt)
  for (const [id, when] of starts) if (when + ADVANCE_DELAY_MS < now) starts.delete(id)
  return starts.get(task.id) === at && now >= at - ADVANCE_DELAY_MS
}

function coversStart(config, at, now) {
  if (now - at > 86_400_000) return false
  const start = now - at > ADVANCE_DELAY_MS ? now : at
  const through = Math.max(now + 1, start + Math.max(1, config.minWindowRemainingSeconds * 1000))
  const end = continuousValleyEnd(at, through, config.windows, config.timeZone)
  return end !== null && end >= through
}

// Never pause a running task or replace a newer user edit. A failed move is
// not a reason to let the old appointment fire at a now-invalid price.
async function pauseUnsafe(ctx, config, tasks, report, now, isActive, manualRepair) {
  const moved = new Set(report?.moved.map(entry => entry.id))
  const paused = new Set()
  let retry = false
  for (const task of tasks) {
    if (!isActive()) break
    if (task.dispatchHeld || !waitingOnce(task) || moved.has(task.id)) continue
    const time = now()
    const at = Date.parse(task.scheduledAt)
    if (allowedEarlyStart(config, task, time) || coversStart(config, at, time)) continue
    // Users who disabled automatic moves can still repair a future seat by
    // hand. Only defer a pause if there is somewhere to move and time to act.
    if (manualRepair && at - time > 2 * WINDOWS_REFRESH_MS && config.windows.length &&
        planResume({ ...config, nowMs: time, claimed: [], tasks: [task] }).placed.length) {
      retry = true
      continue
    }
    try {
      const current = await matchingReservation(ctx, task)
      if (!current || !waitingOnce(current) || !isActive()) continue
      if (await setActive(ctx, current, { active: false }) === null) paused.add(task.id)
      else retry = true
    } catch {
      retry = true
    }
  }
  return { paused, retry }
}

// The Host may wake its own timer before the next minute poll. Keep one
// earlier, unref'ed timer and only id/version/time in memory. On a late wake
// submit every invalid pause to the Host FIFO before awaiting any I/O.
function watchDeadlines(ctx, config) {
  if (typeof ctx.on !== 'function') return
  let stopped = false
  let refreshTimer, alarm
  let generation = 0
  let records = []
  const arm = () => {
    clearTimeout(alarm)
    if (stopped || records.length === 0) return
    const time = Date.now()
    const next = records[0].at
    const lead = next - time
    const before = lead > 5000 ? 5000 : lead > 100 ? 100 : lead > 2 ? 2 : 0
    alarm = setTimeout(() => {
      if (stopped) return
      const now = Date.now()
      const due = records.filter(row => row.at <= now + 5000)
      const check = policy => {
        for (const row of due) {
          if (stopped || allowedEarlyStart(config, row, now) || coversStart(policy, row.at, now)) continue
          setActive(ctx, row, { active: false }).catch(() => debugReminder('deadline pause failed', row.id))
        }
      }
      // A slow price read must never hold up the late-wake check.
      check(config)
      if (before === 5000 && next > now && config.windowsSource === 'costMeter') {
        const current = generation
        deriveConfig(ctx, config.staticBase).then(policy => {
          if (current === generation && policy.peakSource === 'costMeter' && next > Date.now() &&
              windowSignature(policy) !== windowSignature(config)) check(policy)
        }).catch(() => {})
      }
      records = records.filter(row => row.at > now)
      arm()
    }, Math.max(0, Math.min(lead - before, 2_147_483_647)))
    alarm.unref?.()
  }
  const update = () => {
    if (stopped || refreshTimer !== undefined) return
    refreshTimer = setTimeout(async () => {
      refreshTimer = undefined
      const current = ++generation
      try {
        const tasks = await readQueue(ctx, config)
        if (stopped || current !== generation) return
        records = tasks.filter(task => !task.dispatchHeld && waitingOnce(task)).map(({ id, updatedAt, scheduledAt }) =>
          ({ id, updatedAt, scheduledAt, at: Date.parse(scheduledAt) })).sort((a, b) => a.at - b.at)
        arm()
      } catch {
        debugReminder('deadline list unavailable')
      }
    }, 25)
    refreshTimer.unref?.()
  }
  ctx.on('schedule/changed', update)
  ctx.effect(() => {
    update()
    return () => {
      stopped = true
      clearTimeout(refreshTimer)
      clearTimeout(alarm)
    }
  })
}

// The Host can run overdue active entries before apply() on the next boot.
// Only a completed, versioned pause grants permission to re-arm that entry.
async function parkForRestart(ctx, config, file) {
  const queue = await readQueue(ctx, config)
  const tasks = queue.filter(waitingOnce).map(pinSnapshot)
  // On a rapid reload an earlier restore may still be pending.
  const prior = await readRestarts(file).catch(() => [])
  const current = new Map(queue.map(task => [task.id, task]))
  const markers = prior.filter(marker => samePause(current.get(marker.id), marker))
  for (const task of tasks) {
    try {
      const result = await ctx.schedule.edit(editRequest(task, { active: false }))
      if (result?.code || result?.id !== task.id || result.status !== 'paused' ||
          result.scheduledAt !== task.scheduledAt || !result.updatedAt || result.updatedAt === task.updatedAt ||
          result.lastDelivery || result.executionActive || Date.parse(task.scheduledAt) <= Date.now()) continue
      markers.push({ id: task.id, scheduledAt: task.scheduledAt, updatedAt: result.updatedAt })
    } catch {
      debugReminder('could not park reservation', task.id)
    }
  }
  if (markers.length) await writeRestarts(file, markers)
}

async function restoreAfterRestart(ctx, config, file, isActive) {
  const markers = await readRestarts(file)
  if (!markers.length || !isActive()) return
  const expected = new Map(markers.map(marker => [marker.id, marker]))
  const tasks = (await readQueue(ctx, config)).filter(task => samePause(task, expected.get(task.id)))
  // Reserve valid future times first. A missed seat may be replanned only
  // within the very same continuous off-peak window and with empty history.
  const time = Date.now()
  const order = task => {
    const at = Date.parse(task.scheduledAt)
    return at <= time ? 2 : coversStart(config, at, time) ? 0 : 1
  }
  tasks.sort((a, b) => order(a) - order(b) || Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
  if (tasks.length && isActive()) {
    await resumeTasks(ctx, config, tasks.map(task => task.id), { expected, isActive })
  }
  if (!isActive()) return
  // With startup repair disabled, keep untouched future reservations eligible
  // for a later, explicitly re-enabled repair. Never retain missed entries.
  const pending = config.repairOnStart ? [] : tasks.filter(task => Date.parse(task.scheduledAt) > Date.now())
    .map(task => expected.get(task.id))
  await writeRestarts(file, pending)
}

/**
 * Run on the price refresh clock, after applying the latest hours. Queue repair
 * is independent of the optional message. Late loads never replay a notice.
 */
function createWindowMonitor(ctx, config, now = Date.now) {
  const startedAt = now()
  const notices = new Map()
  let expectedEnd = null
  let previous = startedAt
  let retry = false
  return async ({ initial = false, changed = false, isActive = () => true } = {}) => {
    const time = now()
    const delayed = time - previous > WINDOWS_REFRESH_MS * 1.25 || time < previous
    previous = time
    for (const end of notices.keys()) if (end <= time) notices.delete(end)
    const { windows, timeZone } = config
    const margin = Math.round(config.minWindowRemainingSeconds * 1000)
    // Look one poll ahead so a task just inside the margin can be moved in time.
    // No single daily or cross-midnight rule spans more than two local days.
    const lookahead = Math.min(2 * 86_400_000, Math.max(REMINDER_LEAD_MS, margin + WINDOWS_REFRESH_MS))
    const end = continuousValleyEnd(time, time + lookahead, windows, timeZone)
    const closing = end !== null && end <= time + lookahead && !valleyState(end, windows, timeZone)
    const crossed = expectedEnd !== null && expectedEnd <= time && !valleyState(expectedEnd, windows, timeZone)
    const protectTail = closing && end - time <= margin + WINDOWS_REFRESH_MS
    const dueEnd = crossed ? expectedEnd : (protectTail ? end : null)
    const sweep = windows.length && ((initial && config.repairOnStart) || (changed && config.repairOnWindowChange))
    const protect = changed || delayed || retry || crossed || (initial && (config.repairOnStart || !windows.length))
    const notify = config.windowEndReminder && closing && config.peakSource !== 'unavailable'
      && startedAt <= end - REMINDER_LEAD_MS && reminderDue(end, time)
    if (sweep || dueEnd !== null || notify || protect) {
      const queued = await serializeWrite(ctx, async () => {
        if (!isActive()) return null
        retry = protect
        const tasks = (await readQueue(ctx, config)).map(pinSnapshot)
        if (!isActive()) return null
        let report = null
        if (sweep || dueEnd !== null) {
          report = await repairSeats(ctx, config, {
            queued: tasks, nowMs: now(), now, closingEnd: sweep ? null : dueEnd, isActive,
          })
          noteRepair(config, report)
        }
        if (isActive() && (protect || report?.rejected.length)) {
          const safety = await pauseUnsafe(ctx, config, tasks, report, now, isActive,
            !config.repairOnWindowChange && !sweep)
          retry = safety.retry
          if (changed && isActive()) notePriceChange(config, tasks, report, time, safety.paused)
          else if (safety.paused.size && isActive()) {
            for (const row of config.lastPriceChange?.changes ?? []) {
              if (safety.paused.has(row.id) && !row.toLocal) row.paused = true
            }
          }
        }
        return tasks
      })
      if (!queued) return
      expectedEnd = end
      if (notify && isActive() && reminderDue(end, now())) {
        if (!notices.has(end)) notices.set(end, new Set())
        await remindWindowEnd(ctx, config, queued, end, notices.get(end), now, isActive)
      }
    } else {
      expectedEnd = end
    }
  }
}

/** Largest JSON body one panel request may carry. */
const HTTP_BODY_LIMIT = 256 * 1024

/**
 * Answer one JSON value into a ServerResponse.
 * @param {import('node:http').ServerResponse} res - Response that owns its lifecycle.
 * @param {number} status - HTTP status code.
 * @param {unknown} value - JSON-serializable body.
 */
function writeJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/**
 * Whether a request came from the local desktop page.
 * The panel talks to the Host over loopback only; a cross-site browser fetch is
 * refused even from loopback so an unrelated page cannot enqueue work.
 * @param {import('node:http').IncomingMessage} req - Incoming request.
 * @returns {boolean} True when the request passes the local fence.
 */
function isLocalRequest(req) {
  const address = req.socket?.remoteAddress ?? ''
  const loopback = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
  return loopback && req.headers?.['sec-fetch-site'] !== 'cross-site'
}

/**
 * Read and parse one JSON request body.
 * @param {import('node:http').IncomingMessage} req - Incoming request.
 * @returns {Promise<any>} Parsed value; an empty body is `{}`.
 */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > HTTP_BODY_LIMIT) throw new Error('body-too-large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text.trim() === '' ? {} : JSON.parse(text)
}

// Keep a bounded replay window per active queue. Only derive a fingerprint
// from the request. Do not retain prompts or attachment arrays in the cache.
const requestIdPattern = /^[a-zA-Z0-9_-]{12,96}$/
const enqueueReceipts = new WeakMap()
const followupReceipts = new WeakMap()

function enqueueFromPanel(tool, request, requestId) {
  if (requestId === undefined) return tool.execute(request, {})
  if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)) return { code: 'invalid_input' }
  const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  // The tool already locks schedule writes. Use a separate lock for the
  // lookup + receipt so concurrent replays wait for the original outcome.
  return serializeWrite(tool, async () => {
    const receipts = enqueueReceipts.get(tool) ?? new Map()
    enqueueReceipts.set(tool, receipts)
    const prior = receipts.get(requestId)
    if (prior) return prior.fingerprint === fingerprint ? prior.result : { code: 'invalid_input' }
    let result
    try {
      result = await tool.execute(request, {})
    } catch {
      result = { code: 'create_unconfirmed', uncertain: true }
    }
    // A definite refusal before any write may be corrected and resubmitted.
    if (!result?.code || result.code === 'create_unconfirmed' ||
        result.uncertain || result.rollbackFailed?.length || result.scheduledCount) {
      receipts.set(requestId, { fingerprint, result })
      if (receipts.size > 128) receipts.delete(receipts.keys().next().value)
    }
    return result
  })
}

async function followupTask(ctx, config, input) {
  const { id, sessionId, deliveredAt, requestId, mode, expectedPricing } = input ?? {}
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt || !['now', 'valley'].includes(mode) ||
      typeof requestId !== 'string' || !requestIdPattern.test(requestId) ||
      ![id, sessionId, deliveredAt].every(value => typeof value === 'string' && value.trim()) ||
      !Number.isFinite(Date.parse(deliveredAt)) ||
      (input.title !== undefined && typeof input.title !== 'string')) return { code: 'invalid_input' }
  const receipts = followupReceipts.get(config) ?? new Map()
  followupReceipts.set(config, receipts)
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([id, sessionId, deliveredAt, mode, input.title, prompt, expectedPricing])).digest('hex')
  if (receipts.has(requestId)) {
    const prior = receipts.get(requestId)
    return prior.fingerprint === fingerprint ? prior.result : { code: 'invalid_input' }
  }

  const immediate = mode === 'now'
  // The browser identifies a receipt, never an arbitrary destination. A
  // precreated session on a waiting task is not proof of a delivery.
  const matches = task => task?.id === id && !task.code && ownsTask(task, config) &&
    task.status === 'ended' && task.lastDelivery?.targetSessionId === sessionId &&
    task.lastDelivery.deliveredAt === deliveredAt
  const initial = await readQueue(ctx, config)
  if (!initial.some(matches)) return { code: 'followup_changed' }
  const problem = await checkFollowupSession(ctx, sessionId)
  if (problem) return { code: problem }
  if (!immediate) {
    await refreshPrices(ctx, config)
    if (!config.windows.length) return { code: 'no_valley_window' }
  }
  const budget = await readBudget(ctx, config, initial)
  const original = await queueSchedule(ctx).view({ id })
  if (!matches(original)) return { code: 'followup_changed' }
  // Host deliveries continue during billing and target checks. Re-read the
  // queue before counting busy sessions or booking the next available seat.
  // A direct send needs the actual Host pauses for its reservation check.
  const priorIds = new Set()
  const queued = await readQueue(ctx, config, { raw: immediate, ids: priorIds })
  if (!queued.some(matches)) return { code: 'followup_changed' }
  const targetId = original.lastDelivery.targetSessionId
  if (!immediate && expectedPricing !== undefined && expectedPricing !== pricingKey(config)) {
    return { code: 'pricing_changed' }
  }
  let now = Date.now()
  const refusal = checkAdmission(config, queued, 1, now, budget, immediate)
  if (refusal) return refusal
  const dispatcher = dispatchers.get(ctx)
  if (immediate && dispatcher) {
    if (!await dispatcher.reserveDirect(queued, targetId)) return { code: 'dispatch_full' }
    // Reserving a slot can wait for Host edits and profile storage. A new
    // budget or a day change during that wait invalidates the earlier check.
    if (budgetSnapshotChanged(config, budget)) return { code: 'budget_unavailable' }
    // A different execution can finish while the Host pauses the next
    // reservation. Refresh today's spend without scanning session logs twice.
    const history = budget?.runSamples ? { costUsd: budget.averageRunCostUsd, samples: budget.runSamples } : null
    const current = budget ? await readBudget(ctx, config, queued, { history }) : null
    now = Date.now()
    const changed = checkAdmission(config, queued, 1, now, current, true)
    if (changed) return changed
  }
  const tally = config.maxTasksPerDay > 0 ? dailyTally(config, now) : null
  const before = tally?.count ?? 0
  let result
  if (immediate) {
    // A short turn may finish before prompt() returns its acknowledgement.
    const startedAt = Date.now()
    const sent = await sendFollowup(ctx, targetId, prompt, 'valley-followup-' + requestId)
    if (sent.code && sent.code !== 'followup_uncertain') return sent
    dispatcher?.direct(targetId, startedAt)
    result = sent.ok ? { mode, accepted: true } : { code: 'followup_uncertain' }
  } else {
    const prefix = config.titlePrefix
    const pin = { followup: true }
    const title = taskTitle(prefix, input.title, prompt, pin)
    const label = parsePin(title).title
    if (!validPinTitle(title, prefix, pin) || parsePin(label).title !== label) {
      return { code: 'invalid_title' }
    }
    const slot = planAroundClaims({ ...config, nowMs: now, count: 1, claimed: claimedInstants(queued) }).slots[0]
    if (!slot) return { code: 'capacity_exceeded' }
    const at = new Date(slot.at).toISOString()
    try {
      const entry = await createReservation(ctx, priorIds, {
        title, prompt, timing: { kind: 'at', at }, target: { kind: 'session', sessionId: targetId },
      })
      if (entry?.code) return { code: 'schedule_failed' }
      result = entry
        ? { mode, id: entry.id, scheduledAt: at, scheduledAtLocal: formatLocal(slot.at, config.displayZone) }
        : { code: 'followup_uncertain' }
    } catch {
      // The Host may have committed before the channel failed. Do not
      // retry, create a replacement session or remove the source task.
      result = { code: 'followup_uncertain' }
    }
  }
  if (tally) tally.count = Math.max(tally.count, before + 1)
  receipts.set(requestId, { fingerprint, result })
  if (receipts.size > 128) receipts.delete(receipts.keys().next().value)
  return result
}

/** Format one schedule snapshot. The panel and valley_queue use the same projection. */
function queueInfo(config, ours, now, args, claimed = claimedInstants(ours), ctx) {
  const summary = { ...queueSummary(ours, config.maxQueued), budget: null }
  const next = config.windows.length && summary.active < config.maxQueued
    ? planAroundClaims({ ...config, nowMs: now, count: 1, claimed }).slots[0] ?? null
    : null
  // The Host sorts pauses by last edit. Dispatch holds are still queued, so
  // merge them back into chronological order without reordering history.
  const ordered = ours.some(task => task.dispatchHeld) ? [...ours].sort((a, b) => {
    if (a.status === 'active' && b.status === 'active') return Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)
    return Number(b.status === 'active') - Number(a.status === 'active')
  }) : ours
  const items = ordered
    .filter(task => args?.active === false || task.status === 'active')
    .map(task => {
      const pin = parsePin(task.title)
      const followup = followupPrefix(task, config)
      const known = preparedByHost.get(ctx)?.get(task.id)
      // A pinned task references an existing session. Never substitute another
      // session's path after a host-side retarget, even for the same task id.
      const prepared = known?.sessionId && known.sessionId === task.target?.sessionId ? known : null
      const workspaceId = task.target?.create?.workspaceId || prepared?.workspaceId
      const sessionId = task.target?.kind === 'new_once' ? null : task.target?.sessionId
      const workspace = workspaceId || sessionId ? queuedWorkspace(ctx, workspaceId, sessionId) : null
      const cwd = task.target?.create?.cwd || prepared?.cwd || (!sessionId ? workspace?.path : null)
      const item = {
        id: task.id,
        title: pin.title,
        ...(followup ? { followup: true } : {}),
        status: task.status,
        ...(task.dispatchHeld ? { dispatchHeld: true } : {}),
        scheduledAt: task.scheduledAt,
        scheduledAtLocal: formatLocal(Date.parse(task.scheduledAt), config.displayZone),
        createdAt: task.createdAt ?? null,
        updatedAt: task.updatedAt ?? null,
        executionActive: task.executionActive === true,
        verifyBeforeResume: task.status === 'paused' && needsDeliveryCheck(task, now, config),
        canRequeue: typeof ctx?.schedule?.history === 'function' && canRequeue(task, now, config),
        canAdvance: typeof ctx?.schedule?.history === 'function' && canAdvance(task, now),
        lastDelivery: task.lastDelivery ?? null,
        agentPreset: task.target?.create?.agentPreset ?? null,
        cwd: cwd || null,
        ...(workspace?.directories ? { workspaceId: workspace.id, workspaceTitle: workspace.title } : {}),
        ...(workspaceId && !workspace ? { workspaceMissing: true } : {}),
        usesHostDirectory: !cwd && !workspaceId && ['new', 'new_once'].includes(task.target?.kind) && !task.lastDelivery,
        // A task that pins a model or a permission runs in a Session the
        // queue created up front, so the pins survive in the title and the
        // Session is known even before the task fires.
        model: pin.model,
        reasoningEffort: pin.reasoningEffort ?? null,
        permission: pin.permission,
        sessionId: sessionId ?? null,
      }
      // A fired task never comes back to the queue, so its only durable
      // trace is the Host delivery receipt: the Session it started and when
      // the inbox accepted it. Without this an ended task looks like it
      // vanished. Delivery proves the message was delivered, not that the
      // Session finished — `receipt` is what says whether it did.
      if (typeof task.lastDelivery?.deliveredAt === 'string' && Number.isFinite(Date.parse(task.lastDelivery.deliveredAt))) {
        item.delivery = {
          deliveredAt: task.lastDelivery.deliveredAt,
          deliveredAtLocal: formatLocal(Date.parse(task.lastDelivery.deliveredAt), config.displayZone),
          targetSessionId: task.lastDelivery.targetSessionId ?? null,
        }
      }
      // The panel asks for `detail` so a user can read what a task will do
      // before it fires unattended; the model-facing default stays terse.
      if (args?.detail === true) {
        item.prompt = task.prompt ?? ''
        const prefixes = ownershipPrefixes(config).sort((a, b) => b.length - a.length)
        item.editTitle = titleWithoutPrefix(pin.title, followup ? [followup] : prefixes)
        item.titleLimit = Math.max(0, MAX_TITLE_LENGTH - (pin.title.length - item.editTitle.length) - pinTag(pin).length)
      }
      return item
    })
  return {
    summary,
    dispatch: dispatchers.get(ctx)?.summary(ours) ?? { ...dispatchSettings(config), persistent: false },
    // The panel strips the queue prefix from row titles: the page already
    // implies "valley queue", and the prefix would otherwise show up as
    // hardcoded Chinese inside the English copy.
    titlePrefix: config.titlePrefix,
    total: items.length,
    estimate: null,
    // Where a task added right now would start: the preview the panel shows
    // above the form, measured against the tasks that are already armed.
    nextSlot: next === null
      ? null
      : {
        at: new Date(next.at).toISOString(),
        atLocal: formatLocal(next.at, config.displayZone),
        holiday: config.holidayDays?.includes(formatLocal(next.at, config.timeZone).slice(0, 10)) ?? false,
        windowStartLocal: formatLocal(next.windowStart, config.displayZone),
        windowEndLocal: formatLocal(next.windowEnd, config.displayZone),
      },
    activeCount: summary.active,
    items,
  }
}

/** No receipts or historical estimates exist before the first delivery. */
async function taskHistory(ctx, tasks, options) {
  const ids = deliveredSessionIds(tasks)
  if (!ids.length) return { traces: null, history: null }
  const traces = await readSessionTraces(ctx, options)
  return { traces, history: averageTaskCost(traces, ids) }
}

function reusedTargets(items, config) {
  const seen = new Set()
  const reused = new Set()
  for (const item of items) {
    const id = item.delivery?.targetSessionId || item.lastDelivery?.targetSessionId
    if (!id) continue
    if (seen.has(id) || item.followup || (config && followupPrefix(item, config))) reused.add(id)
    seen.add(id)
  }
  return reused
}

function liveSessionIndex(ctx, items) {
  const ids = deliveredSessionIds(items)
  const needed = ids.length || items.some(item => item.sessionId && !item.cwd)
  return needed ? readSessionIndex(ctx, ids, reusedTargets(items)) : Promise.resolve(new Map())
}

// Keep the live view independent of the optional ledger. Even a timed out
// budget, billing or model reader must not erase a fresh session status.
function sessionDetails(items, sessions, billing) {
  const receipts = []
  const folders = []
  const traces = { sessions, billing }
  const latest = latestSessionDeliveries(items)
  for (const item of items) {
    const id = item.delivery?.targetSessionId || item.lastDelivery?.targetSessionId
    const receipt = receiptFor(traces, id, item.delivery?.deliveredAt ?? item.lastDelivery?.deliveredAt)
    if (latest.has(id) && latest.get(id).task !== item) {
      receipts.push([item.id, { state: receipt?.state ?? 'unknown', sharedCost: true, costUsd: null, apiCostUsd: null }])
    } else if (receipt) receipts.push([item.id, receipt])
    const cwd = !item.cwd && sessions?.get(id || item.sessionId)?.cwd
    if (cwd) folders.push([item.id, cwd])
  }
  return { receipts, ...(folders.length ? { folders } : {}) }
}

/** Start the daily reading and history together, sharing the sample for both summaries. */
async function queueCosts(ctx, config, tasks, items, options = {}) {
  const { sessionIndex = liveSessionIndex(ctx, items), freshBilling = false, preferLocal = false } = options
  const sample = taskHistory(ctx, tasks, { sessionIndex, freshBilling })
  const [{ history, traces }, budget, sessions] = await Promise.all([
    sample, readBudget(ctx, config, tasks, sample, preferLocal), sessionIndex,
  ])
  return {
    budget, ...sessionDetails(items, sessions, traces?.billing),
    estimate: history === null ? null : { costUsd: history.costUsd, samples: history.samples },
  }
}

function attachQueueCosts(queue, { budget, receipts, estimate, unavailable, folders }) {
  if (unavailable) queue.costsUnavailable = true
  queue.summary.budget = budget
  queue.estimate = estimate
  const byId = new Map(receipts)
  const paths = new Map(folders)
  for (const item of queue.items) {
    if (byId.has(item.id)) item.receipt = byId.get(item.id)
    if (paths.has(item.id)) item.cwd = paths.get(item.id)
  }
  return queue
}

// Bound optional panel reads and fresh model lookups. A requested effort
// requires a confirmed catalogue match, even on timeout. Admission always
// performs its own budget check and never relies on display values.
async function panelRead(operation, fallback) {
  let timer
  try {
    return await Promise.race([
      operation,
      new Promise(resolve => {
        timer = setTimeout(() => resolve(fallback), 4_000)
        timer.unref?.()
      }),
    ])
  } catch {
    return fallback
  } finally {
    clearTimeout(timer)
  }
}

// Bind a panel confirmation to the schedule the user actually saw. Include
// content for older Hosts without updatedAt, but never echo prompts on POST.
function removalRevision(task) {
  const target = task.target
  const last = task.lastDelivery
  return createHash('sha256').update(JSON.stringify([
    task.id, task.createdAt, task.updatedAt, task.kind, task.status, task.scheduledAt,
    !!task.dispatchHeld, !!task.executionActive, task.title, task.prompt,
    target?.kind, target?.sessionId, target?.create?.cwd, target?.create?.workspaceId,
    target?.create?.agentPreset, !!last, last?.deliveredAt, last?.targetSessionId, last?.messageId,
  ])).digest('hex')
}

function clearable(task) {
  return (task.status === 'active' || task.status === 'paused') && !task.lastDelivery && !task.executionActive
}

function clearRevision(revisions) {
  // Presentation order and unrelated history do not affect the confirmation.
  return createHash('sha256').update(revisions.sort().join('')).digest('hex')
}

/** One schedule read and one clock for the complete panel, even on cold start. */
async function sendPanelState(ctx, config, tools, req, res) {
  const tasks = await readQueue(ctx, config)
  const now = Date.now()
  const claimed = claimedInstants(tasks)
  const queue = queueInfo(config, tasks, now, { active: false, detail: true }, claimed, ctx)
  const revisions = new Map(tasks.map(task => [task.id, removalRevision(task)]))
  for (const item of queue.items) item.removeRevision = revisions.get(item.id)
  queue.clearRevision = clearRevision(tasks.filter(clearable).map(task => revisions.get(task.id)))
  const state = {
    ok: true,
    window: {
      ...windowInfo(config, now, claimed), budget: null,
      budgetPersistent: Boolean(panelBudgets.get(config)?.file || defaultsEditor(config)),
      budgetLoadFailed: Boolean(panelBudgets.get(config)?.failed),
    },
    queue,
    workspaces: listWorkspaces(ctx),
    defaultDirectory: defaultDirectoryOf(ctx),
    taskDefaults: {
      cwd: config.cwd, model: config.defaultModel, permission: config.defaultPermission,
      ...(config.defaultReasoningEffort ? { reasoningEffort: config.defaultReasoningEffort } : {}),
    },
    canSaveDefaults: Boolean(defaultsEditor(config)),
    canPickDirectory: canPickDirectory(ctx),
    canCheckFiles: true,
  }
  // Only the panel opts into progressive responses. Existing HTTP clients and
  // Hosts without streaming support still receive one complete JSON object.
  const stream = req.headers?.accept?.includes('application/x-ndjson') && typeof res.write === 'function'
  if (stream) {
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store', vary: 'Accept',
    })
    res.write(JSON.stringify(state) + '\n')
  }
  const manual = req.headers?.['x-valley-refresh'] === '1'
  const choices = panelRead(tools.options.execute({}), null)
  let latest
  const sessions = liveSessionIndex(ctx, queue.items).then(value => {
    latest = value
    return value
  })
  const costs = panelRead(queueCosts(ctx, config, tasks, queue.items, {
    sessionIndex: sessions, freshBilling: manual, preferLocal: !manual,
  }), null)
    .then(value => value ?? {
      ...sessionDetails(queue.items, latest), budget: null, estimate: null, unavailable: true,
    })
  if (stream) {
    const send = data => {
      if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(data) + '\n')
    }
    await Promise.all([
      choices.then(value => send({ choices: value })),
      costs.then(value => send({ costs: value })),
    ])
    if (!res.destroyed) res.end()
    return
  }
  state.choices = await choices
  const details = await costs
  state.window.budget = details.budget
  attachQueueCosts(queue, details)
  writeJson(res, 200, state)
}

/**
 * Serve the sidebar panel's endpoints, delegating to the agent tools so the
 * panel and the agent share one implementation.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {{window: object, enqueue: object, cancel: object, queue: object, pause: object, resume: object,
 *   preview: object, repair: object, options: object}} tools - Registered tools.
 * @param {import('node:http').IncomingMessage} req - Incoming request.
 * @param {import('node:http').ServerResponse} res - Response.
 * @param {object} [ctx] - Scoped plugin context for queue and workspace reads.
 * @returns {Promise<void>}
 */
async function handleHttp(config, tools, req, res, ctx) {
  if (!isLocalRequest(req)) {
    writeJson(res, 403, { ok: false, error: 'forbidden' })
    return
  }
  const path = new URL(req.url ?? '/', 'http://localhost').pathname
  /** Read the id list one write endpoint takes, refusing an empty list. */
  const readIds = async () => {
    const body = await readJsonBody(req)
    const ids = Array.isArray(body?.ids) ? body.ids : []
    if (ids.length === 0) {
      writeJson(res, 400, { ok: false, error: 'ids must contain at least one schedule id' })
      return null
    }
    return ids
  }
  try {
    if (path === '/api/valley-queue/state') {
      if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      await sendPanelState(ctx, config, tools, req, res)
      return
    }
    if (path === '/api/valley-queue/dispatch') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const dispatcher = dispatchers.get(ctx)
      if (!dispatcher) return writeJson(res, 503, { ok: false, error: 'dispatch_unavailable' })
      // Config editors can wait for plugin disposal. Never hold the schedule
      // lock across a config edit, only for the subsequent reservation changes.
      const result = await serializeWrite(config, () => dispatcher.preferences.save(body))
      if (!result.code || result.code === 'dispatch_changed') await serializeWrite(ctx, dispatcher.reconcile)
      writeJson(res, 200, { ok: !result.code, result })
      return
    }
    if (path === '/api/valley-queue/model-default') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      // The editor can reload this plugin and wait for disposal to park
      // appointments. Keep model saves in order without holding the schedule.
      const result = await serializeWrite(config, () => saveModelDefaults(ctx, config, body))
      writeJson(res, 200, { ok: result.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/followup') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const result = await serializeWrite(ctx, () => followupTask(ctx, config, body))
      writeJson(res, 200, { ok: !result.code, result })
      return
    }
    if (path === '/api/valley-queue/check-files') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const results = await checkAttachments(body?.paths)
      if (!results) return writeJson(res, 400, { ok: false, error: 'invalid_input' })
      writeJson(res, 200, { ok: true, results })
      return
    }
    if (path === '/api/valley-queue/enqueue') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const tasks = Array.isArray(body?.tasks) ? body.tasks : []
      // The panel is an HTTP caller, so there is no calling Agent whose directory
      // or preset could be inherited: whatever the form carries has to travel as
      // batch defaults, or the task runs somewhere the user never chose.
      const request = { tasks }
      if (body?.expectedPricing !== undefined) request.expectedPricing = body.expectedPricing
      if (body?.workspaceId !== undefined) request.workspaceId = body.workspaceId
      if (typeof body?.cwd === 'string' && body.cwd.trim() !== '') request.cwd = body.cwd.trim()
      if (typeof body?.agentPreset === 'string' && body.agentPreset.trim() !== '') request.agentPreset = body.agentPreset.trim()
      const result = await enqueueFromPanel(tools.enqueue, request, body?.requestId)
      writeJson(res, 200, { ok: result?.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/workspace') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const target = typeof body?.path === 'string' ? body.path.trim() : ''
      if (target === '') return writeJson(res, 400, { ok: false, error: 'cwd-empty' })
      const registry = workspaceRegistryOf(ctx)
      if (typeof registry?.create !== 'function') {
        return writeJson(res, 501, { ok: false, error: 'workspace-unavailable' })
      }
      const title = typeof body?.title === 'string' && body.title.trim() !== '' ? body.title.trim() : undefined
      try {
        const existing = await resolveTaskWorkspace(ctx, target)
        const record = existing ? null : await registry.create(target, title)
        const created = existing || workspaceDetails(registry, record) || record
        writeJson(res, 200, {
          ok: true, ...(existing ? { reused: true } : {}),
          workspace: {
            id: typeof created?.id === 'string' ? created.id : '',
            title: typeof created?.title === 'string' && created.title !== '' ? created.title : (title ?? target),
            path: typeof created?.path === 'string' && created.path !== '' ? created.path : target,
            ...(created?.directories ? { directories: created.directories } : {}),
          },
        })
      } catch (error) {
        // A directory the Host refuses to register (missing, unreadable, already
        // claimed) is something the form can explain, so it stays a 400 with a
        // token the panel translates, a machine-readable reason it can put into
        // a sentence, and the raw message as the last resort.
        writeJson(res, 400, {
          ok: false,
          error: 'workspace-create-failed',
          reason: workspaceFailureReason(error),
          detail: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }
    if (path === '/api/valley-queue/pick-directory') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const picker = typeof ctx?.get === 'function' ? ctx.get('directoryPickerController') : undefined
      if (typeof picker?.pick !== 'function') {
        return writeJson(res, 501, { ok: false, error: 'directory-picker-unavailable' })
      }
      try {
        // The chooser is the Host's own native dialog: the request stays open
        // until the user picks a folder or cancels it.
        const picked = await picker.pick(new AbortController().signal)
        writeJson(res, 200, { ok: true, path: typeof picked === 'string' ? picked : '' })
      } catch (error) {
        writeJson(res, 400, {
          ok: false,
          error: 'directory-pick-failed',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }
    if (path === '/api/valley-queue/preview') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const result = await tools.preview.execute({ count: body?.count })
      writeJson(res, 200, { ok: true, result })
      return
    }
    if (path === '/api/valley-queue/reschedule') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const result = await tools.repair.execute(body, PANEL_TIMING)
        .catch(() => ({ code: 'edit_unconfirmed' }))
      writeJson(res, 200, { ok: !result.code, result })
      return
    }
    if (path === '/api/valley-queue/repair') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const result = await tools.repair.execute(body)
      writeJson(res, 200, { ok: result?.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/cancel') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      // Never combine a guarded confirmation with legacy ids/all. Older
      // endpoints must reject an unfamiliar request without deleting anything.
      if (body?.remove !== undefined || body?.clearRevision !== undefined) {
        const single = body.remove !== undefined
        const id = body.remove?.id
        const revision = single ? body.remove?.revision : body.clearRevision
        if (Object.keys(body).length !== 1 || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
            (single && (typeof id !== 'string' || !id || id.trim() !== id))) {
          return writeJson(res, 400, { ok: false, error: 'invalid_confirmation' })
        }
        const result = await tools.cancel.execute(single
          ? { ids: [id], removeRevision: revision } : { all: true, clearRevision: revision })
        writeJson(res, 200, { ok: !result.code && (!single || result.deleted?.includes(id)), result })
        return
      }
      // A history request never carries ordinary cancellation ids. An older
      // host must reject it rather than cancelling a reactivated schedule.
      if (body?.history !== undefined) {
        const entries = body.history
        if (body.ids !== undefined || body.all !== undefined || !Array.isArray(entries) || !entries.length ||
            !entries.every(entry => [entry?.id, entry?.updatedAt, entry?.targetSessionId, entry?.deliveredAt]
              .every(value => typeof value === 'string' && value.trim() && value === value.trim()) &&
              Number.isFinite(Date.parse(entry.deliveredAt))) ||
            new Set(entries.map(entry => entry.id)).size !== entries.length) {
          return writeJson(res, 400, { ok: false, error: 'invalid_history' })
        }
        const result = await tools.cancel.execute({ history: entries })
        writeJson(res, 200, { ok: result?.deleted?.length > 0, result })
        return
      }
      if (body?.all === true) {
        const result = await tools.cancel.execute({ all: true })
        // Clearing an already-empty queue is a no-op, not a failed request: the
        // panel decides what to say from `result`, but `ok` must still mean
        // "the Host accepted the call".
        writeJson(res, 200, { ok: result?.code === undefined, result })
        return
      }
      const ids = Array.isArray(body?.ids) ? body.ids : []
      if (ids.length === 0) {
        writeJson(res, 400, { ok: false, error: 'ids must contain at least one schedule id' })
        return
      }
      const result = await tools.cancel.execute({ ids })
      const deleted = Array.isArray(result?.deleted) ? result.deleted : []
      writeJson(res, 200, { ok: deleted.length > 0, result })
      return
    }
    if (path === '/api/valley-queue/pause' || path === '/api/valley-queue/resume') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const ids = await readIds()
      if (ids === null) return
      const tool = path.endsWith('/pause') ? tools.pause : tools.resume
      const result = await tool.execute({ ids })
      writeJson(res, 200, { ok: result?.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/retask') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const request = { id: body?.id }
      // Only forward what the caller actually sent: an absent field means "keep
      // the current pin", which is a different instruction from "clear it".
      for (const key of ['model', 'reasoningEffort', 'permission', 'title', 'prompt', 'expectedUpdatedAt']) {
        if (body?.[key] !== undefined) request[key] = body[key]
      }
      const result = await tools.retask.execute(request)
      writeJson(res, 200, { ok: result?.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/budget') {
      if (req.method === 'GET') {
        const result = await tools.budget.execute({})
        writeJson(res, 200, { ok: true, result })
        return
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req)
        const result = await serializeWrite(config, () => savePanelBudget(config, tools.budget, body))
        if (result.code === 'invalid_input') return writeJson(res, 400, { ok: false, error: result.code })
        writeJson(res, 200, { ok: !result.code, result })
        return
      }
      return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
    }
    writeJson(res, 404, { ok: false, error: 'not-found' })
  } catch (error) {
    if (res.headersSent) {
      if (!res.destroyed && !res.writableEnded) res.end()
      return
    }
    writeJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * Register the panel's HTTP prefix when this Host serves one.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {object} tools - Registered tools.
 */
function mountHttp(ctx, config, tools) {
  const server = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  if (server === undefined || typeof server.register !== 'function') return
  if (typeof ctx.effect !== 'function') return
  ctx.effect(() => server.register({
    kind: 'prefix',
    path: '/api/valley-queue',
    handler: (req, res) => { void handleHttp(config, tools, req, res, ctx) },
  }), 'valley-queue: panel routes')
}

/**
 * Inspect the requested ids and keep the ones that can make the requested transition.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {ReadonlyArray<unknown>} ids - Schedule ids to inspect.
 * @param {boolean} active - Target armed state.
 * @returns {Promise<{ready: Array<any>, skipped: Array<{id: unknown, reason: string}>}>} Transition candidates and refusals.
 */
async function selectForTransition(ctx, config, ids, active) {
  const ready = []
  const skipped = []
  const seen = new Set()
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (id === '') {
      skipped.push({ id: raw, reason: 'invalid_id' })
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    try {
      const task = await queueSchedule(ctx).view({ id })
      if (task?.code === 'schedule_not_found' || task?.id === undefined) {
        skipped.push({ id, reason: 'not_found' })
        continue
      }
      if (task.id !== id || task.code) {
        skipped.push({ id, reason: 'edit_conflict' })
        continue
      }
      if (!ownsTask(task, config)) {
        skipped.push({ id, reason: 'not_queued' })
        continue
      }
      if (task.lastDelivery || (task.status !== 'active' && task.status !== 'paused')) {
        skipped.push({ id, reason: 'ended' })
        continue
      }
      if ((task.status === 'active') === active) {
        skipped.push({ id, reason: active ? 'already_active' : 'already_paused' })
        continue
      }
      if (task.executionActive || (active && needsDeliveryCheck(task, Date.now(), config))) {
        skipped.push({ id, reason: 'verify_delivery' })
        continue
      }
      ready.push(pinSnapshot(task))
    } catch (error) {
      skipped.push({ id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { ready, skipped }
}

/**
 * Build one optimistic-concurrency edit request for a task.
 * @param {any} task - Host task view carrying `updatedAt`.
 * @param {object} patch - Schedule patch to apply.
 * @returns {object} Request for `ctx.schedule.edit`.
 */
function editRequest(task, patch) {
  // Null asserts that a legacy row is still unversioned. Omitting the
  // field would allow a concurrent first edit to be overwritten.
  return { id: task.id, action: 'update', patch, expectedUpdatedAt: task.updatedAt ?? null }
}

/**
 * Name the refusal when a transition moved nothing.
 *
 * `handleHttp` treats a reply without a `code` as success, so a pause that only
 * skipped ids came back as `ok: true` and the panel announced "paused" for tasks
 * that were never paused. The reasons the selector already produced say which
 * refusal to report; a mixed batch is reported as `nothing_changed`.
 * @param {ReadonlyArray<{reason?: string}>} skipped - Per-id skip reasons.
 * @param {string} mixed - Code used when the reasons disagree.
 * @returns {string} A code the panel can explain.
 */
function skipCode(skipped, mixed) {
  const reasons = new Set(skipped.map(entry => entry?.reason).filter(reason => typeof reason === 'string'))
  if (reasons.size === 0) return mixed
  if (reasons.size > 1) return mixed
  const [only] = [...reasons]
  if (only === 'not_found' || only === 'not_queued') return 'not_found'
  if (only === 'queue_full' || only === 'capacity_exceeded' || only === 'verify_delivery' ||
      only === 'edit_unconfirmed' || only === 'edit_conflict' || only === 'schedule_failed') return only
  if (only === 'ended' || only === 'already_active' || only === 'already_paused') return 'no_change'
  return mixed
}

// A Host can return an error as data, or acknowledge an edit without including
// the resulting task. Confirm ambiguous responses before consuming a place.
async function setActive(ctx, task, patch, config) {
  const expected = {
    ...task, status: patch.active ? 'active' : 'paused',
    scheduledAt: patch.timing?.at ?? task.scheduledAt, updatedAt: undefined,
  }
  // Deadline checks carry only a version and time. Interactive changes
  // must also preserve the selected reservation's contents and destination.
  const confirmed = row => task.title === undefined
    ? row?.id === task.id && !row.code && !row.lastDelivery && !row.executionActive &&
      row.status === expected.status && row.scheduledAt === expected.scheduledAt
    : matchesReservation(row, expected)
  const schedule = queueSchedule(ctx)
  try {
    const result = await schedule.edit(editRequest(task, patch))
    if (result?.code) return result.code
    if (confirmed(result)) {
      if (task.dispatchHeld && !patch.active && config) rememberPauseEdit(config, task, result)
      return null
    }
  } catch {
    // The edit could have committed before the connection closed.
  }
  try {
    const stored = await schedule.view({ id: task.id })
    if (confirmed(stored)) return null
    if (matchesReservation(stored, task)) return 'edit_failed'
  } catch {
    // Do not repeat the write or assume the original seat stayed free.
  }
  return 'edit_unconfirmed'
}

/**
 * Pause queued tasks.
 *
 * A paused task stops being delivered but keeps its schedule entry, so it stays
 * visible and editable on the Host task page. Its instant stops counting as a
 * claim, which is what lets a later batch use that seat.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {ReadonlyArray<unknown>} ids - Schedule ids to pause.
 * @returns {Promise<{changed: string[], skipped: Array<{id: unknown, reason: string}>}>} Per-id outcome.
 */
async function pauseTasks(ctx, config, ids) {
  const { ready, skipped } = await selectForTransition(ctx, config, ids, false)
  const changed = []
  for (const task of ready) {
    try {
      const reason = await setActive(ctx, task, { active: false }, config)
      if (reason !== null) {
        skipped.push({ id: task.id, reason })
        continue
      }
      changed.push(task.id)
    } catch (error) {
      skipped.push({ id: task.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  if (changed.length === 0) {
    return { code: skipCode(skipped, 'nothing_changed'), changed, skipped }
  }
  return { changed, skipped }
}

/**
 * Resume paused tasks, moving any whose seat was taken while they slept.
 *
 * A paused task holds no claim, so another batch may have taken its instant. Every
 * resumed task whose seat is still usable keeps it; the rest move to the earliest
 * free seat of the horizon and are re-armed in the same write, so a resume either
 * lands on a seat or reports `capacity_exceeded` without leaving a half-armed task.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {ReadonlyArray<unknown>} ids - Schedule ids to resume.
 * @returns {Promise<{changed: string[], skipped: Array<{id: unknown, reason: string}>,
 *   moved: Array<{id: string, from: string | null, to: string, toLocal: string}>}>} Per-id outcome and moved seats.
 */
async function resumeTasks(ctx, config, ids, restart = null) {
  const { ready, skipped } = await selectForTransition(ctx, config, ids, true)
  const changed = []
  const moved = []
  if (ready.length === 0) return { code: skipCode(skipped, 'nothing_changed'), changed, skipped, moved }
  if (!restart) await refreshPrices(ctx, config)
  if (!config.windows.length) {
    for (const { id } of ready) skipped.push({ id, reason: 'no_valley_window' })
    return { code: 'no_valley_window', changed, skipped, moved }
  }
  let active, claimed, reservations
  for (const [index, task] of ready.entries()) {
    if (restart && (!restart.isActive() || !samePause(task, restart.expected.get(task.id)))) continue
    if (!active) {
      try {
        const queued = await readQueue(ctx, config)
        claimed = claimedInstants(queued)
        reservations = new Map(queued.map(row => [row.id, row]))
        active = new Set(queued.filter(row => row.status === 'active').map(row => row.id))
      } catch {
        for (const row of ready.slice(index)) skipped.push({ id: row.id, reason: 'schedule_failed' })
        break
      }
    }
    if (active.has(task.id) || active.size >= config.maxQueued) {
      skipped.push({ id: task.id, reason: active.has(task.id) ? 'already_active' : 'queue_full' })
      continue
    }
    const listed = reservations.get(task.id)
    if (!matchesReservation(listed, task) || listed.updatedAt !== task.updatedAt) {
      skipped.push({ id: task.id, reason: 'edit_conflict' })
      continue
    }
    // A rejected Host edit must leave both the queue place and the exact seat
    // available to the next requested task. Resuming is not a new creation.
    const at = Date.parse(task.scheduledAt)
    if (restart && at <= Date.now() && (!coversStart(config, at, Date.now()) ||
        !await cleanDeliveryHistory(ctx, task.id))) continue
    const nowMs = Date.now()
    const plan = planResume({ ...config, nowMs, claimed, tasks: [task],
      ...(restart ? { keepFromMs: nowMs + 1, minLeadSeconds: Math.max(5, config.minLeadSeconds) } : {}),
    })
    if (plan.rejected.length) {
      skipped.push(...plan.rejected)
      continue
    }
    const [placed] = plan.placed
    if (restart) {
      if (!restart.isActive() || (!config.repairOnStart && placed)) continue
      if (at <= nowMs && (!placed || !coversStart(config, at, placed.at))) continue
    }
    const patch = { active: true }
    if (placed !== undefined) patch.timing = { kind: 'at', at: new Date(placed.at).toISOString() }
    try {
      const reason = await setActive(ctx, task, patch)
      if (reason !== null) {
        // Another caller may already have used the place or the edit
        // may have landed at a different time. Recount before continuing.
        active = null
        skipped.push({ id: task.id, reason })
        continue
      }
      active.add(task.id)
      claimed.push(placed?.at ?? plan.kept[0].at)
      changed.push(task.id)
      if (restart && placed && at <= nowMs) dispatchers.get(ctx)?.caughtUp(at, placed.at, nowMs)
      if (placed !== undefined) {
        moved.push({
          id: task.id,
          from: placed.previousAt === null ? null : new Date(placed.previousAt).toISOString(),
          to: new Date(placed.at).toISOString(),
          toLocal: formatLocal(placed.at, config.displayZone),
        })
      }
    } catch (error) {
      skipped.push({ id: task.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  if (changed.length === 0) {
    return { code: skipCode(skipped, 'nothing_changed'), changed, skipped, moved }
  }
  return { changed, skipped, moved }
}

// Some hosts return live objects. Keep the original identity and version
// separate so a concurrent update cannot mutate our comparison baseline.
function pinSnapshot(task) {
  return { ...task, target: { ...task.target, create: { ...task.target?.create } } }
}

function matchesReservation(task, expected) {
  if (!expected || !task || task.code || task.lastDelivery || task.executionActive || task.id !== expected.id ||
      (expected.kind !== undefined && task.kind !== expected.kind) ||
      task.title !== expected.title || task.status !== expected.status ||
      task.scheduledAt !== expected.scheduledAt || task.prompt !== expected.prompt ||
      task.target?.kind !== expected.target?.kind || task.target?.sessionId !== expected.target?.sessionId ||
      task.target?.create?.cwd !== expected.target?.create?.cwd ||
      task.target?.create?.workspaceId !== expected.target?.create?.workspaceId ||
      task.target?.create?.agentPreset !== expected.target?.create?.agentPreset ||
      (expected.updatedAt !== undefined && task.updatedAt !== expected.updatedAt)) return false
  return true
}

async function matchingReservation(ctx, expected) {
  const task = await queueSchedule(ctx).view({ id: expected.id })
  return matchesReservation(task, expected) ? pinSnapshot(task) : null
}

// Only touch an existing session after the Host accepts the versioned edit.
// Stop on the first refusal. If both fields changed, only the first can need
// compensation. Never roll back over another edit or an observed delivery.
async function updateLivePin(ctx, saved, changes, originalTitle, notes) {
  const sessionId = saved.target.sessionId
  const apply = async change => {
    const result = await applyTaskPin(ctx, sessionId, { [change.key]: change.value })
    notes.push(...result.notes)
    if (result.uncertain) return null
    return change.key === 'model' ? result.appliedModel : result.appliedPermission
  }
  let applied
  for (const change of changes) {
    if (applied && !await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    const confirmed = await apply(change)
    if (confirmed === null) return 'identity_unconfirmed'
    if (confirmed) {
      applied = change
      continue
    }
    if (!await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    if (applied) {
      if (!applied.previous || !await apply({ key: applied.key, value: applied.previous })) return 'identity_unconfirmed'
      if (!await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    }
    const restored = await queueSchedule(ctx).edit(editRequest(saved, { title: originalTitle }))
    if (restored?.code || !await matchingReservation(ctx, {
      ...saved, title: originalTitle, updatedAt: restored?.updatedAt,
    })) return 'identity_unconfirmed'
    return 'pin_failed'
  }
  return await matchingReservation(ctx, saved) ? null : 'identity_unconfirmed'
}

// Content and session identity have different rollback semantics. Keep the
// original Host record, including its appointment and target, in a single edit.
async function updateTaskText(ctx, config, task, request) {
  if (request.model !== undefined || request.reasoningEffort !== undefined || request.permission !== undefined ||
      (request.prompt !== undefined && typeof request.prompt !== 'string') ||
      (request.title !== undefined && typeof request.title !== 'string')) {
    return { code: 'invalid_input', message: 'Edit task text and execution identity in separate requests.' }
  }
  const prompt = request.prompt === undefined ? (task.prompt ?? '') : request.prompt.trim()
  if (!prompt.trim()) return { code: 'invalid_input', message: 'A task needs non-empty instructions.' }
  const original = parsePin(task.title)
  const prefixes = ownershipPrefixes(config).sort((a, b) => b.length - a.length)
  const prefix = followupPrefix(task, config) ?? prefixes.find(value => task.title.startsWith(value))
  let title = task.title
  if (request.title !== undefined) {
    const name = request.title.trim()
    // Do not copy an identity tag supplied as editable text into the Host title.
    if (name && prefix.length + name.length + pinTag(original).length > MAX_TITLE_LENGTH) {
      return { code: 'title_too_long' }
    }
    title = taskTitle(prefix, name, prompt, original)
    const parsed = parsePin(title)
    if (!title.startsWith(prefix) || parsed.model !== original.model || parsed.permission !== original.permission ||
        parsed.reasoningEffort !== original.reasoningEffort || parsed.followup !== original.followup ||
        parsed.title !== parsePin(parsed.title).title ||
        title !== parsed.title + pinTag(original)) return { code: 'invalid_title' }
  }
  const patch = {}
  if (title !== task.title) patch.title = title
  if (prompt !== task.prompt) patch.prompt = prompt
  const outcome = { id: task.id, title: titleWithoutPrefix(parsePin(title).title, prefixes), scheduledAt: task.scheduledAt }
  if (!Object.keys(patch).length) return { ...outcome, changed: false }
  let writing = false
  try {
    if (!await matchingReservation(ctx, task)) return { code: 'edit_conflict' }
    writing = true
    const result = await queueSchedule(ctx).edit({ ...editRequest(task, patch), expectedUpdatedAt: task.updatedAt ?? null })
    if (result?.code) return { code: result.code === 'schedule_conflict' || result.code === 'edit_conflict'
      ? 'edit_conflict' : 'schedule_failed' }
    const saved = await matchingReservation(ctx, { ...task, ...patch, updatedAt: result?.updatedAt })
    if (!saved) return { code: 'edit_unconfirmed' }
    if (samePause(saved, result)) rememberPauseEdit(config, task, saved)
    return { ...outcome, changed: true, updatedAt: saved.updatedAt ?? null }
  } catch {
    return { code: writing ? 'edit_unconfirmed' : 'schedule_failed' }
  }
}

/**
 * Change the execution identity without moving the reservation. Fresh sessions
 * can be prepared before binding. Existing ones require a guarded write first.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {{id?: unknown, title?: string, prompt?: string, expectedUpdatedAt?: string | null, model?: unknown, reasoningEffort?: unknown, permission?: unknown}} request - `undefined` keeps a pin, `''` clears it.
 * @returns {Promise<object>} Outcome, or `{code, message}` describing the refusal.
 */
async function retaskPin(ctx, config, request) {
  const id = typeof request?.id === 'string' ? request.id.trim() : ''
  if (id === '') return { code: 'invalid_input', message: 'id must be a schedule id' }
  let task
  try {
    task = await queueSchedule(ctx).view({ id })
  } catch (error) {
    return { code: 'schedule_failed', message: error instanceof Error ? error.message : String(error) }
  }
  if (task?.code === 'schedule_not_found' || task?.id === undefined) {
    return { code: 'not_found', message: `no scheduled task ${id}` }
  }
  if (!ownsTask(task, config)) {
    return { code: 'not_queued', message: `${id} is not a valley-queue task` }
  }
  if (task.lastDelivery || (task.status !== 'active' && task.status !== 'paused')) {
    return { code: 'ended', message: 'this task already ran; what it ran as cannot change' }
  }

  if (task.id !== id || task.executionActive ||
      (request.expectedUpdatedAt !== undefined && request.expectedUpdatedAt !== (task.updatedAt ?? null))) {
    return { code: 'edit_conflict' }
  }
  if (task.kind === 'at' && needsDeliveryCheck(task, Date.now(), config)) return { code: 'verify_delivery' }
  task = pinSnapshot(task)
  if (request.title !== undefined || request.prompt !== undefined) {
    return updateTaskText(ctx, config, task, request)
  }
  // A follow-up shares the user's session. Re-pinning it would change
  // permissions or model settings for the whole conversation.
  if (followupPrefix(task, config)) return { code: 'followup_identity' }
  const current = parsePin(task.title)
  const text = titleWithoutPrefix(current.title, ownershipPrefixes(config))
  const notes = []

  let wantedModel = current.model
  let options
  const catalogForEdit = () => (options ??= panelRead(readModelCatalog(ctx, true), null))
  if (request?.model !== undefined) {
    if (request.model === '' || request.model === null) {
      wantedModel = null
    } else {
      const parsed = parseModelRef(request.model)
      if (parsed === null) {
        return { code: 'invalid_input', message: `model must be written "provider/model", got "${String(request.model)}"` }
      }
      wantedModel = modelLabel(parsed)
      const catalog = await catalogForEdit()
      if (catalog !== null && !catalog.models.some(entry => entry.label === wantedModel)) {
        return {
          code: 'unknown_model',
          message: `${wantedModel} is not a model this Host routes`,
          models: catalog.models.map(entry => entry.label),
        }
      }
    }
  }

  if (request.reasoningEffort != null && typeof request.reasoningEffort !== 'string') return { code: 'invalid_input' }
  const effort = request.reasoningEffort === undefined
    ? (wantedModel === current.model ? current.reasoningEffort : undefined)
    : request.reasoningEffort?.trim() || undefined
  if (effort) {
    const catalog = await catalogForEdit()
    if (!wantedModel && request.model === undefined) wantedModel = catalog?.defaultModel
    if (!wantedModel || !supportsEffort(catalog, wantedModel, effort)) return { code: 'unknown_effort' }
  }
  const modelChanged = wantedModel !== current.model || effort !== current.reasoningEffort

  let wantedPermission = current.permission
  if (request?.permission !== undefined) {
    wantedPermission = request.permission === '' || request.permission === null ? null : String(request.permission)
    if (wantedPermission !== null) {
      const presets = readPermissionCatalog(ctx)
      if (presets !== null && !presets.options.some(option => option.value === wantedPermission) && presets.defaultPreset !== wantedPermission) {
        return {
          code: 'unknown_permission',
          message: `${wantedPermission} is not a permission preset this Host offers`,
          permissions: presets.options.map(option => option.value),
        }
      }
    }
  }

  const sessionId = task.target?.kind !== 'new_once' && typeof task.target?.sessionId === 'string' &&
    task.target.sessionId !== '' ? task.target.sessionId : null
  const wanted = { model: wantedModel, permission: wantedPermission, ...(effort ? { reasoningEffort: effort } : {}) }
  if (!await matchesTaskPin(ctx, sessionId, {
    model: !modelChanged && wantedModel ? modelSelection(wantedModel, effort) : null,
    permission: wantedPermission === current.permission ? wantedPermission : null,
  })) return { code: 'identity_unconfirmed', id, sessionId, notes }
  if (!modelChanged && wantedPermission === current.permission) {
    try {
      if (!await matchingReservation(ctx, task)) return { code: 'edit_conflict' }
    } catch {
      return { code: 'schedule_failed' }
    }
    return { id, title: text, ...wanted, sessionId, changed: false, notes }
  }
  const title = taskTitle(config.titlePrefix, text, String(task.prompt ?? ''), wanted)
  if (!validPinTitle(title, config.titlePrefix, wanted)) return { code: 'invalid_title' }

  let target = null
  let preparedWorkspace
  let liveSession = sessionId
  const changes = []
  if ((wantedModel !== null || wantedPermission !== null) && liveSession === null) {
    // The task was never pinned, so it has no Session yet: give it one now, on
    // the same cwd and preset the Host would have used for it.
    const created = await prepareTaskSession(ctx, {
      cwd: typeof task.target?.create?.cwd === 'string' ? task.target.create.cwd : '',
      workspaceId: task.target?.create?.workspaceId,
      agentPreset: typeof task.target?.create?.agentPreset === 'string' ? task.target.create.agentPreset : '',
      model: modelSelection(wantedModel, effort),
      permission: wantedPermission,
    })
    const honoured = created.sessionId !== null
      && (wantedModel === null || created.appliedModel)
      && (wantedPermission === null || created.appliedPermission)
    if (!honoured) {
      await discardSessions(ctx, [created.sessionId])
      return { code: created.code ?? 'pin_failed', message: 'this Host did not apply the requested pin', notes: created.notes }
    }
    preparedWorkspace = { cwd: created.cwd || task.target?.create?.cwd, workspaceId: created.workspaceId }
    liveSession = created.sessionId
    target = { kind: 'session', sessionId: created.sessionId }
    notes.push(...created.notes)
  } else if (liveSession !== null) {
    const hostDefault = async () => {
      const catalog = await catalogForEdit()
      return modelSelection(catalog?.defaultModel, catalog?.defaultReasoningEffort)
    }
    if (modelChanged) {
      const value = wantedModel ? modelSelection(wantedModel, effort) : await hostDefault()
      if (!value) return { code: 'pin_failed', message: 'the default model is unavailable', notes }
      changes.push({ key: 'model', value, previous: modelSelection(current.model, current.reasoningEffort) })
    }
    if (wantedPermission !== current.permission) {
      const value = wantedPermission ?? readPermissionCatalog(ctx)?.defaultPreset
      if (!value) return { code: 'pin_failed', message: 'the default permission is unavailable', notes }
      changes.push({ key: 'permission', value, previous: current.permission })
    }
    // If changing both, apply a field with a known prior value first.
    if (changes.length === 2 && !changes[0].previous) {
      if (changes[1].previous) changes.reverse()
      else changes[0].previous = await hostDefault()
      if (!changes[0].previous) return { code: 'pin_failed', message: 'cannot restore the previous identity', notes }
    }
  }

  const patch = { title }
  if (target !== null) patch.target = target
  const uncertain = {
    code: 'identity_unconfirmed', id, sessionId: liveSession, notes,
    message: 'Check the task and its target session before retrying. The Host could not confirm the identity.',
  }
  let editing = false
  try {
    if (!await matchingReservation(ctx, task)) {
      if (target) await discardSessions(ctx, [target.sessionId])
      return { code: 'edit_conflict', message: 'the task changed during the identity edit', notes }
    }
    editing = true
    const result = await queueSchedule(ctx).edit(editRequest(task, patch))
    if (result?.code) {
      if (target) await discardSessions(ctx, [target.sessionId])
      const conflict = result.code === 'edit_conflict' || result.code === 'schedule_conflict'
      return { code: conflict ? 'edit_conflict' : 'schedule_failed', message: result.code, notes }
    }
    const saved = await matchingReservation(ctx, { ...task, ...patch, updatedAt: result?.updatedAt })
    if (!saved) return uncertain
    if (target) preparedSessions(ctx).set(id, { sessionId: target.sessionId, ...preparedWorkspace })
    else {
      const error = await updateLivePin(ctx, saved, changes, task.title, notes)
      if (error === 'identity_unconfirmed') return uncertain
      if (error) return { code: error, message: 'the Host refused the identity change', notes }
    }
    if (samePause(saved, result)) rememberPauseEdit(config, task, saved)
  } catch (error) {
    notes.push(error instanceof Error ? error.message : String(error))
    if (target) await discardSessions(ctx, [target.sessionId])
    if (editing) return uncertain
    return { code: 'schedule_failed', message: 'could not check the reservation', notes }
  }
  return { id, title: text, ...wanted, sessionId: liveSession, changed: true, notes }
}

// An edit changes updatedAt even when a reservation was continuously paused
// across its deadline. Carry that evidence only to the exact confirmed revision.
// A dispatcher hold also proves the Host was waiting for a free execution slot.
const editedPauses = new WeakMap()
function rememberPauseEdit(config, previous, saved) {
  const { id, updatedAt, scheduledAt } = saved
  const at = Date.parse(scheduledAt)
  if (previous.id !== id || previous.scheduledAt !== scheduledAt || !samePause(saved, saved) ||
      !updatedAt || !Number.isFinite(at) || !(Date.parse(updatedAt) >= at)) return
  const known = editedPauses.get(config) ?? new Map()
  if (!previous.dispatchHeld && !(previous.status === 'paused' && Date.parse(previous.updatedAt) < at) &&
      !samePause(previous, known.get(id))) return
  known.set(id, { id, updatedAt, scheduledAt })
  editedPauses.set(config, known)
}

// A receipt can be lost after dispatch. Only the user can check the actual
// sessions, and only an unarmed one-shot can be put back after that check.
function needsDeliveryCheck(task, now, config) {
  if (task.dispatchHeld || task.lastDelivery || task.executionActive) return false
  if (task.status === 'ended') return true
  const at = Date.parse(task.scheduledAt)
  if (task.status === 'paused') return at <= now && !(Date.parse(task.updatedAt) < at) &&
    !samePause(task, editedPauses.get(config)?.get(task.id))
  return task.status === 'active' && at <= now
}

function canRequeue(task, now, config) {
  return task.kind === 'at' && typeof task.updatedAt === 'string' && task.updatedAt.length > 0 &&
    (task.status === 'paused' || task.status === 'ended') && Date.parse(task.scheduledAt) <= now &&
    needsDeliveryCheck(task, now, config)
}

async function cleanDeliveryHistory(ctx, id) {
  try {
    const page = await ctx.schedule.history({ id, limit: 1 })
    return page?.id === id && !page.code && Array.isArray(page.records) && page.records.length === 0 &&
      page.earlierRecordsUnavailable === false && page.earlierRecordsPruned === false && !page.nextBefore
  } catch {
    return false
  }
}

// A manual timing change never calls run(), cancels or creates a second
// schedule. Check the stored record even if the edit response was lost.
async function replaceTiming(ctx, config, task, at) {
  const to = new Date(at).toISOString()
  const patch = { active: true, timing: { kind: 'at', at: to } }
  try {
    const result = await queueSchedule(ctx).edit(editRequest(task, patch))
    if (result?.code) return { code: result.code === 'schedule_conflict' ? 'edit_conflict' : 'schedule_failed' }
  } catch {
    // The Host may already have committed. Read back once, never retry.
  }
  try {
    const stored = await matchingReservation(ctx, { ...task, updatedAt: undefined, status: 'active', scheduledAt: to })
    if (stored?.kind === 'at' && stored.updatedAt && stored.updatedAt !== task.updatedAt) {
      return { id: task.id, from: task.scheduledAt, to, toLocal: formatLocal(at, config.displayZone) }
    }
  } catch {
    // A failed read cannot establish whether the write landed.
  }
  return { code: 'edit_unconfirmed' }
}

// The Host serializes timed deliveries and versioned schedule edits. Moving
// one pending "at" rule consumes the old appointment, unlike schedule.run().
const ADVANCE_DELAY_MS = 10_000
const ADVANCE_QUOTE_MS = 60_000
const advanceQuotes = new WeakMap()

function canAdvance(task, now) {
  return task.kind === 'at' && task.status === 'active' && !task.lastDelivery && !task.executionActive &&
    typeof task.updatedAt === 'string' && task.updatedAt.length > 0 &&
    (!task.deliveryFloorEndsAt || Date.parse(task.deliveryFloorEndsAt) <= now) &&
    Date.parse(task.scheduledAt) - now > 30_000
}

function advancePrice(config, at) {
  if (config.peakSource !== 'costMeter') return 'unknown'
  if (!valleyState(at, config.windows, config.timeZone)) return 'peak'
  const through = at + config.minWindowRemainingSeconds * 1000
  const end = continuousValleyEnd(at, through, config.windows, config.timeZone)
  return end !== null && end < through ? 'closing' : 'valley'
}

function checkAdvance(config, others, now, budget) {
  const at = now + ADVANCE_DELAY_MS
  const claimed = claimedInstants(others)
  const stagger = Math.max(1000, Math.round(config.staggerSeconds * 1000))
  if (claimed.some(time => Math.abs(time - at) < stagger)) return { code: 'start_collision' }
  const span = valleyState(at, config.windows, config.timeZone)
  if (span && config.maxPerWindow > 0 &&
      claimed.filter(time => span.start <= time && time < span.end).length >= config.maxPerWindow) {
    return { code: 'capacity_exceeded' }
  }
  if (budget && startOfLocalDay(at, config.timeZone) !== startOfLocalDay(now, config.timeZone)) {
    return { code: 'budget_day_change' }
  }
  return {
    at, price: advancePrice(config, at), pricing: pricingKey(config),
    limit: budget?.dailyBudgetUsd ?? 0, remaining: budget?.remainingUsd ?? null,
    // An identical balance tomorrow does not carry today's confirmation.
    budgetDay: budgetDays.get(budget),
  }
}

// Keep only the latest pending confirmation per plugin instance. A restart,
// another preview, an expired quote or any attempt to use it invalidates it.
function quoteAdvance(config, task, state, now) {
  const key = globalThis.crypto.randomUUID()
  const quote = {
    id: task.id, key, version: task.updatedAt, from: task.scheduledAt, issued: now,
    price: state.price, pricing: state.pricing, limit: state.limit, remaining: state.remaining,
    budgetDay: state.budgetDay,
  }
  advanceQuotes.set(config, quote)
  return {
    id: task.id, quote: key, price: state.price, remainingUsd: state.remaining,
    dailyBudgetUsd: state.limit, delaySeconds: ADVANCE_DELAY_MS / 1000,
    fromLocal: formatLocal(Date.parse(task.scheduledAt), config.displayZone),
  }
}

// Exceptional starts require a fresh, explicit choice in the panel. They
// consume queue capacity and budget, but no new daily creation allowance.
async function rescheduleOne(ctx, config, request) {
  const { id, expectedUpdatedAt, action } = request ?? {}
  const advance = action === 'preview_advance' || action === 'advance'
  if (typeof id !== 'string' || !id.trim() || typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt ||
      (!advance && (action !== 'requeue' || request.confirmedUndelivered !== true))) return { code: 'confirmation_required' }
  let quote
  if (action === 'advance') {
    quote = advanceQuotes.get(config)
    if (!quote || quote.id !== id || quote.key !== request.quote || quote.version !== expectedUpdatedAt ||
        request.confirmedPrice !== true) return { code: 'confirmation_required' }
    advanceQuotes.delete(config)
  }
  const eligible = advance ? canAdvance : canRequeue
  const original = await queueSchedule(ctx).view({ id })
  if (original?.id !== id || original.code || !ownsTask(original, config)) return { code: 'not_found' }
  if (original.updatedAt !== expectedUpdatedAt || !eligible(original, Date.now(), config)) return { code: 'edit_conflict' }
  const task = pinSnapshot(original)
  if (!await cleanDeliveryHistory(ctx, id)) return { code: 'history_uncertain' }
  const budget = effectiveBudget(config).dailyBudgetUsd > 0
    ? await readBudget(ctx, config, await readQueue(ctx, config)) : null
  await refreshConfig(ctx, config, config)
  const queued = await readQueue(ctx, config)
  const listed = queued.find(entry => entry.id === id)
  if (!listed || listed.updatedAt !== expectedUpdatedAt || listed.status !== task.status ||
      listed.lastDelivery || listed.executionActive) return { code: 'edit_conflict' }
  // Passive session probes can take seconds. Finish them before the final
  // reservation read and clock sample that govern the quote and new start.
  const full = advance && await dispatchers.get(ctx)?.full(queued)
  const current = await matchingReservation(ctx, task)
  const now = Date.now()
  if (!current || !eligible(current, now, config)) return { code: 'edit_conflict' }
  const others = queued.filter(entry => entry.id !== id)
  if (budgetSnapshotChanged(config, budget)) return { code: 'budget_unavailable' }
  const refusal = admissionRefusal({
    config: { ...config, ...effectiveBudget(config), maxTasksPerDay: 0 },
    tasks: others, batchSize: 1, nowMs: now, budget,
  })
  if (refusal) return { code: refusal.code }
  if (advance) {
    if (full) return { code: 'dispatch_full' }
    const state = checkAdvance(config, others, now, budget)
    if (state.code) return state
    if (action === 'preview_advance') return quoteAdvance(config, current, state, now)
    if (now < quote.issued || now - quote.issued >= ADVANCE_QUOTE_MS ||
        quote.from !== current.scheduledAt || quote.price !== state.price || quote.pricing !== state.pricing ||
        quote.limit !== state.limit || quote.remaining !== state.remaining ||
        quote.budgetDay !== state.budgetDay) return { code: 'quote_changed' }
    const result = await replaceTiming(ctx, config, current, state.at)
    if (!result.code) {
      if (!earlyStarts.has(config)) earlyStarts.set(config, new Map())
      earlyStarts.get(config).set(id, state.at)
    }
    return result
  }
  if (!config.windows.length) return { code: 'no_valley_window' }
  const [slot] = planAroundClaims({
    ...config, count: 1, nowMs: now, minLeadSeconds: Math.max(5, config.minLeadSeconds), claimed: claimedInstants(others),
  }).slots
  if (!slot) return { code: 'capacity_exceeded' }
  return replaceTiming(ctx, config, current, slot.at)
}

// Keep the most recent price change separate from routine/manual repairs.
// Only times and ids are needed. Row titles come from the current queue.
function notePriceChange(config, tasks, report, now, paused = new Set()) {
  const changes = (report?.moved ?? []).map(({ id, fromLocal, toLocal }) => ({ id, fromLocal, toLocal }))
  const considered = new Set(changes.map(entry => entry.id))
  const rejected = new Set((report?.rejected ?? []).map(entry => entry.id))
  for (const task of tasks) {
    if (task.status !== 'active' || task.lastDelivery || task.executionActive || considered.has(task.id)) continue
    const at = Date.parse(task.scheduledAt)
    if (at <= now) continue
    if (paused.has(task.id) || rejected.has(task.id) || !config.windows.length || !valleyState(at, config.windows, config.timeZone)) {
      changes.push({ id: task.id, fromLocal: formatLocal(at, config.displayZone), toLocal: null,
        ...(paused.has(task.id) ? { paused: true } : {}) })
    }
  }
  config.lastPriceChange = changes.length ? { atLocal: formatLocal(now, config.displayZone), changes } : null
}

/**
 * Record the last repair that actually changed something, so the panel can tell
 * the user what happened while they were away. A run that moved nothing is not
 * worth a line, and saying "repaired" when nothing moved would be a lie.
 * @param {ReturnType<typeof resolveConfig>} config - Live configuration.
 * @param {{moved: unknown[], rejected: unknown[]}} report - Outcome of a repair.
 */
function noteRepair(config, report) {
  if (report.moved.length === 0 && report.rejected.length === 0) return
  config.lastRepair = {
    at: new Date().toISOString(),
    atLocal: formatLocal(Date.now(), config.displayZone),
    moved: report.moved.length,
    rejected: report.rejected.length,
  }
}

/**
 * Give armed tasks back a seat they can actually run in.
 *
 * Re-seat future conflicts and price changes at or after the original
 * instant. A past-due item without a receipt may already have run, so the
 * bulk sweep must leave it for verification in the panel.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Live configuration.
 * @param {{ids?: string[], queued?: object[], nowMs?: number, now?: Function, closingEnd?: number|null, isActive?: Function}} [options]
 * @returns {Promise<{kept: string[], moved: object[], rejected: object[]}>} Repair report.
 */
async function repairSeats(ctx, config, options = {}) {
  const queued = options.queued ?? await readQueue(ctx, config)
  const wanted = Array.isArray(options.ids) && options.ids.length > 0 ? new Set(options.ids) : null
  const nowMs = options.nowMs ?? Date.now()
  const closingEnd = options.closingEnd ?? null
  const kept = []
  const moved = []
  const rejected = []
  const candidates = queued.filter(task => {
    if (task.dispatchHeld && Date.parse(task.scheduledAt) <= nowMs) return false
    if (task.status !== 'active' || task.lastDelivery || task.executionActive ||
        (task.kind && task.kind !== 'at') || (wanted && !wanted.has(task.id))) return false
    const at = Date.parse(task.scheduledAt)
    if (closingEnd !== null && (at > closingEnd || (nowMs < closingEnd &&
        at <= closingEnd - config.minWindowRemainingSeconds * 1000))) return false
    if (!(at > nowMs)) {
      rejected.push({ id: task.id, reason: 'verify_delivery' })
      return false
    }
    // Do not race a Host timer in the final ten seconds. This also preserves
    // an explicitly confirmed early appointment across restart, even at peak.
    if (at - nowMs <= ADVANCE_DELAY_MS) {
      kept.push(task.id)
      return false
    }
    return true
  }).map(pinSnapshot)
  if (candidates.length === 0) return { kept, moved, rejected }
  const candidateIds = new Set(candidates.map(task => task.id))
  // Seats held by tasks outside the repair set are not ours to move.
  const claimed = claimedInstants(queued.filter(task => task.status === 'active' && !candidateIds.has(task.id)))
  const plan = planResume({
    nowMs,
    windows: config.windows,
    timeZone: config.timeZone,
    staggerSeconds: config.staggerSeconds,
    minLeadSeconds: closingEnd === null ? config.minLeadSeconds
      : Math.max(config.minLeadSeconds, (closingEnd - nowMs) / 1000),
    minWindowRemainingSeconds: config.minWindowRemainingSeconds,
    maxPerWindow: config.maxPerWindow,
    claimed,
    tasks: candidates,
    reserveExisting: true,
    // A valid seat already due soon need not meet the lead for new tasks.
    // The wind-down margin still applies when a price change shortens a window.
    keepFromMs: Math.max(nowMs + 1000, closingEnd ?? nowMs),
  })
  for (const entry of plan.kept) kept.push(entry.id)
  for (const entry of plan.rejected) rejected.push({ id: entry.id, reason: entry.reason })
  for (const placed of plan.placed) {
    if (options.isActive && !options.isActive()) break
    const task = candidates.find(candidate => candidate.id === placed.id)
    if (task === undefined) continue
    try {
      // A scheduled task can fire or be paused between the poll and this edit.
      // Re-read automatic moves, then retain the Host's optimistic version check.
      let current = task
      if (options.queued && typeof ctx.schedule.view === 'function') {
        current = await queueSchedule(ctx).view({ id: task.id })
        if (options.isActive && !options.isActive()) break
        if (current?.id !== task.id || current.status !== 'active' || current.lastDelivery || current.executionActive ||
            !ownsTask(current, config) || current.scheduledAt !== task.scheduledAt ||
            (task.updatedAt && current.updatedAt !== task.updatedAt)) {
          rejected.push({ id: placed.id, reason: 'task_changed' })
          continue
        }
      }
      const until = Date.parse(current.scheduledAt) - (options.now?.() ?? options.nowMs ?? Date.now())
      if (until <= ADVANCE_DELAY_MS) {
        if (until <= 0) rejected.push({ id: placed.id, reason: 'verify_delivery' })
        else kept.push(placed.id)
        continue
      }
      const patch = { active: true, timing: { kind: 'at', at: new Date(placed.at).toISOString() } }
      const result = await queueSchedule(ctx).edit(editRequest(current, patch))
      if (result?.code !== undefined) {
        rejected.push({ id: placed.id, reason: result.code })
        continue
      }
      const saved = result?.id === current.id && result.status === 'active' && result.scheduledAt === patch.timing.at
        ? result : await queueSchedule(ctx).view({ id: current.id })
      if (saved?.id !== current.id || saved.status !== 'active' || saved.scheduledAt !== patch.timing.at) {
        rejected.push({ id: placed.id, reason: 'edit_unconfirmed' })
        continue
      }
      moved.push({
        id: placed.id,
        title: task.title,
        from: placed.previousAt === null ? null : new Date(placed.previousAt).toISOString(),
        fromLocal: placed.previousAt === null ? null : formatLocal(placed.previousAt, config.displayZone),
        to: new Date(placed.at).toISOString(),
        toLocal: formatLocal(placed.at, config.displayZone),
      })
    } catch (error) {
      rejected.push({ id: placed.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { kept, moved, rejected }
}

// A Host acknowledgement also determines which rows the caller may roll
// back. Read sparse receipts by ID, but never adopt an existing reservation
// or a different destination. Null means a write could have committed.
async function createReservation(ctx, priorIds, request, ...args) {
  const schedule = queueSchedule(ctx)
  // The Host can normalize its input in place. Keep our comparison independent.
  const receipt = await schedule.create(structuredClone(request), ...args)
  if (receipt?.code) return receipt
  const id = receipt?.id
  if (typeof id !== 'string' || !id.trim() || priorIds.has(id)) return null
  let entry = receipt
  if (!entry.target || !entry.title || !entry.scheduledAt || !entry.status) {
    try {
      entry = await schedule.view({ id })
    } catch {
      return null
    }
  }
  if (entry?.id !== id || entry.code || entry.status !== 'active' || entry.executionActive || entry.lastDelivery ||
      (entry.kind !== undefined && entry.kind !== 'at') || entry.title !== request.title.trim() ||
      (entry.prompt !== undefined && entry.prompt !== request.prompt) ||
      Date.parse(entry.scheduledAt) !== Date.parse(request.timing.at)) return null
  const { target } = request
  if (target.kind === 'session') {
    if (entry.target?.kind !== 'session' || entry.target.sessionId !== target.sessionId) return null
  } else {
    if (!['new', 'new_once'].includes(entry.target?.kind)) return null
    for (const key of ['cwd', 'workspaceId', 'agentPreset']) {
      if (target.create?.[key] !== entry.target.create?.[key]) return null
    }
  }
  return entry
}

// Only correlate a failed write with the change in the complete Host list.
// A candidate is evidence to check, never permission to adopt or delete it.
async function uncertainCreation(ctx, config, priorIds, taskNumber, ambiguous) {
  try {
    const current = await readQueue(ctx, config)
    const additions = current.filter(row => !priorIds.has(row.id))
    if (!additions.length && !ambiguous) return null
    return { taskNumber, candidateIds: additions.map(row => row.id) }
  } catch {
    // Without a trustworthy readback neither absence nor ownership is proven.
    return { taskNumber, candidateIds: [] }
  }
}

// A different task's acknowledgement is never proof of deletion. Older
// Hosts may omit the ID, in which case check that exact record again.
async function confirmedDeletion(ctx, task) {
  const { id } = task
  const removal = { id, action: 'delete', expectedUpdatedAt: task.updatedAt ?? null }
  const result = await queueSchedule(ctx).edit(removal, task)
  if (result?.deleted !== true || result.code !== undefined) return result?.code ?? 'not_deleted'
  if (result.id === id) return null
  if (result.id === undefined) {
    const current = await queueSchedule(ctx).view({ id })
    if (current?.code === 'schedule_not_found' && current.id === id) return null
  }
  return 'not_deleted'
}

async function rollbackCreation(ctx, original) {
  // Only accept the creation version or its own confirmed dispatch pause.
  // Readback still has to match the original contents and that exact revision.
  if (!original || original.status !== 'active' || original.lastDelivery || original.executionActive) return false
  const updatedAt = dispatchers.get(ctx)?.rollbackVersion(original) ?? original.updatedAt
  const current = await matchingReservation(ctx, { ...original, updatedAt })
  if (!current || current.updatedAt !== updatedAt) return false
  return await confirmedDeletion(ctx, current) === null
}

/**
 * Register the valley-queue tools.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context with `tools` and `schedule`.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 */
function registerTools(ctx, config) {
  const writeTool = definition => defineTool({
    ...definition,
    execute: (...args) => serializeWrite(ctx, () => definition.execute(...args)),
  })

  const windowTool = defineTool({
    name: 'valley_window',
    description: 'Report the configured model off-peak price ("valley") windows: whether the current instant is inside one, when it ends, when the next one starts, and how many staggered tasks each window can still take. Read-only.',
    parameters: {},
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute() {
      await refreshPrices(ctx, config)
      // The reported capacity has to match what the next enqueue can actually
      // book, so the armed tasks claim their instants first. The same list feeds
      // the budget estimate, which averages what those delivered tasks cost.
      const ours = await readQueue(ctx, config)
      const budget = await readBudget(ctx, config, ours)
      return {
        ...windowInfo(config, Date.now(), claimedInstants(ours)), budget,
      }
    },
  })
  ctx.tools.register(windowTool)

  const optionsTool = defineTool({
    name: 'valley_options',
    description: [
      'List the available models, their reasoning efforts and the permission presets a queued task can use.',
      'Read-only. Call this before asking the user which model or permission a queued task should use, so the question names options that actually exist.',
    ].join(' '),
    parameters: {},
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute() {
      const models = await readModelCatalog(ctx)
      const permissions = readPermissionCatalog(ctx)
      return {
        // `null` rather than an empty list: it means this Host cannot enumerate
        // the setting at all, which is not the same as "there are none".
        models: models === null ? null : models.models.map(entry => ({
          value: entry.label,
          name: entry.name,
          provider: entry.provider,
          // The provider's own display name, so a client can head a block of
          // models with it instead of printing the route id twice.
          providerName: entry.providerName,
          model: entry.model,
          efforts: entry.efforts,
          defaultEffort: entry.defaultEffort,
        })),
        defaultModel: models?.defaultModel ?? null,
        defaultReasoningEffort: models?.defaultReasoningEffort ?? null,
        configuredModel: config.defaultModel !== '' ? config.defaultModel : null,
        configuredReasoningEffort: config.defaultReasoningEffort || null,
        permissions: permissions === null ? null : permissions.options,
        defaultPermission: permissions === null
          ? null
          : (config.defaultPermission !== '' ? config.defaultPermission : permissions.defaultPreset),
        configuredPermission: config.defaultPermission !== '' ? config.defaultPermission : null,
      }
    },
  })
  ctx.tools.register(optionsTool)

  const enqueueTool = writeTool({
    name: 'valley_enqueue',
    description: [
      'Queue tasks so they run automatically inside the next model off-peak price window.',
      'Each task becomes one durable Host scheduled task that creates a fresh Session at its own staggered instant.',
      `Submit at most ${config.maxTasks} tasks per call. Queue, daily or budget checks reject the entire batch. An enabled budget requires a readable daily total.`,
      'When only some tasks fit, report scheduled and unscheduled counts and their 1-based taskNumber values. Never resubmit successful or unconfirmed entries. Check unconfirmed task numbers, candidateIds and rollbackFailed IDs in the Host schedule before any retry.',
      'A task can pin its model (provider/model), supported reasoningEffort and permission preset. Ask the user before changing its execution settings.',
      'Only call this when the user explicitly asks to schedule or queue work for the cheap window.',
    ].join(' '),
    required: ['tasks'],
    parameters: {
      tasks: {
        type: 'array',
        description: 'Tasks to queue, one fresh Session each. Order is preserved; later tasks start `staggerSeconds` after earlier ones.',
        items: {
          type: 'object', additionalProperties: false, required: ['prompt'],
          properties: {
            prompt: {
              type: 'string',
              description: 'Complete instruction delivered to the new Session. Write it as a self-contained task, since the new Session does not see this conversation.',
            },
            title: {
              type: 'string',
              description: 'Optional short task name. Defaults to the first line of `prompt`.',
            },
            cwd: {
              type: 'string',
              description: 'Optional project directory for the new Session. Defaults to the configured directory, then the current Session directory.',
            },
            workspaceId: {
              type: 'string',
              description: 'An existing workspace id for this task. Include its main directory as cwd. Use the id when workspaces share that directory.',
            },
            agentPreset: {
              type: 'string',
              description: 'Optional agent preset for the new Session. Defaults to the configured preset, then the calling Agent preset.',
            },
            model: {
              type: 'string',
              description: 'Optional model for the new Session, written "provider/model" (the form `valley_options` reports). Defaults to the configured default, then whatever the Host resolves. Pinning a model makes the queue create the Session up front, so the task no longer survives a Host restart as cleanly as an unpinned one.',
            },
            reasoningEffort: {
              type: 'string',
              description: 'Optional reasoning effort id advertised for this model by valley_options. An empty string uses the model default.',
            },
            permission: {
              type: 'string',
              description: 'Optional permission preset for the new Session, from `valley_options`. Defaults to the configured default. Without a pin the Session runs under the Host default preset.',
            },
          },
        },
      },
      cwd: {
        type: 'string',
        description: 'Optional directory for every task in this batch, used when a task names none. The panel passes it because an HTTP caller has no Session whose directory could be inherited.',
      },
      workspaceId: {
        type: 'string',
        description: 'Existing workspace for the batch. Include its main directory in cwd.',
      },
      agentPreset: {
        type: 'string',
        description: 'Optional agent preset for every task in this batch, used when a task names none. The panel passes it because an HTTP caller has no Agent whose preset could be inherited.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const tasks = Array.isArray(args.tasks) ? args.tasks : []
      if (tasks.length === 0) return { code: 'invalid_input', message: 'tasks must contain at least one task' }
      if (tasks.length > config.maxTasks) {
        const limits = batchLimits(tasks.length, config.maxTasks)
        return {
          code: 'invalid_input', ...limits,
          message: `At most ${config.maxTasks} tasks per call. Submit these tasks in ${limits.requiredBatches} batches. No tasks were queued.`,
        }
      }

      const prepared = []
      // A concurrent defaults edit takes effect on the next batch, even if
      // model catalogue lookups suspend this one between two tasks.
      const modelDefaults = {
        defaultModel: config.defaultModel,
        defaultReasoningEffort: config.defaultReasoningEffort,
      }
      let catalog
      const choices = () => (catalog ??= panelRead(readModelCatalog(ctx, true), null))
      for (const [index, task] of tasks.entries()) {
        const prompt = typeof task?.prompt === 'string' ? task.prompt.trim() : ''
        if (prompt === '') return { code: 'invalid_input', message: `tasks[${index}].prompt must be a non-empty string` }
        if (task.workspaceId !== undefined && (typeof task.workspaceId !== 'string' || !task.workspaceId.trim() ||
            typeof task.cwd !== 'string' || !task.cwd.trim())) return { code: 'workspace_changed', taskNumber: index + 1 }
        const selection = await taskModel(task, modelDefaults, choices)
        if (selection.code) return { ...selection, taskNumber: index + 1 }
        const { model } = selection
        const permission = (typeof task?.permission === 'string' && task.permission.trim() !== '')
          ? task.permission.trim()
          : (config.defaultPermission !== '' ? config.defaultPermission : null)
        const pin = { model: modelLabel(model), reasoningEffort: model?.reasoningEffort, permission }
        const title = taskTitle(config.titlePrefix, task?.title, prompt, pin)
        if (!validPinTitle(title, config.titlePrefix, pin)) return { code: 'invalid_title', taskNumber: index + 1 }
        prepared.push({
          prompt,
          title,
          cwd: typeof task?.cwd === 'string' ? task.cwd.trim() : '',
          workspaceId: task.workspaceId,
          agentPreset: typeof task?.agentPreset === 'string' ? task.agentPreset.trim() : '',
          model,
          permission,
        })
      }

      const pricingChanged = () => ({
        code: 'pricing_changed', ...batchOutcome(prepared, [], 'pricing_changed'),
      })
      const cancelled = () => ({
        code: 'schedule_failed', message: 'The batch was cancelled before scheduling.',
        ...batchOutcome(prepared, [], 'not_attempted'),
      })
      if (exec?.signal?.aborted) return cancelled()
      await refreshPrices(ctx, config)
      if (args.expectedPricing !== undefined && args.expectedPricing !== pricingKey(config)) return pricingChanged()
      // A price schedule that marks every hour as peak leaves nothing to plan
      // in: say so instead of arming a task in a window that does not exist.
      const noWindow = () => ({
        code: 'no_valley_window', message: NO_VALLEY_MESSAGE,
        ...batchOutcome(prepared, [], 'no_valley_window'),
      })
      if (!config.windows.length) return noWindow()
      // A permission preset that this Host does not offer would only fail later,
      // when the Session is pinned — and by then the user has stopped looking.
      // The queue checks it while the batch is still a request.
      const wantedPermissions = [...new Set(prepared.map(task => task.permission).filter(value => value !== null))]
      if (wantedPermissions.length > 0) {
        const presets = readPermissionCatalog(ctx)
        // The catalog reader answers with `{defaultPreset, options}`, not a bare
        // list, and `null` when this Host has no preset service at all — in which
        // case there is nothing to validate against.
        const known = presets === null ? null : presets.options.map(preset => preset.value)
        if (known !== null) {
          const unknown = wantedPermissions.filter(value => !known.includes(value))
          if (unknown.length > 0) {
            return {
              code: 'unknown_permission',
              message: `this Host has no permission preset named ${unknown.map(value => `"${value}"`).join(', ')}`,
              unknown,
              known,
            }
          }
        }
      }
      // Admission before setup avoids opening sessions for a rejected batch.
      // Admission after setup uses the same rules, but only for the prefix
      // whose workspace and session choices have actually been prepared.
      const offer = (queued, budget, count) => {
        if (args.expectedPricing !== undefined && args.expectedPricing !== pricingKey(config)) return pricingChanged()
        if (!config.windows.length) return noWindow()
        const now = Date.now()
        const refusal = checkAdmission(config, queued, prepared.length, now, budget)
        if (refusal) return { ...refusal, ...batchOutcome(prepared, [], refusal.code) }
        const plan = planAroundClaims({ ...config, nowMs: now, count, claimed: claimedInstants(queued) })
        if (plan.slots.length) return { plan, now, budget }
        return {
          code: 'capacity_exceeded',
          message: 'No task fits in the planning horizon. Free a seat or retry later.',
          ...batchOutcome(prepared, [], 'capacity_exceeded'),
          windows: plan.windows.map(window => ({
            startLocal: formatLocal(window.start, config.displayZone),
            endsAtLocal: formatLocal(window.end, config.displayZone),
            capacity: window.capacity,
          })),
        }
      }
      const priorIds = new Set()
      const unavailable = () => ({
        code: 'schedule_failed', message: 'The Host schedule could not be verified. No reservation was attempted.',
        ...batchOutcome(prepared, [], 'not_attempted'),
      })
      let queued
      try {
        queued = await readQueue(ctx, config, { ids: priorIds })
      } catch {
        return unavailable()
      }
      const initial = await readBudget(ctx, config, queued)
      let admission = offer(queued, initial, prepared.length)
      if (admission.code) return admission
      const accepted = prepared.slice(0, admission.plan.slots.length)

      // A specific task can override its batch. Only consult plugin defaults
      // when neither specifies a workspace or preset, including for pinned sessions.
      const destinationError = await taskDestinations(ctx, accepted, args, config, exec)
      if (destinationError) return destinationError
      const presetFallback = (typeof args?.agentPreset === 'string' ? args.agentPreset.trim() : '')
        || config.agentPreset || composedPresetOf(exec?.agent)
      // A pinned model or permission lives on the Session, not on the scheduled
      // task, so those Sessions are created and configured before the first task
      // is armed: a batch that cannot honour its pins refuses as a whole rather
      // than leaving half the tasks running as someone they were not meant to be.
      const sessions = new Map()
      for (const [index, task] of accepted.entries()) {
        if (exec?.signal?.aborted) break
        if (task.model === null && task.permission === null) continue
        const cwd = task.cwd
        const preset = task.agentPreset !== '' ? task.agentPreset : presetFallback
        const preparedSession = await prepareTaskSession(ctx, {
          cwd: typeof cwd === 'string' ? cwd : '',
          workspaceId: task.workspaceId,
          agentPreset: typeof preset === 'string' ? preset : '',
          model: task.model,
          permission: task.permission,
        })
        const refused = task.model !== null && !preparedSession.appliedModel
          ? `model ${modelLabel(task.model)}`
          : task.permission !== null && !preparedSession.appliedPermission ? `permission ${task.permission}` : ''
        if (refused !== '') {
          const discarded = await discardSessions(ctx, [...sessions.values(), preparedSession.sessionId])
          const code = preparedSession.code ?? 'pin_failed'
          return {
            code,
            message: `tasks[${index}] asked for ${refused}, which this Host did not apply`,
            notes: preparedSession.notes,
            ...batchOutcome(prepared, [], i => i === index ? code : 'not_attempted'),
            discarded,
          }
        }
        sessions.set(index, preparedSession.sessionId)
      }

      // Setup, cost lookups and Host deliveries can all outlive the snapshot.
      // Recheck before the first create, including the exact set of old IDs.
      const preparedExternally = sessions.size > 0 || accepted.some(task => task.workspaceId)
      if (exec?.signal?.aborted) {
        admission = cancelled()
      } else if (preparedExternally || initial || effectiveBudget(config).dailyBudgetUsd > 0 ||
          Date.now() >= admission.plan.slots[0].at) {
        try {
          if (preparedExternally) await refreshPrices(ctx, config)
          const current = preparedExternally ? await readBudget(ctx, config, queued) : initial
          priorIds.clear()
          admission = offer(await readQueue(ctx, config, { ids: priorIds }), current, accepted.length)
        } catch {
          admission = unavailable()
        }
      } else if (args.expectedPricing !== undefined && args.expectedPricing !== pricingKey(config)) {
        admission = pricingChanged()
      }
      if (admission.code) {
        const discarded = await discardSessions(ctx, sessions.values())
        return { ...admission, discarded }
      }
      const { plan, now, budget } = admission
      // Concurrent read-only previews may already have observed part of this batch.
      const tally = config.maxTasksPerDay > 0 ? dailyTally(config, now) : null
      const before = tally?.count ?? 0
      const created = []
      const originals = new Map()
      for (const [index, task] of accepted.slice(0, plan.slots.length).entries()) {
        const create = {}
        const cwd = task.cwd
        if (task.workspaceTarget) create.workspaceId = task.workspaceId
        else if (typeof cwd === 'string' && cwd !== '') create.cwd = cwd
        const preset = task.agentPreset !== '' ? task.agentPreset : presetFallback
        if (typeof preset === 'string' && preset !== '') create.agentPreset = preset
        const pinned = sessions.get(index)
        const slot = plan.slots[index]
        const aborted = exec?.signal?.aborted
        let ambiguous = false
        try {
          if (aborted) throw new Error('The batch was cancelled during scheduling.')
          const entry = await createReservation(ctx, priorIds, {
            title: task.title,
            prompt: task.prompt,
            timing: { kind: 'at', at: new Date(slot.at).toISOString() },
            target: typeof pinned === 'string' && pinned !== ''
              ? { kind: 'session', sessionId: pinned }
              : { kind: 'new', create },
          }, exec?.agent?.session?.id, exec?.signal)
          if (!entry || entry.code) {
            ambiguous = !entry
            throw new Error(entry?.code ?? 'Host did not confirm schedule creation')
          }
          priorIds.add(entry.id)
          originals.set(entry.id, pinSnapshot(entry))
          const scheduledAt = Number.isFinite(Date.parse(entry.scheduledAt))
            ? entry.scheduledAt : new Date(slot.at).toISOString()
          if (pinned) preparedSessions(ctx).set(entry.id, { sessionId: pinned, cwd, workspaceId: create.workspaceId })
          created.push({
            taskNumber: index + 1,
            id: entry.id,
            title: entry.title ?? task.title,
            scheduledAt,
            scheduledAtLocal: formatLocal(Date.parse(scheduledAt), config.displayZone),
            windowStartLocal: formatLocal(slot.windowStart, config.displayZone),
            agentPreset: create.agentPreset ?? null,
            cwd: cwd || null,
            ...(create.workspaceId ? { workspaceId: create.workspaceId } : {}),
            model: task.model === null ? null : modelLabel(task.model),
            ...(task.model?.reasoningEffort ? { reasoningEffort: task.model.reasoningEffort } : {}),
            permission: task.permission,
          })
        } catch (error) {
          const unconfirmed = !aborted && await uncertainCreation(ctx, config, priorIds, index + 1, ambiguous)
          const rolledBack = []
          for (const entry of created) {
            try {
              if (await rollbackCreation(ctx, originals.get(entry.id))) {
                rolledBack.push(entry.id)
                preparedSessions(ctx).delete(entry.id)
              }
            } catch {
              // A conflicted or unverified rollback stays visible for review.
            }
          }
          const retained = created.filter(entry => !rolledBack.includes(entry.id))
          if (tally) tally.count = Math.max(tally.count, before + retained.length + Number(!!unconfirmed))
          const unused = [...sessions].filter(([i]) => !(i === index && unconfirmed) &&
            (!created[i] || rolledBack.includes(created[i].id)))
          const discarded = await discardSessions(ctx, unused.map(([, sessionId]) => sessionId))
          const outcome = batchOutcome(prepared, retained, i => {
            if (i < index) return 'rolled_back'
            if (i === index && !aborted) return 'create_failed'
            return i < accepted.length ? 'not_attempted' : 'capacity_exceeded'
          })
          if (unconfirmed) {
            // Retry lists must contain only inputs known to be unbooked.
            outcome.unscheduled = outcome.unscheduled.filter(item => item.taskNumber !== index + 1)
            outcome.shortfall = outcome.unscheduledCount = outcome.unscheduled.length
          }
          return {
            code: unconfirmed ? 'create_unconfirmed' : 'schedule_failed',
            message: unconfirmed ? 'Creation may have succeeded. Check the Host schedule before retrying.'
              : error instanceof Error ? error.message : String(error),
            ...(unconfirmed ? { uncertain: true, unconfirmed: [unconfirmed] } : {}),
            rolledBack,
            rollbackFailed: retained.map(entry => entry.id),
            ...outcome,
            discarded,
          }
        }
      }

      if (tally) tally.count = Math.max(tally.count, before + created.length)
      if (created.length < accepted.length) {
        const unused = [...sessions].filter(([i]) => i >= created.length)
        await discardSessions(ctx, unused.map(([, id]) => id))
      }

      return {
        timeZone: config.displayZone, windowZone: config.timeZone,
        scheduledFrom: valleyState(now, config.windows, config.timeZone) === null ? 'next_valley' : 'current_valley',
        budget,
        ...batchOutcome(prepared, created, 'capacity_exceeded'),
        windows: plan.windows.map(window => ({
          startUtc: new Date(window.start).toISOString(),
          startLocal: formatLocal(window.start, config.displayZone),
          endsAtUtc: new Date(window.end).toISOString(),
          endsAtLocal: formatLocal(window.end, config.displayZone),
          capacity: window.capacity,
        })),
      }
    },
  })
  ctx.tools.register(enqueueTool)

  const cancelTool = writeTool({
    name: 'valley_cancel',
    description: [
      'Remove queued tasks by id, or clear the whole pending queue with `all`.',
      'Removing ended records leaves their sessions intact. Only confirmed empty, idle, unused sessions prepared here may be archived on cancellation.',
      'Checks the title prefix and schedule type. Recurring Host rules stay outside the queue.',
    ].join(' '),
    parameters: {
      ids: {
        type: 'array',
        description: 'Scheduled task ids returned by valley_enqueue or valley_queue. Required unless `all` is true.',
        items: { type: 'string' },
      },
      all: {
        type: 'boolean',
        description: 'When true, delete every pending and paused valley task in one call. Ended tasks are kept: their delivery record is the only trace that the work started. Name an ended id explicitly to delete that one record.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
      const history = Array.isArray(args?.history) ? new Map(args.history.map(entry => [entry.id, entry])) : null
      let ids = history ? [...history.keys()] : Array.isArray(args?.ids) ? args.ids : []
      if (args?.all !== true && ids.length === 0) {
        return { code: 'invalid_input', message: 'ids must contain at least one schedule id, or pass all: true' }
      }
      // The first action after a restart may be a deletion. Count today's
      // existing tasks while they are still on the Host list.
      let sessions, selected
      if (history || args?.all === true || config.maxTasksPerDay > 0) {
        const queued = await readQueue(ctx, config)
        if (history) {
          // Resolve only sessions actually named by the host's queue, not
          // arbitrary session ids supplied by the caller.
          const targets = queued.filter(task => history.has(task.id) && task.status === 'ended')
            .map(task => task.lastDelivery?.targetSessionId).filter(Boolean)
          sessions = await readSessionIndex(ctx, targets, reusedTargets(queued, config))
        }
        if (config.maxTasksPerDay > 0) dailyTally(config, Date.now(), queued)
        if (args?.all === true) {
          // Keep the original revisions even when the Host returns live rows.
          // A later edit or delivery must not become part of an earlier clear.
          selected = new Map(queued.filter(clearable).map(task => [task.id, pinSnapshot(task)]))
          if (args.clearRevision && clearRevision(Array.from(selected.values(), removalRevision)) !== args.clearRevision) {
            return { code: 'queue_changed' }
          }
          ids = [...selected.keys()]
          if (ids.length === 0) return { deleted: [], skipped: [], discarded: [] }
        }
      }
      const deleted = []
      const skipped = []
      const orphaned = []
      const preserve = new Set()
      for (const raw of ids) {
        // Until the first successful deletion a conflict cancels the full
        // confirmation. Later conflicts are reported as individual skips.
        if (args.clearRevision && !deleted.length && skipped.length) break
        const id = typeof raw === 'string' ? raw.trim() : ''
        if (id === '') {
          skipped.push({ id: raw, reason: 'invalid_id' })
          continue
        }
        try {
          const task = await queueSchedule(ctx).view({ id })
          if (args.removeRevision && (!task || task.code || removalRevision(task) !== args.removeRevision)) {
            return { code: 'queue_changed' }
          }
          if (task?.code === 'schedule_not_found') {
            skipped.push({ id, reason: 'not_found' })
            continue
          }
          if (task?.id !== id || task.code) {
            skipped.push({ id, reason: 'edit_conflict' })
            continue
          }
          if (!ownsTask(task, config)) {
            skipped.push({ id, reason: 'not_queued' })
            continue
          }
          if (history) {
            const expected = history.get(id)
            const last = task.lastDelivery
            const state = receiptFor({ sessions }, last?.targetSessionId, last?.deliveredAt)?.state
            if (task.status !== 'ended' || task.executionActive || !expected?.updatedAt ||
                task.updatedAt !== expected.updatedAt || !last || last.deliveredAt !== expected.deliveredAt ||
                last.targetSessionId !== expected.targetSessionId ||
                !['done', 'completed', 'failed', 'notFound'].includes(state) ||
                (state === 'notFound' && Date.now() - Date.parse(last.deliveredAt) < 60_000)) {
              skipped.push({ id, reason: 'history_changed' })
              continue
            }
          }
          const pending = clearable(task)
          if (selected && !pending) {
            skipped.push({ id, reason: 'ended' })
            continue
          }
          const original = selected?.get(id)
          if (selected && (!matchesReservation(task, original) || task.updatedAt !== original.updatedAt ||
              (args.clearRevision && removalRevision(task) !== removalRevision(original)))) {
            skipped.push({ id, reason: 'edit_conflict' })
            continue
          }
          const reason = await confirmedDeletion(ctx, task)
          if (reason === null) {
            deleted.push(id)
            const sessionId = preparedSessions(ctx).get(id)?.sessionId
            preparedSessions(ctx).delete(id)
            if (pending && sessionId && task.target?.kind === 'session' && task.target.sessionId === sessionId) {
              orphaned.push(sessionId)
            } else {
              // Deleting related history in the same call must not remove the
              // last evidence that the conversation was used or shared.
              preserve.add(task.target?.sessionId)
              preserve.add(task.lastDelivery?.targetSessionId)
            }
          } else skipped.push({ id, reason })
        } catch (error) {
          skipped.push({ id, reason: error instanceof Error ? error.message : String(error) })
        }
      }
      if ((args.clearRevision || args.removeRevision) && !deleted.length && skipped.length) {
        const changed = ['not_found', 'not_queued', 'edit_conflict', 'ended', 'schedule_conflict']
        return { code: changed.includes(skipped[0].reason) ? 'queue_changed' : 'removal_unconfirmed' }
      }
      for (const [id, { sessionId }] of preparedSessions(ctx)) {
        if (preserve.has(sessionId)) preparedSessions(ctx).delete(id)
      }
      const discarded = await discardSessions(ctx, orphaned.filter(id => !preserve.has(id)))
      return { deleted, skipped, discarded }
    },
  })
  ctx.tools.register(cancelTool)

  const queueTool = defineTool({
    name: 'valley_queue',
    description: 'List one-shot Host reservations with the configured queue prefixes. Read-only.',
    parameters: {
      active: {
        type: 'boolean',
        description: 'Defaults to true and lists only pending tasks; false lists pending, paused, and ended entries.',
      },
      detail: {
        type: 'boolean',
        description: 'Defaults to false. When true every item also carries its full instruction text (`prompt`), which the sidebar panel needs to show a task before it runs unattended.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args) {
      const ours = await readQueue(ctx, config)
      const queue = queueInfo(config, ours, Date.now(), args, undefined, ctx)
      return attachQueueCosts(queue, await queueCosts(ctx, config, ours, queue.items))
    },
  })
  ctx.tools.register(queueTool)

  const pauseTool = writeTool({
    name: 'valley_pause',
    description: 'Pause queued valley tasks: they keep their entry on the Host task page but are no longer delivered until resumed, and the seat they held becomes free for new work. Only affects tasks this plugin queued.',
    required: ['ids'],
    parameters: {
      ids: {
        type: 'array',
        description: 'Schedule ids returned by valley_enqueue or valley_queue.',
        items: { type: 'string' },
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
      const ids = Array.isArray(args.ids) ? args.ids : []
      if (ids.length === 0) return { code: 'invalid_input', message: 'ids must contain at least one schedule id' }
      return pauseTasks(ctx, config, ids)
    },
  })
  ctx.tools.register(pauseTool)

  const resumeTool = writeTool({
    name: 'valley_resume',
    description: 'Resume paused tasks in request order up to maxQueued. An unavailable seat moves to a later free valley slot. Skipped tasks remain paused. Resuming does not spend daily creation quota.',
    required: ['ids'],
    parameters: {
      ids: {
        type: 'array',
        description: 'Schedule ids returned by valley_enqueue or valley_queue.',
        items: { type: 'string' },
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
      const ids = Array.isArray(args.ids) ? args.ids : []
      if (ids.length === 0) return { code: 'invalid_input', message: 'ids must contain at least one schedule id' }
      return resumeTasks(ctx, config, ids)
    },
  })
  ctx.tools.register(resumeTool)

  const retaskTool = writeTool({
    name: 'valley_retask',
    description: [
      'Edit an undelivered active or paused task without moving it. Change title and/or prompt together, or change model, reasoningEffort and permission separately.',
      'Use the updatedAt from valley_queue as expectedUpdatedAt to guard against concurrent edits.',
      'Pass an empty string to clear one; omit it to keep the current pin. A task that had no pin gets a Session created for it at this point.',
      'Refuses ended tasks (what already ran cannot be changed) and tasks this plugin did not queue.',
    ].join(' '),
    required: ['id'],
    parameters: {
      id: {
        type: 'string',
        description: 'Schedule id returned by valley_enqueue or valley_queue.',
      },
      title: { type: 'string', description: 'Task name without the queue prefix or identity tag. An empty string derives it from the first line.' },
      prompt: { type: 'string', description: 'Complete replacement instructions. Omit to leave unchanged.' },
      expectedUpdatedAt: { type: 'string', description: 'Task version from valley_queue. Get a fresh view on conflict.' },
      model: {
        type: 'string',
        description: 'Model to pin, written "provider/model". Pass "" to clear the pin and fall back to the Host default. Omit to keep what the task has.',
      },
      reasoningEffort: {
        type: 'string',
        description: 'Reasoning effort id from valley_options. An empty string uses the model default. Omission preserves the effort on the same model.',
      },
      permission: {
        type: 'string',
        description: 'Permission preset name from valley_options. Pass "" to clear the pin and fall back to the Host default. Omit to keep what the task has.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
      return retaskPin(ctx, config, args ?? {})
    },
  })
  ctx.tools.register(retaskTool)

  const previewTool = defineTool({
    name: 'valley_preview',
    description: 'Estimate 1–50 tasks without creating them. Report the available times, any shortfall and any admission refusal. If requiresSplit is true, explain the maxTasksPerBatch limit and requiredBatches. This preview never splits or submits work.',
    parameters: {
      count: {
        type: 'integer',
        description: `How many tasks to plan for, 1-${MAX_TASKS_PER_CALL}; defaults to 1.`,
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args) {
      const requested = Number.isSafeInteger(args.count) ? args.count : 1
      const count = Math.max(1, Math.min(MAX_TASKS_PER_CALL, requested))
      await refreshPrices(ctx, config)
      const queued = await readQueue(ctx, config)
      const budget = await readBudget(ctx, config, queued)
      const now = Date.now()
      if (config.windows.length === 0) {
        return {
          timeZone: config.displayZone,
          windowZone: config.timeZone,
          count,
          ...batchLimits(count, config.maxTasks),
          admissionRefused: { code: 'no_valley_window', message: NO_VALLEY_MESSAGE },
          shortfall: count,
          slots: [],
          windows: [],
          budget,
        }
      }
      const refusal = checkAdmission(config, queued, count, now, budget)
      const plan = planAroundClaims({
        nowMs: now,
        count,
        windows: config.windows,
        timeZone: config.timeZone,
        staggerSeconds: config.staggerSeconds,
        minLeadSeconds: config.minLeadSeconds,
        minWindowRemainingSeconds: config.minWindowRemainingSeconds,
        maxPerWindow: config.maxPerWindow,
        claimed: claimedInstants(queued),
      })
      return {
        timeZone: config.displayZone, windowZone: config.timeZone,
        count,
        ...batchLimits(count, config.maxTasks),
        admissionRefused: refusal ? { code: refusal.code, message: refusal.message }
          : plan.slots.length ? null : { code: 'capacity_exceeded', message: 'No task fits in the planning horizon.' },
        shortfall: plan.shortfall,
        slots: plan.slots.map(slot => ({
          at: new Date(slot.at).toISOString(),
          atLocal: formatLocal(slot.at, config.displayZone),
          windowStartLocal: formatLocal(slot.windowStart, config.displayZone),
          windowEndLocal: formatLocal(slot.windowEnd, config.displayZone),
        })),
        windows: plan.windows.map(window => ({
          startLocal: formatLocal(window.start, config.displayZone),
          endsAtLocal: formatLocal(window.end, config.displayZone),
          capacity: window.capacity,
        })),
        budget,
      }
    },
  })
  ctx.tools.register(previewTool)

  const repairTool = writeTool({
    name: 'valley_repair',
    description: 'Re-seat queued valley tasks that no longer sit in an off-peak seat: future tasks pushed into peak time by a changed price schedule or whose instant is held by another task. Past-due tasks without receipts require manual verification in the panel. Each moved task keeps its own instant as the floor, so a repair never runs a task earlier than the user planned. A task that is still inside a valley window is left where it is even when the window is about to close, because delaying work that is about to run helps nobody. Read-only when nothing needs moving.',
    parameters: {
      ids: {
        type: 'array',
        description: 'Only repair these schedule ids. Omit to repair every armed valley task.',
        items: { type: 'string' },
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args, source) {
      if (source === PANEL_TIMING) return rescheduleOne(ctx, config, args)
      if (args?.action !== undefined || args?.id !== undefined || args?.confirmedUndelivered !== undefined ||
          args?.confirmedPrice !== undefined || args?.quote !== undefined) return { code: 'confirmation_required' }
      const ids = Array.isArray(args?.ids) ? args.ids : []
      await refreshConfig(ctx, config, config)
      const report = await repairSeats(ctx, config, { ids })
      noteRepair(config, report)
      return {
        timeZone: config.displayZone,
        windowZone: config.timeZone,
        windowsSource: config.windowsSource,
        keptCount: report.kept.length,
        moved: report.moved,
        rejected: report.rejected,
      }
    },
  })
  ctx.tools.register(repairTool)

  const budgetTool = writeTool({
    name: 'valley_budget',
    description: 'Read the effective daily budget or override it until the plugin reloads. Use valley_window to see measured spend and the remaining allowance.',
    parameters: {
      dailyBudgetUsd: {
        oneOf: [{ type: 'number' }, { type: 'null' }],
        description: 'Temporary budget in USD. Set to 0 to disable the budget guard. Pass null to return to the saved sidebar budget or the configured default.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: args => args?.dailyBudgetUsd === undefined,
    async execute(args = {}) {
      const daily = args.dailyBudgetUsd
      if (daily === null) {
        budgetOverrides.delete(config)
      } else if (daily !== undefined) {
        if (!Number.isFinite(daily) || daily < 0) {
          return { code: 'invalid_input', message: 'dailyBudgetUsd must be a non-negative number or null' }
        }
        budgetOverrides.set(config, daily)
      }
      return effectiveBudget(config)
    },
  })
  ctx.tools.register(budgetTool)

  mountHttp(ctx, config, {
    window: windowTool,
    enqueue: enqueueTool,
    cancel: cancelTool,
    queue: queueTool,
    pause: pauseTool,
    resume: resumeTool,
    preview: previewTool,
    repair: repairTool,
    options: optionsTool,
    retask: retaskTool,
    budget: budgetTool,
  })
}

/**
 * Activate the plugin: resolve its config and register the tools once the Host
 * resolves the schedule service.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {unknown} rawConfig - Row config from `cordis.patch.yml`.
 */
export function apply(ctx, rawConfig) {
  const base = resolveConfig(rawConfig)
  // One mutable live config: the peak-pricing policy is re-read on a timer and
  // copied in place, so every tool and the HTTP layer see the same rules.
  const config = { ...base, staticBase: base }
  bindModelDefaults(ctx, config, rawConfig)
  ctx.inject(['schedule'], scoped => {
    const files = [...new Set(ownershipPrefixes(config).map(prefix => restartFile(scoped, prefix)).filter(Boolean))]
    const [file] = files
    bindPanelBudget(config, rawConfig, file)
    const preferences = dispatchPreferences(config, file, () => defaultsEditor(config))
    const dispatcher = createDispatcher(scoped, config, {
      files, preferences, read: () => readQueue(scoped, config, { raw: true }),
      approved: (task, now) => allowedEarlyStart(config, task, now),
      run: operation => serializeWrite(scoped, operation), log: debugReminder,
    })
    dispatchers.set(scoped, dispatcher)
    dispatchByConfig.set(config, dispatcher)
    dispatcher.start()
    registerTools(scoped, config)
    const monitor = createWindowMonitor(scoped, config)
    watchDeadlines(scoped, config)
    if (file) {
      const host = { schedule: scoped.schedule }
      scoped.effect(() => async () => {
        try {
          await serializeWrite(scoped, () => parkForRestart(host, config, file))
        } catch (error) {
          debugReminder('could not save parked reservations', String(error))
        }
      })
    }
    startConfigRefresh(scoped, config, base, {
      async onRefresh(options) {
        if (file && options.initial) {
          await serializeWrite(scoped, async () => {
            for (const path of files) {
              try {
                await restoreAfterRestart(scoped, config, path, options.isActive)
              } catch (error) {
                debugReminder('could not restore parked reservations', String(error))
              }
            }
          })
        }
        await monitor(options)
        if (options.isActive() && (options.initial || options.changed) && (file || typeof scoped.on === 'function')) {
          await serializeWrite(scoped, dispatcher.reconcile)
        }
      },
    })
  })
}

/** Pure helpers exposed for the test suite; not part of the plugin surface. */
export const testing = {
  deriveConfig,
  handleHttp,
  mountHttp,
  parsePin,
  parkForRestart,
  pauseTasks,
  pinTag,
  readBudget,
  createWindowMonitor,
  refreshConfig,
  repairSeats,
  resolveConfig,
  restoreAfterRestart,
  resumeTasks,
  retaskPin,
  runningSessionIds,
  startConfigRefresh,
  taskTitle,
  windowSignature,
}
