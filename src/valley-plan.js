/**
 * Batch planning for the valley queue: decide which upcoming window every task
 * starts in, so a batch larger than one window spills into the following
 * windows instead of waiting a whole day for the next single window.
 *
 * The planner is pure: it only reads the configured windows and the clock, and
 * returns the exact instants the caller will arm as `at` schedule tasks.
 */
import { continuousValleyEnd, dayMatches } from './valley-window.js'

/** How many upcoming windows one batch may occupy. */
export const MAX_HORIZON_WINDOWS = 14

/**
 * Slots still available in one window that begins at `startMs`.
 * @param {number} startMs - First instant a task may start.
 * @param {number} endMs - Window end.
 * @param {number} staggerMs - Delay between two starts.
 * @param {number} minRemainingMs - Time that must stay after the last start.
 * @returns {number} How many tasks fit, possibly zero.
 */
export function windowCapacity(startMs, endMs, staggerMs, minRemainingMs) {
  const latest = Math.min(endMs - 1, endMs - minRemainingMs)
  if (startMs > latest) return 0
  return Math.floor((latest - startMs) / Math.max(1, staggerMs)) + 1
}

/**
 * Project one instant through a zone offset onto an absolute instant.
 *
 * The offset is sampled from a nearby instant and the sum is rechecked once, so
 * a daylight-saving change between the two instants is corrected without a
 * general iteration.
 * @param {number} wallMs - Instant read as a wall-clock value.
 * @param {number} anchorMs - Instant whose zone offset applies.
 * @param {(ms: number, timeZone: string) => number} offsetOf - Zone offset reader.
 * @param {string} timeZone - IANA zone name.
 * @returns {number} Absolute instant.
 */
function shift(wallMs, anchorMs, offsetOf, timeZone) {
  const shifted = wallMs - offsetOf(anchorMs, timeZone)
  return wallMs - offsetOf(shifted, timeZone)
}

/** `flat` already is a day number in milliseconds, so one day is one UTC step. */
const ONE_DAY = 86_400_000

/**
 * Keep every start inside its own half-open rule, but reserve time only
 * before a real change to peak pricing. Limit the walk even for 24/7 rules.
 */
export function reservedTailMs(endMs, marginMs, windows, timeZone) {
  if (marginMs <= 1) return 1
  if (!windows?.length || !timeZone) return marginMs
  if (marginMs > 2 * ONE_DAY) return Infinity
  const nextEnd = continuousValleyEnd(endMs, endMs + marginMs, windows, timeZone)
  return Math.max(1, marginMs - ((nextEnd ?? endMs) - endMs))
}

/**
 * How many days a weekday-aware search sweeps before giving up.
 *
 * The planner looks for the next window from every calendar day it walks
 * through, so a bounded sweep is what keeps it from hunting for a window that
 * the configuration cannot produce (for example, weekdays that parse to none).
 *
 * The sweep is a whole month rather than a week so a dated window — a public
 * holiday priced as off-peak all day — is still found when it sits a few weeks
 * out. A recurring window is unaffected: it is found on its first matching day.
 */
const SEARCH_DAYS = 31

/**
 * Turn one normalized window body into an absolute span, either containing the
 * cursor instant or the first span that starts after it.
 * @param {number} cursorMs - Instant to search from.
 * @param {{start: {hour: number, minute: number, second?: number}, end: {hour: number, minute: number, second?: number}, weekdays: number[], dates?: string[]}} window - Normalized window.
 * @param {string} timeZone - IANA zone name.
 * @param {(ms: number, timeZone: string) => number} offsetOf - Zone offset reader.
 * @param {{day: number, weekday: number}} localDay - Calendar day of the cursor.
 * @param {(year: number, month: number, day: number, delta: number) => {year: number, month: number, day: number, weekday: number, flat: number}} civilDay - Day arithmetic.
 * @returns {{start: number, end: number, containsCursor: boolean} | null} Absolute span, or null within the search range.
 */
function spanOf(cursorMs, window, timeZone, offsetOf, localDay, civilDay) {
  const startOffset = window.start.hour * 3_600_000 + window.start.minute * 60_000 + (window.start.second ?? 0) * 1000
  const endOffset = window.end.hour * 3_600_000 + window.end.minute * 60_000 + (window.end.second ?? 0) * 1000
  const crossesMidnight = endOffset <= startOffset
  for (let delta = -1; delta <= SEARCH_DAYS; delta++) {
    const day = civilDay(localDay.year, localDay.month, localDay.day, delta)
    if (!dayMatches(window, day)) continue
    const dayStart = shift(day.flat, cursorMs, offsetOf, timeZone)
    const start = shift(day.flat + startOffset, dayStart, offsetOf, timeZone)
    const end = shift(day.flat + endOffset + (crossesMidnight ? ONE_DAY : 0), start, offsetOf, timeZone)
    const endingAfterCursor = end > cursorMs
    const containing = start <= cursorMs && endingAfterCursor
    const following = start > cursorMs
    if (containing || following) return { start, end, containsCursor: containing }
  }
  return null
}

