/**
 * The Host fires every active one-shot independently, even with the panel
 * closed. Keep a bounded set armed. Excess reservations live in the Host as
 * versioned pauses, never as a second copy of a prompt or a new schedule.
 */
import { readFileSync } from 'node:fs'
import { planResume } from './valley-queue.js'
import { readHolds, samePause, waitingOnce, writeRestarts } from './valley-restart.js'
import { readSessionIndex, receiptFor } from './valley-session.js'
import { writeProfileSettings } from './valley-panel.js'

export const DISPATCH_DEFAULTS = { dispatchMode: 'limited', maxConcurrency: 3 }
const modes = ['limited', 'serial', 'staggered']
const validLimit = value => Number.isSafeInteger(value) && value >= 1

export function dispatchSettings(value) {
  return {
    dispatchMode: modes.includes(value?.dispatchMode) ? value.dispatchMode : DISPATCH_DEFAULTS.dispatchMode,
    maxConcurrency: validLimit(value?.maxConcurrency) ? value.maxConcurrency : DISPATCH_DEFAULTS.maxConcurrency,
  }
}

export function dispatchLimit(config) {
  if (config.dispatchMode === 'staggered') return Infinity
  return config.dispatchMode === 'serial' ? 1 : config.maxConcurrency
}

function matches(a, b) {
  return a?.dispatchMode === b?.dispatchMode && a?.maxConcurrency === b?.maxConcurrency
}

function readSettings(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const value = dispatchSettings(data)
    if (data?.version !== 1 || !matches(data, value)) throw new Error('Invalid dispatch settings')
    return value
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
}

// Prefer the Host row so a profile edit and the panel share the same policy.
// Older Hosts can store only these two settings beside their restart metadata.
export function dispatchPreferences(config, restart, editor) {
  let file, saved
  let failed = false
  const set = value => {
    Object.assign(config, value)
    if (config.staticBase) Object.assign(config.staticBase, value)
  }
  if (restart) {
    const path = restart.replace(/\.json$/, '.dispatch.json')
    try {
      saved = readSettings(path)
      if (saved || !editor()) file = path
      if (saved) set(saved)
    } catch {
      file = path
      failed = true
      set({ dispatchMode: 'serial' })
    }
  }
  return {
    get failed() { return failed },
    get persistent() { return Boolean(file || editor()) },
    update(candidate) {
      if (!file) set(dispatchSettings(candidate))
    },
    async save(body) {
      const next = dispatchSettings(body)
      if (!matches(body, next)) return { code: 'invalid_input' }
      const expected = { dispatchMode: body.expectedDispatchMode, maxConcurrency: body.expectedMaxConcurrency }
      if (!matches(config, expected)) return { code: 'dispatch_changed' }
      const target = editor()
      let conflict = false
      try {
        if (file) {
          if (!failed) {
            const previous = readSettings(file)
            if (!matches(saved, previous)) {
              saved = previous
              if (previous) set(previous)
              return { code: 'dispatch_changed' }
            }
          }
          await writeProfileSettings(file, next)
          saved = next
        } else if (target) {
          await target.editor.edit(target.entry, current => {
            if (!matches(dispatchSettings(current), expected)) {
              conflict = true
              throw new Error('Dispatch settings changed')
            }
            return { ...current, ...next }
          })
        }
      } catch {
        return { code: conflict ? 'dispatch_changed' : 'dispatch_save_failed' }
      }
      failed = false
      set(next)
      return { ...next, persistent: Boolean(file || target) }
    },
  }
}

const sessionId = task => task.lastDelivery?.targetSessionId || task.target?.sessionId
const compare = (a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt) ||
  Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)
const markerOf = ({ id, updatedAt, scheduledAt }) => ({ id, updatedAt, scheduledAt })

