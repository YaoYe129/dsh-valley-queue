/**
 * The client half is a single file built for the Host's module loader, so the
 * test drives the real component tree through a fake React. Nothing here knows
 * about the stylesheet: the contract under test is the DOM the page renders and
 * the requests it sends (谷价队列-重构Agent指令 §8).
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

/* ------------------------------------------------------------------ */
/* a React small enough to run the page                                */
/* ------------------------------------------------------------------ */

function fakeReact(state) {
  const flatChildren = children => {
    const out = []
    const push = value => {
      if (Array.isArray(value)) value.forEach(push)
      else if (value !== null && value !== undefined && value !== false && value !== true) out.push(value)
    }
    children.forEach(push)
    return out
  }
  return {
    createElement(type, props, ...children) {
      const merged = { ...(props ?? {}) }
      const list = flatChildren(children)
      if (list.length === 1) merged.children = list[0]
      else if (list.length > 1) merged.children = list
      if (typeof type !== 'function') return { type, props: merged }
      // Inserting a row or inspector must not shift the hooks of its siblings.
      const group = state.scope + type.name + ':'
      const index = state.instances.get(group) ?? 0
      state.instances.set(group, index + 1)
      const scope = group + (merged.key ?? index) + '/'
      return { type, props: merged, render() {
        const { scope: parent, cursor, refCursor } = state
        Object.assign(state, { scope, cursor: 0, refCursor: 0 })
        try { return type(merged) }
        finally { Object.assign(state, { scope: parent, cursor, refCursor }) }
      } }
    },
    useState(initial) {
      const index = state.scope + state.cursor++
      if (!(index in state.slots)) state.slots[index] = typeof initial === 'function' ? initial() : initial
      const set = value => {
        const previous = state.slots[index]
        state.slots[index] = typeof value === 'function' ? value(previous) : value
        state.rerender = true
      }
      return [state.slots[index], set]
    },
    useRef(initial) {
      const index = state.scope + state.refCursor++
      if (!(index in state.refs)) state.refs[index] = { current: initial }
      return state.refs[index]
    },
    useCallback(callback) {
      const index = state.scope + state.cursor++
      if (!(index in state.callbacks)) state.callbacks[index] = callback
      return state.callbacks[index]
    },
    useLayoutEffect(effect, deps) {
      const index = state.scope + state.cursor++
      const before = state.slots[index]
      if (before && deps?.every((value, i) => Object.is(value, before[i]))) return
      state.slots[index] = deps
      state.effects.push(effect)
    },
    useEffect(effect) {
      const index = state.scope + state.cursor++
      if (state.mounted.has(index)) return
      state.mounted.add(index)
      state.effects.push(effect)
    },
  }
}

const isElement = node => node !== null && typeof node === 'object' && node.type !== undefined
// A second query against the same tree must not allocate another set of hooks.
const resolved = new WeakMap()

/** Every element and text node of a tree, component functions resolved. */
function flat(node, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) {
    node.forEach(child => flat(child, out))
    return out
  }
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (!isElement(node)) return out
  if (typeof node.type === 'function') {
    if (!resolved.has(node)) resolved.set(node, node.render())
    flat(resolved.get(node), out)
    return out
  }
  out.push(node)
  flat(node.props?.children, out)
  return out
}

/** All rendered text, with components resolved and arrays flattened. */
function textOf(node) {
  return flat(node)
    .filter(entry => typeof entry === 'string')
    .join(' ')
    .replace(/\s+/g, ' ')
}

const nodes = tree => flat(tree).filter(entry => typeof entry !== 'string' && typeof entry.type === 'string')

function clickable(tree, label) {
  // Use exact labels before partial matches for buttons with counts.
  const buttons = nodes(tree).filter(node => typeof node.props?.onClick === 'function')
  const exact = buttons.find(node => textOf(node) === label || node.props['aria-label'] === label)
  for (const node of exact ? [exact] : buttons) {
    const own = textOf(node.props?.children ?? null)
    const aria = node.props?.['aria-label'] ?? ''
    if (own.includes(label) || aria.includes(label)) {
      node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: { value: '' } })
      return node
    }
  }
  throw new Error(`no clickable element matching ${label}\n${textOf(tree)}`)
}

function byAria(tree, label) {
  const found = nodes(tree).find(node => String(node.props?.['aria-label'] ?? '').includes(label))
  assert.ok(found, `expected an aria-label matching ${label}`)
  return found
}

function rowOf(tree, name) {
  const found = nodes(tree).find(node => String(node.props?.className ?? '').includes('vq-trow') && textOf(node).includes(name))
  assert.ok(found, `expected a task row for ${name}`)
  return found
}

const PAYLOAD = {
  window: {
    nowLocal: '2026-11-19 08:10',
    policy: { maxQueued: 40, dailyBudgetUsd: 10 },
    timeZone: 'Asia/Shanghai',
    insideValley: true,
    hoursOrigin: 'auto',
    windows: [
      { start: '00:30', end: '08:30' },
      { start: '00:00', end: '00:00', dates: ['2026-11-18'] },
    ],
    // The Host names the closing instant `endsAtLocal` (`windowInfo` in index.js).
    // A fixture that says `endLocal` hides a client that reads the wrong field,
    // because `insideValley` still drives the pill on its own.
    currentValley: { startLocal: '2026-11-19 00:30', endsAtLocal: '2026-11-19 08:30', secondsRemaining: 1200, capacityRemaining: 3 },
    nextValley: { startLocal: '2026-11-19 12:00', endsAtLocal: '2026-11-19 18:00', capacity: 5 },
  },
  queue: {
    titlePrefix: '【谷价】',
    clearRevision: 'c'.repeat(64),
    activeCount: 2,
    // Averaged from real finished runs. Null here would mean "nothing has
    // finished yet", which the panel must render as no price at all.
    estimate: { costUsd: 1.2, samples: 3 },
    nextSlot: { at: '2026-11-19T04:00:00.000Z', atLocal: '2026-11-19 12:00', windowStartLocal: '2026-11-19 00:30', windowEndLocal: '2026-11-19 08:30' },
    summary: {
      budget: {
        spentTodayUsd: 7.96,
        dailyBudgetUsd: 10,
        remainingUsd: 2.04,
        averageRunCostUsd: 1.2,
        runSamples: 3,
        affordableTasks: 1,
      },
    },
    items: [
      {
        id: 'schedule-1',
        removeRevision: 'a'.repeat(64),
        status: 'active',
        title: '【谷价】写周报',
        prompt: '整理本周进展',
        scheduledAtLocal: '2026-11-19 12:10',
        model: 'deepseek/deepseek-reasoner',
        permission: 'read-only',
        sessionId: 'session-abc',
        cwd: 'O:\\work',
        agentPreset: 'default',
      },
      {
        id: 'schedule-2',
        status: 'ended',
        title: '【谷价】跑测试',
        prompt: '跑全部测试',
        receipt: { state: 'done', costUsd: 0.42 },
        delivery: { deliveredAtLocal: '2026-11-19 07:40', targetSessionId: 'session-xyz' },
      },
    ],
  },
  choices: {
    /* Two providers, and one of them twice: the picker's job is to say which
       route a model arrives on, so a fixture with one provider cannot tell a
       grouped list from a flat one. `providerName` is the group's registered
       name; `deepseek-account` states its id, and the panel names it the way
       the composer does. */
    models: [
      { value: 'deepseek-account/DeepSeek-V4-Pro', name: 'DeepSeek-V4-Pro', provider: 'deepseek-account', providerName: 'deepseek-account', model: 'DeepSeek-V4-Pro' },
      { value: 'workbuddy/hy4std', name: 'Hy4 · x0.29', provider: 'workbuddy', providerName: 'WorkBuddy', model: 'hy4std' },
      { value: 'workbuddy/glm-5.4', name: 'GLM 5.4', provider: 'workbuddy', providerName: 'WorkBuddy', model: 'glm-5.4' },
    ],
    /* The Host reports preset keys with no labels of their own; the last entry
       is a preset the panel has never heard of, which keeps its given name. */
    permissions: [
      { value: 'read-only', name: 'read-only', description: '' },
      { value: 'workspace-write', name: 'workspace-write', description: '' },
      { value: 'danger-full-access', name: 'danger-full-access', description: '' },
      { value: 'auto', name: 'auto', description: '' },
      { value: 'audit-only', name: 'Audit only', description: 'Only reads the repository.' },
    ],
  },
  /* The workspace picker reads these off the same /state poll: the Host hands
     over the registered workspaces, its default folder, and whether an OS
     folder chooser exists at all. */
  workspaces: [
    { id: 'ws-1', title: '插件', path: 'O:\\示例工程\\插件' },
    { id: 'ws-2', title: 'default-workspace', path: 'C:\\Users\\Example\\Documents\\deepseek-harness\\default-workspace' },
  ],
  defaultDirectory: 'C:\\Users\\Example\\Documents\\deepseek-harness\\default-workspace',
  canPickDirectory: true,
}

function acceptedTask() {
  return { ok: true, result: {
    timeZone: 'Asia/Shanghai', scheduledCount: 1, unscheduledCount: 0, shortfall: 0, unscheduled: [],
    scheduled: [{ id: 'schedule-3', taskNumber: 1, scheduledAt: '2026-11-19T04:00:00.000Z',
      scheduledAtLocal: '2026-11-19 12:00:00 (Asia/Shanghai)' }],
  } }
}

/* ------------------------------------------------------------------ */
/* mounting the page                                                   */
/* ------------------------------------------------------------------ */

let moduleCounter = 0

/**
 * The page keeps a 1 s tick (which is also what decides when to read again). Left
 * running it would keep the node process alive after the tests finish, so intervals
 * are recorded instead of armed: a test that cares about the read cadence fires one
 * tick by hand, and every other test leaves it alone.
 */
const realSetTimeout = globalThis.setTimeout
const intervals = []
globalThis.setInterval = (fn, ms) => {
  intervals.push({ fn, ms })
  return intervals.length
}

// Exercise the list's existing interactions in their own view. Use the normal
// storage key so that failures to restore the saved view also break these tests.
function mountList(options = {}) {
  const storage = options.storage ?? new Map()
  storage.set('vq-view', 'list')
  return mount({ ...options, storage })
}

async function mount(options = {}) {
  const calls = []
  const opened = []
  const storage = options.storage ?? new Map()
  const freshState = () => ({ scope: '', instances: new Map(), cursor: 0, refCursor: 0,
    slots: {}, refs: {}, callbacks: {}, mounted: new Set(), effects: [], rerender: false })
  const state = freshState()
  const cleanups = []

  const respond = options.respond ?? (call => call.url.endsWith('/enqueue') ? acceptedTask() : PAYLOAD)
  const fetchImpl = async (url, init) => {
    const call = { url: String(url), method: init?.method ?? 'GET', body: init?.body ?? null }
    calls.push(call)
    /* Awaited, so a test can hold one answer back and prove the panel keeps the
       newest one — an immediate resolve behaves exactly as before. */
    const payload = await respond(call, init)
    if (payload instanceof Response) return payload
    return { ok: true, status: 200, json: async () => payload }
  }

  const realFetch = globalThis.fetch
  let exported = null
  globalThis.fetch = fetchImpl
  globalThis.window = {
    __ModuleLoader__: { load: spec => { exported = spec.factory(() => fakeReact(state)) } },
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
    },
  }
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({ setAttribute() {}, appendChild() {}, textContent: '' }),
    head: { appendChild() {} },
    createTextNode: value => value,
    documentElement: { setAttribute() {} },
  }

  try {
    const url = new URL(`../client.js?v=${moduleCounter++}`, import.meta.url)
    await import(url.href)
  } finally {
    /* the page fetches on every render, so the fake stays installed; the next
       mount replaces it and the process ends with the last one in place */
  }
  assert.ok(exported, 'client.js must register itself with the module loader')
  /* Cordis refuses an undeclared service read, and the sidebar resolves our
     panel label inside its locale subscriber: a missing "locale" here makes the
     row vanish with "cannot get property locale without inject" in the console. */
  for (const service of ['slots', 'locale']) {
    assert.ok(
      Array.isArray(exported.inject) && exported.inject.includes(service),
      `the client plugin must declare the "${service}" service it reads`,
    )
  }

  const registered = []
  const disposers = []
  const idle = []
  window.requestIdleCallback = fn => idle.push(fn)
  window.cancelIdleCallback = id => { idle[id - 1] = null }
  const ctx = {
    locale: { getLocale: () => options.locale ?? 'zh-CN' },
    effect: effect => { disposers.push(effect()); return () => {} },
    get: name => {
      if (name === 'uiWorkspace') return Object.hasOwn(options, 'uiWorkspace')
        ? options.uiWorkspace : { openSession: id => opened.push(id) }
      /* The model catalog is read through the same service lookup the panel uses,
         so a test can hand over provider names exactly as a real Host does. */
      if (name === 'remote') return options.remote
      return undefined
    },
    inject: (_name, callback) => callback(),
    slots: {
      inject: (_name, callback) => callback(),
      register: (definition, component) => { registered.push({ definition, component }) },
    },
  }
  exported.apply(ctx)
  assert.equal(registered.length, 2, 'the plugin registers a sidebar row and a main panel')
  const page = registered[1].component

  const render = async () => {
    let tree = null
    for (let attempt = 0; attempt < 8; attempt += 1) {
      state.cursor = 0
      state.refCursor = 0
      state.instances.clear()
      state.rerender = false
      tree = page(registered[1].definition.inject())
      if (options.panel) tree.props.ref.current = options.panel(tree)
      const effects = state.effects.splice(0)
      for (const effect of effects) {
        const cleanup = effect()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
      await new Promise(resolve => realSetTimeout(resolve, 2))
      if (!state.rerender) break
    }
    return tree
  }

  const settle = () => new Promise(resolve => realSetTimeout(resolve, 12))
  const runIdle = () => { for (const fn of idle.splice(0)) fn?.() }
  if (options.beforeMount) {
    runIdle()
    await settle()
    options.beforeMount(calls)
  }
  const close = () => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    Object.assign(state, freshState())
  }
  const host = {
    sidebarIcon: registered[0].component,
    state,
    calls,
    opened,
    storage,
    render,
    settle,
    runIdle,
    close,
    dispose: () => { for (const dispose of disposers.splice(0)) dispose?.() },
    async reopen() {
      close()
      host.tree = await render()
    },
    text: () => textOf(host.tree),
    async act(fn) {
      fn()
      host.tree = await render()
      await settle()
      host.text = () => textOf(host.tree)
      host.text()
      return host.tree
    },
    tree: await render(),
  }
  host.text = () => textOf(host.tree)
  return host
}

/* ------------------------------------------------------------------ */
/* the dashboard                                                       */
/* ------------------------------------------------------------------ */

/** Hold individual parts of the initial response, including across a UTF-8 boundary. */
function panelStream(extra = {}) {
  let channel
  const response = new Response(new ReadableStream({ start(controller) { channel = controller } }), {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
  })
  const send = value => {
    const bytes = new TextEncoder().encode(JSON.stringify(value) + '\n')
    const split = bytes.findIndex(byte => byte >= 0xe0) + 1
    channel.enqueue(bytes.slice(0, split))
    channel.enqueue(bytes.slice(split))
  }
  const { choices, ...state } = PAYLOAD
  send({ ok: true, ...state, ...extra, queue: {
    ...state.queue, summary: { budget: null }, estimate: null,
    items: state.queue.items.map(({ receipt, ...item }) => item),
  } })
  return {
    response, choices: () => send({ choices }),
    costs: () => send({ costs: {
      budget: PAYLOAD.queue.summary.budget, estimate: PAYLOAD.queue.estimate,
      receipts: [['schedule-2', PAYLOAD.queue.items[1].receipt]],
    } }),
    close: () => channel.close(),
  }
}

test('reopening a fresh queue keeps its clock and the original poll deadline without another read', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const page = await mountList()
  const preferences = [...page.storage]
  now += 3000
  await page.reopen()
  assert.equal(page.calls.length, 1)
  assert.match(page.text(), /写周报/)
  assert.match(page.text(), /00:19:57/)
  assert.doesNotMatch(page.text(), /正在读取队列|正在同步/)
  const timer = intervals.findLast(entry => entry.ms === 1000)
  now += 1100
  await page.act(timer.fn)
  assert.equal(page.calls.length, 2)
  assert.deepEqual([...page.storage], preferences)
  assert.doesNotMatch(JSON.stringify([...page.storage]), /整理本周进展|session-abc/)
})

test('an older snapshot stays readable and read-only while the return visit checks the host', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  let release
  let count = 0
  const page = await mountList({ respond: () => ++count === 1 ? PAYLOAD : new Promise(resolve => { release = resolve }) })
  now += 34_000
  await page.reopen()
  assert.equal(page.calls.length, 2)
  assert.match(page.text(), /写周报/)
  assert.match(page.text(), /正在同步.*上次同步 08:10:00/)
  assert.match(page.text(), /00:19:26/)
  assert.doesNotMatch(page.text(), /正在读取队列|已连接/)
  assert.equal(byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled, true)
  assert.equal(component(page, 'vq-balance').props.disabled, true)
  const next = structuredClone(PAYLOAD)
  next.queue.items[0].title = '新排期'
  next.window.nowLocal = '2026-11-19 08:10:35'
  await page.act(() => release(next))
  assert.match(page.text(), /新排期.*已连接.*上次同步 08:10:35/)
  assert.doesNotMatch(page.text(), /写周报|正在同步/)
  assert.ok(!byAria(rowOf(page.tree, '新排期'), '暂停').props.disabled)
  assert.ok(!component(page, 'vq-balance').props.disabled)
})

test('a due window triggers a recheck before the original polling deadline', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const ending = structuredClone(PAYLOAD)
  ending.window.currentValley.secondsRemaining = 2
  const page = await mountList({ respond: () => ending })
  now += 2100
  await page.reopen()
  assert.equal(page.calls.length, 2)
})

test('a failed return check keeps the queue read-only until retry, and denied access hides it', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  let result = PAYLOAD
  const page = await mountList({ respond: () => {
    if (!result) throw new Error('offline')
    return result
  } })
  now += 16_000
  result = null
  await page.reopen()
  assert.match(page.text(), /正在显示上次同步的数据/)
  assert.doesNotMatch(page.text(), /已连接|正在同步/)
  assert.equal(byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled, true)
  await page.reopen()
  assert.equal(byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled, true)
  result = PAYLOAD
  await page.act(() => clickable(page.tree, '重试'))
  assert.ok(!byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled)
  now += 16_000
  result = new Response('{}', { status: 403 })
  await page.reopen()
  assert.doesNotMatch(page.text(), /写周报|已连接/)
  assert.match(page.text(), /暂时无法读取队列/)
  result = null
  await page.reopen()
  assert.doesNotMatch(page.text(), /写周报/)
})

test('a pending write invalidates the snapshot, including reads made before it settles', async () => {
  let finishWrite
  let reads = 0
  let finishRead
  const page = await mountList({ respond: call => {
    if (call.url.endsWith('/pause')) return new Promise(resolve => { finishWrite = resolve })
    if (++reads === 1) return PAYLOAD
    return new Promise(resolve => { finishRead = resolve })
  } })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '暂停'))
  await page.reopen()
  assert.match(page.text(), /正在读取队列/)
  await page.act(() => finishRead(PAYLOAD))
  await page.reopen()
  assert.match(page.text(), /正在读取队列/)
  await page.act(() => finishWrite({ ok: true, result: { changed: ['schedule-1'], skipped: [] } }))
  assert.equal(reads, 3, 'the closed panel does not poll after its write completes')
  await page.act(() => finishRead(PAYLOAD))
  await page.reopen()
  assert.match(page.text(), /正在读取队列/)
  await page.act(() => finishRead(PAYLOAD))
  await page.reopen()
  assert.equal(reads, 4)
  assert.match(page.text(), /写周报/)
})

test('the host can preload a queue once during idle time before a first visit', async () => {
  const before = intervals.length
  const page = await mountList({ beforeMount: calls => {
    assert.equal(calls.length, 1)
    assert.equal(intervals.length, before, 'preloading does not start a poll')
  } })
  assert.equal(page.calls.length, 1)
  assert.match(page.text(), /写周报/)
  await page.reopen()
  assert.equal(page.calls.length, 1)
})

test('a failed idle preload retries on first visit and a disposed plugin drops late responses', async () => {
  let reads = 0
  let complete
  const page = await mount({ beforeMount: calls => assert.equal(calls.length, 1), respond: () => {
    if (++reads === 1) throw new Error('startup')
    if (reads === 2) return new Promise(resolve => { complete = resolve })
    return { ...PAYLOAD, queue: { ...PAYLOAD.queue, items: [] } }
  } })
  assert.equal(reads, 2)
  page.close()
  page.dispose()
  complete(PAYLOAD)
  await page.settle()
  await page.reopen()
  assert.equal(reads, 3)
  assert.doesNotMatch(page.text(), /写周报/)
})

test('closing during the first read shares the request and all later frames across visits', async () => {
  const stream = panelStream()
  let begin
  const page = await mount({ respond: () => new Promise(resolve => { begin = resolve }) })
  page.runIdle()
  await page.reopen()
  assert.equal(page.calls.length, 1)
  await page.act(() => begin(stream.response))
  await page.reopen()
  assert.equal(page.calls.length, 1)
  assert.match(page.text(), /写周报/)
  assert.doesNotMatch(page.text(), /正在读取队列/)
  await page.act(stream.choices)
  page.close()
  stream.costs()
  stream.close()
  await page.settle()
  await page.reopen()
  assert.equal(page.calls.length, 1)
  assert.match(page.text(), /¥14\.69/)
  assert.doesNotMatch(page.text(), /正在读取花费/)
})

test('a long absence rechecks the queue first without blanking confirmed receipts or spend', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const stream = panelStream()
  let begin
  let count = 0
  const page = await mountList({ respond: (_call, init) => {
    if (++count === 1) return PAYLOAD
    assert.match(init.headers.accept, /application\/x-ndjson/)
    return new Promise(resolve => { begin = resolve })
  } })
  now += 301_000
  await page.reopen()
  assert.match(page.text(), /写周报/)
  assert.match(page.text(), /正在同步/)
  assert.equal(byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled, true)
  await page.act(() => begin(stream.response))
  assert.ok(!byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled)
  assert.match(page.text(), /¥14\.69/)
  assert.doesNotMatch(page.text(), /正在读取队列|正在读取花费|状态未知/)
  await page.reopen()
  assert.equal(count, 2)
  assert.match(page.text(), /写周报/)
  await page.act(() => { stream.choices(); stream.costs(); stream.close() })
  assert.match(page.text(), /已连接/)
  assert.doesNotMatch(page.text(), /正在同步/)
})

test('a visit during an automatic poll can already use its schedule while costs are pending', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const stream = panelStream()
  let reads = 0
  const page = await mountList({ respond: (_call, init) => {
    if (++reads === 1) return PAYLOAD
    assert.match(init.headers.accept, /application\/x-ndjson/)
    return stream.response
  } })
  now += 5000
  await page.act(intervals.findLast(entry => entry.ms === 1000).fn)
  await page.reopen()
  assert.equal(reads, 2)
  assert.ok(!byAria(rowOf(page.tree, '写周报'), '暂停').props.disabled)
  assert.match(page.text(), /正在同步/)
  assert.doesNotMatch(page.text(), /正在读取队列|正在读取花费/)
  await page.act(() => { stream.choices(); stream.costs(); stream.close() })
  assert.match(page.text(), /已连接/)
})

test('a new day or changed budget clears old spending as soon as the schedule is confirmed', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  for (const change of [{ nowLocal: '2026-11-20 08:10' }, { policy: { dailyBudgetUsd: 20 } }]) {
    const stream = panelStream({ window: { ...PAYLOAD.window, ...change, budget: null } })
    let reads = 0
    const page = await mount({ respond: () => ++reads === 1 ? PAYLOAD : stream.response })
    now += 60_000
    await page.reopen()
    assert.match(page.text(), /写周报/)
    assert.match(page.text(), /正在读取花费/)
    assert.doesNotMatch(page.text(), /¥14\.69/)
    await page.act(() => { stream.choices(); stream.costs(); stream.close() })
  }
})

test('the first snapshot is usable before costs or choices arrive and preserves the draft', async () => {
  const stream = panelStream()
  const page = await mount({ respond: (call, init) => {
    assert.match(init.headers.accept, /application\/x-ndjson/)
    return stream.response
  } })
  assert.match(page.text(), /写周报/)
  assert.match(page.text(), /正在读取花费/)
  assert.equal(component(page, 'vq-trend'), undefined, 'no placeholder trend while receipts load')
  assert.doesNotMatch(page.text(), /今日花费.*稍后重试|读不到今日花费|暂无花费记录|¥0\.00|正在读取队列/)
  assert.equal(nodes(page.tree).some(node => String(node.props.className).includes('vq-new')), false)
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.match(page.text(), /正在读取执行身份/)
  const prompt = () => nodes(page.tree).find(n => n.props.id === 'vq-task-prompt')
  await page.act(() => prompt().props.onInput({ target: { value: '尚未发送' } }))
  await page.act(stream.choices)
  assert.doesNotMatch(page.text(), /正在读取执行身份/)
  assert.match(page.text(), /正在读取花费/)
  await page.act(() => { stream.costs(); stream.close() })
  assert.equal(prompt().props.value, '尚未发送')
  assert.doesNotMatch(page.text(), /正在读取花费|读不到今日花费/)
  assert.match(page.text(), /¥14\.69/)
  assert.ok(component(page, 'vq-trend'), 'the trend appears when the receipts arrive')
  assert.equal(page.calls.length, 1)
})

test('plugin defaults and second-precision rules are accurate before the slow catalog arrives', async () => {
  const taskDefaults = { cwd: 'D:/plugin', model: 'test/my-model', permission: 'read-only' }
  const window = { ...PAYLOAD.window, windows: [{ start: '00:30:45', end: '01:30:15' }] }
  const stream = panelStream({ taskDefaults, window })
  const page = await mount({ respond: () => stream.response })
  assert.ok(nodes(page.tree).some(node => node.props?.['data-tip'] === '00:30:45–01:00 · 谷价'))
  await page.act(() => clickable(page.tree, '加入任务'))
  const workspace = nodes(page.tree).find(node => node.type === 'select' && node.props?.['aria-label'] === '工作区')
  assert.equal(workspace.props['aria-description'], 'D:/plugin')
  assert.match(page.text(), /插件默认目录/)
  assert.match(page.text(), /my-model.*仅可查看/)
  await page.act(() => { stream.choices(); stream.costs(); stream.close() })
  await page.act(() => clickable(page.tree, '执行身份'))
  assert.match(page.text(), /插件默认 · .*my-model/)
  assert.match(page.text(), /插件默认 · 仅可查看/)
  assert.match(page.text(), /加入任务时会预建会话/)
})

test('a full waiting queue suppresses stale estimates from older hosts', async () => {
  const window = { ...PAYLOAD.window, policy: { maxQueued: 1 }, currentValley: { ...PAYLOAD.window.currentValley, capacityRemaining: 0 } }
  const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.equal(textOf(nodes(page.tree).find(n => n.props?.id === 'vq-dialog-sub')), '队列已排满')
  assert.doesNotMatch(page.text(), /剩余容量|当前谷价时段已满/)
  assert.match(textOf(component(page, 'vq-hero')), /现在加入，预计开始 —/)
})

test('only a full current window with a known later start explains deferral in both languages', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.currentValley.capacityRemaining = 0
  data.queue.nextSlot.windowStartLocal = data.window.nextValley.startLocal
  data.queue.nextSlot.windowEndLocal = data.window.nextValley.endsAtLocal
  for (const [locale, add, note, time] of [
    ['zh-CN', '加入任务', /当前谷价时段已满，预计顺延至下一可用时段/, /今天 12:00/],
    ['en-US', 'Add task', /This off-peak window is full/, /today 12:00/],
  ]) {
    const page = await mount({ locale, respond: () => data })
    await page.act(() => clickable(page.tree, add))
    for (const section of ['vq-hero', 'vq-dialog']) {
      const text = textOf(component(page, section))
      assert.match(text, time)
      assert.match(text, note)
      assert.doesNotMatch(text, /剩余容量|Seats left/i)
    }
  }
})

test('a missing slot or missing capacity never implies deferral, and an unset budget leaves only the actions', async () => {
  for (const missingSlot of [true, false]) {
    const data = structuredClone(PAYLOAD)
    data.window.currentValley.capacityRemaining = missingSlot ? 0 : null
    if (missingSlot) data.queue.nextSlot = null
    data.queue.summary.budget = null
    data.window.policy.dailyBudgetUsd = 0
    const page = await mount({ respond: () => data })
    await page.act(() => clickable(page.tree, '加入任务'))
    assert.doesNotMatch(page.text(), /剩余容量|当前谷价时段已满/)
    assert.match(textOf(component(page, 'vq-dialog')), missingSlot ? /暂时无法预计开始时间/ : /今天 12:00/)
    const foot = component(page, 'vq-dialog-foot')
    assert.equal(nodes(foot).some(n => n.props.className === 'vq-left'), false)
    assert.match(textOf(foot), /取消 排入队列/)
  }
})

test('a write while the first snapshot is incomplete invalidates all later parts of that read', async () => {
  const stream = panelStream()
  let reads = 0
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/enqueue')) return acceptedTask()
    if (++reads === 1) return stream.response
    return { ...PAYLOAD, queue: { ...PAYLOAD.queue, items: [{ ...PAYLOAD.queue.items[0], id: 'new', title: '新排期' }] } }
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  const prompt = nodes(page.tree).find(n => n.props.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: '新排期' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(reads, 2)
  assert.match(page.text(), /新排期/)
  await page.act(() => { stream.costs(); stream.choices(); stream.close() })
  assert.match(page.text(), /新排期/)
  assert.doesNotMatch(page.text(), /写周报/)
})

test('a truncated initial response retains the queue and offers a fresh retry', async () => {
  const stream = panelStream()
  let reads = 0
  const page = await mount({ respond: () => ++reads === 1 ? stream.response : PAYLOAD })
  await page.act(stream.close)
  assert.match(page.text(), /写周报/)
  assert.match(page.text(), /同步失败/)
  assert.doesNotMatch(page.text(), /正在读取花费/)
  assert.equal(component(page, 'vq-trend'), undefined)
  assert.doesNotMatch(textOf(component(page, 'vq-usage-toggle')), /¥0\.00/)
  await page.act(() => clickable(page.tree, '重试'))
  assert.doesNotMatch(page.text(), /同步失败/)
  assert.match(page.text(), /¥14\.69/)
})

test('the catalog, panel and sidebar share the same mark at different sizes', async () => {
  const page = await mount()
  const header = nodes(page.tree).find(node => node.props.className === 'vq-mark')
  const sidebar = page.sidebarIcon({ size: 24 })
  const compact = page.sidebarIcon({ size: 16 })
  const paths = svg => nodes(svg).filter(node => node.type === 'path').map(node => node.props.d)
  const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8')
  const silhouette = [...icon.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map(match => match[1])

  assert.ok(header)
  assert.equal(header.props['aria-hidden'], 'true')
  assert.equal(sidebar.props.fill, 'currentColor')
  assert.equal(compact.props.width, 16)
  assert.equal(compact.props.height, 16)
  assert.deepEqual(paths(header), silhouette)
  assert.deepEqual(paths(sidebar), silhouette)
  assert.deepEqual(paths(compact), silhouette.slice(0, -1), 'omit the star at small sizes')
  const gradients = nodes(header).filter(node => node.type === 'linearGradient')
  for (const { props } of gradients) {
    assert.ok(nodes(header).some(node => node.props.fill === 'url(#' + props.id + ')'))
  }
})

test('the feedback link opens the bilingual GitHub form with only the installed plugin version', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  for (const [locale, label] of [['zh-CN', '反馈问题'], ['en-US', 'Report a bug']]) {
    const page = await mount({ locale })
    const header = nodes(page.tree).find(node => node.props.className === 'vq-topbar')
    const reports = nodes(header).filter(node => node.type === 'a' && textOf(node).includes(label))
    assert.equal(reports.length, 1)
    const { props } = reports[0]
    assert.equal(props.href, pkg.bugs.url + '/new?template=bug_report.yml&plugin-version=' + encodeURIComponent(pkg.version))
    assert.equal(props.target, '_blank')
    assert.equal(props.rel, 'noopener noreferrer')
    assert.match(props.title, /GitHub/)
    assert.equal(props.onClick, undefined)
    assert.ok(page.calls.every(call => call.url.startsWith('/api/valley-queue/')))
  }
})

test('a user can still report a failed first read without sending the error to GitHub', async () => {
  const page = await mount({ respond: () => { throw new Error('private workspace path') } })
  assert.ok(nodes(page.tree).some(node => node.props.role === 'alert'))
  const link = nodes(page.tree).find(node => node.type === 'a' && textOf(node).includes('反馈问题'))
  assert.ok(link)
  assert.equal(link.props['aria-disabled'], undefined)
  assert.deepEqual([...new URL(link.props.href).searchParams.keys()], ['template', 'plugin-version'])
  assert.doesNotMatch(decodeURIComponent(link.props.href), /private|workspace|path/i)
})

test('renders the hero, the band, the budget and the queue', async () => {
  const page = await mountList()
  const text = page.text()

  assert.match(text, /谷价队列/, 'page title')
  assert.doesNotMatch(text, /窗口开启后按排队顺序执行/, 'no redundant footer instructions')
  assert.match(text, /谷价 · 执行中/, 'the hero knows the window is open')
  assert.match(text, /00:20:00/, 'the countdown starts from the payload clock')
  assert.match(text, /现在加入，预计开始 今天 12:00/)
  assert.doesNotMatch(text, /剩余容量|当前谷价时段已满/)
  assert.match(text, /当前排队/, 'the details report how many tasks are queued')
  assert.match(text, /今日价段分布 周四 · 11月19日/, 'the price band shows its local date')

  const band = nodes(page.tree).find(node => String(node.props?.className ?? '') === 'vq-band')
  assert.ok(band, 'the 24 hour band is rendered')
  const hours = nodes(band).filter(node => node.props.className === 'vq-hour')
  assert.equal(hours.length, 24)
  const slices = hour => nodes(hour).filter(node => node.props.className === 'vq-seg')
  for (const hour of hours) {
    assert.equal(slices(hour).reduce((sum, part) => sum + part.props.style.flexGrow, 0), 60)
  }
  assert.deepEqual(slices(hours[0]).map(n => n.props['data-tip']), ['00:00–00:30 · 峰价', '00:30–01:00 · 谷价'])
  assert.deepEqual(slices(hours[8]).map(n => n.props['data-tip']), ['08:00–08:30 · 谷价', '08:30–09:00 · 峰价'])
  assert.equal(band.props['aria-label'], '今日 24 小时价段分布：00:00–00:30 · 峰价，00:30–08:30 · 谷价，08:30–24:00 · 峰价')
  const mark = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-band-now'))
  assert.ok(mark, 'the current moment is marked on the band')
  assert.ok(String(mark.props?.style?.left).endsWith('%'))

  assert.match(text, /¥57\.31/, 'spent today')
  assert.match(text, /\/¥72\.00/, 'the daily budget')
  assert.match(text, /已用 79%/, 'a rounded percentage must not reach the 80% warning early')
  assert.match(text, /剩余 ¥14\.69/, 'what is left')
  assert.match(text, /按最近 3 次完成的真实花费/, 'the estimate names its source')
  assert.match(text, /还能排约/, 'the affordable count is labelled')
  assert.match(text, /1 个任务/, 'and carries the number')
  const stats = nodes(page.tree).find(node => node.props.className === 'vq-spend-stats')
  assert.match(textOf(stats), /最近均花费 ¥8\.64 \/ 个/, 'the measured average includes its unit')
  assert.doesNotMatch(text, /窗口容量上限/, 'the next window is not a capacity limit for the current one')
  const bars = nodes(page.tree).filter(node => node.props.className === 'vq-sb')
  assert.equal(bars.length, 1, 'days with no spend have no positive bars')
  assert.equal(bars[0].props.style.height, '100%')
  assert.match(text, /近 7 日队列花费/, 'the seven day sparkline is present')
  assert.match(text, /合计 ¥3\.02/, 'it sums the finished runs it can see')

  assert.match(text, /全部/, 'tab one')
  assert.match(text, /未执行/, 'tab two')
  assert.match(text, /历史/, 'tab three')
  assert.match(text, /写周报/, 'the live task is listed without its prefix')
  assert.match(text, /#1\b/, 'the row carries a short task id next to the name')
  assert.match(text, /今天 12:10/, 'its slot is localised')
  assert.match(text, /≈ ¥8\.64/, 'a waiting task shows the estimate')
  assert.match(text, /已连接 · 自动刷新/, 'the footer confirms auto-refresh when connected')
  assert.match(text, /上次同步 08:10:00/, 'the sync time carries the seconds the Host sent')

  assert.doesNotMatch(text, /undefined/, 'no undefined leaks into the DOM')
  assert.doesNotMatch(text, /NaN/, 'no NaN leaks into the DOM')
  assert.doesNotMatch(text, /session-/, 'session ids are shortened before display')
})

test('the schedule and spend controls stay above the queue and open their own details', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.nowLocal = '2026-11-19 02:18'
  data.window.currentValley.secondsRemaining = 6 * 3600 + 12 * 60
  data.queue.items[1].delivery.deliveredAtLocal = '2026-11-18 07:40'
  const page = await mount({ respond: () => data })
  const overview = component(page, 'vq-overview')
  const footer = nodes(page.tree).find(el => el.type === 'footer' && textOf(el).includes('上次同步'))
  const order = nodes(page.tree)
  assert.ok(overview && track(page) && footer)
  assert.ok(order.indexOf(overview) < order.indexOf(track(page)))
  assert.ok(order.indexOf(track(page)) < order.indexOf(footer))
  assert.doesNotMatch(textOf(footer), /价段与花费/)
  const schedule = component(page, 'vq-window-toggle')
  assert.ok(nodes(component(page, 'vq-grid')).includes(schedule))
  assert.match(textOf(schedule), /今日排期.*谷价中/)
  assert.match(textOf(component(page, 'vq-window-range')), /^00:30 – 08:30.*北京时间$/)
  assert.match(textOf(component(page, 'vq-window-clock')), /6 小时 12 分/)
  const usage = component(page, 'vq-usage-toggle')
  assert.equal(usage.props['aria-label'], '价段与花费')
  assert.match(textOf(usage), /今日宿主花费.*¥57\.31.*近 7 日队列花费.*¥3\.02/)
  // Animated digits are separate nodes. Read the amount as one visible string.
  const balance = () => textOf(component(page, 'vq-balance')).replace(/\s/g, '')
  assert.equal(balance(), '今日剩余预算¥14.69')
  for (const [control, region] of [['vq-window-toggle', 'vq-hero'], ['vq-usage-toggle', 'vq-insights']]) {
    const toggle = () => component(page, control)
    const panel = () => component(page, region)
    assert.ok(nodes(component(page, 'vq-overview')).includes(toggle()))
    assert.equal(toggle().type, 'button')
    assert.ok(panel().props.id)
    assert.equal(toggle().props['aria-controls'], panel().props.id)
    assert.equal(String(toggle().props['aria-expanded']), 'false')
    assert.equal(panel().props.hidden, true)
    await page.act(() => toggle().props.onClick({}))
    assert.equal(String(toggle().props['aria-expanded']), 'true')
    assert.ok(!panel().props.hidden)
    assert.ok(track(page))
    await page.act(() => toggle().props.onClick({}))
    assert.equal(panel().props.hidden, true)
  }
  await page.act(() => clickable(page.tree, '切换为 USD'))
  await page.act(() => clickable(page.tree, '任务列表'))
  assert.match(textOf(component(page, 'vq-usage-toggle')), /今日宿主花费.*\$7\.96.*近 7 日队列花费.*\$0\.42/)
  assert.equal(balance(), '今日剩余预算$2.04')
  assert.equal(page.calls.length, 1, 'switching views and reading both panels are local')
})

test('the next window keeps long zone names out of the landscape and available in details', async () => {
  const timeZone = 'America/Argentina/Buenos_Aires'
  const window = {
    ...PAYLOAD.window, timeZone, insideValley: false, currentValley: null,
    nextValley: { startLocal: '2026-11-20 00:30', endsAtLocal: '2026-11-20 08:30', capacity: 5 },
  }
  const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
  assert.match(textOf(component(page, 'vq-window-toggle')), /下次谷价/)
  assert.match(textOf(component(page, 'vq-window-range')), /明天 00:30 – 08:30/)
  assert.ok(!textOf(component(page, 'vq-window-toggle')).includes(timeZone))
  await page.act(() => clickable(page.tree, '今日排期'))
  assert.ok(textOf(component(page, 'vq-hero')).includes(timeZone))
})

test('the spend trend follows the same seven local days as the detailed bill', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[1]
  const day = date => ({ ...item, id: date, delivery: { deliveredAtLocal: date + ' 23:59' }, receipt: { state: 'done', costUsd: 1 } })
  data.queue.items.push(day('2026-11-12'), day('2026-11-13'))
  const page = await mount({ locale: 'en-US', respond: () => structuredClone(data) })
  const curve = () => nodes(component(page, 'vq-trend')).filter(node => node.type === 'path').map(node => node.props.d)
  const before = curve()
  assert.ok(before.length)
  assert.match(textOf(component(page, 'vq-usage-toggle')), /Last 7 days.*\$1\.42/)
  assert.match(textOf(component(page, 'vq-insights')), /\$1\.42 total/)
  data.queue.items.at(-1).delivery.deliveredAtLocal = '2026-11-18 23:59'
  await page.act(() => clickable(page.tree, 'Refresh'))
  assert.match(textOf(component(page, 'vq-usage-toggle')), /Last 7 days.*\$1\.42/)
  assert.notDeepEqual(curve(), before, 'the distribution changed even though the total stayed constant')
})

test('the weekend view groups schedules and lists only holidays through the same day next month', async () => {
  const dates = ['2026-12-26', '2027-01-01', '2027-01-26']
  const allDates = Object.freeze(['2027-01-27', dates[2], '2026-12-25', dates[1], dates[0], dates[1]])
  const window = {
    ...PAYLOAD.window,
    nowLocal: '2026-12-26 16:09:00',
    nowWindow: '2026-12-26 16:09:00',
    windowZone: 'Asia/Shanghai',
    windows: [
      { start: '00:00', end: '09:00', weekdays: [1, 2, 3, 4, 5] },
      { start: '12:00', end: '14:00', weekdays: [5, 4, 3, 2, 1] },
      { start: '18:00', end: '00:00', weekdays: [1, 2, 3, 4, 5] },
      { start: '00:00', end: '00:00', weekdays: [0, 6] },
      { start: '00:00', end: '00:00', dates: allDates },
    ],
    currentValley: { startLocal: '2026-12-26 00:00', endsAtLocal: '2026-12-27 00:00', capacityRemaining: 90 },
    nextValley: { capacity: 286 },
    policy: { dailyBudgetUsd: 0 },
  }
  const queue = { items: [], activeCount: 0, estimate: { samples: 1, costUsd: 0.035 } }
  const page = await mount({ respond: () => ({ ...PAYLOAD, window, queue }) })
  const details = nodes(page.tree).find(node => node.props.className === 'vq-insights')
  const content = nodes(details)
  assert.deepEqual(content.filter(node => node.props.className === 'vq-rule').map(textOf).slice(0, 2),
    ['周一至周五 00:00–09:00 12:00–14:00 18:00–00:00', '周末 全天'])
  assert.equal(content.filter(node => node.props.className === 'vq-rule').length, 3)
  const holidays = content.find(node => node.type === 'details' && node.props.className === 'vq-dates')
  assert.equal(textOf(nodes(holidays).find(node => node.type === 'summary')), '3 天')
  assert.deepEqual(nodes(holidays).filter(node => node.type === 'time').map(node => node.props.dateTime), dates)
  assert.doesNotMatch(textOf(details), /最近一个月暂无法定节假日/)
  assert.equal(content.filter(node => node.props['data-tier'] === 'valley').length, 24)
  assert.match(textOf(details), /现在 16:09/)
  assert.match(textOf(details), /全天 · 24 小时/)
  assert.match(textOf(nodes(page.tree).find(node => node.props.className === 'vq-hero')), /全天 · 24 小时/)
  assert.doesNotMatch(page.text(), /00:00\s*–\s*00:00/)
  assert.match(textOf(details), /合计 ¥0\.00 近 7 日暂无花费记录/)
  assert.match(textOf(component(page, 'vq-usage-toggle')), /近 7 日队列花费.*¥0\.00/)
  assert.match(textOf(details), /最近均花费 ¥0\.25 \/ 个/)
  assert.doesNotMatch(page.text(), /剩余容量|窗口容量上限|90 个任务|286 个任务/)
  assert.equal(content.filter(node => node.props.className === 'vq-sb').length, 0)
  const days = content.filter(node => node.props.className === 'vq-day')
  assert.equal(days.length, 7)
  assert.equal(days.at(-1).props['aria-label'], '2026-12-26 · ¥0.00')
})

test('the holiday list clamps at the end of February in the pricing time zone', async () => {
  for (const [year, last] of [[2027, 28], [2028, 29]]) {
    const dates = [year + '-01-30', year + '-01-31', year + '-02-' + last, year + '-03-01']
    const window = {
      ...PAYLOAD.window, nowLocal: year + '-01-30 16:05', nowWindow: year + '-01-31 00:05',
      timeZone: 'UTC', windowZone: 'Asia/Shanghai',
      windows: [{ start: '00:00', end: '00:00', dates }],
    }
    const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
    const list = nodes(page.tree).find(node => node.props.className === 'vq-dates')
    assert.deepEqual(nodes(list).filter(node => node.type === 'time').map(node => node.props.dateTime), dates.slice(1, 3))
  }
})

test('an empty month has one holiday message and never turns hidden dates into daily hours', async () => {
  const regular = { start: '00:30', end: '08:30' }
  const past = { start: '00:00', end: '00:00', dates: ['2026-11-18'] }
  const later = { ...past, dates: ['2026-12-20'] }
  for (const windows of [[regular], [regular, past, later], [later], []]) {
    const window = { ...PAYLOAD.window, windows }
    const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
    const block = nodes(page.tree).find(node => node.props['aria-label'] === '今日价段分布')
    assert.equal(nodes(block).filter(node => node.type === 'dd' && textOf(node) === '最近一个月暂无法定节假日').length, 1)
    assert.ok(!nodes(block).some(node => node.props.className === 'vq-dates'))
    assert.doesNotMatch(textOf(block), /每日 全天|2026-11-18|2026-12-20/)
    assert.equal(textOf(block).includes('没有谷价时段可排'), windows.length === 0)
    assert.equal(textOf(block).includes('每日 00:30–08:30'), windows.includes(regular))
  }
  const english = await mount({ locale: 'en-US', respond: () => PAYLOAD })
  assert.match(english.text(), /No public holidays in the next month/)
})

test('price rules keep separate date sets, non-contiguous days and the window clock', async () => {
  const window = {
    ...PAYLOAD.window, nowLocal: '2026-11-19 16:01', nowWindow: '2026-11-20 00:01', timeZone: 'UTC', windowZone: 'Asia/Shanghai',
    windows: [
      { start: '00:00', end: '05:00', weekdays: [1, 3, 5] },
      { start: '10:00', end: '11:00', dates: ['2026-11-19', '2026-11-20'] },
      { start: '12:00', end: '13:00', dates: ['2026-11-21'] },
      { start: '02:00', end: '04:00', dates: ['2027-01-01'] },
    ],
  }
  const page = await mount({ locale: 'en-US', respond: () => ({ ...PAYLOAD, window }) })
  const block = nodes(page.tree).find(node => node.props['aria-label'] === 'Today by price tier')
  const rules = nodes(block).filter(node => node.props.className === 'vq-rule')
  assert.deepEqual(rules.map(textOf),
    ['Mon, Wed, Fri 00:00–05:00', 'Holidays 10:00–11:00 1 day 2026-11-20', 'Holidays 12:00–13:00 1 day 2026-11-21'])
  assert.match(textOf(block), /Asia\/Shanghai/)
  assert.match(textOf(block), /now 00:01/)
  const segments = nodes(block).filter(node => node.props.className === 'vq-seg')
  assert.equal(segments[10].props['data-tier'], 'valley')
  assert.equal(segments[12].props['data-tier'], 'peak')
})

test('the chart merges overlaps and clips overnight rules to their actual start dates', async () => {
  const windows = [
    { start: '22:15', end: '00:10', dates: ['2026-11-18'] },
    { start: '00:05', end: '01:05', weekdays: [4] },
    { start: '07:45', end: '08:15', weekdays: [4] },
    { start: '21:55', end: '06:00', weekdays: [4] },
  ]
  const page = await mount({ respond: () => ({ ...PAYLOAD, window: { ...PAYLOAD.window, windows } }) })
  const band = byAria(page.tree, '今日 24 小时价段分布')
  assert.equal(band.props['aria-label'],
    '今日 24 小时价段分布：00:00–01:05 · 谷价，01:05–07:45 · 峰价，07:45–08:15 · 谷价，08:15–21:55 · 峰价，21:55–24:00 · 谷价')
  const tail = nodes(band).find(node => node.props['data-tip'] === '21:55–22:00 · 谷价')
  assert.equal(tail.props.style.flexGrow, 5)
})

test('with no finished run the panel quotes no price at all', async () => {
  const page = await mount({
    respond: () => ({
      ...PAYLOAD,
      queue: {
        ...PAYLOAD.queue,
        estimate: null,
        summary: {
          budget: { ...PAYLOAD.queue.summary.budget, averageRunCostUsd: null, runSamples: 0, affordableTasks: null },
        },
      },
    }),
  })
  const text = await pageText(page)

  assert.match(text, /最近均花费 —/, 'the spending card leaves an unknown average blank')
  assert.match(text, /还没有完成过任务，暂无参考/, 'the budget card says why it has nothing to show')
  assert.doesNotMatch(text, /还能排约/, 'no affordable count is invented from nothing')
  assert.doesNotMatch(text, /≈/, 'no waiting row quotes a price nobody measured')
  assert.doesNotMatch(text, /按配置单价估算/, 'the configured unit price is gone for good')
  assert.doesNotMatch(text, /undefined/, 'no undefined leaks into the DOM')
  assert.doesNotMatch(text, /NaN/, 'no NaN leaks into the DOM')
})

function budgetInput(page) {
  const input = nodes(page.tree).find(node => node.props.id === 'vq-budget-daily' && node.type === 'input')
  assert.ok(input, 'the budget editor is open')
  return input.props
}

test('the seven-day chart charges one session once on its latest delivery date', async () => {
  const latest = PAYLOAD.queue.items[1]
  const older = {
    ...latest, id: 'earlier',
    delivery: { ...latest.delivery, deliveredAtLocal: '2026-11-18 23:45' },
  }
  for (const receipt of [latest.receipt, { state: 'done', sharedCost: true, costUsd: null }]) {
    const items = [latest, { ...older, receipt }]
    const page = await mount({ locale: 'en-US', respond: () => ({ ...PAYLOAD, queue: { ...PAYLOAD.queue, items } }) })
    assert.match(textOf(component(page, 'vq-usage-toggle')), /Last 7 days.*\$0\.42/)
    const days = nodes(component(page, 'vq-spend-plot')).filter(n => n.props.className === 'vq-day')
    assert.equal(days[5].props['aria-label'], '2026-11-18 · $0.00')
    assert.equal(days[6].props['aria-label'], '2026-11-19 · $0.42')
    assert.ok(component(page, 'vq-trend'))
  }
})

test('a shared session without a bill leaves only its latest day incomplete', async () => {
  const sample = PAYLOAD.queue.items[1]
  const items = [
    { ...sample, receipt: { state: 'done', costUsd: null } },
    { ...sample, id: 'earlier', delivery: { ...sample.delivery, deliveredAtLocal: '2026-11-18 23:45' },
      receipt: { state: 'done', sharedCost: true, costUsd: null } },
    { ...sample, id: 'other', delivery: { ...sample.delivery, targetSessionId: 'priced' } },
  ]
  const page = await mount({ respond: () => ({ ...PAYLOAD, queue: { ...PAYLOAD.queue, items } }) })
  const partial = nodes(component(page, 'vq-spend-plot')).filter(n => n.props['data-incomplete'])
  assert.deepEqual(partial.map(n => n.props['aria-label']), ['2026-11-19 · 已知 ¥3.02'])
})

test('a missing receipt never turns into a zero or complete seven-day bill', async () => {
  const missing = {
    ...PAYLOAD.queue.items[1], id: 'unknown',
    delivery: { ...PAYLOAD.queue.items[1].delivery, targetSessionId: 'unpriced' },
    receipt: { state: 'done', costUsd: null },
  }
  for (const items of [[missing], [missing, PAYLOAD.queue.items[1]]]) {
    const page = await mount({ respond: () => ({ ...PAYLOAD, queue: { ...PAYLOAD.queue, items } }) })
    const card = nodes(page.tree).find(node => node.props.className === 'vq-chart vq-spend')
    assert.match(textOf(card), items.length === 1 ? /花费暂不可用/ : /已知 ¥3\.02/)
    assert.doesNotMatch(textOf(card), /合计|暂无花费记录/)
    if (items.length === 1) {
      assert.match(textOf(card), /部分会话缺少花费记录/)
      assert.equal(component(page, 'vq-spark'), undefined)
    } else {
      const partial = nodes(card).find(node => node.props['data-incomplete'])
      assert.match(partial.props['aria-label'], /已知 ¥3\.02/)
    }
    const summary = component(page, 'vq-usage-toggle')
    assert.equal(component(page, 'vq-trend'), undefined, 'unknown charges cannot be plotted as zero')
    assert.match(textOf(summary), items.length === 1 ? /花费暂不可用/ : /已知 ¥3\.02/)
  }
})

test('reloading missing spend restores the plot without submitting the open budget draft', async () => {
  const requests = []
  const page = await mount({ respond: (_call, init) => {
    requests.push(init)
    return requests.length === 1 ? { ...PAYLOAD, queue: { ...PAYLOAD.queue, costsUnavailable: true } } : PAYLOAD
  } })
  await page.act(() => clickable(page.tree, '修改预算'))
  await slideBudget(page, '59')
  await page.act(() => clickable(page.tree, '价段与花费'))
  const insights = () => component(page, 'vq-insights')
  assert.equal(insights().props.hidden, false)
  assert.match(textOf(insights()), /花费暂不可用.*重新读取/)
  assert.equal(component(page, 'vq-spark'), undefined)
  assert.doesNotMatch(textOf(insights()), /暂无花费记录|合计 ¥0\.00/)
  await page.act(() => clickable(insights(), '重新读取'))
  assert.equal(requests.length, 2)
  assert.equal(requests[1].headers['x-valley-refresh'], '1')
  assert.equal(insights().props.hidden, false)
  assert.equal(component(page, 'vq-spend-state'), undefined)
  assert.equal(nodes(insights()).filter(n => n.props.className === 'vq-day').length, 7)
  assert.match(textOf(insights()), /合计 ¥3\.02/)
  assert.equal(budgetInput(page).value, '59.00')
  assert.deepEqual(budgetWrites(page), [])
})

test('a missing ledger reading preserves the budget and never reports zero spend', async () => {
  const queue = { ...PAYLOAD.queue, summary: { budget: null }, estimate: null }
  const page = await mount({ respond: () => ({ ...PAYLOAD, queue }) })
  assert.match(page.text(), /读不到今日花费/)
  assert.match(textOf(component(page, 'vq-usage-toggle')), /今日宿主花费 —/)
  assert.match(page.text(), /\/¥72\.00/)
  assert.doesNotMatch(page.text(), /未设置每日预算|已用 0%|¥0\.00|还能排约|还没有完成过任务/)
  await page.act(() => clickable(page.tree, '修改预算'))
  assert.equal(budgetInput(page).value, '72.00')

  const window = { ...PAYLOAD.window, policy: { dailyBudgetUsd: 0 } }
  const disabled = await mount({ respond: () => ({ ...PAYLOAD, window, queue }) })
  assert.match(disabled.text(), /未设置每日预算/)
  assert.match(textOf(component(disabled, 'vq-usage-toggle')), /今日队列花费 ¥3\.02/)
  assert.doesNotMatch(disabled.text(), /读不到今日花费/)
})

test('the budget warning stays in the dialog and a retry sends the same draft', async () => {
  const queue = { ...PAYLOAD.queue, summary: { budget: null }, estimate: null }
  let ready = false
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/enqueue')) return ready ? acceptedTask()
      : { ok: false, result: { code: 'budget_unavailable' } }
    return ready ? PAYLOAD : { ...PAYLOAD, queue }
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  const dialog = () => nodes(page.tree).find(node => node.props.role === 'dialog')
  assert.match(textOf(dialog()), /无法读取今日花费.*稍后重试/)
  const prompt = () => nodes(dialog()).find(node => node.props.id === 'vq-task-prompt')
  await page.act(() => prompt().props.onInput({ target: { value: 'keep my draft' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  await page.settle()
  assert.match(textOf(dialog()), /无法读取今日花费.*稍后重试/)
  assert.equal(prompt().props.value, 'keep my draft')
  ready = true
  await page.act(() => clickable(page.tree, '排入队列'))
  await page.settle()
  assert.equal(dialog(), undefined)
  const requests = page.calls.filter(call => call.url.endsWith('/enqueue'))
  assert.equal(requests.length, 2)
  assert.equal(requests[0].body, requests[1].body)
})

test('the add dialog explains a missing daily reading in both languages', async () => {
  const queue = { ...PAYLOAD.queue, summary: { budget: null }, estimate: null }
  for (const [locale, label, pattern] of [
    ['zh-CN', '加入任务', /无法读取今日花费.*稍后重试/],
    ['en-US', 'Add task', /spend is unavailable.*retry/i],
  ]) {
    const page = await mountList({ locale, respond: () => ({ ...PAYLOAD, queue }) })
    await page.act(() => clickable(page.tree, label))
    assert.match(textOf(nodes(page.tree).find(node => node.props.role === 'dialog')), pattern)
    assert.equal(page.calls.some(call => call.method === 'POST'), false)
  }
})

function budgetHost(source = PAYLOAD) {
  const data = structuredClone(source)
  const original = data.window.policy.dailyBudgetUsd
  return call => {
    if (!call.url.endsWith('/budget')) return structuredClone(data)
    const dailyBudgetUsd = JSON.parse(call.body).dailyBudgetUsd ?? original
    data.window.policy.dailyBudgetUsd = dailyBudgetUsd
    const ledger = data.queue.summary.budget
    if (ledger) Object.assign(ledger, { dailyBudgetUsd, remainingUsd: Math.max(0, dailyBudgetUsd - ledger.spentTodayUsd) })
    return { ok: true, result: { dailyBudgetUsd, persistent: data.window.budgetPersistent ?? true } }
  }
}

test('budget edits keep their currency and refresh even during an older read', async () => {
  let finishOldRead
  let reads = 0
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/budget')) return { ok: true, result: { dailyBudgetUsd: 15, persistent: true } }
    if (++reads === 1) return PAYLOAD
    if (reads === 2) return new Promise(resolve => { finishOldRead = resolve })
    const budget = { ...PAYLOAD.queue.summary.budget, dailyBudgetUsd: 15, remainingUsd: 7.04 }
    return { ...PAYLOAD, window: { ...PAYLOAD.window, policy: { dailyBudgetUsd: 15 } },
      queue: { ...PAYLOAD.queue, summary: { budget } } }
  } })
  await page.act(() => clickable(page.tree, '修改预算'))
  await page.act(() => budgetInput(page).onInput({ target: { value: '108' } }))
  for (const label of ['切换为 USD', '切换为 CNY', '切换为 USD']) {
    await page.act(() => byAria(page.tree, label).props.onClick({}))
  }
  assert.match(page.text(), /每日预算 \(CNY\)/)
  assert.equal(budgetInput(page).value, '108')
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  await page.act(() => clickable(page.tree, '保存'))
  finishOldRead(PAYLOAD)
  await page.settle()
  assert.equal(reads, 3)
  assert.deepEqual(JSON.parse(page.calls.find(call => call.url.endsWith('/budget')).body), { dailyBudgetUsd: 15 })
  assert.match(await pageText(page), /\/\$15\.00/)
})

function budgetRange(page) {
  const slider = nodes(page.tree).find(node => node.props.id === 'vq-budget-range' && node.type === 'input')
  assert.equal(slider?.props.type, 'range')
  return slider.props
}

const slideBudget = (page, value) => page.act(() => budgetRange(page).onInput({ target: { value } }))
const budgetWrites = page => page.calls.filter(c => c.url.endsWith('/budget')).map(c => JSON.parse(c.body))

test('saving a budget needs a complete receipt and a matching fresh policy before closing the editor', async () => {
  const confirmed = { ok: true, result: { dailyBudgetUsd: 5, persistent: true } }
  for (const [reply, issue] of [
    [{ ok: true }, 'empty'],
    [{ ok: true, result: { dailyBudgetUsd: 5 } }, 'missing persistence'],
    [{ ok: true, result: { dailyBudgetUsd: 6, persistent: true } }, 'wrong amount'],
    [confirmed, 'stale policy'], [confirmed, 'stale ledger'], [confirmed, 'storage changed'],
    [confirmed, 'unreadable'], [confirmed, 'read failed'], [null, 'lost response'],
  ]) {
    let writes = 0
    const page = await mount({ respond: call => {
      if (call.method === 'POST') {
        writes++
        if (!reply) throw new Error('disconnected')
        return reply
      }
      const data = structuredClone(PAYLOAD)
      data.window.budgetPersistent = true
      if (!writes) return data
      if (issue === 'read failed') throw new Error('disconnected')
      if (issue === 'storage changed') data.window.budgetPersistent = false
      if (issue === 'unreadable') data.window.budgetLoadFailed = true
      if (issue !== 'stale policy') data.window.policy.dailyBudgetUsd = 5
      if (issue !== 'stale ledger') data.queue.summary.budget.dailyBudgetUsd = 5
      return data
    } })
    await page.act(() => clickable(page.tree, '修改预算'))
    await slideBudget(page, '36')
    await page.act(() => { clickable(page.tree, '保存'); clickable(page.tree, '保存') })
    assert.equal(budgetInput(page).value, '36.00', issue)
    assert.match(page.text(), /未能确认预算已保存/, issue)
    assert.doesNotMatch(page.text(), /预算已更新/, issue)
    assert.deepEqual(page.calls.map(c => c.method), ['GET', 'POST', 'GET'], issue)
    page.close()
  }
})

test('an empty budget resets to the effective cap even without the spending ledger', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.budgetPersistent = false
  const page = await mount({ respond: call => {
    if (call.method !== 'POST') return structuredClone(data)
    data.window.policy.dailyBudgetUsd = 8
    data.queue.summary.budget = null
    return { ok: true, result: { dailyBudgetUsd: 8, persistent: false } }
  } })
  await page.act(() => clickable(page.tree, '修改预算'))
  await page.act(() => budgetInput(page).onInput({ target: { value: '' } }))
  await page.act(() => clickable(page.tree, '保存'))
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: null, expectedDailyBudgetUsd: 10 }])
  assert.equal(nodes(page.tree).some(n => n.props.id === 'vq-budget-daily'), false)
  assert.match(textOf(component(page, 'vq-toast')), /重载插件后将恢复配置值/)
  await page.act(() => clickable(page.tree, '修改预算'))
  assert.equal(budgetInput(page).value, '57.60')
})

test('sub-cent budgets retain their editable value and original USD cap across display changes', async () => {
  for (const [locale, edit, save, toggle, symbol, value, next] of [
    ['zh-CN', '修改预算', '保存', '切换为 USD', '¥', '0.0072', '0.0144'],
    ['en-US', 'Edit budget', 'Save', 'Switch to CNY', '$', '0.001', '0.002'],
  ]) {
    const data = structuredClone(PAYLOAD)
    data.window.budgetPersistent = true
    Object.assign(data.queue.summary.budget, { dailyBudgetUsd: 0.001, remainingUsd: 0.001, spentTodayUsd: 0 })
    const page = await mount({ locale, respond: budgetHost(data) })
    const click = label => page.act(() => clickable(page.tree, label))
    await click(edit)
    assert.equal(budgetInput(page).value, value)
    assert.equal(budgetInput(page).step, 'any')
    assert.equal(budgetRange(page)['aria-valuetext'], symbol + value)
    assert.equal(textOf(component(page, 'vq-range-tag')).replaceAll(' ', ''), symbol + value)
    await click(save)
    await click(edit)
    await click(toggle)
    assert.equal(budgetInput(page).value, value)
    await click(save)
    await click(locale === 'en-US' ? 'Switch to USD' : '切换为 CNY')
    await click(edit)
    await page.act(() => budgetInput(page).onInput({ target: { value: next } }))
    assert.equal(budgetRange(page)['aria-valuetext'], symbol + next)
    await click(save)
    assert.deepEqual(budgetWrites(page), [0.001, 0.001, 0.002].map(dailyBudgetUsd =>
      ({ dailyBudgetUsd, expectedDailyBudgetUsd: 0.001 })))
  }
})

test('the budget slider edits the draft currency and only writes on save', async () => {
  const page = await mount({ respond: budgetHost() })
  await page.act(() => clickable(page.tree, '修改预算'))
  const { min, max, value } = budgetRange(page)
  assert.deepEqual([Number(min), Number(max), Number(value)], [0, 100, 72])
  await page.act(() => byAria(page.tree, '切换为 USD').props.onClick({}))
  await slideBudget(page, '36')
  assert.equal(budgetInput(page).value, '36.00')
  assert.equal(Number(budgetRange(page).value), 36)
  assert.deepEqual(budgetWrites(page), [])
  await page.act(() => clickable(page.tree, '保存'))
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: 5 }])
})

test('Enter saves a valid budget and skips composition, repeats and invalid amounts', async () => {
  const page = await mount({ storage: new Map([['vq-currency', 'usd']]),
    respond: budgetHost() })
  await page.act(() => clickable(page.tree, '修改预算'))
  const type = value => page.act(() => budgetInput(page).onInput({ target: { value } }))
  const enter = options => page.act(() => budgetInput(page).onKeyDown({ key: 'Enter', preventDefault() {}, ...options }))
  await type('-1')
  await enter()
  await type('3.45')
  for (const options of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }]) {
    await enter(options)
  }
  assert.deepEqual(budgetWrites(page), [])
  await enter()
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: 3.45 }])
})

test('manual USD amounts move the slider without capping the saved budget', async () => {
  const page = await mount({ storage: new Map([['vq-currency', 'usd']]),
    respond: budgetHost() })
  await page.act(() => clickable(page.tree, '修改预算'))
  assert.equal(Number(budgetRange(page).value), 10)
  await page.act(() => budgetInput(page).onInput({ target: { value: '49.98' } }))
  assert.equal(Number(budgetRange(page).value), 50)
  assert.equal(budgetRange(page)['aria-valuetext'], '$49.98')
  await page.act(() => budgetInput(page).onInput({ target: { value: '42' } }))
  assert.equal(Number(budgetRange(page).value), 42)
  await page.act(() => budgetInput(page).onInput({ target: { value: '123.45' } }))
  assert.equal(Number(budgetRange(page).value), 100)
  assert.equal(budgetInput(page).value, '123.45')
  await page.act(() => clickable(page.tree, '保存'))
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: 123.45 }])
})

test('zero on the slider disables the limit while clearing the amount resets the default', async () => {
  const page = await mount({ respond: budgetHost() })
  await page.act(() => clickable(page.tree, '修改预算'))
  await slideBudget(page, '0')
  assert.equal(budgetInput(page).value, '0.00')
  await page.act(() => clickable(page.tree, '保存'))
  await page.act(() => clickable(page.tree, '修改预算'))
  await slideBudget(page, '20')
  await page.act(() => budgetInput(page).onInput({ target: { value: '' } }))
  await page.act(() => clickable(page.tree, '保存'))
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: 0 }, { dailyBudgetUsd: null }])
})

test('cancelling a slider adjustment restores both budget controls without a write', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '修改预算'))
  await slideBudget(page, '100')
  assert.equal(budgetInput(page).value, '100.00')
  await page.act(() => clickable(page.tree, '取消'))
  await page.act(() => clickable(page.tree, '修改预算'))
  assert.equal(budgetInput(page).value, '72.00')
  assert.equal(Number(budgetRange(page).value), 72)
  assert.deepEqual(budgetWrites(page), [])
})

test('invalid budget drafts cannot disable the guard and only an empty field resets it', async () => {
  const page = await mount({ respond: budgetHost() })
  await page.act(() => clickable(page.tree, '修改预算'))
  for (const target of [
    { value: '-1' }, { value: '1e999' }, { value: '1e-999' }, { value: '5e-324' },
    { value: '', validity: { valid: false, badInput: true } },
  ]) {
    await page.act(() => budgetInput(page).onInput({ target }))
    const save = nodes(page.tree).find(node => node.type === 'button' && textOf(node) === '保存')
    assert.equal(save.props.disabled, true)
    await page.act(() => save.props.onClick())
  }
  for (const value of ['0', '']) {
    if (!value) await page.act(() => clickable(page.tree, '修改预算'))
    await page.act(() => budgetInput(page).onInput({ target: { value } }))
    await page.act(() => clickable(page.tree, '保存'))
  }
  assert.deepEqual(page.calls.filter(call => call.url.endsWith('/budget')).map(call => JSON.parse(call.body)),
    [{ dailyBudgetUsd: 0 }, { dailyBudgetUsd: null }])
})

test('paused tasks release room against the queue limit', async () => {
  const items = [PAYLOAD.queue.items[0], { id: 'paused', title: '暂停任务', status: 'paused' }]
  const window = { ...PAYLOAD.window, policy: { maxQueued: 2 } }
  const queue = { ...PAYLOAD.queue, items, activeCount: 1 }
  const page = await mountList({ respond: () => ({ ...PAYLOAD, window, queue }) })
  assert.match(textOf(component(page, 'vq-hero')), /现在加入，预计开始 今天 12:00/)
  assert.match(page.text(), /当前排队 1 个任务 已暂停 1 个任务/)
  assert.match(page.text(), /未执行 2/)
})

test('budget errors stay beside the field, and Escape cancels without a write', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '修改预算'))
  await page.act(() => budgetInput(page).onInput({ target: { value: '-1' } }))
  const editor = nodes(page.tree).find(node => node.props.id === 'vq-budget-edit')
  const message = nodes(editor).find(node => node.props.role === 'alert')
  assert.equal(textOf(message), '预算不能小于 0')
  assert.ok(budgetInput(page)['aria-describedby'].includes(message.props.id))
  await page.act(() => editor.props.onKeyDown({ key: 'Escape' }))
  assert.doesNotMatch(page.text(), /预算不能小于|每日预算 \(CNY\)/)
  assert.equal(page.calls.filter(c => c.url.endsWith('/budget')).length, 0)
})

test('expanded completed sessions show their summary once and keep the full model, attachments and diagnostics', async () => {
  const item = structuredClone(PAYLOAD.queue.items[1])
  const prompt = '整理本周的接口变更并把兼容性检查结果写入发布说明'
  const path = 'D:\\demo\\接口清单.md'
  Object.assign(item, {
    editTitle: prompt.slice(0, 20) + '...',
    prompt: prompt + '\n\n任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）\n@"' + path + '"',
    scheduledAtLocal: item.delivery.deliveredAtLocal,
    model: 'provider-copy-copy-copy-copy-copy-copy/deepseek-v4.1-flash-1214',
    permission: 'auto', reasoningEffort: 'high', workspaceTitle: '示例', cwd: 'D:\\demo',
  })
  const page = await mountList({ respond: () => ({ ...PAYLOAD, queue: { ...PAYLOAD.queue, items: [item] } }) })
  await page.act(() => clickable(page.tree, '已结束的会话 1'))
  const row = () => rowOf(page.tree, '整理本周')
  await page.act(() => clickable(row(), '详情'))
  const text = textOf(row())
  for (const value of [prompt, '会话已结束', '¥3.02', '今天 07:40', path]) {
    assert.equal(text.split(value).length - 1, 1, value)
  }
  assert.doesNotMatch(text, /任务附件（|整理本周.*\.\.\./)
  assert.match(text, /模型 provider-copy-copy-copy-copy-copy-copy \/ deepseek-v4.1-flash-1214/)
  assert.match(text, /计划与投递时间 今天 07:40/)
  assert.match(text, /权限 自动审查 目标会话 xyz/)
  assert.equal(nodes(row()).filter(n => n.type === 'button' && textOf(n) === '打开会话').length, 1)
  await page.act(() => clickable(row(), '打开会话'))
  assert.deepEqual(page.opened, ['session-xyz'])
  await page.act(() => clickable(row(), '诊断摘要'))
  assert.ok(component(page, 'vq-diagnostic'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('a custom title, distinct body and delayed delivery stay separate in history', async () => {
  const item = { ...PAYLOAD.queue.items[1], scheduledAtLocal: '2026-11-19 07:35' }
  const page = await mountList({ respond: () => ({ ...PAYLOAD, queue: { ...PAYLOAD.queue, items: [item] } }) })
  await page.act(() => clickable(page.tree, '历史'))
  const row = () => rowOf(page.tree, '跑测试')
  await page.act(() => clickable(row(), '详情'))
  assert.match(textOf(row()), /跑测试.*跑全部测试.*计划时间 今天 07:35 投递时间 今天 07:40/)
  await page.act(() => clickable(row(), '收起'))
  assert.doesNotMatch(textOf(row()), /跑全部测试|投递时间/)
  assert.match(textOf(row()), /今天 07:40 会话已结束 ¥3\.02/)
})

test('tabs filter the rows and the ended group starts collapsed', async () => {
  const page = await mountList()

  assert.doesNotMatch(page.text(), /跑测试/, 'ended rows are hidden behind the collapsed group')
  assert.match(page.text(), /已结束的会话 1/)
  assert.match(page.text(), /展开/)

  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  assert.match(page.text(), /整理本周进展/, 'the detail panel shows the prompt')
  assert.match(textOf(nodes(page.tree).find(node => node.props.className === 'vq-detail')), /预估花费 ≈ ¥8\.64/)
  assert.match(page.text(), /模型 deepseek \/ deepseek-reasoner/, 'and the pinned model, under the supplier that serves it')
  assert.match(page.text(), /仅可查看/, 'and the permission, in the words the settings page uses')

  await page.act(() => clickable(page.tree, '已结束的会话 1'))
  assert.match(page.text(), /跑测试/, 'expanding reveals the ended rows')
  assert.match(page.text(), /收起/)
  assert.match(page.text(), /今天 07:40/, 'the ended row shows when it was delivered')
  assert.match(page.text(), /¥3\.02/, 'and what it actually cost')

  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '详情'))
  assert.match(page.text(), /目标会话 xyz/, 'the delivery names the session without its prefix')
  assert.equal(page.text().match(/投递时间/g)?.length, 1)

  await page.act(() => clickable(page.tree, '历史'))
  assert.match(page.text(), /跑测试/)
  assert.doesNotMatch(page.text(), /写周报/, 'the ended tab hides live rows')

  await page.act(() => clickable(page.tree, '未执行'))
  assert.match(page.text(), /写周报/)
  assert.doesNotMatch(page.text(), /跑测试/, 'the waiting tab hides the ended rows')

  await page.act(() => clickable(page.tree, '全部'))
  assert.match(page.text(), /写周报/)
})

const dispatchEditor = page => nodes(page.tree).find(n => n.type === 'section' && n.props.id === 'vq-dispatch-settings')

// Model the two different /retask receipts and the actual /state detail.
// Each request gets a detached value, so a write cannot mutate the prior read.
function retaskHost(data, alter = () => {}) {
  const task = data.queue.items[0]
  task.scheduledAt ??= '2026-11-19T04:10:00Z'
  task.editTitle ??= task.title.slice(data.queue.titlePrefix.length)
  task.reasoningEffort ??= null
  return call => {
    if (!call.url.endsWith('/retask')) return structuredClone(data)
    const body = JSON.parse(call.body)
    const { id, scheduledAt } = task
    const reply = { ok: true, result: { id, changed: true } }
    task.updatedAt = 'v2'
    if ('model' in body) {
      task.model = body.model || null
      task.permission = body.permission || null
      task.reasoningEffort = body.reasoningEffort || null
      Object.assign(reply.result, { model: task.model, permission: task.permission, sessionId: task.sessionId,
        ...(task.reasoningEffort ? { reasoningEffort: task.reasoningEffort } : {}), title: task.editTitle, notes: [] })
    } else {
      if ('prompt' in body) task.prompt = body.prompt
      if ('title' in body) {
        task.editTitle = body.title || task.prompt.split('\n')[0].trim().slice(0, 60)
        task.title = data.queue.titlePrefix + task.editTitle
      }
      Object.assign(reply.result, { title: task.editTitle, scheduledAt, updatedAt: task.updatedAt })
    }
    alter(reply, task, data)
    return reply
  }
}

function dispatchPayload() {
  const data = structuredClone(PAYLOAD)
  data.queue.dispatch = { dispatchMode: 'limited', maxConcurrency: 3, running: 1, held: 1, persistent: true }
  data.queue.items[0].dispatchHeld = true
  data.queue.items[0].scheduledAt = '2026-11-18T22:00:00Z'
  data.window.nowUtc = '2026-11-19T00:10:00Z'
  return data
}

test('dispatch totals cover the entire queue, explain held slots and avoid guesses when the host cannot count', async () => {
  const data = dispatchPayload()
  const page = await mount({ respond: () => structuredClone(data) })
  const status = () => textOf(component(page, 'vq-dispatch-summary'))
  assert.match(status(), /并发上限 3 执行中 1 等待派发 1 按预约顺序/)
  await page.act(() => clickable(page.tree, '任务列表'))
  await page.act(() => component(page, 'vq-find').props.children[1].props.onChange({ target: { value: 'no match' } }))
  assert.match(status(), /执行中 1 等待派发 1/)
  Object.assign(data.queue.dispatch, { dispatchMode: 'serial', running: 2 })
  await sendSnapshot(page)
  assert.match(status(), /并发上限 1 .*并发已满/)
  Object.assign(data.queue.dispatch, { dispatchMode: 'staggered' })
  await sendSnapshot(page)
  assert.match(status(), /并发上限 不限 .*正在核对/)
  Object.assign(data.queue.dispatch, { held: 0 })
  await sendSnapshot(page)
  assert.equal(component(page, 'vq-dispatch-reason'), undefined)
  Object.assign(data.queue.dispatch, { held: 2, running: -1, warning: true })
  await sendSnapshot(page)
  assert.match(status(), /执行中 — 等待派发 —/)
  assert.doesNotMatch(status(), /并发已满|undefined|NaN|小时/)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('dispatch preview is reversible, uses the actual cap and retains the limited setting across modes', async () => {
  const data = dispatchPayload()
  data.queue.dispatch.running = 4
  const page = await mountList({ respond: () => structuredClone(data) })
  const impact = () => component(page, 'vq-dispatch-impact')
  const choose = label => page.act(() => clickable(dispatchEditor(page), label))
  await page.act(() => clickable(page.tree, '并发 3'))
  assert.equal(impact(), undefined)
  await setTaskField(page, 'vq-concurrency', '2')
  assert.match(textOf(impact()), /3 → 2 .*不会中断/)
  await choose('串行执行')
  assert.match(textOf(impact()), /3 → 1 .*保留并发数 2/)
  await choose('错峰执行')
  assert.match(textOf(impact()), /3 → 不限 .*谷价排期/)
  await choose('限制并发')
  assert.equal(taskControl(page, 'vq-concurrency').props.value, '2')
  await setTaskField(page, 'vq-concurrency', '5')
  assert.match(textOf(impact()), /3 → 5 .*谷价时段/)
  for (const value of ['0', '3']) {
    await setTaskField(page, 'vq-concurrency', value)
    assert.equal(impact(), undefined)
  }
  await choose('取消')
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('dispatch accepts only an unambiguous receipt and a matching, newly completed read', async () => {
  for (const issue of ['wrong mode', 'old limit', 'temporary', 'uncertain', 'missing policy', 'lost read', 'lost reply',
    'unsafe error', 'read error', 'read ok string']) {
    const data = dispatchPayload()
    const page = await mountList({ respond: call => {
      if (call.method === 'POST') {
        const result = { dispatchMode: 'limited', maxConcurrency: 5, persistent: true }
        Object.assign(data.queue.dispatch, result)
        if (issue === 'wrong mode') data.queue.dispatch.dispatchMode = 'serial'
        if (issue === 'old limit') data.queue.dispatch.maxConcurrency = 3
        if (issue === 'temporary') data.queue.dispatch.persistent = false
        if (issue === 'uncertain') result.uncertain = true
        if (issue === 'missing policy') delete data.queue.dispatch
        if (issue === 'unsafe error') result.code = 'constructor'
        if (issue === 'read error') data.error = 'PRIVATE'
        if (issue === 'read ok string') data.ok = 'false'
        if (issue === 'lost reply') throw Error('PRIVATE')
        return { ok: true, result }
      }
      if (issue === 'lost read' && data.queue.dispatch.maxConcurrency === 5) throw Error('PRIVATE')
      return structuredClone(data)
    } })
    await page.act(() => clickable(page.tree, '并发 3'))
    await setTaskField(page, 'vq-concurrency', '5')
    await page.act(() => {
      const field = taskControl(page, 'vq-concurrency')
      field.props.onKeyDown({ key: 'Enter', preventDefault() {} })
      clickable(dispatchEditor(page), '保存')
    })
    assert.equal(page.calls.filter(c => c.method === 'POST').length, 1, issue)
    assert.ok(page.calls.at(-1).url.endsWith('/state'), issue)
    assert.equal(taskControl(page, 'vq-concurrency').props.value, '5', issue)
    assert.match(textOf(dispatchEditor(page)), /未能确认派发设置/, issue)
    assert.doesNotMatch(page.text(), /派发设置已保存|PRIVATE|function Object/, issue)
    page.close()
  }
})

async function openTestEditor(page, identity = false) {
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), identity ? '改模型／权限' : '编辑任务'))
}

test('text saves reject conflicting content, version, time and acknowledgement without losing the draft', async () => {
  for (const issue of ['ok string', 'error', 'title', 'old body', 'prompt echo', 'version', 'time', 'rescheduled', 'status', 'delivery', 'missing', 'duplicate', 'no change']) {
    const data = structuredClone(PAYLOAD)
    data.queue.items[0].updatedAt = 'v1'
    const page = await mountList({ respond: retaskHost(data, (reply, task) => {
      if (issue === 'ok string') reply.ok = 'false'
      if (issue === 'error') reply.error = 'PRIVATE'
      if (issue === 'title') reply.result.title = 'wrong'
      if (issue === 'old body') task.prompt = 'another body'
      if (issue === 'prompt echo') reply.result.prompt = 'wrong'
      if (issue === 'version') task.updatedAt = 'v3'
      if (issue === 'time') reply.result.scheduledAt = '2030-01-01T00:00:00Z'
      if (issue === 'rescheduled') task.scheduledAt = '2030-01-01T00:00:00Z'
      if (issue === 'status') task.status = 'paused'
      if (issue === 'delivery') task.lastDelivery = { targetSessionId: 'session-b' }
      if (issue === 'missing') data.queue.items.shift()
      if (issue === 'duplicate') data.queue.items.push({ ...task })
      if (issue === 'no change') reply.result.changed = false
    }) })
    await openTestEditor(page)
    await setTaskField(page, 'vq-task-prompt', '保留修改')
    await page.act(() => {
      clickable(page.tree, '保存修改')
      taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true })
    })
    assert.equal(page.calls.filter(c => c.method === 'POST').length, 1, issue)
    assert.ok(page.calls.at(-1).url.endsWith('/state'), issue)
    assert.equal(taskControl(page, 'vq-task-prompt').props.value, '保留修改', issue)
    assert.match(page.text(), /草稿仍在|未能确认修改结果/, issue)
    assert.doesNotMatch(page.text(), /原排期不变|PRIVATE/, issue)
    page.close()
  }
})

test('clearing a title uses the first line of the saved text and does not requeue a paused task', async () => {
  const data = structuredClone(PAYLOAD)
  Object.assign(data.queue.items[0], { updatedAt: 'v1', status: 'paused' })
  const page = await mountList({ respond: retaskHost(data) })
  await openTestEditor(page)
  await setTaskField(page, 'vq-task-name', '')
  await setTaskField(page, 'vq-task-prompt', '  第一行\n第二行 ')
  await page.act(() => clickable(page.tree, '保存修改'))
  assert.equal(component(page, 'vq-dialog'), undefined)
  assert.match(textOf(component(page, 'vq-toast')), /原排期不变/)
  assert.equal(data.queue.items[0].editTitle, '第一行')
  assert.equal(data.queue.items[0].status, 'paused')
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
})

test('identity verification compares the route, effort, permission, session and appointment in both responses', async () => {
  for (const issue of ['route', 'effort', 'permission', 'session', 'saved route', 'saved effort', 'saved permission',
    'saved session', 'appointment', 'uncertain', 'no change', 'valid']) {
    const data = thinkingPanel()
    const model = data.choices.defaultModel
    Object.assign(data.queue.items[0], { model, reasoningEffort: 'high', updatedAt: 'v1' })
    const page = await mountList({ respond: retaskHost(data, (reply, task) => {
      if (issue === 'route') reply.result.model = 'workbuddy/hy4std'
      if (issue === 'effort') delete reply.result.reasoningEffort
      if (issue === 'permission') reply.result.permission = 'danger-full-access'
      if (issue === 'session') reply.result.sessionId = 'session-wrong'
      if (issue === 'saved route') task.model = 'another/model'
      if (issue === 'saved effort') task.reasoningEffort = 'off'
      if (issue === 'saved permission') task.permission = 'read-only'
      if (issue === 'saved session') task.sessionId = reply.result.sessionId = 'session-wrong'
      if (issue === 'appointment') task.scheduledAt = '2026-11-19T04:45:00Z'
      if (issue === 'uncertain') reply.uncertain = true
      if (issue === 'no change') reply.result.changed = false
    }) })
    await openTestEditor(page, true)
    const editor = () => component(page, 'vq-retask')
    await page.act(() => pickThinking(page, '最高').props.onClick())
    await page.act(() => byAria(editor(), '权限').props.onChange({ target: { value: 'workspace-write' } }))
    await page.act(() => { clickable(editor(), '保存'); clickable(editor(), '保存') })
    assert.equal(page.calls.filter(c => c.method === 'POST').length, 1, issue)
    assert.ok(page.calls.at(-1).url.endsWith('/state'))
    const toast = component(page, 'vq-toast')
    if (issue === 'valid') {
      assert.equal(editor(), undefined)
      assert.match(textOf(toast), /已更新执行身份/)
    } else {
      assert.equal(toast.props['data-tone'], 'error', issue)
      assert.equal(byAria(editor(), '模型').props.value, model, issue)
      assert.equal(byAria(editor(), '权限').props.value, 'workspace-write', issue)
      assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true', issue)
    }
    page.close()
  }
})

test('a second click on an unchanged handler cannot write while identity readback is pending', async () => {
  const data = structuredClone(PAYLOAD)
  const host = retaskHost(data)
  let finish
  const page = await mountList({ respond: call => {
    if (call.method === 'GET' && data.queue.items[0].updatedAt === 'v2') {
      return new Promise(resolve => { finish = () => resolve(host(call)) })
    }
    return host(call)
  } })
  await openTestEditor(page, true)
  await page.act(() => byAria(component(page, 'vq-retask'), '模型').props.onChange({ target: { value: 'workbuddy/hy4std' } }))
  const button = nodes(component(page, 'vq-retask')).find(n => n.type === 'button' && textOf(n) === '保存')
  await page.act(() => button.props.onClick())
  assert.equal(component(page, 'vq-retask').props['aria-busy'], true)
  assert.doesNotMatch(page.text(), /已更新执行身份/)
  await page.act(() => button.props.onClick())
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
  await page.act(() => finish())
  assert.match(textOf(component(page, 'vq-toast')), /已更新执行身份/)
})

test('edit conflicts compare and copy the exact draft, recheck before replacement and keep the next edit version', async () => {
  const data = structuredClone(PAYLOAD)
  const task = data.queue.items[0]
  const attachment = '\n\n任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）\n@"D:\\资料\\附件.txt"'
  Object.assign(task, { updatedAt: 'v1', prompt: '原始内容' + attachment })
  const host = retaskHost(data)
  const page = await mountList({ respond: host })
  const copied = []
  window.navigator = { clipboard: { writeText: async text => copied.push(text) } }
  await openTestEditor(page)
  const conflict = () => component(page, 'vq-conflict')
  const field = () => taskControl(page, 'vq-task-prompt').props
  const click = text => page.act(() => clickable(conflict(), text))
  await setTaskField(page, 'vq-task-name', '新草稿')
  await setTaskField(page, 'vq-task-prompt', '内容修改')
  // Even a host which fails to change updatedAt must not hide changed text.
  Object.assign(task, { prompt: '最新任务内容', editTitle: '新任务' })
  await sendSnapshot(page)
  assert.equal(field().value, '内容修改')
  assert.equal(byAria(conflict(), '最新任务').props.value, '新任务\n\n最新任务内容')
  const draft = '新草稿\n\n内容修改' + attachment
  assert.equal(byAria(conflict(), '当前草稿').props.value, draft)
  assert.deepEqual(copied, [])
  await click('复制草稿')
  assert.deepEqual(copied, [draft])
  assert.equal([...page.storage.values()].some(text => text.includes('内容修改')), false)
  await click('重新载入')
  await page.act(() => conflict().props.onKeyDown({ key: 'Escape' }))
  assert.equal(field().value, '内容修改')
  await click('重新载入')
  Object.assign(task, { updatedAt: 'revised', prompt: '第二次修改' })
  await click('替换草稿')
  assert.match(page.text(), /任务再次发生变化/)
  assert.equal(field().value, '内容修改')
  assert.doesNotMatch(textOf(conflict()), /替换草稿/)
  await click('重新载入')
  await click('替换草稿')
  assert.equal(conflict(), undefined)
  assert.equal(field().value, '第二次修改')
  assert.deepEqual(attachmentNames(page), [])
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  await setTaskField(page, 'vq-task-prompt', '核对后的正文')
  await page.act(() => clickable(page.tree, '保存修改'))
  assert.deepEqual(JSON.parse(page.calls.find(c => c.method === 'POST').body),
    { id: task.id, expectedUpdatedAt: 'revised', prompt: '核对后的正文' })
  assert.equal(component(page, 'vq-dialog'), undefined)
})

test('missing and delivered tasks allow manual draft copying but never reloading or submitting it', async () => {
  for (const issue of ['gone', 'delivered', 'running']) {
    const data = structuredClone(PAYLOAD)
    const page = await mountList({ respond: retaskHost(data) })
    window.navigator = { clipboard: { writeText: async () => { throw Error('denied') } } }
    await openTestEditor(page)
    await setTaskField(page, 'vq-task-prompt', '保留这段文字')
    if (issue === 'gone') data.queue.items.shift()
    if (issue === 'delivered') data.queue.items[0].delivery = { targetSessionId: 'session-b' }
    if (issue === 'running') data.queue.items[0].executionActive = true
    await sendSnapshot(page)
    const conflict = () => component(page, 'vq-conflict')
    assert.doesNotMatch(textOf(conflict()), /重新载入|替换草稿/)
    await page.act(() => clickable(conflict(), '复制草稿'))
    assert.match(textOf(conflict()), /Ctrl\+C/)
    assert.equal(taskControl(page, 'vq-task-prompt').props.value, '保留这段文字')
    await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', metaKey: true }))
    assert.equal(page.calls.some(c => c.method === 'POST'), false)
    page.close()
  }
})

function singleChangeHost(action, alter = () => {}) {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  data.window.nowUtc = '2026-11-19T00:10:00Z'
  Object.assign(item, { updatedAt: 'v1', scheduledAt: '2026-11-19T04:10:00Z', status: action === 'pause' ? 'active' : 'paused' })
  const respond = call => {
    if (call.method === 'GET') return structuredClone(data)
    const reply = { ok: true, result: { changed: [item.id], skipped: [] } }
    item.status = action === 'pause' ? 'paused' : 'active'
    if (action === 'resume') {
      const move = { id: item.id, from: item.scheduledAt, to: '2026-11-20T05:40:30.000Z', toLocal: '2026-11-20 13:40:30 (Asia/Shanghai)' }
      reply.result.moved = [move]
      Object.assign(item, { scheduledAt: move.to, scheduledAtLocal: move.toLocal })
    }
    alter(reply, item, data)
    return reply
  }
  return { data, item, respond }
}

test('pause and resume verify the final state, original seat and zoned appointment before announcing success', async () => {
  for (const [action, issues] of [
    ['pause', ['status', 'held', 'moved', 'other seat', 'error', 'missing', 'delivery']],
    ['resume', ['status', 'moved', 'skipped', 'wrong id', 'duplicate', 'null', 'wrong origin', 'wrong local', 'wrong zone',
      'invalid date', 'impossible month', 'earlier', 'other seat', 'other wall', 'uncertain', 'past', 'now due', 'changed zone']],
  ]) {
    for (const issue of issues) {
      const { respond } = singleChangeHost(action, (reply, item, data) => {
        const receipt = reply.result
        const move = receipt.moved?.[0]
        if (issue === 'status') item.status = action === 'pause' ? 'active' : 'paused'
        if (issue === 'held') item.dispatchHeld = true
        if (issue === 'moved') receipt.moved = action === 'pause' ? [{ id: item.id }] : undefined
        if (issue === 'other seat') item.scheduledAt = '2026-11-21T04:10:00Z'
        if (issue === 'error') reply.error = 'PRIVATE'
        if (issue === 'missing') data.queue.items.shift()
        if (issue === 'delivery') item.executionActive = true
        if (issue === 'skipped') receipt.skipped.push({ id: item.id, reason: 'ended' })
        if (issue === 'wrong id') move.id = 'other'
        if (issue === 'duplicate') receipt.moved.push({ ...move })
        if (issue === 'null') receipt.moved = [null]
        if (issue === 'wrong origin') move.from = '2026-11-19T04:10:30Z'
        if (issue === 'wrong local') move.toLocal = '2026-11-20 13:41:30'
        if (issue === 'wrong zone') move.toLocal = '2026-11-20 13:40:30 (UTC)'
        if (issue === 'invalid date') move.toLocal = '2026-11-31 25:99'
        if (issue === 'impossible month') move.to = item.scheduledAt = '2026-11-31T05:40:30Z'
        if (issue === 'earlier') {
          move.to = item.scheduledAt = '2026-11-19T03:10:00Z'
          move.toLocal = item.scheduledAtLocal = '2026-11-19 11:10:00'
        }
        if (issue === 'other wall') item.scheduledAtLocal = '2026-11-20 11:10:00'
        if (issue === 'uncertain') receipt.uncertain = true
        if (issue === 'now due') data.window.nowUtc = move.to
        if (issue === 'changed zone') {
          data.window.timeZone = 'UTC'
          item.scheduledAtLocal = '2026-11-20 05:40:30 (UTC)'
        }
      })
      // Keep host clock changes out of the mock write, just as in a real request.
      const page = await mountList({ respond: call => {
        const value = respond(call)
        if (issue === 'past' && call.method === 'GET') value.window.nowUtc = '2026-11-20T06:00:00Z'
        return value
      } })
      const label = action === 'resume' ? '恢复' : '暂停'
      await page.act(() => {
        const control = clickable(rowOf(page.tree, '写周报'), label)
        control.props.onClick({ preventDefault() {}, stopPropagation() {} })
      })
      assert.equal(page.calls.filter(c => c.method === 'POST').length, 1, issue)
      assert.ok(page.calls.at(-1).url.endsWith('/state'), issue)
      assert.equal(component(page, 'vq-toast').props['data-tone'], 'error', issue)
      assert.doesNotMatch(textOf(component(page, 'vq-toast')), /已暂停|已恢复|PRIVATE/, issue)
      assert.equal(component(page, 'vq-single-shift'), undefined, issue)
      page.close()
    }
  }
})

test('one confirmed resumption compares the actual appointments in both views and drops outdated times', async () => {
  const { respond, item } = singleChangeHost('resume', (reply, task) => { task.dispatchHeld = true })
  const page = await mountList({ respond })
  const summary = () => component(page, 'vq-single-shift')
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '恢复'))
  assert.equal(component(page, 'vq-toast').props['data-tone'], 'ok')
  assert.match(textOf(summary()), /已恢复并改期 写周报.*2026-11-19 12:10.*2026-11-20 13:40:30.*延后 1 天 1 小时 30 分钟 30 秒/)
  await page.act(() => clickable(page.tree, '时间线'))
  assert.match(textOf(summary()), /写周报/)
  await sendSnapshot(page)
  assert.match(textOf(summary()), /2026-11-20 13:40:30/)
  item.scheduledAt = '2026-11-21T05:40:30Z'
  item.scheduledAtLocal = '2026-11-21 13:40:30'
  await sendSnapshot(page)
  assert.equal(summary(), undefined)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
})

test('resumption across a repeated local hour uses elapsed UTC time and supports keyboard dismissal', async () => {
  const { data, item, respond } = singleChangeHost('resume', (reply, task) => {
    const move = reply.result.moved[0]
    move.to = task.scheduledAt = '2027-11-07T06:30:00Z'
    move.toLocal = task.scheduledAtLocal = '2027-11-07 01:30:00 (America/New_York)'
  })
  Object.assign(data.window, { nowUtc: '2027-11-07T03:00:00Z', nowLocal: '2027-11-06 23:00', timeZone: 'America/New_York' })
  Object.assign(item, { scheduledAt: '2027-11-07T05:30:00Z', scheduledAtLocal: '2027-11-07 01:30:00 (America/New_York)' })
  const page = await mount({ locale: 'en-US', respond })
  await page.act(() => clickable(track(page), 'Resume'))
  const shift = component(page, 'vq-single-shift')
  assert.match(textOf(shift), /2027-11-07 01:30.*2027-11-07 01:30.*1 h later/)
  await page.act(() => shift.props.onKeyDown({ key: 'Escape' }))
  assert.equal(component(page, 'vq-single-shift'), undefined)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
})

test('pause, resume and dispatch start effects follow real changes once, including for held tasks', async () => {
  const { data, item } = singleChangeHost('pause')
  const { panel, events } = motionPanel()
  const page = await mount({ panel, respond: () => structuredClone(data) })
  for (const status of ['paused', 'active']) {
    item.status = status
    item.dispatchHeld = status === 'active'
    await sendSnapshot(page)
    assert.deepEqual(events.splice(0), [['vq-toggle-task', item.id], ['vq-task-state', item.id]])
    await sendSnapshot(page)
    assert.deepEqual(events, [])
  }
  Object.assign(item, { executionActive: true, dispatchHeld: false })
  await sendSnapshot(page)
  assert.equal(events.splice(0).filter(([name]) => name === 'vq-dispatch-start').length, 1)
  await sendSnapshot(page)
  assert.deepEqual(events, [])
})

test('a desktop still running the old scheduler shows where to find dispatch settings and how to reload', async () => {
  let data = structuredClone(PAYLOAD)
  delete data.queue.dispatch
  const page = await mountList({ respond: () => data })
  const toggle = () => component(page, 'vq-dispatch-toggle')
  assert.equal(textOf(toggle()), '派发模式')
  await page.act(() => clickable(page.tree, '派发模式'))
  assert.match(textOf(component(page, 'vq-dispatch-warning')), /完全退出并重新打开 DeepSeek Harness/)
  assert.equal(toggle().props['aria-expanded'], true)
  assert.equal(dispatchEditor(page), undefined)
  assert.equal(nodes(page.tree).some(n => n.props.id === 'vq-concurrency'), false)
  data = dispatchPayload()
  await page.act(() => clickable(page.tree, '刷新'))
  assert.equal(component(page, 'vq-dispatch-warning'), undefined)
  assert.equal(toggle().props['aria-expanded'], false)
  assert.match(textOf(toggle()), /派发模式 并发 3/)
  await page.act(() => clickable(page.tree, '派发模式'))
  assert.match(textOf(dispatchEditor(page)), /串行执行 限制并发 错峰执行/)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('dispatch settings use the current queue, preserve the limit between modes and submit once', async () => {
  const data = dispatchPayload()
  const page = await mount({ respond: call => {
    if (!call.url.endsWith('/dispatch')) return data
    const { dispatchMode, maxConcurrency } = JSON.parse(call.body)
    data.queue.dispatch = { ...data.queue.dispatch, dispatchMode, maxConcurrency }
    return { ok: true, result: { dispatchMode, maxConcurrency, persistent: true } }
  } })
  const editor = () => dispatchEditor(page)
  const field = () => nodes(page.tree).find(n => n.props.id === 'vq-concurrency')
  const hints = () => nodes(component(page, 'vq-dispatch-hints')).filter(n =>
    n.type === 'span' && !n.props['aria-hidden']).map(textOf)
  const posts = () => page.calls.filter(call => call.method === 'POST').map(call => JSON.parse(call.body))
  assert.equal(textOf(component(page, 'vq-dispatch-name')), '派发模式')
  assert.match(textOf(track(page)), /等待派发/)
  assert.doesNotMatch(textOf(track(page)), /逾期无回执|待核对/)
  await page.act(() => clickable(page.tree, '并发 3'))
  assert.equal(editor().props['aria-label'], '派发模式')
  assert.doesNotMatch(textOf(editor()), /派发模式/, 'the toolbar already names the settings')
  const counts = component(page, 'vq-dispatch-counts')
  assert.equal(textOf(counts), '执行中 1 等待派发 1')
  assert.deepEqual(nodes(counts).filter(n => n.props['data-state']).map(n => n.props['data-state']), ['running', 'held'])
  assert.ok(nodes(counts).every(n => n.type !== 'button'), 'dispatch counts do not change list filters')
  assert.equal(textOf(component(page, 'vq-dispatch-choices')), '串行执行 限制并发 错峰执行')
  assert.deepEqual(hints(), ['满额时排队，调低上限不中断任务。'])
  assert.equal(field().props.value, '3')
  await page.act(() => clickable(editor(), '增加最大并发数'))
  assert.equal(field().props.value, '4')
  await page.act(() => clickable(editor(), '串行执行'))
  assert.equal(field(), undefined)
  assert.equal(textOf(component(page, 'vq-dispatch-fixed')), '固定为 1')
  assert.deepEqual(hints(), ['按排期逐个执行，失败后仍继续。'])
  await page.act(() => clickable(editor(), '错峰执行'))
  assert.equal(field(), undefined)
  assert.equal(textOf(component(page, 'vq-dispatch-fixed')), '不限')
  assert.deepEqual(hints(), ['按预约时间启动，允许任务重叠。'])
  await page.act(() => clickable(editor(), '限制并发'))
  assert.equal(field().props.value, '4')
  for (const value of ['', '0', '-1', '2.5', '1e3', '9007199254740992']) {
    await page.act(() => field().props.onChange({ target: { value } }))
    assert.equal(field().props['aria-invalid'], true)
    assert.match(textOf(editor()), /大于 0 的整数/)
    assert.equal(nodes(editor()).find(n => textOf(n) === '保存' && n.type === 'button').props.disabled, true)
  }
  assert.deepEqual(posts(), [])
  await page.act(() => field().props.onChange({ target: { value: '8' } }))
  await page.act(() => { clickable(editor(), '保存'); clickable(editor(), '保存') })
  assert.deepEqual(posts(), [{ dispatchMode: 'limited', maxConcurrency: 8, expectedDispatchMode: 'limited', expectedMaxConcurrency: 3 }])
  assert.equal(editor(), undefined)
  assert.match(textOf(component(page, 'vq-dispatch-toggle')), /并发 8/)
})

test('dispatch keeps the draft when an acknowledgement is incomplete or names a different policy', async () => {
  const data = dispatchPayload()
  const replies = [{}, { dispatchMode: 'limited', maxConcurrency: 3, persistent: true },
    { dispatchMode: 'serial', maxConcurrency: 3, persistent: false }]
  const page = await mount({ respond: call => {
    if (!call.url.endsWith('/dispatch')) return structuredClone(data)
    const result = replies.shift()
    if (!replies.length) Object.assign(data.queue.dispatch, result)
    return { ok: true, result }
  } })
  await page.act(() => clickable(page.tree, '并发 3'))
  await page.act(() => clickable(dispatchEditor(page), '串行执行'))
  for (let i = 0; i < 2; i++) {
    await page.act(() => clickable(dispatchEditor(page), '保存'))
    assert.ok(dispatchEditor(page))
    assert.match(textOf(dispatchEditor(page)), /未能确认派发设置/)
    assert.equal(textOf(component(page, 'vq-dispatch-fixed')), '固定为 1')
    assert.doesNotMatch(page.text(), /派发设置已保存/)
  }
  await page.act(() => clickable(dispatchEditor(page), '保存'))
  assert.equal(dispatchEditor(page), undefined)
  assert.match(page.text(), /设置只在本次运行中生效/)
})

test('dispatch settings cancel without writes, show Host conflicts and work in the English list', async () => {
  const data = dispatchPayload()
  const page = await mountList({ locale: 'en-US', respond: call => call.method === 'POST'
    ? { ok: false, result: { code: 'dispatch_changed' } } : data })
  const editor = () => dispatchEditor(page)
  assert.match(page.text(), /Waiting for a slot/)
  assert.equal(textOf(component(page, 'vq-dispatch-name')), 'Dispatch mode')
  await page.act(() => clickable(page.tree, 'Dispatch mode'))
  const counts = component(page, 'vq-dispatch-counts')
  assert.equal(textOf(counts), 'Running 1 Waiting 1')
  assert.equal(nodes(counts).find(n => n.props['data-state'] === 'held').props.title, 'Waiting for a slot')
  await page.act(() => clickable(editor(), 'Staggered'))
  assert.equal(textOf(component(page, 'vq-dispatch-fixed')), 'No limit')
  await page.act(() => editor().props.onKeyDown({ key: 'Escape' }))
  assert.equal(editor(), undefined)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  await page.act(() => clickable(page.tree, 'Dispatch mode'))
  await page.act(() => clickable(editor(), 'Serial'))
  assert.equal(textOf(component(page, 'vq-dispatch-fixed')), 'Fixed at 1')
  await page.act(() => clickable(editor(), 'Save'))
  const posted = page.calls.find(c => c.url.endsWith('/dispatch'))
  assert.equal(JSON.parse(posted.body).dispatchMode, 'serial')
  assert.match(textOf(editor()), /Dispatch settings changed elsewhere/)
  assert.match(textOf(component(page, 'vq-dispatch-toggle')), /Limit 3/)
  await page.act(() => clickable(editor(), 'Cancel'))
  assert.equal(editor(), undefined)
})


test('the add-task dialog validates, submits and toasts', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.match(page.text(), /任务名称（选填）/, 'the name is optional')
  assert.doesNotMatch(page.text(), /执行方式/, 'one execution mode needs no picker')
  assert.doesNotMatch(page.text(), /立即执行/, 'the undeliverable peak-time option is gone')
  const dialog = nodes(page.tree).find(node => node.props.role === 'dialog')
  const plan = nodes(dialog).find(node => node.props.className === 'vq-plan')
  assert.deepEqual(nodes(plan).filter(node => node.type === 'dd').map(textOf), ['今天 12:00', '≈ ¥8.64'])
  assert.doesNotMatch(textOf(dialog), /队列位置|第 \d+ 位/)
  assert.doesNotMatch(textOf(dialog), /剩余容量|当前谷价时段已满/)
  assert.equal(textOf(component(page, 'vq-left')), '今日剩余 ¥14.69')

  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.text(), /请填写任务内容/)
  assert.doesNotMatch(page.text(), /请填写任务名称/)
  assert.equal(nodes(page.tree).find(n => n.props.id === 'vq-task-prompt').props['aria-invalid'], 'true')
  assert.equal(page.calls.filter(call => call.url.endsWith('/enqueue')).length, 0, 'and nothing is sent')

  const name = nodes(page.tree).find(node => node.type === 'input' && node.props?.id === 'vq-task-name')
  await page.act(() => name.props.onInput({ target: { value: '写周报' } }))
  const prompt = nodes(page.tree).find(node => node.type === 'textarea' && node.props?.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: '整理本周进展' } }))

  const submit = nodes(page.tree).find(node => node.type === 'input' && node.props?.id === 'vq-task-name')
  await page.act(() => submit.props.onKeyDown({ key: 'Enter', preventDefault() {} }))
  await page.settle()

  const sent = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.ok(sent, 'Enter submits the form')
  assert.equal(sent.method, 'POST')
  assert.deepEqual(enqueuePayload(sent), { tasks: [{ prompt: '整理本周进展', title: '写周报' }] })
  assert.match(await pageText(page), /已排入|已加入队列/, 'a toast confirms the queue')
})

test('a prompt alone is enough, including when the optional name contains only spaces', async () => {
  for (const title of ['', '   ']) {
    const page = await mount()
    await page.act(() => clickable(page.tree, '加入任务'))
    const field = id => nodes(page.tree).find(n => n.props.id === id)
    assert.equal(field('vq-task-prompt').props.autoFocus, true)
    assert.equal(field('vq-task-name').props.placeholder, '留空时使用任务内容的第一行')
    if (title) await page.act(() => field('vq-task-name').props.onInput({ target: { value: title } }))
    await page.act(() => field('vq-task-prompt').props.onChange({ target: { value: ' \n  ' } }))
    await page.act(() => clickable(page.tree, '排入队列'))
    assert.match(page.text(), /请填写任务内容/)
    assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
    await page.act(() => field('vq-task-prompt').props.onInput({ target: { value: '  整理周报\n按项目分组  ' } }))
    assert.doesNotMatch(page.text(), /请填写任务内容/)
    await page.act(() => field('vq-task-prompt').props.onKeyDown({ key: 'Enter', metaKey: true }))
    const requests = page.calls.filter(call => call.url.endsWith('/enqueue'))
    assert.deepEqual(requests.map(enqueuePayload), [{ tasks: [{ prompt: '整理周报\n按项目分组' }] }])
  }
})

// The desktop bridge owns path resolution. The browser's input.value only
// contains a fake path, and the queue must never receive the file's bytes.
function mockHostPaths(t, pathFor) {
  const original = Object.getOwnPropertyDescriptor(globalThis, '__DSH_HOST_PATHS__')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, '__DSH_HOST_PATHS__', original)
    else delete globalThis.__DSH_HOST_PATHS__
  })
  if (pathFor) globalThis.__DSH_HOST_PATHS__ = { pathFor }
  else delete globalThis.__DSH_HOST_PATHS__
}

const taskControl = (page, id) => nodes(page.tree).find(n => n.props.id === id)
const setTaskField = (page, id, value) => page.act(() => taskControl(page, id).props.onChange({ target: { value } }))
const attachmentNames = page => nodes(page.tree).map(n => n.props['aria-label'])
  .filter(label => label?.startsWith('移除附件 ')).map(label => label.slice('移除附件 '.length))

function assertFilePickerOnly(page, disabled = false) {
  const section = nodes(page.tree).find(n => n.props.className === 'vq-attachments')
  const add = nodes(section).find(n => n.type === 'button' && textOf(n) === '添加文件')
  assert.ok(add)
  assert.equal(Boolean(add.props.disabled), disabled)
  assert.doesNotMatch(textOf(section), /填写路径|取消填写/)
  assert.equal(nodes(section).some(n => n.type === 'input' && n.props.type !== 'file'), false)
}

async function selectFiles(page, ...names) {
  const picker = taskControl(page, 'vq-task-files')
  assert.equal(picker.props.type, 'file')
  assert.equal(picker.props.multiple, true)
  const files = names.map(name => new File(['private contents'], name))
  const target = { files, value: names.length ? 'C:\\fakepath\\' + names[0] : '' }
  await page.act(() => picker.props.onChange({ target, currentTarget: target }))
  assert.equal(target.value, '', 'picking the same file again must fire another change')
}

test('task attachments keep only distinct paths, require instructions and stay with one task', async t => {
  mockHostPaths(t, file => 'D:\\项目 资料\\' + file.name)
  const page = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? acceptedTask() : PAYLOAD })
  await page.act(() => clickable(page.tree, '加入任务'))
  assertFilePickerOnly(page)
  await selectFiles(page, '报告.pdf', '草稿.txt', '图 1.png')
  await selectFiles(page, '报告.pdf')
  await selectFiles(page) // Cancelling the picker leaves prior selections intact.
  assert.deepEqual(attachmentNames(page), ['报告.pdf', '草稿.txt', '图 1.png'])
  await page.act(() => clickable(page.tree, '移除附件 草稿.txt'))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.text(), /请填写任务内容/)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  const prompt = '汇总 @负责人 的意见\n保留图表'
  await setTaskField(page, 'vq-task-prompt', prompt)
  await setTaskField(page, 'vq-task-name', '汇总')
  const choose = (label, value) => page.act(() => nodes(page.tree)
    .find(n => n.type === 'select' && n.props['aria-label'] === label).props.onChange({ target: { value } }))
  await choose('工作区', PAYLOAD.workspaces[0].path)
  await page.act(() => clickable(page.tree, '执行身份'))
  await choose('模型', 'workbuddy/glm-5.4')
  await choose('权限', 'read-only')
  await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  const writes = page.calls.filter(c => c.method === 'POST')
  assert.equal(writes.length, 1)
  assert.match(writes[0].url, /\/enqueue$/)
  const body = enqueuePayload(writes[0])
  const instructions = body.tasks[0].prompt
  assert.ok(instructions.startsWith(prompt + '\n'))
  assert.deepEqual(instructions.split('\n').filter(line => line.startsWith('@"')), [
    '@"D:\\项目 资料\\报告.pdf"', '@"D:\\项目 资料\\图 1.png"',
  ])
  assert.doesNotMatch(instructions, /fakepath|草稿\.txt|private contents/)
  assert.deepEqual(body, {
    cwd: PAYLOAD.workspaces[0].path, workspaceId: 'ws-1',
    tasks: [{ title: '汇总', prompt: instructions, model: 'workbuddy/glm-5.4', permission: 'read-only' }],
  })
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.deepEqual(attachmentNames(page), [])
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '')
})

test('attachment focus follows replacements, merged paths and the remaining files', async t => {
  mockHostPaths(t, file => '/samples/' + file.name)
  const focused = []
  const button = name => ({ focus() { focused.push(name) } })
  const page = await mount({
    panel(tree) {
      const section = nodes(tree).find(n => n.props.className === 'vq-attachments')
      if (!section) return null
      const rows = attachmentNames({ tree }).map(name => ({
        querySelector: () => button(name), scrollIntoView() {},
      }))
      section.props.ref.current = {
        contains: () => false,
        querySelectorAll: () => rows,
        querySelector: selector => selector.includes('.vq-file-actions') ? button('add') : null,
      }
      return null
    },
  })
  document.body = {}
  document.activeElement = document.body
  const choose = label => page.act(() => clickable(page.tree, label))
  await choose('加入任务')
  await selectFiles(page, 'one', 'two', 'three', 'four')
  await choose('重新选择附件 three')
  await selectFiles(page, 'new')
  await choose('重新选择附件 new')
  await selectFiles(page, 'one')
  assert.deepEqual(attachmentNames(page), ['one', 'two', 'four'])
  await choose('移除附件 two')
  await choose('移除附件 four')
  await choose('移除附件 one')
  assert.deepEqual(focused, ['new', 'one', 'four', 'one', 'add'])
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('an oversized UTF-8 task keeps its attachments without starting a submission', async t => {
  mockHostPaths(t, file => '/work/项目/' + file.name)
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await selectFiles(page, '周 报.md')
  assert.deepEqual(attachmentNames(page), ['周 报.md'])
  await setTaskField(page, 'vq-task-prompt', '样'.repeat(90_000))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.text(), /任务内容和路径过长/)
  assert.deepEqual(attachmentNames(page), ['周 报.md'])
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('a mixed selection with a missing path never queues a partial set of attachments', async t => {
  mockHostPaths(t, file => file.name === 'bad' ? '' : '/work/' + file.name)
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'Read both files')
  await selectFiles(page, 'one.md', 'bad')
  assertFilePickerOnly(page)
  assert.match(page.text(), /未能获取文件路径/)
  await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(attachmentNames(page).length, 0)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  await selectFiles(page, 'one.md', 'two.md')
  assert.deepEqual(attachmentNames(page), ['one.md', 'two.md'])
  assert.doesNotMatch(page.text(), /未能获取文件路径/)
})

test('hosts without a path bridge disable adding attachments and allow ordinary tasks', async t => {
  mockHostPaths(t)
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  assertFilePickerOnly(page, true)
  assert.match(page.text(), /无法提供本地文件路径/)
  assert.equal(taskControl(page, 'vq-task-files'), undefined)
  await setTaskField(page, 'vq-task-prompt', '列出差异')
  await page.act(() => clickable(page.tree, '排入队列'))
  const sent = page.calls.find(c => c.url.endsWith('/enqueue'))
  assert.equal(JSON.parse(sent.body).tasks[0].prompt, '列出差异')
})

test('editing without a path bridge still shows and removes existing attachments', async t => {
  mockHostPaths(t)
  const snapshot = structuredClone(PAYLOAD)
  Object.assign(snapshot.queue.items[0], {
    updatedAt: 'v1',
    prompt: '写周报\n\n任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）\n@"D:\\资料\\旧附件.pdf"',
  })
  const page = await mountList({ respond: retaskHost(snapshot) })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '编辑任务'))
  assertFilePickerOnly(page, true)
  assert.deepEqual(attachmentNames(page), ['旧附件.pdf'])
  await page.act(() => clickable(page.tree, '移除附件 旧附件.pdf'))
  await page.act(() => clickable(page.tree, '保存修改'))
  const sent = page.calls.find(c => c.url.endsWith('/retask'))
  assert.equal(JSON.parse(sent.body).prompt, '写周报')
})

test('Windows line endings preserve attachment checks and do not make an untouched edit dirty', async t => {
  mockHostPaths(t)
  const data = structuredClone(PAYLOAD)
  data.canCheckFiles = true
  const prompt = '写周报\r\n保留原文'
  Object.assign(data.queue.items[0], { updatedAt: 'v1', prompt: prompt +
    '\r\n\r\n任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）\r\n@"D:\\资料\\原文.pdf"\r\n@"D:\\资料\\计划.txt"' })
  const page = await mountList({ respond: call => call.url.endsWith('/check-files')
    ? { ok: true, results: ['ok', 'ok'] } : data })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '编辑任务'))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, prompt)
  assert.deepEqual(attachmentNames(page), ['原文.pdf', '计划.txt'])
  const check = page.calls.find(c => c.url.endsWith('/check-files'))
  assert.deepEqual(JSON.parse(check.body).paths, ['D:\\资料\\原文.pdf', 'D:\\资料\\计划.txt'])
  await page.act(() => clickable(page.tree, '取消'))
  assert.equal(taskControl(page, 'vq-task-prompt'), undefined)
  assert.equal(page.calls.some(c => c.url.endsWith('/retask')), false)
})

test('a failed attachment selection can be dismissed without sending invalid paths', async t => {
  mockHostPaths(t, file => {
    if (file.name === '失败.txt') throw new Error('path unavailable')
    if (file.name === '虚拟.txt') return 'C:\\fakepath\\虚拟.txt'
    if (file.name === '相对.txt') return 'relative/file.md'
    if (file.name === '可读取.txt') return 'D:\\文档\\可读取.txt'
    return ''
  })
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', '读取附件')
  await selectFiles(page, '可读取.txt')
  for (const name of ['空值.txt', '失败.txt', '虚拟.txt', '相对.txt']) {
    await selectFiles(page, name)
    assert.match(page.text(), /未能获取文件路径/)
    assert.deepEqual(attachmentNames(page), ['可读取.txt'])
  }
  await page.act(() => clickable(page.tree, '忽略本次文件选择'))
  assert.doesNotMatch(page.text(), /未能获取文件路径/)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  await page.act(() => clickable(page.tree, '排入队列'))
  const sent = page.calls.find(c => c.url.endsWith('/enqueue'))
  const instructions = JSON.parse(sent.body).tasks[0].prompt
  assert.deepEqual(instructions.split('\n').filter(line => line.startsWith('@"')), ['@"D:\\文档\\可读取.txt"'])
})

test('a queue refusal preserves both the task and its attachment for retry', async t => {
  mockHostPaths(t, file => 'D:\\资料\\' + file.name)
  const page = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? { ok: false, result: { code: 'queue_full' } } : PAYLOAD })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', '写摘要')
  await selectFiles(page, '说明.md')
  assert.deepEqual(attachmentNames(page), ['说明.md'])
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.text(), /队列已排满/)
  assert.deepEqual(attachmentNames(page), ['说明.md'])
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '写摘要')
  await page.act(() => clickable(page.tree, '排入队列'))
  const attempts = page.calls.filter(c => c.url.endsWith('/enqueue'))
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].body, attempts[1].body)
  assert.ok(JSON.parse(attempts[0].body).tasks[0].prompt.split('\n').includes('@"D:\\资料\\说明.md"'))
})

test('editing attachments preserves ordinary @ references and the independent new-task draft', async t => {
  mockHostPaths(t, file => 'D:\\资料\\' + file.name)
  const snapshot = structuredClone(PAYLOAD)
  const original = '对照 @负责人 的意见\n@"docs/README.md"\n@"D:\\旧版\\参考.md"'
  const create = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? acceptedTask() : PAYLOAD })
  await create.act(() => clickable(create.tree, '加入任务'))
  await setTaskField(create, 'vq-task-prompt', original)
  await selectFiles(create, '附件.pdf')
  await create.act(() => clickable(create.tree, '排入队列'))
  const stored = JSON.parse(create.calls.find(c => c.url.endsWith('/enqueue')).body).tasks[0]
  Object.assign(snapshot.queue.items[0], { updatedAt: 'v1', prompt: stored.prompt })
  const page = await mountList({ respond: retaskHost(snapshot) })
  await page.act(() => clickable(page.tree, '加入任务'))
  await selectFiles(page, '另一任务.txt')
  await page.act(() => clickable(page.tree, '取消'))
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  assert.match(textOf(row()), /附件\.pdf/)
  const edit = () => page.act(() => clickable(row(), '编辑任务'))
  await edit()
  assertFilePickerOnly(page)
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, original)
  assert.deepEqual(attachmentNames(page), ['附件.pdf'])
  await page.act(() => clickable(page.tree, '移除附件 附件.pdf'))
  await selectFiles(page, '取消的选择.png')
  await page.act(() => clickable(page.tree, '取消'))
  await page.act(() => clickable(page.tree, '放弃修改'))
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
  await edit()
  assert.deepEqual(attachmentNames(page), ['附件.pdf'])
  await page.act(() => clickable(page.tree, '移除附件 附件.pdf'))
  await page.act(() => clickable(page.tree, '保存修改'))
  const writes = page.calls.filter(c => c.method === 'POST')
  assert.equal(writes.length, 1)
  assert.match(writes[0].url, /\/retask$/)
  assert.deepEqual(JSON.parse(writes[0].body), { id: 'schedule-1', expectedUpdatedAt: 'v1', prompt: original })
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.deepEqual(attachmentNames(page), ['另一任务.txt'])
})

test('the dialog leaves start and cost unknown when no slot or estimate is available', async () => {
  const queue = { ...PAYLOAD.queue, nextSlot: null, estimate: null }
  const page = await mount({ respond: () => ({ ...PAYLOAD, queue }) })
  await page.act(() => clickable(page.tree, '加入任务'))
  const dialog = nodes(page.tree).find(node => node.props.role === 'dialog')
  assert.match(textOf(dialog), /暂时无法预计开始时间/)
  assert.match(textOf(dialog), /预计开始 — 预计花费 —/)
  assert.doesNotMatch(textOf(dialog), /NaN|undefined|null|第 3 位|≈/)
})

test('IME confirmation leaves the draft intact, then Ctrl+Enter sends the selected identity once', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  const name = () => nodes(page.tree).find(node => node.props.id === 'vq-task-name')
  const prompt = () => nodes(page.tree).find(node => node.props.id === 'vq-task-prompt')
  await page.act(() => name().props.onInput({ target: { value: '写周报' } }))
  await page.act(() => prompt().props.onChange({ target: { value: '整理本周进展' } }))
  await page.act(() => clickable(page.tree, '执行身份'))
  const picker = label => nodes(page.tree).find(node => node.type === 'select' && node.props['aria-label'] === label)
  await page.act(() => picker('模型').props.onChange({ target: { value: 'workbuddy/glm-5.4' } }))
  await page.act(() => picker('权限').props.onChange({ target: { value: 'read-only' } }))
  await page.act(() => clickable(page.tree, '执行身份'))
  assert.equal(textOf(nodes(page.tree).find(node => node.props.className === 'vq-selection')), 'GLM 5.4 · WorkBuddy · 仅可查看')
  await page.act(() => name().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true } }))
  await page.act(() => prompt().props.onKeyDown({ key: 'Enter', ctrlKey: true, keyCode: 229 }))
  const overlay = nodes(page.tree).find(node => node.props.className === 'vq-overlay')
  await page.act(() => overlay.props.onKeyDown({ key: 'Escape', isComposing: true }))
  assert.equal(name().props.value, '写周报')
  assert.equal(page.calls.filter(call => call.url.endsWith('/enqueue')).length, 0)
  await page.act(() => prompt().props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  const enqueued = page.calls.filter(call => call.url.endsWith('/enqueue'))
  assert.equal(enqueued.length, 1)
  assert.deepEqual(enqueuePayload(enqueued[0]), {
    tasks: [{ title: '写周报', prompt: '整理本周进展', model: 'workbuddy/glm-5.4', permission: 'read-only' }],
  })
})

test('the dialog picks a workspace instead of typing a folder', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))

  assert.match(page.text(), /工作区/, 'the field is called a workspace now')
  assert.doesNotMatch(page.text(), /Agent 预设/, 'the agent preset field is gone')
  assert.match(page.text(), /跟随宿主默认/, 'the host default is offered as an option')
  assert.match(page.text(), /插件/, 'a registered workspace is offered by name')
  assert.doesNotMatch(page.text(), /立即执行/, 'the undeliverable peak-time option is gone')
  assert.doesNotMatch(page.text(), /插件不提供峰价立即执行/, 'and drops the old wording')

  const workspace = nodes(page.tree).find(node => node.type === 'select' && node.props?.['aria-label'] === '工作区')
  assert.ok(workspace, 'the workspace is a select')
  assert.equal(workspace.props['aria-description'], PAYLOAD.defaultDirectory)
  assert.deepEqual(nodes(workspace).filter(node => node.type === 'option').map(node => node.props['data-detail']),
    [PAYLOAD.defaultDirectory, ...PAYLOAD.workspaces.map(item => item.path)], 'the menu distinguishes folders with the same name')
  const values = flat(workspace.props.children ?? null)
    .filter(entry => typeof entry !== 'string' && entry.type === 'option')
    .map(entry => entry.props.value)
  assert.deepEqual(values, [
    '',
    'O:\\示例工程\\插件',
    'C:\\Users\\Example\\Documents\\deepseek-harness\\default-workspace',
  ])
})

test('a picked workspace travels with the task', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))

  const workspace = nodes(page.tree).find(node => node.type === 'select' && node.props?.['aria-label'] === '工作区')
  await page.act(() => workspace.props.onChange({ target: { value: 'O:\\示例工程\\插件' } }))
  assert.match(page.text(), /目录：O:\\示例工程\\插件/, 'the chosen folder is spelled out')

  const name = nodes(page.tree).find(node => node.type === 'input' && node.props?.id === 'vq-task-name')
  await page.act(() => name.props.onInput({ target: { value: '写周报' } }))
  const prompt = nodes(page.tree).find(node => node.type === 'textarea' && node.props?.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: '整理本周进展' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  await page.settle()

  const sent = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.ok(sent)
  assert.deepEqual(enqueuePayload(sent), {
    tasks: [{ prompt: '整理本周进展', title: '写周报' }],
    workspaceId: 'ws-1',
    cwd: 'O:\\示例工程\\插件',
  })
})

test('a workspace created from the dialog is selected and used', async () => {
  const created = { id: 'ws-3', title: '报告', path: 'O:\\projects\\weekly-report' }
  const page = await mount({
    respond: call => call.url.endsWith('/workspace') ? { ok: true, workspace: created }
      : { ...PAYLOAD, workspaces: [...PAYLOAD.workspaces, created] },
  })
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.doesNotMatch(page.text(), /目录要已经存在/, 'the inline form starts closed')

  await page.act(() => clickable(page.tree, '新建工作区'))
  assert.match(page.text(), /目录要已经存在/, 'the form explains that the folder has to exist')

  const path = nodes(page.tree).find(node => node.type === 'input' && node.props?.['aria-label'] === '目录')
  await page.act(() => path.props.onInput({ target: { value: 'O:\\projects\\weekly-report' } }))
  const title = nodes(page.tree).find(node => node.type === 'input' && node.props?.['aria-label'] === '名称')
  await page.act(() => title.props.onInput({ target: { value: '报告' } }))
  await page.act(() => clickable(page.tree, '创建并选用'))
  await page.settle()

  const sent = page.calls.find(call => call.url.endsWith('/workspace'))
  assert.ok(sent, 'the new workspace is created through the Host')
  assert.equal(sent.method, 'POST')
  assert.deepEqual(JSON.parse(sent.body), { path: 'O:\\projects\\weekly-report', title: '报告' })
  assert.match(page.text(), /已新建工作区 报告/, 'a toast names the new workspace')
  assert.match(page.text(), /目录：O:\\projects\\weekly-report/, 'and it is selected right away')

  const name = nodes(page.tree).find(node => node.type === 'input' && node.props?.id === 'vq-task-name')
  await page.act(() => name.props.onInput({ target: { value: '写周报' } }))
  const prompt = nodes(page.tree).find(node => node.type === 'textarea' && node.props?.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: '整理本周进展' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  await page.settle()

  const enqueued = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.equal(JSON.parse(enqueued.body).cwd, 'O:\\projects\\weekly-report', 'the new folder is used')
  assert.equal(JSON.parse(enqueued.body).workspaceId, 'ws-3')
})

test('workspace creation waits for a matching receipt and a unique registry entry, keeping both fields on failure', async () => {
  const created = { id: 'ws-3', title: '报告', path: 'D:\\Reports', directories: ['D:\\Reports', 'D:\\Notes'] }
  const valid = { ok: true, workspace: created }
  const state = structuredClone(PAYLOAD)
  let reply
  const page = await mount({ respond: call => call.url.endsWith('/workspace') ? reply : structuredClone(state) })
  const click = label => page.act(() => clickable(page.tree, label))
  const choice = () => byAria(component(page, 'vq-dialog'), '工作区')
  const name = () => byAria(component(page, 'vq-ws-new'), '名称')
  await click('加入任务')
  await page.act(() => choice().props.onChange({ target: { value: state.workspaces[0].path } }))
  await click('新建工作区')
  await setTaskField(page, 'vq-ws-path', 'd:/reports/')
  await page.act(() => name().props.onInput({ target: { value: '本周' } }))
  reply = Response.json({ error: 'workspace-create-failed', reason: 'missing', detail: 'secret host path' }, { status: 400 })
  await click('创建并选用')
  assert.match(page.text(), /这个目录不存在/)
  assert.doesNotMatch(page.text(), /secret host path/)
  assert.equal(name().props.value, '本周')
  for (const [receipt, registry = [created]] of [
    [{ ...valid, ok: false }], [{ ...valid, ok: 'true' }], [{ ok: true }], [{ ...valid, reused: 'false' }],
    [{ ...valid, uncertain: true }],
    [{ ok: true, workspace: { ...created, path: 'D:\\Unrelated' } }],
    [{ ok: true, workspace: { ...created, id: ' ' } }],
    [valid, []], [valid, [{ ...created, id: 'someone-else' }]],
    [valid, [created, { ...created, id: 'same-folder' }]],
    [valid, [{ ...created, path: 'D:\\Elsewhere' }]],
  ]) {
    reply = receipt
    state.workspaces = [...PAYLOAD.workspaces, ...registry]
    await click('创建并选用')
    assert.match(page.text(), /未能确认工作区/)
    assert.doesNotMatch(page.text(), /已新建工作区|已选用现有工作区/)
    assert.equal(taskControl(page, 'vq-ws-path').props.value, 'd:/reports/')
    assert.equal(name().props.value, '本周')
    assert.equal(choice().props.value, PAYLOAD.workspaces[0].path)
    assert.equal(component(page, 'vq-ws-new').props['data-failed'], 'true')
  }
  state.workspaces = [...PAYLOAD.workspaces, created]
  reply = { ...valid, reused: true }
  const before = page.calls.length
  await page.act(() => {
    clickable(page.tree, '创建并选用')
    clickable(page.tree, '创建并选用')
  })
  assert.equal(page.calls.slice(before).filter(call => call.method === 'POST').length, 1)
  assert.match(page.text(), /已选用现有工作区 报告/)
  assert.equal(choice().props.value, 'workspace:ws-3')
  assert.equal(nodes(page.tree).find(node => node.props['data-kind'] === 'workspace').props['data-confirmed'], 'true')
})

test('a legacy workspace without an id requires an exact, case-sensitive POSIX path', async () => {
  const workspace = { id: '', title: 'New', path: '/new' }
  const page = await mount({ respond: call => call.url.endsWith('/workspace')
    ? { ok: true, workspace } : { ...PAYLOAD, workspaces: [workspace] } })
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => clickable(page.tree, '新建工作区'))
  await setTaskField(page, 'vq-ws-path', '/New')
  await page.act(() => clickable(page.tree, '创建并选用'))
  assert.match(page.text(), /未能确认工作区/)
  await setTaskField(page, 'vq-ws-path', '/new')
  await page.act(() => clickable(page.tree, '创建并选用'))
  assert.equal(byAria(component(page, 'vq-dialog'), '工作区').props.value, '/new')
  assert.match(page.text(), /已新建工作区 New/)
})

test('creating a workspace refuses an empty folder', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => clickable(page.tree, '新建工作区'))
  await page.act(() => clickable(page.tree, '创建并选用'))
  await page.settle()

  assert.equal(page.calls.filter(call => call.url.endsWith('/workspace')).length, 0, 'nothing is sent')
  assert.match(page.text(), /请填写目录路径/, 'the empty folder is refused')
  const pathField = () => nodes(page.tree).find(node => node.props.id === 'vq-ws-path')
  assert.equal(pathField().props['aria-invalid'], 'true')
  assert.equal(pathField().props['aria-describedby'], 'vq-ws-error')
  await page.act(() => pathField().props.onChange({ target: { value: 'O:/weekly' } }))
  assert.equal(pathField().props['aria-invalid'], undefined)
  assert.doesNotMatch(page.text(), /请填写目录路径/)
})

async function pageText(page) {
  page.tree = await page.render()
  return textOf(page.tree)
}

test('escape and the mask close the dialog', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.match(page.text(), /任务名称/)
  const overlay = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-overlay'))
  await page.act(() => overlay.props.onKeyDown({ key: 'Escape', target: { closest: selector => selector.includes('option') } }))
  assert.match(page.text(), /任务名称/, 'Escape inside an option is for the picker only')
  await page.act(() => overlay.props.onKeyDown({ key: 'Escape', defaultPrevented: true }))
  assert.match(page.text(), /任务名称/, 'an already handled Escape does not close the dialog')
  await page.act(() => overlay.props.onKeyDown({ key: 'Escape', stopPropagation() {} }))
  assert.doesNotMatch(page.text(), /任务名称/, 'escape closes the dialog')

  await page.act(() => clickable(page.tree, '加入任务'))
  const mask = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-overlay'))
  const target = {}
  await page.act(() => mask.props.onMouseDown({ target, currentTarget: target }))
  assert.doesNotMatch(page.text(), /任务名称/, 'clicking the mask closes it')
})

test('queue management retains repair and clear without a slot preview in either locale', async () => {
  for (const [locale, repair, clear] of [
    ['zh-CN', '重新排期', '清空未执行'],
    ['en-US', 'Re-seat', 'Clear pending'],
  ]) {
    const page = await mountList({ locale })
    const menu = nodes(page.tree).find(n => n.props.className === 'vq-manage')
    assert.deepEqual(nodes(menu).filter(n => n.type === 'button').map(textOf), [repair, clear])
    assert.doesNotMatch(page.text(), /排期预览|Slot preview|Back to preview/i)
    assert.equal(page.calls.some(c => c.url.endsWith('/preview')), false)
  }
})

test('menus use the visible part of the host pane and ignore nested toggles', async () => {
  const page = await mountList()
  const toggle = component(page, 'vq-row-menu').props.onToggle
  const picker = { style: {}, scrollHeight: 180, offsetHeight: 72, clientHeight: 70, scrollTop: 20 }
  const pane = { getBoundingClientRect: () => ({ top: 60, bottom: 460 }) }
  let top = 390
  const menu = {
    open: true,
    closest: key => key === '.vq-page' ? pane : null,
    querySelector: key => key === '.vq-picker' ? picker : null,
    getBoundingClientRect: () => ({ top, bottom: top + 32 }),
    toggleAttribute(key, enabled) { this[key] = enabled },
  }
  window.innerHeight = 520
  const open = () => toggle({ currentTarget: menu, target: menu })
  open()
  assert.equal(menu['data-above'], true)
  assert.equal(picker.style.maxHeight, '324px')
  assert.equal(picker.scrollTop, 0)

  top = 200
  open()
  assert.equal(menu['data-above'], false)
  assert.equal(picker.style.maxHeight, '222px')
  window.innerHeight = 300
  open()
  assert.equal(menu['data-above'], true)
  assert.equal(picker.style.maxHeight, '134px')

  picker.scrollTop = 42
  component(page, 'vq-appearance').props.onToggle({ currentTarget: menu, target: { open: true } })
  assert.equal(picker.scrollTop, 42, 'expanding alert settings keeps the menu scroll position')
})

test('the menu animates from its anchor, allows reopening during exit and releases on cancellation', async () => {
  const page = await mountList()
  const { onToggle, onKeyDown, onBlur } = component(page, 'vq-row-menu').props
  const motions = []
  const animate = (frames, options) => {
    const animation = { frames, ...options, cancel() { this.cancelled = true } }
    motions.push(animation)
    return animation
  }
  const pane = { animate, getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 0, bottom: 600 }) }
  const picker = { animate, style: {}, scrollHeight: 160, offsetHeight: 162, clientHeight: 160 }
  let focused = 0
  const summary = { focus() { focused++ } }
  const menu = {
    open: true, closest: () => pane, contains: () => false,
    getBoundingClientRect: () => ({ top: 510, bottom: 540 }),
    querySelector: key => key === 'summary' ? summary : picker,
    toggleAttribute(key, enabled) { this[key] = enabled },
    hasAttribute(key) { return this[key] },
  }
  window.innerHeight = 600
  onToggle({ currentTarget: menu, target: menu })
  assert.equal(motions[0].duration, 150)
  assert.equal(motions[0].frames[0].translate, '0 4px')
  onKeyDown({ key: 'Escape', currentTarget: menu })
  assert.equal(focused, 1)
  assert.equal(menu.open, true)
  assert.equal(picker.inert, true)
  assert.equal(motions[1].duration, 100)
  const trigger = nodes(component(page, 'vq-row-menu')).find(n => n.type === 'summary')
  trigger.props.onClick({ currentTarget: { parentElement: menu }, preventDefault() {} })
  assert.ok(motions[1].cancelled)
  assert.equal(motions[1].onfinish, null)
  assert.equal(picker.inert, false)
  assert.equal(menu.open, true)
  onBlur({ currentTarget: menu })
  motions.at(-1).oncancel()
  assert.equal(menu.open, false)
  assert.equal(picker.inert, false)
})

test('pause and resume only confirm a change to the requested task and never repeat a write', async () => {
  for (const [action, reply, success] of [
    ['pause', {}],
    ['pause', { ok: false, result: { changed: ['schedule-1'] } }],
    ['resume', { ok: true, result: { changed: ['schedule-2'], moved: [{ id: 'schedule-2', toLocal: '2026-11-20 01:00' }] } }],
    ['resume', { ok: true, result: { changed: ['schedule-1'], skipped: [], moved: [] } }, true],
  ]) {
    const data = structuredClone(PAYLOAD)
    if (action === 'resume') data.queue.items[0].status = 'paused'
    data.queue.items[0].scheduledAt = '2026-11-19T04:10:00Z'
    const page = await mountList({ respond: call => {
      if (!call.url.endsWith('/' + action)) return structuredClone(data)
      if (success) data.queue.items[0].status = 'active'
      return reply
    } })
    await page.act(() => clickable(rowOf(page.tree, '写周报'), action === 'pause' ? '暂停' : '恢复'))
    const toast = component(page, 'vq-toast')
    assert.equal(toast.props['data-tone'], success ? 'ok' : 'error')
    assert.match(textOf(toast), success ? /已恢复/ : /未能确认修改结果/)
    const writes = page.calls.filter(c => c.method === 'POST')
    assert.equal(writes.length, 1)
    assert.ok(writes[0].url.endsWith('/' + action))
    assert.deepEqual(JSON.parse(writes[0].body).ids, ['schedule-1'])
    assert.ok(page.calls.at(-1).url.endsWith('/state'))
  }
})

test('row actions close the menu and return focus to its visible summary', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.nowUtc = '2026-11-19T04:15:00Z'
  data.queue.items[0].scheduledAt = '2026-11-19T04:10:00Z'
  const page = await mountList({ respond: call => {
    if (!call.url.endsWith('/pause')) return structuredClone(data)
    data.queue.items[0].status = 'paused'
    return { ok: true, result: { changed: ['schedule-1'], skipped: [] } }
  } })
  let focused = 0
  const summary = { focus() { focused++ } }
  const menu = { open: true, querySelector: key => key === 'summary' ? summary : null }
  const currentTarget = { closest: key => key === '.vq-row-menu' ? menu : null }
  const choose = async label => {
    const more = nodes(rowOf(page.tree, '写周报')).find(n => n.props.className === 'vq-row-menu')
    const option = nodes(more).find(n => n.type === 'button' && textOf(n) === label)
    menu.open = true
    await page.act(() => option.props.onClick({ currentTarget }))
    assert.equal(menu.open, false)
  }
  await choose('详情')
  assert.match(rowOf(page.tree, '写周报').props.className, /is-open/)
  assert.equal(focused, 1)
  await choose('移除')
  const confirm = nodes(page.tree).find(n => n.props.className === 'vq-editor vq-confirm')
  await page.act(() => confirm.props.onKeyDown({ key: 'Escape' }))
  assert.equal(focused, 2)
  assert.equal(page.calls.some(call => call.url.endsWith('/cancel')), false)
  await choose('暂停')
  assert.equal(focused, 3)
  assert.equal(page.calls.filter(call => call.url.endsWith('/pause')).length, 1)
  assert.match(textOf(component(page, 'vq-toast')), /已暂停/)
})

test('only one queue action opens at once and Escape restores focus without cancelling a task', async () => {
  const page = await mountList()
  const action = () => nodes(page.tree).find(node => node.props.className === 'vq-editor vq-confirm')
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '移除'))
  assert.match(textOf(action()), /取消 确认移除/)
  const clear = nodes(page.tree).find(node => node.type === 'button' && textOf(node) === '清空未执行')
  let focused = false
  await page.act(() => clear.props.onClick({ currentTarget: { focus: () => { focused = true } } }))
  assert.match(textOf(action()), /取消 确认清空/)
  assert.doesNotMatch(page.text(), /确认移除/)
  await page.act(() => action().props.onKeyDown({ key: 'Escape' }))
  assert.equal(focused, true)
  assert.equal(action(), undefined)
  assert.equal(page.calls.filter(c => c.url.endsWith('/cancel')).length, 0)
})

test('removing a task asks once and sends only a versioned request', async () => {
  const page = await mountList({ respond: call => call.url.endsWith('/cancel')
    ? { ok: true, result: { deleted: ['schedule-1'], skipped: [], discarded: [] } } : PAYLOAD })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '移除'))
  assert.match(page.text(), /确认移除/, 'the first click only asks')
  assert.equal(page.calls.filter(call => call.url.endsWith('/cancel')).length, 0)

  await page.act(() => clickable(rowOf(page.tree, '写周报'), '确认移除'))
  await page.settle()
  const sent = page.calls.find(call => call.url.endsWith('/cancel'))
  assert.ok(sent, 'the second click sends the request')
  assert.deepEqual(JSON.parse(sent.body), { remove: { id: 'schedule-1', revision: 'a'.repeat(64) } })
  assert.equal(component(page, 'vq-toast').props['data-tone'], 'ok')
  assert.match(textOf(component(page, 'vq-toast')), /已移除/)
})

test('a refresh invalidates stale clear and remove confirmations even at the same count', async () => {
  for (const clear of [false, true]) {
    const data = structuredClone(PAYLOAD)
    const page = await mountList({ respond: () => structuredClone(data) })
    await page.act(() => clear ? clickable(page.tree, '清空未执行') : clickable(rowOf(page.tree, '写周报'), '移除'))
    assert.match(page.text(), /确认清空|确认移除/)
    data.queue.clearRevision = 'd'.repeat(64)
    data.queue.items[0].removeRevision = 'e'.repeat(64)
    if (clear) data.queue.items[0].id = 'replacement'
    await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
    assert.doesNotMatch(page.text(), /确认清空|确认移除/)
    assert.equal(page.calls.some(call => call.url.endsWith('/cancel')), false)
  }
})

test('a legacy Host without confirmation revisions cannot receive an unguarded cancellation', async () => {
  const data = structuredClone(PAYLOAD)
  delete data.queue.clearRevision
  delete data.queue.items[0].removeRevision
  const page = await mountList({ respond: () => data })
  await page.act(() => clickable(page.tree, '清空未执行'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '移除'))
  assert.match(page.text(), /无法核对任务版本/)
  assert.doesNotMatch(page.text(), /确认清空|确认移除/)
  assert.equal(page.calls.some(call => call.url.endsWith('/cancel')), false)
})

test('a clear sends the original revision without an unguarded fallback and refreshes on conflict', async () => {
  const page = await mountList({ respond: call => call.url.endsWith('/cancel')
    ? { ok: false, result: { code: 'queue_changed' } } : PAYLOAD })
  await page.act(() => clickable(page.tree, '清空未执行'))
  await page.act(() => clickable(page.tree, '确认清空'))
  const sent = page.calls.filter(call => call.url.endsWith('/cancel'))
  assert.deepEqual(sent.map(call => JSON.parse(call.body)), [{ clearRevision: 'c'.repeat(64) }])
  assert.match(page.text(), /任务已变化/)
  assert.doesNotMatch(page.text(), /确认清空/)
  assert.ok(page.calls.at(-1).url.endsWith('/state'))
})

// Drive each write through its own confirmation UI. A lost reply can follow a
// successful change, so every path must re-read the queue without retrying it.
async function queueWriteNotice(action, reply) {
  const data = historySnapshot()
  if (action === 'repair') data.window.nowUtc = '2026-11-19T00:10:00Z'
  if (action === 'clear' || action === 'repair') {
    data.queue.items.push({
      ...data.queue.items[0], id: 'schedule-3', title: '整理日志', removeRevision: 'b'.repeat(64),
      status: action === 'clear' ? 'paused' : 'active',
    })
  }
  const page = await mountList({ respond: call => {
    if (call.method !== 'POST') return structuredClone(data)
    if (reply instanceof Error) throw reply
    return reply
  } })
  const steps = {
    remove: ['移除', '确认移除'],
    clear: ['清空未执行', '确认清空'],
    repair: ['重新排期'],
    history: ['历史', '多选', '全选可选项', '删除记录', '确认删除'],
  }
  for (const label of steps[action]) await page.act(() => clickable(page.tree, label))
  assert.deepEqual(page.calls.map(call => [call.method, call.url.split('/').at(-1)]), [
    ['GET', 'state'], ['POST', action === 'repair' ? 'repair' : 'cancel'], ['GET', 'state'],
  ], action)
  const toast = component(page, 'vq-toast')
  assert.equal(toast.props['data-show'], 'true')
  const notice = { tone: toast.props['data-tone'], text: textOf(toast) }
  page.close()
  return notice
}

test('queue writes refresh once after a lost reply without submitting a second operation', async () => {
  for (const action of ['repair', 'remove', 'clear', 'history']) {
    const notice = await queueWriteNotice(action, new Error('connection lost'))
    assert.equal(notice.tone, 'error', action)
    assert.doesNotMatch(notice.text, /connection lost/)
  }
})

test('deletion receipts must account for the intended task IDs without duplicates or conflicts', async () => {
  const one = { deleted: ['schedule-1'], skipped: [], discarded: [] }
  const pending = { ...one, deleted: ['schedule-1', 'schedule-3'] }
  const history = { ...one, deleted: ['schedule-2', 'failed'] }
  for (const [action, result] of [['remove', one], ['clear', pending], ['history', history]]) {
    for (const reply of [
      { ok: false },
      { ok: false, result },
      { ok: true, result, uncertain: true },
      { ok: true, result: { ...result, error: 'host-error' } },
      { ok: true, result: { deleted: result.deleted } },
      { ok: true, result: { ...result, deleted: [...result.deleted.slice(1), 'wrong-id'] } },
      { ok: true, result: { ...result, deleted: [...result.deleted, result.deleted[0]] } },
      { ok: true, result: { ...result, skipped: [{ id: result.deleted[0], reason: 'edit_conflict' }] } },
    ]) {
      const notice = await queueWriteNotice(action, reply)
      const context = action + ' ' + JSON.stringify(reply)
      assert.equal(notice.tone, 'error', context)
      assert.match(notice.text, /无法确认|未能确认|未确认/, context)
    }
  }
  for (const [action, reply] of [
    ['clear', { ok: true, result: { deleted: [], skipped: [], discarded: [] } }],
    ['clear', { ok: true, result: one }],
    ['clear', { ok: true, result: { ...one, skipped: [{ id: 'schedule-3' }] } }],
    ['history', { ok: true, result: { ...history, deleted: ['schedule-2'] } }],
    ['remove', { ok: true, result: { ...one, code: 'queue_changed' } }],
  ]) {
    const notice = await queueWriteNotice(action, reply)
    assert.equal(notice.tone, 'error', action)
    assert.match(notice.text, /无法确认|未能确认|未确认|任务已变化/)
  }
})

test('confirmed complete and partial results retain their queue and history counts', async () => {
  const skipped = id => ({ id, reason: 'history_changed' })
  for (const [action, ok, deleted, omitted, message] of [
    ['clear', true, ['schedule-3', 'schedule-1'], [], /已清空 2 个/],
    ['clear', true, ['schedule-1'], [{ id: 'schedule-3', reason: 'edit_conflict' }], /已完成 1 · 已跳过 1/],
    ['clear', true, ['schedule-1'], [{ id: 'schedule-3', reason: 'schedule_conflict' }], /已完成 1 · 已跳过 1/],
    ['clear', true, ['schedule-1'], [{ id: 'schedule-3', reason: 'not_deleted' }], /已完成 1 · 待核对 1/],
    ['history', true, ['failed', 'schedule-2'], [], /已删除 2 条历史记录/],
    ['history', false, [], [skipped('schedule-2'), skipped('failed')], /已跳过 2/],
  ]) {
    const notice = await queueWriteNotice(action, { ok, result: { deleted, skipped: omitted, discarded: [] } })
    assert.match(notice.text, message)
    assert.equal(notice.tone, omitted.length ? 'error' : 'ok')
  }
})

test('re-seating checks the report before announcing moved, rejected or unchanged tasks', async () => {
  const moved = {
    id: 'schedule-1', title: '写周报', from: '2026-11-19T04:10:00Z', fromLocal: '2026-11-19 12:10',
    to: '2026-11-19T05:00:00Z', toLocal: '2026-11-19 13:00',
  }
  const rejected = { id: 'schedule-3', reason: 'task_changed' }
  const report = {
    timeZone: 'Asia/Shanghai', windowZone: 'Asia/Shanghai', windowsSource: 'auto',
    keptCount: 0, moved: [], rejected: [],
  }
  for (const reply of [
    { ok: false }, { ok: false, result: report },
    { ok: true, result: { keptCount: 1 } },
    { ok: true, result: { moved: [], rejected: [] } },
    { ok: true, result: { ...report, keptCount: -1 } },
    { ok: true, result: { ...report, keptCount: 1.5 } },
    { ok: true, result: { ...report, moved: [{ id: moved.id }] } },
    { ok: true, result: { ...report, moved: [moved], timeZone: 'UTC' } },
    { ok: true, result: { ...report, moved: [moved], code: 'edit_unconfirmed' } },
    { ok: true, result: { ...report, moved: [moved], uncertain: true } },
    { ok: true, result: { ...report, moved: [moved] }, error: 'host-error' },
    ...[
      { reason: 'edit_unconfirmed' }, { code: 'edit_conflict' },
      { to: '2026-11-19T00:10:00Z', toLocal: '2026-11-19 08:10' },
      { to: null }, { toLocal: null }, { toLocal: '2026-11-19 13:01' },
      { to: moved.from, toLocal: moved.fromLocal },
      { to: '2026-11-31T05:00:00Z', toLocal: '2026-12-01 13:00' },
      { toLocal: '2026-11-19 13:00 (UTC)' }, { toLocal: '2026-11-19 13:00 extra' },
      { from: null }, { fromLocal: null }, { from: undefined, fromLocal: undefined },
      { fromLocal: '2026-11-20 12:10' }, { from: 'invalid' },
    ].map(change => ({ ok: true, result: { ...report, moved: [{ ...moved, ...change }] } })),
    { ok: true, result: { ...report, moved: [{ ...moved, id: '' }] } },
    { ok: true, result: { ...report, rejected: [{ id: 'schedule-3' }] } },
    { ok: true, result: { ...report, moved: [moved, moved] } },
    { ok: true, result: { ...report, moved: [moved], rejected: [{ ...rejected, id: moved.id }] } },
  ]) {
    const notice = await queueWriteNotice('repair', reply)
    assert.equal(notice.tone, 'error', JSON.stringify(reply))
    assert.match(notice.text, /未能确认|未确认/)
  }
  for (const [changes, tone, message] of [
    [{}, 'ok', /没有需要挪动的任务/],
    [{ keptCount: 2 }, 'ok', /检查了 2 个任务/],
    [{ moved: [moved] }, 'ok', /已重排 1 个任务/],
    [{ moved: [moved], rejected: [rejected] }, 'error', /已完成 1 · 已跳过 1/],
    [{ moved: [moved], rejected: [{ ...rejected, reason: 'edit_unconfirmed' }] }, 'error', /已完成 1 · 待核对 1/],
  ]) {
    const notice = await queueWriteNotice('repair', { ok: true, result: { ...report, ...changes } })
    assert.equal(notice.tone, tone)
    assert.match(notice.text, message)
  }
})

test('a failed refresh keeps the last queue readable but blocks changes until a successful retry', async () => {
  let offline = false
  const page = await mountList({ respond: () => offline ? new Response('{}', { status: 503 }) : PAYLOAD })
  const button = label => nodes(page.tree).find(n => n.type === 'button' && textOf(n) === label)
  const controls = () => [
    button('清空未执行'), button('重新排期'), byAria(rowOf(page.tree, '写周报'), '移除'),
    byAria(rowOf(page.tree, '写周报'), '暂停'),
  ]
  for (const [action, confirm] of [['清空未执行', '确认清空'], ['移除', '确认移除']]) {
    assert.ok(controls().every(control => !control.props.disabled))
    await page.act(() => clickable(page.tree, action))
    assert.ok(!button(confirm).props.disabled)
    offline = true
    await sendSnapshot(page)
    assert.match(page.text(), /重试同步/)
    assert.ok(controls().every(control => control.props.disabled))
    assert.equal(button(confirm), undefined, 'a failed read invalidates the versioned confirmation')
    // The fake renderer also lets us call a disabled control directly.
    for (const control of controls()) await page.act(() => control.props.onClick({}))
    assert.doesNotMatch(page.text(), /确认清空|确认移除/)
    await page.act(() => clickable(page.tree, '时间线'))
    assert.equal(button('暂停').props.disabled, true)
    offline = false
    await sendSnapshot(page)
    assert.ok(!button('暂停').props.disabled)
    await page.act(() => clickable(page.tree, '任务列表'))
    assert.ok(controls().every(control => !control.props.disabled))
    assert.doesNotMatch(page.text(), /确认清空|确认移除|重试同步/)
  }
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('history confirmation cannot delete from an offline snapshot and recovers after a fresh read', async () => {
  let offline = false
  const page = await mountList({ respond: () => offline ? new Response('{}', { status: 503 }) : historySnapshot() })
  for (const label of ['历史', '多选', '全选可选项', '删除记录']) await page.act(() => clickable(page.tree, label))
  const confirm = () => nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '确认删除')
  assert.ok(!confirm().props.disabled)
  offline = true
  await sendSnapshot(page)
  assert.equal(confirm().props.disabled, true)
  await page.act(() => confirm().props.onClick({}))
  offline = false
  await sendSnapshot(page)
  assert.ok(!confirm().props.disabled)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('an invalid deletion receipt cannot remove a local archive flag for a matching ID', async () => {
  const key = 'vq-history-archive-v1'
  const page = await mountList({ respond: call => call.url.endsWith('/cancel')
    ? { ok: true, result: { deleted: ['schedule-2', 'wrong-id'], skipped: [], discarded: [] } }
    : historySnapshot() })
  const click = label => page.act(() => clickable(page.tree, label))
  for (const label of ['历史', '多选', '全选可选项', '归档', '确认归档']) await click(label)
  const archived = page.storage.get(key)
  assert.ok(archived)
  for (const label of ['已归档', '多选', '全选可选项', '删除记录', '确认删除']) await click(label)
  assert.equal(component(page, 'vq-toast').props['data-tone'], 'error')
  assert.equal(page.storage.get(key), archived)
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 1)
})

test('an unconfirmed identity directs the user to verify the target session', async () => {
  const page = await mountList({ respond: call => call.url.endsWith('/retask')
    ? { ok: false, result: { code: 'identity_unconfirmed' } } : PAYLOAD })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))
  const model = nodes(page.tree).find(n => n.type === 'select' && n.props['aria-label'] === '模型')
  await page.act(() => model.props.onChange({ target: { value: 'workbuddy/hy4std' } }))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '保存'))
  assert.match(page.text(), /请先核对目标会话中的模型和权限/)
  assert.doesNotMatch(page.text(), /已更新执行身份/)
})

test('the retask editor keeps both draft values on incomplete or mismatched acknowledgements', async () => {
  for (const reply of [
    {},
    { ok: true, result: { id: 'schedule-2', changed: true } },
    { ok: true, result: { id: 'schedule-1' } },
    { ok: false, result: { id: 'schedule-1', changed: false } },
  ]) {
    const page = await mountList({ respond: call => call.url.endsWith('/retask') ? reply : PAYLOAD })
    const click = label => page.act(() => clickable(rowOf(page.tree, '写周报'), label))
    await click('详情')
    await click('改模型／权限')
    const field = label => byAria(component(page, 'vq-retask'), label).props
    await page.act(() => field('模型').onChange({ target: { value: 'workbuddy/hy4std' } }))
    await page.act(() => field('权限').onChange({ target: { value: 'workspace-write' } }))
    await click('保存')
    const toast = component(page, 'vq-toast')
    assert.equal(toast.props['data-tone'], 'error')
    assert.match(textOf(toast), /请先核对目标会话中的模型和权限/)
    assert.equal(field('模型').value, 'workbuddy/hy4std')
    assert.equal(field('权限').value, 'workspace-write')
    assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
    assert.ok(page.calls.at(-1).url.endsWith('/state'))
  }
})

test('the retask editor saves model and permission', async () => {
  const page = await mountList({ respond: retaskHost(structuredClone(PAYLOAD)) })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const selects = nodes(page.tree).filter(node => node.type === 'select')
  const model = selects.find(node => node.props?.['aria-label'] === '模型')
  const permission = selects.find(node => node.props?.['aria-label'] === '权限')
  assert.ok(model, 'the model pin is editable')
  assert.ok(permission, 'the permission pin is editable')

  await page.act(() => model.props.onChange({ target: { value: 'workbuddy/hy4std' } }))
  await page.act(() => permission.props.onChange({ target: { value: '' } }))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '保存'))
  await page.settle()

  const sent = page.calls.find(call => call.url.endsWith('/retask'))
  assert.ok(sent, 'saving posts to /retask')
  assert.deepEqual(JSON.parse(sent.body), { id: 'schedule-1', model: 'workbuddy/hy4std', permission: '' })
  assert.match(textOf(component(page, 'vq-toast')), /已更新执行身份/)
  assert.equal(component(page, 'vq-retask'), undefined)
})

test('the pin pickers group models by provider and name permissions in Chinese', async () => {
  const page = await mountList()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const selects = nodes(page.tree).filter(node => node.type === 'select')
  const model = selects.find(node => node.props?.['aria-label'] === '模型')
  const permission = selects.find(node => node.props?.['aria-label'] === '权限')

  /* One header per provider, in the order the Host listed them, and no model
     hidden behind a group the reader has to decode from a `provider/model`
     string. The account route is named the way the composer names it rather
     than by the id it reports. */
  const groups = nodes(model).filter(node => node.type === 'optgroup')
  assert.deepEqual(groups.map(group => group.props.label), ['DeepSeek 账号', 'WorkBuddy'])
  assert.deepEqual(
    nodes(groups[1]).filter(node => node.type === 'option').map(option => textOf(option)),
    ['Hy4 · x0.29', 'GLM 5.4'],
    'both of the second provider models sit under its one header',
  )
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'option' && !node.props.hidden).map(option => option.props.value),
    ['', 'deepseek-account/DeepSeek-V4-Pro', 'workbuddy/hy4std', 'workbuddy/glm-5.4'],
    'following the Host still comes first, and every model keeps its own value',
  )
  const oldRoute = nodes(model).find(node => node.type === 'option' && node.props.hidden)
  assert.equal(oldRoute.props.value, PAYLOAD.queue.items[0].model, 'an old pin is preserved even when the current picker no longer offers it')
  assert.equal(model.props.value, oldRoute.props.value)

  /* The Host sends preset keys. The panel says what they mean, and a preset it
     does not know keeps the name it was given instead of leaking a raw key. */
  assert.deepEqual(
    nodes(permission).filter(node => node.type === 'option').map(option => textOf(option)),
    ['跟随宿主', '仅可查看', '工作区内修改', '完全权限', '自动审查', 'Audit only'],
  )
  assert.doesNotMatch(textOf(permission), /read-only|workspace-write|danger-full-access/, 'no preset key reaches the reader')
  assert.equal(nodes(permission).find(node => node.props.value === 'audit-only').props['data-detail'], 'Only reads the repository.')
})

test('names providers from the model catalog when /state carries ids only', async () => {
  /* A Host older than the grouping change sends the route id and nothing else,
     and `power-copy-copy-copy-copy-copy` is a generated key rather than the name
     anyone configured. The catalog that heads the Host's own model picker knows
     the real names, so the panel asks it instead of printing an id. */
  const bare = {
    ...PAYLOAD,
    choices: {
      permissions: PAYLOAD.choices.permissions,
      models: [
        { value: 'power-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
        { value: 'power-copy-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
      ],
    },
  }
  const catalog = {
    groups: [
      { id: 'power-copy-copy-copy-copy-copy', name: 'jcj', models: [] },
      { id: 'power-copy-copy-copy-copy-copy-copy', name: 'fzl', models: [] },
    ],
  }
  const page = await mountList({ respond: () => bare, remote: { session: { modelCatalog: async () => ({ ok: true, value: catalog }) } } })
  /* The catalog answers off the render path, so one more pass paints its names. */
  await page.act(() => {})
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const model = nodes(page.tree)
    .filter(node => node.type === 'select')
    .find(node => node.props?.['aria-label'] === '模型')
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'optgroup').map(group => group.props.label),
    ['jcj', 'fzl'],
    'each route is headed by the name it was configured with',
  )
})

test('keeps the route id when the catalog cannot answer', async () => {
  const bare = {
    ...PAYLOAD,
    choices: {
      permissions: PAYLOAD.choices.permissions,
      models: [
        { value: 'power-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
      ],
    },
  }
  const refused = { session: { modelCatalog: async () => ({ ok: false, error: { code: 'unavailable', message: 'no catalog' } }) } }
  const page = await mountList({ respond: () => bare, remote: refused })
  await page.act(() => {})
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const model = nodes(page.tree)
    .filter(node => node.type === 'select')
    .find(node => node.props?.['aria-label'] === '模型')
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'optgroup').map(group => group.props.label),
    ['power-copy-copy-copy-copy-copy'],
    'an unreachable catalog leaves the payload id rather than an empty header',
  )
})

test('names providers through the 0.3 models catalog', async () => {
  const bare = {
    ...PAYLOAD,
    choices: {
      permissions: PAYLOAD.choices.permissions,
      models: [
        { value: 'power-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
      ],
    },
  }
  const catalog = {
    groups: [{ id: 'power-copy-copy-copy-copy-copy', name: 'jcj', models: [] }],
  }
  let legacyReads = 0
  let catalogReads = 0
  const page = await mountList({
    respond: () => bare,
    remote: {
      models: { catalog: async () => { catalogReads++; return { ok: true, value: catalog } } },
      session: {
        modelCatalog: async () => {
          legacyReads += 1
          return { ok: true, value: { groups: [] } }
        },
      },
    },
  })
  await page.act(() => {})
  assert.equal(catalogReads, 0, 'mounting alone does not fetch a second catalog')
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const model = nodes(page.tree)
    .filter(node => node.type === 'select')
    .find(node => node.props?.['aria-label'] === '模型')
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'optgroup').map(group => group.props.label),
    ['jcj'],
    'the configured provider name comes from the current catalog endpoint',
  )
  assert.equal(catalogReads, 1)
  assert.equal(legacyReads, 0, 'a working current endpoint does not ask the legacy controller')
})

test('falls back to the old session catalog when the new one cannot answer', async () => {
  const bare = {
    ...PAYLOAD,
    choices: {
      permissions: PAYLOAD.choices.permissions,
      models: [
        { value: 'power-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
      ],
    },
  }
  const catalog = {
    groups: [{ id: 'power-copy-copy-copy-copy-copy', name: 'jcj', models: [] }],
  }
  const page = await mountList({
    respond: () => bare,
    remote: {
      models: { catalog: async () => { throw new Error('models namespace not ready') } },
      session: { modelCatalog: async () => ({ ok: true, value: catalog }) },
    },
  })
  await page.act(() => {})
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const model = nodes(page.tree)
    .filter(node => node.type === 'select')
    .find(node => node.props?.['aria-label'] === '模型')
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'optgroup').map(group => group.props.label),
    ['jcj'],
    'an older Host keeps its provider names when the new endpoint fails',
  )
})

test('a catalog endpoint that mounts later is retried on the next render', async () => {
  const bare = {
    ...PAYLOAD,
    choices: {
      permissions: PAYLOAD.choices.permissions,
      models: [
        { value: 'power-copy-copy-copy-copy-copy/deepseek-v4-pro', name: 'deepseek-v4-pro', provider: 'power-copy-copy-copy-copy-copy', model: 'deepseek-v4-pro' },
      ],
    },
  }
  const catalog = {
    groups: [{ id: 'power-copy-copy-copy-copy-copy', name: 'jcj', models: [] }],
  }
  const remote = {}
  const page = await mountList({ respond: () => bare, remote })
  await page.act(() => {})
  remote.models = { catalog: async () => ({ ok: true, value: catalog }) }
  await page.act(() => {})
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))

  const model = nodes(page.tree)
    .filter(node => node.type === 'select')
    .find(node => node.props?.['aria-label'] === '模型')
  assert.deepEqual(
    nodes(model).filter(node => node.type === 'optgroup').map(group => group.props.label),
    ['jcj'],
    'an endpoint that was absent at load is picked up once it is available',
  )
})

test('the session button hands the host the bare session id', async () => {
  const page = await mountList()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '打开会话'))
  assert.deepEqual(page.opened, ['session-abc'])
})

test('opening a session reports missing host support, throws and rejected promises in the panel language', async () => {
  for (const [locale, uiWorkspace, message] of [
    ['zh-CN', undefined, /当前宿主不支持直接打开会话/],
    ['en-US', {}, /cannot open sessions directly/],
    ['zh-CN', { openSession() { throw new Error('private host path') } }, /打开会话失败/],
    ['en-US', { openSession: async () => { throw new Error('private host path') } }, /Could not open the session/],
    ['zh-CN', { openSession: async () => false }, /打开会话失败/],
  ]) {
    const page = await mount({ locale, uiWorkspace, respond: () => timelinePayload() })
    await page.act(() => clickable(track(page), locale === 'zh-CN' ? '打开会话' : 'Open session'))
    const toast = component(page, 'vq-toast')
    assert.equal(toast.props['data-tone'], 'error')
    assert.match(textOf(toast), message)
    assert.doesNotMatch(page.text(), /private host path/)
    assert.equal(page.calls.some(call => call.method === 'POST'), false)
  }
})

function assertPalette(page, selected, locale = 'zh') {
  const labels = locale === 'en'
    ? { island: 'Island', aurora: 'Aurora', sunset: 'Sunset' }
    : { island: '海岛', aurora: '极光', sunset: '晚霞' }
  assert.equal(page.tree.props['data-palette'], selected)
  const buttons = nodes(page.tree).filter(node => node.type === 'button')
  for (const [value, label] of Object.entries(labels)) {
    const matches = buttons.filter(button => textOf(button).trim() === label)
    assert.equal(matches.length, 1, `expected one palette button for ${label}`)
    assert.equal(typeof matches[0].props.onClick, 'function')
    assert.equal(String(matches[0].props['aria-pressed']), String(value === selected), label)
  }
}

test('the palette starts on Island and follows the saved choice across locales', async () => {
  const page = await mount()
  assertPalette(page, 'island')
  await page.act(() => clickable(page.tree, '极光'))
  assertPalette(page, 'aurora')
  assert.equal(page.storage.get('vq-palette'), 'aurora')

  const english = await mount({ storage: page.storage, locale: 'en-US' })
  assertPalette(english, 'aurora', 'en')
  await english.act(() => clickable(english.tree, 'Sunset'))
  assertPalette(english, 'sunset', 'en')
  assert.equal(page.storage.get('vq-palette'), 'sunset')
})

test('the dashboard and add dialog share the selected canvas scenery and independent SVG fallbacks', async () => {
  const page = await mount({ storage: new Map([['vq-palette', 'sunset'], ['vq-theme', 'dark']]) })
  const check = (kind, count) => {
    const art = nodes(page.tree).filter(node => node.props['data-scene'])
    assert.equal(art.length, count)
    const trend = component(page, 'vq-trend')
    assert.equal(trend.type, 'svg')
    const panorama = component(page, 'vq-panorama')
    assert.equal(panorama.props['aria-hidden'], 'true')
    assert.ok(nodes(component(page, 'vq-wallet')).includes(panorama))
    assert.equal(nodes(panorama).filter(n => n.type === 'canvas').length, 1)
    assert.equal(nodes(page.tree).filter(n => n.type === 'canvas').length, count + 1)
    assert.equal(trend.props.viewBox, kind === 'island' ? '0 0 300 50' : '0 0 300 64')
    assert.ok(nodes(component(page, 'vq-overview')).includes(trend))
    assert.doesNotMatch(JSON.stringify(trend.props), /NaN|Infinity/)
    assert.match(textOf(component(page, 'vq-usage-toggle')), /¥57\.31.*¥3\.02/)
    const ids = []
    for (const node of art) {
      assert.equal(node.props['data-scene'], kind)
      assert.equal(node.props['aria-hidden'], 'true')
      const canvases = nodes(node).filter(child => child.type === 'canvas')
      assert.equal(canvases.length, 1)
      assert.equal(canvases[0].props['data-mode'], page.tree.props['data-theme'])
      assert.equal(canvases[0].props.className, 'vq-landscape')
      assert.equal(canvases[0].props.key, 'landscape', 'keep the canvas when the fallback layer count changes')
      assert.ok(nodes(node).some(child => child.type === 'svg'), 'offline fallback when canvas is unavailable')
      for (const child of nodes(node)) {
        if (child.props.id) ids.push(child.props.id)
        assert.notEqual(child.type, 'image', 'the scenes do not load artwork from the network')
      }
    }
    assert.equal(new Set(ids).size, ids.length)
  }
  check('sunset', 1)
  await page.act(() => clickable(page.tree, '加入任务'))
  check('sunset', 2)
  const ridges = () => nodes(page.tree).filter(n => n.props['data-scene'] === 'sunset')
    .map(scene => nodes(scene).filter(n => n.type === 'path').map(n => [n.props.d, n.props.fill]))
  const dark = ridges()
  assert.equal(dark[0].length, 3)
  assert.deepEqual(dark[0], dark[1])
  assert.deepEqual(dark[0].map(([, fill]) => fill), ['var(--distant)', 'var(--hills)', 'var(--near-hills)'])
  await page.act(() => clickable(page.tree, '切换到浅色主题'))
  check('sunset', 2)
  assert.deepEqual(ridges(), dark, 'the SVG fallback retains its contours across modes')
  const requests = page.calls.length
  for (const [name, scene] of [['极光', 'aurora'], ['海岛', 'island']]) {
    await page.act(() => clickable(page.tree, name))
    check(scene, 2)
    await page.act(() => clickable(page.tree, '切换到深色主题'))
    check(scene, 2)
    await page.act(() => clickable(page.tree, '切换到浅色主题'))
    check(scene, 2)
  }
  await page.act(() => clickable(page.tree, '晚霞'))
  check('sunset', 2)
  await page.act(() => clickable(page.tree, '切换到深色主题'))
  check('sunset', 2)
  assert.equal(page.calls.length, requests)
})

test('workspace and identity keep their values across all three palettes in both modes', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => clickable(page.tree, '执行身份'))
  const dialog = () => nodes(page.tree).find(el => el.props.role === 'dialog')
  const controls = () => nodes(dialog()).filter(el => el.type === 'select')
  const chosen = [PAYLOAD.workspaces[0].path, 'workbuddy/hy4std', 'audit-only']
  for (const [i, value] of chosen.entries()) {
    await page.act(() => controls()[i].props.onChange({ target: { value } }))
  }
  const requests = page.calls.length
  for (const [value, name] of [['island', '海岛'], ['aurora', '极光'], ['sunset', '晚霞']]) {
    // The summary also displays the selected palette's name.
    await page.act(() => clickable(component(page, 'vq-palettes'), name))
    for (const theme of ['dark', 'light']) {
      if (page.tree.props['data-theme'] !== theme) {
        await page.act(() => byAria(page.tree, theme === 'dark' ? '切换到深色主题' : '切换到浅色主题').props.onClick({}))
      }
      assertPalette(page, value)
      assert.equal(page.tree.props['data-theme'], theme)
      assert.deepEqual(controls().map(node => node.props.value), chosen)
      assert.equal(controls()[1].props['aria-description'], 'WorkBuddy')
      assert.equal(controls()[2].props['aria-description'], 'Only reads the repository.')
      const faces = nodes(dialog()).filter(node => node.props.className === 'vq-choice-face')
      assert.equal(faces.length, 3)
      assert.match(textOf(faces[0]), /插件 目录：O:/)
      assert.match(textOf(faces[1]), /模型 · WorkBuddy Hy4/)
      assert.match(textOf(faces[2]), /权限 Audit only/)
    }
  }
  assert.equal(page.calls.length, requests, 'display preferences do not submit the draft')
})

test('an unknown palette falls back to Island independently of theme and currency', async () => {
  const storage = new Map([['vq-palette', 'unknown'], ['vq-theme', 'light'], ['vq-currency', 'usd']])
  const page = await mount({ storage })
  assertPalette(page, 'island')
  await page.act(() => clickable(page.tree, '晚霞'))
  assertPalette(page, 'sunset')
  assert.equal(page.tree.props['data-theme'], 'light')
  assert.match(page.text(), /\$7\.96/)
  assert.equal(storage.get('vq-theme'), 'light')
  assert.equal(storage.get('vq-currency'), 'usd')

  await page.act(() => byAria(page.tree, '切换到深色主题').props.onClick({}))
  await page.act(() => byAria(page.tree, '切换为 CNY').props.onClick({}))
  assertPalette(page, 'sunset')
  assert.equal(storage.get('vq-palette'), 'sunset')
  const reloaded = await mount({ storage })
  assertPalette(reloaded, 'sunset')
  assert.equal(reloaded.tree.props['data-theme'], 'dark')
  assert.match(reloaded.text(), /¥57\.31/)
  await reloaded.act(() => clickable(reloaded.tree, '海岛'))
  assertPalette(reloaded, 'island')
})

test('the palette can still change when local storage is blocked', async () => {
  const blocked = () => { throw new Error('Storage is unavailable') }
  const page = await mount({ storage: { has: blocked, set: blocked } })
  assertPalette(page, 'island')
  await page.act(() => clickable(page.tree, '极光'))
  assertPalette(page, 'aurora')
})

test('switching palettes keeps the draft and expanded task without touching the host', async () => {
  const page = await mountList()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(page.tree, '修改预算'))
  await page.act(() => budgetInput(page).onInput({ target: { value: '123.45' } }))
  const requests = page.calls.length
  await page.act(() => clickable(page.tree, '晚霞'))
  assertPalette(page, 'sunset')
  assert.equal(budgetInput(page).value, '123.45')
  assert.match(page.text(), /整理本周进展/)
  assert.equal(page.calls.length, requests)
})

test('the compact summary keeps slot time separate from the window and preserves usable fallback hours', async () => {
  const window = { ...PAYLOAD.window, hoursOrigin: 'fallback' }
  const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
  const hero = nodes(page.tree).find(el => el.props.className === 'vq-hero')
  assert.match(textOf(hero), /00:30 – 08:30/)
  assert.match(textOf(hero), /现在加入，预计开始 今天 12:00/)
  assert.match(page.text(), /峰价表不可用，暂用插件配置/)
  assert.doesNotMatch(page.text(), /没有谷价时段可排/)
  const details = nodes(page.tree).find(el => el.type === 'section' && el.props.className === 'vq-insights')
  assert.match(textOf(details), /价段与花费/)
  assert.match(textOf(details), /今日价段分布/)
  assert.match(textOf(details), /近 7 日队列花费/)
})

test('the theme toggle persists and the refresh spins then toasts', async () => {
  const page = await mount()
  assert.equal(page.storage.get('vq-theme'), 'dark', 'dark is the default and is written on mount')

  await page.act(() => byAria(page.tree, '切换到浅色主题').props.onClick({}))
  assert.equal(page.storage.get('vq-theme'), 'light', 'the choice survives a reload')
  const root = nodes(page.tree).find(node => String(node.props?.className ?? '') === 'vq-page')
  assert.equal(root.props['data-theme'], 'light', 'and the page container flips theme')

  const before = page.calls.length
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  assert.ok(page.calls.length > before, 'refresh asks for state again')
  /* 50 ms, not 800: the panel used to hold the toast back for the length of the
     spinner animation, so a test that waited that long could not tell a 30 ms read
     from a 700 ms one. This one can. */
  await new Promise(resolve => setTimeout(resolve, 50))
  const refreshed = await pageText(page)
  assert.match(refreshed, /已刷新 · 数据为最新/, 'and reports that it finished')
})

test('a click is answered by a read that starts after it, not by the one already out', async () => {
  /* A click used to join whatever read happened to be in flight, so a click landing
     14 s into a 15 s poll showed data up to 14 s older than the click — and because
     the toast then waited on the spinner, the panel looked like it had done nothing. */
  const gates = []
  const page = await mount({ respond: () => new Promise(resolve => gates.push(resolve)) })
  assert.equal(gates.length, 1, 'mounting reads once')

  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  assert.equal(gates.length, 2, 'the click asks on its own account')

  gates[1](PAYLOAD)
  await new Promise(resolve => setTimeout(resolve, 20))
  const refreshed = await pageText(page)
  assert.match(refreshed, /写周报/, 'the answer the click asked for is on screen')
  assert.match(refreshed, /已刷新 · 数据为最新/, 'and is toasted as soon as it lands')

  /* The older read answers last. It describes an instant from before the click, so
     it must not put itself back on screen however late it arrives. */
  const stale = {
    ...PAYLOAD,
    queue: { ...PAYLOAD.queue, items: [] },
    window: { ...PAYLOAD.window, currentValley: { ...PAYLOAD.window.currentValley, secondsRemaining: 60 } },
  }
  gates[0](stale)
  await new Promise(resolve => setTimeout(resolve, 20))
  const after = await pageText(page)
  assert.match(after, /写周报/, 'a late answer from the older read is dropped')
  assert.doesNotMatch(after, /队列空着/, 'and its stale queue is never shown')
  assert.match(after, /00:20:00/, 'nor does its older countdown roll back')
})

test('the read cadence follows the queue instead of a fixed beat', async () => {
  /* Each read schedules the next one from what it just saw: 15 s while nothing is
     happening, 4 s while a run is in flight, 5 s in the last minute and a half before
     a window turns over. The tick is what decides, so the test drives it by hand
     against a clock it controls. */
  const clock = { at: 0 }
  const realNow = Date.now
  Date.now = () => clock.at
  try {
    clock.at = realNow()

    const arm = async respond => {
      const first = intervals.length
      const page = await mount({ respond: () => respond })
      const tick = intervals.slice(first).find(entry => entry.ms === 1000)
      assert.ok(tick, 'the panel runs a one second tick')
      return { page, tick, calls: () => page.calls.length }
    }
    const tickBy = async (armed, ms) => {
      clock.at += ms
      armed.tick.fn()
      await new Promise(resolve => realSetTimeout(resolve, 20))
      return armed.calls()
    }

    /* A run in flight: its row, its bill and today's spend all move within seconds. */
    const busy = await arm(PAYLOAD)
    assert.equal(busy.calls(), 1, 'mounting reads once')
    assert.equal(await tickBy(busy, 3_900), 1, '3.9 s is too early even for a running task')
    assert.equal(await tickBy(busy, 200), 2, 'at 4 s the running task is read again')

    /* Nothing happening: a fixed 15 s beat is plenty, and nothing cheaper to show. */
    const idle = { ...PAYLOAD, queue: { ...PAYLOAD.queue, items: [] }, window: { ...PAYLOAD.window, insideValley: true, currentValley: { ...PAYLOAD.window.currentValley, secondsRemaining: 1_200 } } }
    const calm = await arm(idle)
    assert.equal(await tickBy(calm, 4_100), 1, 'an idle queue is not read at the running pace')
    assert.equal(await tickBy(calm, 10_000), 1, 'nor at 14 s')
    assert.equal(await tickBy(calm, 1_000), 2, 'but it is read at 15 s')

    /* The minute before the window turns over: the panel must not be showing a
       countdown that has already run out. */
    const edge = {
      ...PAYLOAD,
      queue: { ...PAYLOAD.queue, items: [] },
      window: { ...PAYLOAD.window, currentValley: { ...PAYLOAD.window.currentValley, secondsRemaining: 60 } },
    }
    const turning = await arm(edge)
    assert.equal(await tickBy(turning, 4_900), 1, '4.9 s is still early')
    assert.equal(await tickBy(turning, 200), 2, 'the last minute is read every 5 s')
  } finally {
    Date.now = realNow
  }
})

test('a failed read backs off to the calm cadence instead of retrying at the busy pace', async () => {
  /* The cadence is read off the last good answer, so a Host that has started failing
     still looks busy — and 4 s retries against a Host that is already unhappy is the
     one moment the panel should slow down rather than speed up. */
  const clock = { at: 0 }
  const realNow = Date.now
  Date.now = () => clock.at
  try {
    clock.at = realNow()
    let offline = false
    const first = intervals.length
    const page = await mount({
      respond: () => {
        if (offline) throw new Error('offline')
        return PAYLOAD
      },
    })
    const tick = intervals.slice(first).find(entry => entry.ms === 1000)
    assert.ok(tick, 'the panel runs a one second tick')
    const tickBy = async ms => {
      clock.at += ms
      tick.fn()
      await new Promise(resolve => realSetTimeout(resolve, 20))
      return page.calls.length
    }

    offline = true
    assert.equal(await tickBy(4_100), 2, 'the running task is still read at 4 s')
    assert.match(await pageText(page), /请求失败/, 'and the panel says the read failed')
    assert.equal(await tickBy(4_100), 2, 'but a failure does not keep the busy pace')
    assert.equal(await tickBy(10_000), 2, 'nor does it retry before 15 s')
    assert.equal(await tickBy(1_000), 3, 'it retries at the calm cadence')
  } finally {
    Date.now = realNow
  }
})

test('a tick updates the countdown without refetching', async () => {
  const page = await mount()
  const before = page.calls.length
  await page.act(() => {})
  assert.equal(page.calls.length, before, 'a render does not fetch')
  assert.match(page.text(), /00:20:00/)
})

test('the countdown keeps the seconds the host sent', async () => {
  /* A countdown rebuilt from a truncated minute is up to a whole minute too long,
     and the size of that error changes on every poll — which is exactly what a
     panel showing a number that jumps around looks like. Only the wall clock path
     can show it, so the fixture withholds `secondsRemaining`. */
  const window = {
    ...PAYLOAD.window,
    nowLocal: '2026-11-19 08:10:14',
    currentValley: { startLocal: '2026-11-19 00:30:00', endsAtLocal: '2026-11-19 08:30:00', capacityRemaining: 3 },
  }
  const page = await mount({ respond: () => ({ ...PAYLOAD, window }) })
  const text = page.text()
  assert.match(text, /00:19:46/, 'the countdown is 19m46s, not a whole minute more')
  assert.doesNotMatch(text, /00:20:00/, 'the seconds the Host sent are not rounded away')
})

test('a failed first read never invents an empty queue, budget or price tier, and can retry', async () => {
  let offline = true
  const page = await mount({ respond: () => {
    if (offline) throw new Error('offline')
    return PAYLOAD
  } })
  assert.match(page.text(), /暂时无法读取队列/)
  assert.doesNotMatch(page.text(), /已连接|队列空着|未设置每日预算|峰价 · 等待中|谷价 · 执行中/)
  offline = false
  await page.act(() => clickable(page.tree, '重试'))
  assert.match(page.text(), /已连接/)
  assert.match(page.text(), /写周报/)
  assert.doesNotMatch(page.text(), /暂时无法读取队列|同步失败/)
})

test('a failed refresh does not claim the data is up to date', async () => {
  let offline = false
  const page = await mount({
    respond: call => {
      if (offline && call.url.endsWith('/state')) throw new Error('offline')
      return PAYLOAD
    },
  })
  offline = true
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  await new Promise(resolve => setTimeout(resolve, 50))
  const text = await pageText(page)
  assert.match(text, /请求失败/, 'the panel says the read failed')
  assert.doesNotMatch(text, /已刷新/, 'and does not toast that it is up to date')
  assert.doesNotMatch(text, /已连接/)
  assert.match(text, /正在显示上次同步的数据/)
  assert.match(text, /写周报/)

  offline = false
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.match(await pageText(page), /已刷新/, 'a read that worked still toasts')
})

test('every empty view says the right thing', async () => {
  const empty = { window: { ...PAYLOAD.window, insideValley: false, currentValley: null, nextValley: { startLocal: '2026-11-19 12:00', endsAtLocal: '2026-11-19 18:00', capacity: 5 } }, queue: { ...PAYLOAD.queue, items: [] }, choices: PAYLOAD.choices }
  const page = await mountList({ respond: () => empty })
  const text = page.text()

  assert.match(text, /队列空着/, 'the all view')
  assert.match(text, /加入第一个任务/)
  assert.equal(nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '清空未执行').props.disabled, true)
  assert.match(text, /峰价 · 等待中/, 'the hero follows the window state')
  assert.match(text, /距窗口开启/, 'and counts down to the next one')
  assert.match(text, /现在加入，预计开始 今天 12:00/)
  assert.doesNotMatch(text, /剩余容量|当前谷价时段已满/)

  await page.act(() => clickable(page.tree, '加入第一个任务'))
  assert.match(page.text(), /任务名称/, 'the empty-state button opens the dialog')
  assert.doesNotMatch(textOf(component(page, 'vq-dialog')), /剩余容量|当前谷价时段已满/)
})

test('the pending view has its own empty state', async () => {
  const live = { queue: { ...PAYLOAD.queue, items: [PAYLOAD.queue.items[1]] }, window: PAYLOAD.window, choices: PAYLOAD.choices }
  const page = await mountList({ respond: () => live })
  await page.act(() => clickable(page.tree, '未执行'))
  assert.match(page.text(), /没有未执行的任务/)
  assert.match(page.text(), /最近有空位的谷价时段，按排期错峰启动/)

  await page.act(() => clickable(page.tree, '历史'))
  assert.match(page.text(), /跑测试/, 'the ended tab still lists its row')
})

test('only the main action adds tasks when the queue is populated, with counts on the tabs', async () => {
  const page = await mountList()
  assert.doesNotMatch(page.text(), /加入第一个任务|再加入一个/)
  assert.equal(nodes(page.tree).filter(n => n.type === 'button' && textOf(n) === '加入任务').length, 1)
  const head = nodes(page.tree).find(n => n.props.className === 'vq-queue-head')
  assert.equal(textOf(nodes(head).find(n => n.type === 'h2')), '队列')
  assert.equal(nodes(head).some(n => n.props.className === 'vq-badge'), false)
  assert.deepEqual(nodes(head).filter(n => n.props.role === 'tab').map(textOf), ['全部 2', '未执行 1', '历史 1'])
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.match(page.text(), /任务名称（选填）/)
})

test('the English task form also leaves out queue rank and accepts an unnamed task', async () => {
  const page = await mount({ locale: 'en-US' })
  assert.doesNotMatch(page.text(), /Window capacity|Auto refresh|Add another|Runs in queue order/)
  await page.act(() => clickable(page.tree, 'Add task'))
  const dialog = nodes(page.tree).find(n => n.props.role === 'dialog')
  assert.match(textOf(dialog), /Task name \(optional\)/)
  assert.doesNotMatch(textOf(dialog), /Position/)
  const prompt = nodes(dialog).find(n => n.props.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: 'Run the tests' } }))
  await page.act(() => clickable(page.tree, 'Queue task'))
  const request = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.deepEqual(enqueuePayload(request), { tasks: [{ prompt: 'Run the tests' }] })
})

test('errors from the host become readable text', async () => {
  // The Host answers every mutation with `{ ok, result }`; a refusal puts its
  // code inside `result`, so the mock has to carry the same envelope.
  const page = await mount({ respond: call => (call.url.endsWith('/state') ? PAYLOAD : { ok: false, result: { code: 'queue_full' } }) })
  await page.act(() => clickable(page.tree, '加入任务'))
  const name = nodes(page.tree).find(node => node.type === 'input' && node.props?.id === 'vq-task-name')
  await page.act(() => name.props.onInput({ target: { value: '写周报' } }))
  const prompt = nodes(page.tree).find(node => node.type === 'textarea' && node.props?.id === 'vq-task-prompt')
  await page.act(() => prompt.props.onInput({ target: { value: '整理本周进展' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  await page.settle()
  assert.match(await pageText(page), /队列已排满/, 'the error code is mapped to copy')
  const dialog = () => nodes(page.tree).find(node => node.props.role === 'dialog')
  const feedback = () => nodes(dialog()).find(node => node.props.role === 'alert')
  assert.match(textOf(feedback()), /队列已排满/)
  assert.doesNotMatch(textOf(nodes(page.tree).find(node => node.props.className === 'vq-toast')), /队列已排满/)
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  assert.match(textOf(feedback()), /队列已排满/)
  await page.act(() => dialog().props.onChange())
  assert.equal(feedback(), undefined)
  assert.doesNotMatch(await pageText(page), /undefined/, 'never to undefined')
})

/* ------------------------------------------------------------------ */
/* currency: the locale decides until the reader does                  */
/* ------------------------------------------------------------------ */

test('an English host prices in dollars without being asked', async () => {
  const page = await mount({ locale: 'en-US' })
  assert.match(textOf(component(page, 'vq-window-toggle')), /Today’s schedule.*00:30 – 08:30/)
  assert.match(textOf(component(page, 'vq-usage-toggle')), /\$7\.96.*Last 7 days.*\$0\.42/)
  assert.match(page.text(), /\$7\.96/, 'the price band reads in USD')
  assert.match(page.text(), /\/\$10\.00/, 'and the budget it is measured against')
  assert.doesNotMatch(page.text(), /¥/, 'no stray yuan sign')
})

test('the currency toggle is written down and survives a reload', async () => {
  const storage = new Map()
  const page = await mount({ storage })
  assert.match(page.text(), /¥57\.31/, 'a Chinese host opens on CNY')
  await page.act(() => byAria(page.tree, '切换为 USD').props.onClick({}))
  assert.equal(storage.get('vq-currency'), 'usd', 'the choice is stored')
  const reloaded = await mount({ storage })
  assert.match(reloaded.text(), /\$7\.96/, 'and a reload keeps it')
})

test('an explicit yuan choice beats an English host', async () => {
  const storage = new Map([['vq-currency', 'cny']])
  const page = await mount({ locale: 'en-US', storage })
  assert.match(page.text(), /¥57\.31/, 'the stored choice wins over the locale')
})

test('task editor updates the original record with a version and never submits a second task', async () => {
  const snapshot = structuredClone(PAYLOAD)
  snapshot.window.currentValley.capacityRemaining = 0
  snapshot.queue.items[0].updatedAt = 'v1'
  const page = await mountList({ respond: retaskHost(snapshot) })
  const field = name => nodes(page.tree).find(n => n.props.id === 'vq-task-' + name)
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => field('prompt').props.onInput({ target: { value: '独立的新任务草稿' } }))
  await page.act(() => clickable(page.tree, '取消'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '编辑任务'))
  assert.doesNotMatch(textOf(component(page, 'vq-dialog')), /当前谷价时段已满|剩余容量/)
  assert.equal(textOf(component(page, 'vq-left')), '#1')
  assert.equal(field('name').props.value, '写周报')
  assert.equal(field('prompt').props.value, '整理本周进展')
  assert.doesNotMatch(textOf(nodes(page.tree).find(n => n.props.role === 'dialog')), /排入队列|新建工作区/)
  await page.act(() => field('name').props.onInput({ target: { value: '补充周报' } }))
  await page.act(() => field('prompt').props.onInput({ target: { value: '   ' } }))
  await page.act(() => clickable(page.tree, '保存修改'))
  assert.match(page.text(), /请填写任务内容/)
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 0)
  await page.act(() => field('prompt').props.onInput({ target: { value: '核对进度' } }))
  await page.act(() => field('prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  await page.settle()
  const sent = page.calls.filter(call => call.method === 'POST')
  assert.equal(sent.length, 1)
  assert.match(sent[0].url, /\/retask$/)
  assert.deepEqual(JSON.parse(sent[0].body), {
    id: 'schedule-1', title: '补充周报', prompt: '核对进度', expectedUpdatedAt: 'v1',
  })
  assert.match(page.text(), /原排期不变/)
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.equal(field('prompt').props.value, '独立的新任务草稿')
})

test('task editor leaves a stale draft available to copy after another edit or a delivery', async () => {
  const snapshot = structuredClone(PAYLOAD)
  snapshot.queue.items[0].updatedAt = 'v1'
  const page = await mountList({ respond: call => {
    if (call.url.endsWith('/retask')) {
      snapshot.queue.items[0].updatedAt = 'v2'
      return { ok: false, result: { code: 'edit_conflict' } }
    }
    return snapshot
  } })
  const input = () => nodes(page.tree).find(n => n.props.id === 'vq-task-prompt')
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '编辑任务'))
  await page.act(() => input().props.onChange({ target: { value: '保留草稿' } }))
  await page.act(() => clickable(page.tree, '保存修改'))
  await page.settle()
  assert.equal(input().props.value, '保留草稿')
  assert.match(page.text(), /草稿仍在/)
  await page.act(() => input().props.onKeyDown({ key: 'Enter', metaKey: true }))
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
})

test('session summary separates delivery, running, stopped and unconfirmed tasks and filters across the queue', async () => {
  const state = structuredClone(PAYLOAD)
  state.window.nowUtc = '2026-11-19T06:00:00Z'
  const done = state.queue.items[1]
  state.queue.items.push(
    { ...done, id: 'running', title: '运行实例', receipt: { state: 'running' } },
    { ...done, id: 'pending', title: '等待响应实例', receipt: { state: 'pending' } },
    { ...done, id: 'unavailable', title: '缺少状态', receipt: { state: 'unknown' } },
    { ...done, id: 'never', title: '没有回执', receipt: null, delivery: null },
    { ...done, id: 'manual', title: '预约依然存在', status: 'active' },
    { id: 'late', title: '过点未确认', status: 'active', scheduledAt: '2026-11-19T05:58:59Z' },
  )
  const page = await mountList({ respond: () => state })
  const band = () => nodes(page.tree).find(n => n.props.className === 'vq-activity')
  assert.match(textOf(band()), /待核对 4 执行中 1 等待响应 1 会话已结束 1/)
  assert.doesNotMatch(page.text(), /执行成功|任务成功/)
  await page.act(() => clickable(band(), '执行中'))
  assert.match(textOf(rowOf(page.tree, '运行实例')), /执行中/)
  assert.doesNotMatch(page.text(), /写周报|过点未确认|预约依然存在/)
  await page.act(() => clickable(band(), '待核对'))
  assert.doesNotMatch(page.text(), /写周报|运行实例/)
  await page.act(() => clickable(rowOf(page.tree, '预约依然存在'), '详情'))
  assert.match(page.text(), /原预约仍在/)
  assert.doesNotMatch(page.text(), /编辑任务|改模型／权限/)
  await page.act(() => clickable(rowOf(page.tree, '过点未确认'), '详情'))
  assert.match(page.text(), /预约已过/)
  await page.act(() => clickable(band(), '会话已结束'))
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '详情'))
  assert.match(page.text(), /打开会话核对实际结果/)
  await page.act(() => clickable(band(), '清除筛选'))
  assert.match(page.text(), /写周报/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
})

test('a missing session joins the ended group after sync and leaves if it starts running', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[1]
  data.queue.items = [item]
  item.receipt = { state: 'notFound', costUsd: 0.0625 }
  item.delivery.deliveredAt = '2026-11-19T00:09:30Z'
  data.window.nowUtc = '2026-11-19T00:10:00Z'
  const page = await mountList({ respond: () => structuredClone(data) })
  const row = () => textOf(rowOf(page.tree, '跑测试'))
  assert.match(row(), /等待响应/)
  assert.doesNotMatch(page.text(), /已结束的会话/)
  data.window.nowUtc = '2026-11-19T00:11:00Z'
  await sendSnapshot(page)
  assert.match(page.text(), /已结束的会话 1/)
  assert.doesNotMatch(page.text(), /跑测试/)
  await page.act(() => clickable(page.tree, '已结束的会话 1'))
  assert.match(row(), /未找到会话.*¥0\.45/)
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '详情'))
  assert.match(row(), /已投递.*无法核实执行结果/)
  assert.doesNotMatch(row(), /状态未知|会话已结束|打开会话|核对并重排/)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
  const english = await mount({ locale: 'en-US', respond: () => data })
  assert.doesNotMatch(textOf(track(english)), /跑测试|Session not found/)
  await english.act(() => clickable(english.tree, 'History'))
  const englishRow = rowOf(english.tree, '跑测试')
  assert.match(textOf(englishRow), /Session not found/)
  assert.doesNotMatch(textOf(englishRow), /Open session|State unknown|Requeue/)
  item.receipt.state = 'running'
  await sendSnapshot(page)
  assert.match(row(), /执行中.*打开会话/)
  assert.doesNotMatch(page.text(), /已结束的会话/)
})

test('ended and missing sessions share a group but keep separate filters and unresolved rows stay visible', async () => {
  const data = structuredClone(PAYLOAD)
  const done = data.queue.items[1]
  const gone = { ...done, id: 'gone', title: '已删除实例', receipt: { state: 'notFound' } }
  data.queue.items = [
    done, gone,
    { ...gone, id: 'unknown', title: '暂时读不到', receipt: { state: 'unknown' } },
    { ...gone, id: 'active', title: '仍在执行', executionActive: true },
  ]
  const page = await mountList({ respond: () => data })
  const band = () => nodes(page.tree).find(n => n.props.className === 'vq-activity')
  assert.match(textOf(band()), /待核对 1 执行中 1 会话已结束 1 未找到会话 1/)
  assert.match(page.text(), /已结束的会话 2/)
  assert.doesNotMatch(page.text(), /跑测试|已删除实例/)
  assert.match(textOf(rowOf(page.tree, '暂时读不到')), /状态未知/)
  assert.match(textOf(rowOf(page.tree, '仍在执行')), /执行中/)
  await page.act(() => clickable(page.tree, '已结束的会话 2'))
  const group = nodes(page.tree).find(n => n.props.id === 'vq-ended-rows')
  assert.match(textOf(rowOf(group, '跑测试')), /会话已结束/)
  assert.match(textOf(rowOf(group, '已删除实例')), /未找到会话/)
  await page.act(() => clickable(page.tree, '已结束的会话 2'))
  await page.act(() => clickable(band(), '未找到会话'))
  assert.match(page.text(), /已删除实例/)
  assert.doesNotMatch(page.text(), /跑测试|已结束的会话|暂时读不到|仍在执行/)
  await page.act(() => clickable(band(), '会话已结束'))
  assert.match(page.text(), /跑测试/)
  assert.doesNotMatch(page.text(), /已删除实例/)
})

test('budget warnings use the exact thresholds and distinguish a capped balance from missing data', async () => {
  for (const [spentTodayUsd, level, pct] of [
    [7.99, '', 79], [8, 'high', 80], [9.999, 'high', 99], [10, 'limit', 100], [12, 'limit', 100], [null, ''],
  ]) {
    const data = structuredClone(PAYLOAD)
    data.queue.summary.budget.spentTodayUsd = spentTodayUsd
    const page = await mount({ respond: () => data })
    const control = component(page, 'vq-balance')
    assert.equal(control.props['data-budget'], level)
    if (level) assert.match(textOf(control), level === 'limit' ? /已达限额/ : /已用 (80|99)%/)
    const bar = nodes(page.tree).find(n => n.props.role === 'progressbar')
    assert.equal(bar?.props['aria-valuenow'], pct)
    if (bar) assert.equal(bar.props['aria-label'], '已用 ' + pct + '%')
  }
})

test('budget cards and the task dialog distinguish a sub-cent balance from an exhausted cap', async () => {
  for (const [locale, currency, symbol, amount] of [['zh-CN', 'cny', '¥', '72.00'], ['en-US', 'usd', '$', '10.00']]) {
    const data = structuredClone(PAYLOAD)
    Object.assign(data.queue.summary.budget, { spentTodayUsd: 9.9999, remainingUsd: 0.0001 })
    const page = await mount({ locale, storage: new Map([['vq-currency', currency]]), respond: () => data })
    const small = '<' + symbol + '0.01'
    assert.ok(textOf(component(page, 'vq-balance')).includes(small))
    assert.ok(textOf(component(page, 'vq-usage-toggle')).includes('<' + symbol + amount))
    assert.ok(textOf(component(page, 'vq-budget vq-stat')).includes(small))
    await page.act(() => clickable(page.tree, locale === 'zh-CN' ? '加入任务' : 'Add task'))
    assert.ok(textOf(nodes(page.tree).find(n => n.props.role === 'dialog')).includes(small))
  }
})

test('small charges, estimates and advance previews round after currency conversion', async () => {
  for (const [locale, amount, expected, details, advance, history, add] of [
    ['en-US', 0.001975986, '<$0.01', 'Details', 'Start earlier', 'History', 'Add task'],
    ['zh-CN', 0.001975986, '¥0.01', '详情', '提前执行', '历史', '加入任务'],
    ['zh-CN', 0.0001, '<¥0.01', '详情', '提前执行', '历史', '加入任务'],
  ]) {
    const data = structuredClone(PAYLOAD)
    const [active, finished] = data.queue.items
    Object.assign(active, { canAdvance: true, updatedAt: 'v1', scheduledAt: '2026-11-19T04:10:00Z' })
    finished.receipt.costUsd = amount
    data.queue.estimate.costUsd = amount
    Object.assign(data.queue.summary.budget, { spentTodayUsd: amount, averageRunCostUsd: amount })
    const page = await mountList({ locale, respond: call => call.url.endsWith('/reschedule')
      ? { ok: true, result: { id: active.id, quote: 'q', price: 'valley', dailyBudgetUsd: 1,
        remainingUsd: amount, delaySeconds: 10, fromLocal: active.scheduledAtLocal } }
      : data })
    const row = () => rowOf(page.tree, '写周报')
    const showsAmount = node => assert.ok(textOf(node).includes(expected), textOf(node))
    showsAmount(taskControl(page, 'vq-today-spend'))
    showsAmount(taskControl(page, 'vq-week-spend'))
    showsAmount(component(page, 'vq-spend-stats'))
    showsAmount(nodes(component(page, 'vq-chart vq-spend')).find(node => node.props.className === 'vq-chart-head'))
    const day = nodes(component(page, 'vq-spend-plot')).find(n => n.props['data-today'])
    assert.equal(day.props['data-tip'], expected)
    assert.equal(day.props['aria-label'], '2026-11-19 · ' + expected)
    showsAmount(row())
    await page.act(() => clickable(row(), details))
    await page.act(() => clickable(row(), advance))
    showsAmount(component(page, 'vq-editor vq-confirm vq-timing'))
    await page.act(() => clickable(page.tree, history))
    showsAmount(rowOf(page.tree, '跑测试'))
    await page.act(() => clickable(page.tree, add))
    showsAmount(component(page, 'vq-plan'))
  }
})

test('queue-only totals distinguish a small charge, a zero bill and missing data', async () => {
  for (const [costUsd, expected] of [[0.0001, '<¥0.01'], [0, '¥0.00'], [null, '—']]) {
    const data = structuredClone(PAYLOAD)
    data.window.policy.dailyBudgetUsd = 0
    data.queue.summary.budget = null
    data.queue.items[1].receipt.costUsd = costUsd
    const page = await mount({ respond: () => data })
    assert.equal(textOf(taskControl(page, 'vq-today-spend')), '今日队列花费 ' + expected)
    assert.equal(textOf(taskControl(page, 'vq-week-spend')), '近 7 日队列花费 ' + (costUsd === null ? '花费暂不可用' : expected))
  }
})

test('a persistent budget uses the original amount to reject a stale editor and preserves its draft', async () => {
  const snapshot = structuredClone(PAYLOAD)
  snapshot.window.budgetPersistent = true
  const page = await mount({ respond: call => call.url.endsWith('/budget')
    ? { ok: false, result: { code: 'budget_changed' } } : snapshot })
  await page.act(() => clickable(page.tree, '修改预算'))
  const input = () => nodes(page.tree).find(n => n.props.id === 'vq-budget-daily')
  await page.act(() => input().props.onInput({ target: { value: '36' } }))
  await page.act(() => clickable(page.tree, '保存'))
  assert.deepEqual(budgetWrites(page), [{ dailyBudgetUsd: 5, expectedDailyBudgetUsd: 10 }])
  assert.match(page.text(), /预算已在别处更改/)
  assert.equal(input().props.value, '36')
})

test('schedule folds keep the closing surface inert and settle immediately on cancellation or reduced motion', async () => {
  const effects = []
  const panel = { animate() {}, getClientRects: () => [{}], dataset: {} }
  const surface = {
    closest: selector => selector === '.vq-page' ? panel : null,
    contains: () => false,
    setAttribute() {}, removeAttribute() {},
    animate(frames, { id, duration }) {
      const effect = { id, duration, frames, cancel() {} }
      effects.push(effect)
      return effect
    },
  }
  const page = await mount({ panel(tree) {
    const fold = nodes(tree).find(n => n.props.className === 'vq-fold' &&
      nodes(n).some(child => child.props.id === 'vq-window-detail'))
    if (fold) {
      fold.props.ref.current = surface
      surface.hidden = fold.props.hidden
    }
    return panel
  } })
  const toggle = () => page.act(() => component(page, 'vq-window-toggle').props.onClick())
  await toggle()
  assert.equal(surface.hidden, false)
  assert.equal(surface.inert, false)
  assert.deepEqual(effects.map(a => [a.id, a.duration]), [['vq-fold', 220]])
  assert.deepEqual(effects[0].frames.map(f => f.gridTemplateRows), ['0fr', '1fr'])
  effects[0].onfinish()
  await toggle()
  assert.equal(component(page, 'vq-window-toggle').props['aria-expanded'], false)
  assert.equal(surface.hidden, false)
  assert.equal(surface.inert, true)
  assert.equal(effects[1].duration, 160)
  assert.deepEqual(effects[1].frames.map(f => f.gridTemplateRows), ['1fr', '0fr'])
  await page.act(() => effects[1].oncancel())
  assert.equal(surface.hidden, true)
  panel.dataset.motion = 'simple'
  await toggle()
  assert.equal(effects[2].duration, 80)
  assert.deepEqual(effects[2].frames, [{ opacity: 0 }, { opacity: 1 }])
  effects[2].onfinish()
  await toggle()
  assert.equal(surface.hidden, true)
  panel.dataset.motion = 'off'
  await toggle()
  await toggle()
  panel.dataset.motion = 'full'
  window.matchMedia = () => ({ matches: true })
  await toggle()
  assert.equal(surface.hidden, false)
  assert.equal(effects.length, 3)
})

test('motion and notification preferences keep independent values without changing the queue', async () => {
  const storage = new Map()
  const page = await mount({ storage })
  for (const [label, level] of [['简化', 'simple'], ['关闭', 'off'], ['完整', 'full']]) {
    await page.act(() => clickable(component(page, 'vq-motion-options'), label))
    assert.equal(page.tree.props['data-motion'], level)
    assert.equal(storage.get('vq-motion'), level)
  }
  const controls = () => nodes(page.tree).filter(node => node.props.role === 'switch')
  assert.equal(controls().length, 5)
  await page.act(() => controls()[1].props.onChange({ target: { checked: false } }))
  assert.deepEqual(controls().map(node => node.props.checked), [true, false, true, true, false])
  await page.act(() => controls()[4].props.onChange({ target: { checked: true } }))
  assert.match(page.text(), /无法开启桌面通知/)
  assert.equal(JSON.parse(storage.get('vq-alerts')).failed, false)
  assert.ok(!page.calls.some(call => call.method === 'POST'))
})

test('task alerts follow transitions once, honor opt-outs and omit private task content', async () => {
  const snapshot = structuredClone(PAYLOAD)
  snapshot.queue.items[1].receipt.state = 'running'
  const page = await mountList({ respond: () => structuredClone(snapshot) })
  const sent = []
  window.Notification = class {
    static permission = 'granted'
    constructor(title, fields) { sent.push([title, fields.body]) }
  }
  const set = (label, checked) => page.act(() => byAria(page.tree, label).props.onChange({ target: { checked } }))
  await set('桌面通知', true)
  await set('执行异常', false)
  for (const state of ['waiting', 'running', 'failed', 'running', 'completed', 'completed']) {
    snapshot.queue.costsUnavailable = state === 'waiting'
    snapshot.queue.items[1].receipt.state = state
    await page.act(() => clickable(page.tree, '刷新'))
    await page.settle()
  }
  assert.deepEqual(sent.map(row => row[1]), ['1 项任务 · 等待用户响应', '1 项任务 · 已完成'])
  await set('桌面通知', false)
  page.dispose()
})

test('progressive loading does not classify a late session read as an exception', async () => {
  const stream = panelStream()
  const page = await mountList({ respond: () => stream.response })
  assert.doesNotMatch(textOf(component(page, 'vq-card vq-queue')), /待核对/)
  assert.doesNotMatch(page.text(), /已结束的会话 1/)
  assert.match(textOf(rowOf(page.tree, '跑测试')), /读取中/)
  await page.act(() => { stream.choices(); stream.costs(); stream.close() })
  await page.act(() => clickable(page.tree, '已结束的会话 1'))
  assert.match(textOf(rowOf(page.tree, '跑测试')), /会话已结束/)
  assert.doesNotMatch(textOf(component(page, 'vq-card vq-queue')), /待核对/)
})

test('risk review requires manual confirmation, sends only one replacement and never removes the record', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  Object.assign(item, { status: 'paused', verifyBeforeResume: true, canRequeue: true, updatedAt: 'old-version',
    scheduledAt: '2026-11-19T00:05:00Z', scheduledAtLocal: '2026-11-19 08:05' })
  const page = await mountList({ respond: call => {
    if (!call.url.endsWith('/reschedule')) return data
    Object.assign(item, { status: 'active', verifyBeforeResume: false, canRequeue: false, updatedAt: 'new-version' })
    return { ok: true, result: { id: item.id, from: item.scheduledAt, to: '2026-11-19T04:00:00Z', toLocal: '2026-11-19 12:00:00' } }
  } })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  assert.doesNotMatch(textOf(row()), /恢复|编辑任务|改模型/)
  await page.act(() => clickable(row(), '核对并重排'))
  assert.match(textOf(row()), /重复执行可能/)
  assert.doesNotMatch(textOf(row()), /确认移除/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  await page.act(() => clickable(row(), '取消'))
  assert.doesNotMatch(textOf(row()), /已核实未投递/)
  await page.act(() => clickable(row(), '核对并重排'))
  await page.act(() => { clickable(row(), '已核实未投递'); clickable(row(), '已核实未投递') })
  const writes = page.calls.filter(c => c.method === 'POST')
  assert.equal(writes.length, 1)
  assert.match(writes[0].url, /\/reschedule$/)
  assert.deepEqual(JSON.parse(writes[0].body), {
    action: 'requeue', id: item.id, expectedUpdatedAt: 'old-version', confirmedUndelivered: true,
  })
  assert.match(page.text(), /已重新排期/)
})

test('re-seat confirmation disappears when the host delivers or changes the record', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  Object.assign(item, { status: 'paused', verifyBeforeResume: true, canRequeue: true, updatedAt: 'v1' })
  const page = await mountList({ respond: () => data })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(page.tree, '核对并重排'))
  item.updatedAt = 'v2'
  await page.act(() => clickable(page.tree, '刷新'))
  assert.doesNotMatch(page.text(), /已核实未投递/)
  item.lastDelivery = { targetSessionId: 'known' }
  await page.act(() => clickable(page.tree, '刷新'))
  assert.doesNotMatch(page.text(), /核对并重排/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
})

test('the add dialog shows pricing source, both zones and holiday, then retains input on a changed price sheet', async () => {
  const data = structuredClone(PAYLOAD)
  Object.assign(data.window, { timeZone: 'UTC', windowZone: 'Asia/Shanghai', pricingKey: 'first' })
  data.queue.nextSlot.holiday = true
  const page = await mount({ respond: call => {
    if (!call.url.endsWith('/enqueue')) return data
    Object.assign(data.window, { hoursOrigin: 'fallback', pricingKey: 'next', fallbackReason: 'invalid_policy' })
    data.queue.nextSlot.holiday = false
    return { ok: false, result: { code: 'pricing_changed' } }
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  const dialog = () => nodes(page.tree).find(n => n.props.role === 'dialog')
  const prompt = () => nodes(page.tree).find(n => n.props.id === 'vq-task-prompt')
  assert.match(textOf(dialog()), /跟随峰价表.*Asia\/Shanghai.*节假日全天谷价.*显示时间 UTC/)
  await page.act(() => prompt().props.onChange({ target: { value: '待提交内容' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(textOf(dialog()), /暂用插件配置.*价表格式异常/)
  assert.match(textOf(dialog()), /排期依据已更新/)
  assert.equal(prompt().props.value, '待提交内容')
  assert.equal(JSON.parse(page.calls.find(c => c.method === 'POST').body).expectedPricing, 'first')
})

test('pricing change details resolve current names and skip removed records', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.lastPriceChange = { atLocal: '2026-11-19 09:00', changes: [
    { id: 'schedule-1', fromLocal: '2026-11-19 09:45', toLocal: '2026-11-19 12:00' },
    { id: 'schedule-2', fromLocal: '2026-11-19 10:00', toLocal: null },
    { id: 'removed', fromLocal: '2026-11-19 11:10' },
  ] }
  const page = await mount({ respond: () => data })
  const change = nodes(page.tree).find(n => String(n.props.className).includes('vq-price-changes'))
  assert.match(textOf(change), /影响了 2 个预约.*写周报.*09:45 → 今天 12:00.*跑测试.*原时间保留/)
  assert.doesNotMatch(textOf(change), /11:10|removed/)
})

test('folder notices match Windows variants and running sessions but leave timing and submission alone', async () => {
  const data = structuredClone(PAYLOAD)
  data.defaultDirectory = 'o:/WORK/'
  data.workspaces.push({ id: 'other', title: '不相关目录', path: 'O:/unrelated' })
  data.queue.items[1].cwd = 'O:\\WORK'
  data.queue.items[1].receipt.state = 'running'
  data.queue.items.push(
    { ...data.queue.items[0], id: 'paused', status: 'paused', title: '暂停项' },
    { ...data.queue.items[0], id: 'child', cwd: 'O:/work/child', title: '子目录' },
    { ...data.queue.items[1], id: 'done', receipt: { state: 'done' }, title: '已结束' },
  )
  const page = await mountList({ respond: () => data })
  const row = () => rowOf(page.tree, '写周报')
  assert.ok(byAria(row(), '同一工作区可能重叠'))
  await page.act(() => clickable(row(), '详情'))
  assert.match(textOf(row()), /还有 1 个任务.*跑测试.*可能同时修改文件/)
  assert.doesNotMatch(textOf(rowOf(page.tree, '子目录')), /可能同时/)
  await page.act(() => clickable(page.tree, '加入任务'))
  const dialog = () => nodes(page.tree).find(n => n.props.role === 'dialog')
  assert.match(textOf(dialog()), /还有 2 个任务.*写周报/)
  const workspace = nodes(dialog()).find(n => n.type === 'select' && n.props['aria-label'] === '工作区')
  await page.act(() => workspace.props.onChange({ target: { value: 'O:/unrelated' } }))
  assert.doesNotMatch(textOf(dialog()), /可能同时修改文件/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
})

test('case-sensitive, unknown, parent and paused folders do not produce spurious overlaps', async () => {
  const data = structuredClone(PAYLOAD)
  data.queue.items = ['/work', '/Work/', '/work/repo', null, '', '/work'].map((cwd, i) => ({
    id: String(i), cwd, title: 'task' + i, status: i === 5 ? 'paused' : 'active',
  }))
  const page = await mountList({ respond: () => data })
  assert.equal(nodes(page.tree).filter(n => n.props.className === 'vq-overlap-icon').length, 0)
  data.queue.items[5].status = 'active'
  await page.act(() => clickable(page.tree, '刷新'))
  assert.equal(nodes(page.tree).filter(n => n.props.className === 'vq-overlap-icon').length, 2)
  const row = rowOf(page.tree, 'task0')
  const context = nodes(row).find(n => n.props.className === 'vq-task-context')
  assert.equal(textOf(context), 'work #0')
  assert.ok(nodes(context).some(n => n.props.className === 'vq-overlap-icon'))
  assert.equal(textOf(nodes(row).find(n => n.props.className === 'vq-tname')), 'task0')
  assert.equal(nodes(row).filter(n => n.props.className === 'vq-tid').length, 1)
})

test('diagnostics show only a fixed set of safe, normalized fields and never add queue data to URLs', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const data = structuredClone(PAYLOAD)
  const privateText = 'private123'
  Object.assign(data.queue.items[0], {
    id: 'id-private123', title: '任务private123', prompt: privateText, model: privateText,
    permission: privateText, cwd: '/home/private123', sessionId: privateText, agentPreset: privateText,
    scheduledAt: '2026-11-19T12:00:00+08:00', error: privateText, code: privateText,
    lastDelivery: { targetSessionId: privateText, deliveredAt: privateText },
    receipt: { state: privateText, error: privateText, messageId: privateText },
  })
  Object.assign(data.window, { hoursOrigin: 'fallback', fallbackReason: privateText })
  const page = await mountList({ respond: () => data })
  const writes = []
  window.navigator = { clipboard: { writeText: async text => writes.push(text) } }
  const row = () => rowOf(page.tree, '任务private123')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '诊断摘要'))
  const field = nodes(row()).find(node => node.type === 'textarea')
  assert.equal(field.props.readOnly, true)
  assert.equal(field.props.value, [
    'dsh-valley-queue@' + pkg.version, 'schedule=active', 'scheduled_utc=2026-11-19T04:00:00.000Z',
    'delivery_utc=unknown', 'session=unknown', 'price_source=fallback', 'fallback=unknown', 'review=manual',
  ].join('\n'))
  assert.equal(writes.length, 0)
  await page.act(() => clickable(row(), '复制摘要'))
  assert.deepEqual(writes, [field.props.value])
  assert.match(textOf(row()), /已复制/)
  const link = nodes(row()).find(n => n.type === 'a')
  assert.equal(link.props.href, pkg.bugs.url + '/new?template=bug_report.yml&plugin-version=' + encodeURIComponent(pkg.version))
  assert.doesNotMatch(link.props.href + writes[0], /private123/)
  assert.ok(page.calls.every(call => call.url.startsWith('/api/valley-queue/') && call.method === 'GET'))
})

test('diagnostic copy can be done manually, and a known error code never includes the host message', async () => {
  const data = structuredClone(PAYLOAD)
  const page = await mountList({ respond: call => call.method === 'GET' ? data : {
    ok: false, result: { code: 'edit_conflict', message: 'secret-token-123' },
  } })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '暂停'))
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '诊断摘要'))
  const field = nodes(row()).find(node => node.type === 'textarea')
  assert.match(field.props.value, /last_error=edit_conflict/)
  assert.doesNotMatch(field.props.value, /secret-token-123|写周报|test\/my-model/)
  await page.act(() => clickable(row(), '复制摘要'))
  assert.match(textOf(row()), /Ctrl\+C/)
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 1)
})

test('starting earlier shows the original timing, peak risk and remaining budget before a single use confirmation', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  Object.assign(item, { canAdvance: true, updatedAt: 'v1', scheduledAt: '2026-11-19T04:10:00Z' })
  const requests = []
  const page = await mountList({ respond: call => {
    if (!call.url.endsWith('/reschedule')) return data
    const body = JSON.parse(call.body)
    requests.push(body)
    if (body.action === 'preview_advance') return { ok: true, result: {
      id: item.id, quote: 'fresh', price: 'peak', dailyBudgetUsd: 3, remainingUsd: 2, delaySeconds: 10,
      fromLocal: item.scheduledAtLocal,
    } }
    item.canAdvance = false
    return { ok: true, result: { id: item.id, from: item.scheduledAt, to: '2026-11-19T00:10:10Z', toLocal: '2026-11-19 08:10:10' } }
  } })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '提前执行'))
  assert.deepEqual(requests, [{ action: 'preview_advance', id: item.id, expectedUpdatedAt: 'v1' }])
  assert.match(textOf(row()), /今天 12:10.*约 10 秒.*预计处于峰价.*还剩 ¥14.40/)
  assert.doesNotMatch(textOf(row()), /确认移除|删除任务|已完成/)
  await page.act(() => clickable(row(), '取消'))
  assert.equal(requests.length, 1)
  await page.act(() => clickable(row(), '提前执行'))
  await page.act(() => { clickable(row(), '确认替换原预约'); clickable(row(), '确认替换原预约') })
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[2], {
    id: item.id, action: 'advance', expectedUpdatedAt: 'v1', quote: 'fresh', confirmedPrice: true,
  })
  assert.match(page.text(), /已替换原预约/)
  assert.doesNotMatch(textOf(row()), /提前执行|确认替换原预约/)
  assert.equal(page.calls.filter(c => /\/(cancel|enqueue|run)$/.test(c.url)).length, 0)
})

test('advance previews reject conflicting prices, original clocks and invalid quote fields', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  Object.assign(item, { canAdvance: true, updatedAt: 'v1', scheduledAt: '2026-11-19T04:10:00Z' })
  const plan = { id: item.id, quote: 'fresh', price: 'peak', dailyBudgetUsd: 3, remainingUsd: 2,
    fromLocal: '2026-11-19 12:10:00 (Asia/Shanghai)', delaySeconds: 10 }
  let result
  const page = await mountList({ respond: call => call.method === 'POST' ? { ok: true, result } : data })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  for (const delta of [
    { id: 'other' }, { code: 'quote_changed' }, { quote: ' ' }, { quote: {} }, { price: 'invalid' },
    { fromLocal: '2026-11-19 12:00' }, { fromLocal: '2026-11-19 12:10:00 (UTC)' },
    { delaySeconds: 0 }, { dailyBudgetUsd: -1 }, { remainingUsd: -1 }, { remainingUsd: 4 },
  ]) {
    result = { ...plan, ...delta }
    await page.act(() => clickable(row(), '提前执行'))
    assert.doesNotMatch(textOf(row()), /确认替换原预约/, JSON.stringify(delta))
    assert.equal(component(page, 'vq-toast').props['data-tone'], 'error')
  }
  for (const call of page.calls.filter(call => call.method === 'POST')) {
    assert.equal(JSON.parse(call.body).action, 'preview_advance')
  }
})

test('timing receipts identify the old and new slots before success, with no retry on uncertainty', async () => {
  for (const advance of [true, false]) {
    const data = structuredClone(PAYLOAD)
    data.window.nowUtc = '2026-11-19T00:10:00.000Z'
    const item = data.queue.items[0]
    Object.assign(item, advance
      ? { updatedAt: 'v1', canAdvance: true, scheduledAt: '2026-11-19T04:10:00Z' }
      : { updatedAt: 'v1', canRequeue: true, status: 'paused', verifyBeforeResume: true,
        scheduledAt: '2026-11-19T00:05:00Z', scheduledAtLocal: '2026-11-19 08:05' })
    const receipt = { id: item.id, from: item.scheduledAt, to: '2026-11-19T00:10:10Z', toLocal: '2026-11-19 08:10' }
    let reply
    const page = await mountList({ respond: call => {
      if (call.method === 'GET') return structuredClone(data)
      if (JSON.parse(call.body).action !== 'preview_advance') return reply
      return { ok: true, result: { id: item.id, quote: 'fresh', price: 'peak', dailyBudgetUsd: 0,
        remainingUsd: null, delaySeconds: 10, fromLocal: item.scheduledAtLocal } }
    } })
    const row = () => rowOf(page.tree, '写周报')
    await page.act(() => clickable(row(), '详情'))
    for (const changes of [
      { id: 'wrong' }, { code: 'edit_conflict' }, { to: undefined }, { from: 'wrong' },
      { toLocal: '2026-11-19 08:10:61' }, { toLocal: '2026-11-19 08:10:11' },
      { to: item.scheduledAt, toLocal: item.scheduledAtLocal },
      { to: '2026-11-19T00:09:00Z', toLocal: '2026-11-19 08:09' },
      null,
    ]) {
      const start = page.calls.length
      reply = { ok: true, result: { ...receipt, ...changes } }
      await page.act(() => clickable(row(), advance ? '提前执行' : '核对并重排'))
      await page.act(() => clickable(row(), advance ? '确认替换原预约' : '已核实未投递'))
      assert.equal(component(page, 'vq-toast').props['data-tone'], changes ? 'error' : 'ok', JSON.stringify(changes))
      assert.deepEqual(page.calls.slice(start).map(c => c.method), advance ? ['POST', 'POST', 'GET'] : ['POST', 'GET'])
    }
    page.close()
  }
})

test('a missing or changed price quote cannot be confirmed blindly', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[0]
  Object.assign(item, { canAdvance: true, updatedAt: 'v1', scheduledAt: '2026-11-19T04:10:00Z' })
  const page = await mountList({ respond: call => {
    if (call.method === 'GET') return data
    return JSON.parse(call.body).action === 'advance'
      ? { ok: false, result: { code: 'quote_changed' } }
      : { ok: true, result: {
        id: item.id, quote: 'one', price: 'unknown', dailyBudgetUsd: 0,
        fromLocal: item.scheduledAtLocal, delaySeconds: 10,
      } }
  } })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '提前执行'))
  assert.match(textOf(row()), /当前计费价段未知.*未设置每日预算/)
  assert.doesNotMatch(textOf(row()), /预计处于峰价|预计处于谷价/)
  await page.act(() => clickable(row(), '确认替换原预约'))
  assert.match(page.text(), /确认已过期/)
  assert.doesNotMatch(page.text(), /确认替换原预约|已替换原预约/)
  await page.act(() => clickable(row(), '提前执行'))
  item.canAdvance = false
  await page.act(() => clickable(page.tree, '刷新'))
  assert.doesNotMatch(textOf(row()), /提前执行|确认替换原预约/)
  assert.equal(page.calls.filter(c => c.body?.includes('"confirmedPrice"')).length, 1)
})

test('a background pricing update requires a second submit without losing the draft', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.pricingKey = 'first'
  const page = await mount({ respond: call => call.method === 'GET' ? data : acceptedTask() })
  await page.act(() => clickable(page.tree, '加入任务'))
  const input = () => nodes(page.tree).find(n => n.props.id === 'vq-task-prompt')
  await page.act(() => input().props.onInput({ target: { value: '草稿' } }))
  data.window.pricingKey = 'changed'
  await page.act(() => clickable(page.tree, '刷新'))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  assert.match(page.text(), /排期依据已更新/)
  assert.equal(input().props.value, '草稿')
  await page.act(() => clickable(page.tree, '排入队列'))
  const body = JSON.parse(page.calls.find(c => c.method === 'POST').body)
  assert.equal(body.expectedPricing, 'changed')
  assert.equal(body.tasks[0].prompt, '草稿')
})

test('title-only saves keep the original prompt out of the request and honor the stored identity length', async () => {
  const data = structuredClone(PAYLOAD)
  Object.assign(data.queue.items[0], { titleLimit: 94, updatedAt: 'v1', prompt: '   preserve spaces   ' })
  const page = await mountList({ respond: retaskHost(data) })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '编辑任务'))
  const field = nodes(page.tree).find(n => n.props.id === 'vq-task-name')
  assert.equal(field.props.maxLength, 94)
  await page.act(() => field.props.onInput({ target: { value: '新标题' } }))
  await page.act(() => clickable(page.tree, '保存修改'))
  assert.deepEqual(JSON.parse(page.calls.find(c => c.method === 'POST').body),
    { id: 'schedule-1', title: '新标题', expectedUpdatedAt: 'v1' })
})

test('a delivered one-shot keeps polling after leaving the active list until the session stops', async () => {
  const before = Date.now
  let at = before()
  Date.now = () => at
  try {
    const first = intervals.length
    const labels = ['等待响应', '执行中', '会话已结束']
    const data = structuredClone(PAYLOAD)
    const item = data.queue.items.pop()
    data.queue.items = [item]
    data.window.nowUtc = new Date(at).toISOString()
    item.delivery.deliveredAt = data.window.nowUtc
    const reads = []
    const page = await mountList({ respond: (_call, init) => {
      reads.push(init)
      item.receipt = reads.length === 1 ? null : { state: reads.length === 2 ? 'running' : 'done' }
      return structuredClone(data)
    } })
    const timer = intervals.slice(first).find(entry => entry.ms === 1000)
    const tick = async delay => {
      at += delay
      await page.act(() => timer.fn())
    }
    const band = () => textOf(nodes(page.tree).find(n => n.props.className === 'vq-activity'))
    assert.match(band(), new RegExp(labels[0]))
    assert.doesNotMatch(band(), /待核对/)
    await tick(4100)
    assert.match(band(), new RegExp(labels[1]))
    await tick(4100)
    assert.match(band(), new RegExp(labels[2]))
    await tick(4100)
    assert.equal(reads.length, 3)
    await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
    assert.equal(reads[3].headers['x-valley-refresh'], '1')
    assert.ok(reads.every(request => request.cache === 'no-store'))
    assert.equal(page.calls.filter(call => call.method !== 'GET').length, 0)
  } finally { Date.now = before }
})

test('a due appointment refreshes on the next tick and review rows explain risks before expansion', async () => {
  const before = Date.now
  let at = before()
  Date.now = () => at
  try {
    const first = intervals.length
    const state = structuredClone(PAYLOAD)
    state.window.nowUtc = new Date(at).toISOString()
    state.queue.items[0].scheduledAt = new Date(at + 1400).toISOString()
    const page = await mountList({ respond: () => structuredClone(state) })
    const timer = intervals.slice(first).find(entry => entry.ms === 1000)
    at += 1900
    state.window.nowUtc = new Date(at + 61000).toISOString()
    await page.act(() => timer.fn())
    assert.equal(page.calls.length, 2)
    assert.match(page.text(), /逾期无回执/)
    await page.act(() => clickable(page.tree, '待核对'))
    assert.match(page.text(), /展开任务查看原因/)
    assert.doesNotMatch(page.text(), /排期失败/)
  } finally { Date.now = before }
})

function thinkingPanel() {
  const state = structuredClone(PAYLOAD)
  const model = state.choices.models[0]
  model.efforts = ['off', 'low', 'high', 'max'].map(id => ({ id, name: id }))
  model.defaultEffort = 'high'
  state.choices.defaultModel = model.value
  state.choices.defaultReasoningEffort = 'high'
  state.choices.models[1].efforts = [{ id: 'off', name: 'Off' }]
  state.taskDefaults = { model: '', permission: '', reasoningEffort: '' }
  state.canSaveDefaults = true
  return state
}

function pickThinking(page, name) {
  const button = nodes(page.tree).find(node => node.props?.className === 'vq-effort-option' &&
    textOf(node).includes(name))
  assert.ok(button, 'expected thinking choice ' + name)
  return button
}

test('the model picker follows route capabilities and saves only the model and effort as queue defaults', async () => {
  const state = thinkingPanel()
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/model-default')) {
      const { model, reasoningEffort } = JSON.parse(call.body)
      Object.assign(state.taskDefaults, { model, reasoningEffort })
      return { ok: true, result: { model, reasoningEffort } }
    }
    return structuredClone(state)
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => byAria(component(page, 'vq-dialog'), '工作区').props.onChange({ target: { value: state.workspaces[0].path } }))
  await page.act(() => clickable(page.tree, '执行身份'))
  const select = label => nodes(page.tree).find(n => n.type === 'select' && n.props['aria-label'] === label)
  assert.equal(pickThinking(page, '默认 · 高').props['aria-pressed'], 'true')
  await page.act(() => pickThinking(page, '最高').props.onClick())
  await page.act(() => select('权限').props.onChange({ target: { value: 'workspace-write' } }))
  await page.act(() => clickable(page.tree, '设为队列默认'))
  assert.equal(select('工作区').props.value, state.workspaces[0].path)
  assert.equal(select('权限').props.value, 'workspace-write')
  const saved = () => page.calls.filter(call => call.url.endsWith('/model-default')).map(call => JSON.parse(call.body))
  assert.deepEqual(saved(), [{ model: state.choices.defaultModel, reasoningEffort: 'max', expectedModel: '', expectedReasoningEffort: '' }])
  assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true')
  await page.act(() => select('模型').props.onChange({ target: { value: state.choices.models[1].value } }))
  assert.equal(nodes(page.tree).filter(n => n.props.className === 'vq-effort-option').length, 2)
  assert.equal(pickThinking(page, '模型默认').props['aria-pressed'], 'true')
  await page.act(() => select('模型').props.onChange({ target: { value: state.choices.models[2].value } }))
  assert.match(page.text(), /未提供可调/)
  await page.act(() => clickable(page.tree, '恢复跟随宿主'))
  assert.deepEqual(saved()[1], { model: '', reasoningEffort: '', expectedModel: state.choices.defaultModel, expectedReasoningEffort: 'max' })
  assert.equal(page.calls.filter(call => call.url.endsWith('/enqueue')).length, 0)
})

test('queue defaults verify the model and effort in both the write and a fresh state before clearing selections', async () => {
  const state = thinkingPanel()
  const expected = { model: state.choices.defaultModel, reasoningEffort: 'max' }
  const valid = { ok: true, result: expected }
  let next
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/model-default')) {
      state.taskDefaults = next[1]
      return next[0]
    }
    return structuredClone(state)
  } })
  const click = label => page.act(() => clickable(page.tree, label))
  const model = () => byAria(component(page, 'vq-dialog'), '模型')
  await click('加入任务')
  await click('执行身份')
  const other = { ...expected, model: state.choices.models[1].value }
  const wrongEffort = { ...expected, reasoningEffort: 'off' }
  for (next of [
    [{ ...valid, ok: 'true' }, expected], [{ ok: true }, expected],
    [{ ok: true, result: { ...expected, uncertain: true } }, expected],
    [{ ok: true, result: other }, expected], [{ ok: true, result: wrongEffort }, expected],
    [valid, undefined], [valid, other], [valid, wrongEffort],
  ]) {
    state.taskDefaults = { model: '' }
    await sendSnapshot(page)
    await page.act(() => pickThinking(page, '最高').props.onClick())
    await click('设为队列默认')
    assert.match(page.text(), /保存结果暂时无法确认/)
    assert.doesNotMatch(page.text(), /已保存模型和思考模式/)
    assert.equal(component(page, 'vq-pin').props['data-failed'], 'true')
    assert.equal(model().props.value, expected.model)
    assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true')
  }
  const reset = { ok: true, result: { model: '', reasoningEffort: '' } }
  next = [reset, wrongEffort]
  await click('恢复跟随宿主')
  assert.match(page.text(), /保存结果暂时无法确认/)
  assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true')
  next = [reset, { model: '' }]
  await click('恢复跟随宿主')
  assert.match(page.text(), /已恢复跟随宿主/)
  assert.equal(model().props.value, '')
})

test('an unavailable state after a workspace or defaults write cannot reuse a stale confirmation', async () => {
  for (const workspace of [true, false]) {
    const state = thinkingPanel()
    let finish
    const page = await mount({ respond: call => {
      if (call.method === 'POST') return new Promise(resolve => { finish = resolve })
      if (finish) throw new Error('offline')
      return structuredClone(state)
    } })
    const click = text => page.act(() => clickable(page.tree, text))
    await click('加入任务')
    await click(workspace ? '新建工作区' : '执行身份')
    if (workspace) await setTaskField(page, 'vq-ws-path', state.workspaces[0].path)
    else await page.act(() => pickThinking(page, '最高').props.onClick())
    await click(workspace ? '创建并选用' : '设为队列默认')
    assert.equal(component(page, 'vq-dialog').props['aria-busy'], true)
    assert.equal(taskControl(page, 'vq-task-prompt').props.readOnly, true)
    await page.act(() => finish(workspace ? { ok: true, workspace: state.workspaces[0], reused: true }
      : { ok: true, result: { model: state.choices.defaultModel, reasoningEffort: 'max' } }))
    assert.match(page.text(), workspace ? /未能确认工作区/ : /保存结果暂时无法确认/)
    assert.doesNotMatch(page.text(), /已选用现有工作区|已保存模型和思考模式/)
    if (workspace) assert.equal(taskControl(page, 'vq-ws-path').props.value, state.workspaces[0].path)
    else assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true')
  }
})

test('a browser-only default survives a reload, can be overridden once and never stores a task or permission', async () => {
  const state = thinkingPanel()
  state.canSaveDefaults = false
  const storage = new Map()
  const open = async () => {
    const page = await mount({ storage, respond: () => structuredClone(state) })
    await page.act(() => clickable(page.tree, '加入任务'))
    await page.act(() => clickable(page.tree, '执行身份'))
    return page
  }
  const first = await open()
  await first.act(() => pickThinking(first, '关闭').props.onClick())
  await first.act(() => clickable(first.tree, '设为本机默认'))
  assert.equal(first.calls.filter(call => call.method === 'POST').length, 0)
  const stored = { model: state.choices.defaultModel, reasoningEffort: 'off' }
  assert.deepEqual(JSON.parse(storage.get('vq-model-default-v1')), stored)
  const second = await open()
  assert.equal(pickThinking(second, '关闭').props['aria-pressed'], 'true')
  await second.act(() => pickThinking(second, '最高').props.onClick())
  await second.act(() => nodes(second.tree).find(node => node.props.id === 'vq-task-prompt').props.onChange({ target: { value: 'separate' } }))
  await second.act(() => clickable(second.tree, '排入队列'))
  assert.deepEqual(JSON.parse(second.calls.find(call => call.url.endsWith('/enqueue')).body).tasks[0], {
    prompt: 'separate', model: stored.model, reasoningEffort: 'max',
  })
  assert.deepEqual(JSON.parse(storage.get('vq-model-default-v1')), stored)
  const third = await open()
  await third.act(() => clickable(third.tree, '清除本机默认'))
  assert.equal(JSON.parse(storage.get('vq-model-default-v1')), null)
})

test('the identity editor reads and clears a saved thinking level without moving a task', async () => {
  const state = thinkingPanel()
  Object.assign(state.queue.items[0], { model: state.choices.defaultModel, reasoningEffort: 'max', updatedAt: 'original-v1' })
  const page = await mountList({ respond: retaskHost(state) })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  assert.match(textOf(rowOf(page.tree, '写周报')), /思考模式 最高/)
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '改模型／权限'))
  assert.equal(pickThinking(page, '最高').props['aria-pressed'], 'true')
  await page.act(() => pickThinking(page, '默认 · 高').props.onClick())
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '保存'))
  const call = page.calls.find(entry => entry.url.endsWith('/retask'))
  assert.deepEqual(JSON.parse(call.body), {
    id: 'schedule-1', model: state.choices.defaultModel, permission: 'read-only',
    reasoningEffort: '', expectedUpdatedAt: 'original-v1',
  })
  assert.equal(page.calls.filter(entry => entry.method === 'POST').length, 1)
})

test('a stale workspace keeps its original id through a new state response and refuses the switch', async () => {
  const state = thinkingPanel()
  const page = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? { ok: false, result: { code: 'workspace_changed' } } : structuredClone(state) })
  await page.act(() => clickable(page.tree, '加入任务'))
  const picker = nodes(page.tree).find(n => n.type === 'select' && n.props['aria-label'] === '工作区')
  await page.act(() => picker.props.onChange({ target: { value: state.workspaces[0].path } }))
  state.workspaces[0].id = 'different'
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  const prompt = () => nodes(page.tree).find(node => node.props.id === 'vq-task-prompt')
  await page.act(() => prompt().props.onChange({ target: { value: 'keep the draft' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(JSON.parse(page.calls.find(call => call.url.endsWith('/enqueue')).body).workspaceId, 'ws-1')
  assert.equal(prompt().props.value, 'keep the draft')
  assert.match(page.text(), /重新选择工作区/)
})

test('0.4 picker distinguishes shared paths and sends the chosen workspace id after a reorder', async () => {
  const state = thinkingPanel()
  state.workspaces = [
    { id: 'first', title: '文档', path: '/shared', directories: ['/shared'] },
    { id: 'second', title: '文档', path: '/shared', directories: ['/shared', '/shared-docs'] },
  ]
  const page = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? acceptedTask() : structuredClone(state) })
  await page.act(() => clickable(page.tree, '加入任务'))
  const picker = () => nodes(page.tree).find(n => n.type === 'select' && n.props['aria-label'] === '工作区')
  assert.match(textOf(picker()), /文档 · first.*文档 · second/)
  await page.act(() => picker().props.onChange({ target: { value: 'workspace:second' } }))
  assert.match(page.text(), /2 个目录 · 主目录 .*shared/)
  assert.match(picker().props.title, /shared-docs/)
  state.workspaces.reverse()
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  assert.equal(picker().props.value, 'workspace:second')
  await page.act(() => nodes(page.tree).find(node => node.props.id === 'vq-task-prompt').props.onInput({ target: { value: 'queue me' } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  const body = JSON.parse(page.calls.find(call => call.url.endsWith('/enqueue')).body)
  assert.equal(body.cwd, '/shared')
  assert.equal(body.workspaceId, 'second')
})

test('0.4 shared secondary folders warn once per task and disappear for an unrelated workspace', async () => {
  const state = structuredClone(PAYLOAD)
  state.workspaces = [
    { id: 'a', title: 'Alpha', path: '/a', directories: ['/a', '/models', '/logs'] },
    { id: 'b', title: 'Beta', path: '/b', directories: ['/b', '/models', '/logs'] },
    { id: 'c', title: 'Other', path: '/c', directories: ['/c'] },
  ]
  const task = state.queue.items[0]
  state.queue.items = [
    { ...task, workspaceId: 'a', workspaceTitle: 'Alpha', cwd: '/a' },
    { ...task, id: 'another', title: '【谷价】检查结果', workspaceId: 'b', workspaceTitle: 'Beta', cwd: '/b' },
  ]
  const page = await mountList({ respond: () => state })
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  assert.match(textOf(row()), /还有 1 个任务/)
  assert.match(textOf(row()), /Alpha · \/a/)
  await page.act(() => clickable(page.tree, '加入任务'))
  const modal = () => nodes(page.tree).find(n => n.props.role === 'dialog')
  const pick = value => page.act(() => nodes(modal()).find(n => n.type === 'select' && n.props['aria-label'] === '工作区')
    .props.onChange({ target: { value: 'workspace:' + value } }))
  await pick('a')
  assert.match(textOf(modal()), /还有 2 个任务/)
  await pick('c')
  assert.doesNotMatch(textOf(modal()), /可能同时修改文件/)
})

/* The main timeline and the linked inspector run against the real page. */
const component = (page, className) => nodes(page.tree).find(n => n.props.className === className)
const track = page => component(page, 'vq-track')
const inspect = page => component(page, 'vq-inspect')
const sidebar = page => nodes(page.tree).find(n => n.props.id === 'vq-inspector')
const sendSnapshot = page => page.act(() => byAria(page.tree, '刷新').props.onClick({}))
function timelinePayload() {
  const data = structuredClone(PAYLOAD)
  data.window.nowUtc = '2026-11-19T00:10:00Z'
  data.window.policy.staggerSeconds = 300
  const [live, done] = data.queue.items
  data.queue.items.push(
    { ...done, id: 'schedule-7', title: '执行实例', receipt: { state: 'running' } },
    { ...live, id: 'schedule-8', title: '核对实例', scheduledAt: '2026-11-19T00:05:00Z',
      scheduledAtLocal: '2026-11-19 08:05', status: 'paused', verifyBeforeResume: true, updatedAt: 'v1', canRequeue: true },
    { ...live, id: 'schedule-9', title: '明天实例', scheduledAtLocal: '2026-11-20 00:16:03' })
  return data
}

function followupPayload(state = 'done') {
  const data = structuredClone(PAYLOAD)
  const delivery = data.queue.items[1]
  delivery.sessionId = 'prepared-session'
  delivery.receipt.state = state
  delivery.delivery.deliveredAt = '2026-11-18T23:40:00.000Z'
  data.window.pricingKey = 'policy-1'
  return data
}

test('history schedules a follow-up on the delivered session with its own files and preserves the new-task draft', async t => {
  mockHostPaths(t, file => '/project/' + file.name)
  const data = followupPayload()
  const page = await mountList({ respond: call => call.method === 'POST'
    ? { ok: true, result: { mode: 'valley', id: 'later', scheduledAtLocal: '2026-11-19 12:00' } } : data })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', '原有草稿')
  await page.act(() => clickable(page.tree, '取消'))
  await page.act(() => clickable(page.tree, '历史'))
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
  const dialog = () => component(page, 'vq-dialog')
  assert.match(textOf(dialog()), /追加任务.*目标会话 xyz.*追加到 跑测试.*谷价追加.*立即追加/)
  assert.doesNotMatch(textOf(dialog()), /新建工作区|跟随宿主|准备新的会话/)
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '')
  await page.act(() => clickable(dialog(), '排入队列'))
  assert.equal(taskControl(page, 'vq-task-prompt').props['aria-invalid'], 'true')
  await setTaskField(page, 'vq-task-name', '复查')
  await setTaskField(page, 'vq-task-prompt', '接着复查结果')
  await selectFiles(page, '报告.txt')
  await page.act(() => clickable(dialog(), '排入队列'))
  const posts = page.calls.filter(call => call.method === 'POST')
  assert.equal(posts.length, 1)
  assert.ok(posts[0].url.endsWith('/followup'))
  const { requestId, prompt, ...body } = JSON.parse(posts[0].body)
  assert.match(requestId, /^[a-zA-Z0-9_-]{12,96}$/)
  assert.match(prompt, /接着复查结果.*任务附件.*报告\.txt/s)
  assert.deepEqual(body, { id: 'schedule-2', sessionId: 'session-xyz', mode: 'valley',
    title: '复查', expectedPricing: 'policy-1', deliveredAt: data.queue.items[1].delivery.deliveredAt })
  assert.match(page.text(), /已安排在.*12:00.*追加任务/)
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '原有草稿')
  assert.deepEqual(attachmentNames(page), [])
})

test('the timeline inspector queues an immediate follow-up once without an identity or workspace override', async () => {
  const data = followupPayload('running')
  data.window.currentValley.capacityRemaining = 0
  const page = await mount({ respond: call => call.method === 'POST'
    ? { ok: true, result: { mode: 'now', accepted: true } } : data })
  await page.act(() => clickable(track(page), '跑测试'))
  await page.act(() => clickable(inspect(page), '追加任务'))
  assert.match(textOf(component(page, 'vq-dialog')), /当前谷价时段已满/)
  await page.act(() => clickable(page.tree, '立即追加'))
  assert.doesNotMatch(textOf(component(page, 'vq-dialog')), /当前谷价时段已满|剩余容量/)
  assert.equal(taskControl(page, 'vq-task-name'), undefined)
  assert.match(page.text(), /可能产生峰价费用/)
  await setTaskField(page, 'vq-task-prompt', '继续')
  await page.act(() => {
    clickable(page.tree, '立即发送')
    clickable(page.tree, '立即发送')
  })
  const posts = page.calls.filter(call => call.method === 'POST')
  assert.equal(posts.length, 1)
  const { requestId, ...body } = JSON.parse(posts[0].body)
  assert.deepEqual(body, { id: 'schedule-2', sessionId: 'session-xyz', mode: 'now',
    prompt: '继续', deliveredAt: data.queue.items[1].delivery.deliveredAt })
  assert.match(page.text(), /原会话已接收追加任务/)
})

test('malformed immediate and scheduled follow-up receipts lock the draft until the user checks it', async () => {
  const data = followupPayload()
  data.window.nowUtc = '2026-11-19T00:10:00.000Z'
  const booking = {
    mode: 'valley', id: 'new-id', scheduledAt: '2026-11-19T04:00:00.000Z',
    scheduledAtLocal: '2026-11-19 12:00:00 (Asia/Shanghai)',
  }
  for (const mode of ['now', 'valley']) {
    const valid = mode === 'now' ? { mode, accepted: true } : booking
    let reply
    const page = await mountList({ respond: call => call.method === 'POST' ? reply : data })
    const click = text => page.act(() => clickable(component(page, 'vq-dialog'), text))
    await page.act(() => clickable(page.tree, '历史'))
    await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
    if (mode === 'now') await click('立即追加')
    await setTaskField(page, 'vq-task-prompt', '等我核对')
    const send = () => click(mode === 'now' ? '立即发送' : '排入队列')
    const posts = () => page.calls.filter(call => call.method === 'POST')
    const invalid = mode === 'now'
      ? [{ mode, accepted: 'false' }, { mode, accepted: 1 }, { mode, accepted: false }]
      : [{ ...booking, id: '  ' }, { ...booking, id: 'schedule-2' }, { ...booking, id: 'schedule-1' },
        { ...booking, scheduledAt: '2026-11-19T00:00:00.000Z', scheduledAtLocal: '2026-11-19 08:00' },
        { ...booking, accepted: false },
        { mode, id: 'new-id', scheduledAtLocal: '2026-02-30 12:30' },
        { mode, id: 'new-id', scheduledAtLocal: '2026-11-19 12:00oops' },
        { ...booking, scheduledAtLocal: '2026-11-19 12:01' },
        { ...booking, scheduledAtLocal: '2026-11-19 12:00 (Europe/Paris)' }]
    for (reply of [{ ok: 'true', result: valid }, { ok: true, result: { ...valid, code: 'unknown' } },
      ...invalid.map(result => ({ ok: true, result }))]) {
      const before = posts().length
      await send()
      assert.match(page.text(), /未能确认提交结果/)
      assert.doesNotMatch(page.text(), /原会话已接收追加任务|已安排在.*向原会话追加任务/)
      const prompt = taskControl(page, 'vq-task-prompt').props
      assert.equal(prompt.value, '等我核对')
      assert.equal(prompt.readOnly, true)
      assert.equal(prompt['data-failed'], 'true')
      await send()
      assert.equal(posts().length, before + 1)
      await click('已核对，未提交')
    }
    reply = { ok: true, result: valid }
    await send()
    assert.match(page.text(), mode === 'now' ? /原会话已接收追加任务/ : /已安排在.*12:00.*向原会话追加任务/)
    assert.equal(new Set(posts().map(call => call.body)).size, 1)
  }
})

test('follow-ups require a live delivery and stop on a changed session or an uncertain send', async () => {
  const data = followupPayload('notFound')
  const page = await mountList({ respond: call => call.method === 'POST'
    ? { ok: false, result: { code: 'followup_uncertain' } } : structuredClone(data) })
  assert.doesNotMatch(textOf(rowOf(page.tree, '写周报')), /追加任务/)
  await page.act(() => clickable(page.tree, '历史'))
  assert.doesNotMatch(textOf(rowOf(page.tree, '跑测试')), /追加任务/)
  data.queue.items[1].receipt = { state: 'pending', sharedCost: true }
  await sendSnapshot(page)
  assert.match(textOf(rowOf(page.tree, '跑测试')), /共享账单/)
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
  await setTaskField(page, 'vq-task-prompt', '后续')
  data.queue.items[1].delivery.targetSessionId = 'different'
  await sendSnapshot(page)
  assert.match(page.text(), /原投递记录已变化/)
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
  await page.act(() => clickable(component(page, 'vq-dialog'), '取消'))
  await page.act(() => clickable(page.tree, '放弃修改'))
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
  await setTaskField(page, 'vq-task-prompt', '新消息')
  await page.act(() => clickable(page.tree, '立即追加'))
  await page.act(() => clickable(page.tree, '立即发送'))
  assert.match(page.text(), /未能确认提交结果/)
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '新消息')
  await page.act(() => clickable(page.tree, '立即发送'))
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 1)
})

test('off-peak follow-ups keep text editing but cannot change the original session identity', async () => {
  const data = followupPayload()
  Object.assign(data.queue.items[0], { followup: true, sessionId: 'session-xyz', editTitle: '二次检查' })
  const page = await mountList({ respond: () => data })
  const row = () => rowOf(page.tree, '二次检查')
  await page.act(() => clickable(row(), '详情'))
  assert.match(textOf(row()), /↪ 二次检查.*追加到 xyz.*编辑任务/)
  assert.doesNotMatch(textOf(row()), /改模型／权限|追加任务/)
})

// Reuse keyed nodes across host reads, with synthetic positions in rendered
// order. The motion tests observe animation requests rather than elapsed time.
function motionPanel() {
  const events = []
  const element = target => ({
    dataset: {},
    animate(frames, { id }) { events.push([id, target]); return {} },
    toggleAttribute() {},
  })
  let keyed = new Map()
  return {
    events,
    panel(tree) {
      const entries = nodes(tree)
      const rows = entries.filter(n => n.props.className === 'vq-line' || n.props.className === 'vq-now' ||
        (n.props['data-id'] && n.props.className?.startsWith('vq-trow')))
      const next = new Map()
      rows.forEach(({ props }, index) => {
        const id = props['data-id']
        const name = id || 'now'
        const row = keyed.get(name) ?? {
          ...element(name),
          classList: { contains: value => props.className === value },
        }
        row.querySelector = selector => {
          if (selector === '.vq-sweep' && !nodes(props.children).some(n => n.props.className === 'vq-sweep')) return null
          return selector.startsWith('.vq-node') && props.className !== 'vq-line' ? null : element(name)
        }
        row.dataset = { id, kind: props['data-kind'] }
        row.offsetTop = index * 60
        next.set(name, row)
      })
      keyed = next
      const balance = entries.find(n => n.props.className === 'vq-balance')
      const value = nodes(balance).find(n => n.type === 'strong')
      const amount = value && textOf(value).replace(/\s/g, '')
      const digits = Array.from(amount?.replace(/\D/g, '') || '', (textContent, i) => ({ ...element(i), textContent }))
      const scene = { dataset: { scene: tree.props['data-palette'] }, querySelector: element }
      const money = { textContent: amount, querySelector: () => digits[0], querySelectorAll: () => digits }
      return {
        ...element('panel'), getClientRects: () => [{}], querySelectorAll: () => [...next.values()],
        querySelector: selector => selector.includes('balance') ? money : scene,
      }
    },
  }
}

test('motion follows added and retimed tasks, the clock and confirmed running state exactly once', async () => {
  const data = timelinePayload()
  const { panel, events } = motionPanel()
  const page = await mount({ panel, respond: () => structuredClone(data) })
  assert.deepEqual(events, [])
  const added = { ...data.queue.items[0], id: 'new', scheduledAtLocal: '2026-11-19 08:20' }
  data.queue.items.push(added)
  await sendSnapshot(page)
  assert.deepEqual(events.filter(([name]) => name === 'vq-add'), [['vq-add', 'new']])
  assert.ok(events.some(([name, id]) => name === 'vq-move' && id === 'schedule-1'))
  events.length = 0
  added.scheduledAtLocal = '2026-11-19 12:20'
  await sendSnapshot(page)
  assert.ok(events.some(([name, id]) => name === 'vq-move' && id === 'new'))
  assert.deepEqual(events.filter(([name]) => name === 'vq-highlight'), [['vq-highlight', 'new']])
  events.length = 0
  data.window.nowLocal = '2026-11-19 12:11'
  data.window.nowUtc = '2026-11-19T04:11:00Z'
  const first = data.queue.items[0]
  first.status = 'ended'
  first.delivery = { deliveredAtLocal: '2026-11-19 12:10' }
  first.receipt = { state: 'pending' }
  await sendSnapshot(page)
  assert.ok(events.some(([name, id]) => name === 'vq-move' && id === 'now'))
  assert.equal(events.some(([name]) => name === 'vq-running' || name === 'vq-ping'), false)
  events.length = 0
  first.receipt.state = 'running'
  await sendSnapshot(page)
  assert.deepEqual(events.splice(0), [['vq-running', first.id], ['vq-sweep', first.id], ['vq-ping', first.id]])
  await sendSnapshot(page)
  await page.act(() => clickable(page.tree, '任务列表'))
  await page.act(() => clickable(page.tree, '时间线'))
  assert.deepEqual(events, [])
})

test('list edges sweep once on a confirmed start and stay still on expansion, refresh or reduced motion', async () => {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[1]
  item.receipt = { state: 'pending' }
  const { panel, events } = motionPanel()
  const page = await mountList({ panel, respond: () => structuredClone(data) })
  assert.deepEqual(events, [])
  item.receipt.state = 'running'
  await sendSnapshot(page)
  const sweep = component(page, 'vq-sweep')
  assert.equal(sweep.props['aria-hidden'], true)
  assert.deepEqual(events.splice(0), [['vq-running', item.id], ['vq-sweep', item.id]])
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '详情'))
  await sendSnapshot(page)
  assert.deepEqual(events, [])
  window.matchMedia = () => ({ matches: true })
  data.queue.items[0].executionActive = true
  await sendSnapshot(page)
  assert.match(textOf(rowOf(page.tree, '写周报')), /执行中/)
  assert.deepEqual(events, [])
})

test('valley opening and comparable budget digits animate only on a visible change', async () => {
  const data = timelinePayload()
  data.window.insideValley = false
  const { panel, events } = motionPanel()
  const storage = new Map([['vq-currency', 'usd']])
  const page = await mount({ panel, storage, respond: () => structuredClone(data) })
  data.window.insideValley = true
  data.queue.summary.budget.remainingUsd = 2.03
  await sendSnapshot(page)
  assert.deepEqual(events.splice(0).map(([name, id]) => name === 'vq-balance' ? id : name),
    [2, 'vq-glow', 'vq-waves', 'vq-reflection'])
  await sendSnapshot(page)
  data.window.nowLocal = '2026-11-20 00:01'
  data.queue.summary.budget.remainingUsd = 10
  await sendSnapshot(page)
  assert.equal(events.some(([name]) => name === 'vq-balance' || name === 'vq-glow'), false)
  events.length = 0
  document.visibilityState = 'hidden'
  data.window.insideValley = false
  data.queue.summary.budget.remainingUsd = 9
  await sendSnapshot(page)
  document.visibilityState = 'visible'
  window.matchMedia = () => ({ matches: true })
  data.window.insideValley = true
  data.queue.summary.budget.remainingUsd = 8
  data.queue.items.push({ ...data.queue.items[0], id: 'quiet' })
  await sendSnapshot(page)
  assert.deepEqual(events, [])
  assert.ok(nodes(track(page)).some(n => n.props['data-id'] === 'quiet'))
})

test('timeline navigation moves the measured underline and only enters the inspector once per opening', async () => {
  const events = []
  const animate = (frames, { id, duration }) => {
    events.push([id, duration, frames[0]])
    return { cancel() {} }
  }
  const pane = { animate, getClientRects: () => [{}], dataset: {} }
  const side = { animate, querySelector: () => ({ animate }) }
  const queue = { closest: () => pane, querySelector: () => side, querySelectorAll: () => [{ animate }] }
  const style = {}
  const line = {
    animate, style, closest: () => pane,
    getBoundingClientRect: () => ({ left: 12 + parseFloat(style.left), width: parseFloat(style.width) || 0 }),
  }
  const page = await mount({ respond: () => timelinePayload(), panel(tree) {
    const entries = nodes(tree)
    const bar = entries.find(n => n.props.className === 'vq-views')
    if (!bar) return null
    const timeline = entries.find(n => n.props.className === 'vq-layout')
    const shell = timeline || entries.find(n => n.props.className === 'vq-card vq-queue')
    shell.props.ref.current = queue
    const marker = entries.find(n => n.props.className === 'vq-view-line')
    marker.props.ref.current = line
    line.parentElement = {
      getBoundingClientRect: () => ({ left: 12 }),
      querySelector: () => ({ getBoundingClientRect: () => timeline ? { left: 101, width: 49 } : { left: 12, width: 70 } }),
      querySelectorAll: () => [],
    }
    window.ResizeObserver = class { observe() {} disconnect() {} }
    return null
  } })
  const choose = label => page.act(() => clickable(page.tree, label))
  const list = () => events.splice(0).map(([id, duration]) => [id, duration])
  assert.deepEqual(style, { left: '89px', width: '49px' })
  assert.deepEqual(list(), [])
  await choose('核对实例')
  assert.deepEqual(list(), [['vq-inspect', 220], ['vq-reason', 130]])
  await choose('写周报')
  assert.deepEqual(list(), [['vq-inspect-content', 120]])
  await sendSnapshot(page)
  assert.deepEqual(list(), [])
  await choose('任务列表')
  assert.deepEqual(style, { left: '0px', width: '70px' })
  assert.deepEqual(events.find(([id]) => id === 'vq-view-line')[2], { translate: '89px 0', scale: '0.7 1' })
  assert.deepEqual(list(), [['vq-view', 120], ['vq-view-line', 180]])
  pane.dataset.motion = 'simple'
  await choose('时间线')
  await choose('核对实例')
  assert.deepEqual(list(), [['vq-view', 80], ['vq-inspect-content', 80]])
  window.matchMedia = () => ({ matches: true })
  await choose('写周报')
  await choose('任务列表')
  assert.deepEqual(list(), [])
  assert.deepEqual(style, { left: '0px', width: '70px' })
})

test('timeline is the fresh default, orders local days and keeps running sessions out of the done group', async () => {
  const page = await mount({ respond: () => timelinePayload() })
  assert.equal(page.tree.props['data-theme'], 'dark')
  assert.equal(page.tree.props['data-palette'], 'island')
  const views = () => nodes(page.tree).find(node => node.props.className === 'vq-views')
  assert.equal(textOf(views()), '任务列表 时间线')
  assert.match(textOf(track(page)), /07:40 执行实例.*08:05 核对实例.*现在 08:10.*12:10 写周报.*明天 00:16:03 明天实例/)
  assert.doesNotMatch(textOf(track(page)), /跑测试|12:00|试排位置/)
  assert.equal(sidebar(page), undefined)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  await page.act(() => clickable(track(page), '打开会话'))
  assert.deepEqual(page.opened, ['session-xyz'])
  await page.act(() => clickable(page.tree, '任务列表'))
  assert.equal(page.storage.get('vq-view'), 'list')
  assert.equal(textOf(views()), '任务列表 时间线')
  assert.match(textOf(rowOf(page.tree, '执行实例')), /执行中/)
  assert.match(page.text(), /历史 2.*已结束的会话 1/)
  assert.doesNotMatch(page.text(), /跑测试/)
  await page.act(() => clickable(page.tree, '时间线'))
  assert.equal(page.storage.get('vq-view'), 'timeline')
  await page.act(() => clickable(page.tree, '历史'))
  assert.match(page.text(), /跑测试/)
  assert.doesNotMatch(page.text(), /写周报/)
  await page.act(() => clickable(page.tree, '时间线'))
  await page.act(() => clickable(page.tree, '待核对'))
  assert.match(page.text(), /核对实例/)
  assert.doesNotMatch(page.text(), /写周报|执行实例/)
  await page.act(() => clickable(rowOf(page.tree, '核对实例'), '查看原因'))
  assert.ok(inspect(page))
  assert.ok(track(page))
})

test('timeline dates get their own line without losing the separator or seconds', async () => {
  const page = await mount({ respond: () => timelinePayload() })
  const times = nodes(track(page)).filter(node => node.type === 'time')
  const nextDay = times.find(node => node.props.title === '明天 00:16:03')
  assert.ok(nextDay)
  assert.equal(textOf(nodes(nextDay).find(node => node.type === 'span')).trim(), '明天')
  assert.equal(flat(nextDay).filter(v => typeof v === 'string').join(''), '明天 00:16:03')
  const today = times.find(node => textOf(node) === '12:10')
  assert.ok(today)
  assert.ok(!nodes(today).some(node => node.type === 'span'))
})

test('an empty timeline keeps the next estimate in the add dialog without creating a task row', async () => {
  const queue = { ...PAYLOAD.queue, activeCount: 0, items: [] }
  const page = await mount({ respond: () => ({ ...PAYLOAD, queue }) })
  assert.match(textOf(track(page)), /队列空着/)
  assert.equal(nodes(track(page)).some(n => n.type === 'time'), false)
  assert.equal(sidebar(page), undefined)
  await page.act(() => clickable(track(page), '加入第一个任务'))
  assert.match(textOf(component(page, 'vq-plan')), /今天 12:00.*¥8\.64/)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('an archived-only timeline points to archived tasks and still distinguishes a search with no hits', async () => {
  const data = structuredClone(PAYLOAD)
  data.queue.items.shift()
  const page = await mountList({ respond: () => structuredClone(data) })
  for (const label of ['历史', '多选', '全选可选项', '归档', '确认归档', '时间线']) {
    await page.act(() => clickable(page.tree, label))
  }
  assert.match(textOf(track(page)), /历史记录已归档/)
  assert.doesNotMatch(textOf(track(page)), /加入第一个任务|跑测试/)
  await searchTasks(page, '跑测试')
  assert.match(textOf(track(page)), /没有匹配的任务/)
  await page.act(() => clickable(track(page), '清除搜索'))
  assert.match(textOf(track(page)), /历史记录已归档/)
  await page.act(() => clickable(page.tree, '已归档'))
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('the inspector opens from a review and returns to the timeline in both locales', async () => {
  for (const [locale, review, reason, back] of [
    ['zh-CN', '查看原因', /未收到投递回执/, '返回时间线'],
    ['en-US', 'Review', /No delivery receipt/, 'Back to timeline'],
  ]) {
    const page = await mount({ locale, respond: () => timelinePayload() })
    const timeline = textOf(track(page))
    assert.equal(sidebar(page), undefined)
    assert.doesNotMatch(page.text(), /排期预览|试排|Slot preview|Trial slot|Refresh preview/i)
    await page.act(() => clickable(track(page), review))
    assert.match(textOf(sidebar(page)), reason)
    await page.act(() => clickable(inspect(page), back))
    assert.equal(sidebar(page), undefined)
    assert.equal(textOf(track(page)), timeline)
    assert.equal(page.calls.some(c => c.method === 'POST'), false)
  }
})

test('reselecting the active timeline preserves the inspected task and the task remains toggleable', async () => {
  const page = await mount()
  const select = () => page.act(() => clickable(track(page), '写周报'))
  await select()
  await page.act(() => clickable(component(page, 'vq-views'), '时间线'))
  assert.match(textOf(inspect(page)), /整理本周进展/)
  await select()
  assert.equal(sidebar(page), undefined)
})

test('selecting a task twice or pressing Escape closes its details', async () => {
  const page = await mount()
  const select = () => page.act(() => clickable(track(page), '写周报'))
  await select()
  assert.match(textOf(inspect(page)), /整理本周进展/)
  await select()
  assert.equal(sidebar(page), undefined)
  await select()
  await page.act(() => inspect(page).props.onKeyDown({ key: 'Escape' }))
  assert.equal(sidebar(page), undefined)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('timeline details stay inert until exit finishes or a motion setting cancels it', async () => {
  const effects = []
  const animate = (frames, options) => {
    const animation = { ...options, frames, cancel() {} }
    effects.push(animation)
    return animation
  }
  const pane = { animate, getClientRects: () => [{}] }
  const side = { animate, querySelector: () => null }
  const queue = { closest: () => pane, querySelector: () => side }
  const page = await mount({ panel(tree) {
    const layout = nodes(tree).find(n => n.props.className === 'vq-layout')
    if (layout) layout.props.ref.current = queue
    return null
  } })
  for (const end of ['onfinish', 'oncancel']) {
    await page.act(() => clickable(track(page), '写周报'))
    assert.equal(sidebar(page).props['aria-hidden'], undefined)
    await page.act(() => inspect(page).props.onKeyDown({ key: 'Escape' }))
    const exit = effects.at(-1)
    assert.equal(exit.id, 'vq-inspect-exit')
    assert.equal(exit.duration, 160)
    assert.equal(side.inert, true)
    assert.equal(sidebar(page).props['aria-hidden'], true)
    assert.match(textOf(inspect(page)), /整理本周进展/)
    await page.act(() => exit[end]())
    assert.equal(sidebar(page), undefined)
  }
})

test('one diagnostic summary opens per task and Escape closes only the active disclosure', async () => {
  const page = await mount({ respond: () => timelinePayload() })
  const escape = container => page.act(() => container.props.onKeyDown({ key: 'Escape' }))
  for (const name of ['写周报', '核对实例', '执行实例']) {
    await page.act(() => clickable(track(page), name))
    await page.act(() => clickable(inspect(page), '诊断摘要'))
    assert.equal(nodes(inspect(page)).filter(n => n.props.className === 'vq-diagnostic').length, 1)
    assert.equal(nodes(inspect(page)).filter(n => n.type === 'textarea').length, 1)
    await escape(inspect(page))
    assert.ok(inspect(page))
    assert.equal(component(page, 'vq-diagnostic'), undefined)
    await escape(inspect(page))
    assert.equal(inspect(page), undefined)
  }
  await page.act(() => clickable(page.tree, '任务列表'))
  const row = () => rowOf(page.tree, '写周报')
  await page.act(() => clickable(row(), '详情'))
  const trigger = nodes(row()).find(n => n.type === 'button' && textOf(n) === '诊断摘要')
  const restored = []
  await page.act(() => trigger.props.onClick({ currentTarget: {
    focus() { restored.push('focus') },
    scrollIntoView(options) { restored.push(options.block) },
  } }))
  assert.ok(component(page, 'vq-diagnostic'))
  await escape(row())
  assert.equal(component(page, 'vq-diagnostic'), undefined)
  assert.deepEqual(restored, ['focus', 'nearest'])
  assert.match(row().props.className, /is-open/)
  const currentTarget = { querySelector: selector => selector === '.vq-task' ? { focus() { restored.push('title') } } : null }
  for (const detail of [{ nativeEvent: { isComposing: true } }, { keyCode: 229 }, { defaultPrevented: true },
    { target: { closest: () => ({}) } }]) {
    await page.act(() => row().props.onKeyDown({ key: 'Escape', currentTarget, ...detail }))
    assert.match(row().props.className, /is-open/)
  }
  await page.act(() => row().props.onKeyDown({ key: 'Escape', currentTarget }))
  assert.doesNotMatch(row().props.className, /is-open/)
  assert.deepEqual(restored, ['focus', 'nearest', 'title'])
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('Escape respects the native picker, then returns to the identity button without leaving the task', async () => {
  const page = await mount()
  await page.act(() => clickable(track(page), '写周报'))
  let focused = 0
  const trigger = { isConnected: true, focus() { focused++ } }
  document.body = {}
  document.activeElement = document.body
  const edit = () => page.act(() => component(page, 'vq-btn vq-btn--ghost vq-retask-toggle').props.onClick({ currentTarget: trigger }))
  const escape = details => page.act(() => inspect(page).props.onKeyDown({ key: 'Escape', ...details }))
  await edit()
  await escape({ target: { closest: selector => selector.includes('option') } })
  await escape({ isComposing: true })
  assert.ok(component(page, 'vq-retask'))
  assert.equal(focused, 0)
  await escape()
  assert.equal(component(page, 'vq-retask'), undefined)
  assert.equal(focused, 1)
  assert.ok(inspect(page))
  await edit()
  document.activeElement = { type: 'search' }
  await page.act(() => clickable(component(page, 'vq-retask'), '取消'))
  assert.equal(focused, 1, 'a different focused field is left alone')
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('the task tab strip has a single tab stop and follows the visible tab order', async () => {
  const page = await mountList()
  const strip = () => component(page, 'vq-tabs')
  const tabs = () => nodes(strip()).filter(n => n.props.role === 'tab')
  const current = () => tabs().findIndex(n => n.props['aria-selected'] === 'true')
  let focused = 0
  const key = async (value, expected, options = {}) => {
    const buttons = tabs().map((tab, index) => ({
      focus() { focused = index },
      click: () => tab.props.onClick(),
    }))
    let handled = false
    await page.act(() => strip().props.onKeyDown({
      key: value, target: buttons[current()], currentTarget: { querySelectorAll: () => buttons },
      preventDefault() { handled = true }, ...options,
    }))
    assert.equal(handled, !options.altKey && !options.isComposing)
    assert.equal(focused, expected)
    assert.equal(current(), expected)
    assert.deepEqual(tabs().map(n => n.props.tabIndex), buttons.map((_, i) => i === expected ? 0 : -1))
  }
  await key('ArrowLeft', 2)
  await key('ArrowRight', 0)
  await key('ArrowRight', 1)
  await key('Home', 0)
  await key('End', 2)
  await key('ArrowLeft', 2, { altKey: true })
  await key('ArrowRight', 2, { isComposing: true })
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('switching currency preserves the selected task and updates its individual estimate', async () => {
  const page = await mount()
  await page.act(() => clickable(track(page), '写周报'))
  assert.match(textOf(inspect(page)), /预估花费 ≈ ¥8\.64/)
  await page.act(() => clickable(page.tree, '切换为 USD'))
  assert.match(textOf(inspect(page)), /写周报.*预估花费 ≈ \$1\.20/)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('a refresh keeps a selected task until it leaves the timeline', async () => {
  const data = timelinePayload()
  const page = await mount({ respond: () => structuredClone(data) })
  await page.act(() => clickable(track(page), '执行实例'))
  data.window.nowLocal = '2026-11-19 08:10:25'
  await sendSnapshot(page)
  assert.match(textOf(inspect(page)), /执行实例/)
  data.queue.items.find(item => item.id === 'schedule-7').receipt.state = 'done'
  await sendSnapshot(page)
  assert.equal(sidebar(page), undefined)
  assert.doesNotMatch(textOf(track(page)), /执行实例|12:00|试排/)
  assert.match(textOf(track(page)), /写周报/)
  assert.equal(page.calls.some(c => c.url.endsWith('/preview')), false)
})

test('inspector requires a fresh explicit check, clears it on selection or version change and writes once', async () => {
  const data = timelinePayload()
  const page = await mount({ respond: c => c.url.endsWith('/reschedule')
    ? { ok: true, result: { id: 'schedule-8', from: '2026-11-19T00:05:00Z',
      to: '2026-11-19T04:05:00Z', toLocal: '2026-11-19 12:05' } } : structuredClone(data) })
  const check = () => nodes(inspect(page)).find(n => n.props.type === 'checkbox')
  const approval = () => nodes(inspect(page)).find(n => n.type === 'button' && textOf(n) === '核对并重排')
  const verify = () => page.act(() => check().props.onChange({ target: { checked: true } }))
  await page.act(() => clickable(track(page), '查看原因'))
  assert.equal(check().props.checked, false)
  assert.equal(approval().props.disabled, true)
  assert.equal(approval().props.onClick, undefined)
  await verify()
  assert.equal(approval().props.disabled, false)
  await page.act(() => clickable(track(page), '执行实例'))
  assert.match(textOf(inspect(page)), /执行中/)
  assert.equal(check(), undefined)
  await page.act(() => clickable(track(page), '查看原因'))
  assert.equal(check().props.checked, false)
  await verify()
  data.queue.items.find(i => i.id === 'schedule-8').updatedAt = 'v2'
  await sendSnapshot(page)
  assert.equal(check().props.checked, false)
  assert.equal(approval().props.disabled, true)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  await verify()
  const button = approval()
  await page.act(() => { button.props.onClick(); button.props.onClick() })
  const writes = page.calls.filter(c => c.method === 'POST')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].url, '/api/valley-queue/reschedule')
  assert.deepEqual(JSON.parse(writes[0].body), {
    id: 'schedule-8', expectedUpdatedAt: 'v2', action: 'requeue', confirmedUndelivered: true,
  })
})

test('without host eligibility or a record version there is no requeue control', async () => {
  const data = timelinePayload()
  const item = data.queue.items.find(i => i.id === 'schedule-8')
  for (const patch of [{ canRequeue: false }, { canRequeue: true, updatedAt: null }, { updatedAt: 'v2', delivery: {} }]) {
    Object.assign(item, patch)
    const page = await mount({ respond: () => data })
    await page.act(() => clickable(track(page), '查看原因'))
    assert.ok(inspect(page))
    assert.doesNotMatch(textOf(inspect(page)), /核对并重排|我已核对/)
    assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  }
})

test('a single enqueue needs matching counts, the original input number, a task ID and consistent clocks', async () => {
  const task = acceptedTask().result.scheduled[0]
  for (const invalid of [
    { scheduled: [{}], scheduledCount: 0 }, { scheduled: undefined }, { scheduledCount: '1' },
    { scheduled: [task, task] }, { unscheduledCount: 1 }, { unscheduled: [{ taskNumber: 1 }] }, { shortfall: 1 },
    { scheduled: [{ ...task, id: ' ' }] }, { scheduled: [{ ...task, taskNumber: 2 }] },
    { scheduled: [{ ...task, scheduledAt: '2026-02-30T04:00:00Z' }] },
    { scheduled: [{ ...task, scheduledAtLocal: '2026-11-19 12:00:03 (Asia/Shanghai)' }] },
    { code: 'schedule_failed' },
  ]) {
    const valid = acceptedTask()
    const page = await mount({ respond: call => !call.url.endsWith('/enqueue') ? structuredClone(PAYLOAD)
      : { ok: true, result: { ...valid.result, ...invalid } } })
    await page.act(() => clickable(page.tree, '加入任务'))
    await setTaskField(page, 'vq-task-name', '核对单')
    await setTaskField(page, 'vq-task-prompt', '保留原始输入')
    await page.act(() => clickable(page.tree, '排入队列'))
    assert.match(page.text(), /可能已排入/, JSON.stringify(invalid))
    assert.equal(taskControl(page, 'vq-task-name').props.value, '核对单')
    assert.equal(taskControl(page, 'vq-task-prompt').props.value, '保留原始输入')
    assert.equal(nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '排入队列').props.disabled, true)
    assert.deepEqual(page.calls.map(c => c.method), ['GET', 'POST', 'GET'])
    page.close()
  }
})

test('uncertain enqueue outcomes preserve the draft and block button and keyboard resubmission', async () => {
  for (const outcome of ['unconfirmed', 'offline', 'incomplete', 'rollback']) {
    const page = await mount({ respond: call => {
      if (!call.url.endsWith('/enqueue')) return structuredClone(PAYLOAD)
      if (outcome === 'offline') throw new Error('connection closed after write')
      if (outcome === 'incomplete') return { ok: true, result: {} }
      if (outcome === 'rollback') return { ok: false, result: { code: 'schedule_failed', rollbackFailed: ['one'] } }
      return { ok: false, result: { code: 'create_unconfirmed', uncertain: true } }
    } })
    const prompt = () => nodes(page.tree).find(node => node.props.id === 'vq-task-prompt')
    const key = () => prompt().props.onKeyDown({ key: 'Enter', ctrlKey: true, preventDefault() {} })
    await page.act(() => clickable(page.tree, '加入任务'))
    await page.act(() => prompt().props.onInput({ target: { value: 'keep this draft' } }))
    await page.act(() => { key(); key() })
    assert.match(page.text(), /可能已排入/)
    assert.equal(prompt().props.value, 'keep this draft')
    const submit = nodes(page.tree).find(node => node.type === 'button' && textOf(node) === '排入队列')
    assert.equal(submit?.props.disabled, true)
    await page.act(key)
    assert.equal(page.calls.filter(call => call.url.endsWith('/enqueue')).length, 1)
    const overlay = nodes(page.tree).find(node => node.props.className === 'vq-overlay')
    await page.act(() => overlay.props.onKeyDown({ key: 'Escape', stopPropagation() {} }))
    await page.act(() => clickable(page.tree, '加入任务'))
    assert.equal(prompt().props.value, 'keep this draft')
  }
})

function enqueuePayload(call) {
  const { requestId, ...body } = JSON.parse(call.body)
  assert.match(requestId, /^[a-zA-Z0-9_-]{12,96}$/)
  return body
}

test('an unfinished workspace blocks the main action and both keyboard shortcuts', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'new workspace only')
  await page.act(() => clickable(page.tree, '新建工作区'))
  await setTaskField(page, 'vq-ws-path', 'O:\\projects\\test')
  const submit = () => nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '排入队列')
  assert.match(page.text(), /请先创建并选用工作区/)
  assert.equal(submit().props.disabled, true)
  await page.act(() => submit().props.onClick())
  await page.act(() => taskControl(page, 'vq-task-name').props.onKeyDown({ key: 'Enter' }))
  await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
  await page.act(() => clickable(component(page, 'vq-ws-new'), '取消'))
  assert.equal(submit().props.disabled, false)
})

test('an in-flight enqueue locks the composition, identity and workspace, then recovers from refusal', async () => {
  let finish
  const page = await mount({ respond: call => call.url.endsWith('/enqueue')
    ? new Promise(resolve => { finish = resolve }) : PAYLOAD })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'submit once')
  await page.act(() => clickable(page.tree, '执行身份'))
  await page.act(() => clickable(page.tree, '排入队列'))
  const dialog = () => component(page, 'vq-dialog')
  assert.equal(dialog().props['aria-busy'], true)
  for (const id of ['vq-task-name', 'vq-task-prompt']) assert.equal(taskControl(page, id).props.readOnly, true)
  assert.match(textOf(dialog()), /正在加入/)
  const fields = nodes(dialog()).filter(n => n.type === 'select')
  assert.ok(fields.length >= 3 && fields.every(n => n.props.disabled))
  await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  assert.equal(page.calls.filter(call => call.url.endsWith('/enqueue')).length, 1)
  await page.act(() => finish({ ok: false, result: { code: 'queue_full' } }))
  assert.equal(taskControl(page, 'vq-task-prompt').props.readOnly, false)
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'submit once')
})

test('Escape and backdrop clicks protect unsaved edits and follow-ups', async () => {
  const data = followupPayload()
  const page = await mountList({ respond: () => structuredClone(data) })
  const row = () => rowOf(page.tree, '写周报')
  const overlay = () => component(page, 'vq-overlay')
  await page.act(() => clickable(row(), '详情'))
  await page.act(() => clickable(row(), '编辑任务'))
  await setTaskField(page, 'vq-task-prompt', 'editing')
  await page.act(() => overlay().props.onKeyDown({ key: 'Escape' }))
  await page.act(() => clickable(page.tree, '继续编辑'))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'editing')
  await page.act(() => clickable(component(page, 'vq-dialog'), '取消'))
  await page.act(() => clickable(page.tree, '放弃修改'))
  await page.act(() => clickable(page.tree, '历史'))
  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
  await setTaskField(page, 'vq-task-prompt', 'follow up')
  await page.act(() => overlay().props.onMouseDown({ target: overlay(), currentTarget: overlay() }))
  assert.match(page.text(), /有尚未保存的修改/)
  await page.act(() => overlay().props.onKeyDown({ key: 'Escape' }))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'follow up')
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('discarding a copied task locks workspace actions without losing the draft', async () => {
  const page = await mountList()
  const click = label => page.act(() => clickable(page.tree, label))
  const escape = () => page.act(() => component(page, 'vq-overlay').props.onKeyDown({ key: 'Escape' }))
  const workspace = () => component(page, 'vq-ws-new')
  const controls = () => nodes(workspace()).filter(node => node.type === 'button')
  const name = () => byAria(workspace(), '名称')
  const writes = () => page.calls.filter(call => call.method === 'POST')
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '复制任务'))
  await setTaskField(page, 'vq-task-prompt', '保留草稿')
  await click('新建工作区')
  await setTaskField(page, 'vq-ws-path', '/project')
  await page.act(() => name().props.onChange({ target: { value: '示例' } }))
  await escape()
  assert.match(page.text(), /放弃修改/)
  assert.deepEqual(controls().map(textOf), ['浏览…', '取消新建', '创建并选用'])
  assert.ok(controls().every(button => button.props.disabled))
  // Exercise the handlers directly, even when the native button is disabled.
  for (const button of controls()) await page.act(() => button.props.onClick())
  await page.act(() => taskControl(page, 'vq-task-name').props.onKeyDown({ key: 'Enter' }))
  await page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
  assert.deepEqual(writes(), [])
  await click('继续编辑')
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '保留草稿')
  assert.equal(taskControl(page, 'vq-ws-path').props.value, '/project')
  assert.equal(name().props.value, '示例')
  assert.equal(controls().length, 3)
  assert.ok(controls().every(button => !button.props.disabled))
  await escape()
  await click('放弃修改')
  assert.equal(component(page, 'vq-dialog'), undefined)
  assert.deepEqual(writes(), [])
})

test('a lost response keeps its review lock and exact request ID across panel visits', async () => {
  for (const followup of [false, true]) {
    const data = followupPayload()
    let attempts = 0
    const page = await mountList({ respond: call => {
      if (call.method !== 'POST') return structuredClone(data)
      if (++attempts === 1) throw new Error('response dropped')
      return followup ? { ok: true, result: { mode: 'now', accepted: true } } : acceptedTask()
    } })
    const open = async () => {
      if (!followup) return page.act(() => clickable(page.tree, '加入任务'))
      await page.act(() => clickable(page.tree, '历史'))
      await page.act(() => clickable(rowOf(page.tree, '跑测试'), '追加任务'))
    }
    await open()
    if (followup) await page.act(() => clickable(page.tree, '立即追加'))
    await setTaskField(page, 'vq-task-prompt', 'only once')
    const send = () => page.act(() => taskControl(page, 'vq-task-prompt').props.onKeyDown({ key: 'Enter', ctrlKey: true }))
    await send()
    await page.act(() => component(page, 'vq-overlay').props.onKeyDown({ key: 'Escape' }))
    await page.reopen()
    await open()
    assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'only once')
    assert.equal(taskControl(page, 'vq-task-prompt').props.readOnly, true)
    await send()
    assert.equal(attempts, 1)
    await page.act(() => clickable(page.tree, '已核对，未提交'))
    await send()
    const writes = page.calls.filter(call => call.method === 'POST')
    assert.equal(writes.length, 2)
    assert.equal(writes[0].body, writes[1].body)
  }
})

test('duplicate is editable and inherits task files and workspace without replacing the independent draft', async t => {
  mockHostPaths(t, file => 'D:\\files\\' + file.name)
  const payload = structuredClone(PAYLOAD)
  const item = payload.queue.items[0]
  Object.assign(item, {
    cwd: payload.workspaces[0].path, workspaceId: 'ws-1', reasoningEffort: 'high',
    prompt: '整理本周进展\n\n任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）\n@"D:\\files\\报告.txt"',
  })
  const page = await mountList({ respond: call => call.url.endsWith('/enqueue')
    ? acceptedTask() : payload })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'independent draft')
  await page.act(() => clickable(page.tree, '取消'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '复制任务'))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, '整理本周进展')
  assert.equal(taskControl(page, 'vq-task-name').props.value, '写周报')
  assert.deepEqual(attachmentNames(page), ['报告.txt'])
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
  await setTaskField(page, 'vq-task-name', '补充')
  await page.act(() => clickable(page.tree, '排入队列'))
  const sent = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.deepEqual(enqueuePayload(sent), {
    tasks: [{ title: '补充', prompt: item.prompt, model: item.model, permission: item.permission, reasoningEffort: 'high' }],
    cwd: item.cwd, workspaceId: 'ws-1',
  })
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'independent draft')
  assert.deepEqual(attachmentNames(page), [])
})

test('duplicate of a missing workspace will never silently target the default folder', async () => {
  const payload = structuredClone(PAYLOAD)
  Object.assign(payload.queue.items[0], { workspaceMissing: true, cwd: null })
  const page = await mountList({ respond: () => payload })
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '复制任务'))
  assert.match(page.text(), /工作区已变更/)
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
  await page.act(() => nodes(page.tree).find(n => n.type === 'select' && n.props['aria-label'] === '工作区')
    .props.onChange({ target: { value: payload.workspaces[0].path } }))
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(enqueuePayload(page.calls.find(call => call.url.endsWith('/enqueue'))).workspaceId, 'ws-1')
})

test('file checks detect missing, unreadable and moved files and revalidate just before submission', async t => {
  mockHostPaths(t, file => 'D:\\资料\\' + file.name)
  let unavailable = false
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/check-files')) {
      const { paths } = JSON.parse(call.body)
      assert.doesNotMatch(call.body, /private contents/)
      return { ok: true, results: paths.map(name => name.endsWith('缺失.pdf') ? 'missing' :
        unavailable || name.endsWith('拒绝.txt') ? 'unreadable' : 'ok') }
    }
    if (call.url.endsWith('/enqueue')) return acceptedTask()
    return { ...PAYLOAD, canCheckFiles: true }
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'read')
  await selectFiles(page, '缺失.pdf', '拒绝.txt')
  assert.match(page.text(), /文件不存在或已移动/)
  assert.match(page.text(), /无法读取文件/)
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
  await page.act(() => clickable(page.tree, '重新选择附件 缺失.pdf'))
  await selectFiles(page, '新文件.pdf')
  assert.deepEqual(attachmentNames(page), ['新文件.pdf', '拒绝.txt'])
  await page.act(() => clickable(page.tree, '移除附件 拒绝.txt'))
  unavailable = true
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
  assert.match(page.text(), /无法读取文件/)
  unavailable = false
  await page.act(() => clickable(page.tree, '重新检查'))
  await page.act(() => clickable(page.tree, '排入队列'))
  const submitted = page.calls.find(call => call.url.endsWith('/enqueue'))
  assert.match(submitted.body, /新文件\.pdf/)
  assert.doesNotMatch(submitted.body, /拒绝|缺失|private contents/)
})

test('an unavailable recheck cannot erase a confirmed missing file or carry errors over to a replacement', async t => {
  mockHostPaths(t, file => 'D:\\资料\\' + file.name)
  let response = { ok: true, results: ['missing'] }
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/check-files')) return response
    if (call.url.endsWith('/enqueue')) return acceptedTask()
    return { ...PAYLOAD, canCheckFiles: true }
  } })
  await page.act(() => clickable(page.tree, '加入任务'))
  await setTaskField(page, 'vq-task-prompt', 'read')
  await selectFiles(page, '缺失.pdf')
  assert.match(page.text(), /文件不存在或已移动/)
  response = { ok: false }
  await page.act(() => clickable(page.tree, '重新检查'))
  assert.match(page.text(), /暂时无法检查文件/)
  assert.match(page.text(), /文件不存在或已移动/)
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.equal(page.calls.some(call => call.url.endsWith('/enqueue')), false)
  await page.act(() => clickable(page.tree, '重新选择附件 缺失.pdf'))
  await selectFiles(page, '新文件.pdf')
  assert.doesNotMatch(page.text(), /文件不存在或已移动/)
  response = { ok: true, results: ['ok'] }
  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.calls.find(call => call.url.endsWith('/enqueue')).body, /新文件\.pdf/)
})

test('task search reveals folded history, matches content and workspaces, and follows both views', async () => {
  const data = structuredClone(PAYLOAD)
  data.queue.items[0].workspaceTitle = 'Project Delta'
  const page = await mount({ respond: () => structuredClone(data) })
  const search = value => page.act(() => byAria(page.tree, '搜索任务').props.onChange({ target: { value } }))
  await search('  全部测试 ')
  assert.match(textOf(track(page)), /跑测试/)
  assert.doesNotMatch(textOf(track(page)), /写周报/)
  await page.act(() => clickable(page.tree, '任务列表'))
  assert.ok(rowOf(page.tree, '跑测试'))
  await search('delta')
  assert.ok(rowOf(page.tree, '写周报'))
  await search('WORK')
  assert.ok(rowOf(page.tree, '写周报'))
  await search('跑测试')
  assert.ok(rowOf(page.tree, '跑测试'))
  await page.act(() => clickable(page.tree, '未执行'))
  assert.match(page.text(), /没有匹配的任务/)
  assert.ok(component(page, 'vq-empty-art'))
  await page.act(() => clickable(page.tree, '清除搜索'))
  assert.ok(rowOf(page.tree, '写周报'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
  assert.doesNotMatch(JSON.stringify([...page.storage]), /delta|全部测试/i)
})

const searchTasks = (page, value) => page.act(() =>
  byAria(page.tree, '搜索任务').props.onChange({ target: { value } }))

test('composing a search leaves results intact until commit and labels hidden matches without exposing text', async () => {
  const page = await mountList({ respond: () => structuredClone(PAYLOAD) })
  const input = () => byAria(page.tree, '搜索任务').props
  await page.act(() => input().onCompositionStart())
  await page.act(() => input().onChange({ target: { value: 'jinzhan' }, nativeEvent: { isComposing: true } }))
  assert.equal(input().value, 'jinzhan')
  assert.ok(rowOf(page.tree, '写周报'))
  assert.equal(component(page, 'vq-match-source'), undefined)
  let stopped = false
  input().onKeyDown({ key: 'Enter', stopPropagation() { stopped = true } })
  assert.equal(stopped, true)
  await page.act(() => input().onCompositionEnd({ target: { value: '进展' } }))
  assert.equal(input().value, '进展')
  assert.match(textOf(component(page, 'vq-match-source')), /匹配 · 正文/)
  assert.doesNotMatch(textOf(rowOf(page.tree, '写周报')), /整理本周进展/)
  assert.doesNotMatch(page.text(), /跑测试/)
  await searchTasks(page, '写周报')
  assert.equal(component(page, 'vq-match-source'), undefined)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('returning from a list review restores the search and active tab by button or Escape', async () => {
  const page = await mountList({ respond: () => timelinePayload() })
  const tabs = () => component(page, 'vq-tabs')
  await page.act(() => clickable(tabs(), '未执行'))
  await searchTasks(page, '实例')
  for (const key of ['button', 'Escape']) {
    await page.act(() => clickable(rowOf(page.tree, '核对'), '查看原因'))
    assert.match(textOf(inspect(page)), /返回列表/)
    await page.act(() => key === 'button'
      ? clickable(inspect(page), '返回列表')
      : inspect(page).props.onKeyDown({ key }))
    assert.equal(inspect(page), undefined)
    assert.equal(byAria(page.tree, '搜索任务').props.value, '实例')
    assert.match(textOf(nodes(tabs()).find(n => n.props['aria-selected'] === 'true')), /未执行/)
    assert.ok(rowOf(page.tree, '核对'))
    assert.doesNotMatch(page.text(), /写周报|执行\s*实例/)
  }
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('task search keyboard navigation follows displayed titles without activating tasks or intercepting editors', async () => {
  const page = await mount()
  for (const view of ['vq-layout', 'vq-card vq-queue']) {
    if (view !== 'vq-layout') await page.act(() => clickable(page.tree, '任务列表'))
    const keyDown = component(page, view).props.onKeyDown
    let focused
    const entry = selector => ({ matches: value => value.includes(selector), focus() { focused = this } })
    const input = entry('.vq-find input')
    const field = entry('textarea')
    const task = () => entry(view === 'vq-layout' ? '.vq-line-title' : '.vq-task')
    const tasks = [task(), task()]
    const currentTarget = { querySelector: selector => selector === '.vq-find input' ? input : tasks[0], querySelectorAll: () => tasks }
    const press = (target, key, expected, modifiers = {}) => {
      focused = null
      let prevented = false, stopped = false
      keyDown({ key, target, currentTarget, preventDefault() { prevented = true }, stopPropagation() { stopped = true }, ...modifiers })
      assert.equal(focused, expected)
      assert.equal(prevented, Boolean(expected))
      assert.equal(stopped, Boolean(expected))
    }
    for (const modifier of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 },
      { defaultPrevented: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
      press(input, 'Enter', null, modifier)
      press(tasks[0], 'ArrowDown', null, modifier)
    }
    press(field, 'ArrowUp', null)
    press(input, 'ArrowUp', null)
    press(input, 'Enter', tasks[0])
    press(input, 'ArrowDown', tasks[0])
    press(tasks[0], 'Enter', null)
    press(tasks[0], 'ArrowDown', tasks[1])
    press(tasks[1], 'ArrowDown', null)
    press(tasks[1], 'ArrowUp', tasks[0])
    press(tasks[0], 'ArrowUp', input)
    tasks.length = 0
    press(input, 'Enter', null)
    assert.equal(page.calls.some(call => call.method === 'POST'), false)
  }
})

test('equivalent search terms keep selection and details until the scope changes', async () => {
  const data = historySnapshot()
  data.queue.items[1].workspaceTitle = 'Project Delta'
  const page = await mountList({ respond: () => structuredClone(data) })
  await page.act(() => clickable(page.tree, '历史'))
  await searchTasks(page, 'project delta')
  await page.act(() => clickable(page.tree, '多选'))
  await page.act(() => clickable(page.tree, '全选可选项'))
  const title = () => nodes(rowOf(page.tree, '跑测试')).find(n => n.props.className === 'vq-task')
  await page.act(() => title().props.onClick())
  await searchTasks(page, '  Delta   PROJECT   delta ')
  assert.equal(byAria(page.tree, '搜索任务').props.value, '  Delta   PROJECT   delta ')
  assert.equal(title().props['aria-expanded'], true)
  assert.equal(byAria(page.tree, '选择记录 · 跑测试').props.checked, true)
  await searchTasks(page, '跑测试')
  assert.equal(title().props['aria-expanded'], false)
  assert.equal(component(page, 'vq-select-record'), undefined)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('task search requires every keyword on one task across its fields and identifiers', async () => {
  const data = structuredClone(PAYLOAD)
  Object.assign(data.queue.items[0], { id: 'schedule-123456', workspaceTitle: 'Project Delta' })
  const page = await mount({ respond: () => structuredClone(data) })
  await searchTasks(page, '  写周报   进展  DELTA Work DeepSeek/DeepSeek-Reasoner  SCHEDULE-123456 ')
  assert.match(textOf(track(page)), /写周报/)
  assert.doesNotMatch(textOf(track(page)), /跑测试/)
  await searchTasks(page, 'delta 全部测试')
  const empty = component(page, 'vq-empty')
  assert.match(textOf(empty), /没有匹配的任务/)
  await page.act(() => clickable(empty, '清除搜索'))
  assert.equal(byAria(page.tree, '搜索任务').props.value, '')
  assert.match(textOf(track(page)), /写周报/)
  await page.act(() => clickable(page.tree, '任务列表'))
  await searchTasks(page, '#3456')
  assert.match(textOf(rowOf(page.tree, '写周报')), /#3456/)
  assert.doesNotMatch(page.text(), /跑测试/)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('task search marks literal title matches in both views without interpreting HTML', async () => {
  const data = structuredClone(PAYLOAD)
  const title = '检查 <img> 和 A+B 的输出'
  data.queue.items[0].title = '【谷价】' + title
  const page = await mount({ respond: () => structuredClone(data) })
  await searchTasks(page, 'a+b <IMG> 进展')
  const checkTitle = node => {
    assert.equal(flat(node).filter(entry => typeof entry === 'string').join(''), title)
    assert.deepEqual(nodes(node).filter(n => n.type === 'mark').map(textOf), ['<img>', 'A+B'])
    assert.equal(nodes(node).some(n => n.type === 'img' || n.props.dangerouslySetInnerHTML), false)
  }
  checkTitle(nodes(component(page, 'vq-line-title')).find(n => n.type === 'strong'))
  await page.act(() => clickable(page.tree, '任务列表'))
  checkTitle(component(page, 'vq-tname'))
  await searchTasks(page, '')
  assert.equal(nodes(component(page, 'vq-tname')).some(n => n.type === 'mark'), false)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('task search merges overlapping marks without shifting Unicode title boundaries', async () => {
  const data = structuredClone(PAYLOAD)
  data.queue.items[0].title = 'İstanbul 🌙 ababa'
  const page = await mountList({ respond: () => data })
  await searchTasks(page, '🌙 aba STAN')
  const title = component(page, 'vq-tname')
  assert.deepEqual(nodes(title).filter(n => n.type === 'mark').map(textOf), ['stan', '🌙', 'ababa'])
  assert.equal(flat(title).filter(item => typeof item === 'string').join(''), data.queue.items[0].title)
})

test('task search respects the archive and clearing an empty result stays in that tab', async () => {
  const page = await mountList({ respond: () => historySnapshot() })
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  await click('全选可选项')
  await click('归档')
  await click('确认归档')
  await click('全部')
  await searchTasks(page, '跑测试 全部测试')
  assert.match(textOf(component(page, 'vq-empty')), /没有匹配的任务/)
  await click('已归档')
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.doesNotMatch(page.text(), /failed/)
  await searchTasks(page, '写周报')
  const empty = component(page, 'vq-empty')
  assert.match(textOf(empty), /没有匹配的任务/)
  await page.act(() => clickable(empty, '清除搜索'))
  assert.equal(byAria(page.tree, '搜索任务').props.value, '')
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.ok(rowOf(page.tree, 'failed'))
  assert.doesNotMatch(page.text(), /写周报/)
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

function historySnapshot() {
  const data = structuredClone(PAYLOAD)
  const item = data.queue.items[1]
  item.delivery.deliveredAt = '2026-11-18T23:40:00Z'
  item.updatedAt = 'v1'
  for (const state of ['failed', 'running', 'waiting', 'pending', 'unknown']) {
    data.queue.items.push({
      ...item, id: state, title: state, receipt: { state }, delivery: { ...item.delivery, targetSessionId: state },
    })
  }
  return data
}

test('reselecting the active list preserves its history filter, selection and expanded task', async () => {
  const page = await mountList({ respond: () => historySnapshot() })
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  await click('全选可选项')
  await click('任务列表')
  assert.doesNotMatch(page.text(), /写周报/)
  assert.match(page.text(), /已选 2 项/)
  for (const name of ['跑测试', 'failed']) {
    assert.equal(byAria(page.tree, '选择记录 · ' + name).props.checked, true)
  }
  const oldRow = () => rowOf(page.tree, '跑测试')
  await page.act(() => nodes(oldRow()).find(n => n.props.className === 'vq-task').props.onClick())
  assert.match(oldRow().props.className, /is-open/)
  await page.act(() => oldRow().props.onKeyDown({ key: 'Escape' }))
  assert.doesNotMatch(oldRow().props.className, /is-open/)
  assert.match(page.text(), /已选 2 项/)
  await click('时间线')
  await click('任务列表')
  const task = () => nodes(rowOf(page.tree, '写周报')).find(n => n.props.className === 'vq-task')
  await page.act(() => task().props.onClick())
  await click('任务列表')
  assert.equal(task().props['aria-expanded'], true)
  assert.equal(page.calls.some(c => c.method === 'POST'), false)
})

test('reselecting the history tab preserves selected and expanded records', async () => {
  const page = await mountList({ respond: () => historySnapshot() })
  const history = () => page.act(() => clickable(component(page, 'vq-tabs'), '历史'))
  await history()
  await page.act(() => clickable(page.tree, '多选'))
  await page.act(() => clickable(page.tree, '全选可选项'))
  const task = () => nodes(rowOf(page.tree, '跑测试')).find(n => n.props.className === 'vq-task')
  await page.act(() => task().props.onClick())
  await history()
  assert.equal(task().props['aria-expanded'], true)
  assert.match(page.text(), /已选 2 项/)
  for (const name of ['跑测试', 'failed']) {
    assert.equal(byAria(page.tree, '选择记录 · ' + name).props.checked, true)
  }
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('history archive is local, reversible and never conceals running or unverified sessions', async () => {
  const data = historySnapshot()
  const storage = new Map()
  const page = await mountList({ storage, respond: () => structuredClone(data) })
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  for (const name of ['running', 'waiting', 'pending', 'unknown']) {
    assert.equal(byAria(page.tree, '选择记录 · ' + name).props.disabled, true)
  }
  await click('全选可选项')
  assert.match(page.text(), /已选 2 项/)
  await click('归档')
  assert.match(page.text(), /花费统计不变/)
  assert.equal(storage.has('vq-history-archive-v1'), false)
  await click('确认归档')
  assert.doesNotMatch(page.text(), /跑测试/)
  assert.match(page.text(), /已归档 2/)
  assert.doesNotMatch(storage.get('vq-history-archive-v1'), /session-xyz|跑测试|全部测试/)
  await page.reopen()
  await click('已归档')
  assert.ok(rowOf(page.tree, '跑测试'))
  data.queue.items[1].receipt.state = 'running'
  await sendSnapshot(page)
  assert.doesNotMatch(page.text(), /跑测试/)
  await click('全部')
  assert.ok(rowOf(page.tree, '跑测试'))
  await click('已归档')
  await click('多选')
  await click('全选可选项')
  await click('恢复')
  await click('确认恢复')
  assert.ok(rowOf(page.tree, 'failed'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('bulk history deletion requires a fresh selection and reports partial removal without sending cancellation ids', async () => {
  const data = historySnapshot()
  const page = await mountList({ respond: call => {
    if (call.url.endsWith('/cancel')) {
      data.queue.items.splice(1, 1)
      return { ok: true, result: {
        deleted: ['schedule-2'], skipped: [{ id: 'failed', reason: 'history_changed' }], discarded: [],
      } }
    }
    return structuredClone(data)
  } })
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  await click('全选可选项')
  await click('删除记录')
  assert.match(page.text(), /永久删除 2 条历史记录/)
  data.queue.items[1].updatedAt = 'v2'
  await sendSnapshot(page)
  assert.doesNotMatch(page.text(), /确认删除/)
  assert.match(page.text(), /请重新选择/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 0)
  await click('全选可选项')
  await click('删除记录')
  await click('确认删除')
  const writes = page.calls.filter(c => c.method === 'POST')
  assert.equal(writes.length, 1)
  const body = JSON.parse(writes[0].body)
  assert.deepEqual(Object.keys(body), ['history'])
  assert.deepEqual(body.history.map(entry => entry.id), ['schedule-2', 'failed'])
  assert.equal(body.history[0].updatedAt, 'v2')
  assert.match(page.text(), /已完成 1 · 已跳过 1/)
  assert.ok(rowOf(page.tree, 'failed'))
  assert.doesNotMatch(page.text(), /跑测试/)
  const details = await expandBatch(page)
  assert.equal(details.length, 2)
  const deleted = details.find(n => n.props['data-status'] === 'done')
  const skipped = details.find(n => n.props['data-status'] === 'skipped')
  assert.match(textOf(deleted), /跑测试/)
  assert.equal(withClass(deleted, 'vq-locate'), undefined)
  assert.match(textOf(skipped), /failed/)
  assert.match(textOf(skipped), /变化|变更/)
  assert.doesNotMatch(textOf(details), /history_changed|session-xyz|跑全部测试/)
  assert.equal(page.calls.filter(c => c.method === 'POST').length, 1)
})

test('history jumps and bulk replies restore a visible tab without taking focus from search', async () => {
  const position = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom }) })
  let focused = 0
  const tab = { focus() { focused++ } }
  const elements = {
    '.vq-viewbar': position(500, 630),
    '.vq-queue-head': {
      ...position(640, 730),
      querySelector: selector => selector.includes('aria-selected') ? tab : null,
    },
    '.vq-tbody .vq-trow': position(805, 950),
  }
  const pane = { ...position(60, 500), scrollTop: 0, querySelector: selector => elements[selector] }
  const data = historySnapshot()
  const page = await mount({
    panel: () => pane,
    respond: call => call.url.endsWith('/cancel') ? { ok: false, result: {
      deleted: [], skipped: ['schedule-2', 'failed'].map(id => ({ id, reason: 'history_changed' })), discarded: [],
    } } : structuredClone(data),
  })
  window.innerHeight = 720
  document.body = {}
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  assert.equal(focused, 1)
  assert.equal(pane.scrollTop, 580, 'the header and first result must fit in the visible host pane')
  for (const active of [document.body, { closest: () => null }]) {
    await click('多选')
    await click('全选可选项')
    const remove = nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '删除记录')
    await page.act(() => remove.props.onClick({ currentTarget: { isConnected: true } }))
    document.activeElement = active
    await click('确认删除')
    assert.equal(focused, 2)
  }
})

test('history archive reports blocked local storage without moving the selected rows', async () => {
  const page = await mountList()
  window.localStorage.setItem = () => { throw new Error('storage disabled') }
  for (const label of ['历史', '多选', '全选可选项', '归档', '确认归档']) {
    await page.act(() => clickable(page.tree, label))
  }
  assert.match(page.text(), /无法保存本机归档/)
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.equal(page.calls.some(call => call.method === 'POST'), false)
})

test('task dialog returns focus before the inert exit and releases it on motion cancellation', async () => {
  const effects = []
  const animate = (frames, { id, duration }) => {
    const animation = { id, duration, frames, cancel() {} }
    effects.push(animation)
    return animation
  }
  const panel = { animate, getClientRects: () => [{}], dataset: {} }
  const dialog = { animate, getBoundingClientRect: () => ({ left: 30, top: 50, width: 400, height: 500 }) }
  const veil = { animate, closest: () => panel, firstElementChild: dialog }
  const page = await mount({ panel(tree) {
    const overlay = nodes(tree).find(n => n.props.className === 'vq-overlay')
    if (overlay) overlay.props.ref.current = veil
    return panel
  } })
  const focus = []
  const trigger = {
    focus(options) { focus.push(options) },
    getBoundingClientRect: () => ({ left: 600, top: 0, width: 100, height: 30 }),
  }
  const open = () => page.act(() => {
    const button = nodes(page.tree).find(n => n.type === 'button' && textOf(n) === '加入任务')
    button.props.onClick({ currentTarget: trigger })
  })
  const escape = () => page.act(() => component(page, 'vq-overlay').props.onKeyDown({ key: 'Escape' }))
  await open()
  assert.deepEqual(effects.map(a => [a.id, a.duration]), [['vq-dialog-veil', 220], ['vq-dialog-pop', 220]])
  assert.match(effects[1].frames[0].translate, /^[\d.]+px -[\d.]+px$/, 'the entry starts towards the upper-right trigger')
  effects[0].onfinish()
  await setTaskField(page, 'vq-task-prompt', 'preserve draft')
  await escape()
  assert.deepEqual(focus, [{ preventScroll: true }])
  assert.equal(veil.inert, true)
  assert.equal(component(page, 'vq-overlay').props.onKeyDown, undefined)
  assert.equal(effects[2].duration, 160)
  await page.act(() => effects[2].oncancel())
  assert.equal(component(page, 'vq-overlay'), undefined)
  effects.length = 0
  panel.dataset.motion = 'simple'
  await open()
  assert.equal(taskControl(page, 'vq-task-prompt').props.value, 'preserve draft')
  assert.deepEqual(effects.map(a => [a.id, a.duration]), [['vq-dialog-veil', 80]])
  await escape()
  assert.equal(component(page, 'vq-overlay'), undefined)
  effects.length = 0
  window.matchMedia = () => ({ matches: true })
  await open()
  await escape()
  assert.deepEqual(effects, [])
  assert.equal(component(page, 'vq-overlay'), undefined)
})

const withClass = (tree, name) => nodes(tree).find(n => n.props.className?.split(/\s+/).includes(name))

async function archiveLocalHistory(page, name) {
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  if (name) await page.act(() => byAria(page.tree, '选择记录 · ' + name).props.onChange())
  else await click('全选可选项')
  await click('归档')
  await click('确认归档')
  assert.equal(textOf(withClass(page.tree, 'vq-undo')), '撤销')
}

test('archive undo restores only the latest local batch and a normal restore offers no undo', async () => {
  const page = await mountList({ respond: () => historySnapshot() })
  const key = 'vq-history-archive-v1'
  assert.equal(component(page, 'vq-undo'), undefined)
  await archiveLocalHistory(page, '跑测试')
  const first = page.storage.get(key)
  await archiveLocalHistory(page, 'failed')
  assert.equal(JSON.parse(page.storage.get(key)).length, 2)
  await page.act(() => clickable(component(page, 'vq-undo'), '撤销'))
  assert.equal(page.storage.get(key), first)
  assert.ok(rowOf(page.tree, 'failed'))
  assert.doesNotMatch(page.text(), /跑测试/)
  assert.equal(component(page, 'vq-undo'), undefined)
  for (const label of ['已归档', '多选', '全选可选项', '恢复', '确认恢复']) {
    await page.act(() => clickable(page.tree, label))
  }
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.equal(component(page, 'vq-undo'), undefined)
  assert.ok(page.calls.every(call => call.method === 'GET'))
  page.close()
})

test('archive undo expires at eight seconds even if a click was already queued', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const page = await mountList({ respond: () => historySnapshot() })
  await archiveLocalHistory(page)
  const saved = page.storage.get('vq-history-archive-v1')
  const timer = intervals.findLast(entry => entry.ms === 1000)
  const seconds = () => Number(withClass(page.tree, 'vq-undo-seconds').props['data-seconds'])
  assert.ok(withClass(page.tree, 'vq-undo-clock'))
  assert.equal(seconds(), 8)
  now += 4000
  await page.act(timer.fn)
  assert.equal(seconds(), 4)
  now += 3999
  await page.act(timer.fn)
  assert.equal(seconds(), 1)
  const undo = component(page, 'vq-undo')
  assert.ok(undo && !undo.props.disabled)
  now++
  await page.act(timer.fn)
  assert.equal(component(page, 'vq-undo'), undefined)
  await page.act(() => undo.props.onClick())
  assert.equal(page.storage.get('vq-history-archive-v1'), saved)
  assert.ok(page.calls.every(call => call.method === 'GET'))
  page.close()
})

async function mountArchiveWindow(options = {}) {
  let onStorage
  const page = await mountList({
    ...options,
    respond: () => historySnapshot(),
    beforeMount() {
      window.addEventListener = (type, listener) => { if (type === 'storage') onStorage = listener }
    },
  })
  const key = 'vq-history-archive-v1'
  const notify = newValue => page.act(() => onStorage({ key, newValue, storageArea: window.localStorage }))
  const keys = new Map(historySnapshot().queue.items.filter(item => item.delivery)
    .map(item => [item.id, JSON.stringify([item.id, item.delivery.deliveredAt])]))
  const entry = id => keys.get(id)
  // A second window can update storage before the event reaches this window.
  const peer = (...ids) => page.storage.set(key, JSON.stringify(ids.map(entry)))
  return { page, key, notify, peer, entry }
}

test('a peer restoring one member of a local batch invalidates its undo and pending delete, even after a delayed event', async () => {
  const { page, key, notify } = await mountArchiveWindow()
  await archiveLocalHistory(page)
  const original = page.storage.get(key)
  const entries = JSON.parse(original)
  for (const label of ['已归档', '多选', '全选可选项', '删除记录']) {
    await page.act(() => clickable(page.tree, label))
  }
  assert.match(page.text(), /确认删除/)
  page.storage.set(key, JSON.stringify([...entries].reverse()))
  await notify('[]')
  assert.ok(component(page, 'vq-undo'))
  assert.match(page.text(), /已选 2 项/)
  assert.match(page.text(), /确认删除/)
  const updated = JSON.stringify(entries.filter(entry => JSON.parse(entry)[0] === 'failed'))
  page.storage.set(key, updated)
  await notify(original)
  assert.ok(rowOf(page.tree, 'failed'))
  assert.doesNotMatch(page.text(), /跑测试|确认删除|已选 2 项/)
  assert.equal(component(page, 'vq-select-record'), undefined)
  assert.match(page.text(), /归档记录已变化|请重新核对|请重新选择/)
  assert.equal(component(page, 'vq-undo'), undefined)
  assert.equal(page.storage.get(key), updated)
  assert.ok(page.calls.every(call => call.method === 'GET'))
  page.close()
})

test('archive undo merges independent peer changes, including writes received before the storage event', async () => {
  for (const notifyFirst of [true, false]) {
    const { page, key, notify, peer, entry } = await mountArchiveWindow()
    await archiveLocalHistory(page, '跑测试')
    peer('schedule-2', 'failed')
    if (notifyFirst) await notify(page.storage.get(key))
    await page.act(() => clickable(withClass(page.tree, 'vq-undo'), '撤销'))
    assert.deepEqual(JSON.parse(page.storage.get(key)), [entry('failed')])
    assert.ok(rowOf(page.tree, '跑测试'))
    assert.doesNotMatch(textOf(component(page, 'vq-tbody')), /failed/)

    await archiveLocalHistory(page, '跑测试')
    peer('schedule-2')
    if (notifyFirst) await notify(page.storage.get(key))
    await page.act(() => clickable(withClass(page.tree, 'vq-undo'), '撤销'))
    assert.deepEqual(JSON.parse(page.storage.get(key)), [])
    assert.ok(rowOf(page.tree, 'failed'))
    assert.ok(page.calls.every(call => call.method === 'GET'))
    page.close()
  }
})

test('waiting for the archive lock rechecks both the latest storage and the active confirmation', async () => {
  const { page, key, peer, entry } = await mountArchiveWindow()
  const pending = []
  window.navigator = { locks: {
    request: (_, write) => new Promise(resolve => pending.push(() => resolve(write()))),
  } }
  const click = label => page.act(() => clickable(page.tree, label))
  const queueArchive = async () => {
    await click('历史')
    await click('多选')
    await page.act(() => byAria(page.tree, '选择记录 · 跑测试').props.onChange())
    await click('归档')
    await click('确认归档')
    assert.equal(pending.length, 1)
  }
  await queueArchive()
  await page.act(() => clickable(component(page, 'vq-tabs'), '全部'))
  await page.act(pending.shift())
  assert.equal(page.storage.has(key), false, 'switching tabs withdrew the waiting confirmation')
  await queueArchive()
  peer('failed')
  await page.act(pending.shift())
  assert.deepEqual(new Set(JSON.parse(page.storage.get(key))), new Set([entry('failed'), entry('schedule-2')]))
  assert.ok(page.calls.every(call => call.method === 'GET'))
  page.close()
})

test('history selection and confirmation survive unrelated archive changes but stop on a conflict before submit', async () => {
  const { page, key, notify, peer } = await mountArchiveWindow()
  const click = label => page.act(() => clickable(page.tree, label))
  await click('历史')
  await click('多选')
  await page.act(() => byAria(page.tree, '选择记录 · 跑测试').props.onChange())
  await click('删除记录')
  peer('failed')
  await notify(page.storage.get(key))
  assert.equal(byAria(page.tree, '选择记录 · 跑测试').props.checked, true)
  assert.match(page.text(), /确认删除/)
  peer()
  await notify(page.storage.get(key))
  assert.equal(byAria(page.tree, '选择记录 · failed').props.checked, false)
  assert.match(page.text(), /已选 1 项/)
  // The selected task has just moved, but the event is still in flight.
  peer('schedule-2')
  const changed = page.storage.get(key)
  await click('确认删除')
  assert.equal(page.storage.get(key), changed)
  assert.doesNotMatch(page.text(), /确认删除/)
  assert.match(page.text(), /归档记录已变化|请重新核对|请重新选择/)
  assert.ok(page.calls.every(call => call.method === 'GET'))
})

test('archive undo is withdrawn when a record in the batch changes revision', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const data = historySnapshot()
  const page = await mountList({ respond: () => structuredClone(data) })
  await archiveLocalHistory(page)
  const saved = page.storage.get('vq-history-archive-v1')
  data.queue.items[1].updatedAt = 'v2'
  now += 4100
  await page.act(intervals.findLast(entry => entry.ms === 1000).fn)
  assert.equal(component(page, 'vq-undo'), undefined)
  assert.equal(page.storage.get('vq-history-archive-v1'), saved)
  assert.ok(page.calls.every(call => call.method === 'GET'))
  page.close()
})

// Navigation must focus the matched title, including one outside the viewport.
function locationPanel(events) {
  return tree => ({
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 0, bottom: 480 }),
    querySelectorAll: () => nodes(tree).filter(n => n.props['data-id'] && withClass(n, 'vq-task')).map(n => {
      const id = n.props['data-id']
      return {
        dataset: { id },
        querySelector: selector => selector === '.vq-task' && {
          getBoundingClientRect: () => ({ top: 520, bottom: 550 }),
          focus: () => events.push(['focus', id]),
          scrollIntoView: () => events.push(['scroll', id]),
        },
      }
    }),
  })
}

test('empty searches jump between the timeline, archive and all tasks without changing the query or archive', async () => {
  const events = []
  const { page, key, notify, peer } = await mountArchiveWindow({ panel: locationPanel(events) })
  peer('schedule-2', 'failed')
  const saved = page.storage.get(key)
  await notify(saved)
  await page.act(() => clickable(page.tree, '时间线'))
  const jump = async (query, scope, selected, title) => {
    await searchTasks(page, query)
    const empty = withClass(page.tree, 'vq-empty')
    assert.match(textOf(empty), /没有匹配的任务/)
    const button = withClass(empty, 'vq-scope-jump')
    assert.equal(button.props['data-scope'], scope)
    assert.match(textOf(button), /1/)
    assert.doesNotMatch(textOf(empty), /跑全部测试|整理本周进展/)
    await page.act(() => button.props.onClick({}))
    const tabs = nodes(withClass(page.tree, 'vq-tabs'))
    assert.match(textOf(tabs.find(n => n.props['aria-selected'] === 'true')), selected)
    assert.equal(byAria(page.tree, '搜索任务').props.value, query)
    const id = rowOf(page.tree, title).props['data-id']
    assert.deepEqual(events.splice(0), [['focus', id], ['scroll', id]])
    assert.equal(withClass(page.tree, 'vq-scope-jump'), undefined)
  }
  await jump('  全部测试  SCHEDULE-2 ', 'archive', /已归档/, '跑测试')
  await jump('进展 schedule-1', 'all', /全部/, '写周报')
  await page.act(() => clickable(component(page, 'vq-tabs'), '历史'))
  await jump('进展', 'all', /全部/, '写周报')
  await jump('schedule-2', 'archive', /已归档/, '跑测试')
  await searchTasks(page, 'does-not-exist')
  assert.equal(withClass(page.tree, 'vq-scope-jump'), undefined)
  assert.equal(page.storage.get(key), saved)
  assert.ok(page.calls.every(call => call.method === 'GET'))
})

test('a filtered English search counts hits separately in all tasks and the archive', async () => {
  const { page, key, notify, peer } = await mountArchiveWindow({ locale: 'en-US' })
  peer('schedule-2', 'failed')
  await notify(page.storage.get(key))
  await page.act(() => clickable(component(page, 'vq-tabs'), 'Pending'))
  const search = () => byAria(page.tree, 'Search tasks').props
  await page.act(() => search().onChange({ target: { value: '全部测试' } }))
  const empty = withClass(page.tree, 'vq-empty')
  const buttons = nodes(empty).filter(n => n.props['data-scope'])
  assert.equal(buttons.length, 2)
  const archived = buttons.find(n => n.props['data-scope'] === 'archive')
  assert.match(textOf(archived), /2 matches in Archived/)
  assert.match(textOf(buttons.find(n => n.props['data-scope'] === 'all')), /4 matches in All tasks/)
  assert.doesNotMatch(textOf(empty), /跑测试|failed|跑全部测试/)
  await page.act(() => archived.props.onClick({}))
  assert.equal(search().value, '全部测试')
  assert.ok(rowOf(page.tree, '跑测试'))
  assert.ok(rowOf(page.tree, 'failed'))
  assert.equal(withClass(page.tree, 'vq-scope-jump'), undefined)
  assert.ok(page.calls.every(call => call.method === 'GET'))
})

async function expandBatch(page) {
  const panel = () => withClass(page.tree, 'vq-outcome')
  const toggle = () => withClass(panel(), 'vq-outcome-toggle')
  assert.ok(toggle(), 'the latest batch has a details control')
  assert.equal(String(toggle().props['aria-expanded']), 'false')
  await page.act(() => toggle().props.onClick({}))
  assert.equal(String(toggle().props['aria-expanded']), 'true')
  const rows = nodes(withClass(panel(), 'vq-outcome-list')).filter(n => n.type === 'li')
  assert.ok(rows.length > 0)
  return rows
}

test('batch details retain the cleared title and locate only the surviving task without a second write', async () => {
  const events = []
  const data = structuredClone(PAYLOAD)
  data.queue.items.push({ ...data.queue.items[0], id: 'schedule-3', title: '整理日志', status: 'paused' })
  const page = await mountList({ panel: locationPanel(events), respond: call => {
    if (call.method !== 'POST') return structuredClone(data)
    data.queue.items.shift()
    return { ok: true, result: { deleted: ['schedule-1'], skipped: [{ id: 'schedule-3', reason: 'edit_conflict' }] } }
  } })
  for (const label of ['清空未执行', '确认清空']) await page.act(() => clickable(page.tree, label))
  const details = await expandBatch(page)
  assert.equal(details.length, 2)
  const removed = details.find(n => n.props['data-status'] === 'done')
  const kept = details.find(n => n.props['data-status'] === 'skipped')
  assert.match(textOf(removed), /写周报/)
  assert.equal(withClass(removed, 'vq-locate'), undefined)
  assert.match(textOf(kept), /整理日志/)
  assert.match(textOf(kept), /变化|变更/)
  assert.doesNotMatch(textOf(details), /edit_conflict|整理本周进展|session-abc/)
  await page.act(() => clickable(component(page, 'vq-tabs'), '历史'))
  await page.act(() => withClass(page.tree, 'vq-locate').props.onClick({}))
  assert.ok(rowOf(page.tree, '整理日志'))
  assert.deepEqual(events, [['focus', 'schedule-3'], ['scroll', 'schedule-3']])
  assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
  assert.doesNotMatch(JSON.stringify([...page.storage]), /写周报|整理日志/)
})

function mixedRepair() {
  const data = structuredClone(PAYLOAD)
  for (const [id, title] of [['capacity', '查表'], ['save', '提交报告'], ['review', '整理日志']]) {
    data.queue.items.push({ ...data.queue.items[0], id, title })
  }
  const result = {
    timeZone: data.window.timeZone, keptCount: 0,
    moved: [{ id: 'schedule-1', title: 'UNTRUSTED_TITLE', from: '2026-11-19T04:10:00Z', fromLocal: '2026-11-19 12:10',
      to: '2026-11-19T05:00:00Z', toLocal: '2026-11-19 13:00' }],
    rejected: [
      { id: 'capacity', reason: 'capacity_exceeded' },
      { id: 'save', reason: 'schedule_failed' },
      { id: 'review', reason: 'edit_unconfirmed' },
    ],
  }
  return { data, result, respond: call => call.url.endsWith('/repair') ? { ok: true, result } : structuredClone(data) }
}

test('batch details distinguish rescheduled, skipped and failed tasks without exposing host error text', async () => {
  const { result, respond } = mixedRepair()
  result.rejected.at(-1).reason = 'internal-host-message'
  const page = await mountList({ respond })
  await page.act(() => clickable(page.tree, '重新排期'))
  const rows = await expandBatch(page)
  assert.equal(rows.length, 4)
  const entry = title => rows.find(n => textOf(n).includes(title))
  assert.equal(entry('写周报').props['data-status'], 'done')
  assert.match(textOf(withClass(entry('写周报'), 'vq-reschedule')), /原排期 2026-11-19 12:10.*新排期 2026-11-19 13:00.*延后 50 分钟/)
  assert.equal(entry('查表').props['data-status'], 'skipped')
  assert.match(textOf(entry('查表')), /排不下|空位/)
  assert.equal(entry('提交报告').props['data-status'], 'failed')
  assert.match(textOf(entry('提交报告')), /保存/)
  assert.ok(entry('整理日志'))
  assert.doesNotMatch(page.text(), /internal-host-message|capacity_exceeded|schedule_failed/)
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 1)
})

test('batch details treat inconsistent receipts as unconfirmed, never crediting the claimed task IDs', async () => {
  for (const [steps, count] of [
    [['清空未执行', '确认清空'], 1],
    [['历史', '多选', '全选可选项', '删除记录', '确认删除'], 2],
    [['重新排期'], 1],
  ]) {
    const page = await mountList({ respond: call => {
      if (call.method !== 'POST') return historySnapshot()
      const result = call.url.endsWith('/repair')
        ? { moved: [{ id: 'schedule-1' }], keptCount: -1, rejected: [] }
        : { deleted: ['schedule-1', 'schedule-2', 'wrong-id'], skipped: [] }
      return { ok: true, result }
    } })
    for (const label of steps) await page.act(() => clickable(page.tree, label))
    assert.equal(component(page, 'vq-toast').props['data-tone'], 'error')
    const rows = await expandBatch(page)
    assert.deepEqual(rows.map(row => row.props['data-status']), Array(count).fill('unknown'))
    assert.doesNotMatch(page.text(), /wrong-id/)
    assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
    page.close()
  }
})

test('global queue controls and pending confirmations stay out of scoped lists', async () => {
  const data = historySnapshot()
  data.queue.items.push({ ...data.queue.items[0], id: 'paused', title: '日报', status: 'paused' })
  const page = await mountList({ respond: () => structuredClone(data) })
  const click = label => page.act(() => clickable(page.tree, label))
  const menu = () => withClass(page.tree, 'vq-manage')
  const scope = () => withClass(page.tree, 'vq-scope-note')
  const hidden = () => {
    assert.equal(menu(), undefined)
    assert.doesNotMatch(page.text(), /确认清空/)
  }
  await click('清空未执行')
  assert.match(page.text(), /清空 2 个/)
  await page.act(() => clickable(component(page, 'vq-activity'), '执行中'))
  hidden()
  await page.act(() => clickable(scope(), '查看完整队列'))
  assert.ok(menu())
  assert.doesNotMatch(page.text(), /确认清空/)
  assert.match(textOf(nodes(component(page, 'vq-tabs')).find(n => n.props['aria-selected'] === 'true')), /未执行/)
  assert.ok(rowOf(page.tree, '日报'))
  assert.ok(rowOf(page.tree, '写周报'))
  await click('清空未执行')
  await searchTasks(page, '日报')
  hidden()
  assert.equal(scope(), undefined)
  await click('清除搜索')
  assert.ok(menu())
  assert.doesNotMatch(page.text(), /确认清空/)
  await click('清空未执行')
  await click('历史')
  hidden()
  await archiveLocalHistory(page, '跑测试')
  await click('已归档')
  hidden()
  await click('全部')
  assert.ok(menu())
  assert.doesNotMatch(page.text(), /确认清空/)
  assert.ok(page.calls.every(call => call.method === 'GET'))
})

test('re-seating compares complete dates, uses elapsed time and represents a missing previous slot', async () => {
  const moved = [
    { id: 'schedule-1', from: '2026-11-19T04:10:00Z', fromLocal: '2026-11-19 12:10:00 (Asia/Shanghai)',
      to: '2026-11-20T09:13:00Z', toLocal: '2026-11-20 17:13:00 (Asia/Shanghai)' },
    { id: 'early', from: '2026-11-19T14:00:00Z', fromLocal: '2026-11-19 22:00',
      to: '2026-11-19T13:30:00Z', toLocal: '2026-11-19 21:30' },
    { id: 'first', from: null, fromLocal: null,
      to: '2026-11-20T16:00:00Z', toLocal: '2026-11-21 00:00' },
  ]
  const result = { keptCount: 0, timeZone: 'Asia/Shanghai', moved, rejected: [] }
  const data = structuredClone(PAYLOAD)
  for (const { id } of moved.slice(1)) data.queue.items.push({ ...data.queue.items[0], id, title: id })
  const page = await mountList({ respond: call => call.url.endsWith('/repair') ? { ok: true, result } : structuredClone(data) })
  await page.act(() => clickable(page.tree, '重新排期'))
  const rows = await expandBatch(page)
  assert.equal(rows.length, 3)
  const times = title => textOf(withClass(rows.find(row => textOf(row).includes(title)), 'vq-reschedule'))
  assert.match(times('写周报'), /2026-11-19 12:10.*2026-11-20 17:13.*延后 1 天 5 小时 3 分钟/)
  assert.match(times('early'), /提前 30 分钟/)
  assert.match(times('first'), /首次排期/)
  assert.match(times('first'), /2026-11-21 00:00/)
  assert.doesNotMatch(times('first'), /提前|延后|1970|NaN/)
  assert.ok(rows.every(row => row.props['data-status'] === 'done'))
})

test('re-seating keeps the real one-hour change during a repeated local hour', async () => {
  const data = structuredClone(PAYLOAD)
  data.window.timeZone = 'America/New_York'
  const result = { timeZone: data.window.timeZone, keptCount: 0, rejected: [], moved: [{
    id: 'schedule-1', from: '2027-11-07T05:30:00Z', fromLocal: '2027-11-07 01:30',
    to: '2027-11-07T06:30:00Z', toLocal: '2027-11-07 01:30',
  }] }
  const page = await mountList({ respond: call => call.url.endsWith('/repair') ? { ok: true, result } : structuredClone(data) })
  await page.act(() => clickable(page.tree, '重新排期'))
  const [row] = await expandBatch(page)
  assert.match(textOf(withClass(row, 'vq-reschedule')), /延后 1 小时/)
})

test('batch filters agree with the toast in both languages and never repeat a write', async () => {
  for (const [locale, action, summary] of [
    ['zh-CN', '重新排期', '已完成 1 · 已跳过 1 · 失败 1 · 待核对 1'],
    ['en-US', 'Re-seat', 'Completed 1 · Skipped 1 · Failed 1 · Unconfirmed 1'],
  ]) {
    const { respond, result } = mixedRepair()
    const page = await mountList({ locale, respond })
    const report = () => withClass(page.tree, 'vq-outcome')
    const filter = key => nodes(withClass(report(), 'vq-outcome-filters')).find(n => n.props['data-filter'] === key)
    const statuses = () => nodes(withClass(report(), 'vq-outcome-list')).filter(n => n.type === 'li').map(n => n.props['data-status'])
    await page.act(() => clickable(page.tree, action))
    const toast = component(page, 'vq-toast')
    assert.equal(toast.props['data-tone'], 'error')
    assert.ok(textOf(toast).includes(summary), textOf(toast))
    assert.ok(textOf(report()).includes(summary), textOf(report()))
    assert.doesNotMatch(textOf(toast), /没动|kept|edit_unconfirmed/)
    const rows = await expandBatch(page)
    assert.equal(rows.length, 4)
    assert.doesNotMatch(textOf(rows), /UNTRUSTED_TITLE|edit_unconfirmed|session-abc|整理本周进展/)
    const advice = status => textOf(withClass(rows.find(n => n.props['data-status'] === status), 'vq-outcome-advice'))
    assert.match(advice('skipped'), /名额|available slots/i)
    assert.match(advice('failed'), /连接|connection/i)
    assert.match(advice('unknown'), /核对|对照|compare|check/i)
    assert.equal(advice('done'), '')
    assert.equal(String(filter('all').props['aria-pressed']), 'true')
    assert.match(textOf(filter('all')), /4/)
    for (const key of ['done', 'skipped', 'failed', 'unknown']) {
      assert.match(textOf(filter(key)), /1/)
      await page.act(() => filter(key).props.onClick({}))
      assert.equal(String(filter(key).props['aria-pressed']), 'true')
      assert.equal(String(filter('all').props['aria-pressed']), 'false')
      assert.deepEqual(statuses(), [key])
    }
    await page.act(() => filter('all').props.onClick({}))
    assert.equal(statuses().length, 4)
    await page.act(() => filter('unknown').props.onClick({}))
    assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
    result.rejected = []
    await page.act(() => clickable(withClass(page.tree, 'vq-manage'), action))
    const next = await expandBatch(page)
    assert.equal(next.length, 1)
    assert.equal(next[0].props['data-status'], 'done')
    assert.equal(String(filter('all').props['aria-pressed']), 'true')
    assert.equal(filter('unknown').props.disabled, true)
    assert.equal(page.calls.filter(call => call.method === 'POST').length, 2)
    page.close()
  }
})

test('one malformed target makes the whole host-selected batch unconfirmed', async () => {
  const { respond, result } = mixedRepair()
  const { id } = result.rejected.pop()
  result.moved.push({ ...result.moved[0], id, toLocal: '2026-11-19 19:00' })
  const page = await mountList({ respond })
  await page.act(() => clickable(page.tree, '重新排期'))
  assert.equal(component(page, 'vq-toast').props['data-tone'], 'error')
  const rows = await expandBatch(page)
  assert.deepEqual(rows.map(row => row.props['data-status']), ['unknown'])
  assert.equal(withClass(rows, 'vq-locate'), undefined)
  assert.equal(withClass(rows, 'vq-reschedule'), undefined)
  assert.doesNotMatch(textOf(rows), /写周报|查表|提交报告|整理日志|19:00|UNTRUSTED_TITLE/)
  assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
})

test('pending re-seating describes the action and disables both global writes until refreshed', async () => {
  let answer
  const reply = new Promise(resolve => { answer = resolve })
  const page = await mountList({ respond: call => call.url.endsWith('/repair') ? reply : structuredClone(PAYLOAD) })
  const controls = () => nodes(withClass(page.tree, 'vq-manage')).filter(n => n.type === 'button')
  await page.act(() => clickable(page.tree, '清空未执行'))
  assert.match(page.text(), /确认清空/)
  await page.act(() => {
    const repair = clickable(page.tree, '重新排期')
    repair.props.onClick({}) // A second input before the busy state can render.
  })
  assert.equal(page.tree.props['aria-busy'], 'true')
  assert.match(page.text(), /正在核对并调整排期/)
  assert.equal(controls().length, 2)
  assert.ok(controls().every(n => n.props.disabled))
  for (const control of controls()) await page.act(() => control.props.onClick({}))
  assert.doesNotMatch(page.text(), /确认清空/)
  await page.act(() => answer({ ok: true, result: { keptCount: 1, moved: [], rejected: [] } }))
  assert.equal(page.tree.props['aria-busy'], 'false')
  assert.doesNotMatch(page.text(), /正在核对并调整排期/)
  assert.ok(controls().every(n => !n.props.disabled))
  assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
})

test('locating a batch exception focuses its task across filters and respects each motion preference', async () => {
  const events = [], effects = []
  const location = locationPanel(events)
  const dataset = { motion: 'full' }
  const { respond } = mixedRepair()
  const page = await mountList({ respond, panel(tree) {
    const root = location(tree)
    const rows = root.querySelectorAll()
    for (const row of rows) row.animate = (frames, { id, duration }) => {
      effects.push({ id, duration, frames })
      return { cancel() {} }
    }
    return { ...root, dataset, animate() {}, getClientRects: () => [{}],
      querySelectorAll: selector => selector.includes('[data-id]') ? rows : [] }
  } })
  await page.act(() => clickable(page.tree, '重新排期'))
  await expandBatch(page)
  await page.act(() => clickable(component(page, 'vq-tabs'), '历史'))
  await searchTasks(page, 'no-matching-row')
  const locate = async (status, id) => {
    const row = nodes(withClass(page.tree, 'vq-outcome-list')).find(n => n.props['data-status'] === status)
    await page.act(() => withClass(row, 'vq-locate').props.onClick({}))
    assert.deepEqual(events.splice(0), [['focus', id], ['scroll', id]])
  }
  await locate('unknown', 'review')
  assert.equal(byAria(page.tree, '搜索任务').props.value, '')
  assert.ok(rowOf(page.tree, '整理日志'))
  assert.match(effects[0].frames[0].backgroundColor, /amber/)
  await locate('done', 'schedule-1')
  dataset.motion = 'simple'
  await locate('failed', 'save')
  assert.ok(effects[2].frames.every(frame => Object.keys(frame).join() === 'opacity'))
  dataset.motion = 'off'
  await locate('skipped', 'capacity')
  dataset.motion = 'full'
  window.matchMedia = () => ({ matches: true })
  await locate('unknown', 'review')
  assert.deepEqual(effects.map(effect => [effect.id, effect.duration]), [
    ['vq-locate', 800], ['vq-locate', 600], ['vq-locate', 80],
  ])
  assert.deepEqual(page.calls.map(call => call.method), ['GET', 'POST', 'GET'])
})

test('batch keyboard filters animate the chosen rows once and lose stale locators on refresh', async () => {
  const { data, respond } = mixedRepair()
  const effects = []
  const animate = (frames, { id, duration }) => {
    effects.push([id, duration])
    return { cancel() {} }
  }
  const pane = { animate, dataset: { motion: 'full' }, getClientRects: () => [{}] }
  const page = await mountList({ respond, panel(tree) {
    const list = withClass(tree, 'vq-outcome-list')
    if (!list) return null
    const children = nodes(list).filter(n => n.type === 'li').map((row, index) => ({
      animate, getBoundingClientRect: () => ({ top: index * 40 }),
      querySelector: () => withClass(row, 'vq-reschedule') ? { animate, dataset: { earlier: 'false' } } : null,
    }))
    list.props.ref.current = { children, animate, closest: () => pane, getBoundingClientRect: () => ({ top: 0, bottom: 250 }) }
    return null
  } })
  await page.act(() => clickable(page.tree, '重新排期'))
  await expandBatch(page)
  assert.deepEqual(effects.splice(0), [['vq-reschedule', 240]])
  const choose = async (key, status) => {
    const strip = withClass(page.tree, 'vq-outcome-filters')
    const options = nodes(strip).filter(n => n.type === 'button' && !n.props.disabled)
    let focused
    const buttons = options.map(n => ({
      focus() { focused = n.props['data-filter'] },
      click: () => n.props.onClick({}),
    }))
    await page.act(() => strip.props.onKeyDown({
      key, target: buttons[options.findIndex(n => n.props['aria-pressed'] === 'true')],
      currentTarget: { querySelectorAll: () => buttons }, preventDefault() {},
    }))
    assert.equal(focused, status)
    const rows = nodes(withClass(page.tree, 'vq-outcome-list')).filter(n => n.type === 'li')
    assert.deepEqual(rows.map(n => n.props['data-status']), [status])
  }
  await choose('End', 'unknown')
  assert.deepEqual(effects.splice(0), [['vq-filter', 180]])
  data.queue.items = data.queue.items.filter(item => item.id !== 'review')
  await sendSnapshot(page)
  const list = withClass(page.tree, 'vq-outcome-list')
  assert.match(textOf(list), /整理日志/)
  assert.equal(withClass(list, 'vq-locate'), undefined)
  assert.deepEqual(effects, [])
  pane.dataset.motion = 'simple'
  await choose('ArrowLeft', 'failed')
  assert.deepEqual(effects.splice(0), [['vq-filter', 80]])
  pane.dataset.motion = 'off'
  await choose('ArrowLeft', 'skipped')
  assert.deepEqual(effects, [])
  assert.equal(page.calls.filter(call => call.method === 'POST').length, 1)
})
