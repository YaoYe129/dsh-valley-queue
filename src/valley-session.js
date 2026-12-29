/**
 * Good Deal queue — Session-side wiring for queued tasks.
 *
 * Three things the schedule service cannot carry on its own:
 *
 * - the model a task should run on,
 * - the permission preset it should run under,
 * - what became of the Session it was delivered into.
 *
 * Model and permission are per-Session Host state, so a task that pins either
 * one gets its Session created up front and the schedule delivers into that
 * Session instead of creating a fresh one at delivery time. A task that pins
 * neither keeps the plain "create a Session when the task fires" path, which is
 * the path that has to survive Host restarts.
 *
 * The receipt is read back from whatever the Host still knows: whether that
 * Session is working right now, and what the cost meter billed it. Nothing here
 * writes to disk, because a receipt derived from live Host state cannot drift
 * away from the truth the way a cached copy would.
 *
 * Every service is looked up through `ctx.get(...)` and every failure degrades
 * to "no information": a Host without a session controller or a cost meter must
 * still queue and run tasks.
 */

import { once } from 'node:events'

/** A ledger sample can be reused. A session may change on every poll. */
const BILLING_TTL_MS = 20_000

/** How long the model catalogue is reused. Model routes do not change between two polls. */
const CATALOG_TTL_MS = 60_000

/**
 * Caches keyed by the plugin context they were read through.
 * A WeakMap rather than one module-wide slot: two contexts (tests, or two Host
 * profiles in one process) must never read each other's Sessions or billing.
 * @type {WeakMap<object, {at: number, billing: Map}>}
 */
const billingCache = new WeakMap()
const billingRequests = new WeakMap()

/** @type {WeakMap<object, {at: number, catalog: object}>} */
const catalogCache = new WeakMap()

/**
 * Render a model reference the way the queue stores it: `provider/model`.
 * @param {{provider?: unknown, model?: unknown} | null | undefined} selection - Host model selection.
 * @returns {string} Empty when the selection is not complete.
 */
export function modelLabel(selection) {
  if (selection === null || selection === undefined) return ''
  const provider = typeof selection.provider === 'string' ? selection.provider.trim() : ''
  const model = typeof selection.model === 'string' ? selection.model.trim() : ''
  if (provider === '' || model === '') return ''
  return `${provider}/${model}`
}

/**
 * Read one model reference back into a Host model selection.
 *
 * Accepts `"provider/model"` as well as an already separated object, so a tool
 * argument and a config value can share one parser.
 * @param {unknown} value - Model reference.
 * @returns {{provider: string, model: string, reasoningEffort?: string} | null}
 */
export function parseModelRef(value) {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '') return null
    const cut = text.indexOf('/')
    if (cut <= 0 || cut === text.length - 1) return null
    const provider = text.slice(0, cut).trim()
    const model = text.slice(cut + 1).trim()
    if (provider === '' || model === '') return null
    return { provider, model }
  }
  if (value !== null && typeof value === 'object') {
    const provider = typeof value.provider === 'string' ? value.provider.trim() : ''
    const model = typeof value.model === 'string' ? value.model.trim() : ''
    if (provider === '' || model === '') return null
    const selection = { provider, model }
    if (typeof value.reasoningEffort === 'string' && value.reasoningEffort.trim() !== '') {
      selection.reasoningEffort = value.reasoningEffort.trim()
    }
    return selection
  }
  return null
}

/**
 * Reduce the Host model catalogue to the flat list the queue offers.
 *
 * The catalogue groups models by provider route, which is exactly the first
 * half of a `provider/model` reference, so the group id names the provider.
 * Each entry carries the provider's registered display name too: one account
 * route and one self-hosted route can both serve `deepseek-v4-pro`, and a
 * picker that only knows the id cannot say which is which without making the
 * reader decode a `provider/model` string.
 * @param {unknown} catalog - `modelController.catalog()` result (on older Hosts,
 *   `sessionController.modelCatalog()`).
 * @returns {{defaultModel: string, models: Array<{label: string, provider: string,
 *   providerName: string, model: string, name: string, defaultEffort: string | null,
 *   efforts: Array<{id: string, name: string}>}>}}
 */