// Only deliveries belonging to this queue count. The modern Host tracks
// new_once and pinned sessions through whole-agent idle. Older 'new' targets
// require passive Session observations, including queued turns and approvals.
function executionTracker(ctx) {
  const direct = new Map()
  const settled = new Map()
  const liveReceipts = new Map()
  let running = new Set()
  let uncertain = false
  const native = typeof ctx.schedule.deliveryLimits === 'function'
  const note = id => {
    direct.set(id, new Date(Date.now()).toISOString())
    running.add(id)
  }
  async function read(tasks) {
    const busy = new Set()
    const latest = new Map()
    for (const task of tasks) {
      const id = sessionId(task)
      if (task.executionActive) busy.add(id || task.id)
      const stamp = task.lastDelivery?.deliveredAt
      // Once the Host has asserted executionActive for this exact delivery,
      // its removal is an idle signal even on older schedule implementations.
      if (id && stamp && task.executionActive) settled.set(id, stamp)
      if (id && stamp && (!latest.has(id) || Date.parse(stamp) > Date.parse(latest.get(id).stamp))) {
        latest.set(id, { stamp, native: native && task.target?.kind === 'session' })
      }
    }
    // Deleting a schedule does not cancel its Agent. If its receipt vanishes
    // before the Host signals idle, follow that Session directly until idle.
    for (const [id, stamp] of liveReceipts) {
      if (!direct.has(id) && (!latest.has(id) || Date.parse(latest.get(id).stamp) < Date.parse(stamp))) {
        direct.set(id, stamp)
      }
    }
    for (const id of settled.keys()) if (!latest.has(id)) settled.delete(id)
    const checks = new Map(direct)
    for (const [id, entry] of latest) {
      if (!entry.native && !busy.has(id) && settled.get(id) !== entry.stamp && !checks.has(id)) {
        checks.set(id, entry.stamp)
      }
    }
    uncertain = false
    if (checks.size) {
      const sessions = await readSessionIndex(ctx, [...checks.keys()], new Set(direct.keys()))
      for (const [id, stamp] of checks) {
        const state = receiptFor({ sessions }, id, stamp)?.state
        if (['running', 'pending', 'waiting'].includes(state)) {
          busy.add(id)
        } else if (['done', 'completed', 'failed', 'notFound'].includes(state) && !busy.has(id)) {
          direct.delete(id)
          if (latest.has(id)) settled.set(id, latest.get(id).stamp)
        } else if (running.has(id) || direct.has(id) || Date.now() - Date.parse(stamp) < 60_000) {
          // Never interpret a failed read as an idle transition.
          busy.add(id)
          uncertain = true
        }
      }
    }
    liveReceipts.clear()
    for (const id of busy) if (latest.has(id)) liveReceipts.set(id, latest.get(id).stamp)
    running = busy
    return running
  }
  return { read, note, native, get running() { return running }, get uncertain() { return uncertain } }
}

