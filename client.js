/**
 * Valley-queue client half: a sidebar row plus a "谷价队列" page.
 *
 * The page uses the host's React, inline icons and tabular figures so a ticking
 * countdown does not shift the layout. Palette and light/dark preferences are independent and
 * scoped to the queue panel, including its dialogs.
 */
window.__ModuleLoader__.load({
  id: 'dsh-valley-queue',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const API = '/api/valley-queue'
    const PANEL_ID = 'valley-queue'
    const PANEL_ORDER = 30
    // The panel reads on a cadence that follows what it is reading. Idle, nothing
    // moves for minutes and 15 s is plenty; while a run is in flight its row, its
    // bill and the day's spend all change within seconds, and the last minute before
    // a window turns over is where a stale number reads as a wrong one.
    const POLL_MS = 15_000
    const POLL_BUSY_MS = 4_000
    const POLL_EDGE_MS = 5_000
    const POLL_EDGE_SECONDS = 90
    // A poll that hangs would leave the countdown ageing on screen with no way to
    // notice the Host stopped answering; give up well before the next poll.
    const STATE_TIMEOUT_MS = 10_000
    const TICK_MS = 1_000
    const NOTICE_MS = 2_600
    // The refresh icon turns once per SPIN_TURN_MS for as long as a read is in
    // flight. The spinner is stopped on a whole turn — otherwise the arrow is cut
    // mid-rotation and snaps back — and the toast never waits for it: the answer is
    // shown the moment it arrives, so a fast read never looks like a stall.
    const SPIN_TURN_MS = 700
    const STYLE_ID = 'dsh-valley-queue-styles'
    const THEME_KEY = 'vq-theme'
    const PALETTE_KEY = 'vq-palette'
    const PALETTES = ['island', 'aurora', 'sunset']
    const CURRENCY_KEY = 'vq-currency'
    const DAY_MS = 86_400_000
    const CNY_PER_USD = 7.2

    /**
     * All user-visible text. Numbers are formatted by the callers and handed in,
     * never concatenated in here, so a language that reorders the number can.
     */
    const COPY = {
      zh: {
        nav: '谷价队列',
        title: '谷价队列',
        subtitle: '提前排好的任务会在下一个谷价窗口开启后，逐个开新会话执行。',
        live: '自动刷新 · 最长 15 秒',
        toLight: '切换到浅色主题',
        toDark: '切换到深色主题',
        palette: '面板配色',
        colors: { island: '海岛', aurora: '极光', sunset: '晚霞' },
        insights: '价段与花费',
        slotLabel: '现在加入，预计开始',
        toUSD: '切换为 USD',
        toCNY: '切换为 CNY',
        refresh: '刷新',
        refreshHint: '页面自动刷新，最多 15 秒一次；任务运行中或窗口即将切换时更勤快',
        add: '加入任务',
        addMore: '再加入一个',
        loading: '正在读取队列…',
        working: '正在处理…',

        inside: '谷价 · 执行中',
        outside: '峰价 · 等待中',
        opened: '窗口已开启',
        nextWindow: '下一个谷价窗口',
        toStart: '距窗口开启',
        remaining: '窗口剩余',
        duration: (hours, start, end) => `窗口时长 ${hours} 小时（${start}–${end}）`,
        nowMark: time => `现在 ${time}`,
        dateLine: (weekday, month, day) => `今天 ${weekday} · ${month}月${day}日`,
        dayToday: '今天',
        dayTomorrow: '明天',
        dayYesterday: '昨天',
        everyday: '每日',
        allDay: '全天',
        specJoin: '，',
        holidaySpec: dates => `节假日（${dates}）`,
        windowSpec: (spec, zone) => `${spec}（${zone}）`,
        weekdayNames: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],

        bandTitle: '今日价段分布',
        valley: '谷价',
        peak: '峰价',
        bandSummary: parts => `今日 24 小时价段分布：${parts}`,
        specLine: (spec, source) => `谷价时段：${spec} · ${source}`,
        sourceAuto: '跟随峰价表',
        sourceConfig: '使用插件配置',
        sourceUnavailable: '峰价表不可用，暂用插件配置',
        noWindows: '峰价表把每个小时都算作峰价，现在没有谷价时段可排',
        lastRepair: (when, moved) => `上次重排：${when}，改了 ${moved} 个`,

        statRoom: '本窗口剩余容量',
        statQueued: '当前排队',
        statCost: '最近均花费',
        unitTask: ' 个任务',
        unitPerTask: '/ 个',
        estimateCost: (money, s = '$') => `≈ ${s}${money}`,
        noRoom: '窗口容量与队列上限都已排满',
        windowFull: '本窗口已排满，下一个窗口还有位置',

        budgetTitle: '今日预算',
        noBudget: '未设置每日预算',
        budgetUnreadable: '读不到今日花费',
        usedPct: pct => `已用 ${pct}%`,
        leftMoney: (money, s = '$') => `剩余 ${s}${money}`,
        estimateHistory: n => `按最近 ${n} 次完成的真实花费`,
        estimateNone: '还没有完成过任务，暂无参考',
        affordable: n => `还能排约 ${n} 个任务`,
        affordablePre: '还能排约 ',
        affordableSuf: ' 个任务',
        footnote: (money, max, s = '$') => `均值 ${s}${money} / 个 · 窗口容量上限 ${max} 个`,
        spendTitle: '近 7 日花费',
        spendTotal: (money, s = '$') => `合计 ${s}${money}`,
        budgetEdit: '修改预算',
        budgetDaily: s => `每日预算 (${s === '¥' ? 'CNY' : 'USD'})`,
        budgetEditSave: '保存',
        budgetEditCancel: '取消',
        budgetResetDaily: '每日 00:00 重置',
        budgetEditSaved: '预算已更新',
        budgetEditFailed: '保存失败，请重试',
        budgetEditHint: '设为 0 不限制，留空恢复默认值。',
        budgetDailyPh: '0 = 不限制',

        queue: '队列',
        tabAll: '全部',
        tabLive: '等待中',
        tabEnded: '已结束',
        colTask: '任务',
        colStatus: '状态',
        colTime: '时间',
        colCost: '花费',
        colActions: '操作',
        endedGroup: n => `已结束 ${n} 个`,
        expand: '展开',
        collapse: '收起',

        statusActive: '等待中',
        statusPaused: '已暂停',
        statusEnded: '已结束',

        emptyAllTitle: '队列空着',
        emptyAllBody: '把任务排进来，系统会在谷价窗口开启后按顺序逐个执行。',
        emptyAllCta: '加入第一个任务',
        emptyLiveTitle: '没有等待中的任务',
        emptyLiveBody: '现在加入的任务会排在最近的谷价窗口，按顺序执行。',
        emptyLiveCta: '加入任务',
        emptyEndedTitle: '还没有已结束的任务',
        emptyEndedBody: '任务执行完成后会归档到这里，可随时查看。',

        footConnected: '已连接',
        footSync: time => `上次同步 ${time}`,
        footHint: '窗口开启后按排队顺序执行',

        detail: '详情',
        detailHide: '收起',
        pause: '暂停',
        resume: '恢复',
        remove: '移除',
        del: '删除',
        confirmRemove: '确认移除',
        confirmDelete: '确认删除',
        back: '返回',
        openSession: '打开会话',
        retask: '改模型／权限',

        promptLine: '任务说明',
        cwdLabel: '工作区',
        workspaceFollowHost: '跟随宿主默认',
        workspacePathLine: path => `目录：${path}`,
        workspaceDefaultLine: path => `跟随宿主：${path}`,
        workspaceNew: '新建工作区',
        workspaceCancel: '取消新建',
        workspacePathLabel: '目录',
        workspacePathPlaceholder: '例如 O:\\projects\\weekly-report',
        workspaceNameLabel: '名称',
        workspaceNamePlaceholder: '留空则用目录名',
        workspaceBrowse: '浏览…',
        workspaceCreate: '创建并选用',
        workspaceRequired: '请填写目录路径',
        workspaceCreateFailed: '没能新建工作区',
        workspaceReasons: {
          missing: '这个目录不存在',
          'not-directory': '这个路径不是目录',
          denied: '没有权限访问这个目录',
          duplicate: '这个目录已经是一个工作区了',
        },
        workspaceCreated: name => `已新建工作区 ${name}`,
        workspaceNewHint: '目录要已经存在，建好后自动选中。',
        workspacePickFailed: '没能打开目录选择器',
        workspaceEmptyHint: '宿主还没有工作区，先新建一个。',
        presetLabel: 'Agent 预设',
        modelLabel: '模型',
        // The Host registers this route under its id; the composer's own model menu
        // names it as an account, and the two pickers should not disagree.
        providerAccount: 'DeepSeek 账号',
        permissionLabel: '权限',
        // The Host reports preset ids (`workspace-write`), not labels: its table
        // names each preset by its key. These are the words the Host's own
        // permission row uses, so the panel and the settings page agree; a preset
        // the user defined keeps whatever name it was given.
        permissionNames: {
          'read-only': '仅可查看',
          'workspace-write': '工作区内修改',
          'danger-full-access': '完全权限',
          auto: '自动审查',
          custom: '自定义',
        },
        costLabel: '花费',
        estimateLabel: '预估花费',
        scheduledLabel: '计划时间',
        deliveredLabel: '投递时间',
        deliveredTo: id => `投递到会话 ${id}`,
        neverDelivered: '没有投递记录',
        receipt: { running: '执行中', pending: '等待开始', done: '已结束', unknown: '状态未知' },
        pausedNote: '恢复时重新排期',

        retaskTitle: '改模型／权限',
        retaskModel: '模型',
        retaskPermission: '权限',
        retaskSave: '保存',
        retaskCancel: '取消',
        retaskHint: '只影响这个任务执行时用的会话，不改变它的排队时间。',
        retaskSame: '和现在一样，没有改动',
        retaskSaved: '已更新执行身份',
        followHost: '跟随宿主',

        dialogTitle: '加入任务',
        dialogSub: '任务会按顺序排进谷价窗口，窗口开启后自动执行。',
        nameLabel: '任务名称',
        namePlaceholder: '例如：竞品周报摘要',
        promptLabel: '任务内容',
        promptPlaceholder: '写清要做什么、验收标准…',
        nextSlotLine: (when, pos) => `下一个窗口：${when} 开始 · 队列第 ${pos} 位`,
        nextSlotLineNone: '会排进最近的可用谷价窗口',
        pinToggle: '执行身份（可选）',
        pinHint: '选模型或权限后，这个任务会预先建好会话；不选则到点新建会话。',
        panelInheritHint: '面板入队不继承当前对话：工作区只能在这里选，否则新会话跑在宿主默认目录上。',
        submit: '排入队列',
        cancel: '取消',
        close: '关闭',
        nameRequired: '请填写任务名称',
        promptRequired: '请填写任务内容',
        footRoom: n => `剩余容量 ${n} 个`,
        footLeft: (money, s) => `今日剩余 ${s}${money}`,
        footFull: '窗口与队列都已排满',

        preview: '排期预览',
        previewCount: '数量',
        previewRun: '预览',
        previewTitle: '如果现在加入',
        previewSlots: (n, first, last) => (n > 1 ? `${n} 个任务：${first} 起，到 ${last} 止` : `1 个任务：${first} 执行`),
        previewRefused: why => `排不进去：${why}`,
        previewShortfall: n => `只能排下 ${n} 个`,
        previewHint: `最多一次看 ${50} 个`,

        clear: '清空未执行',
        confirmClear: '确认清空',
        clearQuestion: n => `清空 ${n} 个未执行的任务？已结束的记录不会动。`,

        repair: '重新排期',
        repairHint: '把已经过期、掉到谷价时段之外、或与别的任务撞车的任务挪到最近的谷价时段。',
        repaired: n => `已重排 ${n} 个任务`,
        repairedMany: n => `已重排 ${n} 个任务`,
        repairedPartly: (moved, kept, why) => `改了 ${moved} 个，${kept} 个没动：${why}`,
        repairFailed: why => `没有重排：${why}`,
        repairNone: '没有重排：没有需要挪动的任务',
        repairKept: n => `检查了 ${n} 个任务，都还在有效的谷价时段里`,
        repairNoCode: '这次没有改动任何任务',

        added: when => `已排入${when}的窗口`,
        addedSimple: '已加入队列',
        addedPartial: (count, missed) => `已加入 ${count} 个，还有 ${missed} 个排不下`,
        refreshed: '已刷新 · 数据为最新',
        cancelled: '已移除',
        cancelledMany: n => `已移除 ${n} 个任务`,
        paused: '已暂停',
        resumed: '已恢复',
        resumedMoved: when => `已恢复，排在${when}`,
        cleared: n => `已清空 ${n} 个未执行的任务`,
        clearedPartly: (done, skipped) => `清空 ${done} 个，${skipped} 个没动`,
        clearFailed: why => `清空失败：${why}`,
        clearEmpty: '没有可清空的未执行任务',
        cancelFailed: '没能移除这个任务',
        requestFailed: '请求失败',
        actionFailed: '操作失败',

        errors: {
          queue_full: '队列已排满',
          daily_limit: '今天排得太多了',
          budget_exceeded: '超出今日预算',
          capacity_exceeded: '这个谷价窗口已经排不下更多任务',
          no_valley_window: '峰价表把每个小时都算作峰价，现在没有谷价时段可排',
          invalid_input: '任务内容不合法',
          'cwd-empty': '请填写目录路径',
          'workspace-unavailable': '这个宿主没有工作区功能',
          'workspace-create-failed': '没能新建工作区',
          'directory-picker-unavailable': '这个宿主打不开目录选择器',
          'directory-pick-failed': '没能选择目录',
          schedule_failed: '宿主没能创建定时任务',
          pin_failed: '宿主没能写入模型或权限',
          not_found: '找不到这个任务',
          not_queued: '这个任务不在队列里',
          ended: '任务已经结束，改不了',
          unknown_model: '宿主没有这个模型',
          unknown_permission: '宿主没有这个权限预设',
          http_error: '宿主拒绝了这次请求',
          timeout: '宿主没有应答，稍后自动重试',
          forbidden: '这个面板只接受本机访问',
          'method-not-allowed': '面板发错了请求类型',
          'not-found': '宿主没有这个接口',
          no_change: '没有需要改动的任务',
          nothing_changed: '这次没有改动任何任务',
          mixed: '部分任务没能处理，刷新后看看还剩哪些',
        },
        reasons: {
          not_queued: '不在队列里',
          not_found: '找不到这个任务',
          ended: '已经结束',
          already_paused: '本来就是暂停的',
          already_active: '本来就在等待',
          capacity_exceeded: '窗口排不下',
          invalid_id: '编号不合法',
          not_deleted: '没能删除',
        },
      },
      en: {
        nav: 'Valley queue',
        title: 'Valley queue',
        subtitle: 'Queued work starts as a fresh session, one by one, once the next off-peak window opens.',
        live: 'Auto refresh · 15s max',
        toLight: 'Switch to light theme',
        toDark: 'Switch to dark theme',
        palette: 'Panel colors',
        colors: { island: 'Island', aurora: 'Aurora', sunset: 'Sunset' },
        insights: 'Price tiers and spending',
        slotLabel: 'Start if added now',
        toUSD: 'Switch to USD',
        toCNY: 'Switch to CNY',
        refresh: 'Refresh',
        refreshHint: 'The page refreshes itself — 15 seconds at most, sooner while a run is in flight or a window is about to turn over.',
        add: 'Add task',
        addMore: 'Add another',
        loading: 'Reading the queue…',
        working: 'Working…',

        inside: 'Off-peak · running',
        outside: 'Peak · waiting',
        opened: 'Window is open',
        nextWindow: 'Next off-peak window',
        toStart: 'Starts in',
        remaining: 'Window left',
        duration: (hours, start, end) => `${hours}h window (${start}–${end})`,
        nowMark: time => `now ${time}`,
        dateLine: (weekday, month, day) => `today ${weekday} · ${month}/${day}`,
        dayToday: 'today',
        dayTomorrow: 'tomorrow',
        dayYesterday: 'yesterday',
        everyday: 'Daily',
        allDay: 'all day',
        specJoin: ', ',
        holidaySpec: dates => `holiday (${dates})`,
        windowSpec: (spec, zone) => `${spec} (${zone})`,
        weekdayNames: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],

        bandTitle: 'Today by price tier',
        valley: 'Off-peak',
        peak: 'Peak',
        bandSummary: parts => `Today's 24 hours by price tier: ${parts}`,
        specLine: (spec, source) => `Off-peak hours: ${spec} · ${source}`,
        sourceAuto: 'follows the peak table',
        sourceConfig: 'from plugin config',
        sourceUnavailable: 'peak table unavailable, using plugin config',
        noWindows: 'The peak table marks every hour as peak — there is no off-peak slot to queue into',
        lastRepair: (when, moved) => `Last repair: ${when}, moved ${moved}`,

        statRoom: 'Seats left',
        statQueued: 'Queued now',
        statCost: 'Avg. recent cost',
        unitTask: '',
        unitPerTask: '/ task',
        estimateCost: (money, s = '$') => `≈ ${s}${money}`,
        noRoom: 'Both the window and the queue are full',
        windowFull: 'This window is full — the next one still has seats',

        budgetTitle: "Today's budget",
        noBudget: 'No daily budget set',
        budgetUnreadable: "Today's spend is unreadable",
        usedPct: pct => `${pct}% used`,
        leftMoney: (money, s = '$') => `${s}${money} left`,
        estimateHistory: n => `Averaged from the last ${n} finished runs`,
        estimateNone: 'Nothing has finished yet, so there is no reference cost',
        affordable: n => `Room for about ${n} more`,
        affordablePre: 'Room for about ',
        affordableSuf: ' more',
        footnote: (money, max, s = '$') => `${s}${money} avg / task · ${max} tasks per window`,
        spendTitle: 'Last 7 days',
        spendTotal: (money, s = '$') => `${s}${money} total`,
        budgetEdit: 'Edit budget',
        budgetDaily: s => `Daily budget (${s === '¥' ? 'CNY' : 'USD'})`,
        budgetEditSave: 'Save',
        budgetEditCancel: 'Cancel',
        budgetResetDaily: 'Resets at 00:00 daily',
        budgetEditSaved: 'Budget updated',
        budgetEditFailed: 'Save failed. Please try again.',
        budgetEditHint: 'Set to 0 for no limit. Leave empty to restore the default.',
        budgetDailyPh: '0 = no limit',

        queue: 'Queue',
        tabAll: 'All',
        tabLive: 'Waiting',
        tabEnded: 'Ended',
        colTask: 'Task',
        colStatus: 'Status',
        colTime: 'Time',
        colCost: 'Cost',
        colActions: 'Actions',
        endedGroup: n => `${n} ended`,
        expand: 'Expand',
        collapse: 'Collapse',

        statusActive: 'Waiting',
        statusPaused: 'Paused',
        statusEnded: 'Ended',

        emptyAllTitle: 'The queue is empty',
        emptyAllBody: 'Queue a task and it runs, in order, as soon as an off-peak window opens.',
        emptyAllCta: 'Add the first task',
        emptyLiveTitle: 'Nothing is waiting',
        emptyLiveBody: 'Anything you add now lands in the next off-peak window and runs in order.',
        emptyLiveCta: 'Add task',
        emptyEndedTitle: 'Nothing has finished yet',
        emptyEndedBody: 'Finished runs are archived here so you can check them later.',

        footConnected: 'Connected',
        footSync: time => `last sync ${time}`,
        footHint: 'Runs in queue order once the window opens',

        detail: 'Details',
        detailHide: 'Hide',
        pause: 'Pause',
        resume: 'Resume',
        remove: 'Remove',
        del: 'Delete',
        confirmRemove: 'Confirm remove',
        confirmDelete: 'Confirm delete',
        back: 'Back',
        openSession: 'Open session',
        retask: 'Model / permission',

        promptLine: 'Prompt',
        cwdLabel: 'Workspace',
        workspaceFollowHost: 'Follow the host default',
        workspacePathLine: path => `Folder: ${path}`,
        workspaceDefaultLine: path => `Host default: ${path}`,
        workspaceNew: 'New workspace',
        workspaceCancel: 'Cancel',
        workspacePathLabel: 'Folder',
        workspacePathPlaceholder: 'e.g. O:\\projects\\weekly-report',
        workspaceNameLabel: 'Name',
        workspaceNamePlaceholder: 'Empty uses the folder name',
        workspaceBrowse: 'Browse…',
        workspaceCreate: 'Create and use',
        workspaceRequired: 'Name a folder path',
        workspaceCreateFailed: 'Could not create the workspace',
        workspaceReasons: {
          missing: 'That folder does not exist',
          'not-directory': 'That path is not a folder',
          denied: 'That folder is not accessible',
          duplicate: 'That folder is already a workspace',
        },
        workspaceCreated: name => `Created workspace ${name}`,
        workspaceNewHint: 'The folder must already exist; the new workspace is selected as soon as it is created.',
        workspacePickFailed: 'Could not open the folder chooser',
        workspaceEmptyHint: 'The host has no workspaces yet — create one.',
        presetLabel: 'Agent preset',
        modelLabel: 'Model',
        providerAccount: 'DeepSeek Account',
        permissionLabel: 'Permission',
        permissionNames: {
          'read-only': 'Read Only',
          'workspace-write': 'Workspace Write',
          'danger-full-access': 'Full access',
          auto: 'Auto review',
          custom: 'Custom',
        },
        costLabel: 'Cost',
        estimateLabel: 'Estimate',
        scheduledLabel: 'Scheduled',
        deliveredLabel: 'Delivered',
        deliveredTo: id => `Delivered to session ${id}`,
        neverDelivered: 'Never delivered',
        receipt: { running: 'Running', pending: 'Waiting to start', done: 'Ended', unknown: 'State unknown' },
        pausedNote: 'rescheduled on resume',

        retaskTitle: 'Model / permission',
        retaskModel: 'Model',
        retaskPermission: 'Permission',
        retaskSave: 'Save',
        retaskCancel: 'Cancel',
        retaskHint: 'Only changes the session this task runs in — its queue slot stays put.',
        retaskSame: 'Same as now, nothing changed',
        retaskSaved: 'Execution identity updated',
        followHost: 'Follow the host',

        dialogTitle: 'Add task',
        dialogSub: 'Tasks are queued for off-peak windows and start by themselves when one opens.',
        nameLabel: 'Task name',
        namePlaceholder: 'e.g. weekly competitor digest',
        promptLabel: 'Task content',
        promptPlaceholder: 'What to do, and what done looks like…',
        nextSlotLine: (when, pos) => `Next window: starts ${when} · queue position ${pos}`,
        nextSlotLineNone: 'Queued for the nearest off-peak window',
        pinToggle: 'Execution identity (optional)',
        pinHint: 'Pin a model or permission and the session is created up front; leave them alone and it is created when the task starts.',
        panelInheritHint: 'A task added here does not inherit this conversation: pick the workspace here, or the new session runs in the Host default folder.',
        submit: 'Queue task',
        cancel: 'Cancel',
        close: 'Close',
        nameRequired: 'Give the task a name',
        promptRequired: 'Describe what the task should do',
        footRoom: n => `${n} seats left`,
        footLeft: (money, s) => `${s}${money} left today`,
        footFull: 'Window and queue are both full',

        preview: 'Slot preview',
        previewCount: 'Count',
        previewRun: 'Preview',
        previewTitle: 'If you add',
        previewSlots: (n, first, last) => (n > 1 ? `${n} tasks: ${first} → ${last}` : `1 task: ${first}`),
        previewRefused: why => `No seat: ${why}`,
        previewShortfall: n => `only ${n} fit`,
        previewHint: 'up to 50 at a time',

        clear: 'Clear waiting',
        confirmClear: 'Confirm clear',
        clearQuestion: n => `Clear ${n} waiting tasks? Ended records stay.`,

        repair: 'Re-seat',
        repairHint: 'Moves tasks that expired, fell out of an off-peak window, or collide with another task to the nearest off-peak seat.',
        repaired: n => `Re-seated ${n} tasks`,
        repairedMany: n => `Re-seated ${n} tasks`,
        repairedPartly: (moved, kept, why) => `moved ${moved}, kept ${kept}: ${why}`,
        repairFailed: why => `Nothing re-seated: ${why}`,
        repairNone: 'Nothing re-seated: no task needed moving',
        repairKept: n => `Checked ${n} tasks, all still in a valid off-peak window`,
        repairNoCode: 'Nothing needed moving',

        added: when => `Queued for ${when}`,
        addedSimple: 'Queued',
        addedPartial: (count, missed) => `Queued ${count}; ${missed} did not fit`,
        refreshed: 'Refreshed · up to date',
        cancelled: 'Removed',
        cancelledMany: n => `Removed ${n} tasks`,
        paused: 'Paused',
        resumed: 'Resumed',
        resumedMoved: when => `Resumed, now ${when}`,
        cleared: n => `Cleared ${n} waiting tasks`,
        clearedPartly: (done, skipped) => `Cleared ${done}, kept ${skipped}`,
        clearFailed: why => `Clear failed: ${why}`,
        clearEmpty: 'Nothing waiting to clear',
        cancelFailed: 'Could not remove that task',
        requestFailed: 'Request failed',
        actionFailed: 'Action failed',

        errors: {
          queue_full: 'The queue is full',
          daily_limit: 'Too many tasks today',
          budget_exceeded: "Over today's budget",
          capacity_exceeded: 'This off-peak window has no seats left',
          no_valley_window: 'The peak table marks every hour as peak — nothing to queue into',
          invalid_input: 'That task content is not valid',
          'cwd-empty': 'Name a folder path',
          'workspace-unavailable': 'This host has no workspace registry',
          'workspace-create-failed': 'Could not create the workspace',
          'directory-picker-unavailable': 'This host cannot open a folder chooser',
          'directory-pick-failed': 'Could not pick a folder',
          schedule_failed: 'The host could not create the scheduled task',
          pin_failed: 'The host could not pin that model or permission',
          not_found: 'No such task',
          not_queued: 'That task is not in this queue',
          ended: 'That task already ended',
          unknown_model: 'The host has no such model',
          unknown_permission: 'The host has no such permission preset',
          http_error: 'The host refused the request',
          timeout: 'The host did not answer; retrying shortly',
          forbidden: 'This panel only accepts local requests',
          'method-not-allowed': 'The panel sent the wrong request type',
          'not-found': 'The host has no such endpoint',
          no_change: 'Nothing needed changing',
          nothing_changed: 'Nothing moved this time',
          mixed: 'Some tasks were left alone — refresh to see what remains',
        },
        reasons: {
          not_queued: 'not in the queue',
          not_found: 'no such task',
          ended: 'already ended',
          already_paused: 'already paused',
          already_active: 'already waiting',
          capacity_exceeded: 'no seat in the window',
          invalid_id: 'invalid id',
          not_deleted: 'could not delete',
        },
      },
    }
    // Scoped to the queue. The swatches reuse the same color stops as the panel.
    const STYLES = `
@property --vq-a{syntax:"<color>";inherits:true;initial-value:transparent}
@property --vq-b{syntax:"<color>";inherits:true;initial-value:transparent}
@property --vq-c{syntax:"<color>";inherits:true;initial-value:transparent}
@property --vq-d{syntax:"<color>";inherits:true;initial-value:transparent}
@property --vq-e{syntax:"<color>";inherits:true;initial-value:transparent}
.vq-page[data-palette="island"],.vq-palette[data-palette="island"]{
  --vq-a:#809dff;--vq-b:#4dc9f1;--vq-c:#5de4bc;--vq-d:#c3e776;--vq-e:#ffca68;
  --action:linear-gradient(110deg,#9db8ff,#7edbf5 48%,#9aefba);
  --bg:#131c21;--ink:#edf9fa;--ink-2:#bfdbdf;--ink-3:#a2bec4;--link:#8de6e4;--vq-glint:#d4fff3;
}
.vq-page[data-theme="light"][data-palette="island"],.vq-page[data-theme="light"] .vq-palette[data-palette="island"]{
  --vq-a:#4476fa;--vq-b:#09afd8;--vq-c:#0cc398;--vq-d:#aed843;--vq-e:#ffb639;
  --action:linear-gradient(110deg,#3a4eb1,#096e9e 48%,#017860);
  --bg:#feffff;--ink:#152d37;--ink-2:#395763;--ink-3:#536b73;--link:#006676;
}
.vq-page[data-palette="aurora"],.vq-palette[data-palette="aurora"]{
  --vq-a:#40deb9;--vq-b:#779dff;--vq-c:#b090ff;--vq-d:#ff92b5;--vq-e:#ffbb72;
  --action:linear-gradient(110deg,#7ad9ff,#96acff 48%,#ddb2ff);
  --bg:#161820;--ink:#f3f5fc;--ink-2:#c6cce0;--ink-3:#aab4cf;--link:#aec4ff;--vq-glint:#b1cbff;
}
.vq-page[data-theme="light"][data-palette="aurora"],.vq-page[data-theme="light"] .vq-palette[data-palette="aurora"]{
  --vq-a:#19c7b1;--vq-b:#4385fa;--vq-c:#915df3;--vq-d:#fb80af;--vq-e:#ffb35d;
  --action:linear-gradient(110deg,#1368c3,#4c50c9 48%,#9940b6);
  --bg:#fff;--ink:#1b2337;--ink-2:#465269;--ink-3:#5b677e;--link:#364ead;
}
.vq-page[data-palette="sunset"],.vq-palette[data-palette="sunset"]{
  --vq-a:#9d96ff;--vq-b:#e282fa;--vq-c:#ff829f;--vq-d:#ffa766;--vq-e:#ffda7f;
  --action:linear-gradient(110deg,#c9acff,#ff9dc2 48%,#ffbf8a);
  --bg:#1e1921;--ink:#fff1ed;--ink-2:#e1cad9;--ink-3:#c5aebc;--link:#ffaccb;--vq-glint:#ffe4dc;
}
.vq-page[data-theme="light"][data-palette="sunset"],.vq-page[data-theme="light"] .vq-palette[data-palette="sunset"]{
  --vq-a:#7669fb;--vq-b:#c14cc4;--vq-c:#f3517b;--vq-d:#ff8a34;--vq-e:#ffca40;
  --action:linear-gradient(110deg,#7041b4,#b32f71 48%,#bf461c);
  --bg:#fffefd;--ink:#302339;--ink-2:#5d4758;--ink-3:#705d6b;--link:#963463;
}
.vq-page{
  --font-sans:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  --font-mono:var(--font-sans);
  --r-card:15px;--r-md:10px;--r-sm:7px;
  --ease:cubic-bezier(.18,.84,.25,1);
  --spectrum:linear-gradient(102deg,var(--vq-a),var(--vq-b) 32%,var(--vq-c) 59%,var(--vq-d) 86%,var(--vq-e));
  --glass:rgba(18,21,33,.84);--panel:var(--bg);
  --panel-hi:color-mix(in srgb,var(--ink) 4%,var(--bg));
  --panel-hover:color-mix(in srgb,var(--ink) 7%,transparent);
  --line:color-mix(in srgb,var(--ink) 9%,transparent);
  --line-2:color-mix(in srgb,var(--ink) 17%,transparent);
  --track:color-mix(in srgb,var(--bg) 80%,var(--vq-b));
  --amber:#ffd499;--amber-dot:#ffb561;--mint:#81ecc1;--mint-dot:#70e5be;--red:#ff9c9e;
  --red-soft:color-mix(in srgb,var(--red) 12%,transparent);
  --bar-valley:#48c6ae;--bar-peak:#d58775;
  --btn-primary-ink:#172034;--shadow-pop:0 24px 60px -20px rgba(0,0,0,.8);
  position:relative;height:100%;overflow:auto;color-scheme:dark;background:var(--bg);color:var(--ink);
  font-family:var(--font-sans);font-size:13px;line-height:1.5;font-variant-numeric:tabular-nums;
  -webkit-font-smoothing:antialiased;
  transition:background-color .23s,color .23s,--vq-a .33s,--vq-b .33s,--vq-c .33s,--vq-d .33s,--vq-e .33s;
}
.vq-page[data-theme="light"]{
  color-scheme:light;--glass:rgba(255,255,255,.8);--vq-glint:#fff;
  --amber:#734817;--amber-dot:#e8932b;--mint:#08654e;--mint-dot:#079977;--red:#b43838;
  --bar-valley:#27a894;--bar-peak:#e18d7a;
  --btn-primary-ink:#fff;--shadow-pop:0 30px 70px -24px rgba(18,21,24,.35);
}
.vq-page *{box-sizing:border-box}
.vq-page :focus-visible{outline:2px solid var(--link);outline-offset:2px;border-radius:6px}
.vq-page .vq-num{font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.vq-app{position:relative;max-width:1180px;margin:0 auto;padding:26px clamp(12px,3%,34px) 48px;container:vqapp/inline-size}

/* Header and palette picker */
.vq-topbar{display:flex;align-items:center;gap:12px 22px;padding-bottom:21px;flex-wrap:wrap}
.vq-h1{margin:0;display:flex;align-items:center;gap:9px;font-size:23px;font-weight:650;letter-spacing:-.022em;line-height:1.25}
.vq-mark{flex:none;transition:transform .32s var(--ease)}
.vq-h1:hover .vq-mark{transform:rotate(-12deg)}
.vq-palettes,.vq-actions,.vq-live,.vq-palette{display:flex;align-items:center}
.vq-palettes{gap:4px;flex-wrap:wrap}
.vq-palette{gap:8px;padding:6px 10px;border:1px solid transparent;background:none;color:var(--ink-2);
  font:inherit;font-size:12.5px;border-radius:10px;min-height:36px;cursor:pointer;transition:background-color .18s,transform .18s var(--ease)}
.vq-palette span{width:29px;height:14px;border-radius:12px;transition:transform .24s var(--ease);
  background:linear-gradient(110deg,var(--vq-a),var(--vq-b),var(--vq-c),var(--vq-d),var(--vq-e))}
.vq-palette:hover span{transform:scale(1.06)}
.vq-palette:hover,.vq-palette[aria-pressed="true"]{background:var(--panel-hi);color:var(--ink)}
.vq-palette[aria-pressed="true"]{font-weight:600;border-color:var(--line-2)}
.vq-palette[aria-pressed="true"] span{box-shadow:0 0 0 2px var(--panel-hi),0 0 0 3px var(--ink-3)}
.vq-actions{gap:4px;margin-left:auto;flex-wrap:wrap}
.vq-live{gap:7px;margin-right:8px;color:var(--ink-3);font-size:12px}
.vq-dot{width:7px;height:7px;border-radius:50%;background:var(--mint-dot);flex:none}
.vq-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 12px;
  border-radius:var(--r-md);border:1px solid var(--line-2);background:transparent;color:var(--ink);
  font-family:inherit;font-size:13px;font-weight:500;cursor:pointer;
  transition:background-position .36s var(--ease),background-color .16s,color .16s,transform .13s var(--ease),box-shadow .18s}
.vq-btn:hover{background-color:var(--panel-hi)}
.vq-btn:disabled{opacity:.5;cursor:default}
.vq-btn--primary{background:var(--action) 32% 50% / 130% 100%;padding-inline:15px;font-weight:600;
  border:0;color:var(--btn-primary-ink);box-shadow:0 3px 10px -3px color-mix(in srgb,var(--vq-b) 35%,transparent)}
.vq-btn--primary:hover{background-position:95% 50%;box-shadow:0 4px 14px -3px color-mix(in srgb,var(--vq-b) 45%,transparent)}
.vq-btn--primary:hover svg{animation:vqTip .33s var(--ease)}
@keyframes vqTip{0%,100%{transform:none}45%{transform:rotate(-13deg) scale(1.14)}}
.vq-btn--ghost{border-color:transparent;color:var(--ink-2)}
.vq-btn--ghost:hover{color:var(--link)}
.vq-btn--icon{width:34px;padding:0;border-color:transparent;color:var(--ink-2)}
.vq-btn--icon:hover{color:var(--ink);background-color:var(--panel-hover)}
.vq-btn svg{width:16px;height:16px;flex:none}
.vq-page button:enabled:active{transform:scale(.965)}
/* Infinite on purpose: the icon has to keep turning for however long the read
   takes, and the panel stops it on a whole turn so the arrow never snaps back. */
.vq-spin{animation:vqSpin .7s linear infinite}
@keyframes vqSpin{from{transform:rotate(0)}to{transform:rotate(360deg)}}

.vq-msg{margin:0 0 16px;font-size:12.5px;color:var(--ink-2);display:flex;align-items:center;gap:6px}
.vq-msg[data-tone="error"]{color:var(--red)}

/* One continuous wash under the window, next available slot and budget. */
.vq-grid{
  position:relative;isolation:isolate;overflow:hidden;display:grid;grid-template-columns:minmax(0,2.09fr) minmax(0,1.38fr);
  padding:20px 0 23px;border-radius:var(--r-card);box-shadow:inset 0 0 0 1px var(--line);
  --stat-ink:color-mix(in srgb,var(--ink) 45%,var(--ink-2));
}
.vq-grid::before{
  content:"";position:absolute;inset:0;z-index:-2;opacity:.78;
  background:
    radial-gradient(ellipse 28% 122% at 4% 102%,color-mix(in srgb,var(--vq-a) 31%,transparent),transparent),
    radial-gradient(ellipse 30% 130% at 24% 115%,color-mix(in srgb,var(--vq-b) 43%,transparent),transparent),
    radial-gradient(ellipse 36% 144% at 51% -35%,color-mix(in srgb,var(--vq-c) 28%,transparent),transparent),
    radial-gradient(ellipse 25% 135% at 80% 113%,color-mix(in srgb,var(--vq-d) 27%,transparent),transparent),
    radial-gradient(ellipse 18% 138% at 99% 0%,color-mix(in srgb,var(--vq-e) 43%,transparent),transparent),
    linear-gradient(var(--glass),var(--glass)),var(--spectrum);
}
.vq-grid .vq-waves{width:110%;max-width:none;height:94%;position:absolute;bottom:-6%;left:-5%;z-index:-1;
  pointer-events:none;opacity:.56;transform-origin:bottom;transition:transform .7s var(--ease);
  mask-image:linear-gradient(transparent 36%,rgba(0,0,0,.56) 65%,#000 94%)}
.vq-grid:hover .vq-waves{transform:translateX(2.5%) scaleY(1.1)}
.vq-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.09fr);align-self:stretch}
.vq-stat{display:flex;flex-direction:column;justify-content:center;gap:6px;min-width:0;padding:0 clamp(13px,2.5cqw,27px);
  font-size:12px;line-height:1.5;color:var(--stat-ink);overflow-wrap:anywhere}
.vq-stat+.vq-stat,.vq-budget{border-left:1px solid var(--line-2)}
.vq-stat-title,.vq-pill{font-size:13px;line-height:20px}
.vq-pill{display:flex;align-items:center;gap:9px;font-weight:550}
.vq-pill .vq-dot{margin-left:3px;box-shadow:0 0 0 4px color-mix(in srgb,currentColor 12%,transparent)}
.vq-pill--amber{color:var(--amber)}
.vq-pill--amber .vq-dot{background:var(--amber-dot)}
.vq-pill--mint{color:var(--mint)}
.vq-stat-value{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:clamp(17px,2.2cqw,22px);line-height:1.25;
  font-weight:630;letter-spacing:-.02em;color:var(--ink)}
.vq-stat-value svg{color:var(--link);flex:none}
.vq-budget-head,.vq-meta{display:flex;align-items:center;gap:9px}
.vq-budget-head .vq-btn{margin:-6px -8px -6px auto;width:32px;height:32px}
.vq-money{align-items:baseline}
.vq-money strong{font-weight:630}
.vq-money .vq-total{font-size:13px;font-weight:450;color:var(--stat-ink);letter-spacing:0}
.vq-meta{flex-wrap:wrap;row-gap:2px}
.vq-bar{flex:1;min-width:32px;height:7px;border-radius:7px;background:var(--track);overflow:hidden}
.vq-bar i{display:block;height:100%;border-radius:7px;background:var(--spectrum);transition:width .5s var(--ease);
  transform-origin:left;animation:vqFill .45s var(--ease)}
@keyframes vqFill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.vq-budget-edit{display:grid;gap:8px;padding:12px;margin-top:6px;background:var(--panel);border-radius:var(--r-md);animation:vqRowIn .2s var(--ease)}
.vq-budget-edit-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.vq-budget-edit-hint{flex:1 1 120px;font-size:11.5px;color:var(--ink-3);line-height:1.45}

.vq-insights{font-size:12px;color:var(--ink-2);margin:4px 0 8px}
.vq-insights summary{display:flex;align-items:center;gap:7px;min-height:38px;padding:6px 6px;cursor:pointer;list-style:none}
.vq-insights summary::-webkit-details-marker{display:none}
.vq-insights summary:hover{color:var(--link)}
.vq-insights .vq-chev{flex:none;transition:transform .23s var(--ease)}
.vq-insights[open] .vq-chev{transform:rotate(90deg)}
.vq-warning{color:var(--amber);flex:1}
.vq-hero-date{margin-left:auto;color:var(--ink-3)}
.vq-charts{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:28px;border-radius:14px;
  border:1px solid var(--line);padding:18px;margin-bottom:18px;animation:vqRowIn .25s var(--ease)}
.vq-hero-stats{display:flex;flex-wrap:wrap;gap:6px 20px;padding-top:12px;margin-top:12px;border-top:1px solid var(--line)}
/* 20px leaves room for the "现在 HH:MM" marker label that is painted in the gap
   above the band; with 9px it landed on top of this row's text at narrow widths. */
.vq-band-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px;flex-wrap:wrap}
.vq-band-head .vq-t{font-size:11.5px;font-weight:500;color:var(--ink-2)}
.vq-legend{display:flex;align-items:center;gap:14px;font-size:11.5px;color:var(--ink-3)}
.vq-legend span{display:inline-flex;align-items:center;gap:6px}
.vq-swatch{width:9px;height:9px;border-radius:3px;flex:none}
.vq-band-wrap{position:relative}
.vq-band{display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:2px;height:44px}
.vq-seg{position:relative;border-radius:3px;background:var(--track);transition:filter .15s var(--ease)}
.vq-seg[data-tier="valley"]{background:var(--bar-valley)}
.vq-seg[data-tier="peak"]{background:var(--bar-peak)}
.vq-seg:hover{filter:brightness(1.45)}
.vq-seg::after{content:attr(data-tip);position:absolute;left:50%;bottom:calc(100% + 7px);transform:translateX(-50%);
  padding:5px 8px;border-radius:6px;background:var(--panel-hi);border:1px solid var(--line-2);
  font-family:var(--font-mono);font-variant-numeric:tabular-nums;font-size:11.5px;color:var(--ink);
  white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .12s var(--ease);z-index:3}
.vq-seg:hover::after{opacity:1}
/* Tooltips are painted centred on their segment, so the ones near either end of the
   24-hour band stuck out past the card and gave the panel a horizontal scrollbar at
   narrow widths. Anchor the first/last few to their inner edge instead of centring. */
.vq-seg:nth-child(-n+6)::after{left:0;transform:none}
.vq-seg:nth-last-child(-n+6)::after{left:auto;right:0;transform:none}
.vq-band-now{position:absolute;top:-3px;bottom:-3px;width:1px;background:var(--ink);opacity:.5;pointer-events:none}
.vq-band-now::before{content:"";position:absolute;top:-2px;left:50%;transform:translateX(-50%);
  width:7px;height:7px;border-radius:50%;background:var(--ink)}
.vq-band-now b{position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);
  font-family:var(--font-mono);font-variant-numeric:tabular-nums;font-size:10.5px;font-weight:400;
  color:var(--ink-2);white-space:nowrap}
.vq-band-now.is-edge b{left:auto;right:-6px;transform:none}
.vq-band-now.is-edge-l b{left:0;transform:none}
.vq-band-labels{display:flex;justify-content:space-between;margin-top:7px;
  font-family:var(--font-mono);font-variant-numeric:tabular-nums;font-size:10.5px;color:var(--ink-3)}
.vq-spec{margin:10px 0 0;font-size:11.5px;color:var(--ink-3);line-height:1.55}
.vq-spec[data-tone="warn"]{color:var(--amber)}
.vq-spec .vq-warn{display:block;color:var(--amber)}

.vq-estimate{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;margin-bottom:12px}
.vq-estimate .vq-src{font-size:11.5px;color:var(--ink-3);line-height:1.5}
.vq-estimate .vq-v{font-size:13px;font-weight:550}
.vq-estimate .vq-v em{font-style:normal;font-size:17px;color:var(--mint)}
.vq-estimate .vq-n{font-size:11.5px;color:var(--ink-3)}
.vq-spark-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--ink-3)}
.vq-spark-bars{display:grid;grid-template-columns:repeat(7,1fr);gap:5px;align-items:end;height:44px;margin-top:8px}
.vq-sb{position:relative;border-radius:3px;background:var(--track);min-height:3px}
.vq-sb[data-today="true"]{background:linear-gradient(160deg,var(--vq-b),var(--vq-c))}
.vq-spark-days{display:grid;grid-template-columns:repeat(7,1fr);gap:5px;margin-top:6px;
  font-family:var(--font-mono);font-variant-numeric:tabular-nums;font-size:10px;color:var(--ink-3);text-align:center}

/* ---- queue card (§4.4) ---- */
.vq-queue-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0;flex-wrap:wrap;border-bottom:1px solid var(--line-2)}
.vq-queue-title{display:flex;align-items:center;gap:10px;min-width:0;order:1}
.vq-queue-title h2{margin:0;font-size:14px;font-weight:600;letter-spacing:-.01em}
.vq-queue-title .vq-addmore{flex:none;height:30px;padding:0 8px;font-size:12px;border-radius:7px;color:var(--link)}
.vq-badge{display:inline-flex;align-items:center;height:21px;padding:0 7px;border-radius:6px;
  background:var(--panel-hi);border:1px solid var(--line);color:var(--ink-3);font-size:11px}
.vq-tabs{position:relative;display:grid;grid-template-columns:repeat(3,1fr);align-items:stretch;min-height:44px}
.vq-tabs::after{content:"";position:absolute;left:0;bottom:-1px;height:3px;border-radius:3px;
  width:33.33333%;transform:translateX(calc(100% * var(--vq-tab)));background:var(--spectrum);
  transition:transform .24s var(--ease);pointer-events:none}
.vq-tab{display:inline-flex;align-items:center;justify-content:center;gap:6px;
  border:0;padding:0 12px;background:transparent;color:var(--ink-2);font-family:inherit;font-size:14px;cursor:pointer;
  transition:color .16s var(--ease)}
.vq-tab:hover{color:var(--link)}
.vq-tab[aria-selected="true"]{color:var(--ink);font-weight:650}
.vq-tab .vq-c{font-size:12px;color:var(--ink-3)}
.vq-tab[aria-selected="true"] .vq-c{color:var(--link)}
.vq-table{min-width:0}
.vq-trow{display:grid;grid-template-columns:minmax(0,2fr) minmax(112px,1fr) minmax(76px,.85fr) minmax(95px,.8fr) 176px;
  gap:12px;align-items:center;padding:9px 12px;min-height:53px;border-top:1px solid var(--line)}
.vq-thead{min-height:40px;font-size:12px;color:var(--ink-3);border-top:0}
.vq-thead > span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vq-tbody .vq-trow{isolation:isolate;position:relative;transition:background-color .14s,border-color .14s,border-radius .16s}
.vq-tbody .vq-trow:not(.is-open):hover{background:var(--panel-hi);border-radius:9px}
.vq-tbody .vq-trow.is-open,.vq-trow.is-open+.vq-trow{border-top-color:transparent}
.vq-tbody .vq-trow::before,.vq-tbody .vq-trow::after{content:"";position:absolute;pointer-events:none;opacity:0;z-index:-1;
  transition:opacity .19s,transform .24s var(--ease)}
.vq-tbody .vq-trow::before{left:0;top:6px;bottom:6px;width:4px;border-radius:4px;transform:scaleY(.2);
  background:linear-gradient(180deg,var(--vq-a),var(--vq-b) 30%,var(--vq-c) 60%,var(--vq-d) 88%,var(--vq-e))}
.vq-tbody .vq-trow::after{inset:0;border-radius:11px;transform-origin:left;transform:scaleX(.98);background:var(--spectrum)}
.vq-tbody .vq-trow.is-open::before{transform:none;opacity:1}
.vq-tbody .vq-trow.is-open::after{transform:none;opacity:.095}
.vq-trow.vq-new,.vq-detail{animation:vqRowIn .25s var(--ease)}
@keyframes vqRowIn{from{opacity:0;transform:translateY(-5px)}to{opacity:1;transform:none}}
.vq-task{display:flex;align-items:center;gap:9px;min-width:0;border:0;padding:4px 0;min-height:33px;text-align:left;
  background:transparent;color:var(--ink);font:inherit;cursor:pointer}
.vq-task .vq-chev{flex:none;color:var(--ink-3);transition:transform .23s var(--ease),color .15s}
.vq-task[aria-expanded="true"] .vq-chev{transform:rotate(90deg);color:var(--link)}
.vq-task:hover{color:var(--link)}
.vq-tname,.vq-tid{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vq-tname{font-size:14px;font-weight:550}
.vq-tid{color:var(--ink-3);font-size:11px;flex:none;max-width:24%}
.vq-cell{font-size:13px;color:var(--ink-2);min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vq-k-time{white-space:normal;overflow-wrap:anywhere}
.vq-right{text-align:right}
.vq-tag{display:inline-flex;align-items:center;gap:7px;font-size:12px;white-space:nowrap;animation:vqRowIn .23s var(--ease)}
.vq-tag--mint{color:var(--mint)}
.vq-tag--amber{color:var(--amber)}
.vq-tag--amber .vq-dot{background:var(--amber-dot)}
.vq-tag--muted{color:var(--ink-3)}
.vq-tag--muted .vq-dot{background:var(--ink-3)}
/* Wrapping is a last-resort guard: a longer locale string wraps onto a second line
   instead of painting over the neighbouring cell. */
.vq-row-actions{display:flex;align-items:center;justify-content:flex-end;gap:2px;row-gap:2px;min-width:0;flex-wrap:wrap}
.vq-link{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;border-radius:6px;border:0;
  background:transparent;color:var(--ink-2);font-family:inherit;font-size:12px;cursor:pointer;
  transition:background .14s var(--ease),color .14s var(--ease);white-space:nowrap}
.vq-link:hover{color:var(--ink);background:var(--panel-hover)}
.vq-link--danger:hover{color:var(--red);background:var(--red-soft)}
.vq-link svg{width:15px;height:15px;flex:none}
.vq-link.vq-resume,.vq-detail-actions .vq-btn--ghost{color:var(--link)}
.vq-row-actions .vq-link:not(.vq-link--danger) svg{animation:vqTip .31s var(--ease)}
.vq-detail{grid-column:1/-1;min-width:0;padding:0 6px 5px 25px}
.vq-detail-prompt{margin:0;font-size:13px;line-height:1.65;color:var(--ink-2);white-space:pre-wrap;overflow-wrap:anywhere}
.vq-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px 18px;margin-top:12px}
.vq-meta-item{min-width:0}
.vq-meta-item .vq-k{display:block;font-size:11px;color:var(--ink-3);letter-spacing:.04em}
.vq-meta-item .vq-v{font-size:12.5px;color:var(--ink-2);word-break:break-all}
.vq-meta-item .vq-v.vq-mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.vq-detail-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.vq-retask{margin-top:14px;padding:14px;border-radius:var(--r-md);border:1px solid var(--line-2);background:var(--panel)}
.vq-retask-fields{display:flex;flex-wrap:wrap;gap:12px}
.vq-retask-fields .vq-field{flex:1 1 160px;min-width:0}
.vq-retask .vq-hint{margin-top:10px}

.vq-group-head{display:flex;align-items:center;gap:10px;width:100%;padding:12px 22px;border:0;border-top:1px solid var(--line);
  background:transparent;color:var(--ink);font-family:inherit;font-size:12.5px;text-align:left;cursor:pointer;
  transition:background .16s var(--ease)}
.vq-group-head:hover{background:var(--panel-hi)}
.vq-group-head .vq-chev{width:13px;height:13px;flex:none;color:var(--ink-3);transition:transform .2s var(--ease)}
.vq-group-head[aria-expanded="true"] .vq-chev{transform:rotate(90deg)}
.vq-group-head .vq-spacer{flex:1}
.vq-group-head .vq-more{font-size:11.5px;color:var(--ink-3)}

.vq-empty{padding:46px 24px 42px;text-align:center;border-top:1px solid var(--line)}
.vq-empty-icon{width:44px;height:44px;margin:0 auto 14px;border-radius:12px;background:var(--panel-hi);
  border:1px solid var(--line);display:grid;place-items:center;color:var(--ink-3)}
.vq-empty-icon svg{width:20px;height:20px}
.vq-empty h3{margin:0 0 8px;font-size:14.5px;font-weight:600}
.vq-empty p{margin:0 auto;font-size:12.5px;color:var(--ink-3);max-width:36ch;line-height:1.6}
.vq-empty .vq-btn{margin-top:18px}

.vq-queue-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 6px;
  border-top:1px solid var(--line);font-size:11.5px;color:var(--ink-3);flex-wrap:wrap}
.vq-foot-side{display:flex;align-items:center;gap:6px 12px;min-width:0;flex-wrap:wrap}
.vq-queue-foot .vq-ok{display:inline-flex;align-items:center;gap:6px;color:var(--mint);white-space:nowrap}
.vq-queue-foot .vq-sync{font-family:var(--font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.vq-foot-tools{display:flex;align-items:center;gap:2px;margin-right:4px;flex-wrap:wrap;justify-content:flex-end;min-width:0}
.vq-foot-tools .vq-link{font-size:11.5px;height:24px;color:var(--ink-3)}
.vq-foot-tools .vq-link:hover{color:var(--ink)}

.vq-strip{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 22px;border-top:1px solid var(--line);
  background:var(--panel);font-size:12px;color:var(--ink-2)}
.vq-strip .vq-hint{margin:0}
.vq-strip .vq-input{height:32px;width:76px}
.vq-strip .vq-btn{height:32px}
.vq-inline-result{font-size:12px;color:var(--ink-2)}
.vq-inline-result[data-tone="error"]{color:var(--red)}

/* ---- dialog (§4.5) ---- */
.vq-overlay{position:fixed;inset:0;z-index:50;background:rgba(6,8,10,.62);backdrop-filter:blur(6px);
  display:grid;place-items:center;padding:24px;animation:vqFade .18s var(--ease)}
@keyframes vqFade{from{opacity:0}to{opacity:1}}
.vq-dialog{width:100%;max-width:468px;background:var(--panel);border:1px solid var(--line-2);border-radius:18px;
  box-shadow:var(--shadow-pop);max-height:calc(100vh - 48px);overflow:auto;animation:vqPop .2s var(--ease)}
@keyframes vqPop{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
.vq-dialog-head{position:relative;padding:22px 24px 0}
.vq-dialog-head h2{margin:0;font-size:16px;font-weight:600;letter-spacing:-.01em;padding-right:40px}
.vq-dialog-head p{margin:7px 0 0;font-size:12.5px;color:var(--ink-3);max-width:44ch;line-height:1.6}
.vq-dialog-close{position:absolute;top:16px;right:16px;width:30px;height:30px;display:grid;place-items:center;
  border-radius:8px;border:0;background:transparent;color:var(--ink-3);cursor:pointer}
.vq-dialog-close:hover{background:var(--panel-hi);color:var(--ink)}
.vq-dialog-close svg{width:15px;height:15px}
.vq-dialog-body{padding:18px 24px 0;display:flex;flex-direction:column;gap:16px}
.vq-field{display:block;min-width:0}
.vq-field > label,.vq-field .vq-label{display:block;font-size:12px;font-weight:500;color:var(--ink-2);margin-bottom:7px}
.vq-focused-hint{display:block;font-size:11.5px;color:var(--ink-3);margin-top:7px;line-height:1.5}
.vq-input,.vq-textarea,.vq-select{width:100%;background:var(--panel-hi);border:1px solid var(--line-2);
  border-radius:9px;color:var(--ink);font-family:inherit;font-size:13.5px;padding:10px 12px;
  transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}
.vq-input,.vq-select{height:40px;padding-top:0;padding-bottom:0}
/* The list a <select> drops down is drawn by the platform, not by this stylesheet,
   so the tokens only reach it through the color-scheme property: without one the
   list stays light, and a dark theme's near-white option labels vanish into it. */
.vq-select{color-scheme:inherit}
/* Chromium draws an <optgroup> label bold and italic by default, which reads as
   emphasis on a name that is only a heading. The block states the provider once;
   it should not look like the thing the user is picking. */
.vq-select optgroup{font-style:normal;font-weight:600;color:var(--ink-3)}
.vq-select option{font-weight:400;color:var(--ink)}
.vq-textarea{min-height:84px;resize:vertical;line-height:1.6}
.vq-input:focus,.vq-textarea:focus,.vq-select:focus{outline:none;border-color:var(--link);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--link) 14%,transparent)}
.vq-field.vq-invalid .vq-input,.vq-field.vq-invalid .vq-textarea{border-color:var(--red);box-shadow:0 0 0 3px var(--red-soft)}
.vq-err{font-size:11.5px;color:var(--red);margin-top:6px}
/* There is only one way a task can run, so the dialog states it as a fact
   instead of offering a radio the user cannot change. */
.vq-dialog-head .vq-dialog-next{margin:4px 0 0;font-size:12px;color:var(--ink-2);
  font-variant-numeric:tabular-nums;max-width:44ch;line-height:1.6}
.vq-pin-toggle{display:flex;align-items:center;gap:8px;width:100%;padding:8px 0;border:0;background:transparent;
  color:var(--ink-2);font-family:inherit;font-size:12px;cursor:pointer;text-align:left}
.vq-pin-toggle:hover{color:var(--ink)}
.vq-pin-toggle svg{width:13px;height:13px;color:var(--ink-3);transition:transform .2s var(--ease)}
.vq-pin-toggle[aria-expanded="true"] svg{transform:rotate(90deg)}
.vq-pin-fields{display:flex;flex-direction:column;gap:12px;margin-top:4px}
/* The workspace picker keeps the new-workspace form inline: it is part of the
   same choice, not a separate screen the user has to come back from. */
.vq-ws-row{display:flex;align-items:center;gap:8px}
.vq-ws-row .vq-input{flex:1;min-width:0}
.vq-ws-row .vq-btn{flex:none}
.vq-ws-new{display:flex;flex-direction:column;gap:10px;margin-top:10px;padding:12px;
  border:1px dashed var(--line-2);border-radius:var(--r-md);background:var(--panel-hi)}
.vq-ws-new .vq-field .vq-label{margin-bottom:6px}
.vq-ws-new .vq-input{height:36px}
.vq-ws-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.vq-ws-actions .vq-btn{height:32px}
.vq-ws-new .vq-focused-hint{margin-top:0}
.vq-ws-add{margin-top:8px}
.vq-ws-add .vq-link{font-size:12px;color:var(--ink-2)}
.vq-ws-add .vq-link:hover{color:var(--ink)}
/* Sticky so the primary action stays reachable when max-height makes the dialog scroll. */
.vq-dialog-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 24px 22px;
  margin-top:20px;border-top:1px solid var(--line);
  position:sticky;bottom:0;background:var(--panel);border-radius:0 0 18px 18px}
.vq-dialog-foot .vq-left{font-size:11.5px;color:var(--ink-3);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.vq-dialog-foot .vq-right{display:flex;align-items:center;gap:8px;flex:none}

/* ---- toast (§4.6) ---- */
.vq-toast{position:fixed;left:50%;bottom:28px;transform:translate(-50%,14px);z-index:60;
  display:flex;align-items:center;gap:9px;padding:11px 15px;border-radius:11px;
  background:var(--panel);border:1px solid var(--line-2);box-shadow:var(--shadow-pop);
  font-size:12.5px;color:var(--ink);opacity:0;pointer-events:none;
  transition:opacity .2s var(--ease),transform .2s var(--ease)}
.vq-toast[data-show="true"]{opacity:1;transform:translate(-50%,0)}
.vq-toast .vq-dot{width:6px;height:6px;background:var(--mint)}
.vq-toast[data-tone="error"] .vq-dot{background:var(--red)}

.vq-hint{margin:10px 22px 14px;font-size:11.5px;color:var(--ink-3);line-height:1.6}
.vq-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}

/* Measure the host panel, which can be much narrower than the viewport. */
@container vqapp (max-width:960px){
  .vq-live{display:none}
  .vq-topbar{gap:12px}
  .vq-stat{padding-inline:16px}
  .vq-trow{gap:9px;grid-template-columns:minmax(0,1.8fr) minmax(100px,1fr) 80px 97px 162px}
  .vq-row-actions .vq-link{padding:0 5px}
  .vq-tid{display:none}
}
@container vqapp (max-width:760px){
  .vq-palettes{order:2;width:100%}
  .vq-h1{font-size:21px}
  .vq-topbar{padding-bottom:14px}
  .vq-trow{grid-template-columns:minmax(0,1fr) 102px 76px 156px}
  .vq-trow > .vq-cell.vq-k-cost,.vq-thead > span:nth-child(4){display:none}
  .vq-stat-title,.vq-pill{font-size:12px}
  .vq-meta{gap:5px}
  .vq-charts{grid-template-columns:minmax(0,1fr)}
}
@container vqapp (max-width:660px){
  .vq-grid{grid-template-columns:minmax(0,1fr);gap:14px;padding:16px 0}
  .vq-grid .vq-waves{height:65%;bottom:-3%}
  .vq-stat{gap:4px}
  .vq-budget{border-left:none;border-top:1px solid var(--line);padding-top:10px;display:grid;grid-template-columns:auto 1fr}
  .vq-money{justify-content:flex-end}
  .vq-budget-head .vq-btn{margin-left:0}
  .vq-budget-edit,.vq-meta{grid-column:1/-1}
  .vq-meta{gap:10px}
  .vq-hero-date{font-size:11px}
  .vq-queue-title h2,.vq-queue-title .vq-badge{display:none}
  .vq-charts{gap:14px;padding:12px}
  .vq-tabs .vq-tab{font-size:13px;padding:0 7px}
  .vq-foot-tools{justify-content:flex-start}
  .vq-strip{padding:12px}
  .vq-foot-hint{display:none}
}
@container vqapp (max-width:600px){
  .vq-table .vq-thead{display:none}
  .vq-trow{grid-template-columns:minmax(0,max-content) auto auto;grid-template-areas:"task task actions" "time status actions";
    gap:4px 9px;padding:10px}
  .vq-trow > .vq-row-actions{justify-self:end}
  .vq-trow > .vq-task{grid-area:task;min-height:26px}
  .vq-trow > .vq-k-status{grid-area:status;min-width:max-content}
  .vq-trow > .vq-k-time{grid-area:time;padding-left:24px;font-size:12px}
  .vq-trow > .vq-row-actions{grid-area:actions}
  .vq-trow .vq-detail{padding:8px 6px 6px 24px}
  .vq-band-labels span:nth-child(2),.vq-band-labels span:nth-child(4){display:none}
  .vq-queue-title .vq-addmore{font-size:0;gap:0}
  .vq-queue-title .vq-addmore svg{width:18px;height:18px}
  .vq-queue-title{gap:0}
}
@container vqapp (max-width:480px){
  .vq-topbar{gap:9px 6px}
  .vq-h1{font-size:18px;gap:6px}
  .vq-mark{width:23px;height:23px}
  .vq-actions{gap:0}
  .vq-actions .vq-btn--icon{width:29px}
  .vq-actions .vq-btn--primary{margin-left:3px;padding-inline:9px;font-size:12px;gap:3px}
  .vq-stat{padding-inline:11px;font-size:11.5px}
  .vq-stat-title,.vq-pill{font-size:11.5px}
  .vq-stat-value{font-size:15px;gap:4px}
  .vq-stat-value svg{width:15px}
  .vq-money .vq-total{font-size:12px}
  .vq-palette{gap:6px;font-size:12px;padding-inline:8px}
  .vq-palette span{width:24px;height:13px}
  .vq-trow > .vq-row-actions .vq-link:has(svg){font-size:0;gap:0;padding:0 8px;min-height:34px}
  .vq-trow > .vq-row-actions .vq-link svg{width:16px;height:16px}
  .vq-row-actions{max-width:96px}
  .vq-trow > .vq-k-time{padding-left:4px}
  .vq-trow{grid-template-columns:fit-content(40%) minmax(0,1fr) auto}
  .vq-tabs .vq-tab{font-size:12px;padding:0 4px;gap:4px}
  .vq-insights summary{flex-wrap:wrap}
  .vq-warning{order:1;flex-basis:100%}
  .vq-tname{font-size:13px}
}
@container vqapp (max-width:350px){
  .vq-h1{font-size:16px;gap:4px}
  .vq-mark{width:20px;height:20px}
  .vq-actions .vq-btn--primary{padding-inline:7px}
  .vq-actions .vq-btn--primary svg,.vq-stat-unit{display:none}
  .vq-stat{padding-inline:9px}
  .vq-trow{gap:5px}
  .vq-trow > .vq-row-actions .vq-link:has(svg){padding:0 6px}
}
@media(max-width:540px){
  .vq-dialog-body,.vq-dialog-head{padding-left:16px;padding-right:16px}
  .vq-dialog-foot{padding:16px}
  .vq-dialog-foot .vq-left{display:none}
  .vq-dialog-foot .vq-right{width:100%;justify-content:flex-end}
  .vq-overlay{padding:12px}
}
@media(pointer:coarse){
  .vq-page .vq-palette,.vq-page .vq-tab,.vq-page .vq-task,.vq-page .vq-link{min-height:42px}
}
@media (prefers-reduced-motion:reduce){
  .vq-page, .vq-page *, .vq-page *::before, .vq-page *::after,
  .vq-overlay, .vq-dialog, .vq-toast{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important}
  .vq-grid:hover .vq-waves,.vq-h1:hover .vq-mark,.vq-palette:hover span,.vq-page button:enabled:active{transform:none}
}
`
/** Inject the stylesheet once; returns a disposer for plugin unload. */
    function installStyles() {
      if (typeof document === 'undefined' || !document) return () => {}
      if (document.getElementById(STYLE_ID)) return () => {}
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.setAttribute('data-dsh-plugin', PANEL_ID)
      style.textContent = STYLES
      document.head.appendChild(style)
      return () => {
        if (style.parentNode) style.parentNode.removeChild(style)
      }
    }

    /* ------------------------------------------------------------------ */
    /* formatting helpers                                                  */
    /* ------------------------------------------------------------------ */

    const pad2 = value => String(value).padStart(2, '0')

    /** `2026-11-19 08:30:14` → { y, mo, d, h, mi, s }; anything else → null. */
    function parseLocal(value) {
      if (typeof value !== 'string') return null
      const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(value)
      if (!match) return null
      return {
        y: Number(match[1]),
        mo: Number(match[2]),
        d: Number(match[3]),
        h: Number(match[4]),
        mi: Number(match[5]),
        // The Host stamps every wall clock with seconds (`formatLocal` in
        // index.js). Dropping the field here used to round the snapshot down to
        // the minute, so every countdown on the panel started up to 59 s high.
        s: match[6] === undefined ? 0 : Number(match[6]),
      }
    }

    /** A wall-clock reading as a UTC millisecond value, so math ignores the zone. */
    function clockMs(parts) {
      return Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s ?? 0)
    }

    /** Milliseconds from the wall clock's own midnight: where the band's mark sits. */
    function msOfDay(parts) {
      return ((parts.h * 60 + parts.mi) * 60 + (parts.s ?? 0)) * 1000
    }

    /** A Host number, or null when it did not send one (0 and null are not "none"). */
    function hostNumber(value) {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }

    function dayNumber(parts) {
      return Math.floor(Date.UTC(parts.y, parts.mo - 1, parts.d) / DAY_MS)
    }

    function minutesOf(seconds) {
      return Math.max(1, Math.round(seconds / 60))
    }

    function money(value, currency = 'usd') {
      const number = Number(value)
      if (!Number.isFinite(number)) return '0.00'
      const converted = currency === 'cny' ? number * CNY_PER_USD : number
      return converted.toFixed(2)
    }
    function moneySymbol(currency) {
      return currency === 'cny' ? '¥' : '$'
    }

    /** `18:00` for a parsed clock, `--:--` when the Host gave nothing usable. */
    function clockText(parts) {
      return parts ? `${pad2(parts.h)}:${pad2(parts.mi)}` : '--:--'
    }

    /** Seconds → `HH:MM:SS`, clamped at zero. */
    function countdownText(ms) {
      const total = Math.max(0, Math.floor(ms / 1000))
      const hours = Math.min(99, Math.floor(total / 3600))
      return `${pad2(hours)}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`
    }

    /** A Host wall-clock string in the page's own "today 18:00" form. */
    function slotText(t, local, nowLocal) {
      const parts = parseLocal(local)
      if (!parts) return ''
      const now = parseLocal(nowLocal)
      const hhmm = clockText(parts)
      if (!now) return `${pad2(parts.mo)}-${pad2(parts.d)} ${hhmm}`
      const delta = dayNumber(parts) - dayNumber(now)
      const word = delta === 0 ? t.dayToday : delta === 1 ? t.dayTomorrow : delta === -1 ? t.dayYesterday : null
      return word ? `${word} ${hhmm}` : `${pad2(parts.mo)}-${pad2(parts.d)} ${hhmm}`
    }

    function weekdayName(t, day) {
      const names = t.weekdayNames
      return names[((day % 7) + 7) % 7]
    }

    function hourOf(value) {
      const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''))
      if (!match) return null
      return Number(match[1]) * 60 + Number(match[2])
    }

    /** One window as text: `每日 00:30–08:30`, `节假日（11-18） 全天`, … */
    function windowText(t, window) {
      if (!window) return ''
      const start = String(window.start ?? '')
      const end = String(window.end ?? '')
      const wholeDay = start === '00:00' && end === '00:00'
      const span = wholeDay ? t.allDay : `${start}–${end}`
      const dates = Array.isArray(window.dates) ? window.dates : []
      const weekdays = Array.isArray(window.weekdays) ? window.weekdays : []
      if (dates.length > 0) {
        const list = dates.map(date => String(date).slice(5)).join('、')
        return `${t.holidaySpec(list)} ${span}`
      }
      if (weekdays.length > 0) {
        const list = weekdays.map(day => weekdayName(t, day)).join('、')
        return `${list} ${span}`
      }
      return `${t.everyday} ${span}`
    }

    /** The whole off-peak schedule as one sentence, or '' when unreadable. */
    function windowSpecText(t, info) {
      const windows = Array.isArray(info?.windows) ? info.windows : []
      if (windows.length === 0) return ''
      // The hours below are window-zone clocks, so name that zone rather than the
      // display zone — they differ whenever the user overrides `displayZone`.
      const zone = info?.windowZone || info?.timeZone || ''
      const body = windows.map(window => windowText(t, window)).join(t.specJoin)
      return zone ? t.windowSpec(body, zone) : body
    }

    function sourceText(t, info) {
      const origin = info?.hoursOrigin
      if (origin === 'config') return t.sourceConfig
      if (origin === 'fallback') return t.sourceUnavailable
      return t.sourceAuto
    }

    /** `session-abc123…` → `abc123` — the identifying part, not the prefix. */
    function shortSessionId(id) {
      if (typeof id !== 'string' || id === '') return ''
      return (id.startsWith('session-') ? id.slice('session-'.length) : id).slice(0, 8)
    }

    function describeFailure(t, code, message) {
      if (code && t.errors[code]) return t.errors[code]
      return message || t.requestFailed
    }

    /**
     * Text for a rejected request.
     *
     * The Host words its refusals in English, and printing that sentence into a
     * Chinese panel is what §13 of the audit was about. A failure the panel knows
     * by code gets its own wording; anything else falls back to the generic
     * "request failed" rather than leaking the Host's language into the UI. The
     * full sentence is still what the agent-facing tools return, so nothing is
     * lost where it is actually read.
     */
    function failureText(t, failure) {
      if (!failure) return t.requestFailed
      if (typeof failure.code === 'string' && t.errors[failure.code]) return t.errors[failure.code]
      return failure.code === 'http_error' || failure.code === 'forbidden'
        ? t.errors[failure.code]
        : t.requestFailed
    }

    function describeSkip(t, reason) {
      return (reason && t.reasons[reason]) || String(reason || '')
    }

    function copyFor(ctx) {
      const locale = ctx?.locale?.getLocale?.() ?? 'zh-CN'
      return String(locale).toLowerCase().startsWith('en') ? COPY.en : COPY.zh
    }

    /** A request that ran out of its own patience, as a code the panel can word. */
    function timeoutFailure(ms) {
      const failure = new Error(`timeout after ${ms} ms`)
      failure.code = 'timeout'
      return failure
    }

    async function requestJson(path, init) {
      const { timeoutMs, ...rest } = init || {}
      const options = { credentials: 'same-origin', ...rest }
      if (options.body !== undefined && options.headers === undefined) {
        options.headers = { 'content-type': 'application/json' }
      }
      // A poll that never answers would freeze the panel on numbers that quietly
      // age into lies, so the panel's own reads may bound themselves. Anything the
      // user drives (picking a folder) stays unbounded on purpose: it is waiting
      // for the user, not for the network.
      const controller = timeoutMs > 0 && typeof AbortController === 'function' ? new AbortController() : null
      if (controller !== null) options.signal = controller.signal
      const timer = controller === null ? null : setTimeout(() => { controller.abort() }, timeoutMs)
      const aborted = () => controller !== null && controller.signal.aborted
      try {
        const response = await fetch(`${API}${path}`, options)
        let payload = null
        try {
          payload = await response.json()
        } catch {
          if (aborted()) throw timeoutFailure(timeoutMs)
          const failure = new Error(`HTTP ${response.status}`)
          failure.code = 'http_error'
          failure.status = response.status
          throw failure
        }
        if (!response.ok) {
          // The Host names its refusals with a token the panel can translate; the
          // raw English sentence stays on the error as a last resort.
          const failure = new Error(payload?.error ?? `HTTP ${response.status}`)
          failure.code = typeof payload?.error === 'string' ? payload.error : 'http_error'
          failure.status = response.status
          // Some refusals (a folder the Host will not register) carry the Host's
          // own sentence; keep it so the toast can say why, not just that it failed.
          if (typeof payload?.detail === 'string' && payload.detail !== '') failure.detail = payload.detail
          // A machine-readable reason lets the panel phrase the refusal itself
          // instead of pasting a raw ENOENT onto the screen.
          if (typeof payload?.reason === 'string' && payload.reason !== '') failure.reason = payload.reason
          throw failure
        }
        return payload
      } catch (failure) {
        // A fetch cut short by our own timer rejects with a bare AbortError, which
        // would otherwise read as a network failure with an English message.
        if (failure?.code === undefined && aborted()) throw timeoutFailure(timeoutMs)
        throw failure
      } finally {
        if (timer !== null) clearTimeout(timer)
      }
    }

    /* ------------------------------------------------------------------ */
    /* price tiers (§4.2 band, §7.3)                                       */
    /* ------------------------------------------------------------------ */

    /**
     * The 24 hourly tiers for *today*.
     *
     * The Host already reports the off-peak windows (`window.windows`), which are
     * derived from the peak table every 60s, so the band is pure view mapping — no
     * second copy of the pricing rule lives in this file. A window with
     * `start === end` is a whole day (the holiday form); `start > end` wraps
     * midnight; an hour counts as off-peak when the window covers at least half
     * of it, so a 00:30–08:30 window colours 00–08: the boundary hours are half
     * off-peak, which reads better than hiding them. Keep this function alone if
     * the Host ever ships ready-made segments — swap the body, nothing else
     * changes.
     *
     * `window.windows` holds wall clocks in `windowZone`, which is not always the
     * display zone (`timeZone`), so the day test and the now-marker both read
     * `nowWindow` and fall back to `nowLocal` only when the Host did not send it.
     */
    function hourTiers(info) {
      const tiers = new Array(24).fill('peak')
      const windows = Array.isArray(info?.windows) ? info.windows : []
      if (windows.length === 0) return tiers
      const now = parseLocal(info?.nowWindow ?? info?.nowLocal)
      const todayKey = now ? `${now.y}-${pad2(now.mo)}-${pad2(now.d)}` : null
      const todayDow = now ? new Date(Date.UTC(now.y, now.mo - 1, now.d)).getUTCDay() : null

      const mark = (from, to) => {
        const spans = to > from ? [[from, to]] : [[from, 1440], [0, to]]
        for (let hour = 0; hour < 24; hour += 1) {
          const hourStart = hour * 60
          const hourEnd = hourStart + 60
          let covered = 0
          for (const [a, b] of spans) {
            covered += Math.max(0, Math.min(hourEnd, b) - Math.max(hourStart, a))
          }
          if (covered >= 30) tiers[hour] = 'valley'
        }
      }

      for (const window of windows) {
        if (!window) continue
        const dates = Array.isArray(window.dates) ? window.dates : []
        const weekdays = Array.isArray(window.weekdays) ? window.weekdays : []
        if (dates.length > 0) {
          if (!todayKey || !dates.includes(todayKey)) continue
        } else if (weekdays.length > 0) {
          if (todayDow === null) continue
          const matches = weekdays.some(day => {
            const value = Number(day)
            return (value === 7 ? 0 : value) === todayDow
          })
          if (!matches) continue
        }
        const from = hourOf(window.start)
        const to = hourOf(window.end)
        if (from === null || to === null) continue
        mark(from, from === to ? 1440 : to)
      }
      return tiers
    }

    /** `00-09 谷价，09-12 峰价…` — the same story a screen reader gets. */
    function bandSummary(t, tiers) {
      const parts = []
      let start = 0
      for (let hour = 1; hour <= 24; hour += 1) {
        if (hour === 24 || tiers[hour] !== tiers[start]) {
          const tier = tiers[start] === 'valley' ? t.valley : t.peak
          parts.push(`${pad2(start)}-${pad2(hour)} ${tier}`)
          start = hour
        }
      }
      return parts.join(t.specJoin)
    }

    /* ------------------------------------------------------------------ */
    /* icons — inline only, stroke 1.5–1.9, currentColor (§7.4)            */
    /* ------------------------------------------------------------------ */

    function icon(paths, extra) {
      return function Icon(props) {
        const size = props?.size ?? 16
        return h(
          'svg',
          {
            viewBox: '0 0 24 24',
            width: size,
            height: size,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: extra?.strokeWidth ?? 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': 'true',
            focusable: 'false',
            className: props?.className ?? undefined,
          },
          paths.map((d, index) => h('path', { key: index, d })),
        )
      }
    }

    const IconMoon = icon(['M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z'])
    const IconSun = icon([
      'M12 4.2v2.1M12 17.7v2.1M4.2 12h2.1M17.7 12h2.1M6.5 6.5l1.5 1.5M16 16l1.5 1.5M17.5 6.5 16 8M8 16l-1.5 1.5',
      'M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z',
    ])
    const IconRefresh = icon([
      'M20 12a8 8 0 1 1-2.6-5.9',
      'M20 4.5V9h-4.5',
    ])
    const IconPlus = icon(['M12 5.5v13M5.5 12h13'])
    const IconClose = icon(['M6 6l12 12M18 6 6 18'])
    const IconChevron = icon(['M9.5 5.5 16 12l-6.5 6.5'])
    const IconClock = icon([
      'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8Z',
      'M12 7.6V12l3 1.8',
    ])
    const IconPause = icon(['M9 5.5v13M15 5.5v13'])
    const IconPlay = icon(['M8 5.4v13.2L18.5 12 8 5.4Z'])
    const IconTrash = icon([
      'M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7',
      'M10.5 10.5v6M13.5 10.5v6',
    ])
    const IconExternal = icon([
      'M14 4.5h5.5V10',
      'M19.5 4.5 11 13',
      'M18.5 14.5v4.2a.8.8 0 0 1-.8.8H5.3a.8.8 0 0 1-.8-.8V6.3a.8.8 0 0 1 .8-.8h4.2',
    ])
    const IconSliders = icon(['M4.5 8.5h9M17.5 8.5h2M4.5 15.5h2M10.5 15.5h9', 'M15.5 6.2v4.6M8.5 13.2v4.6'])
    const IconRepair = icon(['M4.5 12a7.5 7.5 0 0 1 12.8-5.3M19.5 12a7.5 7.5 0 0 1-12.8 5.3', 'M17.5 3.5v3.6h-3.6M6.5 20.5v-3.6h3.6'])
    const IconEraser = icon(['M6.5 17.5h12', 'M9.2 15.3 4.8 11l7.6-7.6 4.4 4.4-7.6 7.5Z'])

    /* ------------------------------------------------------------------ */
    /* small primitives                                                    */
    /* ------------------------------------------------------------------ */

    function Button(props) {
      const variant = props.variant ? ` vq-btn--${props.variant}` : ''
      const rest = { ...props }
      delete rest.variant
      delete rest.icon
      delete rest.children
      delete rest.label
      delete rest.spin
      return h('button', { type: 'button', ...rest, className: `vq-btn${variant}${props.className ? ` ${props.className}` : ''}` },
        props.icon ? h(props.icon, { size: 15, className: props.spin ? 'vq-spin' : undefined }) : null,
        props.label ?? props.children ?? null)
    }

    function LinkButton(props) {
      const rest = { ...props }
      delete rest.children
      delete rest.icon
      delete rest.tone
      return h('button', {
        type: 'button',
        ...rest,
        title: props.title ?? (typeof props.children === 'string' ? props.children : undefined),
        className: `vq-link${props.tone === 'danger' ? ' vq-link--danger' : ''}${props.className ? ` ${props.className}` : ''}`,
      }, props.icon ? h(props.icon, { size: 13 }) : null, props.children ?? null)
    }

    function Pill(props) {
      return h('span', { className: `vq-pill vq-pill--${props.tone}` },
        h('span', { className: 'vq-dot' }),
        props.children)
    }

    function StatusTag(props) {
      const status = props.status
      const tone = status === 'ended' ? 'mint' : status === 'paused' ? 'muted' : 'amber'
      const label = status === 'ended' ? props.t.statusEnded : status === 'paused' ? props.t.statusPaused : props.t.statusActive
      return h('span', { key: status, className: `vq-tag vq-tag--${tone}` }, h('span', { className: 'vq-dot' }), label)
    }

    function Field(props) {
      return h('label', { className: `vq-field${props.invalid ? ' vq-invalid' : ''}` },
        h('span', { className: 'vq-label' }, props.label),
        props.children,
        props.invalid && props.error ? h('span', { className: 'vq-err' }, props.error) : null)
    }

    /**
     * The catalog the Host serves for its own model picker, read once.
     *
     * `/state` names each model's provider, but a Host that predates that field
     * sends the route id alone — and `power-copy-copy-copy-copy-copy` is not a
     * supplier anyone configures, it is a generated key. The catalog already
     * carries the configured display names for both providers and models, so the
     * panel reads those instead of printing route keys at the reader.
     */
    let catalogProviderNames = null
    let catalogModelNames = null
    let catalogPending = false

    /**
     * Ask the catalog for provider and model names; safe on any render.
     * @param {object} ctx - Plugin context carrying the client's `remote` service.
     * @param {Function} [onReady] - Called once the names are in place, so a Host
     *   that sends ids only can repaint before its next poll.
     */
    function primeCatalog(ctx, onReady) {
      if (catalogProviderNames !== null || catalogPending) return
      // `remote` is read defensively so a deployment without it leaves the panel
      // on the names `/state` already carries instead of failing to load.
      let remote = null
      try {
        remote = ctx?.remote ?? (typeof ctx?.get === 'function' ? ctx.get('remote') : undefined)
      } catch { remote = null }
      if (remote === null || remote === undefined) return

      // 0.3 moved the catalogue from `session.modelCatalog` to `models.catalog`.
      // Read the current namespace first and keep the previous endpoint as a
      // fallback so a Host on either side of that move still gets its names.
      // The lookups are guarded too: a namespace that is not mounted yet must
      // not turn this optional detail into a failed panel load.
      const reads = []
      try {
        if (typeof remote.models?.catalog === 'function') reads.push(() => remote.models.catalog())
      } catch { /* namespace not mounted yet */ }
      try {
        if (typeof remote.session?.modelCatalog === 'function') reads.push(() => remote.session.modelCatalog())
      } catch { /* namespace not mounted yet */ }
      // No endpoint yet means the service is still mounting: leave the state
      // unset so the next render can try again rather than caching a failure.
      if (reads.length === 0) return

      catalogPending = true
      Promise.resolve()
        .then(async () => {
          for (const read of reads) {
            try {
              const response = await read()
              // The Host answers with a Result: `{ ok: true, value }` on success.
              const catalog = response?.ok === false ? null : response?.value ?? response
              if (catalog !== null && typeof catalog === 'object') return catalog
            } catch { /* try the other catalogue endpoint */ }
          }
          throw new Error('no catalog')
        })
        .then((catalog) => {
          const providers = new Map()
          const models = new Map()
          for (const group of Array.isArray(catalog?.groups) ? catalog.groups : []) {
            if (typeof group?.id !== 'string' || group.id === '') continue
            const registered = typeof group.name === 'string' ? group.name.trim() : ''
            providers.set(group.id, registered === '' ? group.id : registered)
            for (const model of Array.isArray(group.models) ? group.models : []) {
              if (typeof model?.id !== 'string' || model.id === '') continue
              const named = typeof model.name === 'string' ? model.name.trim() : ''
              // A model with no display name keeps the id it was listed under.
              if (named !== '' && named !== model.id) models.set(`${group.id}/${model.id}`, named)
            }
          }
          catalogProviderNames = providers
          catalogModelNames = models
          if (typeof onReady === 'function') onReady()
        })
        // A catalog that will not answer costs the reader nothing: the payload's
        // own names, then the id, still head the blocks.
        .catch(() => {
          catalogProviderNames = new Map()
          catalogModelNames = new Map()
        })
    }

    /** Return models with any missing provider name filled from the catalog. */
    function nameProviders(models) {
      if (catalogProviderNames === null || catalogProviderNames.size === 0) return models
      let changed = false
      const named = models.map((model) => {
        if (model === null || typeof model !== 'object') return model
        const provider = typeof model.provider === 'string' ? model.provider : ''
        const resolved = catalogProviderNames.get(provider)
        if (resolved === undefined || resolved === model.providerName) return model
        changed = true
        return { ...model, providerName: resolved }
      })
      return changed ? named : models
    }

    /**
     * How a stored `provider/model` reads to a person.
     *
     * Every task row carries one, so `power-copy-copy-copy-copy-copy/deepseek-v4-pro`
     * would be the most-printed string on the page. The supplier is named the way
     * the pickers name it and the model by its own display name, which is also the
     * only way two routes serving the same model id stay tellable apart.
     * @param {object} t - Copy for the current language.
     * @param {unknown} value - Stored selection, `provider/model`.
     * @returns {string} The label, or the raw value when it names no route.
     */
    function modelText(t, value) {
      const raw = typeof value === 'string' ? value.trim() : ''
      if (raw === '') return ''
      const slash = raw.indexOf('/')
      if (slash <= 0) return raw
      const provider = raw.slice(0, slash)
      const id = raw.slice(slash + 1)
      const supplier = providerTitle(t, provider, catalogProviderNames?.get(provider))
      const named = catalogModelNames?.get(raw)
      return typeof named === 'string' && named !== '' && named !== id
        ? `${named} · ${supplier}`
        : `${supplier} / ${id}`
    }

    /**
     * The option list a model picker shows: one block per provider.
     *
     * A flat list of `provider/model` values asks the reader to work the boundary
     * out of the prefix, and it repeats the provider on every line instead of
     * stating it once. Two routes can serve the same model id — an account route
     * and a self-hosted one — and only the block tells them apart.
     * @param {object} t - Copy for the current language.
     * @param {Array<object>} options - `/state` model choices.
     * @returns {Array<{label: string, options: Array<{value: string, name: string}>}>}
     *   Groups in the order the Host lists the providers.
     */
    function modelGroups(t, options) {
      const groups = []
      const byProvider = new Map()
      for (const option of Array.isArray(options) ? options : []) {
        if (option === null || typeof option !== 'object' || typeof option.value !== 'string' || option.value === '') continue
        // A choice without a stated provider still names one in its own value.
        const provider = typeof option.provider === 'string' && option.provider !== ''
          ? option.provider
          : option.value.split('/')[0]
        let group = byProvider.get(provider)
        if (group === undefined) {
          group = { label: providerTitle(t, provider, option.providerName), options: [] }
          byProvider.set(provider, group)
          groups.push(group)
        }
        group.options.push({ value: option.value, name: option.name ?? option.value })
      }
      return groups
    }

    /** How a provider is headed: the name it registered, else its route id. */
    function providerTitle(t, provider, registered) {
      if (provider === 'deepseek-account') return t.providerAccount
      if (typeof registered === 'string' && registered.trim() !== '') return registered.trim()
      return provider
    }

    /**
     * One permission preset's label.
     *
     * The Host reports the preset key, not a sentence, so the words have to come
     * from here; a preset this panel does not know keeps the name it was given.
     * @param {object} t - Copy for the current language.
     * @param {unknown} value - Preset key, as stored on a task.
     * @param {unknown} [reported] - Name the Host sent with the preset, if any.
     * @returns {string} The label to show, empty for no preset at all.
     */
    function permissionText(t, value, reported) {
      if (typeof value !== 'string' || value === '') return typeof reported === 'string' ? reported : ''
      const known = t.permissionNames?.[value]
      if (typeof known === 'string') return known
      return typeof reported === 'string' && reported !== '' ? reported : value
    }

    /** The permission options a picker shows, in the panel's own words. */
    function permissionChoices(t, options) {
      return (Array.isArray(options) ? options : [])
        .filter(option => option !== null && typeof option === 'object' && typeof option.value === 'string' && option.value !== '')
        .map(option => ({ value: option.value, name: permissionText(t, option.value, option.name) }))
    }

    function Select(props) {
      const options = (props.options ?? []).map(option => (typeof option === 'string' ? { value: option, name: option } : option))
      return h('select', {
        className: 'vq-select',
        'aria-label': props.label,
        value: props.value ?? '',
        onChange: props.onChange,
      },
        // An entry carrying its own options is a group, painted as an <optgroup>
        // so its header sits outside the choices instead of looking like one.
        options.map(option => (Array.isArray(option?.options)
          ? h('optgroup', { key: `group:${option.label}`, label: option.label },
            option.options.map(entry => h('option', { key: entry.value, value: entry.value }, entry.name)))
          : h('option', { key: option.value, value: option.value }, option.name))),
      )
    }

    /* ------------------------------------------------------------------ */
    /* §4.2 hero — window countdown + 24-hour price band                   */
    /* ------------------------------------------------------------------ */

    /** The 7 most recent days of finished-run spend, oldest first. */
    function dailySpend(items, nowLocal) {
      const now = parseLocal(nowLocal)
      const today = now ? dayNumber(now) : 0
      const buckets = []
      for (let offset = 6; offset >= 0; offset -= 1) {
        const day = today - offset
        const stamp = new Date(day * DAY_MS)
        buckets.push({ key: day, dayOfMonth: stamp.getUTCDate(), total: 0, isToday: offset === 0 })
      }
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || item.status !== 'ended') continue
        const cost = Number(item.receipt?.costUsd)
        const when = parseLocal(item.delivery?.deliveredAtLocal ?? item.receipt?.finishedAtLocal)
        if (!Number.isFinite(cost) || !when) continue
        const bucket = buckets.find(entry => entry.key === dayNumber(when))
        if (bucket) bucket.total += cost
      }
      return buckets
    }

    function PriceBand(props) {
      const { t, info, nowMs } = props
      const tiers = hourTiers(info)
      // The band's 24 columns are window-zone hours, so is the now-marker.
      const now = parseLocal(info?.nowWindow ?? info?.nowLocal)
      if (!now) {
        return h('div', { className: 'vq-band-block' },
          h('div', { className: 'vq-band-head' }, h('span', { className: 'vq-t' }, t.bandTitle)))
      }
      const syncedAt = Number(props.syncedMs)
      const base = clockMs(now)
      const localMs = nowMs === null || !Number.isFinite(syncedAt)
        ? base
        : base + Math.max(0, nowMs - syncedAt)
      const minuteOfDay = Math.min(1439, Math.floor((localMs - (base - msOfDay(now))) / 60_000))
      const percent = ((minuteOfDay % 1440) / 1440) * 100
      const markTime = `${pad2(Math.floor(minuteOfDay / 60))}:${pad2(minuteOfDay % 60)}`
      const summary = t.bandSummary(bandSummary(t, tiers))
      const spec = windowSpecText(t, info)
      const degraded = info?.hoursOrigin === 'fallback' || (Array.isArray(info?.windows) && info.windows.length === 0)

      return h('div', { className: 'vq-band-block' },
        h('div', { className: 'vq-band-head' },
          h('span', { className: 'vq-t' }, t.bandTitle),
          h('span', { className: 'vq-legend' },
            h('span', null, h('i', { className: 'vq-swatch', style: { background: 'var(--bar-valley)' } }), t.valley),
            h('span', null, h('i', { className: 'vq-swatch', style: { background: 'var(--bar-peak)' } }), t.peak))),
        h('div', { className: 'vq-band-wrap' },
          h('div', { className: 'vq-band', role: 'img', 'aria-label': summary },
            tiers.map((tier, hour) => h('span', {
              key: hour,
              className: 'vq-seg',
              'data-tier': tier,
              'data-tip': `${pad2(hour)}:00–${pad2((hour + 1) % 24)}:00 · ${tier === 'valley' ? t.valley : t.peak}`,
            })),
          ),
          h('span', {
            className: `vq-band-now${percent > 96 ? ' is-edge' : percent < 4 ? ' is-edge-l' : ''}`,
            style: { left: `${percent.toFixed(2)}%` },
          }, h('b', null, t.nowMark(markTime)))),
        h('div', { className: 'vq-band-labels' },
          h('span', null, '00:00'), h('span', null, '06:00'), h('span', null, '12:00'),
          h('span', null, '18:00'), h('span', null, '24:00')),
        spec
          ? h('p', { className: 'vq-spec', 'data-tone': degraded ? 'warn' : undefined },
            t.specLine(spec, sourceText(t, info)))
          : h('p', { className: 'vq-spec', 'data-tone': 'warn' }, t.noWindows),
      )
    }

    function PanelMark() {
      return h('svg', { className: 'vq-mark', viewBox: '0 0 32 32', width: 28, height: 28, 'aria-hidden': 'true' },
        h('defs', null, h('linearGradient', { id: 'vq-moon-fill', x1: 0, y1: 0, x2: .9, y2: 1 },
          h('stop', { stopColor: 'var(--vq-a)' }),
          h('stop', { offset: .5, stopColor: 'var(--vq-b)' }),
          h('stop', { offset: 1, stopColor: 'var(--vq-c)' }))),
        h('path', {
          fill: 'url(#vq-moon-fill)',
          d: 'M15.7 3.2A13.1 13.1 0 1 0 29 20.6c.2-.8-.6-1.2-1.2-.8A11.2 11.2 0 0 1 16.5 4.5c.3-.7 0-1.4-.8-1.3Z',
        }),
        h('path', { fill: 'var(--vq-d)', d: 'M24 1c.9 4.9 1.7 5.9 6.3 7-4.6 1-5.4 2-6.3 7-.9-5-1.7-6-6.2-7C22.3 6.9 23.1 5.9 24 1Z' }),
        h('circle', { cx: 17.6, cy: 15, r: 1.35, fill: 'var(--vq-c)' }))
    }

    function Waves() {
      const crest = 'M-80 95C65 168 166 28 316 87S490 134 619 77S874 170 1080 34'
      return h('svg', {
        className: 'vq-waves', viewBox: '0 0 1000 120', preserveAspectRatio: 'none', 'aria-hidden': 'true',
      },
        h('defs', null, h('linearGradient', { id: 'vq-tide' },
          ['a', 'b', 'c', 'd', 'e'].map((key, i) => h('stop', {
            key, offset: [0, .32, .61, .89, 1][i], stopColor: 'var(--vq-' + key + ')',
          })))),
        h('g', { fill: 'url(#vq-tide)' },
          h('path', { d: 'M-80 68C59 22 143 161 278 89S481 135 588 92S768 64 871 85Q987 111 1080 17V136H-80Z', opacity: .15 }),
          h('path', { d: crest + 'V136H-80Z', opacity: .24 }),
          h('path', { d: 'M-80 128C101 134 192 30 362 109S601 49 755 99S959 77 1080 45V145H-80Z', opacity: .2 })),
        h('g', { fill: 'none', stroke: 'var(--vq-glint)' },
          h('path', { d: crest, opacity: .8 }),
          h('path', { d: crest, transform: 'translate(20 6)', opacity: .5 }),
          h('path', { d: crest, transform: 'translate(38 12)', opacity: .26 })))
    }

    function WindowHero(props) {
      const { t, info, room, nextSlotWhen, nowMs, syncedMs } = props
      const now = parseLocal(info?.nowLocal)
      const current = info?.currentValley ?? null
      const next = info?.nextValley ?? null

      /* The payload's clock is a snapshot; `nowMs` ticks once a second on top of it. */
      const base = now ? clockMs(now) : null
      const syncedAt = hostNumber(syncedMs) ?? hostNumber(nowMs)
      const ticked = hostNumber(nowMs)
      const elapsed = ticked === null || syncedAt === null ? 0 : Math.max(0, ticked - syncedAt)
      const localMs = base === null ? null : base + elapsed
      const stamp = parts => (parts ? clockMs(parts) : null)

      // The Host names the closing instant `endsAtLocal` (index.js `windowInfo`),
      // not `endLocal`; reading the wrong key left `endMs` null, so `inside` was
      // always false and the hero showed 峰价 · 等待中 during a valley window.
      const endMs = stamp(parseLocal(current?.endsAtLocal)) ?? stamp(parseLocal(next?.endsAtLocal))
      const toStartMs = stamp(parseLocal(next?.startLocal))

      // Trust the Host's own verdict when it shipped one: `insideValley` is the
      // same `valleyState` the schedule uses, so the pill cannot disagree with it.
      const inside = typeof info?.insideValley === 'boolean'
        ? info.insideValley
        : Boolean(current) && localMs !== null && endMs !== null && localMs < endMs

      // The Host already did the countdown: `secondsRemaining` and
      // `secondsUntilStart` are measured from the instant the snapshot was taken,
      // so aging them by the time passed since that snapshot is the whole sum.
      // Subtracting two wall clocks was the old way, and once `nowLocal`'s seconds
      // were dropped it made the panel show up to a minute more than was left.
      const hostSeconds = inside && current
        ? hostNumber(current.secondsRemaining)
        : hostNumber(next?.secondsUntilStart)
      const remainMs = hostSeconds !== null
        ? Math.max(0, hostSeconds * 1000 - elapsed)
        : inside && current
          ? (endMs === null || localMs === null ? null : Math.max(0, endMs - localMs))
          : (toStartMs === null || localMs === null ? null : Math.max(0, toStartMs - localMs))

      const start = parseLocal(inside ? current?.startLocal : next?.startLocal)
      const end = parseLocal(inside ? current?.endsAtLocal : next?.endsAtLocal)
      const range = start && end
        ? clockText(start) + ' – ' + clockText(end)
        : start ? clockText(start) : inside ? t.opened : '—'
      const nextTime = slotText(t, nextSlotWhen, info?.nowLocal)
      const countdown = remainMs === null ? '--:--:--' : countdownText(remainMs)
      return h('section', { className: 'vq-hero', 'aria-label': inside ? t.opened : t.nextWindow },
        h('div', { className: 'vq-stat' },
          h(Pill, { tone: inside ? 'mint' : 'amber' }, inside ? t.inside : t.outside),
          h('strong', { className: 'vq-stat-value' }, range),
          h('span', { className: 'vq-countdown' }, inside ? t.remaining : t.toStart, ' ', h('span', { className: 'vq-num' }, countdown))),
        h('div', { className: 'vq-stat' },
          h('span', { className: 'vq-stat-title' }, t.slotLabel),
          h('strong', { className: 'vq-stat-value' }, h(IconClock, { size: 18 }), nextTime || '—'),
          h('span', null, t.statRoom, ' ', room === null ? '—' : String(room),
            h('span', { className: 'vq-stat-unit' }, t.unitTask))))
    }

    /* ------------------------------------------------------------------ */
    /* §4.3 budget card                                                    */
    /* ------------------------------------------------------------------ */

    function BudgetCard(props) {
      const { t, budget, onBudgetSaved, onToast, curSymbol, currency } = props
      // The policy survives a failed ledger read. Missing spend is not zero.
      const spent = hostNumber(budget?.spentTodayUsd)
      const daily = hostNumber(budget?.dailyBudgetUsd) ?? hostNumber(props.dailyBudgetUsd)
      const hasBudget = daily > 0
      const measured = hasBudget && spent !== null
      const pct = measured ? Math.min(100, Math.max(0, Math.round((spent / daily) * 100))) : null
      const remaining = measured ? hostNumber(budget.remainingUsd) ?? Math.max(0, daily - spent) : null
      const bar = measured ? h('div', {
        className: 'vq-bar', role: 'progressbar',
        'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': t.usedPct(pct),
      }, h('i', { style: { width: pct + '%' } })) : null
      // A display currency change must not reinterpret an amount being edited.
      const [draft, setDraft] = useState(null)
      const [saving, setSaving] = useState(false)
      const editing = draft !== null
      const openEdit = () => setDraft({
        currency, value: daily === null ? '' : money(daily, currency), dailyBudgetUsd: daily, valid: true,
      })
      const cancelEdit = () => setDraft(null)
      const editDaily = ({ target }) => {
        const { value, validity } = target
        const amount = Number(value)
        // Browsers also expose an incomplete number as an empty value.
        const valid = validity?.valid !== false && !validity?.badInput
          && (value === '' || (value.trim() !== '' && Number.isFinite(amount) && amount >= 0))
        const rate = draft.currency === 'cny' ? CNY_PER_USD : 1
        setDraft({ ...draft, value, valid, dailyBudgetUsd: value === '' ? null : amount / rate })
      }
      const saveBudget = async () => {
        if (saving || !draft?.valid) return
        setSaving(true)
        try {
          const body = JSON.stringify({ dailyBudgetUsd: draft.dailyBudgetUsd })
          const result = await requestJson('/budget', { method: 'POST', body })
          if (!result?.ok) throw new Error(t.budgetEditFailed)
          setDraft(null)
          onBudgetSaved?.({ manual: true })
          onToast?.(t.budgetEditSaved)
        } catch {
          onToast?.(t.budgetEditFailed, 'error')
        } finally {
          setSaving(false)
        }
      }

      return h('section', { className: 'vq-budget vq-stat', 'aria-label': t.budgetTitle },
        h('div', { className: 'vq-budget-head' },
          h('span', { className: 'vq-stat-title' }, t.budgetTitle),
          h('button', {
            type: 'button', className: 'vq-btn vq-btn--icon', onClick: editing ? cancelEdit : openEdit,
            disabled: saving, 'aria-expanded': editing,
            'aria-label': editing ? t.cancel : t.budgetEdit,
            title: editing ? t.cancel : t.budgetEdit,
          }, editing ? h(IconClose, { size: 15 }) : h(IconSliders, { size: 15 }))),
        h('div', { className: 'vq-money vq-stat-value' },
          h('strong', null, spent === null ? '—' : curSymbol + money(spent, currency)),
          h('span', { className: 'vq-total' }, hasBudget ? '/' + curSymbol + money(daily, currency) : t.noBudget)),
        h('div', { className: 'vq-meta' },
          measured ? h('span', null, t.usedPct(pct)) : hasBudget ? t.budgetUnreadable : t.budgetResetDaily,
          bar,
          remaining === null ? null : h('span', null, t.leftMoney(money(remaining, currency), curSymbol))),
        editing
          ? h('div', { className: 'vq-budget-edit' },
              h('div', { className: 'vq-field' },
                h('label', { htmlFor: 'vq-budget-daily' }, t.budgetDaily(moneySymbol(draft.currency))),
                h('input', {
                  id: 'vq-budget-daily', className: 'vq-input', type: 'number', min: 0, step: '0.01',
                  autoFocus: true, disabled: saving, 'aria-invalid': !draft.valid,
                  value: draft.value, onInput: editDaily, placeholder: t.budgetDailyPh,
                })),
              h('div', { className: 'vq-budget-edit-foot' },
                h('span', { className: 'vq-budget-edit-hint' }, t.budgetEditHint),
                h('button', { className: 'vq-btn vq-btn--primary', onClick: saveBudget, disabled: saving || !draft.valid, style: { height: '32px', fontSize: '12.5px' } }, saving ? t.working : t.budgetEditSave)))
          : null,
      )
    }

    // Keep the two charts and their sources available below the compact summary.
    function UsageDetails(props) {
      const { t, budget, info, items, currency, curSymbol, windowCap } = props
      const now = parseLocal(info?.nowLocal)
      const today = now ? t.dateLine(t.weekdayNames[new Date(Date.UTC(now.y, now.mo - 1, now.d)).getUTCDay()], now.mo, now.d) : ''
      const period = info?.insideValley ? info.currentValley : info?.nextValley
      const start = parseLocal(period?.startLocal)
      const end = parseLocal(period?.endsAtLocal)
      const hours = start && end ? (clockMs(end) - clockMs(start)) / 3_600_000 : 0
      const measured = (hostNumber(budget?.dailyBudgetUsd) ?? hostNumber(props.dailyBudgetUsd)) > 0 &&
        hostNumber(budget?.spentTodayUsd) !== null
      const samples = hostNumber(budget?.runSamples ?? props.estimate?.samples)
      const affordable = hostNumber(budget?.affordableTasks)
      const averageCost = hostNumber(budget?.averageRunCostUsd ?? props.estimate?.costUsd)
      // `averageRunCostUsd` is measured from real finished runs. Zero samples
      // means nothing has finished yet, so there is no average to show at all.
      const hasAverage = samples > 0 && Number.isFinite(averageCost) && averageCost > 0
      const days = dailySpend(items, info?.nowLocal)
      const weekTotal = days.reduce((sum, day) => sum + day.total, 0)
      const peak = days.reduce((max, day) => Math.max(max, day.total), 0)
      const missing = Array.isArray(info?.windows) && !info.windows.length
      const warning = missing ? t.noWindows : info?.hoursOrigin === 'fallback' ? t.sourceUnavailable : ''
      return h('details', { className: 'vq-insights' },
        h('summary', null,
          h(IconChevron, { className: 'vq-chev', size: 15 }), t.insights,
          warning ? h('span', { className: 'vq-warning' }, warning) : null,
          h('span', { className: 'vq-hero-date' }, today)),
        h('div', { className: 'vq-charts' },
          h('div', null,
            h(PriceBand, { t, info, nowMs: props.nowMs, syncedMs: props.syncedMs }),
            h('div', { className: 'vq-hero-stats' },
              hours > 0 ? h('span', null, t.duration(Number(hours.toFixed(2)), clockText(start), clockText(end))) : null,
              h('span', null, t.statQueued, ' ', String(props.activeCount), t.unitTask),
              h('span', null, t.statCost, ' ', props.perTask === null ? '—' : t.estimateCost(money(props.perTask, currency), curSymbol)),
              h('span', null, t.budgetResetDaily))),
          h('div', null,
            (hasAverage || measured) && h('div', { className: 'vq-estimate' },
              // Every number here is measured from runs that actually finished. With
              // no such run the block says so instead of dividing by a guess, which
              // is also why the affordable count disappears rather than reading 0.
              h('div', { className: 'vq-src' }, hasAverage ? t.estimateHistory(samples) : t.estimateNone),
              hasAverage && measured && affordable !== null
                ? h('div', { className: 'vq-v' },
                  h('span', null, t.affordablePre, h('em', null, String(Math.max(0, affordable))), t.affordableSuf))
                : null,
              hasAverage
                ? h('div', { className: 'vq-n' }, t.footnote(money(averageCost, currency), windowCap || '—', curSymbol))
                : null),
            h('div', { className: 'vq-spark' },
              h('div', { className: 'vq-spark-head' },
                h('span', null, t.spendTitle),
                h('span', null, t.spendTotal(money(weekTotal, currency), curSymbol))),
              h('div', { className: 'vq-spark-bars' },
                days.map(day => h('span', {
                  key: day.key,
                  className: 'vq-sb',
                  'data-today': day.isToday ? 'true' : undefined,
                  style: { height: `${peak > 0 ? Math.max(6, (day.total / peak) * 100) : 6}%` },
                  title: `${curSymbol}${money(day.total, currency)}`,
                }))),
              h('div', { className: 'vq-spark-days' },
                days.map(day => h('span', { key: day.key }, String(day.dayOfMonth))))),
          )))
    }