export function flattenCatalog(catalog) {
  const models = []
  const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
  for (const group of groups) {
    const provider = typeof group?.id === 'string' ? group.id.trim() : ''
    if (provider === '') continue
    // A route that registered no name is still headed by something: its id.
    const providerName = typeof group?.name === 'string' && group.name.trim() !== '' ? group.name.trim() : provider
    const entries = Array.isArray(group?.models) ? group.models : []
    for (const entry of entries) {
      const model = typeof entry?.id === 'string' ? entry.id.trim() : ''
      if (model === '') continue
      const efforts = Array.isArray(entry?.reasoning?.efforts) ? entry.reasoning.efforts : []
      models.push({
        label: `${provider}/${model}`,
        provider,
        providerName,
        model,
        name: typeof entry?.name === 'string' && entry.name !== '' ? entry.name : model,
        defaultEffort: typeof entry?.reasoning?.defaultEffort === 'string' ? entry.reasoning.defaultEffort : null,
        efforts: efforts
          .filter(effort => typeof effort?.id === 'string' && effort.id !== '')
          .map(effort => ({
            id: effort.id,
            name: typeof effort?.name === 'string' && effort.name !== '' ? effort.name : effort.id,
          })),
      })
    }
  }
  const defaultReasoningEffort = catalog?.default?.reasoningEffort
  return {
    defaultModel: modelLabel(catalog?.default), models,
    ...(typeof defaultReasoningEffort === 'string' && defaultReasoningEffort ? { defaultReasoningEffort } : {}),
  }
}

/**
 * Read the Host model catalogue, cached for a minute.
 *
 * A Host with no catalogue reader (or one that cannot enumerate models) has no
 * catalogue to offer, which is a different answer from an empty catalogue:
 * callers use `null` to mean "do not show a picker at all".
 * @param {object} ctx - Host context.
 * @param {boolean} [fresh] - Validate writes against the current Host catalogue.
 * @returns {Promise<{defaultModel: string, models: object[]} | null>}
 */
export async function readModelCatalog(ctx, fresh = false) {
  const key = ctx ?? null
  if (!fresh && key !== null) {
    const cached = catalogCache.get(key)
    if (cached !== undefined && Date.now() - cached.at < CATALOG_TTL_MS) return cached.catalog
  }
  // 0.3 moved the Host catalogue from `sessionController.modelCatalog()` to
  // `modelController.catalog()`. Prefer the current owner and keep the previous
  // one as a fallback so a Host on either side of that move keeps its picker.
  for (const [service, method] of [['modelController', 'catalog'], ['sessionController', 'modelCatalog']]) {
    try {
      const controller = ctx?.get?.(service)
      if (typeof controller?.[method] !== 'function') continue
      const raw = await controller[method]()
      if (raw === null || typeof raw !== 'object') continue
      const catalog = flattenCatalog(raw)
      if (key !== null) catalogCache.set(key, { at: Date.now(), catalog })
      return catalog
    } catch {
      // An unavailable reader must not hide the other route to the catalogue.
    }
  }
  return null
}

/**
 * Read the permission presets the Host offers.
 *
 * The catalogue is cheap and local, so it is not cached; a preset the user adds
 * in Host settings must show up in the next panel poll, not a minute later.
 * @param {object} ctx - Host context.
 * @returns {{defaultPreset: string | null, options: Array<{value: string, name: string, description: string}>} | null}
 */
export function readPermissionCatalog(ctx) {
  try {
    const service = ctx?.get?.('permissionPresets')
    if (typeof service?.catalog !== 'function') return null
    const catalog = service.catalog()
    const options = Array.isArray(catalog?.options) ? catalog.options : []
    return {
      defaultPreset: typeof catalog?.defaultPreset === 'string' ? catalog.defaultPreset : null,
      options: options
        .filter(option => typeof option?.value === 'string' && option.value !== '')
        .map(option => ({
          value: option.value,
          name: typeof option?.name === 'string' && option.name !== '' ? option.name : option.value,
          description: typeof option?.description === 'string' ? option.description : '',
        })),
    }
  } catch {
    // `permissionPresets` needs an approval service and a confining shell; a
    // Host missing either reports no presets rather than failing the panel.
    return null
  }
}

/** @typedef {{running: boolean | null, blank: boolean | null, cwd?: string, pending?: boolean, waiting?: boolean, notFound?: boolean,
 * outcome?: 'completed'|'failed', endedAt?: number}} SessionEntry */