/** Wrap only this plugin's schedule calls. Never replace a shared Host service. */
export function createDispatcher(ctx, config, { files = [], read, run, preferences, approved, log = () => {} }) {
  const tracker = executionTracker(ctx)
  const held = new Map()
  const paths = files.map(file => file.replace(/\.json$/, '.holds.json'))
  let dirty = false
  let changed = false
  let problem = false
  let stopped = false
  let timer, nextCheck
  for (const path of paths) {
    try {
      for (const marker of readHolds(path)) {
        if (!held.has(marker.id)) held.set(marker.id, marker)
      }
    } catch {
      problem = true
      log('could not load dispatch holds')
    }
  }
  const owns = task => samePause(task, held.get(task?.id))
  const project = task => owns(task) ? { ...task, status: 'active', dispatchHeld: true } : task
  const remember = task => {
    if (!task?.updatedAt || !samePause(task, task)) throw new Error('Unconfirmed dispatch hold')
    held.set(task.id, markerOf(task))
    changed = true
  }
  const forget = id => {
    if (held.delete(id)) changed = true
  }
  const persist = async () => {
    if (!changed || !paths.length) return
    await writeRestarts(paths[0], [...held.values()])
    changed = false
  }
  function request(delay = 30) {
    const now = Date.now()
    if (stopped || (timer && nextCheck >= now && nextCheck <= now + delay)) return
    clearTimeout(timer)
    nextCheck = now + delay
    timer = setTimeout(() => {
      timer = undefined
      if (!stopped) run(reconcile).catch(() => request(5000))
    }, delay)
    timer.unref?.()
  }

  // A stale or ambiguous edit may mean that the Host already delivered or
  // that a user paused the task. A later scan must not adopt that pause.
  async function transition(task, patch) {
    if (stopped) throw new Error('Dispatcher stopped')
    const result = await ctx.schedule.edit({ id: task.id, action: 'update', expectedUpdatedAt: task.updatedAt, patch })
    if (result?.code || result?.id !== task.id || !result.updatedAt || result.updatedAt === task.updatedAt ||
        result.status !== (patch.active ? 'active' : 'paused') || result.lastDelivery || result.executionActive ||
        result.scheduledAt !== (patch.timing?.at ?? task.scheduledAt)) throw new Error('Dispatch change not confirmed')
    if (patch.active) forget(task.id)
    else remember(result)
    return result
  }

  async function balance() {
    const tasks = (await read()).map(task => ({ ...task }))
    if (stopped) return
    const byId = new Map(tasks.map(task => [task.id, task]))
    for (const id of held.keys()) if (!owns(byId.get(id))) forget(id)
    const limit = dispatchLimit(config)
    const running = await tracker.read(tasks)
    if (stopped || (limit === Infinity && !held.size)) return
    const time = Date.now()
    const pending = tasks.filter(task => task.kind === 'at' && !task.lastDelivery && !task.executionActive &&
      (task.status === 'active' || owns(task))).sort(compare)
    // Overdue active records may already be in the Host's delivery transaction.
    // Count them, but never pause and replay them without a verified receipt.
    const movable = pending.filter(task => owns(task) || (waitingOnce(task) && Date.parse(task.scheduledAt) > time))
    const fixed = pending.length - movable.length
    const available = Math.max(0, limit - running.size - fixed)
    const eligible = movable.slice(0, available)
    const excess = movable.slice(available)
    // Disarm before arming. This also covers a new reservation in a gap ahead
    // of an existing one, or a limit lowered while several tasks are running.
    let failed
    for (const task of excess) {
      if (task.status !== 'active') continue
      try {
        if (Date.parse(task.scheduledAt) <= Date.now()) throw new Error('Reservation became due')
        await transition(task, { active: false })
      } catch (error) {
        // One conflicting edit must not leave the rest of the tail armed.
        failed = error
      }
    }
    if (failed) throw failed
    const release = eligible.filter(owns)
    if (!release.length) return
    // If a delayed start has moved past later reservations, reseat that tail
    // in order too. Otherwise a later task could overtake it on the next tick.
    const waiting = [...release, ...excess]
    const nowMs = Date.now()
    // A previously held task may now be first because the user explicitly
    // confirmed a short-lived early start, including at peak price.
    const early = new Map(release.filter(task => approved(task, nowMs) && Date.parse(task.scheduledAt) > nowMs)
      .map(task => [task.id, Date.parse(task.scheduledAt)]))
    const plan = planResume({
      ...config, nowMs, minLeadSeconds: 2, keepFromMs: nowMs + 250,
      claimed: pending.filter(task => !held.has(task.id) || early.has(task.id)).map(task => Date.parse(task.scheduledAt)),
      tasks: waiting.filter(task => !early.has(task.id)),
    })
    const positions = new Map([...plan.kept, ...plan.placed].map(row => [row.id, row.at]))
    for (const [i, task] of waiting.entries()) {
      const at = early.get(task.id) ?? positions.get(task.id)
      if (!Number.isFinite(at)) break
      const active = i < release.length
      const moved = at !== Date.parse(task.scheduledAt)
      if (!active && !moved) continue
      const marker = held.get(task.id)
      if (!marker) throw new Error('Dispatch hold changed')
      const patch = { active }
      if (moved) patch.timing = { kind: 'at', at: new Date(at).toISOString() }
      await transition(marker, patch)
    }
  }

  async function reconcile() {
    if (stopped) return
    dirty = false
    try {
      await balance()
      problem = false
    } catch (error) {
      problem = true
      log('dispatch check failed', String(error))
    }
    try {
      await persist()
    } catch {
      problem = true
      log('could not persist dispatch holds')
    }
    if (held.size || problem || tracker.running.size) request(5000)
  }

  const schedule = {
    async view(request) { return project(await ctx.schedule.view(request)) },
    async create(request, ...args) {
      // A reusable one-shot destination gives modern Hosts a whole-agent
      // execution flag. The Session is still created only on delivery.
      if (tracker.native && request.target?.kind === 'new' && config.dispatchMode !== 'staggered') {
        request = { ...request, target: { ...request.target, kind: 'new_once' } }
      }
      const task = await ctx.schedule.create(request, ...args)
      if (waitingOnce(task)) {
        dirty = true
        if (Date.parse(task.scheduledAt) - Date.now() < 5000) await reconcile()
      }
      return task
    },
    async edit(request) {
      const marker = held.get(request.id)
      const owned = marker && marker.updatedAt === request.expectedUpdatedAt
      // A plugin edit to a held task keeps its hold. A user's explicit pause
      // removes our permission to resume it, even if already paused in DSH.
      const keep = owned && request.action === 'update' && request.patch.active !== false
      const result = await ctx.schedule.edit(keep && request.patch.active
        ? { ...request, patch: { ...request.patch, active: false } } : request)
      if (result?.code) return result
      if (owned && result?.id === request.id) {
        if (keep) remember(result)
        else if (result.deleted || result.status === 'paused') forget(request.id)
      }
      if (owned || result?.updatedAt || result?.deleted) dirty = true
      return project(result)
    },
  }

  return {
    schedule, project, reconcile, request, preferences,
    async flush() { if (dirty || changed) await reconcile() },
    start() {
      ctx.on?.('schedule/changed', () => request())
      ctx.effect(() => () => {
        stopped = true
        clearTimeout(timer)
      })
    },
    summary(tasks) {
      const running = new Set(tracker.running)
      for (const task of tasks) if (task.executionActive) running.add(sessionId(task) || task.id)
      return {
        ...dispatchSettings(config), running: running.size,
        held: tasks.filter(task => task.dispatchHeld).length, persistent: preferences.persistent,
        ...(problem || preferences.failed || tracker.uncertain ? { warning: true } : {}),
      }
    },
    async full(tasks, target) {
      if (config.dispatchMode === 'staggered') return false
      const running = await tracker.read(tasks)
      return !running.has(target) && running.size >= dispatchLimit(config)
    },
    direct(id) {
      tracker.note(id)
      dirty = true
    },
  }
}