/* ------------------------------------------------------------------ */
    /* §4.4 queue card — table, rows, groups                               */
    /* ------------------------------------------------------------------ */

    /** `schedule-0007` → `#0007`; anything unrecognised keeps its tail. */
    function shortTaskId(id) {
      const raw = String(id ?? '').replace(/^[a-z-]*?(?=[0-9])/i, '')
      return raw ? `#${raw.slice(-4)}` : ''
    }

    function TaskRow(props) {
      const { t, item, nowLocal, curSymbol, currency } = props
      const status = item?.status ?? 'active'
      const delivery = item?.delivery ?? null
      const receipt = item?.receipt ?? null
      const sessionId = delivery?.targetSessionId ?? item?.sessionId ?? ''
      const title = props.labelOf(item?.title) || props.labelOf(item?.prompt) || '—'
      const expanded = props.expanded
      const confirming = props.confirming
      const paused = status === 'paused'
      const ended = status === 'ended'

      let when = ''
      if (ended) when = delivery?.deliveredAtLocal ? slotText(t, delivery.deliveredAtLocal, nowLocal) : t.neverDelivered
      else if (paused) when = t.pausedNote
      else when = slotText(t, item?.scheduledAtLocal, nowLocal)

      let cost = ''
      if (ended) {
        const actual = Number(receipt?.costUsd)
        cost = Number.isFinite(actual) ? `${curSymbol}${money(actual, currency)}` : ''
      } else if (typeof props.estimatePerTask === 'number' && Number.isFinite(props.estimatePerTask)) {
        cost = t.estimateCost(money(props.estimatePerTask, currency), curSymbol)
      }

      const meta = []
      if (item?.cwd) meta.push({ key: 'cwd', k: t.cwdLabel, v: item.cwd, mono: true })
      if (item?.agentPreset) meta.push({ key: 'preset', k: t.presetLabel, v: item.agentPreset, mono: true })
      // The stored selection is a route key; the row says which model it is and
      // which supplier serves it instead of pasting the key.
      if (item?.model) meta.push({ key: 'model', k: t.modelLabel, v: modelText(t, item.model), mono: false })
      if (item?.permission) meta.push({ key: 'permission', k: t.permissionLabel, v: permissionText(t, item.permission), mono: false })
      if (item?.scheduledAtLocal) meta.push({ key: 'scheduled', k: t.scheduledLabel, v: slotText(t, item.scheduledAtLocal, nowLocal), mono: true })
      if (ended) {
        if (receipt?.state) meta.push({ key: 'receipt', k: t.colStatus, v: t.receipt[receipt.state] ?? t.receipt.unknown, mono: false })
        if (delivery?.deliveredAtLocal) meta.push({ key: 'delivered', k: t.deliveredLabel, v: slotText(t, delivery.deliveredAtLocal, nowLocal), mono: true })
        if (sessionId) meta.push({ key: 'session', k: t.deliveredLabel, v: t.deliveredTo(shortSessionId(sessionId)), mono: true })
        if (Number.isFinite(Number(receipt?.costUsd))) meta.push({ key: 'cost', k: t.costLabel, v: `${curSymbol}${money(receipt.costUsd, currency)}`, mono: true })
      }
      if (props.failure) meta.push({ key: 'failure', k: t.colStatus, v: props.failure, mono: false })

      const actions = []
      if (confirming) {
        actions.push(h(LinkButton, { key: 'confirm', tone: 'danger', onClick: props.onConfirmCancel }, ended ? t.confirmDelete : t.confirmRemove))
        actions.push(h(LinkButton, { key: 'back', onClick: props.onAskCancelBack }, t.back))
      } else {
        if (!ended) {
          actions.push(h(LinkButton, {
            key: 'flip',
            icon: paused ? IconPlay : IconPause,
            className: paused ? 'vq-resume' : 'vq-pause',
            'aria-label': paused ? t.resume : t.pause,
            onClick: paused ? props.onResume : props.onPause,
          }, paused ? t.resume : t.pause))
        }
        actions.push(h(LinkButton, {
          key: 'cancel',
          tone: 'danger',
          icon: IconTrash,
          'aria-label': ended ? t.del : t.remove,
          onClick: props.onAskCancel,
        }, ended ? t.del : t.remove))
      }

      return h('div', {
        className: `vq-trow${expanded ? ' is-open' : ''}${props.isNew ? ' vq-new' : ''}`,
        'data-id': item?.id ?? '',
      },
        h('button', {
          type: 'button', className: 'vq-task', 'aria-expanded': expanded,
          'aria-label': (expanded ? t.detailHide : t.detail) + ' · ' + title,
          title, onClick: props.onToggle,
        }, h(IconChevron, { className: 'vq-chev' }),
        h('span', { className: 'vq-tname' }, title),
        h('span', { className: 'vq-tid' }, shortTaskId(item?.id) || '—')),
        h('div', { className: 'vq-cell vq-mono vq-k-time' }, when),
        h('div', { className: 'vq-cell vq-k-status' }, h(StatusTag, { t, status })),
        h('div', { className: 'vq-cell vq-mono vq-right vq-k-cost' }, cost || '—'),
        h('div', { className: 'vq-row-actions' }, actions),
        expanded
          ? h('div', { className: 'vq-detail' },
            h('p', { className: 'vq-detail-prompt' }, item?.prompt ?? '—'),
            meta.length > 0
              ? h('div', { className: 'vq-meta-grid' }, meta.map(entry => h('div', { key: entry.key, className: 'vq-meta-item' },
                h('span', { className: 'vq-k' }, entry.k),
                h('span', { className: `vq-v${entry.mono ? ' vq-mono' : ''}` }, entry.v))))
              : null,
            h('div', { className: 'vq-detail-actions' },
              sessionId
                ? h(Button, { variant: 'ghost', icon: IconExternal, onClick: () => props.onOpenSession(sessionId) }, t.openSession)
                : null,
              !ended
                ? h(Button, { variant: 'ghost', icon: IconSliders, 'aria-expanded': props.retaskOpen ? 'true' : 'false', onClick: props.onRetask }, t.retask)
                : null),
            props.retaskOpen
              ? h('div', { className: 'vq-retask' },
                h('div', { className: 'vq-retask-fields' },
                  h(Field, { label: t.retaskModel },
                    h(Select, {
                      label: t.retaskModel,
                      value: props.draftModel,
                      options: [{ value: '', name: t.followHost }, ...modelGroups(t, props.modelOptions)],
                      onChange: event => props.onDraftModel(event.target.value),
                    })),
                  h(Field, { label: t.retaskPermission },
                    h(Select, {
                      label: t.retaskPermission,
                      value: props.draftPermission,
                      options: [{ value: '', name: t.followHost }, ...permissionChoices(t, props.permissionOptions)],
                      onChange: event => props.onDraftPermission(event.target.value),
                    }))),
                h('p', { className: 'vq-hint' }, t.retaskHint),
                h('div', { className: 'vq-detail-actions' },
                  h(Button, { variant: 'primary', onClick: props.onSaveRetask }, t.retaskSave),
                  h(Button, { variant: 'ghost', onClick: props.onCancelRetask }, t.retaskCancel)))
              : null)
          : null,
      )
    }

    function EmptyState(props) {
      const { t, kind } = props
      const body = kind === 'live'
        ? { title: t.emptyLiveTitle, text: t.emptyLiveBody, cta: t.emptyLiveCta }
        : kind === 'ended'
          ? { title: t.emptyEndedTitle, text: t.emptyEndedBody, cta: '' }
          : { title: t.emptyAllTitle, text: t.emptyAllBody, cta: t.emptyAllCta }
      return h('div', { className: 'vq-empty' },
        h('div', { className: 'vq-empty-icon' }, h(IconClock, { size: 20 })),
        h('h3', null, props.loading ? t.loading : body.title),
        h('p', null, body.text),
        body.cta && !props.loading ? h(Button, { variant: 'primary', onClick: props.onAdd }, body.cta) : null)
    }

    function QueueTable(props) {
      const { t, items, counts, tab, endedOpen, curSymbol, currency } = props
      const live = items.filter(item => item?.status !== 'ended')
      const ended = items.filter(item => item?.status === 'ended')
      const shown = tab === 'ended' ? ended : tab === 'live' ? live : live
      const emptyKind = tab === 'ended' ? 'ended' : tab === 'live' ? 'live' : 'all'
      const showEmpty = tab === 'ended' ? ended.length === 0 : tab === 'live' ? live.length === 0 : items.length === 0
      // The empty state is where the only in-card "加入任务" button lived, so the
      // first queued task used to take it away and leave the topbar as the only
      // way in. The card is where you look after reading the list, so it keeps a
      // permanent entry of its own (`itemAddMore` in §4 of the audit).
      const showAddMore = items.length > 0
      const tabs = [
        { key: 'all', label: t.tabAll, count: counts.all },
        { key: 'live', label: t.tabLive, count: counts.live },
        { key: 'ended', label: t.tabEnded, count: counts.ended },
      ]

      const rowFor = item => h(TaskRow, {
        key: item.id,
        t,
        item,
        nowLocal: props.nowLocal,
        labelOf: props.labelOf,
        estimatePerTask: props.estimatePerTask,
        curSymbol: props.curSymbol,
        currency: props.currency,
        isNew: props.newIds.includes(item.id),
        expanded: props.expandedId === item.id,
        confirming: props.confirmingId === item.id,
        retaskOpen: props.retaskId === item.id,
        draftModel: props.draftModel,
        draftPermission: props.draftPermission,
        modelOptions: props.modelOptions,
        permissionOptions: props.permissionOptions,
        failure: props.failures?.[item.id],
        onToggle: () => props.onToggleDetail(item.id),
        onPause: () => props.onFlip(item.id, 'pause'),
        onResume: () => props.onFlip(item.id, 'resume'),
        onAskCancel: () => props.onAskCancel(item.id),
        onAskCancelBack: props.onAskCancelBack,
        onConfirmCancel: () => props.onCancel(item.id),
        onOpenSession: props.onOpenSession,
        onRetask: () => props.onRetask(item.id),
        onDraftModel: props.onDraftModel,
        onDraftPermission: props.onDraftPermission,
        onSaveRetask: () => props.onSaveRetask(item.id),
        onCancelRetask: props.onCancelRetask,
      })

      return h('section', { className: 'vq-card vq-queue', 'aria-labelledby': 'vq-queue-title' },
        h('div', { className: 'vq-queue-head' },
          h('div', { className: 'vq-queue-title' },
            h('h2', { id: 'vq-queue-title' }, t.queue),
            h('span', { className: 'vq-badge' }, String(counts.all)),
            showAddMore
              ? h(Button, {
                variant: 'ghost',
                className: 'vq-addmore',
                'aria-label': t.addMore,
                title: t.addMore,
                icon: IconPlus,
                onClick: props.onAdd,
              }, t.addMore)
              : null),
          h('div', { className: 'vq-tabs', role: 'tablist', style: { '--vq-tab': tabs.findIndex(entry => entry.key === tab) } },
            tabs.map(entry => h('button', {
              key: entry.key,
              type: 'button',
              role: 'tab',
              className: 'vq-tab',
              'aria-selected': tab === entry.key ? 'true' : 'false',
              onClick: () => props.onTab(entry.key),
            }, entry.label, h('span', { className: 'vq-c' }, String(entry.count)))))),
        h('div', { className: 'vq-table', role: 'table' },
          h('div', { className: 'vq-trow vq-thead', role: 'row' },
            h('span', { role: 'columnheader' }, t.colTask),
            h('span', { role: 'columnheader' }, t.colTime),
            h('span', { role: 'columnheader' }, t.colStatus),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colCost),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colActions)),
          showEmpty
            ? h(EmptyState, { t, kind: emptyKind, loading: props.loading, onAdd: props.onAdd })
            : h('div', { className: 'vq-tbody', role: 'rowgroup' }, shown.map(rowFor)),
          tab === 'all' && ended.length > 0
            ? h('div', null,
              h('button', {
                type: 'button',
                className: 'vq-group-head',
                'aria-expanded': endedOpen ? 'true' : 'false',
                'aria-controls': 'vq-ended-rows',
                onClick: props.onToggleEnded,
              },
                h(IconChevron, { size: 13, className: 'vq-chev' }),
                h('span', null, t.endedGroup(ended.length)),
                h('span', { className: 'vq-spacer' }),
                h('span', { className: 'vq-more' }, endedOpen ? t.collapse : t.expand)),
              endedOpen
                ? h('div', { className: 'vq-tbody', id: 'vq-ended-rows', role: 'rowgroup' }, ended.map(rowFor))
                : null)
            : null),
        props.loading && items.length === 0
          ? null
          : h('div', { className: 'vq-queue-foot' },
            h('div', { className: 'vq-foot-side' },
              h('span', { className: 'vq-ok' }, h('span', { className: 'vq-dot' }), t.footConnected),
              h('span', { className: 'vq-sync' }, t.footSync(props.lastSync || '--:--:--')),
              h('div', { className: 'vq-foot-tools' },
                h(LinkButton, { onClick: props.onRepair, disabled: props.busy }, t.repair),
                h(LinkButton, { onClick: props.onAskClear, disabled: props.busy || counts.live === 0 }, t.clear),
                h(LinkButton, { onClick: props.onTogglePreview, 'aria-expanded': props.previewOpen ? 'true' : 'false' }, t.preview))),
            h('span', { className: 'vq-foot-hint' }, t.footHint)),
        props.previewOpen
          ? h('div', { className: 'vq-strip' },
            h('span', null, t.previewTitle),
            h('input', {
              className: 'vq-input',
              type: 'number',
              min: 1,
              max: 50,
              'aria-label': t.previewCount,
              value: props.previewCount,
              onChange: event => props.onPreviewCount(event.target.value),
            }),
            h(Button, { onClick: props.onPreview, disabled: props.busy }, t.previewRun),
            props.previewResult
              ? h('span', {
                className: 'vq-inline-result',
                'data-tone': props.previewResult.code ? 'error' : undefined,
              }, props.previewResult.text)
              : h('span', { className: 'vq-hint' }, t.previewHint))
          : null,
        props.clearing
          ? h('div', { className: 'vq-strip' },
            h('span', null, t.clearQuestion(counts.live)),
            h(Button, { onClick: props.onConfirmClear, disabled: props.busy }, t.confirmClear),
            h(Button, { variant: 'ghost', onClick: props.onCancelClear, disabled: props.busy }, t.cancel))
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* §4.5 add-task dialog                                                */
    /* ------------------------------------------------------------------ */

    function AddDialog(props) {
      const { t } = props
      if (!props.open) return null
      const workspaces = Array.isArray(props.workspaces) ? props.workspaces : []
      const workspaceOptions = [{ value: '', name: t.workspaceFollowHost }]
      for (const entry of workspaces) {
        const path = typeof entry?.path === 'string' ? entry.path : ''
        if (path === '') continue
        const name = typeof entry?.title === 'string' && entry.title !== '' ? entry.title : path
        workspaceOptions.push({ value: path, name })
      }
      // A path the list does not carry (a workspace deleted since it was picked,
      // or a directory typed before the picker existed) still has to stay
      // selectable, or the form would silently switch it back to the default.
      if (props.cwd !== '' && !workspaceOptions.some(option => option.value === props.cwd)) {
        workspaceOptions.push({ value: props.cwd, name: props.cwd })
      }
      const cwdHint = props.cwd !== ''
        ? t.workspacePathLine(props.cwd)
        : workspaces.length === 0
          ? t.workspaceEmptyHint
          : props.defaultDirectory
            ? t.workspaceDefaultLine(props.defaultDirectory)
            : t.panelInheritHint
      const close = event => {
        if (event.key === 'Escape') {
          event.stopPropagation?.()
          props.onClose()
        }
      }
      return h('div', {
        className: 'vq-overlay',
        onMouseDown: event => {
          if (event.target === event.currentTarget) props.onClose()
        },
        onKeyDown: close,
      },
        h('div', {
          className: 'vq-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'vq-dialog-title',
        },
          h('div', { className: 'vq-dialog-head' },
            h('h2', { id: 'vq-dialog-title' }, t.dialogTitle),
            h('p', null, t.dialogSub),
            h('p', { className: 'vq-dialog-next' },
              props.nextSlotText,
              props.estimatePerTask ? ` · ${props.estimatePerTask}` : ''),
            h('button', {
              type: 'button',
              className: 'vq-dialog-close',
              'aria-label': t.close,
              onClick: props.onClose,
            }, h(IconClose, { size: 15 }))),
          h('div', { className: 'vq-dialog-body' },
            h(Field, { label: t.nameLabel, invalid: props.nameInvalid, error: t.nameRequired },
              h('input', {
                className: 'vq-input',
                id: 'vq-task-name',
                value: props.title,
                placeholder: t.namePlaceholder,
                maxLength: 80,
                autoFocus: true,
                'aria-invalid': props.nameInvalid ? 'true' : undefined,
                onInput: event => props.onTitle(event.target.value),
                onChange: event => props.onTitle(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter') {
                    event.preventDefault?.()
                    props.onSubmit()
                  }
                },
              })),
            h(Field, { label: t.promptLabel, invalid: props.promptInvalid, error: t.promptRequired },
              h('textarea', {
                className: 'vq-textarea',
                id: 'vq-task-prompt',
                value: props.prompt,
                placeholder: t.promptPlaceholder,
                'aria-invalid': props.promptInvalid ? 'true' : undefined,
                onInput: event => props.onPrompt(event.target.value),
                onChange: event => props.onPrompt(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault?.()
                    props.onSubmit()
                  }
                },
              })),
            h('div', null,
              h(Field, { label: t.cwdLabel, invalid: props.cwdInvalid, error: t.workspaceRequired },
                h(Select, {
                  label: t.cwdLabel,
                  value: props.cwd,
                  options: workspaceOptions,
                  onChange: event => props.onCwd(event.target.value),
                })),
              h('p', { className: 'vq-hint vq-focused-hint' }, cwdHint),
              props.workspaceFormOpen
                ? h('div', { className: 'vq-ws-new' },
                  h('div', { className: 'vq-field' },
                    h('span', { className: 'vq-label' }, t.workspacePathLabel),
                    h('div', { className: 'vq-ws-row' },
                      h('input', {
                        className: 'vq-input',
                        value: props.newWorkspacePath,
                        placeholder: t.workspacePathPlaceholder,
                        spellcheck: 'false',
                        'aria-label': t.workspacePathLabel,
                        onInput: event => props.onNewWorkspacePath(event.target.value),
                        onChange: event => props.onNewWorkspacePath(event.target.value),
                      }),
                      props.canPickDirectory
                        ? h(Button, { variant: 'ghost', onClick: props.onPickDirectory, disabled: props.busy }, t.workspaceBrowse)
                        : null)),
                  h('div', { className: 'vq-field' },
                    h('span', { className: 'vq-label' }, t.workspaceNameLabel),
                    h('input', {
                      className: 'vq-input',
                      value: props.newWorkspaceName,
                      placeholder: t.workspaceNamePlaceholder,
                      spellcheck: 'false',
                      'aria-label': t.workspaceNameLabel,
                      onInput: event => props.onNewWorkspaceName(event.target.value),
                      onChange: event => props.onNewWorkspaceName(event.target.value),
                    })),
                  h('div', { className: 'vq-ws-actions' },
                    h(Button, { variant: 'ghost', onClick: props.onCancelWorkspace, disabled: props.busy }, t.workspaceCancel),
                    h(Button, { variant: 'primary', onClick: props.onCreateWorkspace, disabled: props.busy }, t.workspaceCreate)),
                  h('p', { className: 'vq-hint vq-focused-hint' }, t.workspaceNewHint))
                : h('div', { className: 'vq-ws-add' },
                  h(LinkButton, { onClick: props.onOpenWorkspaceForm }, t.workspaceNew))),
            h('div', null,
              h('button', {
                type: 'button',
                className: 'vq-pin-toggle',
                'aria-expanded': props.pinOpen ? 'true' : 'false',
                onClick: props.onTogglePin,
              }, h(IconChevron, { size: 13 }), t.pinToggle),
              props.pinOpen
                ? h('div', { className: 'vq-pin-fields' },
                  h(Field, { label: t.modelLabel },
                    h(Select, {
                      label: t.modelLabel,
                      value: props.model,
                      options: [{ value: '', name: t.followHost }, ...modelGroups(t, props.modelOptions)],
                      onChange: event => props.onModel(event.target.value),
                    })),
                  h(Field, { label: t.permissionLabel },
                    h(Select, {
                      label: t.permissionLabel,
                      value: props.permission,
                      options: [{ value: '', name: t.followHost }, ...permissionChoices(t, props.permissionOptions)],
                      onChange: event => props.onPermission(event.target.value),
                    })),
                  h('p', { className: 'vq-hint vq-focused-hint' }, t.pinHint))
                : null)),
          h('div', { className: 'vq-dialog-foot' },
            h('span', { className: 'vq-left' }, props.roomText),
            h('span', { className: 'vq-right' },
              h(Button, { variant: 'ghost', onClick: props.onClose }, t.cancel),
              h(Button, { variant: 'primary', onClick: props.onSubmit, disabled: props.busy }, t.submit)))),
      )
    }

    function Toast(props) {
      const notice = props.notice
      return h('div', {
        className: 'vq-toast',
        role: 'status',
        'aria-live': 'polite',
        'data-show': notice && notice.text ? 'true' : 'false',
        'data-tone': notice?.tone ?? undefined,
      }, h('span', { className: 'vq-dot' }), h('span', null, notice?.text ?? ''))
    }