function sessionState(session, deliveredAt) {
  if (session?.notFound) return 'notFound'
  if (session?.waiting) return 'waiting'
  if (session?.running === true) return 'running'
  if (session?.blank === true || session?.pending) return 'pending'
  if (session?.outcome) {
    if (session.endedAt != null && session.endedAt < Date.parse(deliveredAt)) return 'pending'
    return session.outcome
  }
  if (session?.running === false && session.blank === false) return 'done'
  return 'unknown'
}

// Only an explicit terminal reason is a result. Inspect a bounded tail of an
// already loaded Session, never open an old conversation to read its messages.
function turnOutcome(events) {
  const event = events?.findLast?.(row => row.type === 'turn/end' || row.type === 'turn/start')
  if (event?.type !== 'turn/end') return
  const reason = event.data?.reason?.kind
  const outcome = reason === 'completed' ? 'completed'
    : ['error', 'aborted', 'max-tokens', 'blocked', 'interrupted'].includes(reason) ? 'failed' : null
  if (outcome && Number.isFinite(event.time)) return { outcome, endedAt: event.time }
}

function sessionHeader(item) {
  const status = item.status ?? item.state
  const active = ['running', 'agent-busy', 'busy'].includes(status)
  const blank = item.blank ?? item.projections?.values?.sessionListMetadata?.blank
  return {
    running: typeof item.running === 'boolean' ? item.running : active ? true : status === 'idle' ? false : null,
    blank: typeof blank === 'boolean' ? blank : null,
    ...(Array.isArray(item.queue) && item.queue.length ? { pending: true } : {}),
    ...(item.pendingInput?.length || status === 'input-required' ? { waiting: true } : {}),
    ...(['failed', 'error', 'completed'].includes(status) ? { outcome: status === 'completed' ? 'completed' : 'failed' } : {}),
    ...(typeof item.cwd === 'string' && item.cwd ? { cwd: item.cwd } : {}),
  }
}

// state() is passive. Its active flag means an Agent is attached, even when
// idle. Neither a nonempty event log nor a charge proves a turn has started.
async function lookupSession(ctx, controller, sessionId, listed, signal) {
  let state
  try {
    state = await controller.state({ sessionId }, signal)
  } catch (error) {
    if (error?.code === 'session/not-found' && !listed?.running) return { ...listed, running: null, blank: null, notFound: true }
    return
  }
  if (!state || signal.aborted) return
  const entry = sessionHeader(state)
  entry.running ??= listed?.running ?? null
  entry.blank ??= listed?.blank ?? null
  if (listed?.cwd) entry.cwd = listed.cwd
  if (!entry.outcome && listed?.outcome && !entry.running) {
    entry.outcome = listed.outcome
    entry.endedAt = listed.endedAt
  }
  if (state.cursor === -1 && entry.blank === null) entry.blank = true
  if (entry.running === false && sessionState(entry) === 'unknown') {
    // DSH's passive state omits blankness. Read just the list projection
    // from a temporary observation, without opening or resuming the session.
    let observation
    try {
      observation = await ctx.get('sessionQuery')?.observeSession?.(sessionId, { signal })
      const blank = observation?.projections?.values?.sessionListMetadata?.blank
      if (typeof blank === 'boolean') entry.blank = blank
    } catch {
      // An idle session with no turn metadata is still inconclusive.
    } finally {
      observation?.[Symbol.dispose]?.()
    }
  }
  return entry
}

/**
 * Read headers once and resolve only incomplete deliveries, newest first.
 * @param {object} ctx - Host context.
 * @param {string[]} [deliveredIds] - Delivered Session ids, oldest first.
 * @param {Set<string>} [checkQueue] - A reused Session can have a queued next turn even after it stopped.
 * @returns {Promise<Map<string, SessionEntry>>}
 */
