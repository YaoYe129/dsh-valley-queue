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
    flat(node.type(node.props ?? {}), out)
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
    policy: { maxQueued: 40, dailyBudgetUsd: 10 },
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
    models: [{ value: 'deepseek/deepseek-chat', name: 'deepseek/deepseek-chat' }],
    permissions: [{ value: 'read-only', name: 'read-only' }],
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
 * The page arms a 15 s poll and a 1 s tick. Both would keep the node process
 * alive after the tests finish, so the whole file runs with intervals that
 * never fire; the tick is exercised through the payload clock instead.
 */
const realSetTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0

async function mount(options = {}) {
  const calls = []
  const opened = []
  const storage = options.storage ?? new Map()
  const state = { cursor: 0, refCursor: 0, slots: {}, refs: {}, callbacks: {}, mounted: new Set(), effects: [], rerender: false }

  const respond = options.respond ?? (() => PAYLOAD)
  const fetchImpl = async (url, init) => {
    const call = { url: String(url), method: init?.method ?? 'GET', body: init?.body ?? null }
    calls.push(call)
    const payload = respond(call)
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
    get: name => (name === 'uiWorkspace' ? { openSession: id => opened.push(id) } : undefined),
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
  assert.match(text, /15 秒自动刷新/, 'polling is advertised in the header')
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
  assert.match(text, /上次同步 08:10/, 'and the sync time')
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

test('tabs filter the rows and the ended group starts collapsed', async () => {
  const page = await mount()

  assert.doesNotMatch(page.text(), /跑测试/, 'ended rows are hidden behind the collapsed group')
  assert.match(page.text(), /已结束 1 个/)
  assert.match(page.text(), /展开/)

  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  assert.match(page.text(), /整理本周进展/, 'the detail panel shows the prompt')
  assert.match(page.text(), /deepseek\/deepseek-reasoner/, 'and the pinned model')
  assert.match(page.text(), /read-only/, 'and the permission')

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

  await page.act(() => model.props.onChange({ target: { value: 'deepseek/deepseek-chat' } }))
  await page.act(() => permission.props.onChange({ target: { value: '' } }))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '保存'))
  await page.settle()

  const sent = page.calls.find(call => call.url.endsWith('/retask'))
  assert.ok(sent, 'saving posts to /retask')
  assert.deepEqual(JSON.parse(sent.body), { id: 'schedule-1', model: 'deepseek/deepseek-chat', permission: '' })
})

test('the session button hands the host the bare session id', async () => {
  const page = await mount()
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '详情'))
  await page.act(() => clickable(rowOf(page.tree, '写周报'), '打开会话'))
  assert.deepEqual(page.opened, ['session-abc'])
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
  await new Promise(resolve => setTimeout(resolve, 800))
  const refreshed = await pageText(page)
  assert.match(refreshed, /已刷新 · 数据为最新/, 'and reports that it finished')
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
  await new Promise(resolve => setTimeout(resolve, 800))
  const text = await pageText(page)
  assert.match(text, /请求失败/, 'the panel says the read failed')
  assert.doesNotMatch(text, /已刷新/, 'and does not toast that it is up to date')

  offline = false
  await page.act(() => byAria(page.tree, '刷新').props.onClick({}))
  await new Promise(resolve => setTimeout(resolve, 800))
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