/* ------------------------------------------------------------------ */
    /* §5 page — state, polling, and the two halves of the DOM             */
    /* ------------------------------------------------------------------ */

    function readPalette() {
      try {
        const stored = window.localStorage?.getItem(PALETTE_KEY)
        if (PALETTES.includes(stored)) return stored
      } catch {
        /* Preferences can be disabled in the host webview. */
      }
      return 'island'
    }

    function readTheme() {
      try {
        const stored = window.localStorage?.getItem(THEME_KEY)
        return stored === 'light' ? 'light' : 'dark'
      } catch {
        return 'dark'
      }
    }

    function rememberPreference(key, value) {
      try {
        window.localStorage?.setItem(key, value)
      } catch {
        /* a host that blocks storage still gets a usable toggle */
      }
    }

    /**
     * The currency the price band reads in. An explicit choice wins; with no
     * choice on record the panel prices in whatever the interface speaks, so
     * an English host never opens on ¥ by accident.
     * @param {any} ctx - Client context, for the host locale.
     * @returns {'cny'|'usd'} Stored choice, else the locale's own currency.
     */
    function readCurrency(ctx) {
      try {
        const stored = window.localStorage?.getItem(CURRENCY_KEY)
        if (stored === 'cny' || stored === 'usd') return stored
      } catch {
        /* a host that blocks storage falls through to the locale default */
      }
      const locale = String(ctx?.locale?.getLocale?.() ?? 'zh-CN').toLowerCase()
      return locale.startsWith('en') ? 'usd' : 'cny'
    }

    /**
     * How long this panel may go before it reads the queue again.
     *
     * One fixed interval made the panel wrong at both ends: 15 s is far too slow
     * while a run is in flight — its row, its bill and today's spend all move within
     * seconds — and the minute before a window turns over is exactly where a number
     * that old gets read as a number that is wrong. Everywhere else nothing changes
     * for minutes, and reading faster would only cost the Host work for pixels that
     * would not move.
     *
     * @param {object|null} snapshot - Last `/state` payload, or null before the first.
     * @returns {number} Milliseconds until the next read.
     */
    function pollDelay(snapshot) {
      const items = Array.isArray(snapshot?.queue?.items) ? snapshot.queue.items : []
      if (items.some(item => item?.status === 'active')) return POLL_BUSY_MS
      const hostWindow = snapshot?.window ?? null
      const seconds = hostWindow?.insideValley === true
        ? hostNumber(hostWindow?.currentValley?.secondsRemaining)
        : hostNumber(hostWindow?.nextValley?.secondsUntilStart)
      // Zero is the turnover itself: keep reading fast until the Host reports the new
      // window. A Host that sent no countdown falls through to the calm cadence.
      if (seconds !== null && seconds <= POLL_EDGE_SECONDS) return POLL_EDGE_MS
      return POLL_MS
    }

    function ValleyIcon(props) {
      const size = props?.size ?? 24
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false',
      },
        h('path', { d: 'M20.2 14.2A8.2 8.2 0 0 1 9.8 3.8 8.2 8.2 0 1 0 20.2 14.2Z' }),
        h('path', { d: 'M6.4 18.6h4.2M12.6 18.6h1.8M16.2 18.6h1.4' }),
      )
    }

    function ValleyQueuePage(props) {
      const ctx = props?.ctx
      const t = copyFor(ctx)
      const [payload, setPayload] = useState(null)
      const [error, setError] = useState('')
      const [fetchError, setFetchError] = useState('')
      const [notice, setNotice] = useState(null)
      const showToast = (text, tone = 'ok') => setNotice({ text, tone })
      const [busy, setBusy] = useState('')
      const [spinning, setSpinning] = useState(false)
      const [nowMs, setNowMs] = useState(() => Date.now())
      const [syncedMs, setSyncedMs] = useState(() => Date.now())
      const [newIds, setNewIds] = useState([])
      // Bumped once the model catalog answers: a Host that sends route ids only
      // would otherwise keep the generated key on screen until the next poll.
      const [catalogPaint, setCatalogPaint] = useState(0)

      const [theme, setTheme] = useState(readTheme)
      const [palette, setPalette] = useState(readPalette)
      const [currency, setCurrency] = useState(() => readCurrency(ctx))
      const [formOpen, setFormOpen] = useState(false)
      const [title, setTitle] = useState('')
      const [prompt, setPrompt] = useState('')
      const [model, setModel] = useState('')
      const [permission, setPermission] = useState('')
      const [cwd, setCwd] = useState('')
      const [cwdInvalid, setCwdInvalid] = useState(false)
      const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false)
      const [newWorkspacePath, setNewWorkspacePath] = useState('')
      const [newWorkspaceName, setNewWorkspaceName] = useState('')
      const [pinOpen, setPinOpen] = useState(false)
      const [fieldError, setFieldError] = useState('')

      const [tab, setTab] = useState('all')
      const [endedOpen, setEndedOpen] = useState(false)
      const [expandedId, setExpandedId] = useState('')
      const [confirmingId, setConfirmingId] = useState('')
      const [retaskId, setRetaskId] = useState('')
      const [draftModel, setDraftModel] = useState('')
      const [draftPermission, setDraftPermission] = useState('')
      const [clearing, setClearing] = useState(false)
      const [previewOpen, setPreviewOpen] = useState(false)
      const [previewCount, setPreviewCount] = useState('1')
      const [previewResult, setPreviewResult] = useState(null)

      const inFlight = useRef(null)
      const payloadRef = useRef(null)
      // Reads are numbered: a manual refresh must describe the instant the user
      // clicked, so it never rides a poll that started before the click, and the
      // newest answer wins — an older one is dropped instead of overwriting it.
      const seqRef = useRef(0)
      // When the panel may read again, kept as an instant rather than an interval so
      // the cadence can follow the queue (see `pollDelay`).
      const pollDueRef = useRef(0)
      const spinTimer = useRef(null)
      // The instant the countdown on screen reaches zero, so the panel re-asks the
      // Host right then instead of waiting up to a poll for the window to turn over.
      const dueRef = useRef({ at: 0, fired: false })

      /* -- data ------------------------------------------------------- */

      /* The next instant this panel has to look again: the moment the window it is
         counting down reaches zero. A Host that sent neither countdown gets none,
         and a countdown already at zero means "no such instant", not "due now" —
         arming that would re-poll on every tick forever. */
      const armDue = (snapshot, anchor) => {
        const hostWindow = snapshot?.window ?? null
        const inside = hostWindow?.insideValley === true && Boolean(hostWindow.currentValley)
        const seconds = inside
          ? hostNumber(hostWindow.currentValley.secondsRemaining)
          : hostNumber(hostWindow?.nextValley?.secondsUntilStart)
        dueRef.current = seconds === null || seconds <= 0
          ? { at: 0, fired: false }
          : { at: anchor + seconds * 1000, fired: false }
      }

      const refresh = useCallback(options => {
        // A poll shares whatever read is already out. A manual refresh never does:
        // it has to describe the instant it was clicked, so a read that started
        // before the click cannot answer it — and one that lands afterwards may not
        // put the older payload back on screen either, which is what `seq` guards.
        const manual = options === true || options?.manual === true
        if (inFlight.current && !manual) return inFlight.current.promise
        const seq = ++seqRef.current
        const startedAt = Date.now()
        const read = (async () => {
          try {
            const next = await requestJson('/state', { timeoutMs: STATE_TIMEOUT_MS })
            if (seq !== seqRef.current) return true
            const previous = payloadRef.current
            const before = new Set((previous?.queue?.items ?? []).map(item => item?.id))
            const added = (next?.queue?.items ?? [])
              .map(item => item?.id)
              .filter(id => id && !before.has(id))
            // The payload describes the instant the Host sampled it, which sits
            // somewhere inside this request. Anchoring on the midpoint halves the
            // error whichever way the round trip went, and one anchor for both the
            // payload's clock and the countdown keeps every number on the panel in
            // step with every other one.
            const anchor = startedAt + Math.round((Date.now() - startedAt) / 2)
            payloadRef.current = next
            setPayload(next)
            setSyncedMs(anchor)
            setNowMs(anchor)
            setNewIds(added)
            setFetchError('')
            setError('')
            armDue(next, anchor)
            // The cadence follows what was just read, not a fixed interval.
            pollDueRef.current = Date.now() + pollDelay(next)
            return true
          } catch (failure) {
            if (seq !== seqRef.current) return false
            // A network failure carries the browser's own English message and no
            // code, so the generic wording is the honest thing to show.
            setFetchError(failureText(t, failure))
            // Back off to the calm cadence: a Host that is failing should not be
            // hammered, and the panel already says it could not read.
            pollDueRef.current = Date.now() + POLL_MS
            return false
          } finally {
            if (inFlight.current?.seq === seq) inFlight.current = null
          }
        })()
        inFlight.current = { seq, promise: read }
        return read
      }, [])

      useEffect(() => {
        refresh()
      }, [refresh])

      useEffect(() => {
        const timer = setInterval(() => {
          const at = Date.now()
          setNowMs(at)
          const due = dueRef.current
          // Zero is the one moment the panel must not wait for the next read: the
          // Host's answer changes shape there (window over, next one opened).
          if (due.at > 0 && !due.fired && at >= due.at) {
            due.fired = true
            refresh()
            return
          }
          // Otherwise read when the payload on screen has aged past its own cadence.
          // Deciding here, on the same tick that moves the countdown, keeps the
          // panel's clock and its data on one timer instead of two that drift apart.
          if (at >= pollDueRef.current) refresh()
        }, TICK_MS)
        return () => clearInterval(timer)
      }, [refresh])

      /* A backgrounded tab throttles its timers, so coming back to it can show a
         countdown minutes out of date. Ask again the moment it is looked at. */
      useEffect(() => {
        const wake = () => {
          if (document.visibilityState === 'hidden') return
          refresh()
        }
        // Neither listener is assumed: the test harness runs this page against a
        // document stub that has no events at all.
        document.addEventListener?.('visibilitychange', wake)
        window.addEventListener?.('focus', wake)
        return () => {
          document.removeEventListener?.('visibilitychange', wake)
          window.removeEventListener?.('focus', wake)
        }
      }, [refresh])

      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(null), NOTICE_MS)
        return () => clearTimeout(timer)
      }, [notice])

      /* The spinner stops on a timer of its own; a slow read must not leave it
         firing into a panel that is already gone. */
      useEffect(() => () => clearTimeout(spinTimer.current), [])

      useEffect(() => { rememberPreference(THEME_KEY, theme) }, [])

      /* -- actions ---------------------------------------------------- */

      // Persist explicit choices immediately, even if the panel is closed in the same tick.
      const toggleTheme = () => {
        const next = theme === 'dark' ? 'light' : 'dark'
        setTheme(next)
        rememberPreference(THEME_KEY, next)
      }

      const choosePalette = value => {
        setPalette(value)
        rememberPreference(PALETTE_KEY, value)
      }

      const toggleCurrency = () => {
        const next = currency === 'cny' ? 'usd' : 'cny'
        setCurrency(next)
        rememberPreference(CURRENCY_KEY, next)
      }

      const fail = (failure, fallback) => {
        // A known refusal code becomes the panel's own wording; anything else is
        // reported as the caller's already-localized fallback.
        const text = failure && typeof failure.code === 'string' && t.errors[failure.code]
          ? t.errors[failure.code]
          : fallback
        setError(text)
        setNotice({ tone: 'error', text })
      }

      const manualRefresh = () => {
        const clickedAt = Date.now()
        setSpinning(true)
        // refresh() reports its own outcome instead of throwing: a failed read is
        // already worded in the panel's own fetch error, and toasting "refreshed ·
        // up to date" over it would contradict the error line right below.
        refresh({ manual: true })
          .then(ok => {
            // Shown the moment the answer lands: holding it back for the length of
            // the spinner animation made a 30 ms read feel like a 700 ms one, and it
            // also pushed a line into the page, which moved everything on it.
            if (ok) setNotice({ tone: 'ok', text: t.refreshed })
            // The icon turns once per SPIN_TURN_MS, so it stops on a whole turn: a
            // fast read shows one short complete rotation instead of a quarter of
            // one that snaps back to where it started.
            const turned = (Date.now() - clickedAt) % SPIN_TURN_MS
            clearTimeout(spinTimer.current)
            spinTimer.current = setTimeout(() => setSpinning(false), SPIN_TURN_MS - turned)
          })
          .catch(() => setSpinning(false))
      }

      const openForm = () => {
        setFormOpen(true)
        setFieldError('')
      }

      const closeForm = () => {
        setFormOpen(false)
        setFieldError('')
      }

      const submit = async () => {
        if (busy) return
        if (title.trim() === '') {
          setFieldError('name')
          return
        }
        if (prompt.trim() === '') {
          setFieldError('prompt')
          return
        }
        setBusy('enqueue')
        setFieldError('')
        try {
          const body = { tasks: [{ prompt: prompt.trim(), title: title.trim() }] }
          if (model) body.tasks[0].model = model
          if (permission) body.tasks[0].permission = permission
          // The Host route has no Session to inherit from, so the workspace has
          // to travel with the request or the task runs in the Host default.
          if (cwd.trim() !== '') body.cwd = cwd.trim()
          const result = await requestJson('/enqueue', { method: 'POST', body: JSON.stringify(body) })
          if (result?.result?.code) {
            const text = describeFailure(t, result.result.code)
            setError(text)
            setNotice({ tone: 'error', text })
            return
          }
          const first = result?.result?.scheduled?.[0] ?? null
          const when = first?.scheduledAtLocal ? slotText(t, first.scheduledAtLocal, info?.nowLocal) : ''
          const partial = Number(result?.result?.shortfall) || 0
          if (partial > 0) {
            setNotice({ tone: 'ok', text: t.addedPartial(Number(result?.result?.scheduledCount) || 1, partial) })
          } else {
            setNotice({ tone: 'ok', text: when ? t.added(when) : t.addedSimple })
          }
          setTitle('')
          setPrompt('')
          setModel('')
          setPermission('')
          setCwd('')
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          setPinOpen(false)
          setPreviewResult(null)
          setFormOpen(false)
          setTab('all')
          await refresh()
        } catch (failure) {
          fail(failure, t.actionFailed)
        } finally {
          setBusy('')
        }
      }

      const openWorkspaceForm = () => {
        setWorkspaceFormOpen(true)
        setCwdInvalid(false)
      }

      const closeWorkspaceForm = () => {
        setWorkspaceFormOpen(false)
        setNewWorkspacePath('')
        setNewWorkspaceName('')
      }

      const pickDirectory = async () => {
        if (busy) return
        setBusy('pick-directory')
        try {
          // The Host owns the native chooser; a cancelled dialog just returns ''
          // and leaves the typed path alone.
          const result = await requestJson('/pick-directory', { method: 'POST', body: JSON.stringify({}) })
          const picked = typeof result?.path === 'string' ? result.path : ''
          if (picked !== '') setNewWorkspacePath(picked)
        } catch (failure) {
          fail(failure, t.workspacePickFailed)
        } finally {
          setBusy('')
        }
      }

      const createWorkspace = async () => {
        if (busy) return
        const target = newWorkspacePath.trim()
        if (target === '') {
          setNotice({ tone: 'error', text: t.workspaceRequired })
          return
        }
        setBusy('workspace')
        try {
          const result = await requestJson('/workspace', {
            method: 'POST',
            body: JSON.stringify({ path: target, title: newWorkspaceName.trim() }),
          })
          const created = result?.workspace ?? null
          const path = typeof created?.path === 'string' && created.path !== '' ? created.path : target
          const name = typeof created?.title === 'string' && created.title !== '' ? created.title : path
          setCwd(path)
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          showToast(t.workspaceCreated(name))
          // The picker's option list comes from /state, so re-poll before the
          // new workspace can be selected by name.
          await refresh()
        } catch (failure) {
          const base = typeof t.errors?.[failure?.code] === 'string' ? t.errors[failure.code] : t.workspaceCreateFailed
          // Prefer the panel's own phrasing of a known reason; fall back to the
          // Host's sentence only when the panel has nothing better to say.
          const reason = typeof failure?.reason === 'string' ? t.workspaceReasons?.[failure.reason] : undefined
          const text = reason ? `${base}：${reason}` : failure?.detail ? `${base}：${failure.detail}` : base
          setError(text)
          setNotice({ tone: 'error', text })
        } finally {
          setBusy('')
        }
      }

      const cancel = async id => {
        setBusy('cancel')
        try {
          const result = await requestJson('/cancel', { method: 'POST', body: JSON.stringify({ ids: [id] }) })
          const deleted = Array.isArray(result?.result?.deleted) ? result.result.deleted : []
          if (deleted.length === 0) {
            setNotice({ tone: 'error', text: result?.result?.code ? describeFailure(t, result.result.code) : t.cancelFailed })
          } else {
            setNotice({ tone: 'ok', text: t.cancelled })
          }
          setConfirmingId('')
          setExpandedId('')
          await refresh()
        } catch (failure) {
          fail(failure, t.cancelFailed)
        } finally {
          setBusy('')
        }
      }

      const flip = async (id, action) => {
        setBusy(action)
        try {
          const result = await requestJson(`/${action}`, { method: 'POST', body: JSON.stringify({ ids: [id] }) })
          if (result?.result?.code) {
            setNotice({ tone: 'error', text: describeFailure(t, result.result.code) })
          } else if (action === 'resume' && result?.result?.moved?.[0]?.toLocal) {
            setNotice({ tone: 'ok', text: t.resumedMoved(slotText(t, result.result.moved[0].toLocal, info?.nowLocal)) })
          } else {
            setNotice({ tone: 'ok', text: action === 'resume' ? t.resumed : t.paused })
          }
          await refresh()
        } catch (failure) {
          fail(failure, t.actionFailed)
        } finally {
          setBusy('')
        }
      }

      const clearPending = async () => {
        setBusy('clear')
        try {
          const result = await requestJson('/cancel', { method: 'POST', body: JSON.stringify({ all: true }) })
          const deleted = Array.isArray(result?.result?.deleted) ? result.result.deleted : []
          const skipped = Array.isArray(result?.result?.skipped) ? result.result.skipped : []
          if (result?.result?.code) setNotice({ tone: 'error', text: describeFailure(t, result.result.code) })
          else if (deleted.length === 0 && skipped.length === 0) setNotice({ tone: 'ok', text: t.clearEmpty })
          else if (skipped.length === 0) setNotice({ tone: 'ok', text: t.cleared(deleted.length) })
          else setNotice({ tone: 'ok', text: t.clearedPartly(deleted.length, skipped.length) })
          setClearing(false)
          await refresh()
        } catch (failure) {
          fail(failure, t.clearFailed(failureText(t, failure)))
        } finally {
          setBusy('')
        }
      }

      const repair = async () => {
        if (busy) return
        setBusy('repair')
        try {
          const result = await requestJson('/repair', { method: 'POST', body: JSON.stringify({}) })
          const moved = Array.isArray(result?.result?.moved) ? result.result.moved.length : 0
          const rejected = Array.isArray(result?.result?.rejected) ? result.result.rejected : []
          const kept = Number(result?.result?.keptCount ?? 0)
          if (result?.result?.code) setNotice({ tone: 'error', text: t.repairFailed(describeFailure(t, result.result.code)) })
          else if (moved === 0 && rejected.length === 0) setNotice({ tone: 'ok', text: kept > 0 ? t.repairKept(kept) : t.repairNone })
          else if (rejected.length === 0) setNotice({ tone: 'ok', text: t.repaired(moved) })
          else setNotice({ tone: 'ok', text: t.repairedPartly(moved, rejected.length, describeSkip(t, rejected[0]?.reason)) })
          await refresh()
        } catch (failure) {
          fail(failure, t.repairFailed(failureText(t, failure)))
        } finally {
          setBusy('')
        }
      }

      const saveRetask = async id => {
        setBusy('retask')
        try {
          const result = await requestJson('/retask', {
            method: 'POST',
            body: JSON.stringify({ id, model: draftModel, permission: draftPermission }),
          })
          if (result?.result?.code) setNotice({ tone: 'error', text: describeFailure(t, result.result.code) })
          else if (result?.result?.changed === false) setNotice({ tone: 'ok', text: t.retaskSame })
          else setNotice({ tone: 'ok', text: t.retaskSaved })
          await refresh()
        } catch (failure) {
          fail(failure, t.actionFailed)
        } finally {
          setBusy('')
        }
      }

      const runPreview = async () => {
        const count = Math.min(50, Math.max(1, Number(previewCount) || 1))
        setBusy('preview')
        try {
          const result = await requestJson('/preview', { method: 'POST', body: JSON.stringify({ count }) })
          if (result?.result?.code) {
            setPreviewResult({ code: result.result.code, text: t.previewRefused(describeFailure(t, result.result.code)) })
          } else if (Array.isArray(result?.result?.slots)) {
            const slots = result.result.slots
            const first = slots[0]?.atLocal ? slotText(t, slots[0].atLocal, info?.nowLocal) : ''
            const last = slots[slots.length - 1]?.atLocal ? slotText(t, slots[slots.length - 1].atLocal, info?.nowLocal) : first
            const shortfall = slots.length < count ? ` · ${t.previewShortfall(slots.length)}` : ''
            setPreviewResult({ text: `${t.previewSlots(slots.length, first, last)}${shortfall}` })
          } else {
            setPreviewResult({ text: t.previewRefused(t.requestFailed) })
          }
        } catch (failure) {
          setPreviewResult({ code: 'error', text: t.previewRefused(failureText(t, failure)) })
        } finally {
          setBusy('')
        }
      }

      const openSession = id => {
        if (!id) return
        try {
          ctx?.get?.('uiWorkspace')?.openSession?.(id)
        } catch (failure) {
          setNotice({ tone: 'error', text: failureText(t, failure) || t.actionFailed })
        }
      }

      /* -- derived ---------------------------------------------------- */

      const node = payload?.queue ?? null
      const info = payload?.window ?? null
      const items = Array.isArray(node?.items) ? node.items : []
      const prefix = typeof node?.titlePrefix === 'string' ? node.titlePrefix : ''
      const labelOf = value => {
        const raw = typeof value === 'string' ? value.trim() : ''
        if (raw === '') return ''
        return prefix && raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw
      }
      const liveItems = items.filter(item => item?.status !== 'ended')
      const endedItems = items.filter(item => item?.status === 'ended').slice().reverse()
      const activeCount = liveItems.filter(item => item?.status === 'active').length
      const counts = { all: liveItems.length + endedItems.length, live: liveItems.length, ended: endedItems.length }

      const budget = node?.summary?.budget ?? info?.budget ?? null
      const policy = info?.policy ?? node?.policy ?? null
      const maxQueued = Number(policy?.maxQueued) || 0
      const queueRoom = maxQueued > 0 ? Math.max(0, maxQueued - activeCount) : Number.POSITIVE_INFINITY
      const windowRoom = info?.insideValley
        ? Math.max(0, Number(info?.currentValley?.capacityRemaining ?? 0))
        : Math.max(0, Number(info?.nextValley?.capacity ?? 0))
      const room = info === null
        ? null
        : Number.isFinite(queueRoom) ? Math.max(0, Math.min(windowRoom, queueRoom)) : windowRoom
      // The footnote names the per-window cap, not what is left of it: prefer the
      // whole-window capacity of the upcoming window (a current window only ever
      // reports `capacityRemaining`, so asking it for `capacity` silently fell
      // through to the *next* window's number even mid-window).
      const windowCap = Number(
        info?.nextValley?.capacity
          ?? info?.currentValley?.capacityRemaining
          ?? 0,
      ) || 0

      const curSymbol = moneySymbol(currency)

      // The Host measures this from the last few real runs and sends null when
      // nothing has finished yet; a null estimate must not become a number here.
      const measuredCost = Number(node?.estimate?.costUsd)
      const perTask = Number.isFinite(measuredCost) && measuredCost > 0 ? measuredCost : null
      const remainingMoney = hostNumber(budget?.remainingUsd) !== null ? t.footLeft(money(budget.remainingUsd, currency), curSymbol) : ''
      const roomText = [t.footRoom(room), remainingMoney].filter(Boolean).join(' · ')
      const nextSlot = node?.nextSlot ?? null
      // The Host calls the planned instant `atLocal` and does not send a queue
      // position: reading `scheduledAtLocal`/`position` left this line stuck on
      // its fallback copy forever. The slot a new task would take sits right
      // after the tasks that are already armed, so that count is the position.
      const nextSlotWhen = nextSlot?.atLocal ?? nextSlot?.scheduledAtLocal ?? ''
      const nextSlotPosition = Number(nextSlot?.position ?? (Number(node?.activeCount) || 0) + 1) || 1
      const nextSlotText = nextSlotWhen !== ''
        ? t.nextSlotLine(slotText(t, nextSlotWhen, info?.nowLocal), nextSlotPosition)
        : t.nextSlotLineNone

      const nowLocal = info?.nowLocal ?? ''
      const nowParts = parseLocal(nowLocal)
      // Seconds included: the Host reports them, and a timestamp that only moves every
      // minute cannot show that a 40 ms read did happen.
      const lastSync = nowParts ? `${pad2(nowParts.h)}:${pad2(nowParts.mi)}:${pad2(nowParts.s)}` : ''
      const shownError = error || fetchError
      const loading = payload === null && !shownError
      const choices = payload?.choices ?? null
      // A Host older than the grouping change sends route ids with no name, so the
      // block headers are filled from the catalog before anything is painted.
      primeCatalog(ctx, () => setCatalogPaint((painted) => painted + 1))
      const modelOptions = nameProviders(Array.isArray(choices?.models) ? choices.models : [])
      const permissionOptions = Array.isArray(choices?.permissions) ? choices.permissions : []
      const workspaces = Array.isArray(payload?.workspaces) ? payload.workspaces : []
      const defaultDirectory = typeof payload?.defaultDirectory === 'string' ? payload.defaultDirectory : ''
      const canPickDirectory = payload?.canPickDirectory === true

      const closeDialog = () => {
        setFormOpen(false)
        setFieldError('')
        // The new-workspace form is a transient step inside the dialog: leaving
        // it behind would make the next visit open with half-filled fields.
        setWorkspaceFormOpen(false)
        setNewWorkspacePath('')
        setNewWorkspaceName('')
        setCwdInvalid(false)
      }

      /* -- render ----------------------------------------------------- */

      const header = h('header', { className: 'vq-topbar' },
        h('h1', { className: 'vq-h1', title: t.subtitle }, h(PanelMark), t.title),
        h('div', { className: 'vq-palettes', role: 'group', 'aria-label': t.palette },
          PALETTES.map(value => h('button', {
            key: value, type: 'button', className: 'vq-palette', 'data-palette': value,
            'aria-pressed': palette === value, onClick: () => choosePalette(value),
          }, h('span', { 'aria-hidden': 'true' }), t.colors[value]))),
        h('div', { className: 'vq-actions' },
          h('span', { className: 'vq-live' }, h('span', { className: 'vq-dot' }), t.live),
          h('button', {
            type: 'button',
            className: 'vq-btn vq-btn--icon',
            'aria-label': currency === 'cny' ? t.toUSD : t.toCNY,
            title: currency === 'cny' ? t.toUSD : t.toCNY,
            onClick: toggleCurrency,
            style: { fontWeight: 700, fontSize: '13px', width: '28px', height: '28px' },
          }, currency === 'cny' ? '¥' : '$'),
          h('button', {
            type: 'button',
            className: 'vq-btn vq-btn--icon',
            'aria-label': theme === 'dark' ? t.toLight : t.toDark,
            title: theme === 'dark' ? t.toLight : t.toDark,
            onClick: toggleTheme,
          }, theme === 'dark' ? h(IconSun, { size: 15 }) : h(IconMoon, { size: 15 })),
          h(Button, {
            variant: 'ghost',
            className: 'vq-btn--icon',
            'aria-label': t.refresh,
            title: t.refresh,
            icon: IconRefresh,
            spin: spinning,
            onClick: manualRefresh,
          }),
          h(Button, {
            variant: 'primary',
            icon: formOpen ? IconClose : IconPlus,
            'aria-expanded': formOpen ? 'true' : 'false',
            onClick: formOpen ? closeDialog : openForm,
          }, formOpen ? t.close : t.add)))

      // Success is announced by the toast alone. A second copy here would push a line
      // into the page and shove everything below it down and back — the jump that
      // made an instant read look like a stall — and it would announce twice. The
      // error keeps its place in the flow: it is not transient, and it must stay
      // legible next to the button that caused it.
      const message = shownError
        ? h('p', { className: 'vq-msg', 'data-tone': 'error', role: 'alert' }, shownError)
        : busy && !formOpen
          ? h('p', { className: 'vq-msg', role: 'status' }, t.working)
          : null

      return h('div', {
        className: 'vq-page',
        'data-theme': theme,
        'data-palette': palette,
        'aria-busy': busy ? 'true' : 'false',
      },
        h('div', { className: 'vq-app' },
          header,
          message,
          h('div', { className: 'vq-grid' },
            h(Waves),
            h(WindowHero, { t, info, room, nowMs, syncedMs, nextSlotWhen }),
            h(BudgetCard, {
              t, budget, dailyBudgetUsd: policy?.dailyBudgetUsd,
              onBudgetSaved: refresh, onToast: showToast, curSymbol, currency,
            })),
          h(UsageDetails, {
            t, info, items, activeCount, perTask, budget, windowCap, dailyBudgetUsd: policy?.dailyBudgetUsd,
            estimate: node?.estimate, nowMs, syncedMs, curSymbol, currency,
          }),
          h(QueueTable, {
            t,
            items,
            counts,
            tab,
            endedOpen,
            nowLocal,
            loading,
            busy: Boolean(busy),
            labelOf,
            newIds,
            expandedId,
            confirmingId,
            retaskId,
            draftModel,
            draftPermission,
            modelOptions,
            permissionOptions,
            failures: {},
            estimatePerTask: perTask,
            curSymbol,
            currency,
            lastSync,
            previewOpen,
            previewCount,
            previewResult,
            clearing,
            onTab: setTab,
            onToggleEnded: () => setEndedOpen(!endedOpen),
            onToggleDetail: id => setExpandedId(expandedId === id ? '' : id),
            onFlip: flip,
            onAskCancel: id => setConfirmingId(id),
            onAskCancelBack: () => setConfirmingId(''),
            onCancel: cancel,
            onOpenSession: openSession,
            onRetask: id => {
              const item = items.find(entry => entry?.id === id)
              setRetaskId(retaskId === id ? '' : id)
              setDraftModel(item?.model ?? '')
              setDraftPermission(item?.permission ?? '')
            },
            onDraftModel: setDraftModel,
            onDraftPermission: setDraftPermission,
            onSaveRetask: saveRetask,
            onCancelRetask: () => setRetaskId(''),
            onRepair: repair,
            onAskClear: () => setClearing(true),
            onCancelClear: () => setClearing(false),
            onConfirmClear: clearPending,
            onTogglePreview: () => setPreviewOpen(!previewOpen),
            onPreviewCount: setPreviewCount,
            onPreview: runPreview,
            onAdd: openForm,
          })),
        h(AddDialog, {
          open: formOpen,
          t,
          title,
          prompt,
          model,
          permission,
          cwd,
          cwdInvalid,
          workspaces,
          defaultDirectory,
          canPickDirectory,
          workspaceFormOpen,
          newWorkspacePath,
          newWorkspaceName,
          pinOpen,
          nameInvalid: fieldError === 'name',
          promptInvalid: fieldError === 'prompt',
          roomText,
          nextSlotText,
          estimatePerTask: perTask === null ? '' : t.estimateCost(money(perTask, currency), curSymbol),
          modelOptions,
          permissionOptions,
          busy: Boolean(busy),
          onTitle: value => { setTitle(value); if (fieldError === 'name') setFieldError('') },
          onPrompt: value => { setPrompt(value); if (fieldError === 'prompt') setFieldError('') },
          onModel: setModel,
          onPermission: setPermission,
          onCwd: value => { setCwd(value); if (cwdInvalid) setCwdInvalid(false) },
          onOpenWorkspaceForm: openWorkspaceForm,
          onCancelWorkspace: closeWorkspaceForm,
          onNewWorkspacePath: setNewWorkspacePath,
          onNewWorkspaceName: setNewWorkspaceName,
          onPickDirectory: pickDirectory,
          onCreateWorkspace: createWorkspace,
          onTogglePin: () => setPinOpen(!pinOpen),
          onSubmit: submit,
          onClose: closeDialog,
        }),
        h(Toast, { notice }),
      )
    }

    return {
      /* The sidebar resolves the panel label inside its locale subscriber, so
         reading ctx.locale without declaring the service would throw there and
         leave the row unrendered ("cannot get property locale without inject"). */
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(installStyles)
        // The catalog is asked at load time, not on first paint, so the picker
        // opens on the configured names even before the first poll answers.
        primeCatalog(ctx)
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: PANEL_ORDER,
          label: () => copyFor(ctx).nav,
        }, ValleyIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          inject: () => ({ ctx }),
        }, ValleyQueuePage))
      },
    }
  },
})
;