export async function readSessionIndex(ctx, deliveredIds = [], checkQueue = new Set()) {
  const sessions = new Map()
  let controller
  try {
    controller = ctx?.get?.('sessionController')
  } catch {
    return sessions
  }
  const probe = deliveredIds.length > 0 && typeof controller?.state === 'function'
  // Stay inside the panel's four-second deadline even if a Host ignores abort.
  const deadline = AbortSignal.timeout(3800)
  try {
    if (typeof controller?.list === 'function') {
      const signal = probe ? AbortSignal.timeout(2800) : deadline
      const page = await Promise.race([controller.list({}, signal), once(signal, 'abort').then(() => null)])
      const items = [page?.items, page?.sessions, page?.data?.items, page?.data?.sessions, page].find(Array.isArray)
      for (const item of items ?? []) {
        const id = item?.sessionId ?? item?.id
        if (typeof id !== 'string' || id === '') continue
        sessions.set(id, sessionHeader(item))
      }
    }
  } catch {
    // A failed list need not hide independently readable sessions.
  }
  const delivered = [...new Set(deliveredIds)]
  for (const id of delivered) {
    const entry = sessions.get(id)
    if (sessionState(entry) !== 'done') continue
    try {
      const live = ctx.get('sessions')?.get?.(id)
      if (Number.isSafeInteger(live?.seq) && live.seq > 0)
        Object.assign(entry, turnOutcome(live.snapshotEvents(Math.max(0, live.seq - 8), live.seq)))
    } catch {
      // Older hosts may only offer a list summary. Keep the neutral ended label.
    }
  }
  if (!probe || deadline.aborted) return sessions
  // A running Agent can be blocked on an approval or a user question.
  const ids = delivered.filter(id => {
    const state = sessionState(sessions.get(id))
    return state === 'unknown' || state === 'running' ||
      (checkQueue.has(id) && ['done', 'completed', 'failed'].includes(state))
  })
  // A failed or timed-out follow-up probe must not allow bulk removal
  // solely because an older turn has ended.
  const previous = new Map()
  for (const id of ids) {
    if (!checkQueue.has(id) || !sessions.has(id) || sessions.get(id).running) continue
    const listed = sessions.get(id)
    previous.set(id, listed)
    sessions.set(id, { running: null, blank: null, cwd: listed.cwd })
  }
  if (!ids.length) return sessions
  const worker = async () => {
    while (ids.length && !deadline.aborted) {
      const id = ids.pop()
      try {
        const entry = await lookupSession(ctx, controller, id, previous.get(id) ?? sessions.get(id), deadline)
        if (entry && !deadline.aborted) sessions.set(id, entry)
      } catch {
        // A malformed response or a failed lease release affects only this id.
      }
    }
  }
  const workers = Array.from({ length: Math.min(ids.length, 4) }, worker)
  await Promise.race([Promise.all(workers), once(deadline, 'abort')])
  return sessions
}

/**
 * Take one snapshot of Session state and Session billing.
 *
 * Two bulk reads serve the queue: the Session list says which
 * Sessions are working, and the cost meter's recent-Session ranking says what
 * each one cost. Doing it this way keeps a fifty-row panel from issuing fifty
 * billing calls.
 * @param {object} ctx - Host context.
 * @param {{sessionIndex?: Promise<Map>, freshBilling?: boolean}} [options] - Share a single live list per request.
 * @returns {Promise<{sessions: Map<string, SessionEntry>,
 *   billing: Map<string, {costUsd: number | null, apiCostUsd: number | null}>}>}
 */
export async function readSessionTraces(ctx, { sessionIndex = readSessionIndex(ctx), freshBilling = false } = {}) {
  const cached = ctx && billingCache.get(ctx)
  if (!freshBilling && cached && Date.now() - cached.at < BILLING_TTL_MS) {
    return { sessions: await sessionIndex, billing: cached.billing }
  }
  const billing = new Map()
  if (ctx) billingRequests.set(ctx, billing)
  // Neither receipt source depends on the other. A missing service only
  // removes its own part of the result.

  const readBilling = async () => {
    try {
      const meter = ctx?.get?.('costMeter')
      if (typeof meter?.getTopSessions === 'function') {
        const top = await meter.getTopSessions(300, 'recent', 'desc')
        if (!Array.isArray(top?.sessions)) return
        for (const row of top.sessions) {
          const id = row?.id ?? row?.sessionId
          if (typeof id !== 'string' || id === '') continue
          billing.set(id, {
            costUsd: typeof row?.cost === 'number' && Number.isFinite(row.cost) ? row.cost : null,
            apiCostUsd: typeof row?.apiCost === 'number' && Number.isFinite(row.apiCost) ? row.apiCost : null,
          })
        }
        // Do not overwrite a newer manual refresh with an older slow response.
        if (ctx && billingRequests.get(ctx) === billing) billingCache.set(ctx, { at: Date.now(), billing })
      }
    } catch {
      // A missing receipt must not prevent the panel from displaying the queue.
    }
  }
  const [sessions] = await Promise.all([sessionIndex, readBilling()])
  return { sessions, billing }
}

