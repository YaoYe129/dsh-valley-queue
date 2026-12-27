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
    // Static by design. The host may be offline, and queue data is private.
    const REPORT_URL = 'https://github.com/YaoYe129/dsh-valley-queue/issues/new?template=bug_report.yml&plugin-version=1.0.0'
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
    const VIEW_KEY = 'vq-view'
    const THEME_KEY = 'vq-theme'
    const PALETTE_KEY = 'vq-palette'
    const PALETTES = ['island', 'aurora', 'sunset']
    const CURRENCY_KEY = 'vq-currency'
    const MODEL_DEFAULT_KEY = 'vq-model-default-v1'
    const DAY_MS = 86_400_000
    const CNY_PER_USD = 7.2

    /**
     * All user-visible text. Numbers are formatted by the callers and handed in,
     * never concatenated in here, so a language that reorders the number can.
     */
    const COPY = {
      zh: {
        timeline: '时间线', taskList: '任务列表', backPreview: '返回排期预览',
        planHeading: '今日排期', localZone: '北京时间', leftToday: '今日剩余预算',
        appearance: '配色、明暗和货币', manage: '队列管理', more: '更多操作',
        trialCount: '试排数量', trialPosition: n => '试排位置 ' + n,
        minus: '减少试排数量', plus: '增加试排数量', startTimes: '预计开始',
        interval: '最小间隔', intervalMinutes: n => n + ' 分钟', intervalSeconds: n => n + ' 秒',
        totalEstimate: '预计合计', leftEstimate: '试排后预计剩余', overEstimate: '预计超出今日余额',
        candidate: '下一空位，刷新预览可核对限制', needsPreview: '刷新预览以获取可用时间',
        previewOnly: '仅预览，不占用位置', updatePreview: '刷新预览',
        seeReason: '查看原因', noReceipt: '未收到投递回执', originalSlot: '原预约', original: '原定',
        verifyHost: '请先核对宿主记录，避免重复投递。',
        differentDay: '余额按今天的预算估算。跨日任务以执行当天账单为准。',
        deliveryRecord: '投递记录', hasDelivery: '已有记录', unconfirmed: '尚未确认',
        sessionState: '会话状态', checkedDelivery: '我已核对，确认任务未投递',
        doneGroup: n => '已结束的会话 ' + n,
        nav: '谷价队列',
        title: '谷价队列',
        subtitle: '提前排好的任务会在下一个谷价窗口开启后，逐个开新会话执行。',
        toLight: '切换到浅色主题',
        toDark: '切换到深色主题',
        palette: '面板配色',
        colors: { island: '海岛', aurora: '极光', sunset: '晚霞' },
        report: '反馈问题',
        diagnostic: '诊断摘要',
        sharingHint: '预览后可手动复制到反馈表单。只含版本、时间、状态、价表来源和已知错误码，不会自动上传。',
        copySummary: '复制摘要',
        copied: '已复制',
        copyManually: '请选中上面的摘要，用 Ctrl+C 或 ⌘C 复制。',
        reportHint: '在新窗口打开 GitHub 公开表单，仅预填插件版本',
        insights: '价段与花费',
        slotLabel: '现在加入，预计开始',
        toUSD: '切换为 USD',
        toCNY: '切换为 CNY',
        refresh: '刷新',
        add: '加入任务',
        loading: '正在读取队列…',
        readingCosts: '正在读取花费…',
        costsMissing: '花费暂不可用',
        knownCosts: amount => '已知 ' + amount,
        readingChoices: '正在读取执行身份…',
        working: '正在处理…',

        inside: '谷价 · 执行中',
        outside: '峰价 · 等待中',
        opened: '窗口已开启',
        nextWindow: '下一个谷价窗口',
        toStart: '距窗口开启',
        remaining: '窗口剩余',
        duration: (hours, start, end) => `窗口时长 ${hours} 小时（${start}–${end}）`,
        fullDay: '全天 · 24 小时',
        nowMark: time => `现在 ${time}`,
        dateLine: (weekday, month, day) => `今天 ${weekday} · ${month}月${day}日`,
        dayToday: '今天',
        dayTomorrow: '明天',
        dayYesterday: '昨天',
        everyday: '每日',
        allDay: '全天',
        specJoin: '，',
        holidays: '节假日',
        noHolidays: '最近一个月暂无法定节假日',
        dateCount: n => n + ' 天',
        weekend: '周末',
        weekdayRange: (first, last) => first + '至' + last,
        weekdayNames: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],

        bandTitle: '今日价段分布',
        valley: '谷价',
        peak: '峰价',
        bandSummary: parts => `今日 24 小时价段分布：${parts}`,
        scheduleTitle: '谷价时段',
        sourceAuto: '跟随峰价表',
        pricingForTask: '排期依据',
        timeDisplayed: zone => `显示时间 ${zone}`,
        priceFallback: { meter_missing: '未连接计费插件', read_failed: '暂时读不到价表', invalid_policy: '价表格式异常' },
        priceCaveat: '实际费用以账单为准。',
        holidaySlot: '节假日全天谷价',
        changedSeats: count => `价表变动影响了 ${count} 个预约`,
        unchangedSeat: '原时间保留，请核对',
        pausedSeat: '已暂停，请核对后恢复',
        sourceConfig: '使用插件配置',
        sourceUnavailable: '峰价表不可用，暂用插件配置',
        noWindows: '峰价表把每个小时都算作峰价，现在没有谷价时段可排',
        lastRepair: (when, moved) => `上次重排：${when}，改了 ${moved} 个`,

        statRoom: '本窗口剩余容量',
        nextRoom: '下个窗口剩余容量',
        availableRoom: '剩余容量',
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
        noSpend: '近 7 日暂无花费记录',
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
        budgetNegative: '预算不能小于 0',
        budgetInvalid: '请输入有效金额，最多保留两位小数',
        budgetDailyPh: '0 = 不限制',

        queue: '队列',
        tabAll: '全部',
        tabLive: '未执行',
        tabEnded: '历史',
        activityLabel: '按会话状态筛选',
        activity: { review: '待核对', running: '执行中', pending: '等待响应', done: '会话已结束', loading: '读取中' },
        activityClear: '清除筛选',
        reviewHint: '待核对表示投递记录或会话状态需要确认。展开任务查看原因，确认前请勿重复执行。',
        reviewReasons: { manual: '预约仍有效', overdue: '逾期无回执', verify: '暂停待确认', missing: '缺少回执', unknown: '状态未知' },
        receiptNote: {
          syncing: '消息已送达，正在同步会话状态。稍后会自动更新。',
          pending: '已投递，正在等会话响应。',
          done: '会话已停止运行，打开会话核对实际结果。',
          manual: '该任务已有投递记录，原预约仍在。请核对会话和排期，避免再次执行。',
          overdue: '预约已过，投递情况未知。请先暂停原预约，再到宿主核对定时任务和会话。',
          verify: '原预约已暂停，未查到投递记录。请先核对宿主会话，确认没有收到任务。',
          missing: '没有找到投递回执。请先在宿主的定时任务和会话中核对。',
          unknown: '已有投递记录，暂时无法确认会话状态。请打开会话核对。',
        },
        colTask: '任务',
        colStatus: '状态',
        colTime: '时间',
        colCost: '花费',
        colActions: '操作',
        expand: '展开',
        collapse: '收起',

        statusActive: '等待中',
        statusPaused: '已暂停',
        statusEnded: '已结束',

        emptyAllTitle: '队列空着',
        emptyAllBody: '把任务排进来，系统会在谷价窗口开启后按顺序逐个执行。',
        emptyAllCta: '加入第一个任务',
        emptyLiveTitle: '没有未执行的任务',
        emptyLiveBody: '现在加入的任务会排在最近的谷价窗口，按顺序执行。',
        emptyLiveCta: '加入任务',
        emptyEndedTitle: '还没有历史任务',
        emptyEndedBody: '定时任务结束后，可以在这里核对会话状态与已知花费。',

        footConnected: '已连接 · 自动刷新',
        refreshRate: n => `当前约每 ${n} 秒同步一次，切回窗口时立即同步。`,
        syncFailed: '同步失败',
        stateUnavailable: '暂时无法读取队列',
        stale: '正在显示上次同步的数据',
        retry: '重试',
        footSync: time => `上次同步 ${time}`,

        detail: '详情',
        detailHide: '收起',
        pause: '暂停',
        resume: '恢复',
        remove: '移除',
        del: '删除',
        confirmRemove: '确认移除',
        confirmDelete: '确认删除',
        openSession: '打开会话',
        retask: '改模型／权限',

        promptLine: '任务说明',
        cwdLabel: '工作区',
        workspaceFollowHost: '跟随宿主默认',
        overlapTag: '同一工作区可能重叠',
        overlap: (n, name) => `此目录还有 ${n} 个任务，含「${name}」。错峰启动仍可能同时修改文件。`,
        workspacePathLine: path => `目录：${path}`,
        workspaceRoots: (path, n) => `${n} 个目录 · 主目录 ${path}`,
        workspaceUnavailable: '工作区已变更，请重新选择',
        workspaceMissing: '找不到原工作区，请核对预约',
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
          ambiguous: '多个工作区共用这个主目录，请从列表选择已有工作区',
        },
        workspaceCreated: name => `已新建工作区 ${name}`,
        workspaceReused: name => `已选用现有工作区 ${name}`,
        workspaceNewHint: '目录要已经存在，建好后自动选中。',
        workspacePickFailed: '没能打开目录选择器',
        workspaceEmptyHint: '宿主还没有工作区，先新建一个。',
        presetLabel: 'Agent 预设',
        modelLabel: '模型',
        effortLabel: '思考模式',
        effortNames: { off: '关闭', none: '关闭', disabled: '关闭', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', enabled: '开启', auto: '自动' },
        effortAuto: value => value ? '默认 · ' + value : '模型默认',
        effortUnavailable: '该模型未提供可调的思考档位',
        effortPick: '选择模型后查看可用档位',
        effortLost: '已选档位暂不可用，请重新选择。',
        effortSummary: value => '思考 · ' + value,
        saveModelDefault: '设为队列默认',
        saveLocalDefault: '设为本机默认',
        clearModelDefault: '恢复跟随宿主',
        clearLocalDefault: '清除本机默认',
        modelSaved: '已保存模型和思考模式，后续新任务会沿用。',
        localSaved: '已保存，仅此浏览器新建的任务会沿用。',
        modelReset: '已恢复跟随宿主。',
        localReset: '已清除本机默认选择。',
        defaultScope: '只保存模型和思考模式，已有任务和宿主默认值保持不变。',
        localScope: '宿主不支持保存配置，仅在此浏览器记住模型和思考模式。',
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
        sessionLabel: '目标会话',
        neverDelivered: '没有投递记录',
        receipt: { running: '执行中', pending: '等待开始', done: '会话已结束', unknown: '状态未知' },
        pausedNote: '恢复时重新排期',

        retaskTitle: '改模型／权限',
        retaskSave: '保存',
        retaskCancel: '取消',
        retaskHint: '只影响这个任务执行时用的会话，不改变它的排队时间。',
        retaskSame: '和现在一样，没有改动',
        retaskSaved: '已更新执行身份',
        editText: '编辑任务',
        editHint: '只改名称和内容，保持原排期和执行身份。',
        editSave: '保存修改',
        editSaved: '任务已更新，原排期不变',
        editChanged: '任务已更改或已投递。草稿仍在，请复制需要的内容后重新打开。',
        editOnly: '保留原排位',
        keepPaused: '保持暂停',
        followHost: '跟随宿主',
        configuredFolder: '插件默认目录',
        configuredChoice: value => '插件默认 · ' + value,
        configuredPinHint: '留空的选项沿用插件配置。加入任务时会预建会话。',

        dialogTitle: '加入任务',
        dialogSub: '任务将在可用的谷价时段自动启动。',
        nameLabel: '任务名称（选填）',
        namePlaceholder: '留空时使用任务内容的第一行',
        promptLabel: '任务内容',
        promptPlaceholder: '写清要做什么、验收标准…',
        plannedStart: '预计开始',
        taskEstimate: '预计花费',
        nextSlotLineNone: '暂时无法预计开始时间',
        pinToggle: '执行身份',
        pinOptional: '模型 · 思考 · 权限',
        pinHint: '指定执行身份会在所选目录预建会话。留空则在到点时创建。',
        panelInheritHint: '面板入队不继承当前对话：工作区只能在这里选，否则新会话跑在宿主默认目录上。',
        submit: '排入队列',
        cancel: '取消',
        close: '关闭',
        promptRequired: '请填写任务内容',
        footLeft: (money, s) => `今日剩余 ${s}${money}`,
        footFull: '窗口与队列都已排满',

        preview: '排期预览',
        removeQuestion: name => '移除“' + name + '”？',
        deleteQuestion: name => '删除“' + name + '”的记录？',
        previewRun: '预览',
        previewTitle: '任务数量',
        previewSlots: n => n + ' 个任务',
        previewRefused: why => '无法排期 · ' + why,
        previewShortfall: (count, missed) => `前 ${count} 个可排，后 ${missed} 个暂无空位`,
        previewBatch: limit => `单批最多 ${limit} 个`,
        previewSplit: (limit, batches) => `单批最多 ${limit} 个，需分 ${batches} 批提交`,
        previewHint: '每次预览 1–50 个任务',
        previewInvalid: '请输入 1 到 50 之间的整数',

        clear: '清空未执行',
        confirmClear: '确认清空',
        clearQuestion: n => `清空 ${n} 个未执行的任务？已结束的记录不会动。`,

        repair: '重新排期',
        repairHint: '调整未来不在谷价或有冲突的预约。逾期任务请先核对投递情况。',
        advance: '提前执行',
        advanceChecking: '正在核对价格、预算和原预约…',
        advanceAccept: '确认替换原预约',
        replaceStart: (when, delay) => `原预约 ${when} → 确认后约 ${delay} 秒投递。原时间不再触发。`,
        advancePrices: {
          peak: '预计处于峰价，费用可能更高。',
          valley: '预计处于谷价，运行跨入峰价后费用可能增加。',
          closing: '谷价即将结束，执行可能跨入峰价。',
          unknown: '当前计费价段未知，可能产生峰价费用。',
        },
        advanceRemaining: amount => `今日预算还剩 ${amount}，实际费用以账单为准。`,
        advanceNoBudget: '未设置每日预算，实际费用以账单为准。',
        advanced: when => `已替换原预约，预计${when}投递，请在会话中核对。`,
        requeue: '核对并重排',
        requeueQuestion: ['请先在宿主中核对定时记录与会话。', '确认未投递后，将原预约改到下一个可用谷价时段。', '重复执行可能再次修改文件并产生费用。'],
        requeueAccept: '已核实未投递，重新排期',
        requeued: when => `已重新排期，预计${when}投递`,
        checkAtHost: '这条记录缺少可靠的版本或历史信息，请在宿主中核对。',
        repaired: n => `已重排 ${n} 个任务`,
        repairedMany: n => `已重排 ${n} 个任务`,
        repairedPartly: (moved, kept, why) => `改了 ${moved} 个，${kept} 个没动：${why}`,
        repairFailed: why => `没有重排：${why}`,
        repairNone: '没有重排：没有需要挪动的任务',
        repairKept: n => `检查了 ${n} 个任务，都还在有效的谷价时段里`,
        repairNoCode: '这次没有改动任何任务',

        added: when => `已排入${when}的窗口`,
        addedSimple: '已加入队列',
        addedPartial: (count, missed) => `已排入前 ${count} 个。后 ${missed} 个未排，请只重试未排的任务。`,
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
          budget_unavailable: '无法读取今日花费。核验预算后才能入队，请稍后重试。',
          capacity_exceeded: '接下来的谷价时段都没有可用空位',
          no_valley_window: '峰价表把每个小时都算作峰价，现在没有谷价时段可排',
          invalid_input: '任务内容不合法',
          'cwd-empty': '请填写目录路径',
          'workspace-unavailable': '这个宿主没有工作区功能',
          'workspace-create-failed': '没能新建工作区',
          'directory-picker-unavailable': '这个宿主打不开目录选择器',
          'directory-pick-failed': '没能选择目录',
          schedule_failed: '宿主未能保存定时任务',
          create_unconfirmed: '任务可能已排入。请关闭弹窗，核对队列和宿主定时任务，确认没有预约后再提交。',
          edit_conflict: '任务已发生变化，请刷新后重试',
          quote_changed: '确认已过期，或价格、预算有变化。请重新核对后再执行。',
          start_collision: '与其他任务的启动间隔过短，已保留原预约。',
          budget_day_change: '即将跨过每日预算重置时间，请稍后重新核对。',
          pricing_changed: '排期依据已更新，草稿已保留。请核对新时段后再次提交。',
          confirmation_required: '请重新核对任务后再确认。',
          history_uncertain: '历史记录不完整或已有投递，未重排。请核对宿主会话。',
          verify_delivery: '请暂停原预约，在任务详情中核对是否已投递。',
          edit_unconfirmed: '未能确认修改结果，请先核对任务再操作。',
          title_too_long: '任务名称和身份标记超出长度限制，请缩短名称。',
          invalid_title: '名称末尾的 ·[ ] 用于标识执行身份，请调整名称。',
          identity_unconfirmed: '执行身份未能确认，请先核对目标会话中的模型和权限。',
          pin_failed: '宿主没能写入模型或权限',
          not_found: '找不到这个任务',
          not_queued: '这个任务不在队列里',
          ended: '任务已经结束，改不了',
          workspace_changed: '工作区已变更或无法关联，请刷新后重新选择工作区。',
          workspace_ambiguous: '多个工作区共用此主目录，请从列表选择目标工作区。',
          unknown_model: '宿主没有这个模型',
          unknown_effort: '这个模型没有所选的思考档位，请刷新并重新选择。',
          defaults_unavailable: '宿主暂时无法保存队列默认值。',
          defaults_changed: '队列默认值已在其他窗口变更，请核对后重新保存。',
          defaults_save_failed: '未能保存默认设置，请确认配置是否可写。',
          defaults_check: '保存结果暂时无法确认，请刷新并核对队列默认值。',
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
        timeline: 'Timeline', taskList: 'Tasks', backPreview: 'Back to preview',
        planHeading: 'Today’s schedule', localZone: 'Beijing time', leftToday: 'Remaining today',
        appearance: 'Palette, theme and currency', manage: 'Manage queue', more: 'More actions',
        trialCount: 'Task count', trialPosition: n => 'Trial slot ' + n,
        minus: 'Decrease task count', plus: 'Increase task count', startTimes: 'Estimated starts',
        interval: 'Minimum gap', intervalMinutes: n => n + ' min', intervalSeconds: n => n + ' s',
        totalEstimate: 'Estimated total', leftEstimate: 'Estimated balance', overEstimate: 'Over today’s balance',
        candidate: 'Next opening. Refresh to check limits.', needsPreview: 'Refresh to check availability.',
        previewOnly: 'Preview only. No slots reserved.', updatePreview: 'Refresh preview',
        seeReason: 'Review', noReceipt: 'No delivery receipt', originalSlot: 'Original slot', original: 'Planned',
        verifyHost: 'Check schedules and sessions in the host to avoid a duplicate delivery.',
        differentDay: 'Compared with today’s balance. Charges can fall on a different day.',
        deliveryRecord: 'Delivery', hasDelivery: 'Recorded', unconfirmed: 'Unconfirmed',
        sessionState: 'Session', checkedDelivery: 'I checked and confirmed the task was not delivered.',
        doneGroup: n => 'Ended sessions ' + n,
        nav: 'Valley queue',
        title: 'Valley queue',
        subtitle: 'Queued work starts as a fresh session, one by one, once the next off-peak window opens.',
        toLight: 'Switch to light theme',
        toDark: 'Switch to dark theme',
        palette: 'Panel colors',
        colors: { island: 'Island', aurora: 'Aurora', sunset: 'Sunset' },
        report: 'Report a bug',
        diagnostic: 'Diagnostics',
        sharingHint: 'Review before pasting into a public report. Only version, times, status, price source and known codes are included. Nothing is uploaded automatically.',
        copySummary: 'Copy summary',
        copied: 'Copied',
        copyManually: 'Select the text above and copy it with Ctrl+C or ⌘C.',
        reportHint: 'Open the public GitHub form in a new window with only the plugin version filled in',
        insights: 'Price tiers and spending',
        slotLabel: 'Start if added now',
        toUSD: 'Switch to USD',
        toCNY: 'Switch to CNY',
        refresh: 'Refresh',
        add: 'Add task',
        loading: 'Reading the queue…',
        readingCosts: 'Reading spending data…',
        costsMissing: 'Spending data unavailable',
        knownCosts: amount => 'Recorded ' + amount,
        readingChoices: 'Loading model and permission choices…',
        working: 'Working…',

        inside: 'Off-peak · running',
        outside: 'Peak · waiting',
        opened: 'Window is open',
        nextWindow: 'Next off-peak window',
        toStart: 'Starts in',
        remaining: 'Window left',
        duration: (hours, start, end) => `${hours}h window (${start}–${end})`,
        fullDay: 'All day · 24h',
        nowMark: time => `now ${time}`,
        dateLine: (weekday, month, day) => `today ${weekday} · ${month}/${day}`,
        dayToday: 'today',
        dayTomorrow: 'tomorrow',
        dayYesterday: 'yesterday',
        everyday: 'Daily',
        allDay: 'all day',
        specJoin: ', ',
        holidays: 'Holidays',
        noHolidays: 'No public holidays in the next month',
        dateCount: n => n + (n === 1 ? ' day' : ' days'),
        weekend: 'Weekend',
        weekdayRange: (first, last) => first + '–' + last,
        weekdayNames: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],

        bandTitle: 'Today by price tier',
        valley: 'Off-peak',
        peak: 'Peak',
        bandSummary: parts => `Today's 24 hours by price tier: ${parts}`,
        scheduleTitle: 'Off-peak hours',
        overlapTag: 'Possible workspace overlap',
        overlap: (n, name) => `${n} other task(s) share this folder, including “${name}”. Staggered starts may still overlap and change the same files.`,
        sourceAuto: 'follows the peak table',
        pricingForTask: 'Scheduling',
        timeDisplayed: zone => `shown in ${zone}`,
        priceFallback: { meter_missing: 'Cost meter not connected', read_failed: 'Cannot read the price table', invalid_policy: 'Invalid pricing rules' },
        priceCaveat: 'Actual charges may vary.',
        holidaySlot: 'All-day off-peak holiday',
        changedSeats: count => `Pricing changes affected ${count} scheduled task(s)`,
        unchangedSeat: 'Kept at original time, review needed',
        pausedSeat: 'Paused, review before resuming',
        sourceConfig: 'from plugin config',
        sourceUnavailable: 'peak table unavailable, using plugin config',
        noWindows: 'The peak table marks every hour as peak — there is no off-peak slot to queue into',
        lastRepair: (when, moved) => `Last repair: ${when}, moved ${moved}`,

        statRoom: 'Seats left this window',
        nextRoom: 'Seats left next window',
        availableRoom: 'Seats left',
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
        noSpend: 'No spend recorded in the last 7 days',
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
        budgetNegative: 'The budget cannot be negative.',
        budgetInvalid: 'Enter an amount with up to two decimal places.',
        budgetDailyPh: '0 = no limit',

        queue: 'Queue',
        tabAll: 'All',
        tabLive: 'Pending',
        tabEnded: 'History',
        activityLabel: 'Filter by session status',
        reviewHint: 'Check the delivery or session status. Expand a task for details before running it again.',
        reviewReasons: { manual: 'Still armed', overdue: 'Overdue', verify: 'On hold', missing: 'No receipt', unknown: 'Unknown' },
        activity: { review: 'Check', running: 'Running', pending: 'Pending', done: 'Session ended', loading: 'Loading' },
        activityClear: 'Clear filter',
        receiptNote: {
          syncing: 'Delivered. The session status will update automatically.',
          pending: 'Delivered. Waiting for a response from the session.',
          done: 'The session stopped running. Open it to check the result.',
          manual: 'The host recorded a delivery and kept the original schedule. Check both to avoid a duplicate.',
          overdue: 'Past due with no receipt. Pause the schedule first, then check the host schedule and sessions.',
          verify: 'Paused with no receipt. Check the host sessions to verify that no task arrived.',
          missing: 'No receipt found. Check the host schedule and sessions first.',
          unknown: 'Delivered. Open the session to check its current status.',
        },
        colTask: 'Task',
        colStatus: 'Status',
        colTime: 'Time',
        colCost: 'Cost',
        colActions: 'Actions',
        expand: 'Expand',
        collapse: 'Collapse',

        statusActive: 'Waiting',
        statusPaused: 'Paused',
        statusEnded: 'Ended',

        emptyAllTitle: 'The queue is empty',
        emptyAllBody: 'Queue a task and it runs, in order, as soon as an off-peak window opens.',
        emptyAllCta: 'Add the first task',
        emptyLiveTitle: 'No pending tasks',
        emptyLiveBody: 'Anything you add now lands in the next off-peak window and runs in order.',
        emptyLiveCta: 'Add task',
        emptyEndedTitle: 'No task history yet',
        emptyEndedBody: 'Once a schedule ends, check the session status and available costs here.',

        footConnected: 'Connected · Auto-refresh',
        refreshRate: n => `Updates about every ${n} seconds and when you return to this window.`,
        syncFailed: 'Sync failed',
        stateUnavailable: 'Could not load the queue',
        stale: 'Showing data from the last successful sync',
        retry: 'Retry',
        footSync: time => `last sync ${time}`,

        detail: 'Details',
        detailHide: 'Hide',
        pause: 'Pause',
        resume: 'Resume',
        remove: 'Remove',
        del: 'Delete',
        confirmRemove: 'Confirm remove',
        confirmDelete: 'Confirm delete',
        openSession: 'Open session',
        retask: 'Model / permission',

        promptLine: 'Prompt',
        cwdLabel: 'Workspace',
        workspaceFollowHost: 'Follow the host default',
        workspacePathLine: path => `Folder: ${path}`,
        workspaceRoots: (path, n) => `${n} folders · Main folder ${path}`,
        workspaceUnavailable: 'Workspace changed. Select it again',
        workspaceMissing: 'Workspace unavailable. Check the reservation',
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
          ambiguous: 'Several workspaces share this main folder. Select one from the list',
        },
        workspaceCreated: name => `Created workspace ${name}`,
        workspaceReused: name => `Using existing workspace ${name}`,
        workspaceNewHint: 'The folder must already exist; the new workspace is selected as soon as it is created.',
        workspacePickFailed: 'Could not open the folder chooser',
        workspaceEmptyHint: 'The host has no workspaces yet — create one.',
        presetLabel: 'Agent preset',
        modelLabel: 'Model',
        effortLabel: 'Thinking mode',
        effortNames: { off: 'Off', none: 'None', disabled: 'Disabled', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', enabled: 'On', auto: 'Auto' },
        effortAuto: value => value ? 'Default · ' + value : 'Model default',
        effortUnavailable: 'This model offers no adjustable thinking levels.',
        effortPick: 'Select a model to see thinking levels.',
        effortLost: 'Selected level unavailable. Choose another.',
        effortSummary: value => 'Thinking · ' + value,
        saveModelDefault: 'Set queue default',
        saveLocalDefault: 'Save in browser',
        clearModelDefault: 'Use host defaults',
        clearLocalDefault: 'Clear browser default',
        modelSaved: 'Model and thinking mode saved for new tasks.',
        localSaved: 'Saved for new tasks in this browser only.',
        modelReset: 'Restored host defaults.',
        localReset: 'Browser defaults cleared.',
        defaultScope: 'Saves the model and thinking mode for new tasks. Existing tasks and host defaults stay unchanged.',
        localScope: 'This host cannot save settings. Only this browser will remember the model and thinking mode.',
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
        sessionLabel: 'Target session',
        neverDelivered: 'No receipt',
        receipt: { running: 'Running', pending: 'Waiting to start', done: 'Session ended', unknown: 'State unknown' },
        pausedNote: 'rescheduled on resume',

        retaskTitle: 'Model / permission',
        retaskSave: 'Save',
        retaskCancel: 'Cancel',
        retaskHint: 'Only changes the session this task runs in — its queue slot stays put.',
        retaskSame: 'Same as now, nothing changed',
        retaskSaved: 'Execution identity updated',
        editText: 'Edit task',
        editHint: 'Change the name and instructions. The schedule and identity stay the same.',
        editSave: 'Save changes',
        editSaved: 'Task updated. Schedule unchanged.',
        editChanged: 'The task changed or was delivered. Copy any draft text you need before reopening it.',
        editOnly: 'Same queue slot',
        keepPaused: 'Stays paused',
        followHost: 'Follow the host',
        configuredFolder: 'Plugin default folder',
        configuredChoice: value => 'Plugin default · ' + value,
        configuredPinHint: 'Blank fields use the plugin defaults. A session is created when you queue the task.',

        dialogTitle: 'Add task',
        dialogSub: 'The task starts automatically in an available off-peak window.',
        nameLabel: 'Task name (optional)',
        namePlaceholder: 'Defaults to the first line of the task content',
        promptLabel: 'Task content',
        promptPlaceholder: 'What to do, and what done looks like…',
        plannedStart: 'Est. start',
        taskEstimate: 'Est. cost',
        nextSlotLineNone: 'The estimated start time is currently unavailable.',
        pinToggle: 'Execution identity',
        pinOptional: 'Model · Thinking · Access',
        pinHint: 'Pin a model or permission and the session is created up front; leave them alone and it is created when the task starts.',
        panelInheritHint: 'A task added here does not inherit this conversation: pick the workspace here, or the new session runs in the Host default folder.',
        submit: 'Queue task',
        cancel: 'Cancel',
        close: 'Close',
        promptRequired: 'Describe what the task should do',
        footLeft: (money, s) => `${s}${money} left today`,
        footFull: 'Window and queue are both full',

        preview: 'Slot preview',
        removeQuestion: name => 'Remove “' + name + '” from the queue?',
        deleteQuestion: name => 'Delete the record for “' + name + '”?',
        previewRun: 'Preview',
        previewTitle: 'Task count',
        previewSlots: n => n === 1 ? '1 task' : n + ' tasks',
        previewRefused: why => 'Cannot schedule · ' + why,
        previewShortfall: (count, missed) => `The first ${count} fit. No room for the last ${missed}.`,
        previewBatch: limit => `Up to ${limit} per batch`,
        previewSplit: (limit, batches) => `Up to ${limit} per batch. Submit in ${batches} batches.`,
        previewHint: 'Preview 1–50 tasks at a time',
        previewInvalid: 'Enter a whole number from 1 to 50.',

        clear: 'Clear pending',
        confirmClear: 'Confirm clear',
        clearQuestion: n => `Clear ${n} pending tasks? Ended records stay.`,

        repair: 'Re-seat',
        repairHint: 'Move future conflicts and peak-time starts off-peak. Verify past-due tasks separately.',
        advance: 'Start earlier',
        advanceChecking: 'Checking pricing, budget and the current reservation…',
        advanceAccept: 'Replace original start',
        replaceStart: (when, delay) => `Replace the ${when} start with a single delivery about ${delay} seconds after confirmation.`,
        advancePrices: {
          peak: 'Peak pricing is expected and may cost more.',
          valley: 'Off-peak pricing is expected. Continued work may cross into peak pricing.',
          closing: 'The off-peak window is closing. Work may cross into peak pricing.',
          unknown: 'The current rate is unknown. Peak charges may apply.',
        },
        advanceRemaining: amount => `${amount} left in today’s budget. Actual charges may vary.`,
        advanceNoBudget: 'No daily budget is set. Actual charges may vary.',
        advanced: when => `Original start replaced. Expected delivery ${when}. Check the session.`,
        requeue: 'Verify and re-seat',
        requeueQuestion: ['Check the host schedule and sessions first.', 'Only re-seat an undelivered task in the next off-peak slot.', 'Running it twice may change files or incur charges again.'],
        requeueAccept: 'Verified no delivery, re-seat',
        requeued: when => `Re-seated for ${when}`,
        checkAtHost: 'Reliable version or history information is missing. Check the record in the host.',
        repaired: n => `Re-seated ${n} tasks`,
        repairedMany: n => `Re-seated ${n} tasks`,
        repairedPartly: (moved, kept, why) => `moved ${moved}, kept ${kept}: ${why}`,
        repairFailed: why => `Nothing re-seated: ${why}`,
        repairNone: 'Nothing re-seated: no task needed moving',
        repairKept: n => `Checked ${n} tasks, all still in a valid off-peak window`,
        repairNoCode: 'Nothing needed moving',

        added: when => `Queued for ${when}`,
        addedSimple: 'Queued',
        addedPartial: (count, missed) => `Queued the first ${count}. Retry only the last ${missed}.`,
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
          budget_unavailable: "Today's spend is unavailable. New tasks cannot be queued until the budget can be checked. Please retry shortly.",
          capacity_exceeded: 'No free slots in the upcoming off-peak windows',
          no_valley_window: 'The peak table marks every hour as peak — nothing to queue into',
          invalid_input: 'That task content is not valid',
          'cwd-empty': 'Name a folder path',
          'workspace-unavailable': 'This host has no workspace registry',
          'workspace-create-failed': 'Could not create the workspace',
          'directory-picker-unavailable': 'This host cannot open a folder chooser',
          'directory-pick-failed': 'Could not pick a folder',
          schedule_failed: 'The host could not save the scheduled task',
          create_unconfirmed: 'This task may already be scheduled. Close the dialog and check the queue and Host schedule before trying again.',
          edit_conflict: 'The task changed. Refresh it before retrying.',
          edit_unconfirmed: 'The update could not be confirmed. Check the task before trying again.',
          quote_changed: 'The confirmation expired or pricing or budget changed. Review the task again.',
          start_collision: 'Too close to another start. The original reservation is unchanged.',
          budget_day_change: 'The daily budget is about to reset. Check again after the reset.',
          pricing_changed: 'Pricing rules changed. Review the updated times before resubmitting your draft.',
          confirmation_required: 'Review the task and confirm again.',
          history_uncertain: 'History is incomplete or contains a delivery. Check sessions before rescheduling.',
          verify_delivery: 'Pause the schedule and verify delivery in the task details.',
          title_too_long: 'Shorten the name to leave room for its identity tag.',
          invalid_title: 'The final ·[ ] is reserved for an identity tag. Change the name.',
          identity_unconfirmed: 'Check the model and permission in the target session before retrying.',
          pin_failed: 'The host could not pin that model or permission',
          not_found: 'No such task',
          not_queued: 'That task is not in this queue',
          ended: 'That task already ended',
          workspace_changed: 'The workspace changed or could not be joined. Refresh and select it again.',
          workspace_ambiguous: 'Several workspaces share this main folder. Select the workspace from the list.',
          unknown_model: 'The host has no such model',
          unknown_effort: 'That thinking level is unavailable for this model. Refresh and choose again.',
          defaults_unavailable: 'The host cannot save queue defaults right now.',
          defaults_changed: 'Queue defaults changed in another window. Check and save again.',
          defaults_save_failed: 'Could not save defaults. Check that settings are writable.',
          defaults_check: 'Could not verify the saved defaults. Refresh and check before retrying.',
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
  --bg:#111b20;--panel:#152127;--menu:#1c2e35;--accent:#86e0ee;--accent-alt:#a4e5b0;
  --ink:#edf9fa;--ink-2:#bfdbdf;--ink-3:#a2bec4;--link:#8de6e4;
}
.vq-page[data-theme="light"][data-palette="island"],.vq-page[data-theme="light"] .vq-palette[data-palette="island"]{
  --vq-a:#4476fa;--vq-b:#09afd8;--vq-c:#0cc398;--vq-d:#aed843;--vq-e:#ffb639;
  --action:linear-gradient(110deg,#3a4eb1,#096e9e 48%,#017860);
  --bg:#f5fafb;--panel:#fdffff;--menu:#fff;--accent:#056b8b;--accent-alt:#15744f;
  --ink:#142c36;--ink-2:#324f5c;--ink-3:#49616c;--link:#006674;
}
.vq-page[data-palette="aurora"],.vq-palette[data-palette="aurora"]{
  --vq-a:#40deb9;--vq-b:#779dff;--vq-c:#b090ff;--vq-d:#ff92b5;--vq-e:#ffbb72;
  --action:linear-gradient(110deg,#7ad9ff,#96acff 48%,#ddb2ff);
  --bg:#141622;--panel:#1a1d2e;--menu:#23283e;--accent:#95baff;--accent-alt:#dbb1fc;
  --ink:#f3f5fc;--ink-2:#ccd1e9;--ink-3:#aeb8d6;--link:#b2c6ff;
}
.vq-page[data-theme="light"][data-palette="aurora"],.vq-page[data-theme="light"] .vq-palette[data-palette="aurora"]{
  --vq-a:#19c7b1;--vq-b:#4385fa;--vq-c:#915df3;--vq-d:#fb80af;--vq-e:#ffb35d;
  --action:linear-gradient(110deg,#1368c3,#4c50c9 48%,#9940b6);
  --bg:#f7f8ff;--panel:#fdfdff;--menu:#fff;--accent:#3558b8;--accent-alt:#7840af;
  --ink:#1b2337;--ink-2:#404c65;--ink-3:#525f77;--link:#3547a5;
}
.vq-page[data-palette="sunset"],.vq-palette[data-palette="sunset"]{
  --vq-a:#869fe0;--vq-b:#b2a1d8;--vq-c:#e393a4;--vq-d:#f5a17e;--vq-e:#fbd093;
  --action:linear-gradient(110deg,#ee9aa0,#ffb08d 56%,#f8c38f);
  --bg:#161821;--panel:#20232f;--menu:#2b2e3d;--accent:#f8b598;--accent-alt:#c7b4eb;
  --ink:#f0eff3;--ink-2:#cccedc;--ink-3:#a7acc3;--link:#ffba98;
}
.vq-page[data-theme="dark"][data-palette="sunset"]{
  --amber:#efc58f;--amber-dot:#e9af71;--mint:#93d6c6;--mint-dot:#81caba;--red:#ff9b9f;
  --btn-primary-ink:#35212b;--track:#36394d;--selected:#41333a;
  --panel-hi:#282b39;--panel-hover:#c6bbec13;
}
.vq-page[data-theme="light"][data-palette="sunset"],.vq-page[data-theme="light"] .vq-palette[data-palette="sunset"]{
  --vq-a:#7669fb;--vq-b:#c14cc4;--vq-c:#f3517b;--vq-d:#ff8a34;--vq-e:#ffca40;
  --action:linear-gradient(110deg,#7041b4,#b32f71 48%,#bf461c);
  --bg:#fff8f6;--panel:#fffefd;--menu:#fff;--accent:#9c3771;--accent-alt:#99451d;
  --ink:#302339;--ink-2:#593f51;--ink-3:#6a5363;--link:#92315f;
}
.vq-page{
  --font-sans:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  --font-mono:var(--font-sans);
  --r-card:15px;--r-md:10px;--r-sm:7px;
  --ease:cubic-bezier(.18,.84,.25,1);
  --spectrum:linear-gradient(102deg,var(--vq-a),var(--vq-b) 32%,var(--vq-c) 59%,var(--vq-d) 86%,var(--vq-e));
  --glass:color-mix(in srgb,var(--bg) 85%,transparent);
  --veil:color-mix(in srgb,var(--bg) 45%,rgba(0,0,0,.43));
  --panel-hi:color-mix(in srgb,var(--accent) 6%,var(--panel));
  --panel-hover:color-mix(in srgb,var(--accent) 10%,transparent);
  --selected:color-mix(in srgb,var(--accent) 15%,var(--menu));
  --ring:color-mix(in srgb,var(--accent) 50%,var(--line));
  --control:color-mix(in srgb,var(--ink) 3.5%,var(--panel));
  --control-edge:color-mix(in srgb,var(--ink) 14%,transparent);
  --line:color-mix(in srgb,var(--ink) 9%,transparent);
  --line-2:color-mix(in srgb,var(--ink) 17%,transparent);
  --track:color-mix(in srgb,var(--bg) 82%,var(--vq-b));
  --amber:#ffd499;--amber-dot:#ffb561;--mint:#81ecc1;--mint-dot:#70e5be;--red:#ff9c9e;
  --red-soft:color-mix(in srgb,var(--red) 12%,transparent);
  --btn-primary-ink:#172034;--shadow-pop:0 24px 60px -20px rgba(0,0,0,.8);
  position:relative;height:100%;overflow:auto;color-scheme:dark;background:var(--bg);color:var(--ink);
  font-family:var(--font-sans);font-size:13px;line-height:1.5;font-variant-numeric:tabular-nums;
  -webkit-font-smoothing:antialiased;
  /* Swap text and surface colors in the same frame. Only the gradient stops
     interpolate, so the foreground stays legible during a mode change. */
  transition:--vq-a .33s,--vq-b .33s,--vq-c .33s,--vq-d .33s,--vq-e .33s;
}
.vq-page[data-theme="light"]{
  color-scheme:light;--glass:rgba(255,255,255,.83);--veil:color-mix(in srgb,var(--ink) 27%,transparent);
  --control:var(--menu);--control-edge:color-mix(in srgb,var(--ink) 19%,transparent);
  --selected:color-mix(in srgb,var(--vq-b) 12%,var(--menu));
  --line:color-mix(in srgb,var(--ink) 12%,transparent);--line-2:color-mix(in srgb,var(--ink) 21%,transparent);
  --amber:#734817;--amber-dot:#e8932b;--mint:#08654e;--mint-dot:#079977;--red:#b43838;
  --btn-primary-ink:#fff;--shadow-pop:0 30px 70px -24px rgba(18,21,24,.35);
}
.vq-page *{box-sizing:border-box}
.vq-page{scrollbar-color:color-mix(in srgb,var(--accent) 38%,var(--panel)) transparent;accent-color:var(--accent)}
.vq-page[data-theme="light"] .vq-grid{box-shadow:inset 0 0 0 1px var(--line),0 5px 14px -10px var(--line-2)}
.vq-page[data-theme="light"] .vq-chart{box-shadow:0 5px 14px -10px var(--line-2)}
.vq-page :focus-visible{outline:2px solid var(--link);outline-offset:2px;border-radius:6px}
.vq-page .vq-num{font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.vq-app{position:relative;max-width:1180px;margin:0 auto;padding:26px clamp(12px,3%,34px) 48px;container:vqapp/inline-size}

/* Header and palette picker */
.vq-topbar{display:flex;align-items:center;gap:12px 22px;padding-bottom:21px;flex-wrap:wrap}
.vq-h1{margin:0;display:flex;align-items:center;gap:9px;font-size:23px;font-weight:650;letter-spacing:-.022em;line-height:1.25}
.vq-mark{flex:none;transition:transform .32s var(--ease)}
.vq-page[data-theme="light"] .vq-mark{filter:brightness(.82) saturate(1.14)}
.vq-h1:hover .vq-mark{transform:translateY(-1px) scale(1.05)}
.vq-options,.vq-palettes,.vq-actions,.vq-palette{display:flex;align-items:center}
.vq-options{flex:1;justify-content:space-between;gap:12px}
.vq-palettes{gap:4px;flex-wrap:wrap}
.vq-palette{gap:8px;padding:6px 10px;border:1px solid transparent;background:none;color:var(--ink-2);
  font:inherit;font-size:12.5px;border-radius:10px;min-height:36px;cursor:pointer;transition:transform .18s var(--ease)}
.vq-palette span{width:29px;height:14px;border-radius:12px;transition:transform .24s var(--ease);
  background:linear-gradient(110deg,var(--vq-a),var(--vq-b),var(--vq-c),var(--vq-d),var(--vq-e))}
.vq-palette:hover span{transform:scale(1.06)}
.vq-palette:hover,.vq-palette[aria-pressed="true"]{background:var(--panel-hi);color:var(--ink)}
.vq-palette[aria-pressed="true"]{font-weight:600;border-color:var(--ring);background:var(--selected)}
.vq-palette[aria-pressed="true"] span{box-shadow:0 0 0 2px var(--panel-hi),0 0 0 3px var(--ink-3)}
.vq-actions{gap:4px;margin-left:auto;flex-wrap:wrap}
.vq-dot{width:7px;height:7px;border-radius:50%;background:var(--mint-dot);flex:none}
.vq-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 12px;
  border-radius:var(--r-md);border:1px solid var(--line-2);background:transparent;color:var(--ink);
  font-family:inherit;font-size:13px;font-weight:500;cursor:pointer;
  transition:background-position .36s var(--ease),background-color .16s,transform .13s var(--ease),box-shadow .18s}
.vq-btn:hover{background-color:var(--panel-hi)}
.vq-btn:disabled,.vq-btn[aria-disabled="true"]{opacity:.5;cursor:default}
.vq-btn--primary{background:var(--action) 32% 50% / 130% 100%;padding-inline:15px;font-weight:600;
  border:0;color:var(--btn-primary-ink);box-shadow:0 3px 10px -3px color-mix(in srgb,var(--vq-b) 35%,transparent)}
.vq-btn--primary:hover{background-position:95% 50%;box-shadow:0 4px 14px -3px color-mix(in srgb,var(--vq-b) 45%,transparent)}
.vq-btn--primary:hover svg{animation:vqTip .33s var(--ease)}
@keyframes vqTip{0%,100%{transform:none}45%{transform:rotate(-13deg) scale(1.14)}}
.vq-btn--ghost{border-color:transparent;color:var(--ink-2)}
.vq-btn--ghost:hover{color:var(--link)}
.vq-page .vq-report{font-size:12.5px;white-space:nowrap;text-decoration:none;padding:0 9px}
.vq-report svg{transition:transform .18s var(--ease)}
.vq-report:hover svg{transform:translateY(-1px)}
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
.vq-grid::before,.vq-dialog-head::before{
  content:"";position:absolute;inset:0;z-index:-2;opacity:.78;
  background:
    radial-gradient(ellipse 28% 122% at 4% 102%,color-mix(in srgb,var(--vq-a) 31%,transparent),transparent),
    radial-gradient(ellipse 30% 130% at 24% 115%,color-mix(in srgb,var(--vq-b) 43%,transparent),transparent),
    radial-gradient(ellipse 36% 144% at 51% -35%,color-mix(in srgb,var(--vq-c) 28%,transparent),transparent),
    radial-gradient(ellipse 25% 135% at 80% 113%,color-mix(in srgb,var(--vq-d) 27%,transparent),transparent),
    radial-gradient(ellipse 18% 138% at 99% 0%,color-mix(in srgb,var(--vq-e) 43%,transparent),transparent),
    linear-gradient(var(--glass),var(--glass)),var(--spectrum);
}
/* Share a horizon below the numbers. Stretch the coastlines, not the trees or sky objects. */
:is(.vq-grid,.vq-dialog-head):has(>.vq-scene){padding-bottom:39px}
:is(.vq-grid,.vq-dialog-head):has(>.vq-scene)::before{content:none}
.vq-scene{--art:42px;position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.vq-scene svg{display:block;position:absolute;bottom:0;left:0;width:100%;max-width:none;height:var(--art)}
.vq-dialog-head .vq-land{animation:vqDawn .55s var(--ease)}
@keyframes vqDawn{from{transform:translateY(6px);opacity:.5}to{transform:none;opacity:1}}

.vq-scene[data-scene="island"]{
  --water:#1a5b70;--foam:#8ce8e4;--coast:#20505c;--palm:#0b313e;--sand:#346871;--glint:#ffe7ae;
  background:
    radial-gradient(ellipse 19% var(--art) at 68% 94%,#eec58969,transparent 88%),
    radial-gradient(ellipse 70% calc(2 * var(--art)) at 26% 106%,#3abbb6b8,transparent),
    linear-gradient(121deg,#192e47,#163c47 54%,#1c3740)}
.vq-page[data-theme="light"] .vq-scene[data-scene="island"]{
  --water:#68ced5;--foam:#e0fffa;--coast:#6bbac4;--palm:#147778;--sand:#f8d295;--glint:#ffb33e;
  background:
    radial-gradient(ellipse 26% calc(2 * var(--art)) at 68% 96%,#ffefc6 4%,transparent 84%),
    radial-gradient(ellipse 72% 125% at 10% 112%,#78dcdd94,transparent),
    linear-gradient(120deg,#d5ebff,#dcf7f4 57%,#c1f1df)}
.vq-scene .vq-palms,.vq-scene .vq-moonlight{width:auto;left:24%;transform:translateX(-50%)}
.vq-scene .vq-moonlight{left:68%}
.vq-scene .vq-sun,.vq-page[data-theme="light"] .vq-crescent{display:none}
.vq-page[data-theme="light"] .vq-sun{display:block}
.vq-ripples{transition:transform 1.2s var(--ease)}
.vq-grid:hover .vq-ripples{transform:translateX(1.5%)}

.vq-scene[data-scene="aurora"]{
  --range:#3d4b78;--ridge:#2a335b;--rock:#1b2545;--ice:#bacdee;--stars:#d3fff9;
  --polar:#4ceac9;--violet:#a888ff;--blue:#65b7fd;
  background:
    radial-gradient(ellipse 42% calc(2 * var(--art)) at 26% 117%,#118f9d9c,transparent),
    radial-gradient(ellipse 52% calc(2 * var(--art)) at 77% 118%,#9958d9a8,transparent),
    linear-gradient(120deg,#162a44,#252650 52%,#32264d)}
.vq-page[data-theme="light"] .vq-scene[data-scene="aurora"]{
  --range:#a5b6e2;--ridge:#8c9bd2;--rock:#6879ad;--ice:#f8fbff;--stars:#fff;
  --polar:#14c7ad;--violet:#a473f4;--blue:#5c94ef;
  background:
    radial-gradient(ellipse 48% calc(2 * var(--art)) at 22% 108%,#6ce4dc99,transparent),
    radial-gradient(ellipse 52% calc(2 * var(--art)) at 78% 118%,#dbaaffb5,transparent),
    linear-gradient(120deg,#d8f4f9,#e1e7ff 52%,#f2e6ff)}
.vq-scene .vq-lights{height:calc(var(--art) * 1.55);width:108%;left:-4%;
  mask-image:linear-gradient(transparent,#0002 20%,#000 64%),repeating-linear-gradient(104deg,#000d,#000 4px,#000e 10px,#000 19px);
  mask-composite:intersect;transform-origin:bottom;transition:transform 1.4s var(--ease)}
.vq-grid:hover .vq-lights{transform:translateX(-2%) scaleY(1.08)}

/* Sunset keeps the same foreground, ridges and horizon in both modes. */
.vq-scene[data-scene="sunset"]{--glow:var(--art);--horizon:57%;
  --distant:#614665;--hills:#3c3b5c;--near-hills:#282c46;
  --disc:linear-gradient(#ffe2af,#ffb278);--halo:#ff946b68;
  background:
    radial-gradient(ellipse 19% var(--glow) at var(--horizon) 100%,#ffc078,#f58a65ad 48%,transparent),
    radial-gradient(ellipse 48% calc(2 * var(--glow)) at var(--horizon) 111%,#dd6f65,#b75e798c 53%,transparent),
    linear-gradient(164deg,#252f4b 2%,#363558 45%,#50364d 85%,#442f45)}
.vq-page[data-theme="light"] .vq-scene[data-scene="sunset"]{
  --distant:#e69eac;--hills:#bb93b5;--near-hills:#897bab;
  --disc:linear-gradient(#fff9da 4%,#ffdc79 45%,#ff884e);--halo:#ffab42a8;
  background:
    radial-gradient(ellipse 21% var(--glow) at var(--horizon) 100%,#fff5b7 4%,#ffc279de 53%,transparent),
    radial-gradient(ellipse 47% calc(2.2 * var(--glow)) at var(--horizon) 111%,#ffb179,#ffb39fbb 54%,transparent),
    linear-gradient(169deg,#efe8ff 2%,#fff4ef 35%,#ffddd5 70%,#e4c3e3 100%)}
.vq-scene[data-scene="sunset"]::before{content:"";position:absolute;left:var(--horizon);bottom:calc(var(--art) * .1);transform:translateX(-50%);
  width:calc(var(--art) * .7);height:calc(var(--art) * .7);border-radius:50%;background:var(--disc);
  box-shadow:0 0 calc(var(--glow) * .6) 4px var(--halo)}
.vq-scene[data-scene="sunset"] svg{height:calc(var(--art) * 1.08)}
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
.vq-budget-head .vq-btn[aria-expanded="true"]{background:var(--selected);color:var(--link)}
.vq-amount{display:grid;gap:5px;flex:0 1 170px;min-width:0}
.vq-budget-edit{margin-top:10px}

/* Price schedule and recent spend */
.vq-price-changes{background:color-mix(in srgb,var(--link) 5%,var(--panel));padding:4px 13px;border:1px solid var(--line);border-radius:12px}
.vq-price-changes summary{color:var(--link)}
.vq-price-changes ul{list-style:none;padding:0;margin:0 0 7px}
.vq-price-changes li{padding:9px 4px;display:flex;gap:6px 16px;flex-wrap:wrap;justify-content:space-between;align-items:baseline;border-top:1px solid var(--line)}
.vq-price-changes strong{font-weight:550;color:var(--ink);overflow-wrap:anywhere}
.vq-pricing-source{overflow-wrap:anywhere}
.vq-pricing-source .vq-warning{display:inline;color:var(--amber)}
.vq-insights{font-size:12px;color:var(--ink-2);margin:5px 0 9px}
.vq-insights summary{display:flex;align-items:center;cursor:pointer;list-style:none}
.vq-insights > summary{gap:7px;min-height:38px;padding:6px 4px;font-weight:550;flex-wrap:wrap}
.vq-insights summary::-webkit-details-marker{display:none}
.vq-insights summary:hover,.vq-insights[open] > summary{color:var(--link)}
.vq-insights .vq-chev{flex:none;transition:transform .23s var(--ease)}
.vq-insights[open] > summary .vq-chev,.vq-dates[open] .vq-chev{transform:rotate(90deg)}
.vq-warning{color:var(--amber);flex:1}
.vq-hero-date{margin-left:auto;color:var(--ink-3);font-weight:400}
.vq-charts{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:12px}
.vq-insights[open] .vq-charts,.vq-dates[open] > div{animation:vqRowIn .3s var(--ease)}
.vq-chart{--tint:var(--vq-b);display:flex;flex-direction:column;min-width:0;padding:16px clamp(14px,2cqw,22px) 14px;
  border:1px solid var(--line);border-radius:var(--r-card);color:var(--ink-2);
  background:radial-gradient(ellipse 85% 85% at 10% -18%,color-mix(in srgb,var(--tint) 12%,transparent),transparent),
    color-mix(in srgb,var(--ink) 2%,var(--panel))}
.vq-chart-head,.vq-insight-foot,.vq-chart-caption{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap}
.vq-chart-head h3,.vq-insight-foot span{display:flex;align-items:center;gap:7px}
.vq-chart-head h3{font-size:13px;font-weight:600;color:var(--ink);margin:0}
.vq-chart-head svg{color:var(--link);stroke-width:2}
.vq-chart-caption,.vq-insight-foot{color:var(--ink-3);font-size:11.5px}
.vq-chart-caption{margin-top:auto;padding-top:10px;overflow-wrap:anywhere}
.vq-chart-caption strong{color:var(--mint);font-weight:550}
.vq-insight-foot{justify-content:flex-start;gap:5px 24px;padding:11px 5px 8px}
.vq-insight-foot span:last-child{margin-left:auto}
.vq-band-block{--valley-ramp:linear-gradient(90deg,var(--vq-a),var(--vq-b),var(--vq-c));
  --peak-ramp:repeating-linear-gradient(125deg,transparent 0 4px,#fff4 4px 6px),linear-gradient(120deg,#ec9578,#f7bd74)}
.vq-page[data-theme="light"] .vq-band-block{
  --peak-ramp:repeating-linear-gradient(125deg,transparent 0 4px,#fff5 4px 6px),linear-gradient(120deg,#d86746,#ec973f)}
.vq-page[data-theme="dark"][data-palette="sunset"] .vq-band-block{
  --valley-ramp:linear-gradient(90deg,var(--vq-a),var(--vq-b));
  --peak-ramp:repeating-linear-gradient(125deg,transparent 0 5px,#ffddbd42 5px 7px),linear-gradient(110deg,#ae6862,#bd795d)}
.vq-legend,.vq-legend span{display:inline-flex;align-items:center;gap:6px}
.vq-legend{gap:14px;font-size:11.5px}
.vq-swatch{width:17px;height:8px;border-radius:3px;background:var(--valley-ramp)}
.vq-swatch.is-peak,.vq-seg[data-tier="peak"]{background:var(--peak-ramp)}
.vq-band-wrap{position:relative;margin-top:38px}
.vq-band{display:grid;grid-template-columns:repeat(24,minmax(0,1fr));height:23px;gap:2px;border-radius:6px}
.vq-hour{display:flex;min-width:0}
.vq-seg{flex-basis:0;transition:box-shadow .15s}
.vq-seg:first-child{border-radius:2px 0 0 2px}
.vq-seg:last-child{border-top-right-radius:2px;border-bottom-right-radius:2px}
.vq-hour:first-child .vq-seg:first-child{border-top-left-radius:6px;border-bottom-left-radius:6px}
.vq-hour:last-child .vq-seg:last-child{border-top-right-radius:6px;border-bottom-right-radius:6px}
.vq-seg[data-tier="valley"]{background:var(--valley-ramp) var(--pos) 50% / 2400% 100%}
.vq-seg:hover{box-shadow:inset 0 0 0 2px #fff9,0 0 12px -3px var(--link)}
.vq-band-now{position:absolute;top:-5px;bottom:-3px;width:2px;transform:translateX(-50%);border-radius:3px;
  background:var(--ink);box-shadow:0 0 0 1px var(--panel);pointer-events:none}
.vq-band-now::before{content:"";position:absolute;top:-1px;left:50%;transform:translateX(-50%);
  width:6px;height:6px;border-radius:50%;background:var(--ink);box-shadow:0 0 0 1px var(--panel)}
.vq-now-label,.vq-seg::after,.vq-day::after{position:absolute;z-index:1;bottom:calc(100% + 10px);transform:translateX(-50%);
  font-size:11px;line-height:20px;font-weight:550;white-space:nowrap;border-radius:6px;padding:0 7px;pointer-events:none}
.vq-now-label{left:clamp(38px,var(--pos),100% - 38px);background:var(--track);color:var(--ink)}
.vq-seg::after,.vq-day::after{content:attr(data-tip);background:var(--ink);color:var(--bg);
  box-shadow:0 2px 10px #0002;opacity:0;transition:opacity .12s;visibility:hidden}
.vq-seg::after{left:clamp(76px,var(--pos),100% - 76px)}
.vq-seg:hover::after,.vq-day:hover::after{opacity:1;visibility:visible}
.vq-band:has(.vq-seg:hover) ~ .vq-now-label{visibility:hidden}
.vq-band-labels{display:grid;grid-template-columns:1fr 2fr 2fr 2fr 1fr;line-height:16px;margin-top:7px;
  font-size:10.5px;color:var(--ink-3);text-align:center}
.vq-band-labels span:first-child{text-align:left}
.vq-band-labels span:last-child{text-align:right}
.vq-schedule,.vq-spend-stats{margin:13px 0 0;padding:11px 0 0;border-top:1px solid var(--line)}
.vq-schedule{display:grid;gap:6px}
.vq-rule{display:grid;grid-template-columns:minmax(76px,19%) minmax(0,1fr);gap:8px;line-height:19px}
.vq-rule dt,.vq-spend-stats dt{color:var(--ink-3)}
.vq-rule dd{display:flex;gap:4px 15px;flex-wrap:wrap;align-items:baseline;margin:0;color:var(--ink)}
.vq-dates{display:contents}
.vq-dates summary{color:var(--link);gap:3px;width:fit-content;font-size:11.5px}
.vq-dates > div{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--ink-2);font-size:11.5px;padding:4px 0;flex-basis:100%}
.vq-spend{--tint:var(--vq-d)}
.vq-spend .vq-chart-head svg{stroke-width:3}
.vq-spend .vq-chart-head strong{font-size:14px;color:var(--ink);font-weight:600}
.vq-empty-spend{text-align:center;color:var(--ink-3);margin:24px 0 15px;font-size:11.5px}
.vq-spark{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin:12px 0 0}
.vq-day{min-width:0;position:relative;text-align:center;font-size:11px;color:var(--ink-3)}
.vq-day[data-today]{color:var(--link);font-weight:650}
.vq-day::after{left:50%;bottom:calc(100% + 4px)}
.vq-day:first-child::after{left:0;transform:none}
.vq-day:last-child::after{left:auto;right:0;transform:none}
.vq-day-track{position:relative;display:flex;align-items:flex-end;justify-content:center;height:48px;margin-bottom:7px}
.vq-day-track::before{position:absolute;content:"";bottom:0;width:80%;height:2px;border-radius:3px;background:var(--line-2)}
.vq-day[data-today] .vq-day-track::before{background:var(--link)}
.vq-spark[data-empty] .vq-day-track{height:2px}
.vq-spark[data-empty]{margin-top:2px}
.vq-sb{width:65%;max-width:32px;min-height:3px;border-radius:5px 5px 1px 1px;transform-origin:bottom;
  background:linear-gradient(170deg,var(--vq-c),var(--vq-b) 52%,var(--vq-a));transition:height .32s var(--ease)}
.vq-insights[open] .vq-sb{animation:vqBar .42s var(--ease)}
.vq-day[data-today] .vq-sb{background:linear-gradient(170deg,var(--vq-e),var(--vq-d),var(--vq-c))}
.vq-page[data-theme="dark"][data-palette="sunset"] .vq-day:not([data-today]) .vq-sb{
  background:linear-gradient(165deg,#b2a0cc,#767fb4)}
@keyframes vqBar{from{transform:scaleY(0)}to{transform:scaleY(1)}}
.vq-spend-stats{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;font-size:11.5px}
.vq-spend-stats dd{margin:0;font-size:18px;line-height:1.35;font-weight:600;color:var(--ink);overflow-wrap:anywhere}
.vq-spend-stats small{font-size:11px;color:var(--ink-2);font-weight:400}


/* ---- queue card (§4.4) ---- */
.vq-queue-head{display:flex;align-items:center;gap:16px;flex-wrap:wrap;border-bottom:1px solid var(--line-2)}
.vq-queue-title{margin:0;padding-right:16px;border-right:1px solid var(--line-2);font-size:15px;font-weight:600;letter-spacing:-.01em}
.vq-tabs{position:relative;display:grid;grid-template-columns:repeat(3,1fr);align-items:stretch;min-height:44px}
.vq-tabs::after{content:"";position:absolute;left:0;bottom:-1px;height:3px;border-radius:3px;
  width:33.33333%;transform:translateX(calc(100% * var(--vq-tab)));background:var(--spectrum);
  transition:transform .24s var(--ease);pointer-events:none}
.vq-tab{display:inline-flex;align-items:center;justify-content:center;gap:6px;
  border:0;padding:0 12px;background:transparent;color:var(--ink-2);font-family:inherit;font-size:14px;cursor:pointer}
.vq-tab:hover{color:var(--link)}
.vq-tab[aria-selected="true"]{color:var(--ink);font-weight:650}
.vq-tab .vq-c{font-size:12px;color:var(--ink-3)}
.vq-tab[aria-selected="true"] .vq-c{color:var(--link)}
.vq-activity{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;padding:9px 0;border-bottom:1px solid var(--line-2)}
.vq-state{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;min-height:30px;border:1px solid transparent;border-radius:9px;
  cursor:pointer;background:transparent;color:var(--ink-2);font:inherit;font-size:12px;line-height:1.4}
.vq-state .vq-dot{background:var(--ink-3);width:6px;height:6px}
.vq-state[data-state="running"] .vq-dot{background:var(--mint)}
.vq-state[data-state="review"] .vq-dot{background:var(--amber-dot);box-shadow:0 0 0 3px color-mix(in srgb,var(--amber-dot) 16%,transparent)}
.vq-state[data-state="review"]{color:var(--amber)}
.vq-state:hover,.vq-state[aria-pressed="true"]{border-color:var(--line);color:var(--link);background:var(--selected)}
.vq-state strong{font-variant-numeric:tabular-nums;font-size:12.5px;font-weight:650}
.vq-activity .vq-link{font-size:12px}
.vq-trow .vq-k-status .vq-tag{white-space:normal;line-height:1.35}
.vq-diagnostic{border:1px solid var(--line);border-radius:12px;margin-top:12px;padding:13px;background:var(--panel);
  font-size:12px;line-height:1.6;color:var(--ink-2)}
.vq-diagnostic p{margin:0 0 9px}
.vq-diagnostic textarea.vq-input{display:block;resize:vertical;width:100%;height:auto;min-height:8em;max-height:35vh;
  font-size:12px;line-height:1.55;color:var(--ink);padding:10px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.vq-diagnostic .vq-detail-actions{margin-top:8px;align-items:center}
.vq-diagnostic [role="status"]{color:var(--link)}
.vq-overlap-icon{display:inline-flex;flex:none;color:var(--amber)}
.vq-overlap{display:flex;align-items:flex-start;gap:7px;margin:10px 0 0;padding:9px 11px;border-radius:10px;
  font-size:12px;line-height:1.55;color:var(--amber);background:color-mix(in srgb,var(--amber) 8%,var(--panel));overflow-wrap:anywhere}
.vq-overlap svg{flex:none;margin-top:2px}
.vq-receipt-note{display:flex;gap:7px;align-items:flex-start;margin:10px 0 0;font-size:12px;line-height:1.6;color:var(--ink-2)}
.vq-receipt-note[data-review="true"]{color:var(--amber)}
.vq-receipt-note svg{flex:none;margin-top:2px}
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
.vq-page[data-theme="light"] .vq-trow.is-open::after{opacity:.075}
.vq-trow.vq-new,.vq-detail{animation:vqRowIn .25s var(--ease)}
@keyframes vqRowIn{from{opacity:0;transform:translateY(-5px)}to{opacity:1;transform:none}}
.vq-task{display:flex;align-items:center;gap:9px;min-width:0;border:0;padding:4px 0;min-height:33px;text-align:left;
  background:transparent;color:var(--ink);font:inherit;cursor:pointer}
.vq-task .vq-chev{flex:none;color:var(--ink-3);transition:transform .23s var(--ease),color .15s}
.vq-task[aria-expanded="true"] .vq-chev{transform:rotate(90deg);color:var(--link)}
.vq-task:hover{color:var(--link)}
.vq-tname,.vq-tid{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vq-task[aria-expanded="true"] .vq-tname{white-space:normal;overflow-wrap:anywhere;line-height:1.55}
.vq-compact-cost{display:none}
.vq-tname{font-size:14px;font-weight:550}
.vq-tid{color:var(--ink-3);font-size:11px;flex:none;max-width:24%}
.vq-cell{font-size:13px;color:var(--ink-2);min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vq-k-time{white-space:normal;overflow-wrap:anywhere}
.vq-right{text-align:right}
.vq-tag{display:inline-flex;align-items:center;gap:7px;font-size:12px;white-space:nowrap}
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
  transition:background .14s var(--ease);white-space:nowrap}
.vq-link:enabled:hover{color:var(--ink);background:var(--panel-hover)}
.vq-link:disabled{cursor:default;opacity:.48}
.vq-link--danger:enabled:hover,.vq-link--danger[aria-expanded="true"]{color:var(--red);background:var(--red-soft)}
.vq-row-actions .vq-link--danger:enabled svg{color:var(--red)}
.vq-link svg{width:15px;height:15px;flex:none}
.vq-link.vq-resume,.vq-detail-actions .vq-btn--ghost{color:var(--link)}
.vq-row-actions .vq-link:not(.vq-link--danger) svg{animation:vqTip .31s var(--ease)}
.vq-detail{grid-column:1/-1;min-width:0;padding:0 6px 5px 25px}
.vq-detail-prompt{margin:0;font-size:13px;line-height:1.65;color:var(--ink-2);white-space:pre-wrap;overflow-wrap:anywhere}
.vq-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,max(160px,22%)),1fr));gap:10px 18px;margin-top:12px}
.vq-meta-item{min-width:0}
.vq-meta-item .vq-k{display:flex;align-items:center;gap:5px;margin-bottom:3px;font-size:11.5px;color:var(--ink-3)}
.vq-meta-item .vq-k svg{color:var(--accent)}
.vq-meta-item .vq-v{font-size:12.5px;color:var(--ink-2);overflow-wrap:anywhere}
.vq-meta-item .vq-v.vq-mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.vq-detail-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.vq-retask{margin:13px 0 4px;padding:14px;border-radius:14px;border:1px solid var(--line);
  background:var(--panel);animation:vqRowIn .25s var(--ease)}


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
.vq-sync-status{display:inline-flex;align-items:center;gap:6px;color:var(--mint);white-space:nowrap}
.vq-sync-status[data-failed="true"]{color:var(--red)}
.vq-sync-status[data-failed="true"] .vq-dot{background:currentColor}
.vq-queue-foot .vq-sync{font-family:var(--font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.vq-foot-tools{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.vq-foot-tools .vq-link{font-size:12px;height:32px;gap:6px}
.vq-foot-tools .vq-link[aria-expanded="true"]:not(.vq-link--danger){color:var(--link);background:var(--selected)}
.vq-foot-tools .vq-link--danger:enabled{color:var(--red)}

/* Budget, preview and confirmation each use the panel's own light/dark colors. */
.vq-editor{--near:var(--vq-a);--far:var(--vq-c);--glyph:var(--accent);
  display:flex;align-items:center;flex-wrap:wrap;gap:12px 16px;padding:14px 17px;border:1px solid var(--line-2);
  border-radius:var(--r-card);background:linear-gradient(110deg,color-mix(in srgb,var(--near) 8%,transparent),
    color-mix(in srgb,var(--far) 4%,transparent) 45%,transparent),var(--panel);
  font-size:13px;line-height:1.55;animation:vqRowIn .22s var(--ease)}
.vq-editor-title{display:flex;align-items:center;gap:11px;min-width:0;flex:1 1 200px;font-weight:580;overflow-wrap:anywhere}
.vq-editor-title small{display:block;margin-top:2px;font-size:12px;color:var(--ink-3);font-weight:400}
.vq-editor .vq-editor-actions{margin-top:0;margin-left:auto}
.vq-editor .vq-input,.vq-editor .vq-btn{font-size:13px;height:36px}
.vq-editor .vq-input{font-variant-numeric:tabular-nums}
.vq-editor [role="alert"]{color:var(--red);font-size:12px}
.vq-confirm,.vq-sync-error{--near:var(--red);--far:var(--vq-e);--glyph:var(--red);
  border-color:color-mix(in srgb,var(--red) 33%,var(--line))}
.vq-confirm{grid-column:1/-1}
.vq-confirm .vq-editor-title{font-weight:500;flex-basis:250px}
.vq-trow .vq-confirm{margin:0 0 4px}
.vq-trow .vq-confirm.vq-timing{--near:var(--vq-a);--far:var(--vq-c);--glyph:var(--link);
  margin:9px 0 4px;border-color:color-mix(in srgb,var(--link) 30%,var(--line))}
.vq-timing .vq-editor-title{flex-basis:335px}
.vq-timing .vq-editor-title strong{font-weight:580}
.vq-timing .vq-editor-title small{color:var(--ink-2)}
.vq-timing .vq-editor-title small:first-of-type{color:var(--amber)}
.vq-timing .vq-editor-actions{max-width:100%}
.vq-timing .vq-editor-actions button{white-space:normal;height:auto;min-height:36px;line-height:1.45}
@container vqapp (max-width:540px){
  .vq-timing .vq-editor-title .vq-glyph{display:none}
  .vq-timing .vq-editor-actions{justify-content:flex-end}
}
.vq-sync-error{margin-bottom:16px}
.vq-btn--danger{background:var(--red);color:var(--btn-primary-ink);font-weight:600;border-color:transparent}
.vq-btn--danger:enabled:hover{background:color-mix(in srgb,var(--red) 88%,var(--ink))}
.vq-preview .vq-editor-title{flex-grow:0}
.vq-preview .vq-batch-limit{color:var(--ink-2)}
.vq-preview .vq-batch-limit[data-split="true"]{color:var(--amber);font-weight:560}
.vq-preview .vq-inline-result .vq-warning{flex:0 1 auto}
.vq-preview-controls{display:flex;align-items:center;gap:8px}
.vq-preview-controls .vq-input{width:82px}
.vq-preview .vq-inline-result{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;
  padding:8px 12px;min-width:0;margin-left:auto;overflow-wrap:anywhere;animation:vqRowIn .21s var(--ease);
  background:var(--panel-hover);border-radius:var(--r-md);font-size:12.5px;color:var(--ink-2)}
.vq-inline-result strong,.vq-inline-result svg{color:var(--link)}
.vq-preview .vq-inline-result[role="alert"]{flex-wrap:nowrap;color:var(--red);background:var(--red-soft)}
.vq-inline-result[role="alert"] svg{flex:none;color:inherit}

/* ---- dialog (§4.5) ---- */
.vq-overlay{position:fixed;inset:0;z-index:50;background:var(--veil);backdrop-filter:blur(9px);
  display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;padding:16px;
  animation:vqFade .19s var(--ease)}
@keyframes vqFade{from{opacity:0}to{opacity:1}}
.vq-dialog{--pad:22px;width:100%;max-width:552px;max-height:100%;display:flex;flex-direction:column;overflow:hidden;
  background:var(--panel);border:1px solid var(--line-2);border-radius:20px;box-shadow:var(--shadow-pop);
  animation:vqPop .26s var(--ease)}
@keyframes vqPop{from{opacity:0;transform:translateY(14px) scale(.976)}to{opacity:1;transform:none}}
.vq-dialog-head{position:relative;isolation:isolate;overflow:hidden;flex:none;padding:18px var(--pad) 19px;
  border-bottom:1px solid var(--line)}
.vq-dialog-head h2{display:flex;align-items:center;gap:9px;margin:0;font-size:18px;line-height:26px;font-weight:650;
  letter-spacing:-.01em;padding-right:36px;color:var(--ink)}
.vq-dialog-head h2 svg{color:var(--link);stroke-width:2}
.vq-dialog-head p{margin:5px 26px 0 0;font-size:12px;color:var(--ink-2);line-height:1.5}
.vq-dialog-close{position:absolute;top:14px;right:14px;width:32px;height:32px;display:grid;place-items:center;
  border-radius:50%;border:1px solid var(--line);background:color-mix(in srgb,var(--bg) 32%,transparent);
  color:var(--ink-2);cursor:pointer;transition:background .18s,color .18s}
.vq-dialog-close:hover{background:var(--panel-hi);color:var(--ink)}
.vq-plan{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:12px;margin:17px 0 0}
.vq-plan > div{min-width:0}
.vq-plan > div + div{padding-left:18px;border-left:1px solid var(--line-2)}
.vq-plan dt{font-size:11.5px;color:var(--ink-2)}
.vq-plan dd{font-size:16px;line-height:1.4;letter-spacing:-.01em;color:var(--ink);font-weight:600;margin:3px 0 0;overflow-wrap:anywhere}
.vq-dialog-body{padding:18px var(--pad);display:flex;flex-direction:column;gap:15px;min-height:0;
  overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scroll-padding:14px}
.vq-dialog-body > *{flex:none;min-width:0}
.vq-composer{margin:0;padding:0 14px;background:color-mix(in srgb,var(--panel-hi) 60%,var(--panel));
  border:1px solid var(--line-2);border-radius:13px;transition:border-color .17s,box-shadow .17s}
.vq-composer:focus-within{border-color:color-mix(in srgb,var(--link) 70%,var(--panel));
  box-shadow:0 0 0 3px color-mix(in srgb,var(--link) 10%,transparent)}
.vq-composer:has(.vq-invalid){border-color:var(--red);box-shadow:0 0 0 3px var(--red-soft)}
.vq-composer .vq-field{padding:11px 0 10px}
.vq-composer .vq-field + .vq-field{border-top:1px solid var(--line)}
.vq-composer .vq-field .vq-label{margin-bottom:5px}
.vq-editor-label{display:flex;align-items:center;justify-content:space-between;gap:6px}
.vq-editor-label small{font-size:10.5px;color:var(--ink-3);font-weight:400}
.vq-field:focus-within .vq-editor-label{color:var(--link)}
.vq-composer .vq-invalid .vq-editor-label{color:var(--red)}
.vq-composer .vq-field :is(.vq-input,.vq-textarea){display:block;background:transparent;border:0;box-shadow:none;
  padding:0;border-radius:0;outline:none;line-height:1.55;color:var(--ink)}
.vq-composer .vq-input{font-size:15px;font-weight:550;height:25px}
.vq-composer .vq-textarea{font-size:13.5px;min-height:78px}
.vq-dialog :is(input,textarea)::placeholder{color:var(--ink-3);font-weight:400;opacity:1}

.vq-field{display:block;min-width:0}
.vq-field > label,.vq-field .vq-label{display:block;font-size:12px;font-weight:500;color:var(--ink-2);margin-bottom:7px}
.vq-input,.vq-textarea{width:100%;background:var(--control);border:1px solid var(--control-edge);
  border-radius:9px;color:var(--ink);font-family:inherit;font-size:13.5px;padding:10px 12px;
  transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}
.vq-input{height:40px;padding-top:0;padding-bottom:0}
.vq-textarea{min-height:84px;resize:vertical;line-height:1.6}
.vq-input:focus,.vq-textarea:focus{outline:none;border-color:var(--link);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--link) 14%,transparent)}
.vq-err{font-size:11.5px;color:var(--red);margin-top:6px}

/* The option list and the closed control share the active palette. */
.vq-choice,.vq-pin{--near:var(--vq-a);--far:var(--vq-b);--glyph:var(--accent);position:relative;min-width:0;
  border-radius:13px;background:var(--control);box-shadow:inset 0 0 0 1px var(--control-edge);
  transition:box-shadow .18s var(--ease)}
.vq-choice[data-kind="workspace"]{--far:var(--vq-c);
  background:linear-gradient(115deg,color-mix(in srgb,var(--vq-b) 8%,transparent),transparent 55%,
    color-mix(in srgb,var(--vq-c) 5%,transparent)),var(--control)}
.vq-pin,.vq-choice[data-kind="permission"]{--near:var(--vq-c);--far:var(--vq-e);--glyph:var(--accent-alt)}
.vq-pin{background:linear-gradient(115deg,color-mix(in srgb,var(--vq-c) 6%,transparent),transparent 55%,
  color-mix(in srgb,var(--vq-e) 6%,transparent)),var(--control)}
.vq-choice-face,.vq-pin-toggle{display:flex;align-items:center;gap:11px;padding:11px 13px;min-width:0;
  min-height:57px;width:100%;border-radius:inherit;text-align:left;transition:background-color .16s}
.vq-glyph{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--glyph);
  background:linear-gradient(140deg,color-mix(in srgb,var(--near) 21%,transparent),color-mix(in srgb,var(--far) 12%,transparent));
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--near) 17%,transparent);
  transition:transform .27s var(--ease)}
.vq-glyph svg{stroke-width:1.8}
.vq-choice-copy{flex:1;min-width:0;display:grid;gap:2px}
.vq-choice-copy > *,.vq-selection{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.vq-choice-label,.vq-choice-hint,.vq-selection{color:var(--ink-3);font-size:11.5px;line-height:1.45}
.vq-choice-label span{color:var(--accent)}
.vq-choice-copy strong{font-size:13px;font-weight:550;line-height:1.5;color:var(--ink);animation:vqRowIn .2s var(--ease)}
.vq-choice-hint{overflow-wrap:anywhere;white-space:normal}
.vq-choice-chevron{flex:none;transform:rotate(90deg);color:var(--ink-3);transition:color .16s,transform .22s var(--ease)}
.vq-choice:hover,.vq-pin:has(.vq-pin-toggle:hover),.vq-pin:has(.vq-pin-fields){
  box-shadow:inset 0 0 0 1px var(--ring)}
.vq-pin-toggle:hover .vq-glyph,.vq-choice:hover .vq-glyph{transform:translateY(-1px) scale(1.05)}
.vq-choice:hover .vq-choice-chevron,.vq-pin-toggle:hover .vq-choice-chevron{color:var(--link)}
.vq-choice:focus-within{box-shadow:inset 0 0 0 1px var(--accent),0 0 0 3px var(--panel-hover)}
.vq-choice .vq-select{position:absolute;inset:0;margin:0;padding:0;border:0;border-radius:inherit;
  width:100%;height:100%;min-width:0;background:transparent;color:transparent;outline:none;box-shadow:none;
  cursor:pointer;appearance:none;color-scheme:inherit;font:inherit;font-size:13px}
.vq-select option,.vq-select optgroup{background:var(--menu);color:var(--ink);font:inherit}
.vq-select optgroup{font-weight:600;color:var(--ink-2)}
@supports (appearance:base-select) and selector(::picker(select)){
  .vq-choice .vq-select,.vq-choice .vq-select::picker(select){appearance:base-select}
  .vq-choice .vq-select{overflow:hidden;white-space:nowrap}
  .vq-choice .vq-select::picker-icon{display:none}
  .vq-choice .vq-select::picker(select){color:var(--ink);background:var(--menu);font-family:var(--font-sans);
    border:1px solid var(--control-edge);box-shadow:0 10px 32px -12px color-mix(in srgb,var(--ink) 23%,#0004);
    margin-block:5px;padding:5px;box-sizing:border-box;border-radius:13px;max-height:min(322px,48vh);
    width:anchor-size(width);min-width:0;max-width:calc(100vw - 32px);overflow-y:auto;overflow-x:hidden;
    scrollbar-width:thin;overscroll-behavior:contain}
  .vq-choice:has(.vq-select:open) .vq-choice-chevron{
    color:var(--link);transform:rotate(-90deg)}
  .vq-choice .vq-select:open::picker(select){animation:vqFade .15s var(--ease)}
  .vq-select optgroup{color:var(--ink-3);font-weight:550;font-size:11.5px;padding:5px 0 0;margin:5px 0 0;border-top:1px solid var(--line)}
  .vq-select option{display:grid;grid-template-columns:minmax(0,1fr) 16px;align-items:center;gap:1px 6px;
    padding:9px 10px;font-size:13px;font-weight:450;line-height:1.45;min-height:36px;
    border:0;border-radius:8px;cursor:pointer;white-space:normal;overflow-wrap:anywhere}
  .vq-select option[hidden]{display:none}
  .vq-select option[data-detail]::after{content:attr(data-detail);grid-column:1;grid-row:2;color:var(--ink-3);font-size:11.5px}
  .vq-select option::checkmark{grid-column:2;grid-row:1/-1;align-self:center;justify-self:end;color:var(--link);font-size:14px}
  .vq-select option:hover,.vq-select option:focus{background:var(--panel-hi)}
  .vq-select option:checked{color:var(--link);font-weight:600;background:var(--selected)}
  .vq-select option:focus-visible{outline:1px solid var(--ring);outline-offset:-1px}
}
@media (forced-colors:active){
  .vq-choice .vq-select{forced-color-adjust:none}
  .vq-choice .vq-select::picker(select){forced-color-adjust:auto}
  .vq-choice,.vq-pin,.vq-ws-new{outline:1px solid ButtonBorder}
  .vq-choice:focus-within{outline:2px solid Highlight}
}

.vq-ws-title,.vq-ws-heading,.vq-ws-row,.vq-editor-actions,.vq-field-hint{display:flex;align-items:center;gap:7px}
.vq-ws-title{justify-content:space-between;margin-bottom:6px;min-height:26px;font-size:12.5px;font-weight:550;color:var(--ink)}
.vq-ws-title .vq-link{font-size:12px;color:var(--link);font-weight:500;padding:0 5px}
.vq-ws-new,.vq-pin-fields{animation:vqRowIn .24s var(--ease)}
.vq-ws-new{margin-top:9px;border-radius:13px;padding:13px;border:1px solid var(--ring);
  background:linear-gradient(120deg,color-mix(in srgb,var(--vq-a) 6%,transparent),
    color-mix(in srgb,var(--vq-c) 4%,transparent)),var(--panel)}
.vq-ws-heading{color:var(--link);font-weight:600;margin-bottom:10px}
.vq-ws-inputs{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:10px}
.vq-ws-row{gap:0;position:relative}
.vq-ws-new .vq-input{height:37px;padding-inline:10px;font-size:12.5px}
.vq-ws-row:has(.vq-btn) .vq-input{padding-right:76px}
.vq-ws-row .vq-btn{position:absolute;right:4px;height:29px;padding:0 8px;font-size:12px;border-radius:6px;
  background:var(--panel-hi);color:var(--link)}
.vq-ws-row .vq-btn:hover{background:var(--selected)}
.vq-ws-row .vq-input[aria-invalid="true"],.vq-editor .vq-input[aria-invalid="true"]{
  border-color:var(--red);box-shadow:0 0 0 3px var(--red-soft)}
.vq-ws-new .vq-err{display:block}
.vq-ws-new .vq-field .vq-label{margin-bottom:5px}
.vq-editor-actions{margin-top:11px;flex-wrap:wrap;justify-content:flex-end;gap:6px}
.vq-editor-actions .vq-btn{height:32px;font-size:12.5px;padding-inline:10px}
.vq-field-hint{align-items:flex-start;margin:10px 0 0;line-height:1.6;font-size:11.5px;color:var(--ink-3)}
.vq-field-hint svg{flex:none;margin-top:2px;color:var(--accent)}
.vq-editor-actions .vq-field-hint{margin:0 auto 0 0;flex:1 1 195px}
.vq-pin-toggle{font:inherit;color:var(--ink);background:transparent;border:0;cursor:pointer}
.vq-pin-title{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:550}
.vq-pin-title small{color:var(--ink-3);font-size:10.5px;font-weight:400;border:1px solid var(--line);border-radius:6px;padding:0 5px}
.vq-pin-toggle .vq-selection{flex:1;min-width:0;text-align:right}
.vq-pin-toggle[aria-expanded="true"] .vq-choice-chevron{transform:rotate(-90deg);color:var(--link)}
.vq-pin-fields{padding:0 12px 12px}
.vq-effort{grid-column:1/-1;min-width:0;display:flex;flex-direction:column;gap:7px}
.vq-effort-head,.vq-effort-head>span,.vq-model-actions,.vq-default-action{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.vq-effort-head{justify-content:space-between;color:var(--ink-2);font-size:12.5px;line-height:1.5}
.vq-effort-head>span{font-weight:600}
.vq-effort-head>span svg{color:var(--glyph)}
.vq-model-actions{gap:4px 12px}
.vq-default-action,.vq-effort-option{appearance:none;font:inherit;border:0;cursor:pointer;
  transition:color .15s,background .16s,box-shadow .16s}
.vq-default-action{padding:3px 0;border-radius:5px;color:var(--link);background:none;font-size:12px}
.vq-default-action:hover{text-decoration:underline;text-underline-offset:3px}
.vq-effort-options{display:flex;flex-wrap:wrap;gap:3px;padding:3px;background:var(--panel);border:1px solid var(--line-2);border-radius:11px}
.vq-effort-option{flex:1 1 auto;min-height:31px;line-height:1.35;overflow-wrap:anywhere;padding:5px 9px;border-radius:8px;background:transparent;color:var(--ink-2);font-size:12.5px}
.vq-effort-option:hover{background:var(--selected);color:var(--ink)}
.vq-effort-option[aria-pressed="true"]{color:var(--link);background:var(--selected);font-weight:650;
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 32%,transparent)}
.vq-default-action:focus-visible,.vq-effort-option:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.vq-effort-note{color:var(--ink-2);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.vq-effort-note[role="alert"]{color:var(--amber)}
.vq-identity-fields{display:grid;grid-template-columns:minmax(0,1.18fr) minmax(0,1fr);gap:10px}
.vq-identity-fields .vq-choice{background:var(--panel);border-radius:10px}
.vq-identity-fields .vq-choice-face{padding:9px 11px;gap:8px}
.vq-identity-fields .vq-glyph{width:28px;height:28px;border-radius:9px}
.vq-identity-fields .vq-glyph svg{width:16px;height:16px}
.vq-identity-fields .vq-choice:not([data-default]) .vq-choice-copy strong{color:var(--glyph)}

.vq-form-feedback{display:flex;gap:8px;align-items:flex-start;flex:none;margin:6px var(--pad) 10px;
  padding:9px 11px;font-size:12.5px;line-height:1.55;border-radius:var(--r-md);
  background:var(--panel-hover);color:var(--mint);overflow-wrap:anywhere;max-height:22vh;overflow:auto;
  animation:vqRowIn .2s var(--ease)}
.vq-form-feedback svg{flex:none;margin-top:2px}
.vq-form-feedback[data-tone="error"]{color:var(--red);background:var(--red-soft)}
.vq-dialog-foot{display:flex;flex:none;align-items:center;justify-content:space-between;gap:10px;padding:15px var(--pad);
  border-top:1px solid var(--line);background:color-mix(in srgb,var(--panel-hi) 45%,var(--panel))}
.vq-dialog-foot .vq-left{font-size:11.5px;color:var(--ink-3);line-height:1.55;overflow-wrap:anywhere}
.vq-dialog-foot .vq-right{display:flex;align-items:center;gap:6px;flex:none}
.vq-dialog-foot .vq-btn--primary{min-height:38px;gap:9px}
.vq-dialog-foot .vq-btn--primary svg{transition:transform .22s var(--ease)}
.vq-dialog-foot .vq-btn--primary:hover svg{animation:none;transform:translateX(2px)}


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
  .vq-topbar{gap:12px}
  .vq-stat{padding-inline:16px}
  .vq-trow{gap:9px;grid-template-columns:minmax(0,1.8fr) minmax(100px,1fr) 80px 97px 162px}
  .vq-row-actions .vq-link{padding:0 5px}
  .vq-tid{display:none}
}
@container vqapp (max-width:840px){
  .vq-options{order:2;flex-basis:100%}
}
@container vqapp (max-width:760px){
  .vq-h1{font-size:21px}
  .vq-topbar{padding-bottom:14px}
  .vq-trow{grid-template-columns:minmax(0,1fr) 102px 76px 156px}
  .vq-trow > .vq-cell.vq-k-cost,.vq-thead > span:nth-child(4){display:none}
  .vq-compact-cost{display:block}
  .vq-stat-title,.vq-pill{font-size:12px}
  .vq-meta{gap:5px}
  .vq-charts{grid-template-columns:minmax(0,1fr)}
}
@container vqapp (max-width:660px){
  .vq-grid{grid-template-columns:minmax(0,1fr);gap:14px;padding:16px 0}
  .vq-stat{gap:4px}
  .vq-budget{border-left:none;border-top:1px solid var(--line);padding-top:10px;display:grid;grid-template-columns:auto 1fr}
  .vq-money{justify-content:flex-end}
  .vq-budget-head .vq-btn{margin-left:0}
  .vq-meta{grid-column:1/-1}
  .vq-meta{gap:10px}
  .vq-hero-date{font-size:11px}
  .vq-queue-title{display:none}
  .vq-tabs{width:100%}
  .vq-charts{gap:10px}
  .vq-insight-foot{gap:6px 14px}
  .vq-insight-foot span:last-child{margin-left:0}
  .vq-tabs .vq-tab{font-size:13px;padding:0 7px}
  .vq-foot-tools{justify-content:flex-start}
  .vq-editor{padding:12px;gap:10px}
  .vq-editor .vq-editor-title{flex-basis:100%}
  .vq-editor .vq-amount,.vq-editor .vq-preview-controls{flex:auto}
  .vq-preview .vq-inline-result{flex-basis:100%;margin:0}
  .vq-editor .vq-preview-controls .vq-input{flex:1;min-width:0}
  .vq-editor .vq-editor-actions{gap:4px}
  .vq-editor .vq-editor-actions .vq-btn{padding:0 9px}
  .vq-editor .vq-amount{flex-basis:105px}
  .vq-sync-error .vq-btn{margin-left:auto}
  .vq-queue-foot{gap:9px;padding-inline:0}
  .vq-foot-tools{gap:2px}
  .vq-foot-tools .vq-link{gap:4px;padding-inline:5px}
}
@container vqapp (max-width:600px){
  .vq-retask .vq-identity-fields{grid-template-columns:minmax(0,1fr)}
  .vq-retask .vq-editor-actions .vq-field-hint{flex-basis:100%}
  .vq-table .vq-thead{display:none}
  .vq-trow{grid-template-columns:minmax(0,max-content) auto auto;grid-template-areas:"task task actions" "time status actions";
    gap:4px 9px;padding:10px}
  .vq-trow.is-open{grid-template-areas:"task task task" "time status actions"}
  .vq-trow.is-open > .vq-row-actions{align-self:center}
  .vq-trow > .vq-row-actions{justify-self:end}
  .vq-trow > .vq-task{grid-area:task;min-height:26px}
  .vq-trow > .vq-k-status{grid-area:status;min-width:max-content}
  .vq-trow > .vq-k-time{grid-area:time;padding-left:24px;font-size:12px}
  .vq-trow > .vq-row-actions{grid-area:actions}
  .vq-trow .vq-detail{padding:8px 6px 6px 24px}
  .vq-band{gap:1px}
  .vq-rule dd{gap:3px 10px}
  .vq-rule{grid-template-columns:71px minmax(0,1fr)}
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
  .vq-options{gap:5px}
  .vq-page .vq-report{padding-inline:5px;font-size:12px;gap:4px}
  .vq-trow > .vq-row-actions .vq-link:has(svg){font-size:0;gap:0;padding:0 8px;min-height:34px}
  .vq-trow > .vq-row-actions .vq-link svg{width:16px;height:16px}
  .vq-row-actions{max-width:96px}
  .vq-trow > .vq-k-time{padding-left:4px}
  .vq-trow{grid-template-columns:fit-content(40%) minmax(0,1fr) auto}
  .vq-tabs .vq-tab{font-size:12px;padding:0 4px;gap:4px}
  .vq-insights > summary .vq-warning{order:1;flex-basis:100%}
  .vq-tname{font-size:13px}
}
@container vqapp (max-width:390px){
  .vq-palette{gap:4px;padding-inline:5px}
  .vq-palette span{width:18px;height:12px}
  .vq-palettes{gap:2px}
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
@container vqapp (max-width:330px){
  .vq-palette{padding-inline:4px}
  .vq-palette span{width:12px}
  .vq-page .vq-report{padding-inline:3px}
  .vq-report svg{display:none}
}
@media(max-width:540px){
  .vq-overlay{padding:10px}
  .vq-dialog{--pad:15px;border-radius:16px}
  .vq-dialog-head{padding-block:15px}
  .vq-dialog-head p{margin-right:0;font-size:11.5px}
  .vq-plan{gap:7px;margin-top:13px}
  .vq-plan > div + div{padding-left:9px}
  .vq-plan dd{font-size:13px}
  .vq-plan dt{font-size:11px}
  .vq-dialog-body{padding-block:14px;gap:12px}
  .vq-pin-fields .vq-identity-fields,.vq-ws-inputs{grid-template-columns:minmax(0,1fr)}
  .vq-ws-new .vq-editor-actions .vq-field-hint{flex-basis:100%}
  .vq-pin-toggle{display:grid;grid-template-columns:34px minmax(0,1fr) 15px;gap:2px 10px}
  .vq-pin-toggle .vq-glyph{grid-row:1/3}
  .vq-pin-toggle .vq-choice-chevron{grid-column:3;grid-row:1/3}
  .vq-pin-toggle .vq-selection{grid-column:2;text-align:left}
  .vq-dialog-foot{padding-block:12px;flex-wrap:wrap;gap:7px}
  .vq-dialog-foot .vq-right{margin-left:auto}
}
@media(min-width:541px) and (max-height:760px){
  .vq-dialog:has(.vq-pin-fields,.vq-ws-new) .vq-dialog-body{padding-block:12px;gap:10px}
  .vq-dialog:has(.vq-pin-fields,.vq-ws-new) .vq-composer .vq-textarea{min-height:58px}
  .vq-dialog:has(.vq-pin-fields,.vq-ws-new) .vq-dialog-foot{padding-block:11px}
}
@media(max-height:590px){
  .vq-overlay{padding-block:8px}
  .vq-dialog-head{padding-block:11px}
  .vq-dialog-head:has(>.vq-scene){padding-bottom:23px}
  .vq-dialog-head .vq-scene{--art:24px;--glow:21px}
  .vq-dialog-head .vq-scene[data-scene="sunset"] svg{height:24px}
  .vq-dialog-head .vq-scene::before{width:14px;height:14px;bottom:3px}
  .vq-dialog-head p{margin-top:3px;font-size:11.5px}
  .vq-dialog-close{top:7px}
  .vq-plan{margin-top:9px}
  .vq-dialog-foot{padding-block:9px}
  .vq-composer .vq-textarea{min-height:54px}
}
@media(max-height:500px){
  .vq-dialog{overflow:auto}
  .vq-dialog-body{flex:none;overflow:visible}
  .vq-dialog-foot{position:sticky;bottom:0}
}
@media(pointer:coarse){
  .vq-page .vq-palette,.vq-page .vq-tab,.vq-page .vq-task,.vq-page .vq-link,.vq-page .vq-report{min-height:42px}
}

/* Layout follows the host panel, which may be narrower than the window. */
.vq-page{--gutter:clamp(14px,3.5%,52px);--notice:color-mix(in srgb,var(--amber-dot) 14%,var(--bg))}
.vq-page[data-theme="light"]{--notice:color-mix(in srgb,var(--amber-dot) 14%,var(--panel))}
.vq-page .vq-app{max-width:1480px;padding:16px var(--gutter) 24px}
.vq-app>*,.vq-layout>*{min-width:0}
.vq-app>*,.vq-window,.vq-layout{
  --unit:clamp(13px,min(1.64cqw,2.01vh),21px);
  --title:clamp(16px,min(2.1cqw,2.5vh),27px);
  --gap:clamp(15px,min(2.1cqw,2.42vh),28px);
  --rule:color-mix(in srgb,var(--accent) 17%,var(--line))}
.vq-page .vq-topbar{gap:10px;padding-bottom:0;position:relative;z-index:5}
.vq-topbar .vq-h1{font-size:clamp(19px,min(2.6cqw,3.1vh),34px);gap:.46em}
.vq-topbar .vq-mark{width:1.24em;height:1.24em}
.vq-topbar .vq-actions{gap:clamp(7px,1.45cqw,20px);flex-wrap:nowrap}
.vq-topbar .vq-actions>.vq-btn,.vq-topbar .vq-report,.vq-appearance>summary{
  font-size:var(--unit);height:clamp(38px,min(4.3cqw,5vh),56px);border-radius:.68em}
.vq-topbar .vq-btn--primary{padding-inline:1.05em}
.vq-topbar .vq-btn--icon{width:2.1em}
.vq-topbar .vq-btn svg{height:1.22em;width:1.22em}
.vq-appearance,.vq-row-menu{position:relative}
.vq-appearance>summary,.vq-inspect-more>summary,.vq-manage>summary,.vq-row-menu>summary,.vq-window>summary{
  list-style:none;cursor:pointer;color:var(--ink-2)}
.vq-app summary::-webkit-details-marker{display:none}
.vq-appearance>summary,.vq-inspect-more>summary,.vq-manage>summary,.vq-row-menu>summary{
  display:flex;align-items:center;justify-content:center;gap:.5em}
.vq-appearance>summary::before,.vq-appearance>summary::after,.vq-jumps .vq-link+.vq-link::before{
  content:"";height:1.1em;width:1px;background:var(--line-2)}
.vq-appearance>summary::before{margin-right:.55em}
.vq-appearance>summary::after{margin-left:.55em}
.vq-swatch{width:2em;height:1em;border-radius:1em;background:var(--spectrum);box-shadow:0 0 0 2px var(--menu),0 0 0 3px var(--line)}
.vq-appearance>summary svg,.vq-manage>summary svg,.vq-day-title svg{width:1.05em;height:1.05em;transform:rotate(90deg)}
.vq-appearance[open]>summary svg,.vq-manage[open]>summary svg,.vq-window[open] .vq-day-title svg{transform:rotate(-90deg)}
.vq-picker{position:absolute;z-index:4;top:100%;right:0;display:grid;gap:3px;min-width:156px;padding:7px;border:1px solid var(--line);
  background:var(--menu);box-shadow:var(--shadow-pop);border-radius:13px}
.vq-appearance .vq-picker{width:max-content;min-width:192px;max-width:calc(100vw - 32px)}
.vq-picker .vq-palettes{display:grid;gap:1px;padding-bottom:6px;border-bottom:1px solid var(--line)}
.vq-picker .vq-palette,.vq-picker .vq-btn,.vq-picker .vq-link{justify-content:flex-start;gap:10px;padding:0 12px;min-height:36px;font-size:14px}
.vq-picker .vq-palette span{width:28px;height:14px}
.vq-picker .vq-btn svg{width:16px;height:16px}
.vq-page .vq-topbar+.vq-msg,.vq-topbar+.vq-sync-error{margin:14px 0 0}

/* Continuous landscape, with the full window readings available on demand. */
.vq-page .vq-app .vq-grid{
  grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);align-items:start;gap:10px;margin:0 -3.73%;
  padding:clamp(21px,min(2.9cqw,3.4vh),40px) 3.73% clamp(42px,min(4.45cqw,5.2vh),60px);
  border-radius:0;box-shadow:none;overflow:hidden}
.vq-grid .vq-scene,.vq-grid::before{mask-image:linear-gradient(transparent,rgba(0,0,0,.26) 32%,#000 88%)}
.vq-grid .vq-scene{--art:clamp(39px,min(5.2cqw,6vh),70px)}
.vq-page[data-palette="sunset"] .vq-app .vq-grid{padding-bottom:clamp(46px,min(5.2cqw,6.2vh),70px)}
.vq-grid .vq-scene .vq-lights{height:calc(var(--art) * 1.95)}
.vq-page[data-theme="light"] .vq-grid .vq-scene[data-scene="aurora"]{
  --rock:#9bb1ef;--ice:#fff;--range:#b7ceff;--ridge:#98aee8;
  background:radial-gradient(ellipse 48% 65% at 62% 98%,#a6c5ff9c,transparent),linear-gradient(120deg,#f4f6ff,#e1eaff 58%,#f3f2ff)}
.vq-page[data-theme="light"] .vq-grid .vq-scene .vq-lights{opacity:.74}
.vq-grid .vq-scene[data-scene="aurora"]::before{content:"";position:absolute;inset:0;
  background:radial-gradient(ellipse 29% 11% at 58% 46%,color-mix(in srgb,var(--polar) 62%,transparent),transparent),
    radial-gradient(ellipse 36% 16% at 55% 56%,color-mix(in srgb,var(--blue) 55%,transparent),transparent),
    radial-gradient(ellipse 30% 15% at 68% 61%,color-mix(in srgb,var(--violet) 29%,transparent),transparent);
  transform:skewY(-13deg);filter:blur(4px)}
.vq-window{min-width:0;grid-column:1/-1;grid-row:1}
.vq-window>summary{width:60%;font-size:var(--unit);overflow-wrap:anywhere}
.vq-window .vq-zone{white-space:nowrap}
.vq-day-title,.vq-balance strong{display:block;color:var(--ink);font-size:clamp(24px,min(3.4cqw,4vh),44px);font-weight:700;line-height:1.3;letter-spacing:-.025em}
.vq-day-title{margin-bottom:.15em}
.vq-day-title svg{width:.52em;height:.52em;margin-left:.21em;color:var(--ink-3);vertical-align:middle}
.vq-window>summary:hover .vq-day-title,.vq-appearance>summary:hover,.vq-balance:hover>span,.vq-manage>summary:hover{color:var(--link)}
.vq-window .vq-hero{grid-template-columns:1fr 1fr 1.1fr;margin-top:16px;padding:14px 0;background:var(--glass);border-radius:12px}
.vq-grid .vq-balance{grid-column:2;grid-row:1;justify-self:end;position:relative;max-width:100%;border:0;cursor:pointer;
  background:transparent;color:var(--ink-2);font:inherit;font-size:var(--unit);text-align:right;overflow-wrap:anywhere;padding:.25em 0 0}
.vq-balance>span{display:flex;align-items:center;justify-content:flex-end;gap:.35em}
.vq-balance>span svg{order:-1;width:1em;height:1em;flex:none}
.vq-balance strong{color:color-mix(in srgb,var(--link) 70%,var(--ink));margin-top:.06em}
.vq-balance strong[data-empty="true"]{font-size:1.1em;margin-top:.35em}

/* The two views use the same navigation baseline. */
.vq-layout,.vq-queue{margin-top:var(--gap)}
.vq-layout{display:grid;grid-template-columns:minmax(0,2.03fr) minmax(272px,1fr);column-gap:2.65%;
  grid-template-rows:auto 1fr;grid-template-areas:"views inspector" "track inspector"}
.vq-layout .vq-viewbar{grid-area:views}
.vq-viewbar,.vq-views,.vq-jumps{display:flex;gap:10px;align-items:center}
.vq-viewbar{justify-content:space-between;flex-wrap:wrap;border-bottom:1px solid var(--rule)}
.vq-views{gap:clamp(20px,4cqw,54px)}
.vq-views button{position:relative;cursor:pointer;appearance:none;background:none;font:inherit;font-size:var(--title);font-weight:500;
  line-height:1.45;color:var(--ink-2);border:0;padding:.05em .1em .6em}
.vq-views button[aria-pressed="true"]{color:var(--ink);font-weight:700}
.vq-views button[aria-pressed="true"]::after{content:"";position:absolute;inset:auto 0 -1px;height:max(3px,.19em);background:var(--accent)}
.vq-views button:hover{color:var(--link)}
.vq-layout .vq-link,.vq-viewbar .vq-link,.vq-queue .vq-row-actions>.vq-link{
  min-height:2em;height:auto;font-size:var(--unit);padding:.16em .32em;gap:.4em;color:var(--link);font-weight:550}
.vq-layout .vq-link svg,.vq-viewbar .vq-link svg,.vq-queue .vq-row-actions>.vq-link svg{height:1.12em;width:1.12em;flex:none}
.vq-layout .vq-link--danger{color:var(--red)}
.vq-jumps,.vq-viewbar>.vq-link{padding-bottom:.58em;font-size:var(--unit)}
.vq-jumps .vq-link{color:var(--ink-2);font-weight:500;padding-inline:.1em}
.vq-jumps .vq-link+.vq-link::before{margin-inline:.35em .5em}
.vq-app .vq-link.vq-review-link,.vq-queue .vq-row-actions>.vq-review-link{color:var(--amber)}
.vq-review-link svg:first-child,.vq-tag--amber svg,.vq-state[data-state="review"] svg,.vq-review-card>svg{color:var(--amber-dot);flex:none}

/* Ordered list, fixed time column and one shared spine. */
.vq-track{grid-area:track;--time:clamp(96px,11.5cqw,152px);--rail:clamp(39px,5.3cqw,70px);--node:clamp(12px,1.5cqw,20px)}
.vq-track ol{position:relative;margin:var(--gap) 0;padding:0;list-style:none;isolation:isolate}
.vq-track ol::before{content:"";position:absolute;top:0;bottom:0;left:calc(var(--time) + var(--rail) / 2 - .8px);
  width:1.6px;background:var(--accent);opacity:.82}
.vq-line{display:grid;grid-template-columns:var(--time) var(--rail) minmax(0,1fr) auto;
  position:relative;align-items:center;min-height:clamp(63px,min(7.5cqw,8.4vh),96px);padding:3px 0}
.vq-line::before{content:"";position:absolute;inset:3px -.5em 3px var(--time);border-radius:.7em;z-index:-1}
.vq-line:hover::before{background:var(--panel-hover)}
.vq-line[data-selected="true"]::before{background:var(--selected);box-shadow:inset 4px 0 var(--accent)}
.vq-line[data-selected="true"][data-kind="review"]::before{background:var(--notice);box-shadow:inset 4px 0 var(--amber-dot)}
.vq-line time{text-align:right;padding-right:17%;color:var(--ink);font-size:calc(var(--title) * 1.07);font-weight:600;line-height:1.18;overflow-wrap:anywhere}
.vq-node{width:var(--node);height:var(--node);border-radius:50%;justify-self:center;display:grid;place-content:center;
  background:var(--accent);color:var(--amber-dot);box-shadow:0 0 0 3px var(--bg)}
.vq-line[data-kind="running"] .vq-node{background:var(--mint-dot);box-shadow:0 0 0 5px color-mix(in srgb,var(--mint-dot) 24%,var(--bg))}
.vq-line:is([data-kind="pending"],[data-kind="paused"],[data-kind="loading"]) .vq-node{background:var(--ink-3)}
.vq-line[data-kind="review"] .vq-node{width:calc(var(--node)*1.5);height:calc(var(--node)*1.5);background:var(--bg)}
.vq-line[data-kind="review"] .vq-node svg{width:calc(var(--node)*1.6);height:calc(var(--node)*1.6)}
.vq-line-title{display:grid;gap:.05em;min-width:0;cursor:pointer;padding:.35em .5em .35em .65em;text-align:left;
  border:0;background:none;font:inherit;color:var(--ink);font-size:var(--unit);line-height:1.45}
.vq-line-title strong,.vq-line-title span,.vq-name-stack small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.vq-line-title strong{font-size:var(--title);font-weight:650}
.vq-line-title:hover strong{color:var(--link)}
.vq-line-title span{color:var(--ink-2)}
.vq-line-title .vq-line-caption{display:flex;align-items:center;white-space:pre}
.vq-line-title .vq-line-caption>span{min-width:0;color:inherit;white-space:nowrap}
.vq-line[data-kind="review"] .vq-line-title span{color:var(--amber)}
.vq-line[data-kind="running"] .vq-line-title span{color:var(--mint);font-weight:550}
.vq-running{display:inline-block;width:.94em;height:.94em;border:clamp(2px,.22cqw,3px) dotted var(--mint-dot);border-radius:50%;vertical-align:-.09em;flex:none}
.vq-line-title .vq-running{margin-right:.55em}
.vq-now{position:relative;display:flex;align-items:center;min-height:clamp(32px,4.1vh,47px)}
.vq-now::after{content:"";flex:1;border-top:2px dashed var(--accent);opacity:.72}
.vq-now span{width:var(--time);text-align:center;padding:.18em 0;background:var(--selected);color:var(--link);font-size:var(--unit);font-weight:650;border-radius:.44em}
.vq-line.vq-ghost{min-height:clamp(52px,min(6.3cqw,7.25vh),82px)}
.vq-ghost .vq-node{background:var(--bg);border:2px solid var(--accent)}
.vq-ghost>div{grid-column:3/-1;display:flex;justify-content:space-between;gap:8px;align-items:center;padding:.54em 1em;
  font-size:var(--unit);color:var(--ink-2);background:color-mix(in srgb,var(--accent) 4%,transparent);
  margin-right:.45em;border:1.5px dashed color-mix(in srgb,var(--accent) 45%,transparent);border-radius:.46em}
.vq-ghost>div span{color:var(--link);font-weight:550}
/* Preview and task inspection share a stable right column. */
.vq-inspector{grid-area:inspector;border-left:1px solid var(--rule);padding:0 0 var(--gap) 3cqw;overflow-wrap:anywhere;color:var(--ink-2);font-size:var(--unit)}
.vq-inspector>section{position:sticky;top:12px;padding-top:.45em;scroll-margin-top:12px}
.vq-inspector h2[tabindex="-1"]:focus{outline:none}
.vq-inspector h2{margin:0;color:var(--ink);font-size:clamp(21px,min(2.55cqw,3vh),34px);font-weight:700;line-height:1.4}
.vq-plan-line,.vq-inspect-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.vq-plan-line+.vq-plan-line{margin-top:.62em}
.vq-plan-line strong{color:var(--ink);font-size:1.1em;font-weight:600;text-align:right}
.vq-plan-line[data-tone="good"] strong{color:var(--mint)}
.vq-plan-line[data-tone="warn"] strong,.vq-plan-hint[data-warn="true"]{color:var(--amber)}
.vq-quantity{padding:1.35em 0 1em;border-bottom:1px solid var(--rule)}
.vq-step{display:grid;grid-template-columns:1.9em minmax(0,2.65em) 1.9em;align-items:stretch;border:1px solid var(--line-2);
  border-radius:.4em;color:var(--ink);font-size:1.16em;background:var(--control)}
.vq-step button,.vq-step input{font:inherit;min-width:0;border:0;color:inherit;background:none;text-align:center;padding:0;min-height:max(34px,1.9em)}
.vq-step button{color:var(--ink-2);background:color-mix(in srgb,var(--accent) 5%,transparent);border-radius:inherit;cursor:pointer}
.vq-step button:disabled{opacity:.4;cursor:default}
.vq-step button:enabled:hover{background:var(--selected);color:var(--link)}
.vq-step input{appearance:textfield;font-weight:550;width:100%}
.vq-step input::-webkit-inner-spin-button,.vq-step input::-webkit-outer-spin-button{appearance:none;margin:0}
.vq-plan-block{padding:1.06em 0;border-bottom:1px solid var(--rule)}
.vq-plan-starts{display:block;max-height:4.1em;overflow:auto;font-size:clamp(22px,min(2.97cqw,3.55vh),40px);font-weight:680;
  line-height:1.35;color:color-mix(in srgb,var(--link) 72%,var(--ink));margin:.13em 0 .56em;letter-spacing:-.015em}
.vq-plan-hint{margin:.5em 0 .8em;font-size:max(12px,.88em);color:var(--ink-3)}
.vq-trial-meter{height:.68em;overflow:hidden;border-radius:1em;background:color-mix(in srgb,var(--mint-dot) 52%,var(--bg));margin:.9em 0 .2em}
.vq-trial-meter i{background:var(--accent);height:100%;display:block;transition:width .22s var(--ease)}
.vq-trial-meter[data-over="true"] i{background:var(--amber-dot)}
.vq-plan-note{display:flex;gap:.6em;align-items:center;margin:.9em 0 1.34em}
.vq-plan-note svg{width:1.17em;height:1.17em;flex:none}
.vq-inspector .vq-refresh-plan{width:100%;font-size:1.06em;font-weight:600;gap:.65em;height:max(42px,3.1em);color:var(--link);
  border:1.5px solid var(--link);border-radius:.48em}
.vq-refresh-plan svg{width:1.2em;height:1.2em}
.vq-inspect-head{margin-bottom:1.08em;color:var(--ink-3)}
.vq-inspector .vq-inspect-head .vq-link{padding:0;min-height:1.5em}
.vq-inspect-head svg{transform:rotate(180deg)}
.vq-inspector .vq-inspect h2{font-size:1.7em;scroll-margin-top:4em}
.vq-context{margin-top:.32em;display:flex;align-items:center;gap:.5em}
.vq-context svg{flex:none;width:1.2em;height:1.2em}
.vq-review-card{display:flex;gap:.6em;padding:.64em .8em;margin:1em 0 0 -.3em;border-radius:.52em;
  border:1px solid color-mix(in srgb,var(--amber-dot) 42%,transparent);background:var(--notice)}
.vq-review-card>svg{width:1.4em;height:1.4em;margin-top:.1em}
.vq-review-card strong{color:var(--amber);font-size:1.14em}
.vq-review-card p{margin:.17em 0 0;font-size:max(12px,.88em);color:var(--ink)}
.vq-facts{display:grid;grid-template-columns:minmax(0,34%) 1fr;gap:.32em .6em;margin:.94em 0 0;padding-bottom:1.06em;border-bottom:1px solid var(--rule)}
.vq-facts dd{margin:0;color:var(--ink)}
.vq-verify{margin:1.14em 0 .7em}
.vq-verify label{display:flex;align-items:center;gap:.72em;color:var(--ink);cursor:pointer}
.vq-verify input{font:inherit;margin:0;width:1.1em;height:1.1em;flex:none;cursor:pointer}
.vq-verify .vq-btn{margin-top:.95em;width:80%;height:2.8em;font-size:1em;border-radius:.5em}
.vq-verify .vq-btn:disabled{opacity:1;color:var(--ink-3);background:color-mix(in srgb,var(--ink) 9%,var(--bg));box-shadow:none}
.vq-inspector .vq-diag-trigger,.vq-inspect-more>summary{font-size:.94em;justify-content:flex-start;gap:.5em;padding:.4em 0;height:auto}
.vq-diag-trigger[aria-expanded="true"] svg,.vq-inspect-more[open] summary svg{transform:rotate(90deg)}
.vq-inspector .vq-detail{padding:0;margin-top:1em}
.vq-inspector .vq-detail-prompt{font-size:max(13px,.92em)}
.vq-inspector .vq-meta-grid{grid-template-columns:1fr;gap:9px}
.vq-inspector .vq-meta-item{font-size:max(12px,.85em)}
.vq-inspector .vq-compact-cost{display:block}
.vq-inspector .vq-confirm,.vq-inspector .vq-editor-actions{display:flex;flex-wrap:wrap}
.vq-inspector .vq-retask .vq-identity-fields{grid-template-columns:minmax(0,1fr)}
.vq-inspector .vq-choice,.vq-inspector .vq-field{min-width:0;width:100%}
.vq-inspector .vq-editor-title{min-width:0}
.vq-inspector .vq-detail-actions .vq-btn{white-space:normal;min-height:34px;height:auto}
.vq-inspector .vq-inspect .vq-link--danger{font-size:max(13px,.88em);color:var(--red)}

/* List, secondary filters, queue management and shared usage summary */
.vq-queue-title{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap;padding:0;border:0}
.vq-queue .vq-queue-head{justify-content:space-between;padding:1.12em 0 .8em;gap:6px 14px;font-size:var(--unit);border-bottom-color:var(--rule)}
.vq-queue .vq-tabs{width:auto;display:flex;gap:.75em;min-height:0}
.vq-queue .vq-tabs::after{content:none}
.vq-queue .vq-tabs .vq-tab{font-size:inherit;padding:.25em .78em;gap:.45em;border-radius:.48em;min-height:max(34px,2em)}
.vq-queue .vq-tab .vq-c,.vq-activity .vq-state strong{font:inherit;color:inherit}
.vq-queue .vq-tabs .vq-tab[aria-selected="true"]{background:var(--selected);color:var(--link)}
.vq-queue .vq-activity{padding:0;gap:.12em .6em;border-bottom:0;font-size:.9em}
.vq-queue .vq-state{font-size:inherit;padding:.3em .48em}
.vq-queue .vq-state svg{width:1.18em;height:1.18em}
.vq-queue .vq-state[data-state="review"]{font-weight:600}
.vq-queue .vq-tbody .vq-trow[data-review="true"]::before{transform:none;opacity:1;background:var(--amber-dot);top:16%;bottom:16%;max-height:60px}
.vq-queue .vq-trow:has(.vq-row-menu[open]){z-index:3}
.vq-name-stack{min-width:0;display:grid;text-align:left}
.vq-name-stack small{color:var(--ink-2);font-size:max(12px,.95em)}
.vq-queue .vq-task{gap:.65em}
.vq-queue .vq-task .vq-chev{height:1.08em;width:1.08em}
.vq-queue .vq-tid{font-size:max(11px,.74em)}
.vq-queue .vq-tname{font-size:1.17em;font-weight:650;line-height:1.45}
.vq-tag--waiting{color:var(--link)}
.vq-tag--waiting .vq-dot{background:var(--accent)}
.vq-queue .vq-tag{font-size:inherit;gap:.56em;font-weight:540}
.vq-queue .vq-tag .vq-dot{width:.65em;height:.65em}
.vq-queue .vq-tag svg{height:1.2em;width:1.2em}
.vq-queue .vq-trow{font-size:var(--unit);border-color:var(--rule)}
.vq-queue .vq-cell{font-size:inherit}
.vq-queue .vq-thead{font-weight:500;color:var(--ink-2)}
.vq-queue .vq-right{text-align:left}
.vq-row-menu>summary{padding:0 .3em;min-height:max(32px,1.8em);min-width:32px;letter-spacing:.1em;line-height:1}
.vq-row-menu>summary:hover,.vq-row-menu[open]>summary{background:var(--panel-hover);border-radius:.35em}
.vq-row-menu .vq-picker{min-width:130px}
.vq-queue .vq-row-actions{justify-content:space-between;gap:.3em;flex-wrap:nowrap}
.vq-queue .vq-row-menu{margin-left:auto}
.vq-queue .vq-group-head{font-size:var(--unit);padding:1em .42em;border-color:var(--rule)}
.vq-queue .vq-group-head .vq-chev{width:1.05em;height:1.05em}
.vq-queue .vq-group-head .vq-more{position:absolute;clip-path:inset(50%)}
.vq-queue .vq-queue-foot{justify-content:flex-end;align-items:flex-start;padding:0;border-color:var(--rule);flex-wrap:wrap}
.vq-queue-foot .vq-group-head{flex:1;width:auto;border:none;white-space:nowrap}
.vq-manage{max-width:100%;font-size:var(--unit)}
.vq-manage>summary{padding:1em .2em;justify-content:flex-end;width:fit-content;margin-left:auto}
.vq-manage .vq-foot-tools{justify-content:flex-end}
.vq-manage .vq-link{font-size:max(13px,.9em)}
.vq-app>.vq-insights{border-top:1px solid var(--rule);padding-top:.48em;margin:var(--gap) 0 0;font-size:var(--unit)}
.vq-app>.vq-insights>summary{font-size:1.18em;font-weight:650;color:var(--ink);gap:.55em}
.vq-app>.vq-insights>summary>.vq-chev{width:1.05em;height:1.05em}
.vq-app>.vq-insights>summary .vq-foot-side{margin-left:auto;font-size:.79em;font-weight:400;color:var(--ink-2)}
.vq-app>.vq-insights .vq-hero-date{font-size:13px;margin:8px 0}
.vq-app>.vq-insights .vq-charts{font-size:13px}
@container vqapp (min-width:761px){
  .vq-queue .vq-trow{grid-template-columns:minmax(0,2.12fr) minmax(112px,1fr) minmax(90px,1fr) minmax(92px,.86fr) minmax(146px,.94fr);
    padding:.4em .85em;min-height:clamp(62px,min(7.5cqw,8.6vh),97px)}
  .vq-queue .vq-thead{min-height:clamp(42px,min(5.1cqw,5.9vh),68px)}
}

@container vqapp (max-width:960px){
  .vq-layout{grid-template-columns:minmax(0,1fr) 284px}
  .vq-layout .vq-inspector{padding-left:2.3cqw}
  .vq-grid .vq-balance strong{font-size:clamp(20px,3.5cqw,30px)}
  .vq-line-title{padding-inline:.26em}
  .vq-track{--rail:36px;--time:90px}
  .vq-line time{font-size:15px}
  .vq-jumps{gap:.3em}
  .vq-jumps .vq-link+.vq-link::before{margin-inline:.1em}
  .vq-queue .vq-activity{font-size:13px}
}
@container vqapp (max-width:760px){
  .vq-layout{grid-template-columns:100%;grid-template-areas:"views" "track" "inspector";grid-template-rows:auto auto auto}
  .vq-layout .vq-inspector{border-left:0;border-top:1px solid var(--rule);padding:var(--gap) 0 0}
  .vq-inspector>section{position:relative;top:auto}
  .vq-inspector .vq-trial,.vq-inspector .vq-inspect{font-size:15px}
  .vq-inspector .vq-plan-block,.vq-quantity{padding:.9em 0}
  .vq-inspector .vq-refresh-plan,.vq-verify .vq-btn{max-width:360px}
  .vq-queue .vq-row-actions{justify-content:flex-end}
  .vq-window .vq-hero{grid-template-columns:1fr 1fr;gap:12px 0}
  .vq-window .vq-hero .vq-budget{grid-column:1/-1;border:0;padding-top:10px;border-top:1px solid var(--line-2)}
  .vq-queue .vq-tabs .vq-tab{font-size:14px}
  .vq-topbar .vq-actions .vq-report{font-size:0;padding:0 6px}
  .vq-topbar .vq-actions .vq-report svg{width:17px;height:17px;display:block}
  .vq-topbar .vq-appearance>summary::before,.vq-topbar .vq-appearance>summary::after{display:none}
  .vq-topbar .vq-actions{gap:8px}
  .vq-topbar .vq-actions>.vq-btn--primary{padding-inline:.8em}
  .vq-window .vq-stat{flex-direction:column;align-items:flex-start}
}
@container vqapp (max-width:600px){
  .vq-queue .vq-trow:not(.vq-thead){grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"task task" "time actions" "status actions";gap:2px 8px;padding:9px 9px 9px 14px}
  .vq-queue .vq-trow>.vq-k-time,.vq-queue .vq-trow .vq-detail{padding-left:0}
  .vq-queue .vq-trow>.vq-k-status{min-width:0}
  .vq-queue .vq-trow .vq-row-actions{max-width:none}
  .vq-queue .vq-trow .vq-tname{font-size:15px}
  .vq-queue .vq-trow>.vq-task{gap:.45em}
  .vq-queue .vq-trow>.vq-row-actions>.vq-link:has(svg){font-size:13px;gap:.25em;padding:0 .3em}
  .vq-window .vq-hero .vq-stat+.vq-stat{border-left:0}
  .vq-window .vq-hero{display:grid;grid-template-columns:1fr}
  .vq-window .vq-hero .vq-stat{padding:0 14px}
  .vq-topbar .vq-actions{gap:5px}
  .vq-topbar .vq-h1{font-size:18px;gap:6px}
  .vq-topbar .vq-appearance>summary{gap:5px}
  .vq-topbar .vq-swatch{width:1.55em;height:.8em}
  .vq-viewbar{gap:5px 10px}
  .vq-jumps svg:last-child,.vq-viewbar>.vq-link svg:last-child{display:none}
  .vq-views{gap:14px}
  .vq-app>.vq-insights>summary .vq-foot-side{gap:4px;font-size:12px}
  .vq-queue .vq-tabs{gap:3px}
}
@container vqapp (max-width:455px){
  .vq-appearance .vq-picker{right:-58px}
  .vq-topbar .vq-actions .vq-appearance>summary{font-size:0;gap:4px;min-width:34px}
  .vq-appearance>summary .vq-swatch{width:20px;height:11px}
  .vq-appearance>summary svg{width:12px;height:12px}
  .vq-topbar .vq-actions .vq-report{padding:0;width:25px}
  .vq-topbar .vq-actions{gap:3px}
  .vq-topbar .vq-h1{font-size:16px}
  .vq-topbar .vq-actions>.vq-btn--primary{padding-inline:9px;gap:3px}
  .vq-topbar .vq-actions>.vq-btn--icon{width:26px}
  .vq-page .vq-app .vq-grid{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);margin-inline:-12px;padding-inline:12px}
  .vq-window>summary{width:54%;font-size:12px}
  .vq-grid .vq-balance{font-size:12px}
  .vq-grid .vq-balance strong[data-empty="true"]{font-size:13px}
  .vq-track{--time:76px;--rail:29px;--node:11px}
  .vq-track .vq-line{grid-template-columns:var(--time) var(--rail) minmax(0,1fr) auto;min-height:62px}
  .vq-now span{font-size:12px}
  .vq-track .vq-ghost{min-height:48px}
  .vq-line-title strong{font-size:15px}
  .vq-line-title span{font-size:12px}
  .vq-track .vq-line>.vq-link{font-size:12px;gap:2px;padding-inline:1px;min-height:34px}
  .vq-track .vq-line>.vq-link svg{display:none}
  .vq-track .vq-ghost>div{padding:.5em .65em}
  .vq-track .vq-line time{padding-right:6%;font-size:14px}
  .vq-app>.vq-insights>summary .vq-foot-side{margin-left:0;flex-basis:100%;padding-left:22px}
  .vq-line[data-kind="review"] .vq-node{box-shadow:0 0 0 1px var(--bg)}
}
@container vqapp (max-width:350px){
  .vq-page .vq-topbar{gap:5px 4px}
  .vq-topbar .vq-h1{font-size:15px;gap:4px}
  .vq-topbar .vq-actions>.vq-btn--primary{font-size:12px;padding-inline:7px}
  .vq-topbar .vq-actions .vq-report{width:22px}
  .vq-topbar .vq-actions .vq-btn--primary svg{display:none}
  .vq-views button{font-size:15px}
  .vq-jumps .vq-link{font-size:12px}
  .vq-jumps svg{display:none}
  .vq-topbar .vq-appearance .vq-picker{right:-52px}
  .vq-track{--time:71px;--rail:25px}
  .vq-track .vq-line:not(.vq-ghost){grid-template-columns:var(--time) var(--rail) minmax(0,1fr);padding:5px 0}
  .vq-track .vq-line:not(.vq-ghost)>time,.vq-track .vq-line:not(.vq-ghost)>.vq-node{grid-row:1/3}
  .vq-track .vq-line>.vq-link{grid-column:3;justify-self:start;min-height:29px;padding-inline:.35em}
}


@media(max-height:800px){
  @container vqapp (min-width:761px){
    .vq-page .vq-app .vq-grid{padding-top:14px;padding-bottom:36px}
    .vq-track ol{margin-block:10px}
    .vq-layout,.vq-app>.vq-insights{margin-top:12px}
    .vq-layout .vq-inspector{padding-bottom:12px}
    .vq-trial .vq-quantity{padding-block:.9em}
    .vq-trial .vq-plan-block{padding-block:.88em}
    .vq-plan-note{margin:.8em 0 1.14em}
    .vq-layout .vq-line{min-height:58px}
    .vq-layout .vq-ghost{min-height:46px}
  }
}
@media (prefers-reduced-motion:reduce){
  .vq-page, .vq-page *, .vq-page *::before, .vq-page *::after,
  .vq-overlay, .vq-dialog, .vq-toast{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important}
  .vq-grid:hover :is(.vq-ripples,.vq-lights),.vq-h1:hover .vq-mark,.vq-palette:hover span,.vq-page button:enabled:active,
  .vq-dialog-foot .vq-btn--primary:hover svg,.vq-pin-toggle:hover .vq-glyph,.vq-choice:hover .vq-glyph,.vq-report:hover svg{transform:none}
  .vq-choice .vq-select::picker(select){animation:none!important}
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
      if (!parts) return '--:--'
      return pad2(parts.h) + ':' + pad2(parts.mi) + (parts.s ? ':' + pad2(parts.s) : '')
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

    function minuteOfDay(value) {
      const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? ''))
      if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3]) > 59) return null
      return Number(match[1]) * 60 + Number(match[2]) + Number(match[3] ?? 0) / 60
    }

    // Only share a row for identical sets of dates or weekdays. In particular,
    // a holiday must never inherit the regular weekday hours in the next row.
    function scheduleRows(t, windows, now) {
      // Use the pricing calendar, including today and the matching day next
      // month. Clamp Jan 31 to the last day of February instead of rolling over.
      const first = new Date(Date.UTC(now.y, now.mo - 1, now.d)).toISOString().slice(0, 10)
      const end = new Date(Date.UTC(now.y, now.mo + 1, 0))
      end.setUTCDate(Math.min(now.d, end.getUTCDate()))
      const last = end.toISOString().slice(0, 10)
      const upcoming = date => {
        if (typeof date !== 'string' || date < first || date > last) return false
        const ms = Date.parse(date + 'T00:00:00Z')
        return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date
      }
      const groups = new Map()
      for (const entry of Array.isArray(windows) ? windows : []) {
        if (!entry?.start || !entry.end) continue
        const dated = Array.isArray(entry.dates) && entry.dates.length > 0
        const dates = dated ? [...new Set(entry.dates.filter(upcoming))].sort() : []
        // A hidden holiday rule must never become a recurring daily rule.
        if (dated && !dates.length) continue
        const weekdays = Array.isArray(entry.weekdays) ? entry.weekdays : []
        const days = [...new Set(weekdays.map(Number).map(day => day === 0 ? 7 : day))].sort((a, b) => a - b)
        const key = dates.length ? 'dates:' + dates.join(',') : 'days:' + days.join(',')
        if (!groups.has(key)) {
          let label = t.everyday
          if (dates.length) label = t.holidays
          else if (key === 'days:6,7') label = t.weekend
          else if (days.length && days.length < 7) {
            const names = days.map(day => weekdayName(t, day))
            label = days.length >= 3 && days[days.length - 1] - days[0] === days.length - 1
              ? t.weekdayRange(names[0], names[names.length - 1])
              : names.join(t.specJoin)
          }
          groups.set(key, { key, label, dates, spans: new Set() })
        }
        const span = entry.start === '00:00' && entry.end === '00:00' ? t.allDay : entry.start + '–' + entry.end
        groups.get(key).spans.add(span)
      }
      return Array.from(groups.values())
    }


    function sourceText(t, info) {
      const origin = info?.hoursOrigin
      if (origin === 'config') return t.sourceConfig
      if (origin === 'fallback') return t.sourceUnavailable
      return t.sourceAuto
    }

    function TaskPricing({ t, info, holiday }) {
      const zone = info?.windowZone || info?.timeZone
      const reason = info?.hoursOrigin === 'fallback' && t.priceFallback[info?.fallbackReason]
      return h('span', { className: 'vq-pricing-source' },
        [t.pricingForTask, sourceText(t, info), zone, holiday && t.holidaySlot,
          zone && info?.timeZone && zone !== info.timeZone && t.timeDisplayed(info.timeZone),
        ].filter(Boolean).join(' · '),
        reason ? h('span', { className: 'vq-warning' }, ' · ', reason) : null,
        ' · ', t.priceCaveat)
    }

    function PriceChanges({ t, info, items, labelOf }) {
      const change = info?.lastPriceChange
      if (!Array.isArray(change?.changes) || !change.changes.length) return null
      const byId = new Map(items.map(item => [item.id, item]))
      const rows = change.changes.filter(row => byId.has(row.id))
      if (!rows.length) return null
      const time = value => slotText(t, value, info.nowLocal)
      return h('details', { className: 'vq-insights vq-price-changes' },
        h('summary', null, h(IconChevron, { size: 15, className: 'vq-chev' }),
          t.changedSeats(rows.length), h('span', { className: 'vq-hero-date' }, time(change.atLocal))),
        h('ul', null, rows.map(row => {
          const task = byId.get(row.id)
          return h('li', { key: row.id },
            h('strong', null, task.editTitle || labelOf(task.title) || shortTaskId(row.id)),
            h('span', { className: row.toLocal ? 'vq-mono' : 'vq-warning' },
              time(row.fromLocal), row.toLocal ? ' → ' + time(row.toLocal) : ' · ' + (row.paused ? t.pausedSeat : t.unchangedSeat)))
        })))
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
      return (reason && (t.reasons[reason] || t.errors[reason])) || String(reason || '')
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

    // A line is one complete JSON value, regardless of UTF-8 or network chunk
    // boundaries. Only the first line carries task text and schedule details.
    async function readPanelStream(response, publish) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let state = null
      try {
        while (true) {
          const { done, value } = await reader.read()
          buffer += decoder.decode(value, { stream: !done })
          const lines = buffer.split('\n')
          buffer = lines.pop()
          let changed = false
          for (const line of lines) {
            if (!line.trim()) continue
            const part = JSON.parse(line)
            if (!state && part?.ok && part.window && Array.isArray(part.queue?.items)) {
              state = { ...part, pendingChoices: true, pendingCosts: true }
            } else if (state?.pendingChoices && 'choices' in part) {
              state = { ...state, choices: part.choices, pendingChoices: false }
            } else if (state?.pendingCosts && part.costs) {
              const { budget, estimate, receipts, unavailable, folders } = part.costs
              const byId = new Map(receipts)
              const paths = new Map(folders)
              const items = byId.size || paths.size ? state.queue.items.map(item => {
                if (!byId.has(item.id) && !paths.has(item.id)) return item
                return { ...item, cwd: paths.get(item.id) || item.cwd, receipt: byId.get(item.id) || item.receipt }
              }) : state.queue.items
              state = {
                ...state, pendingCosts: false,
                window: { ...state.window, budget },
                queue: {
                  ...state.queue, items, estimate, costsUnavailable: Boolean(unavailable),
                  summary: { ...state.queue.summary, budget },
                },
              }
            } else {
              throw new Error('Invalid panel update')
            }
            changed = true
          }
          if (done) break
          if (changed && (state.pendingChoices || state.pendingCosts)) publish(state)
        }
        if (!state || state.pendingChoices || state.pendingCosts || buffer.trim()) throw new Error('Incomplete panel response')
        return state
      } finally {
        reader.releaseLock()
      }
    }

    async function requestJson(path, init) {
      const { timeoutMs, onPartial, ...rest } = init || {}
      const options = { credentials: 'same-origin', ...rest }
      if (onPartial && typeof TextDecoder === 'function' && typeof ReadableStream === 'function') {
        options.headers = { ...options.headers, accept: 'application/x-ndjson, application/json' }
      }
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
          const streamed = onPartial && response.ok && response.headers?.get?.('content-type')?.includes('application/x-ndjson')
          payload = streamed ? await readPanelStream(response, onPartial) : await response.json()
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

    // A window belongs to its start date in the Host's window zone. Include
    // yesterday's overnight tail, clip to today, then union overlapping rules.
    function priceRanges(info, now) {
      const today = new Date(Date.UTC(now.y, now.mo - 1, now.d))
      const yesterday = new Date(today.getTime() - DAY_MS)
      const windows = Array.isArray(info.windows) ? info.windows : []
      const spans = []
      for (const rule of windows) {
        const from = minuteOfDay(rule?.start)
        const to = minuteOfDay(rule?.end)
        if (from === null || to === null) continue
        const matches = day => {
          if (Array.isArray(rule.dates) && rule.dates.length) {
            return rule.dates.includes(day.toISOString().slice(0, 10))
          }
          return !Array.isArray(rule.weekdays) || !rule.weekdays.length ||
            rule.weekdays.some(d => (Number(d) === 7 ? 0 : Number(d)) === day.getUTCDay())
        }
        if (matches(today)) spans.push([from, to > from ? to : 1440])
        if (to <= from && to > 0 && matches(yesterday)) spans.push([0, to])
      }

      const ranges = []
      let cursor = 0
      for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
        if (end <= cursor) continue
        if (start > cursor) ranges.push({ start: cursor, end: start, tier: 'peak' })
        if (start <= cursor && ranges.length) ranges[ranges.length - 1].end = end
        else ranges.push({ start, end, tier: 'valley' })
        cursor = end
      }
      if (cursor < 1440) ranges.push({ start: cursor, end: 1440, tier: 'peak' })
      return ranges
    }

    function tierLabel(t, { start, end, tier }) {
      const format = minute => {
        const seconds = Math.round(minute * 60)
        return clockText({ h: Math.floor(seconds / 3600), mi: Math.floor(seconds / 60) % 60, s: seconds % 60 })
      }
      return format(start) + '–' + format(end) + ' · ' + (tier === 'valley' ? t.valley : t.peak)
    }

    // Keep 24 equally spaced hour columns. Inside a column, both the width
    // and the hover text of each slice follow the same minute boundaries.
    function priceHours(t, ranges) {
      const hours = Array.from({ length: 24 }, () => [])
      for (const range of ranges) {
        let start = range.start
        while (start < range.end) {
          const hour = Math.floor(start / 60)
          const end = Math.min(range.end, (hour + 1) * 60)
          hours[hour].push(h('span', {
            key: start, className: 'vq-seg',
            'data-tier': range.tier,
            'data-tip': tierLabel(t, { start, end, tier: range.tier }),
            style: { flexGrow: end - start, '--pos': (hour / 23 * 100).toFixed(2) + '%' },
          }))
          start = end
        }
      }
      return hours.map((segments, i) => h('span', { key: i, className: 'vq-hour' }, segments))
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

    const IconWarning = icon(['M10.4 4a1.82 1.82 0 0 1 3.2 0l8 14a1.85 1.85 0 0 1-1.6 2.8H4A1.85 1.85 0 0 1 2.4 18Z', 'M12 9v5m0 3v.1'])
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
    const IconReport = icon([
      'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v6a3.5 3.5 0 0 1-3.5 3.5H11l-5.5 4v-4A3.5 3.5 0 0 1 3 13.5v-6A3.5 3.5 0 0 1 6.5 4Z',
      'M7.5 9h9m-9 3.5h5.5',
    ])
    const IconFolder = icon(['M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18'])
    const IconLayers = icon(['m12 3 10 5-10 5L2 8l10-5ZM2.5 12l9.5 5 9.5-5M2.5 16l9.5 5 9.5-5'])
    const IconThought = icon(['M9 18c0-3-4-4-4-9a7 7 0 1 1 14 0c0 5-4 6-4 9M9 18h6m-5 3h4M9.5 10l2.5 2.5 2.5-2.5M12 12.5V18'])
    const IconModel = icon(['m12 2 9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5'])
    const IconShield = icon(['M12 2.5 4 6v5c0 4.8 3.2 8.4 8 10.5 4.8-2.1 8-5.7 8-10.5V6l-8-3.5Z', 'm8.8 11.7 2.2 2.2 4.3-4.5'])
    const IconInfo = icon(['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 11v5M12 7.5v.2'])
    const IconTick = icon(['m4.5 12.5 5 5 10-11'])
    const IconQueue = icon(['M4 6h16M4 12h8M4 18h6M17.5 12v8m-4-4h8'])
    const IconBars = icon(['M5 18v-5M12 18V5M19 18v-8'])
    const IconTiers = icon(['M2 13h4l4-8 4 14 4-9 2 3h2'])
    const IconArrow = icon(['M4 12h15m-6-6 6 6-6 6'])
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
    const IconEdit = icon(['m15 5 4 4-11 11H4v-4L15 5Z', 'm15 5 2-2a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3l-2 2'])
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

    // A schedule can end as soon as the Host accepts the message. The
    // independent session receipt never claims that a user's goal succeeded.
    function taskActivity(item, pendingCosts, now) {
      const sent = Boolean(item.delivery || item.lastDelivery)
      if (item.status !== 'ended') {
        if (sent) return { kind: 'review', reason: 'manual' }
        if (item.executionActive) return { kind: 'running' }
        if (item.verifyBeforeResume) return { kind: 'review', reason: 'verify' }
        if (item.status === 'active' && now - Date.parse(item.scheduledAt) >= 60000) {
          return { kind: 'review', reason: 'overdue' }
        }
        return null
      }
      if (item.executionActive || item.receipt?.state === 'running') return { kind: 'running' }
      if (!sent) return { kind: 'review', reason: 'missing' }
      if (pendingCosts && !item.receipt) return { kind: 'loading' }
      const kind = item.receipt?.state
      if (kind === 'pending' || kind === 'done') return { kind, reason: kind }
      const age = now - Date.parse(item.delivery?.deliveredAt || item.lastDelivery?.deliveredAt)
      if (age >= 0 && age < 60_000) return { kind: 'pending', reason: 'syncing' }
      return { kind: 'review', reason: 'unknown' }
    }

    function StatusTag(props) {
      const { status, activity, t } = props
      const tone = activity === 'running' ? 'mint' : activity === 'review' ? 'amber'
        : activity || status === 'paused' ? 'muted' : 'waiting'
      const label = (activity === 'review' && t.reviewReasons[props.reason]) ||
        t.activity[activity] || (status === 'paused' ? t.statusPaused : t.statusActive)
      const note = t.receiptNote[props.reason]
      return h('span', {
        key: status, className: `vq-tag vq-tag--${tone}`, title: note,
        'aria-label': activity === 'review' ? t.activity.review + ' · ' + label : undefined,
      }, activity === 'review' ? h(IconWarning, { size: 17 })
        : activity === 'running' ? h('i', { className: 'vq-running' }) : h('span', { className: 'vq-dot' }), label)
    }

    function Field(props) {
      return h('label', { className: `vq-field${props.invalid ? ' vq-invalid' : ''}` },
        h('span', { className: 'vq-label' }, props.label),
        props.children,
        props.invalid && props.error ? h('span', { className: 'vq-err', role: 'alert' }, props.error) : null)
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
        .map(option => ({
          value: option.value, name: permissionText(t, option.value, option.name),
          detail: typeof option.description === 'string' ? option.description.trim() : '',
        }))
    }

    // Keep one native control for keyboard navigation, type-ahead and the
    // platform picker. The visible face adds the path or provider at rest.
    function Select(props) {
      const { kind, label, options, value, onChange, hint } = props
      const group = options.find(row => row.options?.some(entry => entry.value === value))
      const choice = (group?.options ?? options).find(entry => entry.value === value)
      const name = choice?.name || props.fallback || value
      const secondary = group?.label || choice?.detail
      const title = [name, secondary].filter(Boolean).join(' · ')
      const glyph = kind === 'workspace' ? IconFolder : kind === 'model' ? IconModel : IconShield
      const option = entry => h('option', {
        key: entry.value,
        value: entry.value,
        title: entry.detail || entry.name,
        'data-detail': entry.detail && entry.detail !== entry.name ? entry.detail : undefined,
      }, entry.name)

      return h('div', { className: 'vq-choice', 'data-kind': kind, 'data-default': value === '' ? 'true' : undefined },
        h('div', { className: 'vq-choice-face', 'aria-hidden': 'true' },
          h('span', { className: 'vq-glyph' }, h(glyph, { size: 18 })),
          h('span', { className: 'vq-choice-copy' },
            kind !== 'workspace' ? h('span', { className: 'vq-choice-label' },
              label, group ? h('span', null, ' · ', group.label) : null) : null,
            h('strong', { key: value }, name),
            hint ? h('span', { className: 'vq-choice-hint' }, hint) : null),
          h(IconChevron, { size: 15, className: 'vq-choice-chevron' })),
        h('select', {
          className: 'vq-select', 'aria-label': label, title,
          'aria-description': secondary || undefined,
          value, onChange: event => onChange(event.target.value),
        },
          // A previously pinned route can disappear from the latest catalog.
          // Preserve it until the user deliberately chooses another value.
          !choice && value ? h('option', { hidden: true, value }, name) : null,
          options.map(row => row.options
            ? h('optgroup', { key: 'group:' + row.options[0].value, label: row.label }, row.options.map(option))
            : option(row))))
    }

    function effortName(t, value, route) {
      if (!value) return ''
      const known = t.effortNames[value]
      if (typeof known === 'string') return known
      return route?.efforts?.find(option => option.id === value)?.name || value
    }

    function EffortPicker(props) {
      const { t, modelOptions, model, effort, defaults, onEffort, busy } = props
      const label = model || defaults?.model || props.hostModel
      const route = modelOptions.find(entry => entry.value === label)
      const options = Array.isArray(route?.efforts) ? route.efforts : []
      const inherited = !model && !defaults?.model ? props.hostEffort : null
      const fallback = effortName(t, inherited || route?.defaultEffort, route)
      const missing = effort && !options.some(option => option.id === effort)
      const changed = label !== (defaults?.model || '') || effort !== (defaults?.reasoningEffort || '')
      const local = props.localOnly
      const action = (reset, text) => h('button', {
        type: 'button', className: 'vq-default-action', disabled: busy,
        title: local ? t.localScope : t.defaultScope, onClick: () => props.onSaveDefault(reset),
      }, h(reset ? IconRefresh : IconTick, { size: 13 }), text)
      const choice = (value, text) => h('button', {
        key: 'effort:' + value, type: 'button', className: 'vq-effort-option', disabled: busy,
        'aria-pressed': value === effort ? 'true' : 'false',
        onClick: () => onEffort(value, label),
      }, text)
      return h('div', { className: 'vq-effort' },
        h('div', { className: 'vq-effort-head' },
          h('span', null, h(IconThought, { size: 15 }), t.effortLabel),
          props.onSaveDefault ? h('div', { className: 'vq-model-actions' },
            props.hasSavedDefault ? action(true, local ? t.clearLocalDefault : t.clearModelDefault) : null,
            !missing && route && changed ? action(false, local ? t.saveLocalDefault : t.saveModelDefault) : null) : null),
        options.length || missing ? h('div', {
          className: 'vq-effort-options', role: 'group', 'aria-label': t.effortLabel,
        }, choice('', t.effortAuto(fallback)), options.map(option => choice(option.id, effortName(t, option.id, route)))) :
          h('span', { className: 'vq-effort-note' }, label ? t.effortUnavailable : t.effortPick),
        missing ? h('span', { className: 'vq-effort-note', role: 'alert' },
          effortName(t, effort, route) + ' · ' + t.effortLost) : null)
    }

    function IdentityFields(props) {
      const { t, model, permission, modelOptions, permissionOptions, onModel, onPermission } = props
      const inherit = label => ({ value: '', name: label ? t.configuredChoice(label) : t.followHost })
      return h('div', { className: 'vq-identity-fields' },
        h(Select, {
          kind: 'model', label: t.modelLabel, value: model, onChange: onModel,
          options: [inherit(modelText(t, props.defaults?.model)), ...modelGroups(t, modelOptions)], fallback: modelText(t, model),
        }),
        h(Select, {
          kind: 'permission', label: t.permissionLabel, value: permission, onChange: onPermission,
          options: [inherit(permissionText(t, props.defaults?.permission)), ...permissionChoices(t, permissionOptions)], fallback: permissionText(t, permission),
        }),
        h(EffortPicker, props))
    }

    function FieldHint({ children }) {
      return h('p', { className: 'vq-field-hint' }, h(IconInfo, { size: 14 }), h('span', null, children))
    }


    /* ------------------------------------------------------------------ */
    /* §4.2 hero — window countdown + 24-hour price band                   */
    /* ------------------------------------------------------------------ */

    /** Queue spending by delivery date. An absent receipt is not a zero bill. */
    function dailySpend(items, nowLocal) {
      const now = parseLocal(nowLocal)
      if (!now) return []
      const today = dayNumber(now)
      const buckets = []
      for (let offset = 6; offset >= 0; offset -= 1) {
        const day = today - offset
        const stamp = new Date(day * DAY_MS)
        buckets.push({ key: day, date: stamp.toISOString().slice(0, 10), dayOfMonth: stamp.getUTCDate(), total: 0, isToday: offset === 0 })
      }
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || item.status !== 'ended') continue
        const when = parseLocal(item.delivery?.deliveredAtLocal ?? item.receipt?.finishedAtLocal)
        if (!when) continue
        const bucket = buckets.find(entry => entry.key === dayNumber(when))
        if (!bucket) continue
        const cost = hostNumber(item.receipt?.costUsd)
        if (cost === null) bucket.incomplete = true
        else bucket.total += cost
      }
      return buckets
    }

    function PriceBand(props) {
      const { t, info, nowMs } = props
      // Use the same window-zone clock for the rules and the current-time marker.
      const now = parseLocal(info?.nowWindow ?? info?.nowLocal)
      if (!now) {
        return h('section', { className: 'vq-chart vq-band-block' },
          h('div', { className: 'vq-chart-head' }, h('h3', null, h(IconTiers, { size: 17 }), t.bandTitle)))
      }
      const syncedAt = Number(props.syncedMs)
      const base = clockMs(now)
      const localMs = nowMs === null || !Number.isFinite(syncedAt)
        ? base
        : base + Math.max(0, nowMs - syncedAt)
      const minuteOfDay = Math.min(1439, Math.floor((localMs - (base - msOfDay(now))) / 60_000))
      const percent = ((minuteOfDay % 1440) / 1440) * 100
      const markTime = `${pad2(Math.floor(minuteOfDay / 60))}:${pad2(minuteOfDay % 60)}`
      const ranges = priceRanges(info, now)
      const summary = t.bandSummary(ranges.map(range => tierLabel(t, range)).join(t.specJoin))
      const rows = scheduleRows(t, info?.windows, now)
      const hasWindows = Array.isArray(info?.windows) && info.windows.length > 0
      const zone = info?.windowZone || info?.timeZone
      const position = percent.toFixed(2) + '%'

      return h('section', { className: 'vq-chart vq-band-block', 'aria-label': t.bandTitle },
        h('div', { className: 'vq-chart-head' },
          h('h3', null, h(IconTiers, { size: 17 }), t.bandTitle),
          h('span', { className: 'vq-legend' },
            h('span', null, h('i', { className: 'vq-swatch' }), t.valley),
            h('span', null, h('i', { className: 'vq-swatch is-peak' }), t.peak))),
        h('div', { className: 'vq-band-wrap' },
          h('div', { className: 'vq-band', role: 'img', 'aria-label': summary }, priceHours(t, ranges)),
          h('span', { className: 'vq-band-now', style: { left: position } }),
          h('b', { className: 'vq-now-label', style: { '--pos': position } }, t.nowMark(markTime))),
        h('div', { className: 'vq-band-labels' },
          ['00:00', '06:00', '12:00', '18:00', '24:00'].map(time => h('span', { key: time }, time))),
        !hasWindows ? h('p', { className: 'vq-warning' }, t.noWindows) : null,
        h('dl', { className: 'vq-schedule', 'aria-label': t.scheduleTitle },
          rows.map(row => h('div', { className: 'vq-rule', key: row.key },
            h('dt', null, row.label),
            h('dd', null,
              Array.from(row.spans).sort().map(span => h('span', { key: span }, span)),
              row.dates.length ? h('details', { className: 'vq-dates' },
                h('summary', null, t.dateCount(row.dates.length), h(IconChevron, { className: 'vq-chev', size: 12 })),
                h('div', null, row.dates.map(date => h('time', { key: date, dateTime: date }, date)))) : null))),
          rows.some(row => row.dates.length) ? null : h('div', { className: 'vq-rule' },
            h('dt', null, t.holidays), h('dd', null, t.noHolidays))),
        hasWindows ? h('div', { className: 'vq-chart-caption' },
          h('span', { className: info?.hoursOrigin === 'fallback' ? 'vq-warning' : undefined },
            t.scheduleTitle, ' · ', sourceText(t, info)),
          zone ? h('span', null, zone) : null) : null,
      )
    }


    // The catalog, page and sidebar share this silhouette. The client is
    // loaded as one script, so the inline marks must not fetch icon.svg.
    const VALLEY_MARK = {
      ridge: 'M3 22C0.5 17.2 3.5 13.8 8.7 15C24 18.5 26.7 33 40.3 38.8C41.7 39.4 41.7 40.7 40.3 41.2C31.1 44.5 25.7 48.6 22.4 54.3C21.8 55.4 20.4 55.4 19.8 54.3Z',
      tide: 'M26.7 67C18.2 51 46.4 48.1 62.6 36.6C73.8 28.7 77.1 17.7 87.5 15.2C92.5 14 95.5 17.2 93 22L81.7 43.5C74 58.2 45.6 56 34.3 73.7C33.4 75.1 31.9 75 31.2 73.7Z',
      ripple: 'M38 81.1C42.7 69.7 59.4 67.1 71 60.7C72.3 60 73.2 60.9 72.6 62.1L62.5 81.1C58 89.8 46 91.8 38.9 84.5Q37.3 82.9 38 81.1Z',
      moon: 'M44.6 5.3A15.4 15.4 0 1 0 62.6 25.4C63.3 23.5 62.1 22.6 60.5 22.9A12.3 12.3 0 0 1 46.6 7.5C47 6 46 5 44.6 5.3Z',
      star: 'M59.4 4.7C60.5 8.9 61.6 10.5 65.5 11.5Q66.7 12 65.5 12.4C61.6 13.5 60.5 15.1 59.4 19Q59 20 58.6 19C57.8 15 56 13.6 52.2 12.4Q51 12 52.2 11.5C56 10.6 57.7 8.7 58.6 4.7Q59 3.7 59.4 4.7Z',
    }

    let nextMark = 0

    function PanelMark() {
      const instance = useRef(null)
      if (!instance.current) instance.current = 'vq-mark-' + ++nextMark
      const id = instance.current
      return h('svg', {
        className: 'vq-mark', viewBox: '0 0 96 96', width: 28, height: 28,
        'aria-hidden': 'true', focusable: 'false', stroke: 'none',
      },
        h('defs', null,
          h('linearGradient', { id: id + '-ridge', x1: 0, y1: 0, x2: 1, y2: 1 },
            h('stop', { stopColor: 'var(--vq-a)' }),
            h('stop', { offset: .55, stopColor: 'var(--vq-b)' }),
            h('stop', { offset: 1, stopColor: 'var(--vq-a)' })),
          h('linearGradient', { id: id + '-tide', x1: .2, y1: 1, x2: .85, y2: 0 },
            h('stop', { stopColor: 'var(--vq-a)' }),
            h('stop', { offset: .35, stopColor: 'var(--vq-b)' }),
            h('stop', { offset: .72, stopColor: 'var(--vq-c)' }),
            h('stop', { offset: 1, stopColor: 'var(--vq-d)' }))),
        h('path', { d: VALLEY_MARK.ridge, fill: 'url(#' + id + '-ridge)' }),
        h('path', { d: VALLEY_MARK.tide, fill: 'url(#' + id + '-tide)' }),
        h('path', { d: VALLEY_MARK.ripple, fill: 'var(--vq-b)' }),
        h('path', { d: VALLEY_MARK.moon, fill: 'var(--vq-e)' }),
        h('path', { d: VALLEY_MARK.star, fill: 'var(--vq-e)' }))
    }

    function scenery(kind, ...layers) {
      return h('div', { className: 'vq-scene', 'data-scene': kind, 'aria-hidden': 'true' }, ...layers)
    }

    function Island() {
      const palm = transform => h('g', { transform },
        h('path', { d: 'M-1.4 0Q-.4-11-5-21L-4-21Q1-13 1.5 0Z' }),
        h('path', { d: 'M-4-20Q-11-24-18-19Q-14-26-6-23Q-11-29-17-27Q-9-31-4-24Q-5-29 0-31Q-3-27-2-23Q4-28 10-24Q3-24-1-21Q6-22 9-15Q4-20-3-20Q0-17-1-12L-5-20Q-10-18-13-12Q-13-18-4-20Z' }))
      return scenery('island',
        h('svg', { className: 'vq-land', viewBox: '0 0 1000 42', preserveAspectRatio: 'none', focusable: 'false' },
          h('path', { fill: 'var(--coast)', d: 'M0 13Q20 11 53 21T122 29L138 32H0ZM328 32Q362 30 386 24T440 27L512 32ZM770 32Q803 30 842 21T906 17Q948 19 966 12L1000 7V32Z' }),
          h('path', { fill: 'var(--water)', d: 'M0 30H1000V42H0Z' }),
          h('path', { fill: 'var(--foam)', opacity: .16, d: 'M0 30H1000V33Q932 37 838 34T681 36Q561 32 435 36T210 34Q137 34 0 37Z' }),
          h('path', { className: 'vq-ripples', stroke: 'var(--foam)', strokeLinecap: 'round', opacity: .42,
            d: 'M-30 31H117m207 0h72m42 0h154m124 0h74m20 0h212M19 35h34m8 0h11m58 1h48m187-1h51m71-1h64m12 0h24m158 3h51m48-2h80m8 0h15M87 39h46m167-1h17m120 1h37m82 0h75m276 0h55' })),
        h('svg', { className: 'vq-palms', viewBox: '0 0 106 42', focusable: 'false' },
          h('g', { fill: 'var(--palm)' }, palm('translate(47 34)'), palm('translate(58 33) scale(-.68 .68)'),
            h('path', { d: 'M5 37Q25 36 34 32Q41 29 48 31Q57 29 66 32Q74 35 102 37Z' })),
          h('path', { fill: 'var(--sand)', d: 'M0 37Q33 35 49 34Q70 34 106 37Q53 39 0 37' })),
        h('svg', { className: 'vq-moonlight', viewBox: '0 0 90 42', fill: 'var(--glint)', focusable: 'false' },
          h('circle', { className: 'vq-sun', cx: 45, cy: 17, r: 10 }),
          h('path', { className: 'vq-crescent', d: 'M47 6a10 10 0 1 0 8 14A9 9 0 0 1 47 6ZM26 14l.8 2.3L29 17l-2.2.7L26 20l-.8-2.3L23 17l2.2-.7ZM62 6l.6 1.5L64 8l-1.4.5L62 10l-.6-1.5L60 8l1.4-.5Z' }),
          h('path', { stroke: 'var(--glint)', opacity: .85, strokeLinecap: 'round', d: 'M27 30.5h35M35 33h22M37 35.5h14M45 38h7M41 40h4' })))
    }

    function Aurora({ id = 'vq-north' }) {
      const light = 'url(#' + id + ')'
      const arc = 'M-30 43C148 66 248 12 381 39C426 48 374 54 454 50S571 17 712 36S813 65 938 35Q978 25 1030 32'
      const fold = 'M-30 22C111 29 47 45 140 45S236 13 358 27S486 56 588 42S645 17 768 28S888 64 1030 22'
      return scenery('aurora',
        h('svg', { className: 'vq-lights', viewBox: '0 0 1000 65', preserveAspectRatio: 'none', focusable: 'false' },
          h('defs', null, h('linearGradient', { id },
            ['blue', 'polar', 'blue', 'violet', 'polar'].map((color, i) => h('stop', {
              key: i, offset: [0, .23, .49, .74, 1][i], stopColor: 'var(--' + color + ')',
            })))),
          h('path', { fill: light, d: arc + 'V0H-30Z', opacity: .45 }),
          h('path', { fill: light, d: fold + 'V0H-30Z', opacity: .18 }),
          h('path', { fill: 'none', stroke: light, strokeWidth: 7, opacity: .7, style: { filter: 'blur(4px)' }, d: arc }),
          h('path', { fill: 'none', stroke: light, strokeWidth: 4, opacity: .53, style: { filter: 'blur(3px)' }, d: fold })),
        h('svg', { className: 'vq-land', viewBox: '0 0 1000 42', preserveAspectRatio: 'none', focusable: 'false' },
          h('path', { fill: 'var(--stars)', d: 'M81 16l1 3 3 1-3 1-1 3-1-3-3-1 3-1ZM391 7l1 4 3 1-3 1-1 4-1-4-3-1 3-1ZM615 17l1 3 3 1-3 1-1 3-1-3-3-1 3-1ZM869 6l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z' }),
          h('path', { fill: 'var(--range)', d: 'M0 22L53 29L110 18L152 26L214 11L283 32L322 17L415 36L492 19L554 33L587 28L658 32L710 16L807 32L883 22L917 28L1000 10V42H0Z' }),
          h('path', { fill: 'var(--ridge)', d: 'M0 30L78 35L126 28L157 30L243 10L307 26L348 23L449 38L545 25L620 35L677 29L721 32L796 12L860 31L923 19L1000 34V42H0Z' }),
          h('path', { fill: 'var(--ice)', opacity: .9, d: 'M183 24L243 10L280 19L252 16L265 22L239 15L224 21L225 17ZM725 31L796 12L835 24L805 19L811 24L793 17L770 26L773 21ZM881 27L923 19L950 25L920 22L912 26L913 23Z' }),
          h('path', { fill: 'var(--rock)', d: 'M0 30L62 36L150 31L187 36L243 15L223 32L266 29L315 37L378 31L482 39L551 33L603 39L693 30L731 35L796 16L785 30L828 27L875 36L947 28L1000 23V42H0Z' })))
    }

    function Dusk() {
      return scenery('sunset',
        h('svg', { className: 'vq-land', viewBox: '0 0 1000 46', preserveAspectRatio: 'none', focusable: 'false' },
          h('path', { fill: 'var(--distant)', opacity: .62,
            d: 'M0 27Q49 12 103 16T224 21Q297 7 365 17T482 25Q511 26 550 33T628 27Q656 17 706 23T825 12Q892 3 1000 24V46H0Z' }),
          h('path', { fill: 'var(--hills)', opacity: .87,
            d: 'M0 9Q66 11 118 25T225 29Q287 22 344 28T459 33Q503 31 560 39L608 36Q674 23 713 26T794 22Q865 9 925 19T1000 20V46H0Z' }),
          h('path', { fill: 'var(--near-hills)',
            d: 'M0 20C86 25 83 15 170 28S309 30 386 37S473 35 552 41Q631 43 693 34T801 32C901 37 911 10 1000 11V46H0Z' })))
    }

    function isFullDay(start, end) {
      return start && end && msOfDay(start) === 0 && clockMs(end) - clockMs(start) === DAY_MS
    }

    function WindowHero(props) {
      const { t, info, room, roomLabel, nextSlotWhen, nowMs, syncedMs } = props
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
      const range = isFullDay(start, end) ? t.fullDay : start && end
        ? clockText(start) + ' – ' + clockText(end)
        : start ? clockText(start) : inside ? t.opened : '—'
      const nextTime = slotText(t, nextSlotWhen, info?.nowLocal)
      const countdown = remainMs === null ? '--:--:--' : countdownText(remainMs)
      const zone = info?.timeZone === 'Asia/Shanghai' ? t.localZone : info?.timeZone
      const day = start && now && dayNumber(start) !== dayNumber(now)
        ? slotText(t, inside ? current?.startLocal : next?.startLocal, info.nowLocal).split(' ')[0] : ''
      const subtitle = [inside ? t.valley : t.nextWindow, day, range].filter(Boolean).join(' ')
      return h('details', { className: 'vq-window' },
        h('summary', null,
          h('span', { className: 'vq-day-title' }, t.planHeading, h(IconChevron, { size: 16 })),
          h('span', null, subtitle, zone ? h('span', { className: 'vq-zone' }, ' · ', zone) : null)),
        h('section', { className: 'vq-hero', 'aria-label': inside ? t.opened : t.nextWindow },
        h('div', { className: 'vq-stat' },
          h(Pill, { tone: inside ? 'mint' : 'amber' }, inside ? t.inside : t.outside),
          h('strong', { className: 'vq-stat-value' }, range),
          h('span', { className: 'vq-countdown' }, inside ? t.remaining : t.toStart, ' ', h('span', { className: 'vq-num' }, countdown))),
        h('div', { className: 'vq-stat' },
          h('span', { className: 'vq-stat-title' }, t.slotLabel),
          h('strong', { className: 'vq-stat-value' }, h(IconClock, { size: 18 }), nextTime || '—'),
          h('span', null, roomLabel, ' ', room === null ? '—' : String(room),
            h('span', { className: 'vq-stat-unit' }, t.unitTask))),
        props.budgetCard))
    }

    // The editor sits below the complete summary so its height doesn't
    // stretch either time column or the decorative wave.
    function QueueSummary(props) {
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
      const trigger = useRef(null)
      const editing = draft !== null
      const validation = editing && !draft.valid
        ? Number(draft.value) < 0 ? t.budgetNegative : t.budgetInvalid
        : draft?.error
      const openEdit = () => setDraft({
        currency, value: daily === null ? '' : money(daily, currency), dailyBudgetUsd: daily, valid: true,
      })
      const cancelEdit = () => {
        setDraft(null)
        trigger.current?.focus({ preventScroll: true })
      }
      const editDaily = ({ target }) => {
        const { value, validity } = target
        const amount = Number(value)
        // Browsers also expose an incomplete number as an empty value.
        const valid = validity?.valid !== false && !validity?.badInput
          && (value === '' || (value.trim() !== '' && Number.isFinite(amount) && amount >= 0))
        const rate = draft.currency === 'cny' ? CNY_PER_USD : 1
        setDraft({ ...draft, value, valid, error: '', dailyBudgetUsd: value === '' ? null : amount / rate })
      }
      const saveBudget = async () => {
        if (saving || !draft?.valid) return
        setSaving(true)
        try {
          const body = JSON.stringify({ dailyBudgetUsd: draft.dailyBudgetUsd })
          const result = await requestJson('/budget', { method: 'POST', body })
          if (!result?.ok) throw new Error(t.budgetEditFailed)
          cancelEdit()
          onBudgetSaved?.({ manual: true })
          onToast?.(t.budgetEditSaved)
        } catch {
          setDraft({ ...draft, error: t.budgetEditFailed })
        } finally {
          setSaving(false)
        }
      }

      const budgetCard = h('section', { className: 'vq-budget vq-stat', 'aria-label': t.budgetTitle },
        h('span', { className: 'vq-stat-title' }, t.budgetTitle),
        h('div', { className: 'vq-money vq-stat-value' },
          h('strong', null, spent === null ? '—' : curSymbol + money(spent, currency)),
          h('span', { className: 'vq-total' }, hasBudget ? '/' + curSymbol + money(daily, currency) : t.noBudget)),
        h('div', { className: 'vq-meta' },
          measured ? h('span', null, t.usedPct(pct))
            : !hasBudget ? t.budgetResetDaily : props.pendingCosts ? t.readingCosts : t.budgetUnreadable,
          bar,
          remaining === null ? null : h('span', null, t.leftMoney(money(remaining, currency), curSymbol))))
      return h('div', null,
        h('div', { className: 'vq-grid' }, h(props.backdrop), h(WindowHero, { ...props, budgetCard }),
          h('button', {
            type: 'button', ref: trigger, className: 'vq-balance', onClick: saving ? undefined : editing ? cancelEdit : openEdit,
            'aria-expanded': editing, 'aria-disabled': saving, 'aria-controls': editing ? 'vq-budget-edit' : undefined,
            'aria-label': t.budgetEdit, title: t.budgetEdit,
          },
          h('span', null, hasBudget ? t.leftToday : t.budgetTitle, h(IconSliders, { size: 16 })),
          h('strong', { 'data-empty': !hasBudget }, remaining !== null ? curSymbol + money(remaining, currency) : hasBudget ? '—' : t.noBudget),
          hasBudget && !measured ? h('small', null, props.pendingCosts ? t.readingCosts : t.budgetUnreadable) : null)),

        editing ? h('section', {
          id: 'vq-budget-edit', className: 'vq-editor vq-budget-edit', 'aria-label': t.budgetEdit,
          onKeyDown: event => { if (!saving) onEscape(event, cancelEdit) },
        },
          h('div', { className: 'vq-editor-title' },
            h('span', { className: 'vq-glyph' }, h(IconSliders, { size: 18 })),
            h('div', null, h('label', { htmlFor: 'vq-budget-daily' }, t.budgetDaily(moneySymbol(draft.currency))),
              h('small', { id: 'vq-budget-hint' }, t.budgetEditHint))),
          h('div', { className: 'vq-amount' },
            h('input', {
              id: 'vq-budget-daily', className: 'vq-input', type: 'number', min: 0, step: '0.01',
              autoFocus: true, disabled: saving, 'aria-invalid': !draft.valid,
              'aria-describedby': validation ? 'vq-budget-error vq-budget-hint' : 'vq-budget-hint',
              value: draft.value, onInput: editDaily, placeholder: t.budgetDailyPh,
            }),
            validation ? h('small', { id: 'vq-budget-error', role: 'alert' }, validation) : null),
          h('div', { className: 'vq-editor-actions' },
            h(Button, { variant: 'ghost', onClick: cancelEdit, disabled: saving }, t.budgetEditCancel),
            h(Button, { variant: 'primary', icon: IconTick, onClick: saveBudget, disabled: saving || !draft.valid },
              saving ? t.working : t.budgetEditSave))) : null)
    }

    // Keep the two charts and their sources available below the compact summary.
    function UsageDetails(props) {
      const { t, budget, info, items, currency, curSymbol } = props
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
      const days = props.pendingCosts || props.costsUnavailable ? [] : dailySpend(items, info?.nowLocal)
      const weekTotal = days.reduce((sum, day) => sum + day.total, 0)
      const peak = days.reduce((max, day) => Math.max(max, day.total), 0)
      const incomplete = days.some(day => day.incomplete)
      const spendLabel = props.pendingCosts ? t.readingCosts
        : props.costsUnavailable || (incomplete && !weekTotal) ? t.costsMissing
          : incomplete ? t.knownCosts(curSymbol + money(weekTotal, currency))
            : days.length ? t.spendTotal(money(weekTotal, currency), curSymbol) : '—'
      const missing = Array.isArray(info?.windows) && !info.windows.length
      const warning = missing ? t.noWindows : info?.hoursOrigin === 'fallback' ? t.sourceUnavailable : ''
      return h('details', { className: 'vq-insights' },
        h('summary', null,
          h(IconChevron, { className: 'vq-chev', size: 15 }), t.insights,
          warning ? h('span', { className: 'vq-warning' }, warning) : null,
          h('span', { className: 'vq-foot-side' },
            h('span', { className: 'vq-sync-status', 'data-failed': props.stale,
              title: props.stale ? undefined : t.refreshRate(props.pollSeconds) },
              h('span', { className: 'vq-dot' }), props.stale ? t.syncFailed : t.footConnected),
            h('span', { className: 'vq-sync' }, t.footSync(props.lastSync || '--:--:--')))),
        h('div', { className: 'vq-hero-date' }, today),
        h('div', { className: 'vq-charts' },
          h(PriceBand, { t, info, nowMs: props.nowMs, syncedMs: props.syncedMs }),
          h('section', { className: 'vq-chart vq-spend', 'aria-label': t.spendTitle },
            h('div', { className: 'vq-chart-head' },
              h('h3', null, h(IconBars, { size: 17 }), t.spendTitle),
              h('strong', null, spendLabel)),
            days.length && !incomplete && peak === 0 ? h('p', { className: 'vq-empty-spend' }, t.noSpend) : null,
            h('div', { className: 'vq-spark', 'data-empty': peak === 0 ? 'true' : undefined },
              days.map(day => {
                const recorded = curSymbol + money(day.total, currency)
                const amount = !day.incomplete ? recorded : day.total ? t.knownCosts(recorded) : t.costsMissing
                return h('div', {
                  key: day.key,
                  className: 'vq-day',
                  role: 'img',
                  'aria-label': day.date + ' · ' + amount,
                  'data-today': day.isToday ? 'true' : undefined,
                  'data-tip': amount,
                },
                  h('div', { className: 'vq-day-track' },
                    day.total > 0 ? h('span', {
                      className: 'vq-sb',
                      style: { height: day.total / peak * 100 + '%' },
                    }) : null),
                  h('span', null, String(day.dayOfMonth)))
              })),
            h('dl', { className: 'vq-spend-stats' },
              h('dt', null, t.statCost),
              h('dd', null, hasAverage
                ? curSymbol + money(averageCost, currency)
                : props.perTask === null ? '—' : t.estimateCost(money(props.perTask, currency), curSymbol),
              hasAverage ? h('small', null, ' ' + t.unitPerTask) : null)),
            hasAverage || measured ? h('div', { className: 'vq-chart-caption' },
              h('span', null, hasAverage ? t.estimateHistory(samples) : t.estimateNone),
              hasAverage && measured && affordable !== null
                ? h('strong', null, t.affordable(Math.max(0, affordable))) : null) : null)),
        h('div', { className: 'vq-insight-foot' },
          hours > 0 ? h('span', null, h(IconClock, { size: 14 }),
            isFullDay(start, end) ? t.fullDay : t.duration(Number(hours.toFixed(2)), clockText(start), clockText(end))) : null,
          h('span', null, h(IconQueue, { size: 14 }), t.statQueued, ' ', String(props.activeCount), t.unitTask),
          props.pausedCount > 0 ? h('span', null, h(IconPause, { size: 14 }), t.statusPaused, ' ', String(props.pausedCount), t.unitTask) : null,
          h('span', null, h(IconRefresh, { size: 14 }), t.budgetResetDaily)))
    }

    /* ------------------------------------------------------------------ */
    /* §4.4 queue card — table, rows, groups                               */
    /* ------------------------------------------------------------------ */

    /** `schedule-0007` → `#0007`; anything unrecognised keeps its tail. */
    function shortTaskId(id) {
      const raw = String(id ?? '').replace(/^[a-z-]*?(?=[0-9])/i, '')
      return raw ? `#${raw.slice(-4)}` : ''
    }

    // Compare explicit directories lexically. Drive and UNC paths are
    // case-insensitive. Different POSIX paths, parent directories and unknown
    // defaults do not imply a shared workspace.
    function folderKey(value) {
      if (typeof value !== 'string' || !value) return ''
      const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(value)
      if (!windows && !value.startsWith('/')) return ''
      const path = windows ? value.replaceAll('\\', '/').toLowerCase() : value
      const root = path.startsWith('//') ? '//' : path.startsWith('/') ? '/' : path.slice(0, 3)
      const parts = path.slice(root.length).split('/').filter(part => part && part !== '.')
      if (parts.includes('..') || (root === '//' && parts.length < 2)) return ''
      return root + parts.join('/')
    }

    function workspaceGroups(items, defaultPath, workspaces) {
      const directories = new Map(workspaces.map(workspace => [workspace.id, workspace.directories]))
      const groups = new Map()
      const active = new Map()
      const keys = (cwd, id) => {
        const roots = directories.get(id)
        const paths = Array.isArray(roots) ? [cwd, ...roots] : [cwd]
        return [...new Set(paths.map(folderKey).filter(Boolean))]
      }
      for (const item of items) {
        if (item.status !== 'active' && !item.executionActive &&
            !['running', 'pending'].includes(item.receipt?.state)) continue
        const paths = keys(item.cwd || (item.usesHostDirectory ? defaultPath : ''), item.workspaceId)
        if (!paths.length) continue
        active.set(item.id, paths)
        for (const key of paths) {
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(item)
        }
      }
      // Two projects can share several roots. Count the other task once.
      const merge = paths => paths.length === 1 ? groups.get(paths[0])
        : [...new Set(paths.flatMap(path => groups.get(path) || []))]
      const byId = new Map()
      for (const [id, paths] of active) byId.set(id, merge(paths))
      return { byId, forSelection: (cwd, id) => merge(keys(cwd, id)) }
    }

    function WorkspaceNotice({ t, group, ownId, labelOf }) {
      const peer = group?.[0]?.id === ownId ? group?.[1] : group?.[0]
      if (!peer) return null
      const count = group.length - (ownId ? 1 : 0)
      const name = peer.editTitle || labelOf(peer.title) || shortTaskId(peer.id)
      return h('p', { className: 'vq-overlap', role: 'note' }, h(IconFolder, { size: 15 }),
        h('span', null, t.overlap(count, name)))
    }

    function ReportLink({ t }) {
      return h('a', {
        className: 'vq-btn vq-btn--ghost vq-report', href: REPORT_URL,
        target: '_blank', rel: 'noopener noreferrer', title: t.reportHint,
      }, h(IconReport), t.report)
    }

    const REPORT_CODES = new Set([
      'edit_conflict', 'edit_unconfirmed', 'schedule_failed', 'create_unconfirmed', 'pin_failed', 'identity_unconfirmed',
      'start_collision', 'quote_changed', 'budget_day_change', 'confirmation_required',
      'verify_delivery', 'history_uncertain', 'pricing_changed', 'budget_unavailable', 'budget_exceeded',
      'queue_full', 'capacity_exceeded', 'no_valley_window', 'not_found', 'invalid_input', 'request_failed',
    ])

    // Explicit, bounded fields only. Never serialize the schedule, receipt, raw
    // error, identity or folder. The feedback link remains entirely static.
    function diagnosticText(item, activity, info, failure) {
      const pick = (value, allowed) => allowed.includes(value) ? value : 'unknown'
      const utc = value => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return 'unknown'
        const ms = Date.parse(value)
        return Number.isFinite(ms) ? new Date(ms).toISOString() : 'unknown'
      }
      const version = REPORT_URL.split('plugin-version=')[1]
      const origin = pick(info?.hoursOrigin, ['auto', 'fallback', 'config'])
      return [
        'dsh-valley-queue@' + version,
        'schedule=' + pick(item.status, ['active', 'paused', 'ended']),
        'scheduled_utc=' + utc(item.scheduledAt),
        'delivery_utc=' + utc(item.delivery?.deliveredAt || item.lastDelivery?.deliveredAt),
        'session=' + (item.executionActive ? 'running' : activity?.kind === 'loading' ? 'loading'
          : pick(item.receipt?.state, ['running', 'pending', 'done'])),
        'price_source=' + origin,
        origin === 'fallback' && 'fallback=' + pick(info?.fallbackReason, ['meter_missing', 'read_failed', 'invalid_policy']),
        activity?.kind === 'review' && 'review=' + pick(activity.reason, ['manual', 'overdue', 'missing', 'verify']),
        REPORT_CODES.has(failure) && 'last_error=' + failure,
      ].filter(Boolean).join('\n')
    }

    function DiagnosticPanel({ t, text }) {
      const field = useRef(null)
      const [result, setResult] = useState(null)
      const copy = async () => {
        try {
          await window.navigator.clipboard.writeText(text)
          setResult({ text, message: t.copied })
        } catch {
          field.current?.focus()
          field.current?.select()
          setResult({ text, message: t.copyManually })
        }
      }
      return h('section', { className: 'vq-diagnostic', 'aria-label': t.diagnostic },
        h('p', null, t.sharingHint),
        h('textarea', {
          ref: field, className: 'vq-input vq-mono', 'aria-label': t.diagnostic, rows: text.split('\n').length,
          value: text, readOnly: true, spellCheck: false, onFocus: event => event.target.select(),
        }),
        h('div', { className: 'vq-detail-actions' },
          h(Button, { variant: 'ghost', onClick: copy }, t.copySummary),
          h(ReportLink, { t }),
          h('span', { role: 'status' }, result?.text === text ? result.message : '')))
    }

    function advanceQuestion(t, plan, nowLocal, symbol, currency) {
      const limit = plan.dailyBudgetUsd > 0
        ? t.advanceRemaining(symbol + money(plan.remainingUsd, currency)) : t.advanceNoBudget
      return [t.replaceStart(slotText(t, plan.fromLocal, nowLocal), plan.delaySeconds),
        t.advancePrices[plan.price], limit]
    }

    // One snapshot drives the clock, price labels, timeline and the trial seats.
    // A new clock sample alone must not cancel a preview on every poll.
    function previewKey(snapshot) {
      const { window: info, queue } = snapshot
      const budget = queue.summary?.budget ?? info.budget
      return JSON.stringify([
        info.timeZone, info.windowZone, info.pricingKey ?? info.windows, info.policy ?? queue.policy,
        info.nowLocal?.slice(0, 10), info.insideValley, info.currentValley?.endsAtLocal,
        budget?.dailyBudgetUsd, budget?.spentTodayUsd, budget?.remainingUsd, queue.estimate?.costUsd,
        queue.items.map(item => [item.id, item.status, item.updatedAt, item.scheduledAt, item.scheduledAtLocal]),
      ])
    }

    function compactTime(t, local, nowLocal) {
      const parts = parseLocal(local)
      const today = parseLocal(nowLocal)
      return parts && today && dayNumber(parts) === dayNumber(today)
        ? clockText(parts) : slotText(t, local, nowLocal) || '—'
    }

    function trialSeats(props) {
      const { previewResult: result, previewCount: count, previewing, stale, nextSlot } = props
      if (stale || previewing || !validPreviewCount(count) || result?.error) return []
      if (result) return result.slots
      // /state supplies only one candidate. Never fill in additional appointments
      // locally: the next free minute depends on the host's other reservations.
      return Number(count) === 1 && nextSlot && parseLocal(nextSlot.atLocal) ? [nextSlot] : []
    }

    function TrialPanel(props) {
      const { t, previewCount, previewResult: result, busy, stale, seats, nowLocal, policy, currency, curSymbol } = props
      const valid = validPreviewCount(previewCount)
      const count = Number(previewCount)
      const limit = result?.maxTasksPerBatch ?? props.maxTasks
      const batches = valid && limit > 0 ? result?.requiredBatches ?? Math.ceil(count / limit) : 1
      const budget = result?.budget ?? props.budget
      const daily = hostNumber(budget?.dailyBudgetUsd) ?? hostNumber(policy?.dailyBudgetUsd)
      const spent = hostNumber(budget?.spentTodayUsd)
      const remaining = daily > 0 && spent !== null
        ? hostNumber(budget?.remainingUsd) ?? Math.max(0, daily - spent) : null
      const total = props.estimatePerTask !== null && seats.length ? props.estimatePerTask * seats.length : null
      const left = total !== null && remaining !== null ? remaining - total : null
      const over = left !== null && left < -1e-8
      const percent = left === null || remaining <= 0 ? null : Math.min(100, total * 100 / remaining)
      const estimate = amount => amount === null ? '—' : t.estimateCost(money(Math.abs(amount), currency), curSymbol)
      const seconds = hostNumber(policy?.staggerSeconds)
      const interval = seconds === null ? '—' : seconds >= 60 && seconds % 60 === 0
        ? t.intervalMinutes(seconds / 60) : t.intervalSeconds(Math.max(1, seconds))
      const hint = !valid ? t.previewInvalid : stale ? t.stale : props.previewing ? t.working
        : result?.error || (result?.shortfall ? t.previewShortfall(result.total, result.shortfall)
          : !result ? seats.length ? t.candidate : t.needsPreview : '')
      const adjust = delta => props.onPreviewCount(String(valid ? count + delta : 1))
      const starts = seats.map(seat => compactTime(t, seat.atLocal, nowLocal))
      const today = parseLocal(nowLocal)
      const otherDay = today && seats.some(seat => dayNumber(parseLocal(seat.atLocal)) !== dayNumber(today))
      const line = (name, value, tone) => h('div', { className: 'vq-plan-line', 'data-tone': tone },
        h('span', null, name), h('strong', null, value))
      return h('section', { className: 'vq-trial', 'aria-label': t.preview },
        h('h2', { tabIndex: -1 }, t.preview),
        h('div', { className: 'vq-plan-line vq-quantity' },
          h('label', { htmlFor: 'vq-plan-count', title: t.previewHint }, t.trialCount),
          h('div', { className: 'vq-step' },
            h('button', { type: 'button', disabled: busy || (valid && count <= 1), 'aria-label': t.minus, onClick: () => adjust(-1) }, '−'),
            h('input', {
              type: 'number', min: 1, max: 50, step: 1, inputMode: 'numeric', readOnly: busy,
              id: 'vq-plan-count', value: previewCount, 'aria-invalid': !valid,
              onChange: event => props.onPreviewCount(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter' && valid && !busy && !stale) props.onPreview() },
            }),
            h('button', { type: 'button', disabled: busy || (valid && count >= 50), 'aria-label': t.plus, onClick: () => adjust(1) }, '+'))),
        h('div', { className: 'vq-plan-block', 'aria-live': 'polite' },
          h('span', null, t.startTimes),
          h('strong', { className: 'vq-plan-starts', tabIndex: starts.length > 6 ? 0 : undefined }, starts.join(' · ') || '—'),
          hint ? h('p', { className: 'vq-plan-hint', 'data-warn': Boolean(!valid || result?.error || result?.shortfall || stale) }, hint) : null,
          batches > 1 ? h('p', { className: 'vq-plan-hint' }, t.previewSplit(limit, batches)) : null,
          line(t.interval, interval)),
        h('div', { className: 'vq-plan-block' },
          line(t.totalEstimate, estimate(total)),
          line(over ? t.overEstimate : t.leftEstimate, estimate(left), left === null ? undefined : over ? 'warn' : 'good'),
          percent === null ? null : h('div', { className: 'vq-trial-meter', 'aria-hidden': true, 'data-over': over },
            h('i', { style: { width: percent + '%' } })),
          otherDay && left !== null ? h('p', { className: 'vq-plan-hint' }, t.differentDay) : null,
          seats.length && !props.estimatePerTask
            ? h('p', { className: 'vq-plan-hint' }, props.pendingCosts ? t.readingCosts : t.costsMissing)
            : remaining === null && daily > 0 ? h('p', { className: 'vq-plan-hint' }, props.pendingCosts ? t.readingCosts : t.budgetUnreadable) : null),
        h('p', { className: 'vq-plan-note' }, h(IconInfo, { size: 18 }), t.previewOnly),
        h(Button, { icon: IconRefresh, spin: props.previewing, className: 'vq-refresh-plan', disabled: !valid || busy || stale, onClick: props.onPreview }, t.updatePreview))
    }

    function titleFor(item, labelOf) {
      return item.editTitle || labelOf(item.title) || labelOf(item.prompt) || '—'
    }

    function sessionFor(item) {
      return item.delivery?.targetSessionId || item.lastDelivery?.targetSessionId || item.sessionId || ''
    }

    function canToggleTask(item) {
      return !item.lastDelivery && !item.delivery && !item.executionActive && !item.verifyBeforeResume &&
        (item.status === 'active' || item.status === 'paused')
    }

    function workspaceFor(t, item) {
      return item.workspaceMissing ? t.workspaceMissing : item.workspaceTitle || item.cwd?.split(/[\\/]/).filter(Boolean).pop() || ''
    }

    function ViewBar({ t, view, onView, review, counts, onList, onPreview }) {
      const timeline = view === 'timeline'
      return h('div', { className: 'vq-viewbar' },
        h('div', { className: 'vq-views', role: 'group', 'aria-label': t.queue },
          ['timeline', 'list'].map(key => h('button', {
            key, type: 'button', 'aria-pressed': view === key, onClick: () => onView(key),
          }, key === 'timeline' ? t.timeline : t.taskList))),
        timeline ? h('div', { className: 'vq-jumps' },
          review > 0 ? h(LinkButton, { icon: IconWarning, className: 'vq-review-link', onClick: () => onList('all', 'review') },
            t.activity.review, ' ', String(review)) : null,
          h(LinkButton, { icon: IconLayers, onClick: () => onList('ended', '') }, t.tabEnded, ' ', String(counts.ended), h(IconChevron, { size: 15 })))
          : h(LinkButton, { icon: IconClock, onClick: onPreview }, t.backPreview, h(IconChevron, { size: 15 })))
    }

    // Use absolute instants when available (including repeated wall times at a
    // DST transition). Older hosts only supplied local strings for some rows.
    function Timeline(props) {
      const { t, states, nowLocal, hostNow, seats, visible, expandedId, onInspect } = props
      const now = parseLocal(nowLocal)
      const offset = now && Number.isFinite(hostNow) ? clockMs(now) - hostNow : 0
      const position = (utc, local) => {
        const instant = Date.parse(utc)
        const parts = parseLocal(local)
        return Number.isFinite(instant) ? instant + offset : parts ? clockMs(parts) : Infinity
      }
      const events = visible.map(item => {
        const delivered = item.status === 'ended' ? item.delivery ?? item.lastDelivery : null
        const local = delivered?.deliveredAtLocal || item.scheduledAtLocal
        return { key: 'task-' + item.id, item, local, at: position(delivered?.deliveredAt || item.scheduledAt, local) }
      })
      if (now) events.push({ key: 'now', now: true, at: clockMs(now) })
      seats.forEach((seat, index) => events.push({ key: 'seat-' + index, index, local: seat.atLocal, at: position(seat.at, seat.atLocal) }))
      events.sort((a, b) => a.at - b.at)
      const nodeFor = event => {
        const { item, key, local } = event
        if (event.now) return h('li', { className: 'vq-now', key },
          h('span', null, t.nowMark(pad2(now.h) + ':' + pad2(now.mi))))
        const time = h('time', { title: slotText(t, local, nowLocal) }, compactTime(t, local, nowLocal))
        if (!item) return h('li', { className: 'vq-line vq-ghost', key }, time,
          h('span', { className: 'vq-node' }),
          h('div', null, t.trialPosition(event.index + 1), h('span', null, t.previewRun)))
        const state = states.get(item.id)
        const title = titleFor(item, props.labelOf)
        const reviewing = state?.kind === 'review'
        const session = sessionFor(item)
        const paused = item.status === 'paused'
        const workspace = workspaceFor(t, item)
        const selected = expandedId === item.id
        const select = () => onInspect(selected ? '' : item.id)
        const status = state ? t.activity[state.kind] : paused ? t.statusPaused : t.statusActive
        const context = reviewing && paused ? t.statusPaused : !state ? workspace : ''
        const caption = [context, status].filter(Boolean).join(' · ')
        const primary = reviewing
          ? h(LinkButton, { className: 'vq-review-link', onClick: () => onInspect(item.id) }, t.seeReason, h(IconChevron, { size: 16 }))
          : canToggleTask(item)
            ? h(LinkButton, { icon: paused ? IconPlay : IconPause, disabled: props.busy, onClick: () => props.onFlip(item.id, paused ? 'resume' : 'pause') }, paused ? t.resume : t.pause)
            : session ? h(LinkButton, { icon: IconExternal, onClick: () => props.onOpenSession(session) }, t.openSession)
              : h(LinkButton, { onClick: select }, selected ? t.detailHide : t.detail)
        return h('li', {
          key, className: 'vq-line', 'data-id': item.id, 'data-selected': selected,
          'data-kind': state?.kind || item.status,
        }, time,
        h('span', { className: 'vq-node' }, reviewing ? h(IconWarning, { size: 22 }) : null),
        h('button', {
          type: 'button', className: 'vq-line-title', onClick: select, title, 'aria-pressed': selected,
          'aria-controls': 'vq-inspector',
        }, h('strong', null, title),
        h('span', { className: 'vq-line-caption', title: state?.reason ? t.receiptNote[state.reason] : caption },
          state?.kind === 'running' ? h('i', { className: 'vq-running' }) : null,
          context ? h('span', null, context) : null, context ? ' · ' : null, status)),
        primary)
      }
      return h('section', { className: 'vq-track', 'aria-label': t.timeline },
        visible.length ? null : h(EmptyState, { t, kind: props.items.length ? 'live' : 'all', onAdd: props.onAdd }),
        events.length ? h('ol', null, events.map(nodeFor)) : null)
    }


    function focusPanel(node) {
      if (!node) return
      node.focus({ preventScroll: true })
      const panel = node.parentElement
      const { top, bottom } = panel.getBoundingClientRect()
      const bounds = node.closest('.vq-page')?.getBoundingClientRect()
      if (bounds && (top < bounds.top || bottom > bounds.bottom)) panel.scrollIntoView({ block: 'start' })
    }

    function Inspector({ row, detail, title, actions, canRequeue, requeuing, confirm }) {
      const { t, item, activity, nowLocal, onInspect, busy, stale } = row
      const review = activity?.kind === 'review'
      const reason = activity?.reason
      const delivery = item.delivery ?? item.lastDelivery
      const workspace = workspaceFor(t, item)
      const session = sessionFor(item)
      const locked = busy || stale
      const heading = useRef(null)
      useEffect(() => focusPanel(heading.current), [item.id])
      const back = () => onInspect('')
      const diagnostic = h(Button, {
        variant: 'ghost', icon: IconChevron, 'aria-expanded': row.showDiagnostic, className: 'vq-diag-trigger',
        onClick: row.showDiagnostic ? row.onDismiss : row.onDiagnostic,
      }, t.diagnostic)
      return h('section', {
        className: 'vq-inspect', 'aria-label': title,
        onKeyDown: event => { if (!busy) onEscape(event, row.timingAction || row.showDiagnostic ? row.onDismiss : back) },
      },
        h('div', { className: 'vq-inspect-head' },
          h(LinkButton, { icon: IconChevron, onClick: back }, t.backPreview), shortTaskId(item.id)),
        h('h2', { ref: heading, tabIndex: -1 }, title),
        h('div', { className: 'vq-context' }, workspace ? h(IconFolder, { size: 17 }) : null,
          [workspace, activity && !review ? t.activity[activity.kind]
            : item.status === 'paused' ? t.statusPaused : item.status === 'ended' ? t.statusEnded : t.statusActive].filter(Boolean).join(' · ')),
        review ? h('div', { className: 'vq-review-card' },
          h(IconWarning, { size: 22 }),
          h('div', null,
            h('strong', null, ['verify', 'missing'].includes(reason) ? t.noReceipt : t.reviewReasons[reason]),
            h('p', null, ['verify', 'missing'].includes(reason) ? t.verifyHost : t.receiptNote[reason]),
            !canRequeue && ['verify', 'missing'].includes(reason) ? h('p', null, t.checkAtHost) : null)) : null,
        review ? h('dl', { className: 'vq-facts' },
          h('dt', null, t.originalSlot), h('dd', null, slotText(t, item.scheduledAtLocal, nowLocal) || '—'),
          h('dt', null, t.deliveryRecord), h('dd', null, delivery ? slotText(t, delivery.deliveredAtLocal, nowLocal) || t.hasDelivery : t.unconfirmed),
          h('dt', null, t.sessionState), h('dd', null, t.receipt[item.receipt?.state] || t.receipt.unknown)) : null,
        review && session ? h(LinkButton, { icon: IconExternal, onClick: () => row.onOpenSession(session) }, t.openSession) : null,
        canRequeue ? h('div', { className: 'vq-verify' },
          h('label', null, h('input', {
            type: 'checkbox', checked: Boolean(requeuing), disabled: locked,
            onChange: event => event.target.checked ? row.onTiming(event, 'requeue') : row.onDismiss(),
          }), t.checkedDelivery),
          requeuing ? h('p', { className: 'vq-plan-hint', role: 'status' }, t.requeueQuestion.slice(1).join(' ')) : null,
          h(Button, { variant: 'primary', disabled: !requeuing || locked,
            onClick: requeuing && !locked ? row.onConfirmTiming : undefined }, t.requeue)) : null,
        review && canToggleTask(item) ? actions[0] : null,
        review ? h('details', { className: 'vq-inspect-more' },
          h('summary', null, h(IconChevron, { size: 15 }), t.detail), detail, actions[1])
          : h('div', null, detail, h('div', { className: 'vq-detail-actions' }, actions)),
        confirm,
        diagnostic,
        row.showDiagnostic ? h(DiagnosticPanel, { t, text: diagnosticText(item, activity, row.info, row.failure) }) : null)
    }

    function closeOutside(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
    }

    function closeOptions(event) {
      const menu = event.currentTarget
      onEscape(event, () => {
        menu.open = false
        menu.querySelector('summary')?.focus()
      })
    }

    function Appearance({ t, palette, theme, currency, choosePalette, toggleTheme, toggleCurrency }) {
      return h('details', { className: 'vq-appearance', onBlur: closeOutside, onKeyDown: closeOptions },
        h('summary', { title: t.appearance, 'aria-label': t.appearance + ' · ' + t.colors[palette] },
          h('span', { className: 'vq-swatch' }), t.colors[palette], h(IconChevron, { size: 14 })),
        h('div', { className: 'vq-picker' },
          h('div', { className: 'vq-palettes', role: 'group', 'aria-label': t.palette },
            PALETTES.map(value => h('button', {
              key: value, type: 'button', className: 'vq-palette', 'data-palette': value,
              'aria-pressed': palette === value, onClick: () => choosePalette(value),
            }, h('span', { 'aria-hidden': 'true' }), t.colors[value]))),
          h(Button, { variant: 'ghost', icon: theme === 'dark' ? IconSun : IconMoon,
            'aria-label': theme === 'dark' ? t.toLight : t.toDark,
            onClick: toggleTheme }, theme === 'dark' ? t.toLight : t.toDark),
          h(Button, { variant: 'ghost', onClick: toggleCurrency, 'aria-label': currency === 'cny' ? t.toUSD : t.toCNY },
            currency === 'cny' ? '¥  ' + t.toUSD : '$  ' + t.toCNY)))
    }


    function TaskRow(props) {
      const { t, item, nowLocal, curSymbol, currency, activity } = props
      const status = item?.status ?? 'active'
      const delivery = item?.delivery ?? null
      const receipt = item?.receipt ?? null
      const sessionId = sessionFor(item)
      const title = titleFor(item, props.labelOf)
      const workspace = workspaceFor(t, item)
      const reviewing = activity?.kind === 'review'
      const canFlip = canToggleTask(item)
      const editable = canFlip && activity?.reason !== 'overdue'
      const canRequeue = Boolean(item.canRequeue && item.updatedAt && !delivery && !item.lastDelivery &&
        !item.executionActive && (activity?.reason === 'verify' || activity?.reason === 'missing'))
      const requeuing = canRequeue && props.timingAction?.kind === 'requeue'
      const canAdvance = Boolean(editable && status === 'active' && item.canAdvance && item.updatedAt)
      const advancing = canAdvance && props.timingAction?.kind === 'advance'
      const plan = advancing && props.timingAction?.plan
      const overlap = props.workspaceGroup?.length > 1
      const expanded = props.expanded
      const confirming = props.confirming
      const paused = status === 'paused'
      const ended = status === 'ended'

      let when = ''
      if (ended) when = delivery?.deliveredAtLocal ? slotText(t, delivery.deliveredAtLocal, nowLocal) : t.neverDelivered
      else if (paused && !item.verifyBeforeResume) when = t.pausedNote
      else when = slotText(t, item?.scheduledAtLocal, nowLocal)

      let cost = ''
      if (ended) {
        const actual = hostNumber(receipt?.costUsd)
        cost = actual === null ? '' : `${curSymbol}${money(actual, currency)}`
      } else if (!reviewing && !paused && typeof props.estimatePerTask === 'number' && Number.isFinite(props.estimatePerTask)) {
        cost = t.estimateCost(money(props.estimatePerTask, currency), curSymbol)
      }

      const meta = []
      if (expanded) {
        if (item?.cwd || item.workspaceTitle || item.workspaceMissing) meta.push({
          key: 'cwd', icon: IconFolder, k: t.cwdLabel, mono: !item.workspaceTitle,
          v: item.workspaceMissing ? t.workspaceMissing : [item.workspaceTitle, item.cwd].filter(Boolean).join(' · '),
        })
        if (item?.agentPreset) meta.push({ key: 'preset', icon: IconLayers, k: t.presetLabel, v: item.agentPreset, mono: true })
        // The stored selection is a route key; the row says which model it is and
        // which supplier serves it instead of pasting the key.
        if (item?.model) meta.push({ key: 'model', icon: IconModel, k: t.modelLabel, v: modelText(t, item.model), mono: false })
        if (item?.reasoningEffort) meta.push({
          key: 'effort', icon: IconThought, k: t.effortLabel,
          v: effortName(t, item.reasoningEffort, props.modelOptions.find(entry => entry.value === item.model)),
        })
        if (item?.permission) meta.push({ key: 'permission', icon: IconShield, k: t.permissionLabel, v: permissionText(t, item.permission), mono: false })
        if (item?.scheduledAtLocal) meta.push({ key: 'scheduled', icon: IconClock, k: t.scheduledLabel, v: slotText(t, item.scheduledAtLocal, nowLocal), mono: true })
        if (ended) {
          if (receipt?.state) meta.push({ key: 'receipt', icon: IconTiers, k: t.colStatus, v: t.receipt[receipt.state] ?? t.receipt.unknown })
          if (delivery?.deliveredAtLocal) meta.push({ key: 'delivered', icon: IconClock, k: t.deliveredLabel, v: slotText(t, delivery.deliveredAtLocal, nowLocal), mono: true })
          if (sessionId) meta.push({ key: 'session', icon: IconExternal, k: t.sessionLabel, v: shortSessionId(sessionId), mono: true })
        }
        if (cost) meta.push({ key: 'cost', icon: IconBars, k: ended ? t.costLabel : t.estimateLabel, v: cost, mono: true, compact: !ended })
      }

      const actions = [
        canFlip ? h(LinkButton, {
          key: 'flip', disabled: props.busy,
          icon: paused ? IconPlay : IconPause,
          className: paused ? 'vq-resume' : 'vq-pause',
          'aria-label': paused ? t.resume : t.pause,
          onClick: paused ? props.onResume : props.onPause,
        }, paused ? t.resume : t.pause) : null,
        h(LinkButton, {
          key: 'cancel', tone: 'danger', icon: IconTrash,
          'aria-label': ended ? t.del : t.remove, 'aria-expanded': confirming,
          onClick: confirming ? props.onAskCancelBack : props.onAskCancel, disabled: props.busy,
        }, ended ? t.del : t.remove),
      ]

      const confirm = confirming ? h(ConfirmAction, {
          t, busy: props.busy, question: ended ? t.deleteQuestion(title) : t.removeQuestion(title),
          label: ended ? t.confirmDelete : t.confirmRemove,
          onCancel: props.onAskCancelBack, onConfirm: props.onConfirmCancel,
        }) : null
      const detail = expanded
          ? h('div', { className: 'vq-detail' },
            h('p', { className: 'vq-detail-prompt' }, item?.prompt ?? '—'),
            meta.length > 0
              ? h('div', { className: 'vq-meta-grid' }, meta.map(entry => h('div', { key: entry.key, className: entry.compact ? 'vq-meta-item vq-compact-cost' : 'vq-meta-item' },
                h('span', { className: 'vq-k' }, entry.icon ? h(entry.icon, { size: 14 }) : null, entry.k),
                h('span', { className: `vq-v${entry.mono ? ' vq-mono' : ''}` }, entry.v))))
              : null,
            overlap ? h(WorkspaceNotice, { t, group: props.workspaceGroup, ownId: item.id, labelOf: props.labelOf }) : null,
            activity?.reason && !(props.inspector && reviewing) ? h('p', {
              className: 'vq-receipt-note', 'data-review': activity.kind === 'review',
            }, h(IconInfo, { size: 14 }), t.receiptNote[activity.reason]) : null,
            !props.inspector && !canRequeue && ['verify', 'missing'].includes(activity?.reason)
              ? h('p', { className: 'vq-receipt-note' }, t.checkAtHost) : null,
            h('div', { className: 'vq-detail-actions' },
              sessionId && !(props.inspector && reviewing)
                ? h(Button, { variant: 'ghost', icon: IconExternal, onClick: () => props.onOpenSession(sessionId) }, t.openSession)
                : null,
              canAdvance
                ? h(Button, {
                  variant: 'ghost', icon: IconPlay, disabled: props.busy || props.stale,
                  'aria-expanded': Boolean(advancing),
                  onClick: advancing ? props.onDismiss : event => props.onTiming(event, 'advance'),
                }, t.advance) : null,
              canRequeue && !props.inspector
                ? h(Button, {
                  variant: 'ghost', icon: IconRepair, disabled: props.busy || props.stale,
                  'aria-expanded': Boolean(requeuing),
                  onClick: requeuing ? props.onDismiss : event => props.onTiming(event, 'requeue'),
                }, t.requeue) : null,
              editable
                ? h(Button, { variant: 'ghost', icon: IconEdit, disabled: props.busy, onClick: props.onEditText }, t.editText)
                : null,
              editable
                ? h(Button, { variant: 'ghost', icon: IconSliders, disabled: props.pendingChoices || props.busy, 'aria-expanded': props.retaskOpen ? 'true' : 'false', onClick: props.onRetask }, t.retask)
                : null,
              props.inspector ? null : h(Button, {
                icon: IconInfo, variant: 'ghost', 'aria-expanded': props.showDiagnostic,
                onClick: props.showDiagnostic ? props.onDismiss : props.onDiagnostic,
              }, t.diagnostic)),
            props.showDiagnostic ? h(DiagnosticPanel, {
              t, text: diagnosticText(item, activity, props.info, props.failure),
            }) : null,
            advancing && !plan ? h('p', { className: 'vq-receipt-note', role: 'status' }, t.advanceChecking) : null,
            (!props.inspector && requeuing) || plan ? h(ConfirmAction, {
              t, busy: props.busy || props.stale,
              question: plan ? advanceQuestion(t, plan, nowLocal, curSymbol, currency) : t.requeueQuestion,
              label: plan ? t.advanceAccept : t.requeueAccept, icon: plan ? IconPlay : IconRepair,
              onCancel: props.onDismiss, onConfirm: props.onConfirmTiming,
            }) : null,
            editable && props.retaskOpen
              ? h('div', { className: 'vq-retask' },
                h(IdentityFields, {
                  t, model: props.draftModel, permission: props.draftPermission,
                  hostModel: props.hostModel, hostEffort: props.hostEffort, busy: props.busy,
                  effort: props.draftEffort, onEffort: props.onDraftEffort,
                  modelOptions: props.modelOptions, permissionOptions: props.permissionOptions,
                  onModel: props.onDraftModel, onPermission: props.onDraftPermission,
                }),
                h('div', { className: 'vq-editor-actions' },
                  h(FieldHint, null, t.retaskHint),
                  h(Button, { variant: 'ghost', onClick: props.onCancelRetask }, t.retaskCancel),
                  h(Button, { variant: 'primary', icon: IconTick, onClick: props.onSaveRetask }, t.retaskSave)))
              : null)
          : null

      if (props.inspector) return h(Inspector, { row: props, detail, title, actions, canRequeue, requeuing, confirm })
      const primary = reviewing
        ? h(LinkButton, { className: 'vq-review-link', onClick: () => props.onInspect(item.id) }, t.seeReason)
        : actions[0] || (sessionId ? h(LinkButton, { onClick: () => props.onOpenSession(sessionId) }, t.openSession) : null)

      return h('div', {
        className: `vq-trow${expanded ? ' is-open' : ''}${props.isNew ? ' vq-new' : ''}`,
        'data-id': item?.id ?? '', 'data-review': reviewing,
      },
        h('button', {
          type: 'button', className: 'vq-task', 'aria-expanded': expanded,
          'aria-label': (expanded ? t.detailHide : t.detail) + ' · ' + title + (overlap ? ' · ' + t.overlapTag : ''),
          title, onClick: props.onToggle,
        }, h(IconChevron, { className: 'vq-chev' }),
        h('span', { className: 'vq-name-stack' },
          h('span', { className: 'vq-tname' }, title),
          workspace ? h('small', null, workspace) : null),
        overlap ? h('span', { className: 'vq-overlap-icon', title: t.overlapTag }, h(IconFolder, { size: 14 })) : null,
        h('span', { className: 'vq-tid' }, shortTaskId(item?.id) || '—')),
        h('div', { className: 'vq-cell vq-mono vq-k-time' }, reviewing && paused && item.scheduledAtLocal
          ? t.original + ' ' + compactTime(t, item.scheduledAtLocal, nowLocal) : when),
        h('div', { className: 'vq-cell vq-k-status' }, h(StatusTag, { t, status, activity: activity?.kind, reason: activity?.reason })),
        h('div', { className: 'vq-cell vq-mono vq-right vq-k-cost' }, cost || '—'),
        h('div', { className: 'vq-row-actions' }, primary,
          h('details', { className: 'vq-row-menu', onBlur: closeOutside, onKeyDown: closeOptions },
            h('summary', { 'aria-label': t.more + ' · ' + title, title: t.more }, '•••'),
            h('div', { className: 'vq-picker' },
              h(LinkButton, { onClick: props.onToggle }, expanded ? t.detailHide : t.detail),
              reviewing ? actions[0] : null, actions[1]))),
        confirm,
        detail,
      )
    }

    function onEscape(event, cancel) {
      if (event.key !== 'Escape' || isComposing(event) || event.defaultPrevented) return
      event.stopPropagation?.()
      cancel()
    }

    function ConfirmAction({ t, question, label, icon, busy, onCancel, onConfirm }) {
      const message = Array.isArray(question) ? question.join(' ') : question
      return h('div', {
        className: 'vq-editor vq-confirm' + (icon ? ' vq-timing' : ''), role: 'group', 'aria-label': message,
        onKeyDown: event => { if (!busy) onEscape(event, onCancel) },
      },
        h('div', { className: 'vq-editor-title' },
          h('span', { className: 'vq-glyph' }, h(icon || IconTrash, { size: 17 })),
          Array.isArray(question)
            ? h('div', null, h('strong', null, question[0]), h('small', null, question[1]), h('small', null, question[2]))
            : h('span', null, message)),
        h('div', { className: 'vq-editor-actions' },
          h(Button, { autoFocus: true, variant: 'ghost', onClick: onCancel, disabled: busy }, t.cancel),
          h(Button, { variant: icon ? 'primary' : 'danger', onClick: onConfirm, disabled: busy }, label)))
    }

    function validPreviewCount(value) {
      const count = Number(value)
      return Number.isInteger(count) && count >= 1 && count <= 50
    }

    function SlotPreview(props) {
      const { t, busy, previewCount, previewResult: result } = props
      const valid = validPreviewCount(previewCount)
      const limit = result?.maxTasksPerBatch ?? props.maxTasks
      const batches = valid && limit > 0 ? result?.requiredBatches ?? Math.ceil(Number(previewCount) / limit) : 1
      const panel = useRef(null)
      useEffect(() => {
        // An extra line can extend beyond the viewport in a narrow sidebar.
        if ((result || !valid) && panel.current?.matches(':focus-within')) {
          panel.current.scrollIntoView({ block: 'nearest' })
        }
      }, [result, valid])
      return h('section', {
        ref: panel,
        className: 'vq-editor vq-preview', 'aria-label': t.preview,
        onKeyDown: event => onEscape(event, props.onDismiss),
      },
        h('div', { className: 'vq-editor-title' },
          h('span', { className: 'vq-glyph' }, h(IconClock, { size: 18 })),
          h('div', null, h('label', { htmlFor: 'vq-preview-count' }, t.previewTitle),
            h('small', { id: 'vq-preview-hint' }, t.previewHint,
              limit > 0 ? h('span', { className: 'vq-batch-limit', 'data-split': String(batches > 1) },
                ' · ', batches > 1 ? t.previewSplit(limit, batches) : t.previewBatch(limit)) : null))),
        h('div', { className: 'vq-preview-controls' },
          h('input', {
            id: 'vq-preview-count', className: 'vq-input', type: 'number', min: 1, max: 50, step: 1,
            autoFocus: true, readOnly: busy, value: previewCount,
            'aria-invalid': !valid, 'aria-describedby': valid ? 'vq-preview-hint' : 'vq-preview-error',
            onChange: event => props.onPreviewCount(event.target.value),
          }),
          h(Button, {
            variant: 'primary', onClick: props.onPreview, disabled: !valid, 'aria-disabled': busy || !valid,
          }, props.previewing ? t.working : t.previewRun)),
        !valid ? h('small', { id: 'vq-preview-error', role: 'alert' }, t.previewInvalid) : null,
        valid && result ? h('div', { className: 'vq-inline-result', role: result.error ? 'alert' : 'status' },
          h(result.error ? IconInfo : IconClock, { size: 15 }),
          h('span', { className: result.shortfall ? 'vq-warning' : undefined }, result.error || (result.shortfall
            ? t.previewShortfall(result.total, result.shortfall) : t.previewSlots(result.total))),
          result.error ? null : h('strong', null, result.time)) : null)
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
        h('h3', null, body.title),
        h('p', null, body.text),
        body.cta ? h(Button, { variant: 'primary', onClick: props.onAdd }, body.cta) : null)
    }

    function QueueTable(props) {
      const { t, items, counts, tab, endedOpen } = props
      const { live, ended } = props
      const states = new Map()
      const totals = { review: 0, running: 0, pending: 0, done: 0 }
      for (const item of items) {
        const state = taskActivity(item, props.pendingCosts, props.hostNow)
        if (!state) continue
        states.set(item.id, state)
        if (state.kind !== 'loading') totals[state.kind]++
      }
      const done = ended.filter(item => states.get(item.id)?.kind === 'done')
      const visible = live.concat(ended.filter(item => states.get(item.id)?.kind !== 'done'))
        .sort((a, b) => Number(states.get(b.id)?.kind === 'review') - Number(states.get(a.id)?.kind === 'review'))
      const filters = Object.entries(totals).filter(([, n]) => n > 0)
      const filter = totals[props.activityFilter] ? props.activityFilter : ''
      const shown = filter ? items.filter(item => states.get(item.id)?.kind === filter)
        : tab === 'ended' ? ended : tab === 'live' ? live : visible
      const emptyKind = tab === 'ended' ? 'ended' : tab === 'live' ? 'live' : 'all'
      const showEmpty = tab === 'ended' ? ended.length === 0 : tab === 'live' ? live.length === 0 : items.length === 0
      const tabs = [
        { key: 'all', label: t.tabAll, count: counts.all },
        { key: 'live', label: t.tabLive, count: counts.live },
        { key: 'ended', label: t.tabEnded, count: counts.ended },
      ]

      const rowFor = (item, inspector = false) => h(TaskRow, {
        inspector, onInspect: props.onInspect,
        key: item.id,
        t,
        item,
        nowLocal: props.nowLocal,
        labelOf: props.labelOf,
        estimatePerTask: props.estimatePerTask,
        curSymbol: props.curSymbol,
        currency: props.currency,
        activity: states.get(item.id),
        workspaceGroup: props.folderGroups.byId.get(item.id),
        isNew: props.newIds.has(item.id),
        pendingChoices: props.pendingChoices,
        expanded: props.expandedId === item.id,
        confirming: Boolean(props.confirmingId) && props.confirmingId === item.id,
        retaskOpen: props.retaskId === item.id,
        stale: props.stale,
        timingAction: props.timingAction?.id === item.id ? props.timingAction : null,
        onTiming: (event, kind) => props.onTiming(event, kind, item),
        onConfirmTiming: props.onConfirmTiming,
        onDismiss: props.onDismiss,
        draftModel: props.draftModel, hostModel: props.hostModel, hostEffort: props.hostEffort,
        draftEffort: props.draftEffort, onDraftEffort: props.onDraftEffort,
        draftPermission: props.draftPermission,
        modelOptions: props.modelOptions,
        permissionOptions: props.permissionOptions,
        info: props.info,
        failure: props.lastIssue?.id === item.id ? props.lastIssue.code : null,
        showDiagnostic: props.diagnosticId === item.id,
        onDiagnostic: event => props.onDiagnostic(event, item.id),
        onToggle: () => props.onToggleDetail(item.id),
        onPause: () => props.onFlip(item.id, 'pause'),
        onResume: () => props.onFlip(item.id, 'resume'),
        busy: props.busy,
        onAskCancel: event => props.onAskCancel(item.id, event),
        onAskCancelBack: props.onAskCancelBack,
        onConfirmCancel: () => props.onCancel(item.id),
        onOpenSession: props.onOpenSession,
        onEditText: event => props.onEditText(item, event),
        onRetask: () => props.onRetask(item.id),
        onDraftModel: props.onDraftModel,
        onDraftPermission: props.onDraftPermission,
        onSaveRetask: () => props.onSaveRetask(item.id),
        onCancelRetask: props.onCancelRetask,
      })

      const viewBar = h(ViewBar, { t, view: props.view, counts, review: totals.review,
        onView: props.onView, onList: props.onList, onPreview: () => props.onInspect('') })
      if (props.view === 'timeline') {
        const selected = visible.find(item => item.id === props.expandedId)
        const seats = trialSeats(props)
        return h('section', { className: 'vq-layout' },
          viewBar,
          h(Timeline, { ...props, visible, states, seats }),
          h('aside', { className: 'vq-inspector', id: 'vq-inspector', ref: props.inspectorRef },
            selected ? rowFor(selected, true) : h(TrialPanel, { ...props, seats })))
      }

      return h('section', { className: 'vq-card vq-queue', 'aria-labelledby': 'vq-queue-title' },
        viewBar,
        h('div', { className: 'vq-queue-head' },
          h('h2', { id: 'vq-queue-title', className: 'vq-queue-title' }, t.queue),
          h('div', { className: 'vq-tabs', role: 'tablist', style: { '--vq-tab': tabs.findIndex(entry => entry.key === tab) } },
            tabs.map(entry => h('button', {
              key: entry.key,
              type: 'button',
              role: 'tab',
              className: 'vq-tab',
              'aria-selected': tab === entry.key ? 'true' : 'false',
              onClick: () => props.onTab(entry.key),
            }, entry.label, h('span', { className: 'vq-c' }, String(entry.count))))),
        filters.length ? h('div', {
          className: 'vq-activity', role: 'group', 'aria-label': t.activityLabel, 'aria-live': 'polite',
        },
          filters.map(([kind, n]) => h('button', {
            type: 'button', key: kind, className: 'vq-state', 'data-state': kind,
            'aria-pressed': filter === kind ? 'true' : 'false',
            title: kind === 'review' ? t.reviewHint : undefined,
            onClick: () => props.onFilter(filter === kind ? '' : kind),
          }, kind === 'review' ? h(IconWarning, { size: 17 }) : h('span', { className: 'vq-dot', 'aria-hidden': 'true' }), t.activity[kind], h('strong', null, String(n)))),
          filter ? h(LinkButton, { icon: IconClose, onClick: () => props.onFilter('') }, t.activityClear) : null) : null),
        filter === 'review' ? h('p', { className: 'vq-receipt-note', 'data-review': true },
          h(IconInfo, { size: 14 }), t.reviewHint) : null,
        h('div', { className: 'vq-table', role: 'table' },
          h('div', { className: 'vq-trow vq-thead', role: 'row' },
            h('span', { role: 'columnheader' }, t.colTask),
            h('span', { role: 'columnheader' }, t.colTime),
            h('span', { role: 'columnheader' }, t.colStatus),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colCost),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colActions)),
          showEmpty
            ? h(EmptyState, { t, kind: emptyKind, onAdd: props.onAdd })
            : h('div', { className: 'vq-tbody', role: 'rowgroup' }, shown.map(item => rowFor(item)))),
        h('div', { className: 'vq-queue-foot' },
          !filter && tab === 'all' && done.length > 0 ?
            h('button', {
              type: 'button',
              className: 'vq-group-head',
              'aria-expanded': endedOpen ? 'true' : 'false',
              'aria-controls': 'vq-ended-rows',
              onClick: props.onToggleEnded,
            },
              h(IconChevron, { size: 13, className: 'vq-chev' }),
              h('span', null, t.doneGroup(done.length)),
              h('span', { className: 'vq-spacer' }),
              h('span', { className: 'vq-more' }, endedOpen ? t.collapse : t.expand)) : null,
          h('details', { className: 'vq-manage' },
            h('summary', null, t.manage, h(IconChevron, { size: 15 })),
            h('div', { className: 'vq-foot-tools' },
              h(LinkButton, { icon: IconRepair, title: t.repairHint, onClick: props.onRepair, disabled: props.busy }, t.repair),
              h(LinkButton, {
                icon: IconClock, onClick: props.onTogglePreview, 'aria-expanded': props.previewOpen,
              }, t.preview),
              h(LinkButton, {
                icon: IconEraser, tone: 'danger', onClick: props.clearing ? props.onDismiss : props.onAskClear,
                disabled: props.busy || counts.live === 0, 'aria-expanded': props.clearing,
              }, t.clear)))),
        !filter && tab === 'all' && done.length > 0 && endedOpen
          ? h('div', { className: 'vq-tbody', id: 'vq-ended-rows', role: 'rowgroup' }, done.map(item => rowFor(item)))
          : null,
        props.previewOpen ? h(SlotPreview, props) : null,
        props.clearing && counts.live ? h(ConfirmAction, {
          t, busy: props.busy, label: t.confirmClear, question: t.clearQuestion(counts.live),
          onCancel: props.onDismiss, onConfirm: props.onConfirmClear,
        }) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* §4.5 add-task dialog                                                */
    /* ------------------------------------------------------------------ */

    function isComposing(event) {
      return event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229
    }

    function TaskDialog(props) {
      const { t, editing } = props
      const titleLimit = editing?.titleLimit ?? 80
      const dialog = useRef(null)
      useEffect(() => {
        if (props.open && props.promptInvalid) dialog.current?.querySelector('#vq-task-prompt')?.focus()
      }, [props.open, props.promptInvalid])
      useEffect(() => {
        if (props.cwdInvalid) dialog.current?.querySelector('#vq-ws-path')?.focus()
      }, [props.cwdInvalid])
      // Reveal an explicitly expanded section. Reopening a draft keeps the
      // initial focus on the prompt even if the identity picker is still open.
      useEffect(() => {
        if (props.pinOpen) {
          dialog.current?.querySelector('.vq-pin-fields')?.scrollIntoView({ block: 'nearest' })
        }
      }, [props.pinOpen])
      useEffect(() => {
        if (props.workspaceFormOpen) {
          const form = dialog.current?.querySelector('.vq-ws-new')
          form?.querySelector('input')?.focus({ preventScroll: true })
          form?.scrollIntoView({ block: 'nearest' })
        } else {
          dialog.current?.querySelector('.vq-ws-title button')?.focus()
        }
      }, [props.workspaceFormOpen])
      if (!props.open) return null
      const workspaces = Array.isArray(props.workspaces) ? props.workspaces : []
      const defaultPath = props.defaults?.cwd || props.defaultDirectory
      const workspaceOptions = [{
        value: '', name: props.defaults?.cwd ? t.configuredFolder : t.workspaceFollowHost, detail: defaultPath,
      }]
      let selected = ''
      let selectedWorkspace
      const titles = new Map()
      for (const entry of workspaces) {
        const key = JSON.stringify([entry?.title, entry?.path])
        titles.set(key, (titles.get(key) || 0) + 1)
      }
      for (const entry of workspaces) {
        const path = typeof entry?.path === 'string' ? entry.path : ''
        if (!path) continue
        const modern = entry.id && Array.isArray(entry.directories)
        const value = modern ? 'workspace:' + entry.id : path
        const title = typeof entry.title === 'string' && entry.title ? entry.title : path
        const duplicate = titles.get(JSON.stringify([entry.title, path])) > 1
        const name = duplicate && entry.id ? title + ' · ' + entry.id.slice(-8) : title
        const detail = modern && entry.directories.length > 1 ? entry.directories.join(' · ') : path
        workspaceOptions.push({ value, name, detail, entry })
        if (path === props.cwd && (!props.workspaceId || entry.id === props.workspaceId)) {
          selected = value
          selectedWorkspace = entry
        }
      }
      // If the registry changes while a draft is open, leave the old
      // selection visible without transferring it to another project.
      if (props.cwd && !selected) {
        selected = 'unavailable:' + (props.workspaceId || props.cwd)
        workspaceOptions.push({ value: selected, name: t.workspaceUnavailable, detail: props.cwd })
      }
      const roots = selectedWorkspace?.directories
      const cwdHint = roots?.length > 1 ? t.workspaceRoots(props.cwd, roots.length)
        : props.cwd ? t.workspacePathLine(props.cwd) : defaultPath
      const workspaceNote = props.cwd || defaultPath ? ''
        : workspaceOptions.length === 1 ? t.workspaceEmptyHint : t.panelInheritHint
      const configuredPin = props.defaults?.model || props.defaults?.permission
      const modelRef = props.model || props.defaults?.model
      const permissionRef = props.permission || props.defaults?.permission
      const model = props.modelOptions.find(option => option?.value === modelRef)
      const permission = props.permissionOptions.find(option => option?.value === permissionRef)
      const modelLabel = model?.name && model.provider
        ? model.name + ' · ' + providerTitle(t, model.provider, model.providerName)
        : modelText(t, modelRef)
      const selection = [
        modelLabel,
        props.effort ? t.effortSummary(effortName(t, props.effort, model)) : '',
        permissionText(t, permissionRef, permission?.name),
      ].filter(Boolean).join(' · ') || t.followHost
      const onKeyDown = event => {
        if (isComposing(event) || event.defaultPrevented) return
        if (event.key === 'Escape') {
          // Customizable native selects dispatch keydown from their options.
          // Let the browser dismiss the picker before dismissing the dialog.
          if (event.target?.closest?.('option, optgroup') ||
              (typeof CSS !== 'undefined' && CSS.supports?.('selector(select:open)') &&
                event.currentTarget?.querySelector('select:open'))) return
          event.stopPropagation?.()
          props.onClose()
        }
        if (event.key !== 'Tab') return
        const controls = event.currentTarget.querySelectorAll('button:enabled,input:enabled,textarea:enabled,select:enabled')
        const first = controls[0]
        const last = controls[controls.length - 1]
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault()
          const next = event.shiftKey ? last : first
          next?.focus()
        }
      }
      return h('div', {
        className: 'vq-overlay',
        onMouseDown: event => {
          if (event.target === event.currentTarget) props.onClose()
        },
        onKeyDown,
      },
        h('div', {
          ref: dialog, onChange: props.onEdit,
          className: 'vq-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'vq-dialog-title',
          'aria-describedby': 'vq-dialog-sub',
        },
          h('header', { className: 'vq-dialog-head' },
            h(props.backdrop, { id: 'vq-dialog-tide' }),
            h('h2', { id: 'vq-dialog-title' }, h(editing ? IconEdit : IconQueue, { size: 21 }), editing ? t.editText : t.dialogTitle),
            h('p', { id: 'vq-dialog-sub' }, editing ? t.editHint : props.queueFull ? t.errors.queue_full
              : !props.nextSlotText ? t.nextSlotLineNone
                : props.info?.hoursOrigin ? h(TaskPricing, { t, info: props.info, holiday: props.holiday }) : t.dialogSub),
            h('dl', { className: 'vq-plan' },
              h('div', null, h('dt', null, t.plannedStart), h('dd', null, props.nextSlotText || '—')),
              editing
                ? h('div', null, h('dt', null, t.colStatus), h('dd', null, editing.status === 'paused' ? t.keepPaused : t.editOnly))
                : h('div', null, h('dt', null, t.taskEstimate), h('dd', null, props.estimatePerTask || '—'))),
            h('button', {
              type: 'button',
              className: 'vq-dialog-close',
              'aria-label': t.close,
              onClick: props.onClose,
            }, h(IconClose, { size: 15 }))),
          h('div', { className: 'vq-dialog-body' },
            h('div', { className: 'vq-composer' },
              h(Field, {
                label: h('span', { className: 'vq-editor-label' }, t.nameLabel,
                  h('small', { 'aria-hidden': 'true' }, props.title.length + ' / ' + titleLimit)),
              },
                h('input', {
                  className: 'vq-input',
                  id: 'vq-task-name', readOnly: Boolean(editing && props.busy),
                  value: props.title,
                  placeholder: t.namePlaceholder,
                  maxLength: titleLimit,
                  onInput: event => props.onTitle(event.target.value),
                  onChange: event => props.onTitle(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && !isComposing(event)) {
                      event.preventDefault?.()
                      props.onSubmit()
                    }
                  },
                })),
              h(Field, {
                label: h('span', { className: 'vq-editor-label' }, t.promptLabel,
                  h('small', { 'aria-hidden': 'true' }, 'Ctrl / ⌘ + Enter')),
                invalid: props.promptInvalid, error: t.promptRequired,
              },
                h('textarea', {
                  className: 'vq-textarea',
                  id: 'vq-task-prompt', readOnly: Boolean(editing && props.busy),
                  value: props.prompt,
                  placeholder: t.promptPlaceholder,
                  autoFocus: true,
                  'aria-required': 'true',
                  'aria-invalid': props.promptInvalid ? 'true' : undefined,
                  onInput: event => props.onPrompt(event.target.value),
                  onChange: event => props.onPrompt(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && !isComposing(event) && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault?.()
                      props.onSubmit()
                    }
                  },
                }))),
            editing ? null : h('div', { className: 'vq-workspace' },
              h('div', { className: 'vq-ws-title' },
                h('span', null, t.cwdLabel),
                props.workspaceFormOpen ? null : h(LinkButton, {
                  icon: IconPlus, onClick: props.onOpenWorkspaceForm,
                }, t.workspaceNew)),
              h(Select, {
                kind: 'workspace', label: t.cwdLabel, value: selected, options: workspaceOptions,
                hint: cwdHint, onChange: value => {
                  const entry = workspaceOptions.find(option => option.value === value)?.entry
                  if (entry || !value) props.onCwd(entry?.path || '', entry?.id || '')
                },
              }),
              workspaceNote && !props.workspaceFormOpen ? h(FieldHint, null, workspaceNote) : null,
              !props.workspaceFormOpen ? h(WorkspaceNotice, {
                t, group: props.folderGroups.forSelection(props.cwd || defaultPath, selectedWorkspace?.id), labelOf: props.labelOf,
              }) : null,
              props.workspaceFormOpen
                ? h('div', { className: 'vq-ws-new', role: 'group', 'aria-label': t.workspaceNew },
                  h('div', { className: 'vq-ws-heading' }, h(IconFolder, { size: 16 }), t.workspaceNew),
                  h('div', { className: 'vq-ws-inputs' },
                    h('div', { className: 'vq-field' },
                      h('label', { className: 'vq-label', htmlFor: 'vq-ws-path' }, t.workspacePathLabel),
                      h('div', { className: 'vq-ws-row' },
                        h('input', {
                          className: 'vq-input', id: 'vq-ws-path',
                          value: props.newWorkspacePath,
                          placeholder: t.workspacePathPlaceholder,
                          spellCheck: false,
                          'aria-label': t.workspacePathLabel,
                          'aria-invalid': props.cwdInvalid ? 'true' : undefined,
                          'aria-describedby': props.cwdInvalid ? 'vq-ws-error' : undefined,
                          onInput: event => props.onNewWorkspacePath(event.target.value),
                          onChange: event => props.onNewWorkspacePath(event.target.value),
                        }),
                        props.canPickDirectory
                          ? h(Button, { variant: 'ghost', onClick: props.onPickDirectory, disabled: props.busy }, t.workspaceBrowse)
                          : null),
                      props.cwdInvalid ? h('span', { className: 'vq-err', id: 'vq-ws-error', role: 'alert' }, t.workspaceRequired) : null),
                    h(Field, { label: t.workspaceNameLabel },
                      h('input', {
                        className: 'vq-input',
                        value: props.newWorkspaceName,
                        placeholder: t.workspaceNamePlaceholder,
                        spellCheck: false,
                        'aria-label': t.workspaceNameLabel,
                        onInput: event => props.onNewWorkspaceName(event.target.value),
                        onChange: event => props.onNewWorkspaceName(event.target.value),
                      }))),
                  h('div', { className: 'vq-editor-actions' },
                    h(FieldHint, null, t.workspaceNewHint),
                    h(Button, { variant: 'ghost', onClick: props.onCancelWorkspace, disabled: props.busy }, t.workspaceCancel),
                    h(Button, { variant: 'primary', icon: IconTick, onClick: props.onCreateWorkspace, disabled: props.busy }, t.workspaceCreate)))
                : null),
            editing ? null : h('div', { className: 'vq-pin' },
              h('button', {
                type: 'button', className: 'vq-pin-toggle',
                disabled: props.pendingChoices,
                'aria-expanded': props.pinOpen ? 'true' : 'false',
                onClick: props.onTogglePin,
              },
                h('span', { className: 'vq-glyph' }, h(IconLayers, { size: 18 })),
                h('span', { className: 'vq-pin-title' }, t.pinToggle, h('small', null, t.pinOptional)),
                h('span', { className: 'vq-selection', title: selection }, props.pendingChoices && !configuredPin ? t.readingChoices : selection),
                h(IconChevron, { className: 'vq-choice-chevron', size: 15 })),
              props.pinOpen
                ? h('div', { className: 'vq-pin-fields' },
                  h(IdentityFields, {
                    t, defaults: props.defaults, model: props.model, permission: props.permission,
                    effort: props.effort, hostModel: props.hostModel, hostEffort: props.hostEffort, busy: props.busy,
                    onEffort: props.onEffort, onSaveDefault: props.onSaveDefault,
                    hasSavedDefault: props.hasSavedDefault, localOnly: props.localOnly,
                    modelOptions: props.modelOptions, permissionOptions: props.permissionOptions,
                    onModel: props.onModel, onPermission: props.onPermission,
                  }),
                  h(FieldHint, null, configuredPin ? t.configuredPinHint : t.pinHint))
                : null)),
          props.feedback ? h('div', {
            className: 'vq-form-feedback', 'data-tone': props.feedback.tone,
            role: props.feedback.tone === 'error' ? 'alert' : 'status',
          }, h(props.feedback.tone === 'error' ? IconInfo : IconTick, { size: 16 }), h('span', null, props.feedback.text)) : null,
          h('div', { className: 'vq-dialog-foot' },
            h('span', { className: 'vq-left' }, props.roomText),
            h('span', { className: 'vq-right' },
              h(Button, { variant: 'ghost', onClick: props.onClose }, t.cancel),
              h(Button, { variant: 'primary', onClick: props.onSubmit, disabled: props.locked, 'aria-disabled': props.busy || props.locked },
                editing ? t.editSave : t.submit, h(editing ? IconTick : IconArrow, { size: 16 }))))),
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

    function readView() {
      try {
        return window.localStorage?.getItem(VIEW_KEY) === 'list' ? 'list' : 'timeline'
      } catch {
        return 'timeline'
      }
    }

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

    function readLocalModel() {
      try {
        const saved = JSON.parse(window.localStorage?.getItem(MODEL_DEFAULT_KEY) || 'null')
        if (typeof saved?.model === 'string' && saved.model.includes('/') && typeof saved.reasoningEffort === 'string') {
          return { model: saved.model, reasoningEffort: saved.reasoningEffort }
        }
      } catch {
        // Unavailable local preferences cannot prevent opening the panel.
      }
      return null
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
      const now = Date.parse(snapshot?.window?.nowUtc)
      if (items.some(item => {
        if (!item) return false
        if (item.status === 'active' || item.executionActive) return true
        const activity = taskActivity(item, snapshot.pendingCosts, now)
        if (['pending', 'running', 'loading'].includes(activity?.kind)) return true
        // Recently delivered sessions can lag the schedule projection.
        return activity?.reason === 'unknown' &&
          now - Date.parse(item.delivery?.deliveredAt || item.lastDelivery?.deliveredAt) < 300_000
      })) return POLL_BUSY_MS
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
        viewBox: '0 0 96 96', width: size, height: size,
        fill: 'currentColor', stroke: 'none', 'aria-hidden': 'true', focusable: 'false',
      },
        h('path', { d: VALLEY_MARK.ridge }),
        h('path', { d: VALLEY_MARK.tide }),
        h('path', { d: VALLEY_MARK.ripple }),
        h('path', { d: VALLEY_MARK.moon }),
        size >= 20 && h('path', { d: VALLEY_MARK.star }))
    }

    function ValleyQueuePage(props) {
      const ctx = props?.ctx
      const t = copyFor(ctx)
      const [payload, setPayload] = useState(null)
      const [error, setError] = useState('')
      const [fetchError, setFetchError] = useState('')
      const [notice, setNotice] = useState(null)
      const [formError, setFormError] = useState('')
      const [checkCreation, setCheckCreation] = useState(false)
      const submitting = useRef(false)
      const showToast = (text, tone = 'ok') => setNotice({ text, tone })
      const [busy, setBusy] = useState('')
      const [spinning, setSpinning] = useState(false)
      const [nowMs, setNowMs] = useState(() => Date.now())
      const [syncedMs, setSyncedMs] = useState(() => Date.now())
      const [newIds, setNewIds] = useState(() => new Set())
      // Bumped once the model catalog answers: a Host that sends route ids only
      // would otherwise keep the generated key on screen until the next poll.
      const [catalogPaint, setCatalogPaint] = useState(0)

      const [theme, setTheme] = useState(readTheme)
      const [palette, setPalette] = useState(readPalette)
      const [currency, setCurrency] = useState(() => readCurrency(ctx))
      const [formOpen, setFormOpen] = useState(false)
      const [textDraft, setTextDraft] = useState(null)
      const formTrigger = useRef(null)
      const formPricing = useRef(null)
      const identityVersion = useRef(undefined)
      useEffect(() => {
        if (!formOpen && formTrigger.current) {
          formTrigger.current.focus({ preventScroll: true })
          formTrigger.current = null
        }
      }, [formOpen])
      const [title, setTitle] = useState('')
      const [prompt, setPrompt] = useState('')
      const [model, setModel] = useState('')
      const [effort, setEffort] = useState(null)
      const [localModel, setLocalModel] = useState(readLocalModel)
      const savingModel = useRef(false)
      const [permission, setPermission] = useState('')
      const [cwd, setCwd] = useState('')
      const [workspaceId, setWorkspaceId] = useState('')
      const [cwdInvalid, setCwdInvalid] = useState(false)
      const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false)
      const [newWorkspacePath, setNewWorkspacePath] = useState('')
      const [newWorkspaceName, setNewWorkspaceName] = useState('')
      const [pinOpen, setPinOpen] = useState(false)
      const [promptInvalid, setPromptInvalid] = useState(false)

      const [view, setView] = useState(readView)
      const [tab, setTab] = useState('all')
      const [activityFilter, setActivityFilter] = useState('')
      const [endedOpen, setEndedOpen] = useState(false)
      const [expandedId, setExpandedId] = useState('')
      const [queueAction, setQueueAction] = useState(null)
      const [lastIssue, setLastIssue] = useState(null)
      const recordIssue = (id, code) => {
        setLastIssue(previous => code
          ? { id, code: REPORT_CODES.has(code) ? code : 'request_failed' }
          : previous?.id === id ? null : previous)
      }
      const [retaskId, setRetaskId] = useState('')
      const [draftModel, setDraftModel] = useState('')
      const [draftEffort, setDraftEffort] = useState('')
      const [draftPermission, setDraftPermission] = useState('')
      const [previewCount, setPreviewCount] = useState('1')
      const [previewResult, setPreviewResult] = useState(null)
      const actionTrigger = useRef(null)
      // A row confirmation, a bulk confirmation and the list editor are mutually exclusive.
      const timingPending = useRef(false)
      const openAction = (event, kind, id, details) => {
        actionTrigger.current = event?.currentTarget
        setQueueAction({ kind, id, ...details })
      }
      const dismissAction = () => {
        setQueueAction(null)
        actionTrigger.current?.focus({ preventScroll: true })
        actionTrigger.current = null
      }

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
        let next = seconds !== null && seconds > 0 ? seconds * 1000 : Infinity
        const now = Date.parse(hostWindow?.nowUtc)
        for (const item of snapshot?.queue?.items ?? []) {
          if (item?.status !== 'active' || item.lastDelivery || item.delivery) continue
          const delay = Date.parse(item.scheduledAt) - now
          if (delay > 0) next = Math.min(next, delay)
        }
        dueRef.current = { at: Number.isFinite(next) ? anchor + next : 0, fired: false }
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
        let published = false
        const publish = next => {
          if (seq !== seqRef.current) return false
          if (!next?.window || !Array.isArray(next?.queue?.items) || next.ok === false) {
            throw new Error(t.requestFailed)
          }
          const previous = payloadRef.current
          payloadRef.current = next
          setPayload(next)
          setExpandedId(id => id && next.queue.items.some(item => item.id === id) ? id : '')
          if (previous && !next.pendingCosts) {
            setPreviewResult(last => {
              if (!last || last.key !== previewKey(next)) return null
              const seat = last.slots?.[0]
              const first = parseLocal(seat?.atLocal)
              const now = parseLocal(next.window.nowLocal)
              const expired = seat?.at && next.window.nowUtc
                ? Date.parse(seat.at) <= Date.parse(next.window.nowUtc)
                : first && now && clockMs(first) <= clockMs(now)
              return expired ? null : last
            })
          }
          if (!next.pendingCosts) {
            const now = Date.parse(next.window.nowUtc)
            setActivityFilter(value => value && next.queue.items.some(item =>
              taskActivity(item, false, now)?.kind === value) ? value : '')
          }
          // Optional data belongs to the first clock sample. A slow ledger
          // must not restart the countdown or re-open a previous confirmation.
          // The first streamed frame may have no receipts yet. Set the
          // next read from the final session state, even for an ended schedule.
          pollDueRef.current = Math.max(Date.now() + 500, startedAt + pollDelay(next))
          if (published) return true
          published = true
          const added = new Set()
          if (previous) {
            const before = new Set(previous.queue.items.map(item => item.id))
            for (const item of next.queue.items) if (item.id && !before.has(item.id)) added.add(item.id)
          }
          const anchor = startedAt + Math.round((Date.now() - startedAt) / 2)
          // Don't revive an old confirmation after its target leaves the queue.
          setQueueAction(action => {
            if (action?.kind === 'clear' && !next.queue.items.some(item => item?.status !== 'ended')) return null
            if (action?.kind === 'remove' && !next.queue.items.some(item => item?.id === action.id)) return null
            if (action?.expectedUpdatedAt && !next.queue.items.some(item =>
              item.id === action.id && item.updatedAt === action.expectedUpdatedAt &&
              item.status === action.status && item.scheduledAt === action.scheduledAt &&
              !item.lastDelivery && !item.executionActive && !item.delivery &&
              (action.kind === 'advance' ? item.canAdvance : item.canRequeue))) return null
            return action
          })
          setSyncedMs(anchor)
          setNowMs(anchor)
          setNewIds(added)
          setFetchError('')
          setError('')
          armDue(next, anchor)
          return true
        }
        const read = (async () => {
          try {
            const next = await requestJson('/state', {
              timeoutMs: STATE_TIMEOUT_MS, cache: 'no-store',
              ...(manual ? { headers: { 'x-valley-refresh': '1' } } : {}),
              onPartial: payloadRef.current ? null : publish,
            })
            return publish(next)
          } catch (failure) {
            if (seq !== seqRef.current) return false
            if (payloadRef.current?.pendingCosts || payloadRef.current?.pendingChoices) {
              const stale = payloadRef.current
              payloadRef.current = {
                ...stale, pendingCosts: false, pendingChoices: false,
                queue: { ...stale.queue, costsUnavailable: stale.pendingCosts },
              }
              setPayload(payloadRef.current)
            }
            // A network failure carries the browser's own English message and no
            // code, so the generic wording is the honest thing to show.
            setFetchError(failureText(t, failure))
            setQueueAction(action => action?.expectedUpdatedAt ? null : action)
            setPreviewResult(null)
            setNotice(current => current?.text === t.refreshed ? null : current)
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
        return () => {
          seqRef.current += 1
          inFlight.current = null
        }
      }, [refresh])

      useEffect(() => {
        const timer = setInterval(() => {
          if (document.visibilityState === 'hidden') return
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
        // A return from the background may emit visibility, focus and
        // pageshow in quick succession. One fresh read covers all three.
        let lastWake = -Infinity
        const wake = event => {
          if (document.visibilityState === 'hidden' || (event?.type === 'pageshow' && !event.persisted)) return
          const now = Date.now()
          if (now >= lastWake && now - lastWake < 400) return
          lastWake = now
          refresh({ manual: true })
        }
        // Neither listener is assumed: the test harness runs this page against a
        // document stub that has no events at all.
        document.addEventListener?.('visibilitychange', wake)
        window.addEventListener?.('focus', wake)
        window.addEventListener?.('pageshow', wake)
        return () => {
          document.removeEventListener?.('visibilitychange', wake)
          window.removeEventListener?.('focus', wake)
          window.removeEventListener?.('pageshow', wake)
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

      const openForm = (event, item) => {
        if (submitting.current) return
        setCheckCreation(false)
        formPricing.current = info?.pricingKey
        setTextDraft(item ? {
          id: item.id, title: item.editTitle ?? labelOf(item.title), prompt: item.prompt ?? '',
          originalTitle: item.editTitle ?? labelOf(item.title), updatedAt: item.updatedAt ?? null,
          originalPrompt: item.prompt ?? '', titleLimit: item.titleLimit,
          status: item.status, scheduledAtLocal: item.scheduledAtLocal,
        } : null)
        setRetaskId('')
        formTrigger.current = event?.currentTarget
        setQueueAction(null)
        setFormError('')
        setNotice(null)
        setFormOpen(true)
        setPromptInvalid(false)
      }

      const saveText = async () => {
        if (busy || editChanged || !textDraft) return
        const { id, prompt, title, originalTitle, originalPrompt, updatedAt } = textDraft
        if (!prompt.trim()) {
          setPromptInvalid(true)
          return
        }
        if (title === originalTitle && prompt === originalPrompt) {
          closeDialog()
          showToast(t.retaskSame)
          return
        }
        setBusy('edit')
        setFormError('')
        try {
          const response = await requestJson('/retask', {
            method: 'POST',
            body: JSON.stringify({
              id, expectedUpdatedAt: updatedAt,
              ...(prompt === originalPrompt ? {} : { prompt: prompt.trim() }),
              ...(title === originalTitle ? {} : { title: title.trim() }),
            }),
          })
          const result = response?.result
          if (!response?.ok || result?.code || result?.id !== id || typeof result.changed !== 'boolean') {
            recordIssue(id, result?.code || 'edit_unconfirmed')
            setFormError(t.errors[result?.code] || t.errors.edit_unconfirmed)
            if (!result?.code || ['edit_conflict', 'ended', 'not_found', 'edit_unconfirmed'].includes(result.code)) {
              await refresh({ manual: true })
            }
            return
          }
          setFormOpen(false)
          setTextDraft(null)
          recordIssue(id, null)
          showToast(result.changed ? t.editSaved : t.retaskSame)
          await refresh({ manual: true })
        } catch {
          recordIssue(id, 'edit_unconfirmed')
          setFormError(t.errors.edit_unconfirmed)
          await refresh({ manual: true })
        } finally {
          setBusy('')
        }
      }

      const saveModelDefault = async reset => {
        if (busy || savingModel.current) return
        const route = reset ? '' : model || taskDefaults.model || choices?.defaultModel || ''
        const level = reset ? '' : effectiveEffort
        if (!reset && !route) return
        savingModel.current = true
        setBusy('defaults')
        setFormError('')
        try {
          if (localOnly) {
            const next = reset ? null : { model: route, reasoningEffort: level }
            const raw = JSON.stringify(next)
            window.localStorage.setItem(MODEL_DEFAULT_KEY, raw)
            if (window.localStorage.getItem(MODEL_DEFAULT_KEY) !== raw) throw new Error()
            setLocalModel(next)
            showToast(reset ? t.localReset : t.localSaved)
          } else {
            const response = await requestJson('/model-default', {
              method: 'POST', body: JSON.stringify({
                model: route, reasoningEffort: level,
                expectedModel: taskDefaults.model || '', expectedReasoningEffort: taskDefaults.reasoningEffort || '',
              }),
            })
            if (!response?.ok || response.result?.code) {
              setFormError(t.errors[response?.result?.code] || t.errors.defaults_save_failed)
              await refresh({ manual: true })
              return
            }
            const updated = await refresh({ manual: true })
            if (!updated) {
              setFormError(t.errors.defaults_check)
              return
            }
            showToast(reset ? t.modelReset : t.modelSaved)
          }
          setModel('')
          setEffort(null)
        } catch {
          setFormError(localOnly ? t.errors.defaults_save_failed : t.errors.defaults_check)
        } finally {
          savingModel.current = false
          setBusy('')
        }
      }

      const verifyCreation = async () => {
        setCheckCreation(true)
        setNotice({ tone: 'error', text: t.errors.create_unconfirmed })
        await refresh({ manual: true })
      }

      const submit = async () => {
        if (busy || checkCreation || submitting.current) return
        setFormError('')
        const instructions = prompt.trim()
        if (!instructions) {
          setPromptInvalid(true)
          return
        }
        if (formPricing.current && info?.pricingKey !== formPricing.current) {
          formPricing.current = info?.pricingKey
          setFormError(t.errors.pricing_changed)
          return
        }
        submitting.current = true
        setBusy('enqueue')
        setPromptInvalid(false)
        try {
          const task = { prompt: instructions }
          const name = title.trim()
          if (name) task.title = name
          if (model || localDefault) task.model = model || localDefault.model
          if (effort !== null || localDefault) task.reasoningEffort = effectiveEffort
          if (permission) task.permission = permission
          const body = { tasks: [task] }
          if (info?.pricingKey) body.expectedPricing = info.pricingKey
          // The Host route has no Session to inherit from, so the workspace has
          // to travel with the request or the task runs in the Host default.
          if (cwd.trim() !== '') body.cwd = cwd.trim()
          if (cwd && workspaceId) body.workspaceId = workspaceId
          const result = await requestJson('/enqueue', { method: 'POST', timeoutMs: 60_000, body: JSON.stringify(body) })
          if (result?.result?.code === 'create_unconfirmed' || result?.result?.uncertain ||
              result?.result?.rollbackFailed?.length) {
            await verifyCreation()
            return
          }
          if (result?.result?.code) {
            setFormError(describeFailure(t, result.result.code))
            if (result.result.code === 'pricing_changed') {
              await refresh({ manual: true })
              formPricing.current = payloadRef.current?.window?.pricingKey
            }
            return
          }
          const first = result?.result?.scheduled?.[0] ?? null
          if (!result?.ok || (!first && !(result?.result?.scheduledCount > 0))) {
            await verifyCreation()
            return
          }
          const when = first?.scheduledAtLocal ? slotText(t, first.scheduledAtLocal, info?.nowLocal) : ''
          const partial = Number(result?.result?.unscheduledCount ?? result?.result?.shortfall) || 0
          if (partial > 0) {
            setNotice({ tone: 'ok', text: t.addedPartial(Number(result?.result?.scheduledCount) || 1, partial) })
          } else {
            setNotice({ tone: 'ok', text: when ? t.added(when) : t.addedSimple })
          }
          setTitle('')
          setPrompt('')
          setModel('')
          setEffort(null)
          setPermission('')
          setCwd('')
          setWorkspaceId('')
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          setPinOpen(false)
          setPreviewResult(null)
          setFormOpen(false)
          setActivityFilter('')
          setTab('all')
          await refresh({ manual: true })
        } catch (failure) {
          if (failure?.status >= 400 && failure.status < 500 && failure.status !== 408) {
            setFormError(describeFailure(t, failure?.code, t.actionFailed))
          } else {
            await verifyCreation()
          }
        } finally {
          submitting.current = false
          setBusy('')
        }
      }

      const openWorkspaceForm = () => {
        setWorkspaceFormOpen(true)
        setCwdInvalid(false)
      }

      const closeWorkspaceForm = () => {
        setFormError('')
        setWorkspaceFormOpen(false)
        setCwdInvalid(false)
        setNewWorkspacePath('')
        setNewWorkspaceName('')
      }

      const pickDirectory = async () => {
        if (busy) return
        setFormError('')
        setBusy('pick-directory')
        try {
          // The Host owns the native chooser; a cancelled dialog just returns ''
          // and leaves the typed path alone.
          const result = await requestJson('/pick-directory', { method: 'POST', body: JSON.stringify({}) })
          const picked = typeof result?.path === 'string' ? result.path : ''
          if (picked !== '') {
            setNewWorkspacePath(picked)
            setCwdInvalid(false)
          }
        } catch (failure) {
          setFormError(describeFailure(t, failure?.code, t.workspacePickFailed))
        } finally {
          setBusy('')
        }
      }

      const createWorkspace = async () => {
        if (busy) return
        const target = newWorkspacePath.trim()
        if (target === '') {
          setCwdInvalid(true)
          return
        }
        setFormError('')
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
          setWorkspaceId(created?.id || '')
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          showToast(result?.reused ? t.workspaceReused(name) : t.workspaceCreated(name))
          // The picker's option list comes from /state, so re-poll before the
          // new workspace can be selected by name.
          await refresh({ manual: true })
        } catch (failure) {
          const base = typeof t.errors?.[failure?.code] === 'string' ? t.errors[failure.code] : t.workspaceCreateFailed
          // Prefer the panel's own phrasing of a known reason; fall back to the
          // Host's sentence only when the panel has nothing better to say.
          const reason = typeof failure?.reason === 'string' ? t.workspaceReasons?.[failure.reason] : undefined
          const text = reason ? `${base}：${reason}` : failure?.detail ? `${base}：${failure.detail}` : base
          setFormError(text)
        } finally {
          setBusy('')
        }
      }

      const cancel = async id => {
        setBusy('cancel')
        try {
          const result = await requestJson('/cancel', { method: 'POST', body: JSON.stringify({ ids: [id] }) })
          const deleted = Array.isArray(result?.result?.deleted) ? result.result.deleted : []
          recordIssue(id, deleted.length === 0 ? result?.result?.code || 'request_failed' : null)
          if (deleted.length === 0) {
            setNotice({ tone: 'error', text: result?.result?.code ? describeFailure(t, result.result.code) : t.cancelFailed })
          } else {
            setNotice({ tone: 'ok', text: t.cancelled })
          }
          setQueueAction(null)
          setExpandedId('')
          await refresh({ manual: true })
        } catch (failure) {
          recordIssue(id, 'request_failed')
          fail(failure, t.cancelFailed)
        } finally {
          setBusy('')
        }
      }

      const flip = async (id, action) => {
        setBusy(action)
        try {
          const result = await requestJson(`/${action}`, { method: 'POST', body: JSON.stringify({ ids: [id] }) })
          recordIssue(id, result?.result?.code)
          if (result?.result?.code) {
            setNotice({ tone: 'error', text: describeFailure(t, result.result.code) })
          } else if (action === 'resume' && result?.result?.moved?.[0]?.toLocal) {
            setNotice({ tone: 'ok', text: t.resumedMoved(slotText(t, result.result.moved[0].toLocal, info?.nowLocal)) })
          } else {
            setNotice({ tone: 'ok', text: action === 'resume' ? t.resumed : t.paused })
          }
          await refresh({ manual: true })
        } catch (failure) {
          recordIssue(id, 'request_failed')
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
          setQueueAction(null)
          await refresh({ manual: true })
        } catch (failure) {
          fail(failure, t.clearFailed(failureText(t, failure)))
        } finally {
          setBusy('')
        }
      }

      const openTiming = async (event, kind, item) => {
        if (timingPending.current || busy || fetchError) return
        const { id, updatedAt: expectedUpdatedAt, scheduledAt, status } = item
        setRetaskId('')
        openAction(event, kind, id, { expectedUpdatedAt, scheduledAt, status })
        if (kind !== 'advance') return
        timingPending.current = true
        setBusy('preview_advance')
        const reject = code => {
          recordIssue(id, code)
          setNotice({ tone: 'error', text: describeFailure(t, code) })
          setQueueAction(current => current?.kind === kind && current.id === id ? null : current)
        }
        try {
          const reply = await requestJson('/reschedule', {
            method: 'POST', body: JSON.stringify({ action: 'preview_advance', id, expectedUpdatedAt }),
          })
          const plan = reply?.result
          if (!reply?.ok || plan?.id !== id || !plan.quote || !plan.fromLocal || plan.delaySeconds !== 10 ||
              !['peak', 'valley', 'closing', 'unknown'].includes(plan.price) ||
              !Number.isFinite(plan.dailyBudgetUsd) || (plan.dailyBudgetUsd > 0 && !Number.isFinite(plan.remainingUsd))) {
            reject(plan?.code || 'request_failed')
            if (plan?.code === 'edit_conflict') await refresh({ manual: true })
            return
          }
          setQueueAction(current => current?.kind === kind && current.id === id &&
            current.expectedUpdatedAt === expectedUpdatedAt ? { ...current, plan } : current)
        } catch {
          reject('request_failed')
        } finally {
          timingPending.current = false
          setBusy('')
        }
      }

      const confirmTiming = async () => {
        if (timingPending.current || busy || fetchError || !['advance', 'requeue'].includes(queueAction?.kind)) return
        const { id, expectedUpdatedAt, kind, plan } = queueAction
        if (kind === 'advance' && !plan?.quote) return
        const approval = kind === 'advance' ? { quote: plan.quote, confirmedPrice: true } : { confirmedUndelivered: true }
        timingPending.current = true
        setBusy(kind)
        setQueueAction(null)
        try {
          const reply = await requestJson('/reschedule', {
            method: 'POST', body: JSON.stringify({ id, expectedUpdatedAt, action: kind, ...approval }),
          })
          const result = reply?.result
          if (reply?.ok && result?.id === id && result.toLocal) {
            recordIssue(id, null)
            const when = slotText(t, result.toLocal, info?.nowLocal)
            setNotice({ tone: 'ok', text: kind === 'advance' ? t.advanced(when) : t.requeued(when) })
            setTab('live')
            setActivityFilter('')
          } else {
            recordIssue(id, result?.code || 'edit_unconfirmed')
            setNotice({ tone: 'error', text: t.errors[result?.code] || t.errors.edit_unconfirmed })
          }
        } catch {
          recordIssue(id, 'edit_unconfirmed')
          setNotice({ tone: 'error', text: t.errors.edit_unconfirmed })
        } finally {
          await refresh({ manual: true })
          timingPending.current = false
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
          else setNotice({ tone: 'error', text: t.repairedPartly(moved, rejected.length, describeSkip(t, rejected[0]?.reason)) })
          await refresh({ manual: true })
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
            body: JSON.stringify({
              id, model: draftModel, permission: draftPermission, expectedUpdatedAt: identityVersion.current,
              ...(draftEffort || items.find(item => item.id === id)?.reasoningEffort ? { reasoningEffort: draftEffort } : {}),
            }),
          })
          recordIssue(id, result?.result?.code)
          if (result?.result?.code) setNotice({ tone: 'error', text: describeFailure(t, result.result.code) })
          else if (result?.result?.changed === false) setNotice({ tone: 'ok', text: t.retaskSame })
          else setNotice({ tone: 'ok', text: t.retaskSaved })
          if (!result?.result?.code) setRetaskId('')
          await refresh({ manual: true })
        } catch (failure) {
          recordIssue(id, 'request_failed')
          fail(failure, t.actionFailed)
        } finally {
          setBusy('')
        }
      }

      const runPreview = async () => {
        if (busy || !validPreviewCount(previewCount)) return
        const count = Number(previewCount)
        const key = previewKey(payload)
        const commit = value => {
          if (key === previewKey(payloadRef.current)) setPreviewResult({ ...value, key })
        }
        setBusy('preview')
        setPreviewResult(null)
        try {
          const response = await requestJson('/preview', { method: 'POST', body: JSON.stringify({ count }) })
          // The Host can return tentative slots even when admission was refused.
          const { code, admissionRefused, slots, maxTasksPerBatch, requiredBatches } = response?.result ?? {}
          const refusal = admissionRefused?.code || code
          if (refusal || response?.ok === false || !Array.isArray(slots) || !slots.length ||
              slots.some(seat => !parseLocal(seat?.atLocal))) {
            const reason = refusal || (Array.isArray(slots) && !slots.length ? 'capacity_exceeded' : 'request_failed')
            commit({ maxTasksPerBatch, requiredBatches, error: t.previewRefused(describeFailure(t, reason)) })
            return
          }
          const first = slotText(t, slots[0]?.atLocal, info?.nowLocal)
          const last = slotText(t, slots[slots.length - 1]?.atLocal, info?.nowLocal)
          commit({
            slots, budget: response.result.budget, maxTasksPerBatch, requiredBatches, total: slots.length, shortfall: Math.max(0, count - slots.length),
            time: slots.length > 1 ? first + ' → ' + last : first,
          })
        } catch (failure) {
          commit({ error: t.previewRefused(failureText(t, failure)) })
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
      const endedItems = items.filter(item => item?.status === 'ended')
      const activeCount = liveItems.filter(item => item?.status === 'active').length
      const counts = { all: liveItems.length + endedItems.length, live: liveItems.length, ended: endedItems.length }

      const budget = node?.summary?.budget ?? info?.budget ?? null
      const policy = info?.policy ?? node?.policy ?? null
      const budgetUnavailable = !payload?.pendingCosts && policy?.dailyBudgetUsd > 0 && hostNumber(budget?.spentTodayUsd) === null
      const maxQueued = Number(policy?.maxQueued) || 0
      const queueRoom = maxQueued > 0 ? Math.max(0, maxQueued - activeCount) : Number.POSITIVE_INFINITY
      const currentWindow = info?.insideValley ?? Boolean(info?.currentValley)
      const roomLabel = currentWindow ? t.statRoom : info?.nextValley ? t.nextRoom : t.availableRoom
      const windowRoom = currentWindow ? info?.currentValley?.capacityRemaining : info?.nextValley?.capacity
      const room = info === null ? null : Math.max(0, Math.min(hostNumber(windowRoom) ?? 0, queueRoom))
      const curSymbol = moneySymbol(currency)

      // The Host measures this from the last few real runs and sends null when
      // nothing has finished yet; a null estimate must not become a number here.
      const measuredCost = Number(node?.estimate?.costUsd)
      const perTask = Number.isFinite(measuredCost) && measuredCost > 0 ? measuredCost : null
      const remainingMoney = hostNumber(budget?.remainingUsd) !== null ? t.footLeft(money(budget.remainingUsd, currency), curSymbol) : ''
      const roomText = [room === null ? '' : roomLabel + ' ' + room + t.unitTask, remainingMoney].filter(Boolean).join(' · ')
      const nextSlot = queueRoom > 0 ? node?.nextSlot ?? null : null
      const nextSlotWhen = nextSlot?.atLocal ?? nextSlot?.scheduledAtLocal ?? ''
      const nextSlotText = slotText(t, nextSlotWhen, info?.nowLocal)

      const nowLocal = info?.nowLocal ?? ''
      const nowParts = parseLocal(nowLocal)
      // Seconds included: the Host reports them, and a timestamp that only moves every
      // minute cannot show that a 40 ms read did happen.
      const lastSync = nowParts ? `${pad2(nowParts.h)}:${pad2(nowParts.mi)}:${pad2(nowParts.s)}` : ''
      const loading = payload === null && !fetchError
      const displayNow = fetchError ? syncedMs : nowMs
      const choices = payload?.choices ?? null
      const localOnly = payload?.canSaveDefaults !== true
      const localDefault = localOnly ? localModel : null
      const taskDefaults = {
        ...(payload?.taskDefaults ?? {
          model: choices?.configuredModel, permission: choices?.configuredPermission,
          reasoningEffort: choices?.configuredReasoningEffort,
        }),
        ...localDefault,
      }
      const effectiveEffort = effort ?? ((!model || model === taskDefaults.model) ? taskDefaults.reasoningEffort || '' : '')
      // New Hosts include names in the response. Ask the remote catalogue only
      // when a picker or a pinned task needs a missing display name.
      const models = Array.isArray(choices?.models) ? choices.models : []
      if (choices && ((expandedId && items.some(item => item?.id === expandedId && item.model))
        || ((formOpen || retaskId) && models.some(model => !model?.providerName || model.providerName === model.provider)))) {
        primeCatalog(ctx, () => setCatalogPaint(value => value + 1))
      }
      const modelOptions = nameProviders(models)
      const permissionOptions = Array.isArray(choices?.permissions) ? choices.permissions : []
      const workspaces = Array.isArray(payload?.workspaces) ? payload.workspaces : []
      const defaultDirectory = typeof payload?.defaultDirectory === 'string' ? payload.defaultDirectory : ''
      const folderGroups = workspaceGroups(items, defaultDirectory, workspaces)
      const canPickDirectory = payload?.canPickDirectory === true

      const editingItem = textDraft && items.find(item => item.id === textDraft.id)
      const editChanged = Boolean(textDraft && (!editingItem || editingItem.status !== textDraft.status ||
        editingItem.lastDelivery || editingItem.delivery || editingItem.executionActive ||
        (editingItem.updatedAt ?? null) !== textDraft.updatedAt))
      const closeDialog = () => {
        if (busy === 'edit' || submitting.current) return
        setTextDraft(null)
        setFormError('')
        setFormOpen(false)
        setPromptInvalid(false)
        // The new-workspace form is a transient step inside the dialog: leaving
        // it behind would make the next visit open with half-filled fields.
        setWorkspaceFormOpen(false)
        setNewWorkspacePath('')
        setNewWorkspaceName('')
        setCwdInvalid(false)
      }

      /* -- render ----------------------------------------------------- */

      const inspectorRef = useRef(null)
      const returning = useRef(false)
      useEffect(() => {
        if (returning.current && view === 'timeline' && !expandedId) {
          focusPanel(inspectorRef.current?.querySelector('h2'))
          returning.current = false
        }
      }, [view, expandedId])
      const switchView = (next, id = '', tabKey = 'all', filter = '') => {
        setQueueAction(null)
        setRetaskId('')
        setExpandedId(id)
        setActivityFilter(filter)
        setTab(tabKey)
        if (next !== view) {
          setView(next)
          rememberPreference(VIEW_KEY, next)
        }
      }
      const backdrop = { island: Island, aurora: Aurora, sunset: Dusk }[palette]
      const header = h('header', { className: 'vq-topbar' },
        h('h1', { className: 'vq-h1', title: t.subtitle }, h(PanelMark), t.title),
        h('div', { className: 'vq-actions' },
          h(ReportLink, { t }),
          h(Appearance, { t, palette, theme, currency, choosePalette, toggleTheme, toggleCurrency }),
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
            icon: formOpen ? IconClose : IconPlus, disabled: !payload && !formOpen,
            'aria-expanded': formOpen ? 'true' : 'false',
            onClick: formOpen ? closeDialog : openForm,
          }, formOpen ? t.close : t.add)))

      // A missing snapshot is distinct from a successfully read, empty queue.
      // Later failures keep the last successful snapshot and mark its age.
      const syncWarning = fetchError ? h('section', { className: 'vq-editor vq-sync-error', role: 'alert' },
        h('div', { className: 'vq-editor-title' },
          h('span', { className: 'vq-glyph' }, h(IconInfo, { size: 18 })),
          h('div', null, h('strong', null, payload ? t.stale : t.stateUnavailable),
            h('small', null, [fetchError, lastSync && t.footSync(lastSync)].filter(Boolean).join(' · ')))),
        h(Button, { icon: IconRefresh, spin: spinning, onClick: manualRefresh }, t.retry)) : null
      const message = error
        ? h('p', { className: 'vq-msg', 'data-tone': 'error', role: 'alert' }, error)
        : loading || (busy && !formOpen && busy !== 'preview')
          ? h('p', { className: 'vq-msg', role: 'status' }, loading ? t.loading : t.working)
          : null

      return h('div', {
        className: 'vq-page',
        'data-theme': theme,
        'data-palette': palette,
        'aria-busy': busy || loading ? 'true' : 'false',
      },
        h('div', { className: 'vq-app' },
          header,
          syncWarning,
          message,
          payload ? h(QueueSummary, {
            backdrop,
            t, info, room, roomLabel, nowMs: displayNow, syncedMs, nextSlotWhen, budget, dailyBudgetUsd: policy?.dailyBudgetUsd,
            pendingCosts: payload.pendingCosts,
            onBudgetSaved: refresh, onToast: showToast, curSymbol, currency,
          }) : null,
          payload && h(PriceChanges, { t, info, items, labelOf }),
          payload && h(QueueTable, {
            t,
            items, folderGroups, view, budget, policy, inspectorRef,
            nextSlot: nextSlotWhen ? { ...nextSlot, atLocal: nextSlotWhen } : null,
            onView: next => switchView(next),
            onList: (key, filter) => switchView('list', '', key, filter),
            onInspect: id => {
              returning.current = !id
              switchView('timeline', id)
            },
            live: liveItems, ended: endedItems, pendingChoices: payload.pendingChoices,
            hostNow: Date.parse(info?.nowUtc), pendingCosts: payload.pendingCosts, activityFilter,
            onFilter: value => { setQueueAction(null); setTab('all'); setActivityFilter(value) },
            counts,
            tab,
            endedOpen,
            nowLocal,
            stale: Boolean(fetchError),
            previewing: busy === 'preview',
            busy: Boolean(busy),
            labelOf,
            newIds,
            expandedId,
            confirmingId: queueAction?.kind === 'remove' ? queueAction.id : '',
            timingAction: queueAction?.expectedUpdatedAt ? queueAction : null,
            onTiming: openTiming,
            onConfirmTiming: confirmTiming,
            retaskId,
            draftModel, draftEffort, hostModel: choices?.defaultModel, hostEffort: choices?.defaultReasoningEffort,
            draftPermission,
            modelOptions,
            permissionOptions,
            info, lastIssue,
            diagnosticId: queueAction?.kind === 'diagnostic' ? queueAction.id : '',
            onDiagnostic: (event, id) => { setRetaskId(''); openAction(event, 'diagnostic', id) },
            estimatePerTask: perTask,
            curSymbol,
            currency,
            previewOpen: queueAction?.kind === 'preview',
            previewCount,
            maxTasks: policy?.maxTasks,
            previewResult: fetchError ? null : previewResult,
            clearing: queueAction?.kind === 'clear',
            onDismiss: dismissAction,
            onTab: key => { setQueueAction(null); setActivityFilter(''); setTab(key) },
            onToggleEnded: () => { setQueueAction(null); setEndedOpen(!endedOpen) },
            onToggleDetail: id => { setQueueAction(null); setExpandedId(expandedId === id ? '' : id) },
            onFlip: flip,
            onAskCancel: (id, event) => openAction(event, 'remove', id),
            onAskCancelBack: dismissAction,
            onCancel: cancel,
            onOpenSession: openSession,
            onEditText: (item, event) => openForm(event, item),
            onRetask: id => {
              setQueueAction(null)
              const item = items.find(entry => entry?.id === id)
              identityVersion.current = item?.updatedAt
              setRetaskId(retaskId === id ? '' : id)
              setDraftModel(item?.model ?? '')
              setDraftEffort(item?.reasoningEffort ?? '')
              setDraftPermission(item?.permission ?? '')
            },
            onDraftModel: value => {
              if (value !== draftModel) setDraftEffort('')
              setDraftModel(value)
            },
            onDraftEffort: (value, route) => {
              if (value && !draftModel && route) setDraftModel(route)
              setDraftEffort(value)
            },
            onDraftPermission: setDraftPermission,
            onSaveRetask: saveRetask,
            onCancelRetask: () => setRetaskId(''),
            onRepair: repair,
            onAskClear: event => openAction(event, 'clear'),
            onConfirmClear: clearPending,
            onTogglePreview: event => queueAction?.kind === 'preview' ? dismissAction() : openAction(event, 'preview'),
            onPreviewCount: value => { setPreviewCount(value); setPreviewResult(null) },
            onPreview: runPreview,
            onAdd: openForm,
          }),
          payload && h(UsageDetails, {
            stale: Boolean(fetchError), lastSync, pollSeconds: pollDelay(payload) / 1000,
            t, info, items, activeCount, pausedCount: liveItems.length - activeCount,
            perTask, budget, dailyBudgetUsd: policy?.dailyBudgetUsd,
            pendingCosts: payload.pendingCosts, costsUnavailable: node?.costsUnavailable,
            estimate: node?.estimate, nowMs: displayNow, syncedMs, curSymbol, currency,
          }),
        ),
        h(TaskDialog, {
          backdrop,
          open: formOpen,
          editing: textDraft,
          info, holiday: nextSlot?.holiday,
          locked: editChanged || checkCreation,
          t,
          title: textDraft?.title ?? title,
          prompt: textDraft?.prompt ?? prompt,
          model,
          permission,
          cwd, workspaceId,
          cwdInvalid,
          workspaces,
          defaultDirectory, folderGroups, labelOf,
          defaults: taskDefaults, hostModel: choices?.defaultModel, hostEffort: choices?.defaultReasoningEffort,
          effort: effectiveEffort, onSaveDefault: saveModelDefault, localOnly,
          hasSavedDefault: localOnly ? Boolean(localDefault) : Boolean(taskDefaults.model || taskDefaults.reasoningEffort),
          canPickDirectory,
          workspaceFormOpen,
          newWorkspacePath,
          newWorkspaceName,
          pinOpen,
          pendingChoices: payload?.pendingChoices,
          promptInvalid,
          roomText: textDraft ? shortTaskId(textDraft.id) : roomText,
          feedback: checkCreation ? { tone: 'error', text: t.errors.create_unconfirmed }
            : editChanged ? { tone: 'error', text: t.editChanged } : formError || (!textDraft && budgetUnavailable)
            ? { tone: 'error', text: formError || t.errors.budget_unavailable }
            : notice,
          onEdit: () => { if (formError) setFormError('') },
          nextSlotText: textDraft ? textDraft.status === 'paused' ? t.statusPaused : slotText(t, textDraft.scheduledAtLocal, nowLocal) : nextSlotText,
          queueFull: queueRoom === 0,
          estimatePerTask: perTask === null ? '' : t.estimateCost(money(perTask, currency), curSymbol),
          modelOptions,
          permissionOptions,
          busy: Boolean(busy),
          onTitle: value => textDraft ? setTextDraft(prev => ({ ...prev, title: value })) : setTitle(value),
          onPrompt: value => {
            if (textDraft) setTextDraft(prev => ({ ...prev, prompt: value }))
            else setPrompt(value)
            if (promptInvalid) setPromptInvalid(false)
          },
          onModel: value => {
            if (value !== model) setEffort(null)
            setModel(value)
            setFormError('')
          },
          onEffort: (value, route) => {
            if (value && !model && route) setModel(route)
            setEffort(value)
            setFormError('')
          },
          onPermission: setPermission,
          onCwd: (path, id) => {
            setCwd(path)
            setWorkspaceId(id)
            setFormError('')
          },
          onOpenWorkspaceForm: openWorkspaceForm,
          onCancelWorkspace: closeWorkspaceForm,
          onNewWorkspacePath: value => { setNewWorkspacePath(value); if (cwdInvalid) setCwdInvalid(false) },
          onNewWorkspaceName: setNewWorkspaceName,
          onPickDirectory: pickDirectory,
          onCreateWorkspace: createWorkspace,
          onTogglePin: () => setPinOpen(!pinOpen),
          onSubmit: textDraft ? saveText : submit,
          onClose: closeDialog,
        }),
        h(Toast, { notice: formOpen ? null : notice }),
      )
    }

    return {
      /* The sidebar resolves the panel label inside its locale subscriber, so
         reading ctx.locale without declaring the service would throw there and
         leave the row unrendered ("cannot get property locale without inject"). */
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(installStyles)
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