/**
 * Find the span the cursor falls in, or the first one after it.
 * @param {number} cursorMs - Instant to search from.
 * @param {ReturnType<typeof import('./valley-window.js').normalizeWindows>} windows - Normalized windows.
 * @param {string} timeZone - IANA zone name.
 * @param {(ms: number, timeZone: string) => number} offsetOf - Zone offset reader.
 * @param {(ms: number, timeZone: string) => {year: number, month: number, day: number, weekday: number, flat: number}} dayOf - Calendar day reader.
 * @param {(year: number, month: number, day: number, delta: number) => {year: number, month: number, day: number, weekday: number, flat: number}} civilDay - Day arithmetic.
 * @returns {{start: number, end: number, containsCursor: boolean} | null} Selected span.
 */
function windowFrom(cursorMs, windows, timeZone, offsetOf, dayOf, civilDay) {
  const localDay = dayOf(cursorMs, timeZone)
  let best = null
  for (const window of windows) {
    const span = spanOf(cursorMs, window, timeZone, offsetOf, localDay, civilDay)
    if (span === null) continue
    if (best === null) {
      best = span
      continue
    }
    // Overlapping windows resolve the same way `valleyState` resolves them: the
    // span that ends last wins while the cursor is inside it. Two rules here and
    // there meant the panel could announce one window's end while the planner was
    // still filling another's seats.
    if (span.containsCursor !== best.containsCursor) {
      if (span.containsCursor) best = span
    } else if (span.containsCursor) {
      if (span.end > best.end) best = span
    } else if (span.start < best.start || (span.start === best.start && span.end > best.end)) {
      best = span
    }
  }
  return best
}

/**
 * Plan one batch across the upcoming windows.
 * @param {object} options - Planning input.
 * @param {number} options.nowMs - Current instant.
 * @param {number} options.count - Number of tasks to place.
 * @param {ReturnType<typeof import('./valley-window.js').normalizeWindows>} options.windows - Normalized windows.
 * @param {string} options.timeZone - IANA zone name.
 * @param {number} options.staggerSeconds - Delay between two starts.
 * @param {number} options.minLeadSeconds - Lead time required before the first start.
 * @param {number} options.minWindowRemainingSeconds - Time that must stay after the last start.
 * @param {number} [options.maxPerWindow=0] - Per-window cap; zero derives the cap from the window length.
 * @param {(ms: number, timeZone: string) => number} options.offsetOf - Zone offset reader.
 * @param {(ms: number, timeZone: string) => {year: number, month: number, day: number, weekday: number, flat: number}} options.dayOf
 *   Calendar day reader.
 * @param {(year: number, month: number, day: number, delta: number) => {year: number, month: number, day: number, weekday: number, flat: number}} options.civilDay
 *   Day arithmetic.
 * @returns {{slots: Array<{at: number, windowStart: number, windowEnd: number}>,
 *   windows: Array<{start: number, end: number, capacity: number}>, shortfall: number}}
 *   Planned slots in start order, the windows they use, and how many tasks did not fit.
 */
export function planBatch(options) {
  const slots = []
  const windows = []
  for (const { at, windowStart, windowEnd, step, capacity } of planWindows(options)) {
    windows.push({ start: at, end: windowEnd, capacity })
    for (let offset = 0; offset < capacity; offset++) {
      slots.push({ at: at + offset * step, windowStart, windowEnd })
    }
  }
  return { slots, windows, shortfall: Math.max(0, Math.round(options.count) - slots.length) }
}

/** Walk only as far as the caller needs. A single-slot preview usually stops after one window. */
export function *planWindows(options) {
  const staggerMs = Math.max(1000, Math.round(options.staggerSeconds * 1000))
  const minLeadMs = Math.max(0, Math.round(options.minLeadSeconds * 1000))
  const minRemainingMs = Math.max(0, Math.round(options.minWindowRemainingSeconds * 1000))
  const maxPerWindow = Number.isFinite(options.maxPerWindow) ? Math.max(0, Math.round(options.maxPerWindow)) : 0

  let remaining = Math.max(0, Math.round(options.count))
  let cursor = options.nowMs
  let lastAt = Number.NEGATIVE_INFINITY

  for (let index = 0; remaining > 0 && index < MAX_HORIZON_WINDOWS; index++) {
    const window = windowFrom(
      cursor, options.windows, options.timeZone,
      options.offsetOf, options.dayOf, options.civilDay,
    )
    if (window === null) {
      // The sweep covers the calendar days around the cursor, so a window on a
      // later weekday is still ahead: move the cursor a day and retry. Without
      // that, a weekday-limited configuration would look empty after one day.
      cursor += ONE_DAY
      continue
    }
    const start = Math.max(cursor, window.start, options.nowMs + minLeadMs, lastAt + staggerMs)
    const tailMs = reservedTailMs(window.end, minRemainingMs, options.windows, options.timeZone)
    let capacity = windowCapacity(start, window.end, staggerMs, tailMs)
    if (maxPerWindow > 0) capacity = Math.min(capacity, maxPerWindow)
    capacity = Math.min(capacity, remaining)
    if (capacity > 0) {
      yield { at: start, windowStart: window.start, windowEnd: window.end, step: staggerMs, capacity, tailMs }
      lastAt = start + (capacity - 1) * staggerMs
      remaining -= capacity
    }
    // The end is exclusive, so an adjacent window can start at this exact instant.
    cursor = window.end
  }
}