/**
 * Describe how one delivered task ended.
 *
 * `done` is deliberately a weaker claim than "the task succeeded": the Session
 * stopped working, which is all the Host can say without reading the transcript.
 * @param {object} traces - Snapshot from {@link readSessionTraces}.
 * @param {unknown} sessionId - Session the Host delivered the task into.
 * @param {string} [deliveredAt] - Do not attribute a past turn to a fresh follow-up.
 * @returns {{state: 'running' | 'waiting' | 'pending' | 'done' | 'failed' | 'completed' | 'notFound' | 'unknown', costUsd: number | null,
 *   apiCostUsd: number | null} | null} Null when the Host knows nothing at all.
 */
export function receiptFor(traces, sessionId, deliveredAt) {
  if (typeof sessionId !== 'string' || sessionId === '') return null
  const session = traces?.sessions?.get(sessionId)
  const money = traces?.billing?.get(sessionId)
  if (session === undefined && money === undefined) return null
  return {
    state: sessionState(session, deliveredAt),
    costUsd: money?.costUsd ?? null,
    apiCostUsd: money?.apiCostUsd ?? null,
  }
}

/**
 * How many recent priced runs the budget averages.
 *
 * Five is enough to smooth out one unusually expensive Session while still
 * describing the prices in force today: averaging every run the queue ever
 * delivered would keep quoting last month's price book back at the user.
 */
export const RUN_SAMPLE_LIMIT = 5

/**
 * Average what the most recent tasks actually cost.
 *
 * Only the newest {@link RUN_SAMPLE_LIMIT} priced runs count. Sessions billed
 * nothing are skipped: a task that failed before its first model call would
 * otherwise pull the average towards zero and let the budget admit a batch it
 * cannot pay for. With fewer than the limit available every real sample is
 * used, and the returned `samples` says how many that was, so a caller can
 * report "the last 2 runs" instead of pretending to have five.
 * @param {object} traces - Snapshot from {@link readSessionTraces}.
 * @param {Iterable<string>} sessionIds - Sessions of already delivered tasks, oldest first.
 * @param {number} [limit] - How many of the newest priced runs to average.
 * @returns {{costUsd: number, samples: number} | null} Null when no task has cost anything yet.
 */
export function averageTaskCost(traces, sessionIds, limit = RUN_SAMPLE_LIMIT) {
  // The meter bills an entire session. Use its last delivery when choosing
  // the most recent samples, even when several tasks reused that session.
  const keep = Number.isFinite(limit) ? Math.max(1, Math.round(limit)) : Infinity
  const recent = []
  for (const id of new Set(Array.from(sessionIds).reverse())) {
    // A live or unstarted session may already have a partial bill. Older
    // sessions can disappear from the Host list while their bills remain.
    const session = traces?.sessions?.get(id)
    if (session?.running || session?.blank || session?.pending || session?.waiting || session?.outcome === 'failed') continue
    const cost = traces?.billing?.get(id)?.costUsd
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) continue
    recent.push(cost)
    if (recent.length === keep) break
  }
  if (recent.length === 0) return null
  const total = recent.reduceRight((sum, cost) => sum + cost, 0)
  return { costUsd: total / recent.length, samples: recent.length }
}

/**
 * Pick the latest actual delivery per session, independent of schedule order.
 *
 * A fired task keeps only the Host delivery receipt, so `targetSessionId` is the
 * one durable pointer from a queue entry to the work it caused.
 * @param {ReadonlyArray<object>} tasks - Host schedules or projected queue rows.
 * @returns {Map<string, {task: object, at: number}>} Bill owners keyed by session id.
 */
export function latestSessionDeliveries(tasks) {
  const latest = new Map()
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const id = task?.delivery?.targetSessionId || task?.lastDelivery?.targetSessionId
    if (typeof id !== 'string' || id === '') continue
    const at = Date.parse(task.delivery?.deliveredAt ?? task.lastDelivery?.deliveredAt) || 0
    if (latest.get(id)?.at > at) continue
    // A tie goes to the last occurrence in the host's stable order.
    latest.delete(id)
    latest.set(id, { task, at })
  }
  return latest
}

/** Distinct session ids, oldest final delivery first. */
export function deliveredSessionIds(tasks) {
  return [...latestSessionDeliveries(tasks)].sort((a, b) => a[1].at - b[1].at).map(([id]) => id)
}

