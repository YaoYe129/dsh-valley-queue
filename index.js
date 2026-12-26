/**
 * Valley queue — arm user-approved tasks as durable Host scheduled tasks that
 * fire at the next off-peak model-price window, each in a fresh Session.
 *
 * The plugin owns no daemon, queue file, or timer: every queued task becomes a
 * one-shot `at` task in `ctx.schedule`, so it survives a Host restart and shows
 * up in the built-in Automation tasks page. The task title carries the
 * configured prefix so `valley_queue` can list the queue without extra state.
 */
import {
  clockText, continuousValleyEnd, formatLocal, nextValleyStart, normalizeWindows, startOfLocalDay, valleyState,
} from './src/valley-window.js'
import {
  admissionRefusal, affordableTasks, claimedInstants, createdToday, freeSeats, isQueuedTask, LIST_LIMIT,
  planAroundClaims, planResume, queueSummary, queuedTasks,
} from './src/valley-queue.js'
import { valleyWindowsFromPeak } from './src/valley-peak.js'
import {
  applyTaskPin, averageTaskCost, deliveredSessionIds, modelLabel, parseModelRef, prepareTaskSession,
  readModelCatalog, readPermissionCatalog, readSessionTraces, receiptFor,
} from './src/valley-session.js'

/**
 * Local stand-in for `@deepseek-ai/dsh-tools`'s `defineTool`.
 *
 * A bundle installed with `link:` into the profile is imported from its real
 * workspace path, so a bare `@deepseek-ai/*` import cannot resolve there (the
 * package has no node_modules chain to the Host install). `defineTool` is an
 * identity helper for its definition shape, so the definition is written
 * directly and the tool registry normalizes it exactly as before.
 * @param {object} definition - Tool definition in the registry's own shape.
 * @returns {object} The same definition.
 */
function defineTool(definition) {
  return definition
}

export const name = 'valley-queue'
export const inject = ['tools']

/** Hard ceiling on one `valley_enqueue` call. */
const MAX_TASKS_PER_CALL = 50

/** Host limit on a scheduled task title, counted in characters. */
const MAX_TITLE_LENGTH = 120

/** The live config survives price refreshes and belongs to just one plugin instance. */
const budgetOverrides = new WeakMap()

// Tool calls, panel requests and automatic repair share a Host schedule. Read
// its current occupancy only after the previous write has finished, even if
// that write rejected. Separate plugin contexts do not block one another.
const pendingWrites = new WeakMap()
function serializeWrite(ctx, operation) {
  const previous = pendingWrites.get(ctx) ?? Promise.resolve()
  const result = previous.then(operation)
  pendingWrites.set(ctx, result.then(() => {}, () => {}))
  return result
}

/**
 * Effective budget values: overrides take precedence over config.
 * @param {object} config - Resolved configuration.
 * @returns {{dailyBudgetUsd: number}}
 */
function effectiveBudget(config) {
  return { dailyBudgetUsd: budgetOverrides.get(config) ?? config.dailyBudgetUsd }
}

