/**
 * The Host fires every active one-shot independently, even with the panel
 * closed. Keep a bounded set armed. Excess reservations live in the Host as
 * versioned pauses, never as a second copy of a prompt or a new schedule.
 */
import { planResume } from './valley-queue.js'
import { openHolds, samePause, waitingOnce } from './valley-restart.js'
import { readSessionIndex, receiptFor } from './valley-session.js'
import { INVALID_PROFILE_SETTING, readProfileSettings, writeProfileSettings } from './valley-panel.js'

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
  if (a == null || b == null || a === INVALID_PROFILE_SETTING || b === INVALID_PROFILE_SETTING) return a === b
  return a.dispatchMode === b.dispatchMode && a.maxConcurrency === b.maxConcurrency
}

function readSettings(file) {
  return readProfileSettings(file, data => {
    const value = dispatchSettings(data)
    return matches(data, value) ? value : INVALID_PROFILE_SETTING
  })
}

// Prefer the Host row so a profile edit and the panel share the same policy.
// Older Hosts can store only these two settings beside their restart metadata.
export function dispatchPreferences(config, restart, editor) {
  let file, saved
  let configured = dispatchSettings(config)
  const set = value => {
    Object.assign(config, value)
    if (config.staticBase) Object.assign(config.staticBase, value)
  }
  const applySaved = value => {
    saved = value
    set(saved === INVALID_PROFILE_SETTING ? { ...configured, dispatchMode: 'serial' } : saved ?? configured)
  }
  if (restart) {
    const path = restart.replace(/\.json$/, '.dispatch.json')
    try {
      saved = readSettings(path)
    } catch {
      saved = INVALID_PROFILE_SETTING
    }
    if (saved !== undefined || !editor()) file = path
    if (file) applySaved(saved)
  }
  return {
    get failed() { return saved === INVALID_PROFILE_SETTING },
    get persistent() { return Boolean(file || editor()) },
    update(candidate) {
      configured = dispatchSettings(candidate)
      // A fallback save path alone does not override the live Host settings.
      if (saved === undefined) set(configured)
    },
    async save(body) {
      const next = dispatchSettings(body)
      if (!matches(body, next)) return { code: 'invalid_input' }
      const expected = { dispatchMode: body.expectedDispatchMode, maxConcurrency: body.expectedMaxConcurrency }
      if (!matches(config, expected)) return { code: 'dispatch_changed' }
      const target = editor()
      let conflict
      try {
        if (file) {
          const written = await writeProfileSettings(file, next, () => {
            const previous = readSettings(file)
            if (matches(saved, previous)) return true
            applySaved(previous)
            return false
          })
          if (!written) return { code: 'dispatch_changed' }
          saved = next
        } else if (target) {
          await target.editor.edit(target.entry, current => {
            const actual = dispatchSettings(current)
            if (!matches(actual, expected)) {
              conflict = actual
              throw new Error('Dispatch settings changed')
            }
            return { ...current, ...next }
          })
        }
      } catch {
        // A profile edit can be visible to the editor before its change
        // notification arrives. Refresh the policy without overwriting it.
        if (conflict && matches(config, expected)) set(conflict)
        return { code: conflict ? 'dispatch_changed' : 'dispatch_save_failed' }
      }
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
  const unpolled = new Map()
  let running = new Set()
  let uncertain = false
  const native = typeof ctx.schedule.deliveryLimits === 'function'
  const note = (id, startedAt) => {
    direct.set(id, new Date(startedAt).toISOString())
    running.add(id)
  }
  // A delete can win the race against the first schedule/changed poll.
  // Retain the receipt we just verified, even if the edit response is lost.
  // On Hosts without a busy flag, probe it once like an ordinary delivery.
  function removing(task) {
    const id = sessionId(task)
    const stamp = task.lastDelivery?.deliveredAt
    if (!id || !stamp) return
    if (task.executionActive) {
      if (!liveReceipts.has(id) || Date.parse(stamp) > Date.parse(liveReceipts.get(id))) liveReceipts.set(id, stamp)
    } else if ((!native || task.target?.kind !== 'session') && settled.get(id) !== stamp &&
        (!unpolled.has(id) || Date.parse(stamp) > Date.parse(unpolled.get(id).stamp))) {
      unpolled.set(id, { stamp, native: false })
    }
  }
  async function read(tasks) {
    const busy = new Set()
    const latest = new Map(unpolled)
    for (const task of tasks) {
      const id = sessionId(task)
      if (task.executionActive) busy.add(id || task.id)
      const stamp = task.lastDelivery?.deliveredAt
      // Once the Host has asserted executionActive for this exact delivery,
      // its removal is an idle signal even on older schedule implementations.
      if (id && stamp && task.executionActive) settled.set(id, stamp)
      if (id && stamp && (!latest.has(id) || Date.parse(stamp) >= Date.parse(latest.get(id).stamp))) {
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
    unpolled.clear()
    liveReceipts.clear()
    for (const id of busy) if (latest.has(id)) liveReceipts.set(id, latest.get(id).stamp)
    running = busy
    return running
  }
  return { read, note, removing, native, get running() { return running }, get uncertain() { return uncertain } }
}

/** Wrap only this plugin's schedule calls. Never replace a shared Host service. */
export function createDispatcher(ctx, config, { files = [], read, run, preferences, approved, log = () => {} }) {
  const tracker = executionTracker(ctx)
  const held = new Map()
  // Only a pause from the exact creation revision may extend a rollback.
  // Its provenance is local to this instance and never written to disk.
  const pausedFrom = new WeakMap()
  // A parked task can acquire a fresh time on restart while its followers
  // still carry their old, now overdue times. Only the verified pauses can
  // inherit this floor. A user edit or a successful retime drops it.
  const afterRestart = new WeakMap()
  // A damaged primary must not strand newly confirmed pauses across a reload.
  // Older prefixes remain read-only, including any pending recovery file.
  const records = files.flatMap(file => ['.holds.json', '.pending.holds.json']
    .map(suffix => openHolds(file.replace(/\.json$/, suffix), log)))
  const [primary, backup] = records
  const unreadable = () => records.some(record => record.failed)
  const changed = new Set()
  let dirty = false
  let cleanup = false
  let problem = false
  let stopped = false
  let timer, nextCheck
  function loadHolds(byId) {
    const loaded = new Set()
    cleanup = false
    for (const record of records) {
      for (const marker of record.markers) {
        // A local edit may have committed before we could store its receipt.
        if (changed.has(marker.id)) continue
        const task = byId?.get(marker.id)
        if (byId && !samePause(task, marker)) {
          if (record === primary || record === backup) cleanup = true
          continue
        }
        loaded.add(marker.id)
        // Keep the original object for restart ordering and rollback checks.
        if (!held.has(marker.id) || (byId && !samePause(task, held.get(marker.id)))) {
          held.set(marker.id, markerOf(marker))
        }
      }
    }
    for (const id of held.keys()) {
      if (!changed.has(id) && !loaded.has(id)) held.delete(id)
    }
  }
  loadHolds()
  const owns = task => samePause(task, held.get(task?.id))
  const project = task => owns(task) ? { ...task, status: 'active', dispatchHeld: true } : task
  const remember = task => {
    if (!task?.updatedAt || !samePause(task, task)) throw new Error('Unconfirmed dispatch hold')
    held.set(task.id, markerOf(task))
    changed.add(task.id)
  }
  const forget = id => {
    if (held.delete(id)) changed.add(id)
  }
  const persist = async () => {
    if (primary) {
      const merge = !primary.failed && backup.markers.length > 0
      if (!changed.size && !cleanup && !merge) return
      const target = primary.failed ? backup : primary
      await target.save([...held.values()])
      if (merge) await backup.save([])
    }
    changed.clear()
    cleanup = false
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
    else {
      remember(result)
      if (task.status === 'active') pausedFrom.set(held.get(task.id), task.updatedAt)
    }
    return result
  }

  async function balance(snapshot, reserveFor) {
    const tasks = snapshot.map(task => ({ ...task }))
    if (stopped) return
    const byId = new Map(tasks.map(task => [task.id, task]))
    if (records.length) loadHolds(byId)
    for (const id of held.keys()) if (!owns(byId.get(id))) forget(id)
    const running = await tracker.read(tasks)
    const limit = dispatchLimit(config)
    if (reserveFor && (limit === Infinity || running.has(reserveFor))) return true
    if (stopped || (limit === Infinity && !held.size)) return
    const time = Date.now()
    const pending = tasks.filter(task => task.kind === 'at' && !task.lastDelivery && !task.executionActive &&
      (task.status === 'active' || owns(task)))
    const floors = new Map()
    for (const task of pending) {
      const floor = afterRestart.get(held.get(task.id))
      if (floor) floors.set(task.id, floor)
    }
    const start = task => floors.get(task.id) ?? Date.parse(task.scheduledAt)
    pending.sort((a, b) => start(a) - start(b) || compare(a, b))
    // Overdue active records may already be in the Host's delivery transaction.
    // Count them, but never pause and replay them without a verified receipt.
    const movable = pending.filter(task => owns(task) || (waitingOnce(task) && Date.parse(task.scheduledAt) > time))
    const fixed = pending.length - movable.length
    const free = limit - running.size - fixed
    if (reserveFor && free < 1) return false
    const available = Math.max(0, free - (reserveFor ? 1 : 0))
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
    if (reserveFor) return true
    const release = eligible.filter(owns)
    if (!release.length && !floors.size) return
    // If a delayed start has moved past later reservations, reseat that tail
    // in order too. Otherwise a later task could overtake it on the next tick.
    const waiting = [...release, ...excess]
    const nowMs = Date.now()
    // A previously held task may now be first because the user explicitly
    // confirmed a short-lived early start, including at peak price.
    const early = new Map(release.filter(task => approved(task, nowMs) && Date.parse(task.scheduledAt) > nowMs)
      .map(task => [task.id, Date.parse(task.scheduledAt)]))
    const plan = planResume({
      ...config, nowMs, minLeadSeconds: 2, keepFromMs: nowMs + 250, preserveOrder: true,
      claimed: pending.filter(task => !held.has(task.id) || early.has(task.id)).map(task => Date.parse(task.scheduledAt)),
      tasks: waiting.filter(task => !early.has(task.id)).map(task => floors.has(task.id)
        ? { ...task, scheduledAt: new Date(floors.get(task.id)).toISOString() } : task),
    })
    const positions = new Map([...plan.kept, ...plan.placed].map(row => [row.id, row.at]))
    const retime = []
    const activate = []
    for (const [i, task] of waiting.entries()) {
      const at = early.get(task.id) ?? positions.get(task.id)
      if (!Number.isFinite(at)) break
      const active = i < release.length
      const moved = at !== Date.parse(task.scheduledAt)
      const timing = moved ? { kind: 'at', at: new Date(at).toISOString() } : undefined
      if (moved && (i || !active)) retime.push({ id: task.id, patch: { active: false, timing } })
      if (active) activate.push({ id: task.id, patch: !i && moved ? { active, timing } : { active } })
    }
    // Move the tail back first, still paused. If any change conflicts, the
    // next scan must not sort an overdue follower ahead of its predecessor.
    // Only the first task can safely move and start in a single edit.
    for (const { id, patch } of [...retime.reverse(), ...activate]) {
      const marker = held.get(id)
      if (!marker) throw new Error('Dispatch hold changed')
      await transition(marker, patch)
    }
  }

  async function reconcile() {
    if (stopped) return
    dirty = false
    let snapshot
    try {
      // A repaired file may contain newer revisions than an earlier Host
      // snapshot. Validate against a fresh, complete list before merging.
      if (records.length) await Promise.all(records.map(record => record.refresh()))
      snapshot = await read()
      await balance(snapshot)
      problem = false
    } catch (error) {
      problem = true
      log('dispatch check failed', String(error))
    }
    try {
      if (snapshot) await persist()
    } catch {
      problem = true
      log('could not persist dispatch holds')
    }
    if (held.size || problem || unreadable() || tracker.running.size) request(5000)
  }

  const schedule = {
    async view(request) { return project(await ctx.schedule.view(request)) },
    async create(request, ...args) {
      // A reusable one-shot destination gives modern Hosts a whole-agent
      // execution flag. The Session is still created only on delivery.
      if (tracker.native && request.target?.kind === 'new' && config.dispatchMode !== 'staggered') {
        request = { ...request, target: { ...request.target, kind: 'new_once' } }
      }
      let task
      try {
        task = await ctx.schedule.create(request, ...args)
      } finally {
        // A timeout can follow a durable write and precede schedule/changed.
        // Protect near-term slots before the caller starts a slow rollback.
        dirty = true
        if (Date.parse(request.timing.at) - Date.now() < 5000) {
          // Pausing a live Host row can mutate the creation revision in place.
          if (task) task = { ...task }
          await reconcile()
        }
      }
      return task
    },
    async edit(request, previous) {
      // Edits can also commit before their acknowledgement is lost.
      dirty = true
      if (request.action === 'delete' && previous?.id === request.id && previous.lastDelivery) {
        tracker.removing(previous)
      }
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
      return project(result)
    },
  }

  return {
    schedule, project, reconcile, request, preferences,
    caughtUp(from, to, now) {
      const floor = to + Math.max(1000, Math.round(config.staggerSeconds * 1000))
      for (const marker of held.values()) {
        const at = Date.parse(marker.scheduledAt)
        if (at > from && at <= now && floor > (afterRestart.get(marker) ?? 0)) afterRestart.set(marker, floor)
      }
    },
    rollbackVersion(task) {
      const marker = held.get(task.id)
      if (marker && task.updatedAt && marker.scheduledAt === task.scheduledAt && pausedFrom.get(marker) === task.updatedAt) {
        return marker.updatedAt
      }
      return task.updatedAt
    },
    async flush() { if (dirty || changed.size) await reconcile() },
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
        ...(problem || unreadable() || preferences.failed || tracker.uncertain ? { warning: true } : {}),
      }
    },
    async full(tasks) {
      if (config.dispatchMode === 'staggered') return false
      return (await tracker.read(tasks)).size >= dispatchLimit(config)
    },
    async reserveDirect(tasks, target) {
      if (config.dispatchMode === 'staggered') return !stopped
      // An armed reservation can fire while prompt() waits for a receipt.
      // Pause the tail first. The write's final flush rebalances on refusal
      // too, so a rejected message never consumes a slot.
      dirty = true
      try {
        if (!await balance(tasks, target)) return false
        await persist()
        return !stopped
      } catch (error) {
        log('could not reserve a follow-up slot', String(error))
        return false
      }
    },
    direct(id, startedAt) {
      tracker.note(id, startedAt)
      dirty = true
    },
  }
}