/** Read one error as text without letting a non-Error escape. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reach the live Session object the permission service needs.
 *
 * `permissionPresets.set` takes a Session, not an id, and a Session created a
 * moment ago may not be published to the registry until an Agent resolves for
 * it. Resolving is the same work opening the Session in the UI does, so it is
 * only used as a fallback.
 * @param {object} ctx - Host context.
 * @param {string} sessionId - Session to reach.
 * @returns {Promise<object | null>}
 */
async function sessionObject(ctx, sessionId) {
  const sessions = ctx?.get?.('sessions')
  if (sessions === undefined || typeof sessions.get !== 'function') return null
  const lookup = () => {
    try {
      const session = sessions.get(sessionId)
      return !session || (session.id !== undefined && session.id !== sessionId) ? null : session
    } catch {
      return null
    }
  }
  const found = lookup()
  if (found !== null) return found
  const controller = ctx?.get?.('sessionController')
  if (controller === undefined || typeof controller.resolveAgent !== 'function') return null
  try {
    await controller.resolveAgent(sessionId)
  } catch {
    return null
  }
  return lookup()
}

function sameModel(actual, expected) {
  return actual?.provider === expected.provider && actual.model === expected.model &&
    (actual.reasoningEffort ?? undefined) === (expected.reasoningEffort ?? undefined)
}

// An unchanged pin in the schedule title can drift when another client
// edits the live session. Check available readers without reapplying it.
export async function matchesTaskPin(ctx, sessionId, { model, permission }) {
  if (!model && !permission) return true
  if (!sessionId) return false
  try {
    const presets = permission && ctx?.get?.('permissionPresets')
    if (typeof presets?.current === 'function') {
      const session = await sessionObject(ctx, sessionId)
      if (!session || await presets.current(session) !== permission) return false
    }
    const controller = model && ctx?.get?.('sessionController')
    if (typeof controller?.resolveAgent === 'function' && typeof ctx?.get?.('llm')?.resolveCallConfig === 'function') {
      const agent = (await controller.resolveAgent(sessionId))?.agent
      if (agent?.id !== sessionId ||
          (typeof agent.model?.current === 'function' && !sameModel(await agent.model.current(), model))) return false
    }
    return true
  } catch {
    return false
  }
}

// sessionController.selectModel also changes the profile-wide default on
// both supported Hosts. Queue pins belong to this Session only. Use the same
// catalogue and call-config checks before recording a durable selection on
// the resolved Agent. Never replay a failed write through the global picker.
async function selectTaskModel(ctx, controller, sessionId, model) {
  const selection = { provider: model.provider, model: model.model }
  if (model.reasoningEffort) selection.reasoningEffort = model.reasoningEffort
  const llm = ctx?.get?.('llm')
  if (typeof controller?.resolveAgent === 'function' && typeof llm?.resolveCallConfig === 'function') {
    const found = await controller.resolveAgent(sessionId)
    const agent = found?.agent
    if (!agent || agent.id !== sessionId || typeof agent.model?.select !== 'function') {
      throw new Error('cannot resolve the target session')
    }
    const available = typeof llm.isModelInCatalog === 'function'
      ? await llm.isModelInCatalog(model.provider, model.model)
      : typeof llm.listModels === 'function' && (await llm.listModels(model.provider)).some(entry => entry.id === model.model)
    if (!available) throw new Error('model is unavailable')
    await llm.resolveCallConfig(selection)
    if (agent.status === 'running') throw new Error('the target session is running')
    const result = await agent.model.select(selection)
    if (result === false || result?.code || result?.ok === false) throw new Error(result?.code || 'model not applied')
    try {
      return typeof agent.model.current !== 'function' || sameModel(await agent.model.current(), selection)
    } catch {
      return false
    }
  }
  // An older minimal controller may expose only a per-session setter.
  if (typeof controller?.selectModel !== 'function' || ctx?.get?.('agentDefaultModel')?.saveSelection) {
    throw new Error('this Host cannot pin a model to a Session without changing its defaults')
  }
  const result = await controller.selectModel({ sessionId, ...selection })
  if (result === false || result?.code || result?.ok === false) {
    throw new Error(result?.code || 'model not applied')
  }
  return result?.selected === undefined || sameModel(result.selected, selection)
}