/** Fallback configuration, in the user's own time zone for DeepSeek off-peak pricing. */
const DEFAULT_CONFIG = {
  timeZone: 'Asia/Shanghai',
  windows: [{ start: '00:30', end: '08:30', weekdays: [] }],
  // `costMeter` derives the windows from the peak-pricing schedule the cost
  // meter plugin already keeps, so a provider price change is followed without
  // editing this row. `config` pins the literal `windows` above instead.
  windowsSource: 'costMeter',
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
function checkAdmission(config, tasks, batchSize, nowMs, budget) {
  return admissionRefusal({
    config: { ...config, ...effectiveBudget(config) }, tasks, batchSize, nowMs, budget,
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

/** Archive only unreferenced, explicitly blank and idle sessions we created. */
async function discardSessions(ctx, sessionIds) {
  const archived = []
  const candidates = new Set([...sessionIds].filter(id => typeof id === 'string' && id))
  if (!candidates.size) return archived
  try {
    const registry = ctx.get?.('workspaceRegistry')
    const controller = ctx.get?.('sessionController')
    if (typeof registry?.archiveSession !== 'function' || typeof controller?.list !== 'function') return archived
    const page = await ctx.schedule.list({ limit: LIST_LIMIT })
    if (!Array.isArray(page?.items) || page.items.length >= LIST_LIMIT || page.total > page.items.length) return archived
    for (const task of page.items) {
      candidates.delete(task.target?.sessionId)
      candidates.delete(task.lastDelivery?.targetSessionId)
    }
    if (!candidates.size) return archived
    // Never use cached receipts for a destructive decision.
    const sessions = await controller.list({})
    const items = sessions?.items ?? sessions?.sessions ?? sessions?.data?.items ?? sessions?.data?.sessions
    if (!Array.isArray(items)) return archived
    for (const id of candidates) {
      const matches = items.filter(item => (item?.sessionId ?? item?.id) === id)
      if (matches.length !== 1) continue
      const item = matches[0]
      const statuses = [item.status, item.state].filter(value => value != null)
      if (item.blank !== true || statuses.some(value => value !== 'idle')) continue
      if (item.running !== false && !(item.running == null && statuses.includes('idle'))) continue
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

/**
 * The workspaces the panel offers as a task's directory.
 *
 * A task's `cwd` is just a path, so the picker needs the registered list rather
 * than the text input the panel used to ask for. The Host reports each entry as
 * `{ id, title, path }`; anything unreadable degrades to an empty list, because
 * a Host without a registry still has to render the form.
 * @param {object} ctx - Scoped plugin context.
 * @returns {Array<{id: string, title: string, path: string}>} Known workspaces.
 */
function listWorkspaces(ctx) {
  let entries = []
  try {
    const registry = workspaceRegistryOf(ctx)
    if (typeof registry?.list !== 'function') return []
    entries = registry.list()
  } catch {
    return []
  }
  const out = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    const path = typeof entry?.path === 'string' ? entry.path : ''
    if (path === '') continue
    out.push({
      id: typeof entry?.id === 'string' ? entry.id : '',
      title: typeof entry?.title === 'string' && entry.title !== '' ? entry.title : path,
      path,
    })
  }
  return out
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

/** A page of finished or unrelated entries may hide active reservations. */
async function readQueue(ctx, config) {
  const prefixes = ownershipPrefixes(config)
  let page = await ctx.schedule.list({ limit: LIST_LIMIT })
  if (!Array.isArray(page?.items)) throw new Error('Schedule list unavailable')
  const queued = []
  const rememberPage = current => {
    for (const task of queuedTasks(current, prefixes)) {
      if (task.lastDelivery || task.status === 'ended') preparedByHost.get(ctx)?.delete(task.id)
      queued.push(task)
    }
  }
  rememberPage(page)
  const total = page.total
  let offset = page.items.length
  if (!(total > offset)) return queued
  const seen = new Set(page.items.map(task => task.id))
  while (offset < total) {
    page = await ctx.schedule.list({ limit: LIST_LIMIT, offset })
    if (!page?.items?.length || (page.offset != null && page.offset !== offset) ||
        (page.total != null && page.total !== total) || page.items.some(task => seen.has(task.id))) {
      throw new Error('Schedule list incomplete or changed. Please retry.')
    }
    for (const task of page.items) seen.add(task.id)
    rememberPage(page)
    offset += page.items.length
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
 * Whether one task title belongs to this plugin.
 *
 * Only prefixes explicitly configured for this instance confer ownership.
 * @param {unknown} title - Candidate task title.
 * @param {object} config - Resolved configuration.
 * @returns {boolean} True when the title carries an ownership prefix.
 */
function ownsTitle(title, config) {
  return isQueuedTask({ title }, ownershipPrefixes(config))
}

/**
 * Merge the row config with the defaults and validate every field.
 * @param {unknown} raw - Config object supplied by the Loader.
 * @returns {{timeZone: string, windows: ReturnType<typeof normalizeWindows>, staggerSeconds: number,
 *   minLeadSeconds: number, minWindowRemainingSeconds: number, maxTasks: number, maxPerWindow: number,
 *   maxQueued: number, maxTasksPerDay: number, titlePrefix: string, cwd: string, agentPreset: string,
 *   defaultModel: string, defaultPermission: string}}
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
    staggerSeconds: number(merged.staggerSeconds, DEFAULT_CONFIG.staggerSeconds, 0),
    minLeadSeconds: number(merged.minLeadSeconds, DEFAULT_CONFIG.minLeadSeconds, 0),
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
  const fallback = { ...base, peakSource: 'config', holidayDays: [] }
  if (base.windowsSource !== 'costMeter') return fallback
  let meter
  try {
    meter = ctx.get('costMeter')
  } catch {
    meter = undefined
  }
  if (meter === null || meter === undefined) return { ...fallback, peakSource: 'unavailable' }
  let state
  try {
    // `getLocalState` never waits on a balance or quota query; scheduling does
    // not need the network, only the price policy.
    state = typeof meter.getLocalState === 'function' ? await meter.getLocalState() : await meter.getState()
  } catch {
    return { ...fallback, peakSource: 'unavailable' }
  }
  const peak = state?.config
  if (peak === null || typeof peak !== 'object') return { ...fallback, peakSource: 'unavailable' }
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
  const source = base?.staticBase ?? base
  const next = await deriveConfig(ctx, source)
  Object.assign(target, next)
  target.staticBase = source
  return target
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
  let inFlight = false
  let disposed = false
  const isActive = () => !disposed
  const sync = async () => {
    if (disposed || inFlight) return
    inFlight = true
    try {
      await refreshConfig(ctx, target, base)
      if (disposed) return
      const next = windowSignature(target)
      const initial = signature === null
      const changed = !initial && next !== signature
      signature = next
      await options.onRefresh?.({ initial, changed, isActive })
    } catch (error) {
      debugReminder('window check failed', String(error))
    } finally {
      inFlight = false
    }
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
    holidaysIgnored: config.holidaysIgnored ?? 0,
    // The holiday dates that are in force as whole-day valleys. Exposed as the
    // list itself rather than as a count: "10 holidays ignored" told the user
    // nothing they could act on, while the dates let the panel say which days
    // are priced off-peak all day.
    holidayDays: config.holidayDays ?? [],
    lastRepair: config.lastRepair ?? null,
    policy: {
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
 * Marks a task's pinned model and permission at the end of its title.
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
const PIN_SEP = ' · '

/**
 * Render the pin tag for a task, or the empty string when nothing is pinned.
 * @param {{model?: string | null, permission?: string | null} | null} pin - Pinned settings.
 * @returns {string} Tag to append to the task title.
 */
function pinTag(pin) {
  const parts = []
  if (typeof pin?.model === 'string' && pin.model !== '') parts.push(pin.model)
  if (typeof pin?.permission === 'string' && pin.permission !== '') parts.push(pin.permission)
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
 * @returns {{title: string, model: string | null, permission: string | null}}
 */
function parsePin(title) {
  const text = typeof title === 'string' ? title : ''
  const trimmed = text.trimEnd()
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
  const permission = model === null ? parts[0] : (parts[1] ?? null)
  return { title: label, model, permission }
}

/**
 * Derive a bounded task title from the configured prefix, the task text, and the
 * pinned model or permission.
 * @param {string} prefix - Configured title prefix.
 * @param {unknown} title - Optional task title supplied by the caller.
 * @param {string} prompt - Full task instruction.
 * @param {{model?: string | null, permission?: string | null} | null} [pin] - Pins to record in the title.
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
 * @returns {Promise<{spentTodayUsd: number, dailyBudgetUsd: number, remainingUsd: number,
 *   averageRunCostUsd: number | null, runSamples: number,
 *   affordableTasks: number | null} | null>} Budget snapshot, or null when unavailable or disabled.
 */
async function readBudget(ctx, config, tasks = [], sample) {
  const eff = effectiveBudget(config)
  if (!(eff.dailyBudgetUsd > 0)) return null
  try {
    const costMeter = ctx.get?.('costMeter')
    if (costMeter === undefined || typeof costMeter.getState !== 'function') return null
    const state = await costMeter.getState()
    const spent = state?.today?.cost
    if (!Number.isFinite(spent) || spent < 0) return null
    const remainingUsd = Math.max(0, eff.dailyBudgetUsd - spent)
    let history = null
    try {
      history = (await (sample ?? taskHistory(ctx, tasks))).history
    } catch {
      // Only the projection is unavailable. The daily total can still be checked.
    }
    const averageRunCostUsd = history === null ? null : history.costUsd
    return {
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

/**
 * Run on the price refresh clock, after applying the latest hours. Queue repair
 * is independent of the optional message. Late loads never replay a notice.
 */
function createWindowMonitor(ctx, config, now = Date.now) {
  const startedAt = now()
  const notices = new Map()
  let expectedEnd = null
  return async ({ initial = false, changed = false, isActive = () => true } = {}) => {
    const time = now()
    for (const end of notices.keys()) if (end <= time) notices.delete(end)
    const { windows, timeZone } = config
    if (!windows.length) {
      expectedEnd = null
      return
    }
    const margin = Math.round(config.minWindowRemainingSeconds * 1000)
    // Look one poll ahead so a task just inside the margin can be moved in time.
    // No single daily or cross-midnight rule spans more than two local days.
    const lookahead = Math.min(2 * 86_400_000, Math.max(REMINDER_LEAD_MS, margin + WINDOWS_REFRESH_MS))
    const end = continuousValleyEnd(time, time + lookahead, windows, timeZone)
    const closing = end !== null && end <= time + lookahead && !valleyState(end, windows, timeZone)
    const crossed = expectedEnd !== null && expectedEnd <= time && !valleyState(expectedEnd, windows, timeZone)
    const protectTail = closing && end - time <= margin + WINDOWS_REFRESH_MS
    const dueEnd = crossed ? expectedEnd : (protectTail ? end : null)
    const sweep = (initial && config.repairOnStart) || (changed && config.repairOnWindowChange)
    const notify = config.windowEndReminder && closing && config.peakSource !== 'unavailable'
      && startedAt <= end - REMINDER_LEAD_MS && reminderDue(end, time)
    if (sweep || dueEnd !== null || notify) {
      const queued = await serializeWrite(ctx, async () => {
        if (!isActive()) return null
        const tasks = await readQueue(ctx, config)
        if (!isActive()) return null
        if (sweep || dueEnd !== null) {
          const report = await repairSeats(ctx, config, {
            queued: tasks, nowMs: now(), closingEnd: sweep ? null : dueEnd, isActive,
          })
          noteRepair(config, report)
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

/** Format one schedule snapshot. The panel and valley_queue use the same projection. */
function queueInfo(config, ours, now, args, claimed = claimedInstants(ours)) {
  const summary = { ...queueSummary(ours, config.maxQueued), budget: null }
  const next = config.windows.length && summary.active < config.maxQueued
    ? planAroundClaims({ ...config, nowMs: now, count: 1, claimed }).slots[0] ?? null
    : null
  const items = ours
    .filter(task => args?.active === false || task.status === 'active')
    .map(task => {
      const pin = parsePin(task.title)
      const item = {
        id: task.id,
        title: pin.title,
        status: task.status,
        scheduledAt: task.scheduledAt,
        scheduledAtLocal: formatLocal(Date.parse(task.scheduledAt), config.displayZone),
        createdAt: task.createdAt ?? null,
        lastDelivery: task.lastDelivery ?? null,
        agentPreset: task.target?.create?.agentPreset ?? null,
        cwd: task.target?.create?.cwd ?? null,
        // A task that pins a model or a permission runs in a Session the
        // queue created up front, so the pins survive in the title and the
        // Session is known even before the task fires.
        model: pin.model,
        permission: pin.permission,
        sessionId: task.target?.sessionId ?? null,
      }
      // A fired task never comes back to the queue, so its only durable
      // trace is the Host delivery receipt: the Session it started and when
      // the inbox accepted it. Without this an ended task looks like it
      // vanished. Delivery proves the message was delivered, not that the
      // Session finished — `receipt` is what says whether it did.
      if (typeof task.lastDelivery?.deliveredAt === 'string') {
        item.delivery = {
          deliveredAt: task.lastDelivery.deliveredAt,
          deliveredAtLocal: formatLocal(Date.parse(task.lastDelivery.deliveredAt), config.displayZone),
          targetSessionId: task.lastDelivery.targetSessionId ?? null,
        }
      }
      // The panel asks for `detail` so a user can read what a task will do
      // before it fires unattended; the model-facing default stays terse.
      if (args?.detail === true) item.prompt = task.prompt ?? ''
      return item
    })
  return {
    summary,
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
        windowStartLocal: formatLocal(next.windowStart, config.displayZone),
        windowEndLocal: formatLocal(next.windowEnd, config.displayZone),
      },
    activeCount: summary.active,
    items,
  }
}

/** No receipts or historical estimates exist before the first delivery. */
async function taskHistory(ctx, tasks) {
  const ids = deliveredSessionIds(tasks)
  if (!ids.length) return { traces: null, history: null }
  const traces = await readSessionTraces(ctx)
  return { traces, history: averageTaskCost(traces, ids) }
}

/** Start the daily reading and history together, sharing the sample for both summaries. */
async function queueCosts(ctx, config, tasks, items) {
  const sample = taskHistory(ctx, tasks)
  const [{ history, traces }, budget] = await Promise.all([sample, readBudget(ctx, config, tasks, sample)])
  const receipts = []
  if (traces) {
    for (const item of items) {
      const receipt = receiptFor(traces, item.delivery?.targetSessionId)
      if (receipt) receipts.push([item.id, receipt])
    }
  }
  return {
    budget, receipts,
    estimate: history === null ? null : { costUsd: history.costUsd, samples: history.samples },
  }
}

function attachQueueCosts(queue, { budget, receipts, estimate, unavailable }) {
  if (unavailable) queue.costsUnavailable = true
  queue.summary.budget = budget
  queue.estimate = estimate
  const byId = new Map(receipts)
  for (const item of queue.items) if (byId.has(item.id)) item.receipt = byId.get(item.id)
  return queue
}

// Optional panel reads have a deadline. Admission always performs its own
// check and never relies on these display values.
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

/** One schedule read and one clock for the complete panel, even on cold start. */
async function sendPanelState(ctx, config, tools, req, res) {
  const tasks = await readQueue(ctx, config)
  const now = Date.now()
  const claimed = claimedInstants(tasks)
  const queue = queueInfo(config, tasks, now, { active: false, detail: true }, claimed)
  const state = {
    ok: true,
    window: { ...windowInfo(config, now, claimed), budget: null },
    queue,
    workspaces: listWorkspaces(ctx),
    defaultDirectory: defaultDirectoryOf(ctx),
    taskDefaults: { cwd: config.cwd, model: config.defaultModel, permission: config.defaultPermission },
    canPickDirectory: canPickDirectory(ctx),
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
  const choices = panelRead(tools.options.execute({}), null)
  const costs = panelRead(queueCosts(ctx, config, tasks, queue.items), {
    budget: null, estimate: null, receipts: [], unavailable: true,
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
    if (path === '/api/valley-queue/enqueue') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const tasks = Array.isArray(body?.tasks) ? body.tasks : []
      // The panel is an HTTP caller, so there is no calling Agent whose directory
      // or preset could be inherited: whatever the form carries has to travel as
      // batch defaults, or the task runs somewhere the user never chose.
      const request = { tasks }
      if (typeof body?.cwd === 'string' && body.cwd.trim() !== '') request.cwd = body.cwd.trim()
      if (typeof body?.agentPreset === 'string' && body.agentPreset.trim() !== '') request.agentPreset = body.agentPreset.trim()
      const result = await tools.enqueue.execute(request, {})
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
        const created = await registry.create(target, title)
        writeJson(res, 200, {
          ok: true,
          workspace: {
            id: typeof created?.id === 'string' ? created.id : '',
            title: typeof created?.title === 'string' && created.title !== '' ? created.title : (title ?? target),
            path: typeof created?.path === 'string' && created.path !== '' ? created.path : target,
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
    if (path === '/api/valley-queue/repair') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
      const ids = Array.isArray(body?.ids) ? body.ids : []
      const result = await tools.repair.execute({ ids })
      writeJson(res, 200, { ok: result?.code === undefined, result })
      return
    }
    if (path === '/api/valley-queue/cancel') {
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
      const body = await readJsonBody(req)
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
      if (body?.model !== undefined) request.model = body.model
      if (body?.permission !== undefined) request.permission = body.permission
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
        const args = {}
        if (body?.dailyBudgetUsd !== undefined) args.dailyBudgetUsd = body.dailyBudgetUsd
        const result = await tools.budget.execute(args)
        if (result.code === 'invalid_input') return writeJson(res, 400, { ok: false, error: result.code })
        writeJson(res, 200, { ok: true, result })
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
      const task = await ctx.schedule.view({ id })
      if (task?.code === 'schedule_not_found' || task?.id === undefined) {
        skipped.push({ id, reason: 'not_found' })
        continue
      }
      if (!ownsTitle(task?.title, config)) {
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
      ready.push(task)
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
  const request = { id: task.id, action: 'update', patch }
  if (typeof task.updatedAt === 'string') request.expectedUpdatedAt = task.updatedAt
  return request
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
  if (only === 'queue_full' || only === 'capacity_exceeded') return only
  if (only === 'ended' || only === 'already_active' || only === 'already_paused') return 'no_change'
  return mixed
}

// A Host can return an error as data, or acknowledge an edit without including
// the resulting task. Confirm ambiguous responses before consuming a place.
async function setActive(ctx, task, patch) {
  const result = await ctx.schedule.edit(editRequest(task, patch))
  if (result?.code !== undefined) return result.code
  const expected = patch.active ? 'active' : 'paused'
  if (result?.id === task.id && result.status === expected) return null
  const stored = await ctx.schedule.view({ id: task.id })
  return stored?.id === task.id && stored.status === expected ? null : 'edit_failed'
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
      const reason = await setActive(ctx, task, { active: false })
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
async function resumeTasks(ctx, config, ids) {
  const { ready, skipped } = await selectForTransition(ctx, config, ids, true)
  const changed = []
  const moved = []
  if (ready.length === 0) return { code: skipCode(skipped, 'nothing_changed'), changed, skipped, moved }
  const queued = await readQueue(ctx, config)
  const claimed = claimedInstants(queued)
  const active = new Set(queued.filter(task => task.status === 'active').map(task => task.id))
  let available = config.maxQueued - active.size
  for (const task of ready) {
    if (active.has(task.id) || available <= 0) {
      skipped.push({ id: task.id, reason: active.has(task.id) ? 'already_active' : 'queue_full' })
      continue
    }
    // A rejected Host edit must leave both the queue place and the exact seat
    // available to the next requested task. Resuming is not a new creation.
    const plan = planResume({ ...config, nowMs: Date.now(), claimed, tasks: [task] })
    if (plan.rejected.length) {
      skipped.push(...plan.rejected)
      continue
    }
    const [placed] = plan.placed
    const patch = { active: true }
    if (placed !== undefined) patch.timing = { kind: 'at', at: new Date(placed.at).toISOString() }
    try {
      const reason = await setActive(ctx, task, patch)
      if (reason !== null) {
        skipped.push({ id: task.id, reason })
        continue
      }
      available -= 1
      claimed.push(placed?.at ?? plan.kept[0].at)
      changed.push(task.id)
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

async function matchingReservation(ctx, expected) {
  const task = await ctx.schedule.view({ id: expected.id })
  if (!task || task.code || task.lastDelivery || task.id !== expected.id ||
      task.title !== expected.title || task.status !== expected.status ||
      task.scheduledAt !== expected.scheduledAt || task.prompt !== expected.prompt ||
      task.target?.kind !== expected.target?.kind || task.target?.sessionId !== expected.target?.sessionId ||
      task.target?.create?.cwd !== expected.target?.create?.cwd ||
      task.target?.create?.agentPreset !== expected.target?.create?.agentPreset ||
      (expected.updatedAt !== undefined && task.updatedAt !== expected.updatedAt)) return null
  return pinSnapshot(task)
}

// Only touch an existing session after the Host accepts the versioned edit.
// Stop on the first refusal. If both fields changed, only the first can need
// compensation. Never roll back over another edit or an observed delivery.
async function updateLivePin(ctx, saved, changes, originalTitle, notes) {
  const sessionId = saved.target.sessionId
  const apply = async change => {
    const result = await applyTaskPin(ctx, sessionId, { [change.key]: change.value })
    notes.push(...result.notes)
    return change.key === 'model' ? result.appliedModel : result.appliedPermission
  }
  let applied
  for (const change of changes) {
    if (applied && !await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    if (await apply(change)) {
      applied = change
      continue
    }
    if (!await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    if (applied) {
      if (!applied.previous || !await apply({ key: applied.key, value: applied.previous })) return 'identity_unconfirmed'
      if (!await matchingReservation(ctx, saved)) return 'identity_unconfirmed'
    }
    const restored = await ctx.schedule.edit(editRequest(saved, { title: originalTitle }))
    if (restored?.code || !await matchingReservation(ctx, {
      ...saved, title: originalTitle, updatedAt: restored?.updatedAt,
    })) return 'identity_unconfirmed'
    return 'pin_failed'
  }
  return await matchingReservation(ctx, saved) ? null : 'identity_unconfirmed'
}

/**
 * Change the execution identity without moving the reservation. Fresh sessions
 * can be prepared before binding. Existing ones require a guarded write first.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Resolved configuration.
 * @param {{id?: unknown, model?: unknown, permission?: unknown}} request - `undefined` keeps a pin, `''` clears it.
 * @returns {Promise<object>} Outcome, or `{code, message}` describing the refusal.
 */
async function retaskPin(ctx, config, request) {
  const id = typeof request?.id === 'string' ? request.id.trim() : ''
  if (id === '') return { code: 'invalid_input', message: 'id must be a schedule id' }
  let task
  try {
    task = await ctx.schedule.view({ id })
  } catch (error) {
    return { code: 'schedule_failed', message: error instanceof Error ? error.message : String(error) }
  }
  if (task?.code === 'schedule_not_found' || task?.id === undefined) {
    return { code: 'not_found', message: `no scheduled task ${id}` }
  }
  if (!ownsTitle(task.title, config)) {
    return { code: 'not_queued', message: `${id} is not a valley-queue task` }
  }
  if (task.lastDelivery || (task.status !== 'active' && task.status !== 'paused')) {
    return { code: 'ended', message: 'this task already ran; what it ran as cannot change' }
  }

  task = pinSnapshot(task)
  const current = parsePin(task.title)
  const text = titleWithoutPrefix(current.title, ownershipPrefixes(config))
  const notes = []

  let wantedModel = current.model
  if (request?.model !== undefined) {
    if (request.model === '' || request.model === null) {
      wantedModel = null
    } else {
      const parsed = parseModelRef(request.model)
      if (parsed === null) {
        return { code: 'invalid_input', message: `model must be written "provider/model", got "${String(request.model)}"` }
      }
      wantedModel = modelLabel(parsed)
      const catalog = await readModelCatalog(ctx)
      if (catalog !== null && !catalog.models.some(entry => entry.label === wantedModel)) {
        return {
          code: 'unknown_model',
          message: `${wantedModel} is not a model this Host routes`,
          models: catalog.models.map(entry => entry.label),
        }
      }
    }
  }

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

  const sessionId = typeof task.target?.sessionId === 'string' && task.target.sessionId !== '' ? task.target.sessionId : null
  if (wantedModel === current.model && wantedPermission === current.permission) {
    return { id, title: text, model: wantedModel, permission: wantedPermission, sessionId, changed: false, notes }
  }

  let target = null
  let liveSession = sessionId
  const changes = []
  if ((wantedModel !== null || wantedPermission !== null) && liveSession === null) {
    // The task was never pinned, so it has no Session yet: give it one now, on
    // the same cwd and preset the Host would have used for it.
    const created = await prepareTaskSession(ctx, {
      cwd: typeof task.target?.create?.cwd === 'string' ? task.target.create.cwd : '',
      agentPreset: typeof task.target?.create?.agentPreset === 'string' ? task.target.create.agentPreset : '',
      model: wantedModel === null ? null : parseModelRef(wantedModel),
      permission: wantedPermission,
    })
    const honoured = created.sessionId !== null
      && (wantedModel === null || created.appliedModel)
      && (wantedPermission === null || created.appliedPermission)
    if (!honoured) {
      await discardSessions(ctx, [created.sessionId])
      return { code: 'pin_failed', message: 'this Host did not apply the requested pin', notes: created.notes }
    }
    liveSession = created.sessionId
    target = { kind: 'session', sessionId: created.sessionId }
    notes.push(...created.notes)
  } else if (liveSession !== null) {
    if (wantedModel !== current.model) {
      const value = parseModelRef(wantedModel ?? (await readModelCatalog(ctx))?.defaultModel)
      if (!value) return { code: 'pin_failed', message: 'the default model is unavailable', notes }
      changes.push({ key: 'model', value, previous: parseModelRef(current.model) })
    }
    if (wantedPermission !== current.permission) {
      const value = wantedPermission ?? readPermissionCatalog(ctx)?.defaultPreset
      if (!value) return { code: 'pin_failed', message: 'the default permission is unavailable', notes }
      changes.push({ key: 'permission', value, previous: current.permission })
    }
    // If changing both, apply a field with a known prior value first.
    if (changes.length === 2 && !changes[0].previous) {
      if (changes[1].previous) changes.reverse()
      else changes[0].previous = parseModelRef((await readModelCatalog(ctx))?.defaultModel)
      if (!changes[0].previous) return { code: 'pin_failed', message: 'cannot restore the previous identity', notes }
    }
  }

  const patch = { title: taskTitle(config.titlePrefix, text, String(task.prompt ?? ''), { model: wantedModel, permission: wantedPermission }) }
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
    const result = await ctx.schedule.edit(editRequest(task, patch))
    if (result?.code) {
      if (target) await discardSessions(ctx, [target.sessionId])
      const conflict = result.code === 'edit_conflict' || result.code === 'schedule_conflict'
      return { code: conflict ? 'edit_conflict' : 'schedule_failed', message: result.code, notes }
    }
    const saved = await matchingReservation(ctx, { ...task, ...patch, updatedAt: result?.updatedAt })
    if (!saved) return uncertain
    if (target) preparedSessions(ctx).set(id, target.sessionId)
    else {
      const error = await updateLivePin(ctx, saved, changes, task.title, notes)
      if (error === 'identity_unconfirmed') return uncertain
      if (error) return { code: error, message: 'the Host refused the identity change', notes }
    }
  } catch (error) {
    notes.push(error instanceof Error ? error.message : String(error))
    if (target) await discardSessions(ctx, [target.sessionId])
    if (editing) return uncertain
    return { code: 'schedule_failed', message: 'could not check the reservation', notes }
  }
  return { id, title: text, model: wantedModel, permission: wantedPermission, sessionId: liveSession, changed: true, notes }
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
 * A task can lose its seat without anyone editing it. Two ways, both real:
 * the windows are derived from the provider's price sheet, so a re-derived
 * schedule can leave an armed task sitting in a peak hour; and a Host that was
 * asleep past a task's instant leaves the task armed in the past with nothing
 * delivered. The symptom is identical — a task that will never run at off-peak
 * prices — so the repair is identical too: move it to the earliest seat at or
 * after its own instant, never earlier, which is the same rule a live
 * `valley_resume` follows.
 * @param {object} ctx - Scoped plugin context.
 * @param {ReturnType<typeof resolveConfig>} config - Live configuration.
 * @param {{ids?: string[], queued?: object[], nowMs?: number, closingEnd?: number|null, isActive?: Function}} [options]
 * @returns {Promise<{kept: string[], moved: object[], rejected: object[]}>} Repair report.
 */
async function repairSeats(ctx, config, options = {}) {
  const queued = options.queued ?? await readQueue(ctx, config)
  const wanted = Array.isArray(options.ids) && options.ids.length > 0 ? new Set(options.ids) : null
  const nowMs = options.nowMs ?? Date.now()
  const closingEnd = options.closingEnd ?? null
  const candidates = queued.filter(task => {
    if (task.status !== 'active' || task.lastDelivery || (wanted && !wanted.has(task.id))) return false
    if (closingEnd === null) return true
    const at = Date.parse(task.scheduledAt)
    // Before the boundary protect only the tail. Once it has passed, recover
    // any missed deliveries, leaving later windows and paused work alone.
    return at <= closingEnd && (nowMs >= closingEnd || at > closingEnd - config.minWindowRemainingSeconds * 1000)
  })
  const kept = []
  const moved = []
  const rejected = []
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
        current = await ctx.schedule.view({ id: task.id })
        if (options.isActive && !options.isActive()) break
        if (current?.id !== task.id || current.status !== 'active' || current.lastDelivery ||
            !ownsTitle(current.title, config) || current.scheduledAt !== task.scheduledAt ||
            (task.updatedAt && current.updatedAt !== task.updatedAt)) {
          rejected.push({ id: placed.id, reason: 'task_changed' })
          continue
        }
      }
      const patch = { active: true, timing: { kind: 'at', at: new Date(placed.at).toISOString() } }
      const result = await ctx.schedule.edit(editRequest(current, patch))
      if (result?.code !== undefined) {
        rejected.push({ id: placed.id, reason: result.code })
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
      const now = Date.now()
      // The reported capacity has to match what the next enqueue can actually
      // book, so the armed tasks claim their instants first. The same list feeds
      // the budget estimate, which averages what those delivered tasks cost.
      const ours = await readQueue(ctx, config)
      return {
        ...windowInfo(config, now, claimedInstants(ours)),
        budget: await readBudget(ctx, config, ours),
      }
    },
  })
  ctx.tools.register(windowTool)

  const optionsTool = defineTool({
    name: 'valley_options',
    description: [
      'List what a queued task can be pinned to: the models this Host can route and the permission presets it offers.',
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
        configuredModel: config.defaultModel !== '' ? config.defaultModel : null,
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
      'When only some tasks fit, report scheduled and unscheduled counts and their 1-based taskNumber values. Never resubmit the successful entries. Check rollbackFailed IDs before retrying a failed creation.',
      'A task can pin the model it runs on (`model`, as "provider/model") and the permission preset it runs under (`permission`); ask the user before pinning either, since both change what the task may do.',
      'Only call this when the user explicitly asks to schedule or queue work for the cheap window.',
    ].join(' '),
    parameters: {
      tasks: {
        type: 'array',
        required: true,
        description: 'Tasks to queue, one fresh Session each. Order is preserved; later tasks start `staggerSeconds` after earlier ones.',
        items: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              required: true,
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
            agentPreset: {
              type: 'string',
              description: 'Optional agent preset for the new Session. Defaults to the configured preset, then the calling Agent preset.',
            },
            model: {
              type: 'string',
              description: 'Optional model for the new Session, written "provider/model" (the form `valley_options` reports). Defaults to the configured default, then whatever the Host resolves. Pinning a model makes the queue create the Session up front, so the task no longer survives a Host restart as cleanly as an unpinned one.',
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
      for (const [index, task] of tasks.entries()) {
        const prompt = typeof task?.prompt === 'string' ? task.prompt.trim() : ''
        if (prompt === '') return { code: 'invalid_input', message: `tasks[${index}].prompt must be a non-empty string` }
        const modelRef = typeof task?.model === 'string' && task.model.trim() !== ''
          ? task.model.trim()
          : config.defaultModel
        let model = null
        if (modelRef !== '') {
          model = parseModelRef(modelRef)
          if (model === null) {
            return {
              code: 'invalid_input',
              message: `tasks[${index}].model must be written "provider/model", got "${modelRef}"`,
            }
          }
        }
        const permission = (typeof task?.permission === 'string' && task.permission.trim() !== '')
          ? task.permission.trim()
          : (config.defaultPermission !== '' ? config.defaultPermission : null)
        prepared.push({
          prompt,
          title: taskTitle(config.titlePrefix, task?.title, prompt, { model: modelLabel(model), permission }),
          cwd: typeof task?.cwd === 'string' ? task.cwd.trim() : '',
          agentPreset: typeof task?.agentPreset === 'string' ? task.agentPreset.trim() : '',
          model,
          permission,
        })
      }

      const now = Date.now()
      // A price schedule that marks every hour as peak leaves nothing to plan
      // in: say so instead of arming a task in a window that does not exist.
      if (config.windows.length === 0) return {
        code: 'no_valley_window', message: NO_VALLEY_MESSAGE,
        ...batchOutcome(prepared, [], 'no_valley_window'),
      }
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
      const queued = await readQueue(ctx, config)
      const budget = await readBudget(ctx, config, queued)
      const refusal = checkAdmission(config, queued, prepared.length, now, budget)
      if (refusal !== null) return { ...refusal, ...batchOutcome(prepared, [], refusal.code) }
      // Concurrent read-only previews may already have observed part of this batch.
      const tally = config.maxTasksPerDay > 0 ? dailyTally(config, now) : null
      const before = tally?.count ?? 0

      const plan = planAroundClaims({
        nowMs: now,
        count: prepared.length,
        windows: config.windows,
        timeZone: config.timeZone,
        staggerSeconds: config.staggerSeconds,
        minLeadSeconds: config.minLeadSeconds,
        minWindowRemainingSeconds: config.minWindowRemainingSeconds,
        maxPerWindow: config.maxPerWindow,
        claimed: claimedInstants(queued),
      })
      // Capacity is the only check that can intentionally admit a prefix.
      if (plan.slots.length === 0) {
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
      const accepted = prepared.slice(0, plan.slots.length)

      // A specific task can override its batch. Only consult plugin defaults
      // when neither specifies a workspace or preset, including for pinned sessions.
      const agentCwd = (typeof args?.cwd === 'string' ? args.cwd.trim() : '')
        || config.cwd || exec?.agent?.session?.header?.cwd
      const presetFallback = (typeof args?.agentPreset === 'string' ? args.agentPreset.trim() : '')
        || config.agentPreset || composedPresetOf(exec?.agent)
      // A pinned model or permission lives on the Session, not on the scheduled
      // task, so those Sessions are created and configured before the first task
      // is armed: a batch that cannot honour its pins refuses as a whole rather
      // than leaving half the tasks running as someone they were not meant to be.
      const sessions = new Map()
      for (const [index, task] of accepted.entries()) {
        if (task.model === null && task.permission === null) continue
        const cwd = task.cwd !== '' ? task.cwd : agentCwd
        const preset = task.agentPreset !== '' ? task.agentPreset : presetFallback
        const preparedSession = await prepareTaskSession(ctx, {
          cwd: typeof cwd === 'string' ? cwd : '',
          agentPreset: typeof preset === 'string' ? preset : '',
          model: task.model,
          permission: task.permission,
        })
        const refused = task.model !== null && !preparedSession.appliedModel
          ? `model ${modelLabel(task.model)}`
          : task.permission !== null && !preparedSession.appliedPermission ? `permission ${task.permission}` : ''
        if (refused !== '') {
          const discarded = await discardSessions(ctx, [...sessions.values(), preparedSession.sessionId])
          return {
            code: 'pin_failed',
            message: `tasks[${index}] asked for ${refused}, which this Host did not apply`,
            notes: preparedSession.notes,
            ...batchOutcome(prepared, [], i => i === index ? 'pin_failed' : 'not_attempted'),
            discarded,
          }
        }
        sessions.set(index, preparedSession.sessionId)
      }

      const created = []
      for (const [index, task] of accepted.entries()) {
        const create = {}
        const cwd = task.cwd !== '' ? task.cwd : agentCwd
        if (typeof cwd === 'string' && cwd !== '') create.cwd = cwd
        const preset = task.agentPreset !== '' ? task.agentPreset : presetFallback
        if (typeof preset === 'string' && preset !== '') create.agentPreset = preset
        const pinned = sessions.get(index)
        const slot = plan.slots[index]
        try {
          const entry = await ctx.schedule.create({
            title: task.title,
            prompt: task.prompt,
            timing: { kind: 'at', at: new Date(slot.at).toISOString() },
            target: typeof pinned === 'string' && pinned !== ''
              ? { kind: 'session', sessionId: pinned }
              : { kind: 'new', create },
          }, exec?.agent?.session?.id, exec?.signal)
          if (entry?.code !== undefined || typeof entry?.id !== 'string' || !entry.id.trim()) {
            throw new Error(entry?.code ?? 'Host did not confirm schedule creation')
          }
          const scheduledAt = Number.isFinite(Date.parse(entry.scheduledAt))
            ? entry.scheduledAt : new Date(slot.at).toISOString()
          if (pinned) preparedSessions(ctx).set(entry.id, pinned)
          created.push({
            taskNumber: index + 1,
            id: entry.id,
            title: entry.title ?? task.title,
            scheduledAt,
            scheduledAtLocal: formatLocal(Date.parse(scheduledAt), config.displayZone),
            windowStartLocal: formatLocal(slot.windowStart, config.displayZone),
            agentPreset: create.agentPreset ?? null,
            cwd: create.cwd ?? null,
            model: task.model === null ? null : modelLabel(task.model),
            permission: task.permission,
          })
        } catch (error) {
          const rolledBack = []
          for (const entry of created) {
            try {
              const removed = await ctx.schedule.edit({ id: entry.id, action: 'delete' })
              if (removed?.deleted === true && removed.code === undefined) {
                rolledBack.push(entry.id)
                preparedSessions(ctx).delete(entry.id)
              }
            } catch {
              // Rollback is best effort; the original failure stays the answer.
            }
          }
          const retained = created.filter(entry => !rolledBack.includes(entry.id))
          if (tally) tally.count = Math.max(tally.count, before + retained.length)
          const unused = [...sessions].filter(([i]) => !created[i] || rolledBack.includes(created[i].id))
          const discarded = await discardSessions(ctx, unused.map(([, sessionId]) => sessionId))
          return {
            code: 'schedule_failed',
            message: error instanceof Error ? error.message : String(error),
            rolledBack,
            rollbackFailed: retained.map(entry => entry.id),
            ...batchOutcome(prepared, retained, i => {
              if (i < index) return 'rolled_back'
              if (i === index) return 'create_failed'
              return i < accepted.length ? 'not_attempted' : 'capacity_exceeded'
            }),
            discarded,
          }
        }
      }

      if (tally) tally.count = Math.max(tally.count, before + created.length)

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
      'Refuses ids that are not valley-queue tasks (title prefix check), so unrelated scheduled tasks are never deleted.',
    ].join(' '),
    parameters: {
      ids: {
        type: 'array',
        required: false,
        description: 'Scheduled task ids returned by valley_enqueue or valley_queue. Required unless `all` is true.',
        items: { type: 'string' },
      },
      all: {
        type: 'boolean',
        required: false,
        description: 'When true, delete every pending and paused valley task in one call. Ended tasks are kept: their delivery record is the only trace that the work started. Name an ended id explicitly to delete that one record.',
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
      let ids = Array.isArray(args?.ids) ? args.ids : []
      if (args?.all !== true && ids.length === 0) {
        return { code: 'invalid_input', message: 'ids must contain at least one schedule id, or pass all: true' }
      }
      // The first action after a restart may be a deletion. Count today's
      // existing tasks while they are still on the Host list.
      if (args?.all === true || config.maxTasksPerDay > 0) {
        const queued = await readQueue(ctx, config)
        if (config.maxTasksPerDay > 0) dailyTally(config, Date.now(), queued)
        if (args?.all === true) {
          // Clear only pending work, preserving ended tasks and their receipts.
          ids = queued.filter(task => task.status === 'active' || task.status === 'paused').map(task => task.id)
          if (ids.length === 0) return { deleted: [], skipped: [], discarded: [] }
        }
      }
      const deleted = []
      const skipped = []
      const orphaned = []
      const preserve = new Set()
      for (const raw of ids) {
        const id = typeof raw === 'string' ? raw.trim() : ''
        if (id === '') {
          skipped.push({ id: raw, reason: 'invalid_id' })
          continue
        }
        try {
          const task = await ctx.schedule.view({ id })
          if (task?.code === 'schedule_not_found') {
            skipped.push({ id, reason: 'not_found' })
            continue
          }
          if (!ownsTitle(task?.title, config)) {
            skipped.push({ id, reason: 'not_queued' })
            continue
          }
          const pending = (task.status === 'active' || task.status === 'paused') && !task.lastDelivery
          if (args.all === true && !pending) {
            skipped.push({ id, reason: 'ended' })
            continue
          }
          const removal = { id, action: 'delete' }
          if (typeof task.updatedAt === 'string') removal.expectedUpdatedAt = task.updatedAt
          const result = await ctx.schedule.edit(removal)
          if (result?.deleted === true && result.code === undefined) {
            deleted.push(id)
            const sessionId = preparedSessions(ctx).get(id)
            preparedSessions(ctx).delete(id)
            if (pending && sessionId && task.target?.kind === 'session' && task.target.sessionId === sessionId) {
              orphaned.push(sessionId)
            } else {
              // Deleting related history in the same call must not remove the
              // last evidence that the conversation was used or shared.
              preserve.add(task.target?.sessionId)
              preserve.add(task.lastDelivery?.targetSessionId)
            }
          } else skipped.push({ id, reason: result?.code ?? 'not_deleted' })
        } catch (error) {
          skipped.push({ id, reason: error instanceof Error ? error.message : String(error) })
        }
      }
      for (const [id, sessionId] of preparedSessions(ctx)) {
        if (preserve.has(sessionId)) preparedSessions(ctx).delete(id)
      }
      const discarded = await discardSessions(ctx, orphaned.filter(id => !preserve.has(id)))
      return { deleted, skipped, discarded }
    },
  })
  ctx.tools.register(cancelTool)

  const queueTool = defineTool({
    name: 'valley_queue',
    description: 'List the tasks this plugin has queued: the durable Host scheduled tasks whose title starts with the configured prefix. Read-only.',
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
      const queue = queueInfo(config, ours, Date.now(), args)
      return attachQueueCosts(queue, await queueCosts(ctx, config, ours, queue.items))
    },
  })
  ctx.tools.register(queueTool)

  const pauseTool = writeTool({
    name: 'valley_pause',
    description: 'Pause queued valley tasks: they keep their entry on the Host task page but are no longer delivered until resumed, and the seat they held becomes free for new work. Only affects tasks this plugin queued.',
    parameters: {
      ids: {
        type: 'array',
        required: true,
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
    parameters: {
      ids: {
        type: 'array',
        required: true,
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
      'Change what a queued task runs as, without moving it: pin a different model or permission preset on the Session it will use, or clear a pin.',
      'Pass an empty string to clear one; omit it to keep the current pin. A task that had no pin gets a Session created for it at this point.',
      'Refuses ended tasks (what already ran cannot be changed) and tasks this plugin did not queue.',
    ].join(' '),
    parameters: {
      id: {
        type: 'string',
        required: true,
        description: 'Schedule id returned by valley_enqueue or valley_queue.',
      },
      model: {
        type: 'string',
        description: 'Model to pin, written "provider/model". Pass "" to clear the pin and fall back to the Host default. Omit to keep what the task has.',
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
      const now = Date.now()
      const queued = await readQueue(ctx, config)
      const budget = await readBudget(ctx, config, queued)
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
    description: 'Re-seat queued valley tasks that no longer sit in an off-peak seat: tasks left in the past because the Host was asleep, tasks pushed into peak time by a changed price schedule, and tasks whose instant is now held by another task. Each moved task keeps its own instant as the floor, so a repair never runs a task earlier than the user planned. A task that is still inside a valley window is left where it is even when the window is about to close, because delaying work that is about to run helps nobody. Read-only when nothing needs moving.',
    parameters: {
      ids: {
        type: 'array',
        required: false,
        description: 'Only repair these schedule ids. Omit to repair every armed valley task.',
        items: { type: 'string' },
      },
    },
    output: { schema: { type: 'object' }, render: renderJson },
    isConcurrencySafe: () => false,
    async execute(args) {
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
      type: 'object',
      properties: {
        dailyBudgetUsd: {
          oneOf: [{ type: 'number' }, { type: 'null' }],
          description: 'Daily budget in USD. Set to 0 to disable the budget guard. Pass null to reset it to the configured default.',
        },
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
  ctx.inject(['schedule'], scoped => {
    registerTools(scoped, config)
    startConfigRefresh(scoped, config, base, {
      onRefresh: createWindowMonitor(scoped, config),
    })
  })
}

/** Pure helpers exposed for the test suite; not part of the plugin surface. */
export const testing = {
  deriveConfig,
  handleHttp,
  mountHttp,
  parsePin,
  pauseTasks,
  pinTag,
  readBudget,
  createWindowMonitor,
  refreshConfig,
  repairSeats,
  resolveConfig,
  resumeTasks,
  retaskPin,
  runningSessionIds,
  startConfigRefresh,
  taskTitle,
  windowSignature,
}
