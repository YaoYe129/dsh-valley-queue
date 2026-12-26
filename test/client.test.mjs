/**
 * The client half is a single file built for the Host's module loader, so the
 * test drives the real component tree through a fake React. Nothing here knows
 * about the stylesheet: the contract under test is the DOM the page renders and
 * the requests it sends (谷价队列-重构Agent指令 §8).
 */
import assert from 'node:assert/strict'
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
      return { type, props: merged }
    },
    useState(initial) {
      const index = state.cursor++
      if (!(index in state.slots)) state.slots[index] = typeof initial === 'function' ? initial() : initial
      const set = value => {
        const previous = state.slots[index]
        state.slots[index] = typeof value === 'function' ? value(previous) : value
        state.rerender = true
      }
      return [state.slots[index], set]
    },
    useRef(initial) {
      const index = state.refCursor++
      if (!(index in state.refs)) state.refs[index] = { current: initial }
      return state.refs[index]
    },
    useCallback(callback) {
      const index = state.cursor++
      if (!(index in state.callbacks)) state.callbacks[index] = callback
      return state.callbacks[index]
    },
    useEffect(effect) {
      const index = state.cursor++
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
    if (!resolved.has(node)) resolved.set(node, node.type(node.props ?? {}))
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
  for (const node of nodes(tree)) {
    if (typeof node.props?.onClick !== 'function') continue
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

async function mount(options = {}) {
  const calls = []
  const opened = []
  const storage = options.storage ?? new Map()
  const state = { cursor: 0, refCursor: 0, slots: {}, refs: {}, callbacks: {}, mounted: new Set(), effects: [], rerender: false }

  const respond = options.respond ?? (() => PAYLOAD)
  const fetchImpl = async (url, init) => {
    const call = { url: String(url), method: init?.method ?? 'GET', body: init?.body ?? null }
    calls.push(call)
    /* Awaited, so a test can hold one answer back and prove the panel keeps the
       newest one — an immediate resolve behaves exactly as before. */
    const payload = await respond(call)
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
  const ctx = {
    locale: { getLocale: () => options.locale ?? 'zh-CN' },
    effect: effect => { effect(); return () => {} },
    get: name => {
      if (name === 'uiWorkspace') return { openSession: id => opened.push(id) }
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
      state.rerender = false
      tree = page({ ctx })
      const effects = state.effects.splice(0)
      for (const effect of effects) effect()
      await new Promise(resolve => realSetTimeout(resolve, 2))
      if (!state.rerender) break
    }
    return tree
  }

  const settle = () => new Promise(resolve => realSetTimeout(resolve, 12))
  const host = {
    state,
    calls,
    opened,
    storage,
    render,
    settle,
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

test('renders the hero, the band, the budget and the queue', async () => {
  const page = await mount()
  const text = page.text()

  assert.match(text, /谷价队列/, 'page title')
  assert.match(text, /自动刷新 · 最长 15 秒/, 'the header promises a ceiling, not a fixed beat')
  assert.match(text, /谷价 · 执行中/, 'the hero knows the window is open')
  assert.match(text, /00:20:00/, 'the countdown starts from the payload clock')
  assert.match(text, /本窗口剩余容量/, 'hero stat one')
  assert.match(text, /当前排队/, 'hero stat two')
  assert.match(text, /最近均花费/, 'hero stat three')
  assert.match(text, /今天 周四 · 11月19日/, 'the hero shows today in the local zone')

  const band = nodes(page.tree).find(node => String(node.props?.className ?? '') === 'vq-band')
  assert.ok(band, 'the 24 hour band is rendered')
  assert.equal(flat(band.props.children).length, 24, 'exactly 24 segments')
  const tiers = nodes(band).filter(node => String(node.props?.className ?? '').includes('vq-seg')).map(node => node.props['data-tier'])
  assert.equal(tiers.length, 24)
  assert.equal(tiers[0], 'valley', '00:00 counts as off-peak: the window starts at 00:30 and covers half of it')
  assert.equal(tiers[1], 'valley')
  assert.equal(tiers[8], 'valley', '08:00 is half covered by the 08:30 end')
  assert.equal(tiers[9], 'peak')
  assert.match(String(band.props['aria-label']), /今日 24 小时价段分布：00-09 谷价，09-24 峰价/, 'the band carries a text summary')
  const mark = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-band-now'))
  assert.ok(mark, 'the current moment is marked on the band')
  assert.ok(String(mark.props?.style?.left).endsWith('%'))

  assert.match(text, /¥57\.31/, 'spent today')
  assert.match(text, /\/¥72\.00/, 'the daily budget')
  assert.match(text, /已用 80%/, 'the bar percentage')
  assert.match(text, /剩余 ¥14\.69/, 'what is left')
  assert.match(text, /按最近 3 次完成的真实花费/, 'the estimate names its source')
  assert.match(text, /还能排约/, 'the affordable count is labelled')
  assert.match(text, /1 个任务/, 'and carries the number')
  assert.match(text, /均值 ¥8\.64 \/ 个 · 窗口容量上限 5 个/, 'the footnote ties both caps together')
  assert.match(text, /近 7 日花费/, 'the seven day sparkline is present')
  assert.match(text, /合计 ¥3\.02/, 'it sums the finished runs it can see')

  assert.match(text, /全部/, 'tab one')
  assert.match(text, /等待中/, 'tab two')
  assert.match(text, /已结束/, 'tab three')
  assert.match(text, /写周报/, 'the live task is listed without its prefix')
  assert.match(text, /#1\b/, 'the row carries a short task id next to the name')
  assert.match(text, /今天 12:10/, 'its slot is localised')
  assert.match(text, /≈ ¥8\.64/, 'a waiting task shows the estimate')
  assert.match(text, /已连接/, 'the footer reports the connection')
  assert.match(text, /上次同步 08:10:00/, 'the sync time carries the seconds the Host sent')
  assert.match(text, /窗口开启后按排队顺序执行/, 'and how the queue runs')

  assert.doesNotMatch(text, /undefined/, 'no undefined leaks into the DOM')
  assert.doesNotMatch(text, /NaN/, 'no NaN leaks into the DOM')
  assert.doesNotMatch(text, /session-/, 'session ids are shortened before display')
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

  assert.match(text, /最近均花费/, 'the hero still names the stat')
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

test('a missing ledger reading preserves the budget and never reports zero spend', async () => {
  const queue = { ...PAYLOAD.queue, summary: { budget: null }, estimate: null }
  const page = await mount({ respond: () => ({ ...PAYLOAD, queue }) })
  assert.match(page.text(), /读不到今日花费/)
  assert.match(page.text(), /\/¥72\.00/)
  assert.doesNotMatch(page.text(), /未设置每日预算|已用 0%|¥0\.00|还能排约|还没有完成过任务/)
  await page.act(() => clickable(page.tree, '修改预算'))
  assert.equal(budgetInput(page).value, '72.00')

  const window = { ...PAYLOAD.window, policy: { dailyBudgetUsd: 0 } }
  const disabled = await mount({ respond: () => ({ ...PAYLOAD, window, queue }) })
  assert.match(disabled.text(), /未设置每日预算/)
  assert.doesNotMatch(disabled.text(), /读不到今日花费/)
})

test('budget edits keep their currency and refresh even during an older read', async () => {
  let finishOldRead
  let reads = 0
  const page = await mount({ respond: call => {
    if (call.url.endsWith('/budget')) return { ok: true }
    if (++reads === 1) return PAYLOAD
    if (reads === 2) return new Promise(resolve => { finishOldRead = resolve })
    const budget = { ...PAYLOAD.queue.summary.budget, dailyBudgetUsd: 15, remainingUsd: 7.04 }
    return { ...PAYLOAD, queue: { ...PAYLOAD.queue, summary: { budget } } }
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

test('invalid budget drafts cannot disable the guard and only an empty field resets it', async () => {
  const page = await mount({ respond: call => call.url.endsWith('/budget') ? { ok: true } : PAYLOAD })
  await page.act(() => clickable(page.tree, '修改预算'))
  for (const target of [{ value: '-1' }, { value: '1e999' }, { value: '', validity: { valid: false, badInput: true } }]) {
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
  const page = await mount({ respond: () => ({ ...PAYLOAD, window, queue }) })
  assert.match(page.text(), /本窗口剩余容量 1 个任务/)
})

test('tabs filter the rows and the ended group starts collapsed', async () => {
  const page = await mount()

  assert.doesNotMatch(page.text(), /跑测试/, 'ended rows are hidden behind the collapsed group')
  assert.match(page.text(), /已结束 1 个/)
  assert.match(page.text(), /展开/)

  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  assert.match(page.text(), /整理本周进展/, 'the detail panel shows the prompt')
  assert.match(page.text(), /模型 deepseek \/ deepseek-reasoner/, 'and the pinned model, under the supplier that serves it')
  assert.match(page.text(), /仅可查看/, 'and the permission, in the words the settings page uses')

  await page.act(() => clickable(page.tree, '已结束 1 个'))
  assert.match(page.text(), /跑测试/, 'expanding reveals the ended rows')
  assert.match(page.text(), /收起/)
  assert.match(page.text(), /今天 07:40/, 'the ended row shows when it was delivered')
  assert.match(page.text(), /¥3\.02/, 'and what it actually cost')

  await page.act(() => clickable(rowOf(page.tree, '跑测试'), '详情'))
  assert.match(page.text(), /投递到会话 xyz/, 'the delivery names the session without its prefix')

  await page.act(() => clickable(page.tree, '已结束'))
  assert.match(page.text(), /跑测试/)
  assert.doesNotMatch(page.text(), /写周报/, 'the ended tab hides live rows')

  await page.act(() => clickable(page.tree, '等待中'))
  assert.match(page.text(), /写周报/)
  assert.doesNotMatch(page.text(), /跑测试/, 'the waiting tab hides the ended rows')

  await page.act(() => clickable(page.tree, '全部'))
  assert.match(page.text(), /写周报/)
})

test('the add-task dialog validates, submits and toasts', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  assert.match(page.text(), /任务名称/, 'the dialog opened')
  assert.doesNotMatch(page.text(), /执行方式/, 'one execution mode needs no picker')
  assert.doesNotMatch(page.text(), /立即执行/, 'the undeliverable peak-time option is gone')
  // The Host sends `nextSlot.atLocal` and no `position`; a new task lands right
  // after the two tasks already armed, so the line must name both.
  assert.match(page.text(), /下一个窗口：今天 12:00 开始 · 队列第 3 位/, 'the form says when the next task would start')

  await page.act(() => clickable(page.tree, '排入队列'))
  assert.match(page.text(), /请填写任务名称/, 'an empty name is refused')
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
  assert.deepEqual(JSON.parse(sent.body), { tasks: [{ prompt: '整理本周进展', title: '写周报' }] })
  assert.match(await pageText(page), /已排入|已加入队列/, 'a toast confirms the queue')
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
  assert.deepEqual(JSON.parse(sent.body), {
    tasks: [{ prompt: '整理本周进展', title: '写周报' }],
    cwd: 'O:\\示例工程\\插件',
  })
})

test('a workspace created from the dialog is selected and used', async () => {
  const created = { id: 'ws-3', title: '报告', path: 'O:\\projects\\weekly-report' }
  const page = await mount({
    respond: call => (call.url.endsWith('/workspace') ? { ok: true, workspace: created } : PAYLOAD),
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
})

test('creating a workspace refuses an empty folder', async () => {
  const page = await mount()
  await page.act(() => clickable(page.tree, '加入任务'))
  await page.act(() => clickable(page.tree, '新建工作区'))
  await page.act(() => clickable(page.tree, '创建并选用'))
  await page.settle()

  assert.equal(page.calls.filter(call => call.url.endsWith('/workspace')).length, 0, 'nothing is sent')
  assert.match(page.text(), /请填写目录路径/, 'the empty folder is refused')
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
  await page.act(() => overlay.props.onKeyDown({ key: 'Escape', stopPropagation() {} }))
  assert.doesNotMatch(page.text(), /任务名称/, 'escape closes the dialog')

  await page.act(() => clickable(page.tree, '加入任务'))
  const mask = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-overlay'))
  const target = {}
  await page.act(() => mask.props.onMouseDown({ target, currentTarget: target }))
  assert.doesNotMatch(page.text(), /任务名称/, 'clicking the mask closes it')
})

test('removing a task asks once and posts the id', async () => {
  const page = await mount()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '移除'))
  assert.match(page.text(), /确认移除/, 'the first click only asks')
  assert.equal(page.calls.filter(call => call.url.endsWith('/cancel')).length, 0)

  await page.act(() => clickable(rowOf(page.tree, '写周报'), '确认移除'))
  await page.settle()
  const sent = page.calls.find(call => call.url.endsWith('/cancel'))
  assert.ok(sent, 'the second click sends the request')
  assert.deepEqual(JSON.parse(sent.body), { ids: ['schedule-1'] })
})

test('the retask editor saves model and permission', async () => {
  const page = await mount()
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
})

test('the pin pickers group models by provider and name permissions in Chinese', async () => {
  const page = await mount()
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
    nodes(model).filter(node => node.type === 'option').map(option => option.props.value),
    ['', 'deepseek-account/DeepSeek-V4-Pro', 'workbuddy/hy4std', 'workbuddy/glm-5.4'],
    'following the Host still comes first, and every model keeps its own value',
  )

  /* The Host sends preset keys. The panel says what they mean, and a preset it
     does not know keeps the name it was given instead of leaking a raw key. */
  assert.deepEqual(
    nodes(permission).filter(node => node.type === 'option').map(option => textOf(option)),
    ['跟随宿主', '仅可查看', '工作区内修改', '完全权限', '自动审查', 'Audit only'],
  )
  assert.doesNotMatch(textOf(permission), /read-only|workspace-write|danger-full-access/, 'no preset key reaches the reader')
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
  const page = await mount({ respond: () => bare, remote: { session: { modelCatalog: async () => ({ ok: true, value: catalog }) } } })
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
  const page = await mount({ respond: () => bare, remote: refused })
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
  const page = await mount({
    respond: () => bare,
    remote: {
      models: { catalog: async () => ({ ok: true, value: catalog }) },
      session: {
        modelCatalog: async () => {
          legacyReads += 1
          return { ok: true, value: { groups: [] } }
        },
      },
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
    'the configured provider name comes from the current catalog endpoint',
  )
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
  const page = await mount({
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
  const page = await mount({ respond: () => bare, remote })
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
  const page = await mount()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '打开会话'))
  assert.deepEqual(page.opened, ['session-abc'])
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
  const page = await mount()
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
  const details = nodes(page.tree).find(el => el.type === 'details')
  assert.match(textOf(details), /价段与花费/)
  assert.match(textOf(details), /今日价段分布/)
  assert.match(textOf(details), /近 7 日花费/)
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

  offline = false
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.match(await pageText(page), /已刷新/, 'a read that worked still toasts')
})

test('every empty view says the right thing', async () => {
  const empty = { window: { ...PAYLOAD.window, insideValley: false, currentValley: null, nextValley: { startLocal: '2026-11-19 12:00', endsAtLocal: '2026-11-19 18:00', capacity: 5 } }, queue: { ...PAYLOAD.queue, items: [] }, choices: PAYLOAD.choices }
  const page = await mount({ respond: () => empty })
  const text = page.text()

  assert.match(text, /队列空着/, 'the all view')
  assert.match(text, /加入第一个任务/)
  assert.match(text, /峰价 · 等待中/, 'the hero follows the window state')
  assert.match(text, /距窗口开启/, 'and counts down to the next one')

  await page.act(() => clickable(page.tree, '加入第一个任务'))
  assert.match(page.text(), /任务名称/, 'the empty-state button opens the dialog')
})

test('the waiting view has its own empty state', async () => {
  const live = { queue: { ...PAYLOAD.queue, items: [PAYLOAD.queue.items[1]] }, window: PAYLOAD.window, choices: PAYLOAD.choices }
  const page = await mount({ respond: () => live })
  await page.act(() => clickable(page.tree, '等待中'))
  assert.match(page.text(), /没有等待中的任务/)
  assert.match(page.text(), /现在加入的任务会排在最近的谷价窗口/)

  await page.act(() => clickable(page.tree, '已结束'))
  assert.match(page.text(), /跑测试/, 'the ended tab still lists its row')
})

test('a queued task does not take the add entry out of the queue card', async () => {
  // PAYLOAD already carries one waiting and one ended task, so the empty state —
  // and the only in-card "加入任务" button it used to hold — is not rendered at all.
  const page = await mount()
  assert.doesNotMatch(page.text(), /加入第一个任务/, 'no empty-state button once a task is queued')

  const head = nodes(page.tree).find(node => String(node.props?.className ?? '').includes('vq-queue-head'))
  assert.ok(head, 'the queue card still renders its head')
  assert.match(textOf(head), /再加入一个/, 'the card keeps an add entry of its own')

  await page.act(() => clickable(page.tree, '再加入一个'))
  assert.match(page.text(), /任务名称/, 'and it opens the same add-task dialog')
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
  assert.doesNotMatch(await pageText(page), /undefined/, 'never to undefined')
})

/* ------------------------------------------------------------------ */
/* currency: the locale decides until the reader does                  */
/* ------------------------------------------------------------------ */

test('an English host prices in dollars without being asked', async () => {
  const page = await mount({ locale: 'en-US' })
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