/**
 * Write a model and a permission preset onto a Session that already exists.
 *
 * Used twice: once right after the queue creates a pinned task's Session, and
 * again when the user re-pins a task that is already queued. Failures are
 * reported as notes rather than thrown, because the caller decides whether a
 * half-applied pin is worth keeping — it never is, but the caller owns that.
 * @param {object} ctx - Host context.
 * @param {string} sessionId - Session to configure.
 * @param {{model?: object | null, permission?: string | null}} options - What to write. Absent means "leave alone".
 * @returns {Promise<{appliedModel: boolean, appliedPermission: boolean, uncertain?: boolean, notes: string[]}>}
 */
export async function applyTaskPin(ctx, sessionId, options) {
  const notes = []
  const controller = ctx?.get?.('sessionController')
  let appliedModel = false
  let appliedPermission = false

  const model = options?.model ?? null
  if (model !== null && typeof controller?.resolveAgent !== 'function' && typeof controller?.selectModel !== 'function') {
    notes.push('this Host cannot pin a model to a Session')
  } else if (model !== null) {
    try {
      if (!await selectTaskModel(ctx, controller, sessionId, model)) {
        notes.push('could not confirm the session model and thinking mode')
        return { appliedModel: false, appliedPermission: false, uncertain: true, notes }
      }
      appliedModel = true
    } catch (error) {
      notes.push(`model ${modelLabel(model)} was refused: ${messageOf(error)}`)
    }
  }

  const permission = typeof options?.permission === 'string' && options.permission !== '' ? options.permission : null
  if (permission !== null) {
    const service = ctx?.get?.('permissionPresets')
    if (service === undefined || typeof service.set !== 'function') {
      notes.push('this Host has no permission presets')
    } else {
      const session = await sessionObject(ctx, sessionId)
      if (session === null) notes.push('the Session could not be reached to set its permission')
      else {
        try {
          const result = await service.set(session, permission)
          if (result === false || result?.code || result?.ok === false) throw new Error(result?.code || 'permission not applied')
          // The official setter returns void. A reader can still reject an
          // acknowledged write. Never infer a successful rollback from that.
          if ((result?.currentValue !== undefined && result.currentValue !== permission) ||
              !await matchesTaskPin(ctx, sessionId, { permission })) {
            notes.push('could not confirm the session permission')
            return { appliedModel, appliedPermission: false, uncertain: true, notes }
          }
          appliedPermission = true
        } catch (error) {
          notes.push(`permission ${permission} was refused: ${messageOf(error)}`)
        }
      }
    }
  }

  return { appliedModel, appliedPermission, notes }
}

function workspacePathKey(path) {
  if (typeof path !== 'string') return ''
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path)
  const normalized = windows ? path.replaceAll('\\', '/').toLowerCase() : path
  // Trim only the trailing run, in a single pass. Preserve filesystem roots.
  const rootLength = normalized.startsWith('//') ? 2 : windows ? 3 : 1
  let end = normalized.length
  while (end > rootLength && normalized[end - 1] === '/') end--
  return normalized.slice(0, end)
}

// In 0.4 a workspace identifies its default environment. The Host owns the
// starting directory and exposes the other roots as ordered resources. Older
// registries still expose one path directly on the workspace.
export function workspaceDetails(registry, workspace) {
  if (!workspace) return null
  const id = typeof workspace.id === 'string' ? workspace.id : ''
  const env = workspace.defaultEnvironmentId
  const store = registry?.environments
  const path = env ? store?.mainDirectory?.(env) : workspace.path
  if (typeof path !== 'string' || !path || (env && !id)) return null
  const title = typeof workspace.title === 'string' && workspace.title ? workspace.title : path
  if (!env) return { id, title, path }
  const directories = new Set([path])
  for (const resource of store.get?.(env)?.resources ?? []) {
    if (resource?.kind === 'dir' && typeof resource.path === 'string' && resource.path) directories.add(resource.path)
  }
  return { id, title, path, directories: [...directories] }
}

