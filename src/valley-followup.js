// A follow-up addresses an existing Session. The caller verifies the delivery
// record and the budget. Only prompt() may activate the Session.
const UNAVAILABLE = 'followup_unavailable'
const UNCONFIRMED = 'followup_unconfirmed'
const UNCERTAIN = 'followup_uncertain'

// On 0.4 the prompt signal guards admission only. Bound our own wait too:
// cancellation after admission starts cannot prove the message was rejected.
async function bounded(ms, operation) {
  const controller = new AbortController()
  let timer
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Session request timed out'))
        controller.abort()
      }, ms)
    })
    return await Promise.race([deadline, operation(controller.signal)])
  } finally {
    clearTimeout(timer)
  }
}

function archiveCheck(ctx, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.trim() !== sessionId) return UNAVAILABLE
  const ids = ctx.get('workspaceRegistry')?.archivedSessionIds
  if (!Array.isArray(ids)) return UNCONFIRMED
  return ids.includes(sessionId) ? UNAVAILABLE : null
}

function eligibility(entry) {
  // A rewind can have a parent and still be an ordinary conversation.
  if (entry.origin === 'subagent' || entry.delegationDepth > 0 || entry.archived === true) return UNAVAILABLE
  if (entry.formatStatus === 'migration-required') return UNAVAILABLE
  return null
}

async function inspectTarget(ctx, sessionId, signal) {
  // As in DSH's scheduler, prefer an attached header or a single stored
  // header. Neither involves resolving an Agent or loading the conversation.
  const live = ctx.get('sessions')?.get?.(sessionId)
  const persistence = live ? null : ctx.get('sessionPersistence')
  if (live || typeof persistence?.stat === 'function') {
    const record = live ?? await persistence.stat(sessionId, { signal })
    if (record === undefined || record?.formatStatus === 'migration-required') return UNAVAILABLE
    if (record?.header?.id !== sessionId) return UNCONFIRMED
    return record.header.cwd ? eligibility(record.header) : UNAVAILABLE
  }

  // Hosts exposing only the controller omit identity and delegation from
  // passive state(). A missing list row alone cannot establish deletion.
  const controller = ctx.get('sessionController')
  if (typeof controller?.state === 'function') {
    const state = await controller.state({ sessionId }, signal)
    if (typeof state?.running !== 'boolean') return UNCONFIRMED
    if ((state.sessionId ?? state.id ?? sessionId) !== sessionId) return UNCONFIRMED
    const problem = eligibility(state)
    if (problem) return problem
  }
  signal.throwIfAborted()
  const page = await controller?.list?.({}, signal)
  const items = [page?.items, page?.sessions, page?.data?.items, page?.data?.sessions, page].find(Array.isArray)
  const matches = items?.filter(item => (item?.sessionId ?? item?.id) === sessionId)
  return matches?.length === 1 ? eligibility(matches[0]) : UNCONFIRMED
}

/** Return null only when the original conversation is eligible for a follow-up. */
export async function checkFollowupSession(ctx, sessionId) {
  try {
    return archiveCheck(ctx, sessionId)
      ?? await bounded(4_000, signal => inspectTarget(ctx, sessionId, signal))
      ?? archiveCheck(ctx, sessionId)
  } catch (error) {
    return error?.code === 'session/not-found' ? UNAVAILABLE : UNCONFIRMED
  }
}

/** Queue one next-turn message and wait only for the Host's acceptance receipt. */
export async function sendFollowup(ctx, sessionId, text, requestId) {
  let submitted = false
  try {
    const problem = archiveCheck(ctx, sessionId)
    if (problem) return { code: problem }
    const controller = ctx.get('sessionController')
    if (typeof controller?.prompt !== 'function' || typeof text !== 'string' || !text.trim() ||
        typeof requestId !== 'string' || !requestId.trim()) return { code: UNCONFIRMED }
    const result = await bounded(15_000, signal => {
      submitted = true
      return controller.prompt({
        sessionId, requestId, mode: 'queue', content: [{ type: 'text', text }],
      }, signal)
    })
    if (result?.accepted === true) return { ok: true }
    return { code: result?.accepted === false ? UNCONFIRMED : UNCERTAIN }
  } catch (error) {
    if (error?.code === 'session/not-found') return { code: UNAVAILABLE }
    if (!submitted || ['session/agent-busy', 'session/writer-held', 'gateway/bad-request'].includes(error?.code)) {
      return { code: UNCONFIRMED }
    }
    return { code: UNCERTAIN }
  }
}