// A selected ID is authoritative. Never pick the first of several projects
// starting in the same directory or silently replace a stale selection.
export async function resolveTaskWorkspace(ctx, cwd, requestedId) {
  const registry = ctx?.get?.('workspaceRegistry')
  if (!registry || (!cwd && !requestedId)) {
    if (requestedId) throw new Error('the selected workspace is unavailable')
    return null
  }
  const path = workspacePathKey(cwd)
  let workspace
  if (requestedId) {
    workspace = typeof registry.get === 'function' ? registry.get(requestedId)
      : registry.list?.()?.find(entry => entry?.id === requestedId)
    if (!workspace && typeof registry.get !== 'function' && !registry.list && cwd) {
      workspace = await registry.resolveByPath?.(cwd)
    }
  } else {
    let matches
    if (typeof registry.findByMainDirectory === 'function') {
      matches = await registry.findByMainDirectory(cwd)
    } else {
      const entries = registry.list?.()
      if (Array.isArray(entries)) matches = entries.filter(entry => {
        try {
          return workspacePathKey(workspaceDetails(registry, entry)?.path) === path
        } catch {
          return false
        }
      })
    }
    if (matches?.length > 1) {
      throw Object.assign(new Error('select a workspace by id for this shared folder'), { code: 'workspace_ambiguous' })
    }
    workspace = matches?.[0]
    if (!workspace && !registry.findByMainDirectory) workspace = await registry.resolveByPath?.(cwd)
  }
  const details = workspaceDetails(registry, workspace)
  if (requestedId && (details?.id !== requestedId || (cwd && workspacePathKey(details.path) !== path))) {
    throw new Error('the selected workspace changed')
  }
  if (workspace?.id && !details) throw new Error('the workspace directory is unavailable')
  return details?.id ? { ...details, entity: workspace } : null
}

/**
 * Create the Session a pinned task will run in, with model and permission set.
 *
 * The schedule service can name a destination and an Agent preset on the Session it
 * creates. A task that pins a model or a permission preset has to own its
 * Session up front. The caller checks both flags and rolls back if a requested
 * setting could not be applied.
 * @param {object} ctx - Host context.
 * @param {{cwd?: string, workspaceId?: string, agentPreset?: string, model?: object | null, permission?: string | null}} options
 *   Session shape the task asked for.
 * @returns {Promise<{sessionId: string | null, appliedModel: boolean, appliedPermission: boolean,
 *   notes: string[]}>} `sessionId` is null when the Session could not be created at all.
 */
export async function prepareTaskSession(ctx, options) {
  const notes = []
  const refuse = () => ({ sessionId: null, appliedModel: false, appliedPermission: false, notes })
  const controller = ctx?.get?.('sessionController')
  if (controller === undefined || typeof controller.create !== 'function') {
    notes.push('this Host has no session controller')
    return refuse()
  }
  const request = {}
  let workspace
  try {
    workspace = await resolveTaskWorkspace(ctx, options?.cwd, options?.workspaceId)
  } catch (error) {
    notes.push('the selected workspace is unavailable')
    return { ...refuse(), code: error?.code === 'workspace_ambiguous' ? error.code : 'workspace_changed' }
  }
  if (workspace) request.workspaceId = workspace.id
  else if (typeof options?.cwd === 'string' && options.cwd !== '') request.cwd = options.cwd
  if (typeof options?.agentPreset === 'string' && options.agentPreset !== '') request.agentPreset = options.agentPreset
  let sessionId = ''
  try {
    const created = await controller.create(request)
    sessionId = typeof created?.sessionId === 'string' ? created.sessionId : ''
  } catch (error) {
    notes.push(`the Session could not be created: ${messageOf(error)}`)
    return refuse()
  }
  if (sessionId === '') {
    notes.push('the Host created no Session')
    return refuse()
  }

  if (workspace) {
    try {
      // The official controller attaches synchronously. A controller with an
      // explicit, empty membership list must confirm the join before pinning.
      const { entity: live } = await resolveTaskWorkspace(ctx, workspace.path, workspace.id)
      if (Array.isArray(live.sessionIds) && !live.sessionIds.includes(sessionId)) {
        await live.attachSession(sessionId)
        if (!live.sessionIds.includes(sessionId)) throw new Error('workspace attachment failed')
      }
    } catch {
      notes.push('the new Session could not join the selected workspace')
      return { ...refuse(), code: 'workspace_changed', sessionId }
    }
  }
  const applied = await applyTaskPin(ctx, sessionId, options)
  notes.push(...applied.notes)
  return { sessionId, appliedModel: applied.appliedModel, appliedPermission: applied.appliedPermission, notes,
    ...(workspace?.directories ? { workspaceId: workspace.id, cwd: workspace.path } : {}),
  }
}
