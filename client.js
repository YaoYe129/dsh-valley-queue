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
    const { useCallback, useEffect, useLayoutEffect = useEffect, useRef, useState } = React

    const API = '/api/valley-queue'
    // Static by design. The host may be offline, and queue data is private.
    const REPORT_URL = 'https://github.com/YaoYe129/dsh-valley-queue/issues/new?template=bug_report.yml&plugin-version=1.1.5'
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
    const ERROR_NOTICE_MS = 6_000
    const UNDO_ARCHIVE_MS = 8_000
    // The refresh icon turns once per SPIN_TURN_MS for as long as a read is in
    // flight. The spinner is stopped on a whole turn — otherwise the arrow is cut
    // mid-rotation and snaps back — and the toast never waits for it: the answer is
    // shown the moment it arrives, so a fast read never looks like a stall.
    const SPIN_TURN_MS = 700
    const STYLE_ID = 'dsh-valley-queue-styles'
    const VIEW_KEY = 'vq-view'
    const ARCHIVE_KEY = 'vq-history-archive-v1'
    const THEME_KEY = 'vq-theme'
    const PALETTE_KEY = 'vq-palette'
    const MOTION_KEY = 'vq-motion'
    const ALERT_KEY = 'vq-alerts'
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
        timeline: '时间线', taskList: '任务列表', backTimeline: '返回时间线',
        backList: '返回列表',
        planHeading: '今日排期', localZone: '北京时间', leftToday: '今日剩余预算',
        valleyNow: '谷价中', valleyNext: '下次谷价', valleyEnds: '距谷价结束', valleyStarts: '距谷价开始',
        spentToday: '今日宿主花费', queueToday: '今日队列花费',
        motion: '动效', motions: { full: '完整', simple: '简化', off: '关闭' },
        motionSystem: '系统已开启减少动态效果', alerts: '任务通知', desktop: '桌面通知',
        alertTypes: { completed: '完成或结束', failed: '执行异常', review: '待核对', waiting: '等待我响应' },
        desktopHelp: '启用后，离开面板仍会检查任务。桌面只显示状态和数量。',
        desktopBlocked: '无法开启桌面通知，请检查宿主通知权限。面板内仍会提醒。',
        taskAlert: (label, count) => count + ' 项任务 · ' + label,
        hoursLeft: (h, m) => h ? h + ' 小时 ' + m + ' 分' : m + ' 分钟',
        secondsLeft: s => s + ' 秒',
        appearance: '外观、货币和通知', manage: '队列管理', more: '更多操作',
        seeReason: '查看原因', noReceipt: '未收到投递回执', originalSlot: '原预约', original: '原定',
        verifyHost: '请先核对宿主记录，避免重复投递。',
        deliveryRecord: '投递记录', hasDelivery: '已有记录', unconfirmed: '尚未确认',
        sessionState: '会话状态', checkedDelivery: '我已核对，确认任务未投递',
        doneGroup: n => '已结束的会话 ' + n,
        nav: '谷价队列',
        title: '谷价队列',
        subtitle: '新任务按谷价排期启动，也可以立即或按谷价向原会话追加任务。',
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
        costsReadFailed: '暂时无法从宿主获取账单。',
        costsIncomplete: '部分会话缺少花费记录。',
        retryCosts: '重新读取',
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
        dateLine: (weekday, month, day) => `${weekday} · ${month}月${day}日`,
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

        statQueued: '当前排队',
        statCost: '最近均花费',
        unitTask: ' 个任务',
        unitPerTask: '/ 个',
        windowFull: '当前谷价时段已满，预计顺延至下一可用时段',

        budgetTitle: '今日预算',
        noBudget: '未设置每日预算',
        budgetUnreadable: '读不到今日花费',
        usedPct: pct => `已用 ${pct}%`,
        leftMoney: amount => `剩余 ${amount}`,
        estimateHistory: n => `按最近 ${n} 次完成的真实花费`,
        estimateNone: '还没有完成过任务，暂无参考',
        affordable: n => `还能排约 ${n} 个任务`,
        noSpend: '近 7 日暂无花费记录',
        spendTitle: '近 7 日队列花费',
        spendScope: '按投递日统计保留的队列记录。今日宿主花费包含其他会话。',
        budgetScope: '仅在提交时检查，不会停止运行中的任务。',
        budgetTemporary: '宿主不支持保存，重载插件后将恢复配置值。',
        budgetLost: '无法读取已保存的预算，请重新设置后再添加任务。',
        budgetChanged: '预算已在别处更改，请关闭后重新核对。',
        budgetHigh: n => '余额 · 已用 ' + n + '%', budgetReached: '已达限额',
        spendTotal: amount => '合计 ' + amount,
        budgetEdit: '修改预算',
        budgetDaily: s => `每日预算 (${s === '¥' ? 'CNY' : 'USD'})`,
        budgetEditSave: '保存',
        budgetEditCancel: '取消',
        budgetResetDaily: '每日 00:00 重置',
        budgetEditSaved: '预算已更新',
        budgetEditFailed: '保存失败，请重试',
        budgetUnconfirmed: '未能确认预算已保存。输入的金额已保留，请先刷新核对。',
        budgetEditHint: '0 表示不限额，留空恢复默认。',
        budgetRange: s => '调整每日预算（' + (s === '¥' ? 'CNY' : 'USD') + '，0–100）',
        budgetNegative: '预算不能小于 0',
        budgetInvalid: '请输入有效金额',
        budgetDailyPh: '0 = 不限制',

        queue: '队列',
        tabAll: '全部',
        tabLive: '未执行',
        tabEnded: '历史',
        activityLabel: '按会话状态筛选',
        dispatch: '派发模式',
        dispatchRestart: '当前运行的插件还没有加载派发设置。请等任务结束后完全退出并重新打开 DeepSeek Harness。若仍未显示，请检查谷价队列版本。',
        dispatchModes: { serial: '串行执行', limited: '限制并发', staggered: '错峰执行' },
        dispatchHints: {
          serial: '按排期逐个执行，失败后仍继续。',
          limited: '满额时排队，调低上限不中断任务。',
          staggered: '按预约时间启动，允许任务重叠。',
        },
        dispatchLimit: '最大并发数',
        dispatchSingle: '固定为 1', dispatchUnlimited: '不限',
        dispatchShort: n => '并发 ' + n,
        dispatchHeld: '等待派发',
        dispatchLess: '减少最大并发数', dispatchMore: '增加最大并发数',
        dispatchSaved: '派发设置已保存',
        dispatchTemporary: '设置只在本次运行中生效，重载后恢复默认配置。',
        dispatchInvalid: '最大并发数必须是大于 0 的整数。',
        dispatchWarning: '暂时无法确认派发状态，请检查宿主的预约和会话。插件将自动复查。',
        dispatchCheck: '未能确认派发设置。已保留本次选择，请刷新核对后再保存。',
        dispatchStatus: '全队列派发状态', dispatchCap: '并发上限', dispatchPending: '正在保存并核对派发设置…',
        dispatchFull: '并发已满，等执行中的任务释放名额。',
        dispatchQueue: '按预约顺序等待可用名额和谷价时段。',
        dispatchSync: '正在核对等待中的预约。',
        dispatchImpact: '调整后', dispatchReduced: '执行中的任务不会中断，降到新上限以下后再派发。',
        dispatchRaised: '有空位时按预约顺序派发，仍需满足谷价时段。',
        dispatchUncapped: '不再限制并发数，等待中的任务仍按谷价排期启动。',
        dispatchStored: n => '保留并发数 ' + n + '，切回限制并发时生效。',
        dispatchNoChange: '当前可同时执行的任务数不变。',
        dispatchUnknown: '暂时无法核对执行数量，请刷新后查看。',
        activity: { review: '待核对', running: '执行中', held: '等待派发', waiting: '等待用户响应', completed: '已完成', failed: '执行异常', pending: '等待响应', done: '会话已结束', notFound: '未找到会话', loading: '读取中' },
        activityClear: '清除筛选',
        reviewHint: '待核对表示投递记录或会话状态需要确认。展开任务查看原因，确认前请勿重复执行。',
        reviewReasons: { manual: '预约仍有效', overdue: '逾期无回执', verify: '暂停待确认', missing: '缺少回执', unknown: '状态未知' },
        receiptNote: {
          held: '名额可用后按排期启动，错过原时间将顺延至可用的谷价时段。',
          syncing: '消息已送达，正在同步会话状态。稍后会自动更新。',
          pending: '已投递，正在等会话响应。',
          waiting: '会话正在等待审批或回答，请打开会话处理。',
          completed: '宿主已确认本轮执行完成。可打开会话查看结果。',
          failed: '本轮执行出错或中断。请查看会话记录，核对后再重试。',
          done: '会话已停止运行，打开会话核对实际结果。',
          notFound: '任务已投递。宿主找不到对应会话，无法核实执行结果。已有的花费记录仍会显示。',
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

        statusActive: '等待投递',
        statusPaused: '已暂停',
        statusEnded: '已结束',

        emptyAllTitle: '队列空着',
        emptyAllBody: '加入任务后，系统会在谷价时段按排期错峰启动。请保持宿主运行。',
        emptyAllCta: '加入第一个任务',
        emptyLiveTitle: '没有未执行的任务',
        emptyLiveBody: '新任务会排到最近有空位的谷价时段，按排期错峰启动。',
        emptyLiveCta: '加入任务',
        emptyEndedTitle: '还没有历史任务',
        emptyEndedBody: '定时任务结束后，可以在这里核对会话状态与已知花费。',
        searchTasks: '搜索任务', findTask: '搜索任务，空格分隔关键词', clearSearch: '清除搜索', noMatch: '没有匹配的任务',
        searchHint: '可按标题、内容、工作区、模型或任务编号组合搜索。按 Enter 定位首项，用上下键浏览。',
        matchSource: { prompt: '正文', workspace: '工作区', path: '路径', model: '模型', id: '任务编号' },
        matchIn: names => '匹配 · ' + names.join('、'),
        confirmArchive: '确认归档', confirmRestore: '确认恢复',
        noMatchHint: '换个关键词，或清除搜索查看当前范围的任务。',
        scopeHint: '保留关键词，切换到有匹配结果的范围。',
        scopeMatches: (scope, n) => (scope === 'archive' ? '已归档' : '全部任务') + '中有 ' + n + ' 项匹配',
        matches: n => n + ' 项匹配', archivedTab: '已归档',
        archiveEmpty: '这里还没有归档的记录', archiveHint: '在「历史」中多选已结束的记录即可归档。',
        allArchived: '历史记录已归档', allArchivedHint: '在「已归档」中查看或恢复记录，花费统计不变。',
        bulkStart: '多选', bulkFinish: '退出多选', bulkSelect: name => '选择记录 · ' + name,
        bulkCount: n => '已选 ' + n + ' 项', selectAllHistory: '全选可选项', deselectAllHistory: '取消全选',
        bulkEligible: '仅可选择已结束且已核对状态的记录。', bulkArchive: '归档', bulkRestore: '恢复', bulkDelete: '删除记录',
        bulkNoVersion: '部分记录缺少版本信息，无法批量删除。',
        archiveQuestion: n => '归档 ' + n + ' 条记录？仅在本机隐藏，花费统计不变，可在「已归档」中恢复。',
        restoreQuestion: n => '将 ' + n + ' 条记录移回历史？不会重新执行任务。',
        deleteHistoryQuestion: n => '永久删除 ' + n + ' 条历史记录？原会话会保留，花费统计可能改变。此操作无法撤销。',
        archiveSaved: n => '已在本机归档 ' + n + ' 条记录', archiveRestored: n => '已恢复 ' + n + ' 条记录',
        undoArchive: '撤销', undoLimit: '归档后 8 秒内可以撤销，之后仍可从已归档中恢复。',
        archiveChanged: '归档记录已变化，请重新核对。',
        archiveFailed: '无法保存本机归档。请检查浏览器存储权限。',
        historyChanged: '记录或会话状态已变化，请重新选择。',
        historyDeleted: n => '已删除 ' + n + ' 条历史记录，原会话已保留',
        historyUnconfirmed: '无法确认删除结果，请刷新核对历史记录。',
        outcomeTitle: { clear: '清空结果', history: '历史删除结果', repair: '重新排期结果' },
        outcomeState: { done: '已完成', skipped: '已跳过', failed: '失败', unknown: '待核对' },
        outcomeKept: n => '保留原排期 ' + n, dismissOutcome: '关闭操作结果', locateTask: '定位任务',
        outcomeUnknown: '回执不完整，请核对最新任务状态。', unnamedTask: '未命名任务',
        outcomeFilters: '按操作结果筛选',
        outcomeAdvice: {
          unknown: '先刷新并核对宿主记录，避免重复操作。',
          repair: '对照最新预约与宿主定时记录，确认是否已改期。',
          delivery: '先检查原会话，确认是否已经投递。',
          capacity: '查看后续谷价窗口和可用名额。',
          budget: '查看今日余额和预算设置。',
          changed: '核对任务的最新状态，再决定是否处理。',
          history: '核对会话状态和历史记录，再重新选择。',
          failed: '检查宿主连接和任务详情，确认未生效后再试。',
        },
        priorSlot: '原排期', newSlot: '新排期', firstSlot: '首次排期',
        shiftUnits: ['天', '小时', '分钟', '秒'],
        shiftedBy: (earlier, duration) => (earlier ? '提前 ' : '延后 ') + duration,
        scopeNote: '重新排期和清空会影响整个队列。请先退出筛选。',
        fullQueue: '查看完整队列',
        manageScope: n => '操作范围为全部未执行任务，其中可清空 ' + n + ' 个。',
        batchPending: { repair: '正在核对并调整排期…', clear: '正在清空未执行任务…', history: '正在删除所选历史记录…' },

        footConnected: '已连接 · 自动刷新',
        footChecking: '正在同步…',
        refreshRate: n => `当前约每 ${n} 秒同步一次，切回窗口时立即同步。`,
        syncFailed: '同步失败',
        stateUnavailable: '暂时无法读取队列',
        stale: '正在显示上次同步的数据',
        syncBeforeChanges: '请先重试同步，成功后才能更改队列。',
        repairUnconfirmed: '未能确认重新排期结果，请先核对最新排期。',
        clearUnconfirmed: '未能确认清空结果，请先核对最新列表。',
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
        sessionUnavailable: '当前宿主不支持直接打开会话，请从会话列表打开。',
        sessionOpenFailed: '打开会话失败，请重试或从会话列表打开。',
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
        workspaceCheck: '未能确认工作区，已保留目录和名称。请先核对工作区列表，避免重复创建。',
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
        workspacePending: '请先创建并选用工作区，或取消新建后再排入队列。',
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
        onTimeLabel: '计划与投递时间',
        sessionLabel: '目标会话',
        neverDelivered: '没有投递记录',
        receipt: { running: '执行中', pending: '等待响应', done: '会话已结束', notFound: '未找到会话', unknown: '状态未知' },
        pausedNote: '恢复时重新排期',

        retaskTitle: '改模型／权限',
        retaskSave: '保存',
        retaskCancel: '取消',
        retaskHint: '只影响这个任务执行时用的会话，不改变它的排队时间。',
        retaskSame: '和现在一样，没有改动',
        retaskSaved: '已更新执行身份',
        editText: '编辑任务',
        followup: '追加任务', followupValley: '谷价追加', followupNow: '立即追加',
        followupMode: '追加时间', followupAt: '预计投递', followupSend: '立即发送',
        followupHint: '沿用原会话的上下文、工作区和执行身份。原会话忙时会排队等待。',
        followupPrice: '立即投递，可能产生峰价费用。',
        followupSent: '原会话已接收追加任务',
        followupScheduled: when => '已安排在' + when + '向原会话追加任务',
        followupTarget: '追加到', followupPrompt: '接着上次的对话，要做什么？',
        sharedCost: '共享账单',
        editHint: '只改名称和内容，保持原排期和执行身份。',
        editSave: '保存修改',
        editSaved: '任务已更新，原排期不变',
        editChanged: '任务有变化。草稿仍在，请先核对最新内容。',
        editCompare: '核对任务修改', editLatest: '最新任务', editDraft: '当前草稿',
        editCopy: '复制草稿', editCopyHint: '复制内容包括名称、正文和附件路径。',
        editCopyManually: '请在草稿框内按 Ctrl+C 或 ⌘C 复制。',
        editReload: '重新载入', editReplace: '替换草稿', editKeep: '保留草稿',
        editReplaceHint: '将用最新内容替换当前草稿。未保存的修改会丢失。',
        editUnavailable: '当前任务已无法编辑，可以复制草稿。',
        editAgain: '任务再次发生变化，已保留草稿，请重新核对。',
        editReloaded: '已载入最新任务，可继续编辑。',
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
        attachments: '任务附件', addFiles: '添加文件', removeFile: name => '移除附件 ' + name,
        replaceFile: name => '重新选择附件 ' + name, replaceOne: '重新选择',
        checkFiles: '重新检查', checkingFiles: '正在检查文件…',
        filesUnverified: '暂时无法检查文件，请确认执行时能访问这些路径。',
        missingFile: '文件不存在或已移动', unreadableFile: '无法读取文件',
        fixFiles: '请重新选择或移除不可用的附件。',
        copyTask: '复制任务', copiedTask: '复制为新任务',
        copyHint: '将在新会话中执行，请核对工作区和执行身份。',
        keepEditing: '继续编辑', discardDraft: '放弃修改', discardQuestion: '有尚未保存的修改，确定放弃吗？',
        verifyAbsent: '已核对，未提交', verifySent: '已提交，清除草稿',
        submitting: '正在加入…', sending: '正在发送…', savingTask: '正在保存…',
        pathHint: '只保存路径，执行时读取原文件。请确保任务有权访问。',
        filesUnavailable: '当前宿主无法提供本地文件路径，无法添加附件。',
        fileMissing: '未能获取文件路径，本次未添加。请重新选择或关闭提示后继续。',
        dismissFileError: '忽略本次文件选择',
        tooLarge: '任务内容和路径过长，请精简后重试。',
        fileHeading: '任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）',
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
        footLeft: amount => `今日剩余 ${amount}`,
        footFull: '窗口与队列都已排满',

        removeQuestion: name => '移除“' + name + '”？',
        deleteQuestion: name => '删除“' + name + '”的记录？',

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
        repairFailed: why => `没有重排：${why}`,
        repairNone: '没有重排：没有需要挪动的任务',
        repairKept: n => `检查了 ${n} 个任务，都还在有效的谷价时段里`,
        repairNoCode: '这次没有改动任何任务',

        added: when => `已排入${when}的窗口`,
        refreshed: '已刷新 · 数据为最新',
        cancelled: '已移除',
        cancelledMany: n => `已移除 ${n} 个任务`,
        paused: '已暂停',
        resumed: '已恢复',
        resumeShift: '已恢复并改期', dismissShift: '关闭改期对照',
        resumedMoved: when => `已恢复，排在${when}`,
        cleared: n => `已清空 ${n} 个未执行的任务`,
        clearFailed: why => `清空失败：${why}`,
        clearEmpty: '没有可清空的未执行任务',
        removalUnavailable: '当前插件无法核对任务版本。请等任务结束后重启 DeepSeek Harness，再重新确认。',
        cancelFailed: '没能移除这个任务',
        requestFailed: '请求失败',
        actionFailed: '操作失败',

        errors: {
          queue_full: '队列已排满',
          dispatch_full: '已达并发上限，请等待任务结束或按谷价排期。',
          dispatch_changed: '派发设置已在别处修改，请重新打开核对。',
          dispatch_save_failed: '派发设置保存失败，请重试。',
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
          queue_changed: '任务已变化，未执行删除。请核对最新列表后重新确认。',
          removal_unconfirmed: '无法确认删除结果，请先核对最新列表。',
          quote_changed: '确认已过期，或价格、预算有变化。请重新核对后再执行。',
          start_collision: '与其他任务的启动间隔过短，已保留原预约。',
          budget_day_change: '即将跨过每日预算重置时间，请稍后重新核对。',
          pricing_changed: '排期依据已更新，草稿已保留。请核对新时段后再次提交。',
          followup_changed: '原投递记录已变化，无法追加。请重新打开任务核对。',
          followup_unavailable: '原会话已删除、已归档或不支持追加。',
          followup_unconfirmed: '无法确认原会话可用，请打开会话核对后重试。',
          followup_uncertain: '未能确认提交结果。请先检查原会话和队列，避免重复追加。',
          followup_identity: '追加任务沿用原会话的模型和权限。',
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
          task_changed: '任务已变更，请重新核对。', history_changed: '记录或会话状态已变化。',
          not_queued: '不在队列里',
          not_found: '找不到这个任务',
          ended: '已经结束',
          already_paused: '本来就是暂停的',
          already_active: '本来就在等待',
          capacity_exceeded: '窗口排不下',
          invalid_id: '编号不合法',
          not_deleted: '无法确认删除结果。',
          schedule_conflict: '定时记录已变更。',
        },
      },
      en: {
        timeline: 'Timeline', taskList: 'Tasks', backTimeline: 'Back to timeline',
        backList: 'Back to list',
        planHeading: 'Today’s schedule', localZone: 'Beijing time', leftToday: 'Remaining today',
        valleyNow: 'Off-peak', valleyNext: 'Next off-peak', valleyEnds: 'Ends in', valleyStarts: 'Starts in',
        spentToday: 'Host spend today', queueToday: 'Queue spend today',
        motion: 'Motion', motions: { full: 'Full', simple: 'Reduced', off: 'Off' },
        motionSystem: 'System reduced motion is active', alerts: 'Task alerts', desktop: 'Desktop notifications',
        alertTypes: { completed: 'Completed or ended', failed: 'Execution issues', review: 'Needs review', waiting: 'Needs my input' },
        desktopHelp: 'Check tasks even outside the panel. Desktop alerts show only status and count.',
        desktopBlocked: 'Allow notifications in your host. In-panel alerts are still available.',
        taskAlert: (label, count) => label + ' · ' + count,
        hoursLeft: (h, m) => h ? h + 'h ' + m + 'm' : m + ' min',
        secondsLeft: s => s + 's',
        appearance: 'Appearance, currency and alerts', manage: 'Manage queue', more: 'More actions',
        seeReason: 'Review', noReceipt: 'No delivery receipt', originalSlot: 'Original slot', original: 'Planned',
        verifyHost: 'Check schedules and sessions in the host to avoid a duplicate delivery.',
        deliveryRecord: 'Delivery', hasDelivery: 'Recorded', unconfirmed: 'Unconfirmed',
        sessionState: 'Session', checkedDelivery: 'I checked and confirmed the task was not delivered.',
        doneGroup: n => 'Ended sessions ' + n,
        nav: 'Valley queue',
        title: 'Valley queue',
        subtitle: 'Schedule off-peak tasks or continue an existing conversation now or off-peak.',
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
        costsReadFailed: 'Couldn’t load the bill from the host.',
        costsIncomplete: 'Some sessions have no recorded cost.',
        retryCosts: 'Reload',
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
        dateLine: (weekday, month, day) => `${weekday} · ${month}/${day}`,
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

        statQueued: 'Queued now',
        statCost: 'Avg. recent cost',
        unitTask: '',
        unitPerTask: '/ task',
        windowFull: 'This off-peak window is full. Expect a later off-peak start.',

        budgetTitle: "Today's budget",
        noBudget: 'No daily budget set',
        budgetUnreadable: "Today's spend is unreadable",
        usedPct: pct => `${pct}% used`,
        leftMoney: amount => `${amount} left`,
        estimateHistory: n => `Averaged from the last ${n} finished runs`,
        estimateNone: 'Nothing has finished yet, so there is no reference cost',
        affordable: n => `Room for about ${n} more`,
        noSpend: 'No spend recorded in the last 7 days',
        spendTitle: 'Last 7 days · Queue',
        spendScope: 'Retained queue records by delivery date. Host spend includes other sessions.',
        budgetScope: 'Checked on submission. Running tasks continue.',
        budgetTemporary: 'Temporary only. Reloading the plugin restores the configured amount.',
        budgetLost: 'Saved budget unavailable. Set it again before adding tasks.',
        budgetChanged: 'Budget changed elsewhere. Reopen to check the latest value.',
        budgetHigh: n => 'Left · ' + n + '% used', budgetReached: 'Limit reached',
        spendTotal: amount => amount + ' total',
        budgetEdit: 'Edit budget',
        budgetDaily: s => `Daily budget (${s === '¥' ? 'CNY' : 'USD'})`,
        budgetEditSave: 'Save',
        budgetEditCancel: 'Cancel',
        budgetResetDaily: 'Resets at 00:00 daily',
        budgetEditSaved: 'Budget updated',
        budgetEditFailed: 'Save failed. Please try again.',
        budgetUnconfirmed: 'Could not confirm the saved budget. Your entry is intact. Refresh and check the amount.',
        budgetEditHint: 'Set to 0 for no limit. Leave empty to restore the default.',
        budgetRange: s => 'Adjust daily budget (' + (s === '¥' ? 'CNY' : 'USD') + ', 0–100)',
        budgetNegative: 'The budget cannot be negative.',
        budgetInvalid: 'Enter a valid amount.',
        budgetDailyPh: '0 = no limit',

        queue: 'Queue',
        tabAll: 'All',
        tabLive: 'Pending',
        tabEnded: 'History',
        activityLabel: 'Filter by session status',
        reviewHint: 'Check the delivery or session status. Expand a task for details before running it again.',
        reviewReasons: { manual: 'Still armed', overdue: 'Overdue', verify: 'On hold', missing: 'No receipt', unknown: 'Unknown' },
        dispatch: 'Dispatch mode',
        dispatchRestart: 'The running plugin has not loaded dispatch settings. Wait for active tasks to finish, then quit and reopen DeepSeek Harness. If settings are still missing, check the Valley Queue version.',
        dispatchModes: { serial: 'Serial', limited: 'Limited', staggered: 'Staggered' },
        dispatchHints: {
          serial: 'Run one at a time, even after a failure.',
          limited: 'Extra tasks wait. Active tasks keep running.',
          staggered: 'Start on schedule. Tasks can overlap.',
        },
        dispatchLimit: 'Concurrency limit',
        dispatchSingle: 'Fixed at 1', dispatchUnlimited: 'No limit',
        dispatchShort: n => 'Limit ' + n,
        dispatchHeld: 'Waiting',
        dispatchLess: 'Decrease concurrency limit', dispatchMore: 'Increase concurrency limit',
        dispatchSaved: 'Dispatch settings saved',
        dispatchTemporary: 'These settings apply until the plugin reloads.',
        dispatchInvalid: 'Enter a positive whole number.',
        dispatchWarning: 'Dispatch status unavailable. Check the host schedule and sessions. The queue will retry.',
        dispatchCheck: 'Could not verify dispatch settings. Your choices are here. Refresh and check before saving again.',
        dispatchStatus: 'Queue-wide dispatch status', dispatchCap: 'Limit', dispatchPending: 'Saving and checking dispatch settings…',
        dispatchFull: 'At capacity. Waiting for a running task to free a slot.',
        dispatchQueue: 'Waiting in schedule order for a slot and an off-peak window.',
        dispatchSync: 'Checking the waiting reservations.',
        dispatchImpact: 'After saving', dispatchReduced: 'Running tasks continue. Dispatch resumes below the new limit.',
        dispatchRaised: 'Open slots follow reservation order and off-peak hours.',
        dispatchUncapped: 'No concurrency cap. Waiting tasks still follow the off-peak schedule.',
        dispatchStored: n => 'Keep ' + n + ' for the next time you use Limited mode.',
        dispatchNoChange: 'The number of tasks that can run at once stays the same.',
        dispatchUnknown: 'Running count unavailable. Refresh to check again.',
        activity: { review: 'Check', running: 'Running', held: 'Waiting for a slot', waiting: 'Needs input', completed: 'Completed', failed: 'Execution issue', pending: 'Pending', done: 'Session ended', notFound: 'Session not found', loading: 'Loading' },
        activityClear: 'Clear filter',
        receiptNote: {
          held: 'Starts when a slot is available, at the scheduled time or a later off-peak time.',
          syncing: 'Delivered. The session status will update automatically.',
          pending: 'Delivered. Waiting for a response from the session.',
          waiting: 'Open the session to answer a question or approve a request.',
          completed: 'The host confirmed that the turn completed. Open the session to check the result.',
          failed: 'The turn failed or was interrupted. Check the session before trying again.',
          done: 'The session stopped running. Open it to check the result.',
          notFound: 'The host delivered the task but cannot find its session. The outcome cannot be verified. Any recorded charges remain visible.',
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

        statusActive: 'Awaiting delivery',
        statusPaused: 'Paused',
        statusEnded: 'Ended',

        emptyAllTitle: 'The queue is empty',
        emptyAllBody: 'Tasks start at staggered times during off-peak hours. Keep the host running.',
        emptyAllCta: 'Add the first task',
        emptyLiveTitle: 'No pending tasks',
        emptyLiveBody: 'New tasks start at staggered times in the next available off-peak slots.',
        emptyLiveCta: 'Add task',
        emptyEndedTitle: 'No task history yet',
        emptyEndedBody: 'Once a schedule ends, check the session status and available costs here.',
        searchTasks: 'Search tasks', findTask: 'Search tasks by keyword', clearSearch: 'Clear search', noMatch: 'No matching tasks',
        searchHint: 'Combine words from titles, instructions, workspaces, models or task IDs. Press Enter for the first result and use the arrow keys to browse.',
        matchSource: { prompt: 'Instructions', workspace: 'Workspace', path: 'Path', model: 'Model', id: 'Task ID' },
        matchIn: names => 'Matched · ' + names.join(', '),
        confirmArchive: 'Confirm archive', confirmRestore: 'Confirm restore',
        noMatchHint: 'Try another keyword or clear the search to see all tasks in this view.',
        scopeHint: 'Keep your search and switch to a view with matches.',
        scopeMatches: (scope, n) => (n === 1 ? '1 match in ' : n + ' matches in ') + (scope === 'archive' ? 'Archived' : 'All tasks'),
        matches: n => n === 1 ? '1 match' : n + ' matches', archivedTab: 'Archived',
        archiveEmpty: 'No archived records', archiveHint: 'Use Select in History to archive ended records.',
        allArchived: 'History is archived', allArchivedHint: 'Use Archived to view or restore these records. Costs stay unchanged.',
        bulkStart: 'Select', bulkFinish: 'Done selecting', bulkSelect: name => 'Select record · ' + name,
        bulkCount: n => n + ' selected', selectAllHistory: 'Select all eligible', deselectAllHistory: 'Deselect all',
        bulkEligible: 'Only ended records with a confirmed status can be selected.', bulkArchive: 'Archive', bulkRestore: 'Restore', bulkDelete: 'Delete records',
        bulkNoVersion: 'Some records lack version information and cannot be deleted in bulk.',
        archiveQuestion: n => 'Archive the selection (' + n + ')? This hides it on this device only. Costs stay unchanged. Restore it from Archived.',
        restoreQuestion: n => 'Move the selection (' + n + ') back to History? This will not run the tasks again.',
        deleteHistoryQuestion: n => 'Permanently delete the selection (' + n + ')? Sessions will remain. Spending totals may change. This cannot be undone.',
        archiveSaved: n => 'Archived locally (' + n + ')', archiveRestored: n => 'Restored to history (' + n + ')',
        undoArchive: 'Undo', undoLimit: 'Undo within eight seconds or restore later from Archived.',
        archiveChanged: 'Archived records have changed. Check the latest list.',
        archiveFailed: 'Cannot save this archive. Check browser storage permissions.',
        historyChanged: 'Records or session status changed. Select again.',
        historyDeleted: n => 'Deleted history records (' + n + '). Sessions kept.',
        historyUnconfirmed: 'Removal could not be confirmed. Refresh and check History.',
        outcomeTitle: { clear: 'Clear results', history: 'History deletion results', repair: 'Rescheduling results' },
        outcomeState: { done: 'Completed', skipped: 'Skipped', failed: 'Failed', unknown: 'Unconfirmed' },
        outcomeKept: n => 'Unchanged ' + n, dismissOutcome: 'Dismiss results', locateTask: 'Locate task',
        outcomeUnknown: 'Incomplete response. Check the latest task status.', unnamedTask: 'Untitled task',
        outcomeFilters: 'Filter by result',
        outcomeAdvice: {
          unknown: 'Refresh and check the host records before repeating the action.',
          repair: 'Compare the latest reservation with the host schedule to see if it moved.',
          delivery: 'Check the original session for delivery first.',
          capacity: 'Check upcoming off-peak windows and available slots.',
          budget: 'Check today’s balance and budget settings.',
          changed: 'Review the current task status before acting.',
          history: 'Check the session and its history before selecting again.',
          failed: 'Check the host connection and task details before retrying.',
        },
        priorSlot: 'Before', newSlot: 'After', firstSlot: 'First assignment',
        shiftUnits: ['d', 'h', 'min', 's'],
        shiftedBy: (earlier, duration) => duration + (earlier ? ' earlier' : ' later'),
        scopeNote: 'Re-seating and clearing affect the entire queue. Exit the filter first.',
        fullQueue: 'View full queue',
        manageScope: n => 'These actions cover all pending tasks. Eligible to clear: ' + n + '.',
        batchPending: { repair: 'Checking and adjusting the schedule…', clear: 'Clearing pending tasks…', history: 'Deleting selected records…' },

        footConnected: 'Connected · Auto-refresh',
        footChecking: 'Syncing…',
        refreshRate: n => `Updates about every ${n} seconds and when you return to this window.`,
        syncFailed: 'Sync failed',
        stateUnavailable: 'Could not load the queue',
        stale: 'Showing data from the last successful sync',
        syncBeforeChanges: 'Retry sync before changing the queue.',
        repairUnconfirmed: 'Rescheduling could not be confirmed. Check the latest schedule before retrying.',
        clearUnconfirmed: 'The clear operation could not be confirmed. Check the latest list before retrying.',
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
        sessionUnavailable: 'This host cannot open sessions directly. Open it from the session list.',
        sessionOpenFailed: 'Could not open the session. Try again or open it from the session list.',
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
        workspaceCheck: 'Could not verify the workspace. Your folder and name are saved here. Check the list before creating it again.',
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
        workspacePending: 'Create and select the workspace or cancel workspace creation before queuing.',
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
        onTimeLabel: 'Scheduled & delivered',
        sessionLabel: 'Target session',
        neverDelivered: 'No receipt',
        receipt: { running: 'Running', pending: 'Pending', done: 'Session ended', notFound: 'Session not found', unknown: 'State unknown' },
        pausedNote: 'rescheduled on resume',

        retaskTitle: 'Model / permission',
        retaskSave: 'Save',
        retaskCancel: 'Cancel',
        retaskHint: 'Only changes the session this task runs in — its queue slot stays put.',
        retaskSame: 'Same as now, nothing changed',
        retaskSaved: 'Execution identity updated',
        editText: 'Edit task',
        followup: 'Add follow-up', followupValley: 'Off-peak', followupNow: 'Send now',
        followupMode: 'Delivery time', followupAt: 'Expected delivery', followupSend: 'Send message',
        followupHint: 'Continue in the same session, workspace and execution identity. If busy, the session queues your message.',
        followupPrice: 'Deliver now. Peak rates may apply.',
        followupSent: 'The original session accepted the follow-up',
        followupScheduled: when => 'Follow-up scheduled for ' + when,
        followupTarget: 'Follow up on', followupPrompt: 'What should the session do next?',
        sharedCost: 'Shared bill',
        editHint: 'Change the name and instructions. The schedule and identity stay the same.',
        editSave: 'Save changes',
        editSaved: 'Task updated. Schedule unchanged.',
        editChanged: 'The task changed. Your draft is here. Review the latest version.',
        editCompare: 'Review task changes', editLatest: 'Latest task', editDraft: 'Your draft',
        editCopy: 'Copy draft', editCopyHint: 'Copies the title, instructions and attachment paths.',
        editCopyManually: 'Press Ctrl+C or ⌘C in the draft box to copy.',
        editReload: 'Reload task', editReplace: 'Replace draft', editKeep: 'Keep draft',
        editReplaceHint: 'Replace your draft with the latest task? Unsaved changes will be lost.',
        editUnavailable: 'This task is no longer editable. You can copy your draft.',
        editAgain: 'The task changed again. Review it before replacing your draft.',
        editReloaded: 'Latest task loaded. You can continue editing.',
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
        attachments: 'Task files', addFiles: 'Add files', removeFile: name => 'Remove attachment ' + name,
        replaceFile: name => 'Replace attachment ' + name, replaceOne: 'Replace',
        checkFiles: 'Recheck', checkingFiles: 'Checking files…',
        filesUnverified: 'Unable to check files. Verify that these paths will be accessible at run time.',
        missingFile: 'File missing or moved', unreadableFile: 'File cannot be read',
        fixFiles: 'Replace or remove unavailable files.',
        copyTask: 'Duplicate task', copiedTask: 'Duplicate as a new task',
        copyHint: 'This starts a new conversation. Review the workspace and identity.',
        keepEditing: 'Keep editing', discardDraft: 'Discard changes', discardQuestion: 'Discard your unsaved changes?',
        verifyAbsent: 'Checked, not submitted', verifySent: 'Submitted, clear draft',
        submitting: 'Queuing…', sending: 'Sending…', savingTask: 'Saving…',
        pathHint: 'Only paths are saved. The task needs access to the original files when it runs.',
        filesUnavailable: 'This host cannot provide local file paths. Adding files is unavailable.',
        fileMissing: 'Could not get a file path. No files were added. Select again or dismiss this message to continue.',
        dismissFileError: 'Discard this file selection',
        tooLarge: 'Shorten the task instructions or file paths and try again.',
        fileHeading: 'Task files (Read these files first when the task runs. If a file is unavailable, report the path and reason. Do not guess its contents.)',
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
        footLeft: amount => `${amount} left today`,
        footFull: 'Window and queue are both full',

        removeQuestion: name => 'Remove “' + name + '” from the queue?',
        deleteQuestion: name => 'Delete the record for “' + name + '”?',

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
        repairFailed: why => `Nothing re-seated: ${why}`,
        repairNone: 'Nothing re-seated: no task needed moving',
        repairKept: n => `Checked ${n} tasks, all still in a valid off-peak window`,
        repairNoCode: 'Nothing needed moving',

        added: when => `Queued for ${when}`,
        refreshed: 'Refreshed · up to date',
        cancelled: 'Removed',
        cancelledMany: n => `Removed ${n} tasks`,
        paused: 'Paused',
        resumed: 'Resumed',
        resumeShift: 'Resumed and rescheduled', dismissShift: 'Dismiss time comparison',
        resumedMoved: when => `Resumed, now ${when}`,
        cleared: n => `Cleared ${n} waiting tasks`,
        clearFailed: why => `Clear failed: ${why}`,
        clearEmpty: 'Nothing waiting to clear',
        removalUnavailable: 'Cannot verify task versions. Wait for active tasks to finish, restart DeepSeek Harness and confirm again.',
        cancelFailed: 'Could not remove that task',
        requestFailed: 'Request failed',
        actionFailed: 'Action failed',

        errors: {
          queue_full: 'The queue is full',
          dispatch_full: 'Concurrency limit reached. Wait for a task to finish or schedule for off-peak hours.',
          dispatch_changed: 'Dispatch settings changed elsewhere. Reopen to review them.',
          dispatch_save_failed: 'Could not save dispatch settings. Try again.',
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
          queue_changed: 'The queue changed. Nothing was deleted. Review the latest tasks and confirm again.',
          removal_unconfirmed: 'Could not verify the deletion. Check the latest list before trying again.',
          edit_unconfirmed: 'The update could not be confirmed. Check the task before trying again.',
          quote_changed: 'The confirmation expired or pricing or budget changed. Review the task again.',
          start_collision: 'Too close to another start. The original reservation is unchanged.',
          budget_day_change: 'The daily budget is about to reset. Check again after the reset.',
          pricing_changed: 'Pricing rules changed. Review the updated times before resubmitting your draft.',
          followup_changed: 'The original delivery changed. Reopen the task to check its session.',
          followup_unavailable: 'This session was removed, archived or cannot accept follow-ups.',
          followup_unconfirmed: 'Could not verify this session. Check the original conversation and try again.',
          followup_uncertain: 'Delivery is unconfirmed. Check the conversation and the queue before submitting again.',
          followup_identity: 'Follow-ups keep the original session’s model and permissions.',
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
          task_changed: 'The task changed. Check it again.', history_changed: 'The record or session status changed.',
          not_queued: 'not in the queue',
          not_found: 'no such task',
          ended: 'already ended',
          already_paused: 'already paused',
          already_active: 'already waiting',
          capacity_exceeded: 'no seat in the window',
          invalid_id: 'invalid id',
          not_deleted: 'Deletion could not be confirmed.',
          schedule_conflict: 'The schedule has changed.',
        },
      },
    }
    // Scoped to the queue. The swatches reuse the same color stops as the panel.
    const STYLES = `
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
  --r-card:17px;--r-md:10px;--r-sm:7px;
  --card-edge:linear-gradient(165deg,#fff3,#ffffff14 54%,#ffffff0c);
  --card-shadow:0 1px 2px #0002,0 8px 24px -14px #0007;
  --sheet-shadow:inset 0 1px #ffffff08,0 2px 4px -2px #0002,0 14px 34px -20px #0006;
  --tint:color-mix(in srgb,var(--accent) 10%,transparent);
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
  /* Switch inherited colors once. Interpolating them invalidates every task row per frame. */
}
.vq-page[data-theme="light"]{
  color-scheme:light;--glass:rgba(255,255,255,.83);--veil:color-mix(in srgb,var(--ink) 27%,transparent);
  --card-edge:linear-gradient(165deg,color-mix(in srgb,var(--ink) 15%,transparent),
    color-mix(in srgb,var(--ink) 9%,transparent) 54%,var(--line));
  --card-shadow:0 1px 2px color-mix(in srgb,var(--ink) 5%,transparent),
    0 10px 20px -12px color-mix(in srgb,var(--accent) 18%,transparent);
  --sheet-shadow:inset 0 1px #fffa,0 2px 3px -2px color-mix(in srgb,var(--ink) 6%,transparent),
    0 13px 32px -18px color-mix(in srgb,var(--ink) 12%,transparent);
  --control:var(--menu);--control-edge:color-mix(in srgb,var(--ink) 19%,transparent);
  --selected:color-mix(in srgb,var(--vq-b) 12%,var(--menu));
  --line:color-mix(in srgb,var(--ink) 12%,transparent);--line-2:color-mix(in srgb,var(--ink) 21%,transparent);
  --amber:#734817;--amber-dot:#e8932b;--mint:#08654e;--mint-dot:#079977;--red:#b43838;
  --btn-primary-ink:#fff;--shadow-pop:0 30px 70px -24px rgba(18,21,24,.35);
}
.vq-page *{box-sizing:border-box}
.vq-page{scrollbar-color:color-mix(in srgb,var(--accent) 38%,var(--panel)) transparent;accent-color:var(--accent)}
.vq-page :focus-visible{outline:2px solid var(--link);outline-offset:2px;border-radius:6px;scroll-margin-block:5px}
.vq-page .vq-num{font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.vq-app{position:relative;width:100%;min-height:100%;padding:26px clamp(12px,3%,34px) 48px;container:vqapp/inline-size;
  --unit:13px;--title:15px;--gap:16px;--rule:color-mix(in srgb,var(--ink) 9%,transparent);
  background:radial-gradient(ellipse 73% 330px at 4% 0,color-mix(in srgb,var(--vq-b) 6%,transparent),transparent),
    radial-gradient(ellipse 65% 400px at 105% 0,color-mix(in srgb,var(--vq-d) 4%,transparent),transparent)}

/* Header and palette picker */
.vq-topbar{display:flex;align-items:center;gap:12px 22px;padding-bottom:20px;flex-wrap:wrap}
.vq-h1{margin:0;display:flex;align-items:center;gap:9px;font-size:23px;font-weight:650;letter-spacing:-.01em;line-height:1.25}
.vq-mark{flex:none;transition:transform .32s var(--ease)}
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
  --bevel:inset 0 1px #ffffff38,inset 0 -1px #0002,0 1px 2px #0001;
  border:0;color:var(--btn-primary-ink);box-shadow:var(--bevel),0 4px 10px -4px color-mix(in srgb,var(--vq-b) 38%,transparent)}
.vq-btn--primary:enabled:hover{background-position:95% 50%;box-shadow:var(--bevel),0 5px 14px -4px color-mix(in srgb,var(--vq-b) 46%,transparent)}
.vq-btn--primary:enabled:hover svg{animation:vqTip .33s var(--ease)}
@keyframes vqTip{0%,100%{transform:none}45%{transform:rotate(-13deg) scale(1.14)}}
.vq-btn--ghost{border-color:transparent;color:var(--ink-2)}
.vq-btn--ghost:hover{color:var(--link)}
.vq-page .vq-report{font-size:12.5px;white-space:nowrap;text-decoration:none;padding:0 9px}
.vq-report svg{transition:transform .18s var(--ease)}
.vq-report:hover svg{transform:translateY(-1px)}
.vq-btn--icon{width:34px;padding:0;border-color:transparent;color:var(--ink-2)}
.vq-btn--icon:hover{color:var(--ink);background-color:var(--panel-hover)}
.vq-btn svg{width:16px;height:16px;flex:none}
.vq-page button:enabled:active{transform:scale(.98)}
.vq-page :is(.vq-task,.vq-line-title,.vq-group-head,.vq-pin-toggle):enabled:active{transform:none}
/* Infinite on purpose: the icon has to keep turning for however long the read
   takes, and the panel stops it on a whole turn so the arrow never snaps back. */
.vq-spin{animation:vqSpin .7s linear infinite}
@keyframes vqSpin{from{transform:rotate(0)}to{transform:rotate(360deg)}}

.vq-msg{margin:0 0 16px;font-size:12.5px;color:var(--ink-2);display:flex;align-items:center;gap:6px}
.vq-msg[data-tone="error"]{color:var(--red)}

/* The scenery is shared with the task dialog. */
.vq-grid{
  position:relative;isolation:isolate;overflow:hidden;display:grid;min-width:0;
  border-radius:var(--r-card);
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
.vq-dialog-head:has(>.vq-scene){padding-bottom:39px}
:is(.vq-grid,.vq-dialog-head):has(>.vq-scene)::before{content:none}
.vq-scene{--art:42px;position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.vq-scene svg{display:block;position:absolute;bottom:0;left:0;width:100%;max-width:none;height:var(--art)}
.vq-dialog-head .vq-land{animation:vqDawn .55s var(--ease)}
@keyframes vqDawn{from{transform:translateY(6px);opacity:.5}to{transform:none;opacity:1}}

.vq-scene[data-scene="island"]{
  --water:#1a5b70;--foam:#8ce8e4;--coast:#20505c;--palm:#0b313e;--sand:#346871;--glint:#ffe7ae;
  background:
    radial-gradient(ellipse 19% var(--art) at var(--moon-x,68%) 94%,#eec58969,transparent 88%),
    radial-gradient(ellipse 70% calc(2 * var(--art)) at 26% 106%,#3abbb6b8,transparent),
    linear-gradient(121deg,#192e47,#163c47 54%,#1c3740)}
.vq-page[data-theme="light"] .vq-scene[data-scene="island"]{
  --water:#68ced5;--foam:#e0fffa;--coast:#6bbac4;--palm:#147778;--sand:#f8d295;--glint:#ffb33e;
  background:
    radial-gradient(ellipse 26% calc(2 * var(--art)) at var(--moon-x,68%) 96%,#ffefc6 4%,transparent 84%),
    radial-gradient(ellipse 72% 125% at 10% 112%,#78dcdd94,transparent),
    linear-gradient(120deg,#d5ebff,#dcf7f4 57%,#c1f1df)}
.vq-scene .vq-palms,.vq-scene .vq-moonlight{width:auto;left:24%;transform:translateX(-50%)}
.vq-scene .vq-moonlight{left:var(--moon-x,68%)}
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
/* The horizon stays fixed while the sun and three ridge layers move independently. */
@media (prefers-reduced-motion:no-preference){
  .vq-scene[data-scene="sunset"]::before{transition:transform 1s var(--ease),box-shadow 1.1s var(--ease)}
  .vq-scene[data-scene="sunset"]::after{content:"";position:absolute;z-index:-1;
    left:var(--horizon);bottom:0;width:62%;height:calc(var(--glow) * 1.9);pointer-events:none;
    background:radial-gradient(ellipse at 50% 100%,var(--halo),transparent 71%);
    opacity:0;transform:translateX(-50%) scale(.6,.8);transform-origin:center bottom;
    transition:opacity .9s var(--ease),transform 1.3s var(--ease)}
  .vq-scene[data-scene="sunset"] .vq-land path{transform-origin:center bottom;transform-box:view-box;
    transition:transform 1.2s var(--ease)}
  .vq-dialog-head .vq-scene[data-scene="sunset"]{--sun-lift:-16%}
  :is(.vq-grid,.vq-dialog-head):hover>.vq-scene[data-scene="sunset"]::before{
    transform:translate(-50%,var(--sun-lift,-36%)) scale(1.05);box-shadow:0 0 var(--glow) 9px var(--halo)}
  :is(.vq-grid,.vq-dialog-head):hover>.vq-scene[data-scene="sunset"]::after{
    opacity:.88;transform:translateX(-50%) scale(1.12,1.06)}
  :is(.vq-grid,.vq-dialog-head):hover>.vq-scene[data-scene="sunset"] .vq-land path:nth-child(1){transform:translateX(-.45%) scale(1.012,1.08)}
  :is(.vq-grid,.vq-dialog-head):hover>.vq-scene[data-scene="sunset"] .vq-land path:nth-child(2){transform:translateX(.8%) scale(1.02,1.04)}
  :is(.vq-grid,.vq-dialog-head):hover>.vq-scene[data-scene="sunset"] .vq-land path:nth-child(3){transform:translateX(-1.25%) scale(1.03,1.02)}
}
/* Canvas landscapes share the existing SVG fallback until the first frame is ready. */
.vq-scene .vq-landscape{display:none;position:absolute;inset:auto 0 0;width:100%;max-width:none;pointer-events:none}
.vq-panorama{position:absolute;inset:0;overflow:hidden;border-radius:inherit;z-index:-1;pointer-events:none}
.vq-panorama canvas{display:none;position:absolute;bottom:0;left:0;width:100%;max-height:100%}
.vq-panorama[data-drawn]{background:var(--scene-sky)}
.vq-panorama[data-drawn] canvas{display:block}
/* Preserve the horizon near the join, then quiet the background under the figures and graph. */
.vq-panorama[data-drawn]::after{content:"";position:absolute;inset:0;
  background:linear-gradient(0deg,color-mix(in srgb,var(--scene-sky) 83%,transparent),transparent 25%),
    linear-gradient(90deg,transparent,color-mix(in srgb,var(--scene-sky) 27%,transparent) 48%)}
.vq-page[data-theme="light"] .vq-panorama[data-drawn]::after{
  background:linear-gradient(0deg,#fffffff2,transparent max(52px,33%)),linear-gradient(90deg,transparent,#ffffff50 45%)}
.vq-page[data-palette="island"] .vq-panorama[data-drawn]::after{
  background:linear-gradient(0deg,color-mix(in srgb,var(--scene-sky) 42%,transparent),transparent 23%),
    linear-gradient(90deg,transparent,color-mix(in srgb,var(--scene-sky) 17%,transparent) 64%)}
.vq-page[data-theme="dark"][data-palette="island"] .vq-panorama[data-drawn]::after{
  background:linear-gradient(0deg,#11283fa6,#11283f7a 19px,transparent max(34px,var(--sea-offset,40px))),
    linear-gradient(90deg,transparent,#11283f26 64%)}
.vq-scene[data-drawn] .vq-landscape{display:block}
.vq-scene[data-drawn] :is(svg,.vq-bloom),.vq-scene[data-drawn]::before,.vq-scene[data-drawn]::after{display:none}
.vq-page[data-theme] :is(.vq-grid,.vq-dialog-head) .vq-scene[data-scene][data-drawn]{background:var(--scene-sky)}
.vq-page[data-palette="island"]{--scene-sky:#11283f}
.vq-page[data-palette="aurora"]{--scene-sky:#0a142f}
.vq-page[data-palette="sunset"]{--scene-sky:#303352}
.vq-page[data-theme="light"][data-palette="island"]{--scene-sky:#d6ecff}
.vq-page[data-theme="light"][data-palette="aurora"]{--scene-sky:#d7e5fd}
.vq-page[data-theme="light"][data-palette="sunset"]{--scene-sky:#f0ebff}
.vq-fold{display:grid;grid-template-rows:1fr;grid-column:1/-1;min-width:0}
.vq-fold[hidden]{display:none}
.vq-fold[data-closing]{grid-template-rows:0fr;opacity:0}
.vq-fold-body{display:flow-root;min-width:0;min-height:0}
.vq-fold:is([data-folding],[data-closing])>.vq-fold-body{overflow:clip}
.vq-window>.vq-fold{order:1}
.vq-hero{display:grid;grid-template-columns:1fr 1fr 1.1fr;margin-top:var(--card-gap);
  --stat-ink:color-mix(in srgb,var(--ink) 45%,var(--ink-2));padding:14px 0;background:var(--panel);border:1px solid var(--line);
  border-radius:var(--r-card)}
.vq-overview [hidden]{display:none}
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
.vq-editor.vq-budget-edit{margin-top:clamp(10px,1.05cqw,16px);animation:none}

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
.vq-charts,.vq-overview{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(305px,1fr);gap:clamp(10px,1.05cqw,16px)}
.vq-dates[open] > div{animation:vqRowIn .3s var(--ease)}
.vq-chart{display:flex;flex-direction:column;min-width:0;padding:16px clamp(14px,2cqw,22px) 14px;
  border:1px solid var(--line);border-radius:var(--r-card);color:var(--ink-2);
  background:linear-gradient(130deg,color-mix(in srgb,var(--vq-b) 4%,transparent),transparent 65%),var(--panel)}
.vq-page[data-theme="dark"][data-palette="island"] :is(.vq-chart,.vq-settings-bar){--panel:#07232c}
.vq-chart-head,.vq-chart-caption{display:flex;align-items:center;gap:5px 12px;flex-wrap:wrap}
.vq-chart-head{min-height:24px;overflow-wrap:anywhere}
.vq-chart-head h3{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;color:var(--ink);margin:0}
.vq-chart-head .vq-hero-date{margin:0;font-size:12px;padding-left:12px;border-left:1px solid var(--line-2)}
.vq-chart-head .vq-legend,.vq-chart-head strong{margin-left:auto}
.vq-chart-head svg{color:var(--link);stroke-width:2}
.vq-chart-caption{color:var(--ink-3);font-size:11.5px;margin-top:auto;padding-top:12px;overflow-wrap:anywhere}
.vq-chart-caption>span:last-child{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.vq-chart-caption svg{flex:none}
.vq-chart-caption strong{color:var(--mint);font-weight:550}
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
/* Only the off-peak segments carry the subtle light bands. Keep the peak hatching,
   the current-time pin and the tooltip positioning independent of this layer. */
.vq-seg[data-tier="valley"]{background:var(--valley-ramp) var(--pos) 50% / 2400% 100%}
.vq-seg[data-tier="valley"]::before{content:"";display:block;width:100%;height:100%;border-radius:inherit;
  pointer-events:none;opacity:.68;
  background:radial-gradient(ellipse 68% 46% at 44% 79%,transparent 79%,#fff6 88%,transparent 97%)
      calc(var(--pos) * 6) 50% / 430% 100%,
    radial-gradient(ellipse 66% 45% at 47% 21%,transparent 76%,#fff7 84%,transparent 100%)
      calc(var(--pos) * 8) 50% / 350% 100%,
    linear-gradient(169deg,transparent 29%,#fff3 40%,transparent 55%) calc(var(--pos) * 5) 50% / 480% 100%}
.vq-page[data-palette="aurora"] .vq-seg[data-tier="valley"]::before{
  background:linear-gradient(124deg,transparent 10%,#fff7 19%,transparent 25% 42%,#fff4 47%,transparent 54%),
    radial-gradient(ellipse 68% 50% at 48% 0%,transparent 75%,#fffc 84%,transparent 100%)
      calc(var(--pos) * 6) 50% / 430% 100%;
  opacity:.32}
.vq-page[data-palette="sunset"] .vq-seg[data-tier="valley"]::before{
  background:radial-gradient(ellipse 70% 52% at 53% 99%,#fff4 62%,transparent 92%)
      calc(var(--pos) * 5) 50% / 480% 100%,
    linear-gradient(168deg,transparent 30%,#ffedda66 48%,transparent 62%) calc(var(--pos) * 7) 50% / 390% 100%}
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
.vq-schedule,.vq-spend-stats{margin:12px 0 0;padding:12px 0 0;border-top:1px solid var(--line)}
.vq-schedule{display:grid;gap:7px;grid-template-columns:clamp(76px,8cqw,112px) minmax(0,1fr)}
.vq-rule{display:grid;grid-template-columns:subgrid;grid-column:1/-1;line-height:19px}
.vq-rule dt,.vq-spend-stats dt{color:var(--ink-3)}
.vq-rule dd{display:flex;gap:4px 16px;flex-wrap:wrap;align-items:baseline;margin:0;color:var(--ink);overflow-wrap:anywhere}
.vq-rule dd>span{white-space:nowrap}
.vq-rule dd>span:only-child{white-space:normal}
.vq-dates{display:contents}
.vq-dates summary{color:var(--link);gap:3px;width:fit-content;font-size:11.5px}
.vq-dates > div{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--ink-2);font-size:11.5px;padding:4px 0;flex-basis:100%}
.vq-spend .vq-chart-head svg{stroke-width:3}
.vq-spend .vq-chart-head strong{font-size:14px;color:var(--ink);font-weight:600}
.vq-spend-plot,.vq-spend-state{min-height:84px;display:flex}
.vq-spend-plot{flex-direction:column;justify-content:flex-end}
.vq-spend-state{align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;padding:10px 0 3px}
.vq-spend-state [role="status"]{display:grid;gap:4px;flex:1 1 148px;font-size:12px;color:var(--ink-3)}
.vq-spend-state strong{color:var(--ink);font-weight:550;font-size:14px}
.vq-spend-state .vq-btn{height:32px;font-size:12px;color:var(--link);background:var(--panel-hover);padding-inline:10px}
.vq-empty-spend{text-align:center;color:var(--ink-3);margin:auto;font-size:12px}
.vq-spark{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.vq-day{min-width:0;position:relative;text-align:center;font-size:11px;line-height:16px;color:var(--ink-3)}
.vq-day[data-today]{color:var(--link);font-weight:650}
.vq-day::after{left:50%;bottom:calc(100% + 4px)}
.vq-day:first-child::after{left:0;transform:none}
.vq-day:last-child::after{left:auto;right:0;transform:none}
.vq-day-track{position:relative;display:flex;align-items:flex-end;justify-content:center;height:53px;margin-bottom:7px}
.vq-day-track::before{position:absolute;content:"";bottom:0;width:80%;height:2px;border-radius:3px;background:var(--line-2)}
.vq-day[data-today] .vq-day-track::before{background:var(--link)}
.vq-day[data-incomplete] .vq-day-track::before{background:repeating-linear-gradient(90deg,var(--ink-3) 0 3px,transparent 3px 6px)}
.vq-spark[data-empty] .vq-day-track{height:2px}
.vq-spark[data-empty]{margin-top:2px}
.vq-sb{width:65%;max-width:32px;min-height:3px;border-radius:5px 5px 1px 1px;transform-origin:bottom;
  background:linear-gradient(170deg,var(--vq-c),var(--vq-b) 52%,var(--vq-a));transition:height .32s var(--ease)}
.vq-insights:not([hidden]) .vq-sb{animation:vqBar .42s var(--ease)}
.vq-day[data-today] .vq-sb{background:linear-gradient(170deg,var(--vq-e),var(--vq-d),var(--vq-c))}
.vq-page[data-theme="dark"][data-palette="sunset"] .vq-day:not([data-today]) .vq-sb{
  background:linear-gradient(165deg,#b2a0cc,#767fb4)}
@keyframes vqBar{from{transform:scaleY(0)}to{transform:scaleY(1)}}
.vq-spend-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));font-size:12px}
.vq-spend-stats>div{padding-block:4px}
.vq-spend-stats>div+div{border-left:1px solid var(--line-2);padding-left:clamp(12px,2cqw,30px)}
.vq-spend-stats dd{margin:5px 0 0;font-size:18px;line-height:1.35;font-weight:600;color:var(--ink);overflow-wrap:anywhere}
.vq-spend-stats small{font-size:12px;color:var(--ink-2);font-weight:400}
.vq-spend-stats small+small::before{content:" · "}


/* ---- queue card (§4.4) ---- */
.vq-queue-head{display:flex;align-items:center;gap:16px;flex-wrap:wrap;border-bottom:1px solid var(--line-2)}
.vq-queue-title{margin:0;padding-right:16px;border-right:1px solid var(--line-2);font-size:15px;font-weight:600;letter-spacing:-.01em}
.vq-tab{display:inline-flex;align-items:center;justify-content:center;
  border:0;background:transparent;color:var(--ink-2);font-family:inherit;cursor:pointer}
.vq-tab:hover{color:var(--link)}
.vq-tab .vq-c{font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.vq-tab[aria-selected="true"] .vq-c{color:var(--link)}
.vq-activity{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;padding:9px 0;border-bottom:1px solid var(--line-2)}
.vq-state{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;min-height:30px;border:1px solid transparent;border-radius:9px;
  cursor:pointer;background:transparent;color:var(--ink-2);font:inherit;font-size:12px;line-height:1.4}
:is(.vq-state,.vq-dispatch-counts) .vq-dot{background:var(--ink-3);width:6px;height:6px}
.vq-state[data-state="running"] .vq-dot,.vq-dispatch-counts [data-state="running"] .vq-dot{background:var(--mint)}
.vq-state[data-state="review"] .vq-dot{background:var(--amber-dot);box-shadow:0 0 0 3px color-mix(in srgb,var(--amber-dot) 16%,transparent)}
.vq-state[data-state="review"]{color:var(--amber)}
.vq-state:hover,.vq-state[aria-pressed="true"]{border-color:var(--line);color:var(--link);background:var(--selected)}
.vq-state strong{font-variant-numeric:tabular-nums;font-size:12.5px;font-weight:650}
.vq-activity .vq-link{font-size:12px}
.vq-trow .vq-k-status .vq-tag{max-width:100%;white-space:normal;overflow-wrap:anywhere;line-height:1.35}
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
.vq-tbody .vq-trow.is-open{border-radius:var(--r-md);
  background:linear-gradient(112deg,color-mix(in srgb,var(--vq-a) 4%,transparent),color-mix(in srgb,var(--vq-e) 3%,transparent)),
    color-mix(in srgb,var(--panel) 70%,var(--bg))}
/* Anchor the marker to the first grid row, even with a long prompt or diagnostics open. */
.vq-tbody .vq-trow::before{content:"";position:absolute;grid-row:1/2;left:4px;top:50%;translate:0 -50%;
  width:3px;height:22px;border-radius:4px;pointer-events:none;opacity:0;transform:scaleY(.2);
  transition:opacity .19s,transform .24s var(--ease);
  background:linear-gradient(180deg,var(--vq-a),var(--vq-b) 30%,var(--vq-c) 60%,var(--vq-d) 88%,var(--vq-e))}
.vq-tbody .vq-trow.is-open::before{transform:none;opacity:1}
@keyframes vqRowIn{from{opacity:0;transform:translateY(-5px)}to{opacity:1;transform:none}}
.vq-task{display:flex;align-items:center;gap:9px;min-width:0;border:0;padding:4px 0;min-height:33px;text-align:left;
  background:transparent;color:var(--ink);font:inherit;cursor:pointer}
.vq-task .vq-chev{flex:none;color:var(--ink-3);transition:transform .23s var(--ease),color .15s}
.vq-task[aria-expanded="true"] .vq-chev{transform:rotate(90deg);color:var(--link)}
.vq-task:hover{color:var(--link)}
.vq-tname,.vq-tid{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vq-trow.is-open .vq-tname{white-space:normal;overflow-wrap:anywhere;text-wrap:balance;line-height:1.55}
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
.vq-row-actions .vq-link:not(.vq-link--danger):enabled:hover svg{animation:vqTip .31s var(--ease)}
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
.vq-empty-art{display:block;width:min(168px,100%);margin:0 auto 12px}
.vq-empty-art>g{display:none}
.vq-page[data-palette="island"] .vq-mini-island,.vq-page[data-palette="aurora"] .vq-mini-aurora,
.vq-page[data-palette="sunset"] .vq-mini-sunset{display:inline}
.vq-empty h3{margin:0 0 8px;font-size:14.5px;font-weight:600}
.vq-empty p{margin:0 auto;font-size:12.5px;color:var(--ink-3);max-width:36ch;line-height:1.6;text-wrap:balance}
.vq-empty .vq-btn{margin-top:18px}
.vq-scopes{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;margin-top:16px}
.vq-page .vq-scopes .vq-btn{margin:0;min-width:0;max-width:100%;height:auto;white-space:normal;
  overflow-wrap:anywhere;line-height:1.4;padding:8px 12px}
.vq-scopes .vq-btn svg{flex:none}
.vq-page .vq-scopes .vq-scope-jump{border-color:var(--ring);background:var(--tint);color:var(--link)}
.vq-page .vq-scopes .vq-scope-jump:hover{background:var(--selected)}

.vq-queue-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 6px;
  border-top:1px solid var(--line);font-size:11.5px;color:var(--ink-3);flex-wrap:wrap}
.vq-foot-side{display:flex;align-items:center;gap:6px 12px;min-width:0;flex-wrap:wrap}
.vq-sync-status{display:inline-flex;align-items:center;gap:6px;color:var(--mint);white-space:nowrap}
.vq-sync-status[data-failed="true"]{color:var(--red)}
.vq-sync-status[data-failed="true"] .vq-dot{background:currentColor}
.vq-page .vq-sync-error{animation:none}
.vq-queue-foot .vq-sync{font-family:var(--font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.vq-foot-tools{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.vq-foot-tools .vq-link{font-size:12px;height:32px;gap:6px}
.vq-foot-tools .vq-link[aria-expanded="true"]:not(.vq-link--danger){color:var(--link);background:var(--selected)}
.vq-foot-tools .vq-link--danger:enabled{color:var(--red)}

/* Inline settings and confirmations inherit the panel's light/dark colors. */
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
/* Align the numeric fields and actions when budget and dispatch are open together. */
.vq-editor.vq-settings-bar{--settings-field:clamp(118px,11cqw,164px);display:grid;
  padding:16px clamp(14px,2cqw,22px);column-gap:clamp(12px,1.6cqw,24px);border-color:var(--line)}
.vq-settings-bar .vq-editor-actions{border-inline-start:1px solid var(--line-2);padding-inline-start:clamp(12px,1.5cqw,22px)}
.vq-settings-bar .vq-editor-actions .vq-btn{height:36px;font-size:13px;padding-inline:14px}
/* Keep the editable amount independent of the quick range's upper bound. */
.vq-editor.vq-budget-edit{grid-template-columns:clamp(232px,21cqw,290px) minmax(0,1fr) var(--settings-field) auto}
.vq-budget-edit .vq-editor-title label{font-size:14px}
.vq-budget-edit .vq-input,.vq-currency-sign{grid-area:1/1}
.vq-budget-edit .vq-input{min-width:0;padding-left:28px;font-size:14px;font-weight:550}
.vq-currency-sign{align-self:center;justify-self:start;color:var(--ink-3);margin-left:12px;pointer-events:none;z-index:1}
.vq-budget-range{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;
  font-size:12px;font-variant-numeric:tabular-nums;color:var(--ink-3);min-width:0;direction:ltr}
.vq-budget-range>span{line-height:28px;text-align:center}
/* The fill, ticks and amount use the native thumb's travel, excluding half its width at each end. */
.vq-range-control{position:relative;isolation:isolate;height:36px;min-width:0;--grip:var(--vq-c);--rim:#fffe;
  --rail:color-mix(in srgb,var(--track) 82%,var(--vq-c))}
.vq-page[data-palette="aurora"] .vq-range-control{--grip:var(--vq-a)}
.vq-page[data-theme="light"] .vq-range-control{--rim:color-mix(in srgb,var(--link) 95%,transparent);--rail:var(--track)}
.vq-range-track{position:absolute;inset:12px 18px;border-radius:9px;pointer-events:none}
.vq-range-track::before{content:"";position:absolute;inset:0 -12px;z-index:-1;border-radius:inherit;background:var(--rail)}
.vq-range-fill{height:100%;margin-left:-12px;width:calc(var(--fill) + 12px);border-radius:inherit;
  background:linear-gradient(90deg,var(--vq-a),var(--vq-b),var(--vq-c))}
.vq-range-track::after{content:"";position:absolute;inset:0;
  background:radial-gradient(circle at 25% 50%,#fffe 2px,#2343 2.6px,transparent 3px),
    radial-gradient(circle at 75% 50%,#fffe 2px,#2343 2.6px,transparent 3px)}
.vq-range-tag{position:absolute;z-index:1;left:var(--fill);bottom:23px;transform:translateX(-50%);opacity:0;
  display:flex;align-items:center;justify-content:center;gap:3px;height:18px;min-width:56px;white-space:nowrap;overflow:hidden;
  padding:0 7px;background:var(--link);border-radius:6px;color:var(--bg);font-weight:650;line-height:1.2}
.vq-range-tag>span{display:flex}
.vq-range-tag b{display:inline-block;font-weight:inherit}
.vq-range-control:is(:hover,:focus-within) .vq-range-tag{opacity:1}
.vq-range-control input{position:absolute;inset:0;width:100%;height:100%;min-width:0;cursor:pointer;
  margin:0;padding:0;border:none;background:transparent;touch-action:pan-y;
  --groove:linear-gradient(#172034 0 0);
  --thumb:var(--groove) calc(50% - 3px) center/2px 10px no-repeat,
    var(--groove) calc(50% + 3px) center/2px 10px no-repeat,
    linear-gradient(color-mix(in srgb,var(--grip) 38%,white),var(--grip));
  --glow:0 0 0 var(--halo-size,0px) var(--ring),0 0 12px color-mix(in srgb,var(--grip) 64%,transparent),0 1px 3px #0003}
@media (forced-colors:none){
  .vq-range-control input{appearance:none;-webkit-appearance:none}
  .vq-range-control input::-webkit-slider-runnable-track{height:12px;background:transparent;border:none}
  .vq-range-control input::-moz-range-track{height:12px;background:transparent;border:none}
  .vq-range-control input::-webkit-slider-thumb{-webkit-appearance:none;margin-top:-7px;box-sizing:border-box;
    width:36px;height:26px;border-radius:12px;border:1px solid var(--rim);background:var(--thumb);box-shadow:var(--glow);
    transition:box-shadow var(--grip-time,0s) var(--ease)}
  .vq-range-control input::-moz-range-thumb{box-sizing:border-box;
    width:36px;height:26px;border-radius:12px;border:1px solid var(--rim);background:var(--thumb);box-shadow:var(--glow);
    transition:box-shadow var(--grip-time,0s) var(--ease)}
}
@media (forced-colors:active){.vq-range-track{display:none}}
@media (prefers-reduced-motion:no-preference){.vq-range-control{--grip-time:.16s}}
.vq-range-control input:is(:hover,:focus-visible){--halo-size:3px}
.vq-range-control input:active{--halo-size:5px;cursor:grabbing}
.vq-range-control input:disabled{opacity:.6;cursor:default}
@media (prefers-reduced-motion:no-preference){
  .vq-range-tag b{animation:vqAmountRoll .17s var(--ease)}
  @keyframes vqAmountRoll{from{transform:translateY(var(--roll));opacity:.57}to{transform:translateY(0);opacity:1}}
  .vq-range-tag{transition:opacity .14s var(--ease)}
}
@container vqapp (max-width:820px){
  .vq-editor.vq-budget-edit{grid-template-columns:minmax(0,1fr) 118px auto;gap:16px 12px}
  .vq-budget-edit .vq-editor-title{grid-column:1/-1}
  .vq-budget-edit .vq-editor-actions{border:0;padding:0}
}
@container vqapp (max-width:570px){
  .vq-editor.vq-budget-edit{grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:13px}
  .vq-budget-range{grid-column:1/-1;margin-top:10px}
  .vq-budget-edit .vq-editor-actions .vq-btn{padding-inline:9px}
}
@container vqapp (max-width:285px){
  .vq-budget-edit .vq-amount,.vq-budget-edit .vq-editor-actions{grid-column:1/-1}
}
.vq-confirm,.vq-sync-error{--near:var(--red);--far:var(--vq-e);--glyph:var(--red);
  border-color:color-mix(in srgb,var(--red) 33%,var(--line))}
.vq-confirm{grid-column:1/-1;min-width:0;animation:none}
.vq-confirm .vq-editor-actions{max-width:100%;flex-wrap:wrap}
.vq-confirm .vq-editor-actions button{min-height:36px;height:auto;white-space:normal;overflow-wrap:anywhere}
.vq-confirm .vq-editor-title{font-weight:500;flex-basis:250px}
.vq-trow .vq-confirm{margin:0 0 4px}
.vq-trow .vq-confirm.vq-timing,.vq-history-tools+.vq-confirm.vq-timing{--near:var(--vq-a);--far:var(--vq-c);--glyph:var(--link);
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

/* ---- dialog (§4.5) ---- */
.vq-overlay{position:fixed;inset:0;z-index:50;background:var(--veil);backdrop-filter:blur(6px);
  display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;padding:16px}
.vq-overlay[inert]{pointer-events:none}
@keyframes vqFade{from{opacity:0}to{opacity:1}}
.vq-dialog{--pad:22px;--field-focus:color-mix(in srgb,var(--link) 50%,var(--vq-a));
  width:100%;max-width:552px;max-height:100%;display:flex;flex-direction:column;overflow:hidden;
  background:var(--panel);border:1px solid var(--line-2);border-radius:20px;box-shadow:0 1px 4px #0002,var(--shadow-pop)}
.vq-dialog-main{display:contents}
.vq-dialog-head{position:relative;isolation:isolate;overflow:hidden;flex:none;padding:18px var(--pad) 19px;
  border-bottom:1px solid var(--line)}
.vq-dialog-head:has(>.vq-scene)::after{content:"";position:absolute;inset:0;pointer-events:none;z-index:-1;
  background:radial-gradient(ellipse 90% 74% at 94% 0,color-mix(in srgb,var(--vq-b) 13%,transparent),transparent),
    linear-gradient(180deg,color-mix(in srgb,var(--panel) 36%,transparent),transparent 80%)}
.vq-dialog-head h2{display:flex;align-items:center;gap:9px;margin:0;font-size:19px;line-height:26px;font-weight:650;
  padding-right:36px;color:var(--ink)}
.vq-dialog-head h2 svg{color:var(--link);stroke-width:2}
.vq-dialog-head p{margin:5px 26px 0 0;font-size:12px;color:var(--ink-2);line-height:1.5}
.vq-dialog-close{position:absolute;top:14px;right:14px;width:32px;height:32px;display:grid;place-items:center;
  border-radius:50%;border:1px solid var(--line);background:color-mix(in srgb,var(--bg) 32%,transparent);
  color:var(--ink-2);cursor:pointer;transition:background .18s,color .18s}
.vq-dialog-close:hover{background:var(--panel-hi);color:var(--ink)}
.vq-plan{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:12px;margin:17px 0 0}
.vq-plan > div{min-width:0}
.vq-plan > div + div{padding-left:18px;border-left:1px solid var(--line-2)}
.vq-plan dt{font-size:12px;color:var(--ink-2)}
.vq-plan dd{font-size:16px;line-height:1.4;letter-spacing:-.01em;color:var(--ink);font-weight:600;margin:3px 0 0;overflow-wrap:anywhere}
.vq-dialog-body{padding:18px var(--pad);display:flex;flex-direction:column;gap:15px;min-height:0;
  overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scroll-padding:14px}
.vq-dialog-body > *{flex:none;min-width:0}
.vq-conflict{padding:12px;border-radius:12px;border:1px solid var(--amber-dot);background:var(--notice);
  color:var(--ink-2);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.vq-conflict h3{font-size:14px;color:var(--amber);font-weight:600;margin:0;display:flex;align-items:center;gap:6px}
.vq-conflict p{margin:7px 0 0}
.vq-conflict-fields{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.vq-conflict-fields label{display:grid;gap:4px;flex:1 1 184px;min-width:0;color:var(--ink);font-weight:550}
.vq-conflict-fields textarea.vq-input{display:block;min-width:0;width:100%;height:6.6em;resize:vertical;
  max-height:32vh;padding:7px 8px;line-height:1.5;font-size:13px;font-weight:400;color:var(--ink);
  white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}
.vq-conflict-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:9px}
.vq-conflict-actions .vq-btn{height:auto;min-height:32px;max-width:100%;white-space:normal;font-size:12.5px;padding:5px 10px}
.vq-conflict-actions .vq-btn:first-child{margin-right:auto}
.vq-conflict [role="status"]{color:var(--link)}
.vq-follow-target{display:flex;gap:9px;align-items:baseline;font-size:13px;color:var(--ink-2)}
.vq-follow-target>strong{color:var(--ink);min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.vq-follow-target>span{flex:none}
.vq-follow-mode{display:flex;gap:4px;background:var(--panel-hi);border:1px solid var(--line);border-radius:12px;padding:4px}
.vq-follow-mode .vq-btn{flex:1;min-width:0;padding:0 6px}
.vq-follow-mode .vq-btn[aria-pressed=true]{background:var(--panel);color:var(--link);box-shadow:0 1px 4px #0002}
.vq-follow-note{font-size:12px;line-height:1.5;margin:-7px 0 0;color:var(--amber,var(--ink-2))}
.vq-composer{margin:0;padding:0 14px;background:color-mix(in srgb,var(--ink) 2%,var(--panel));
  border:1px solid var(--control-edge);border-radius:14px;transition:border-color .17s,box-shadow .17s,background-color .17s}
.vq-composer:focus-within{background:var(--panel);border-color:var(--field-focus);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--field-focus) 12%,transparent)}
.vq-composer:has(.vq-invalid,.vq-textarea[data-failed=true]){border-color:var(--red);box-shadow:0 0 0 3px var(--red-soft)}
.vq-composer .vq-field{padding:11px 0 10px}
.vq-composer .vq-field + .vq-field{border-top:1px solid var(--line)}
.vq-composer .vq-field .vq-label{margin-bottom:5px;font-weight:600}
.vq-editor-label{display:flex;align-items:center;justify-content:space-between;gap:6px}
.vq-editor-label small{font-size:10.5px;color:var(--ink-3);font-weight:400}
.vq-field:has(textarea) .vq-editor-label small{padding:0 6px;border-radius:5px;font-size:11px;
  background:color-mix(in srgb,var(--ink) 4%,transparent)}
.vq-field:focus-within .vq-editor-label{color:var(--link)}
.vq-composer .vq-invalid .vq-editor-label{color:var(--red)}
.vq-composer .vq-field :is(.vq-input,.vq-textarea){display:block;background:transparent;border:0;box-shadow:none;
  padding:0;border-radius:0;outline:none;line-height:1.55;color:var(--ink)}
.vq-composer .vq-input{font-size:14px;font-weight:550;height:25px}
.vq-composer .vq-textarea{font-size:14px;min-height:78px}
.vq-attachments{padding:9px 0 11px;border-top:1px solid var(--line);font-size:12px;color:var(--ink-2)}
.vq-file-tools,.vq-file-label{display:flex;align-items:center;gap:6px}
.vq-file-tools{justify-content:space-between;flex-wrap:wrap}
.vq-file-tools .vq-link{height:28px;color:var(--link);font-size:12.5px;font-weight:550;padding:0 5px}
.vq-file-tools .vq-link svg,.vq-file-label svg{width:15px;height:15px}
.vq-file-label{font-size:13px;font-weight:600}
.vq-file-note{margin:5px 0 0;color:var(--ink-3);font-size:12px;line-height:1.5;overflow-wrap:anywhere;text-wrap:balance}
.vq-files{display:grid;gap:5px;list-style:none;padding:0;margin:6px 0 0;min-width:0}
.vq-files li{display:flex;gap:7px;align-items:center;min-width:0;padding:6px 8px;background:var(--control);
  border:1px solid var(--line);border-radius:var(--r-sm);font-size:12px;color:var(--ink-2)}
.vq-files li>svg{flex:none;color:var(--link)}
.vq-file-name{min-width:0;flex:1;overflow-wrap:anywhere}
.vq-file-name strong,.vq-file-name small{display:block}
.vq-file-name strong{font-weight:550;color:var(--ink);font-size:13px}
.vq-file-name small{font-size:11.5px;color:var(--ink-2);user-select:text;white-space:pre-wrap}
.vq-files .vq-link{flex:none;justify-content:center;color:var(--ink-2);height:28px;width:28px;padding:0}
.vq-files .vq-link:hover{color:var(--red)}
.vq-files .vq-file-change{width:auto;color:var(--link);font-size:12px}
.vq-files .vq-file-name .vq-file-invalid{color:var(--red);font-weight:600;white-space:normal}
.vq-files li:has(.vq-file-invalid){border-color:var(--red)}
@media(max-width:460px){
  /* Keep actions with the name and give the full, selectable path its own line. */
  .vq-attachments .vq-files li{display:grid;grid-template-columns:15px minmax(0,1fr) auto auto;gap:3px 6px}
  .vq-attachments .vq-file-name{display:contents}
  .vq-attachments .vq-file-name strong{grid-area:1/2;display:-webkit-box;-webkit-box-orient:vertical;
    -webkit-line-clamp:2;overflow:hidden}
  .vq-attachments .vq-file-name small{grid-column:1/-1}
  .vq-attachments .vq-file-invalid{grid-row:2}
  .vq-attachments .vq-files .vq-file-change{grid-area:1/3}
  .vq-attachments .vq-files .vq-link:last-child{grid-area:1/4}
}
.vq-file-actions,.vq-form-decisions{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px}
.vq-form-decisions{margin-top:5px}
.vq-form-decisions .vq-link{font-size:12px;min-height:28px;color:var(--link);white-space:normal;text-align:start}
.vq-detail .vq-files{margin-block:10px}
.vq-attachments .vq-err{display:flex;align-items:center;gap:6px;margin-top:5px}
.vq-dialog input:placeholder-shown{text-overflow:ellipsis}
.vq-dialog :is(input,textarea)::placeholder{color:var(--ink-3);font-weight:400;opacity:1}

.vq-field{display:block;min-width:0}
.vq-field > label,.vq-field .vq-label{display:block;font-size:12px;font-weight:500;color:var(--ink-2);margin-bottom:7px}
.vq-input,.vq-textarea{width:100%;background:var(--control);border:1px solid var(--control-edge);
  border-radius:9px;color:var(--ink);font-family:inherit;font-size:13.5px;padding:10px 12px;
  transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}
.vq-input{height:40px;padding-top:0;padding-bottom:0}
.vq-textarea{min-height:84px;resize:vertical;line-height:1.6}
.vq-input:focus,.vq-textarea:focus,.vq-stepper:has(input:focus){outline:none;border-color:var(--link);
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
.vq-choice[data-confirmed=true]{--glyph:var(--link)}
.vq-choice[data-confirmed=true] .vq-glyph{background:var(--selected)}
.vq-choice[data-confirmed=true]:not(:focus-within){box-shadow:inset 0 0 0 1px var(--ring)}
.vq-pin .vq-choice{border:1px solid transparent}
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
.vq-ws-title{justify-content:space-between;margin-bottom:6px;min-height:26px;font-size:13px;font-weight:600;color:var(--ink)}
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
.vq-ws-row .vq-input[aria-invalid="true"],.vq-editor .vq-input[aria-invalid="true"],
.vq-editor .vq-stepper:has(input[aria-invalid="true"]){
  border-color:var(--red);box-shadow:0 0 0 3px var(--red-soft)}
.vq-ws-new .vq-err{display:block}
.vq-ws-new .vq-field .vq-label{margin-bottom:5px}
.vq-editor-actions{margin-top:11px;flex-wrap:wrap;justify-content:flex-end;gap:6px}
.vq-editor-actions .vq-btn{height:32px;font-size:12.5px;padding-inline:10px}
.vq-field-hint{align-items:flex-start;margin:10px 0 0;line-height:1.6;font-size:11.5px;color:var(--ink-3)}
.vq-field-hint svg{flex:none;margin-top:2px;color:var(--accent)}
.vq-editor-actions .vq-field-hint{margin:0 auto 0 0;flex:1 1 195px}
.vq-pin-toggle{font:inherit;color:var(--ink);background:transparent;border:0;cursor:pointer}
.vq-pin-title{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600}
.vq-pin-title small{color:var(--ink-3);font-size:11px;font-weight:400;border-radius:6px;padding:1px 6px;
  background:color-mix(in srgb,var(--ink) 4%,transparent)}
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
  border-top:1px solid var(--line);background:color-mix(in srgb,var(--ink) 2%,var(--panel))}
.vq-dialog-foot .vq-left{font-size:12px;color:var(--ink-3);line-height:1.55;overflow-wrap:anywhere}
.vq-dialog-foot .vq-right{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
.vq-dialog-foot .vq-btn--primary{min-height:38px;gap:9px;padding-inline:19px}
.vq-dialog-foot .vq-btn--primary svg{transition:transform .22s var(--ease)}
.vq-dialog-foot .vq-btn--primary:enabled:hover svg{animation:none;transform:translateX(2px)}


.vq-loading{position:relative}
.vq-loading>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.vq-loading-grid{display:grid;grid-template-columns:1.6fr 1fr;gap:14px}
.vq-loading-grid>div{background:var(--panel);border:1px solid var(--line);border-radius:var(--r-card);
  padding:24px;min-height:clamp(150px,14cqw,200px)}
.vq-loading i{display:block;height:12px;width:36%;border-radius:5px;background:var(--line-2)}
.vq-loading-grid i:first-child{height:22px;width:28%;margin-bottom:14px}
.vq-loading-rows{margin-top:24px}
.vq-loading-rows>div{border-top:1px solid var(--line);padding:22px 16px;display:grid;gap:24px;grid-template-columns:1fr 5fr 1fr}
.vq-loading-rows i{width:100%}
.vq-loading-rows i:nth-child(2){width:64%}
.vq-loading-rows div:nth-child(2) i:nth-child(2){width:45%}
@container vqapp (max-width:760px){.vq-loading-grid{grid-template-columns:1fr}}
@media (prefers-reduced-motion:no-preference){
  .vq-page[data-motion="full"] .vq-loading i{animation:vqRead 1.4s ease-in-out infinite alternate}
  @keyframes vqRead{from{opacity:.48}to{opacity:1}}
}
/* ---- toast (§4.6) ---- */
/* Keep the hidden toast's slide within the scrollable area. */
.vq-toast-anchor{position:sticky;bottom:0;height:0;pointer-events:none;z-index:60}
.vq-toast{position:absolute;left:50%;bottom:18px;transform:translate(-50%,14px);
  display:flex;align-items:center;gap:9px;padding:11px 15px;border-radius:11px;
  background:var(--panel);border:1px solid var(--line-2);box-shadow:var(--shadow-pop);
  font-size:12.5px;color:var(--ink);opacity:0;pointer-events:none;
  transition:opacity .18s var(--ease),transform .18s var(--ease)}
.vq-page .vq-toast{width:max-content;max-width:min(460px,calc(100% - 24px));overflow-wrap:anywhere;line-height:1.55}
.vq-toast[data-show="true"]{opacity:1;transform:translate(-50%,0)}
.vq-toast .vq-dot{width:6px;height:6px;background:var(--mint)}
.vq-toast[data-tone="error"] .vq-dot{background:var(--red)}
.vq-toast .vq-success{display:grid;place-items:center;flex:none;color:var(--mint);background:color-mix(in srgb,var(--mint) 14%,transparent);
  width:20px;height:20px;border-radius:50%}
.vq-toast .vq-success path{stroke-width:2.4;stroke-dasharray:24}
.vq-toast .vq-notices{display:grid;gap:4px;min-width:0;text-wrap:balance}
.vq-toast .vq-notices small{font:inherit;color:var(--ink-2)}
.vq-toast .vq-undo{display:inline-flex;gap:6px;align-items:center;flex:none;pointer-events:auto;cursor:pointer;
  background:var(--tint);color:var(--link);font:inherit;font-weight:650;padding:5px 9px;min-height:34px;
  border:1px solid var(--ring);border-radius:9px}
.vq-undo-seconds{display:grid;place-items:center;width:20px;height:20px;font-size:11px;font-variant-numeric:tabular-nums}
.vq-undo-seconds::after{content:attr(data-seconds);grid-area:1/1}
.vq-undo-clock{grid-area:1/1;transform:rotate(-90deg);width:20px;height:20px}
.vq-undo-clock circle{opacity:.19}
@media (prefers-reduced-motion:no-preference){
  .vq-page[data-motion=full] .vq-undo-clock circle:last-child{opacity:1;stroke-dasharray:100;
    animation:vqCountdown 8s linear both}
  @keyframes vqCountdown{from{stroke-dashoffset:0}to{stroke-dashoffset:100}}
}
.vq-toast .vq-undo:hover{background:var(--selected)}
.vq-toast .vq-undo:disabled{opacity:.55;cursor:default}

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
  .vq-trow{grid-template-columns:minmax(0,1fr) 104px 120px 140px}
  .vq-trow > .vq-cell.vq-k-cost,.vq-thead > span:nth-child(4){display:none}
  .vq-compact-cost{display:block}
  .vq-stat-title,.vq-pill{font-size:12px}
  .vq-meta{gap:5px}
  .vq-charts{grid-template-columns:minmax(0,1fr)}
}
@container vqapp (max-width:660px){
  .vq-stat{gap:4px}
  .vq-budget{border-left:none;border-top:1px solid var(--line);padding-top:10px;display:grid;grid-template-columns:auto 1fr}
  .vq-money{justify-content:flex-end}
  .vq-budget-head .vq-btn{margin-left:0}
  .vq-meta{grid-column:1/-1}
  .vq-meta{gap:10px}
  .vq-hero-date{font-size:11px}
  .vq-queue-title{display:none}
  .vq-charts{gap:10px}
  .vq-chart-caption>span:last-child{margin-left:0}
  .vq-foot-tools{justify-content:flex-start}
  .vq-editor{padding:12px;gap:10px}
  .vq-editor .vq-editor-title{flex-basis:100%}
  .vq-editor .vq-amount{flex:auto}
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
  .vq-trow > .vq-row-actions > .vq-link:has(svg){min-height:34px}
  .vq-row-actions{max-width:96px}
  .vq-trow > .vq-k-time{padding-left:4px}
  .vq-trow{grid-template-columns:fit-content(40%) minmax(0,1fr) auto}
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
  .vq-actions .vq-btn--primary svg{display:none}
  .vq-stat{padding-inline:9px}
  .vq-trow{gap:5px}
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
  .vq-composer{padding-inline:10px}
  .vq-dialog-head{padding-block:15px}
  .vq-dialog-head h2{font-size:17px}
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
  .vq-dialog-foot .vq-btn--primary{padding-inline:13px}
}
/* Keep the last setting above the footer before making the form scroll. */
@media(max-height:820px){
  .vq-dialog-head{padding-top:14px}
  .vq-dialog-head:has(>.vq-scene){padding-bottom:34px}
  .vq-plan{margin-top:12px}
  .vq-dialog-body{padding-block:14px;gap:12px}
  .vq-composer .vq-field{padding-block:9px 8px}
  .vq-composer .vq-textarea{min-height:66px}
  .vq-attachments{padding-block:8px}
  .vq-dialog-foot{padding-block:12px}
}
@media(max-height:760px){
  .vq-dialog-head:has(>.vq-scene){padding-bottom:30px}
  .vq-dialog-body{padding-block:12px;gap:10px}
  .vq-composer .vq-field{padding-block:8px 7px}
  .vq-composer .vq-textarea{min-height:58px}
  .vq-dialog .vq-overlap{margin-top:8px;padding-block:7px}
  .vq-choice-face,.vq-pin-toggle{padding-block:9px}
  .vq-dialog-foot{padding-block:10px}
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
  .vq-dialog-head{padding-top:8px}
  .vq-dialog-head:has(>.vq-scene){padding-bottom:19px}
  .vq-plan{margin-top:6px}
  .vq-dialog-body{padding-block:8px;gap:8px;scroll-padding-block:8px}
  .vq-follow-note{margin-top:-2px}
  .vq-composer .vq-field{padding-block:6px}
  .vq-composer .vq-field .vq-label{margin-bottom:3px}
}
@media(max-height:360px),(max-width:540px) and (max-height:460px){
  /* When the header and footer leave too little room, scroll the header with the fields. */
  .vq-dialog-main{display:block;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scroll-padding-block:8px}
  .vq-dialog-body{overflow:visible}
}
@media(pointer:coarse){
  .vq-page .vq-palette,.vq-page .vq-tab,.vq-page .vq-task,.vq-page .vq-link,.vq-page .vq-report{min-height:42px}
}

/* Layout follows the host panel, which may be narrower than the window. */
.vq-page{--notice:color-mix(in srgb,var(--amber-dot) 14%,var(--bg))}
.vq-page[data-theme="light"]{--notice:color-mix(in srgb,var(--amber-dot) 14%,var(--panel))}
.vq-app>*,.vq-layout>*{min-width:0}
.vq-topbar{position:relative;z-index:5}
.vq-topbar .vq-mark{width:1.18em;height:1.18em}
.vq-topbar .vq-actions{gap:10px;flex-wrap:nowrap}
.vq-appearance>summary{font-size:var(--unit);height:36px;border-radius:var(--r-md);padding:0 12px;
  background:color-mix(in srgb,var(--panel) 74%,transparent);box-shadow:inset 0 0 0 1px var(--rule);
  transition:background-color .16s,box-shadow .16s}
.vq-appearance:is(:hover,[open])>summary{background:var(--panel-hi);box-shadow:inset 0 0 0 1px var(--ring)}
.vq-appearance,.vq-row-menu{position:relative}
.vq-appearance>summary,.vq-inspect-more>summary,.vq-manage>summary,.vq-row-menu>summary{
  list-style:none;cursor:pointer;color:var(--ink-2)}
.vq-app summary::-webkit-details-marker{display:none}
.vq-appearance>summary,.vq-inspect-more>summary,.vq-manage>summary,.vq-row-menu>summary{
  display:flex;align-items:center;justify-content:center;gap:.5em}
.vq-jumps .vq-link+.vq-link::before{
  content:"";height:1.1em;width:1px;background:var(--line-2)}
.vq-swatch{width:2em;height:1em;border-radius:16px;background:var(--spectrum);box-shadow:inset 0 1px #ffffff45,inset 0 0 0 1px #0000000b}
.vq-appearance>summary svg,.vq-manage>summary svg,.vq-day-title svg{width:1.05em;height:1.05em;transform:rotate(90deg)}
.vq-appearance[open]>summary svg,.vq-manage[open]>summary svg,.vq-window-toggle[aria-expanded="true"] .vq-day-title svg{transform:rotate(-90deg)}
.vq-picker{position:absolute;z-index:4;top:calc(100% + 4px);right:0;display:grid;gap:3px;min-width:156px;padding:7px;border:1px solid var(--line);
  background:var(--menu);box-shadow:0 2px 6px #0001,var(--shadow-pop);border-radius:14px;transform-origin:top right}
.vq-appearance .vq-picker{width:222px;max-width:calc(100vw - 32px);max-height:calc(100dvh - 86px);
  overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.vq-motion-options,.vq-alert-settings{border-top:1px solid var(--line);padding:7px 9px;font-size:13px}
.vq-motion-options>span{display:block;color:var(--ink-2);margin-bottom:6px}
.vq-motion-options>div{display:grid;grid-template-columns:1fr 1.35fr 1fr;gap:2px;border-radius:9px;
  padding:3px;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.vq-motion-options button{font:inherit;font-size:12px;padding:6px 0;border:0;background:none;color:var(--ink-2);
  border-radius:6px;cursor:pointer}
.vq-motion-options button:hover{background:var(--line)}
.vq-motion-options button[aria-pressed=true]{background:var(--panel-hi);box-shadow:0 1px 4px #0002;color:var(--link);font-weight:650}
.vq-picker .vq-alert-settings summary{display:flex;gap:10px;align-items:center;cursor:pointer;min-height:23px;font-size:14px;
  color:var(--ink);padding-inline:3px}
.vq-alert-settings summary>svg{margin-left:auto;transition:transform .16s}
.vq-alert-settings[open] summary>svg{transform:rotate(90deg)}
.vq-alert-settings[open] summary{margin-bottom:6px}
.vq-alert-option{display:flex;align-items:center;justify-content:space-between;padding:6px 2px;cursor:pointer;gap:6px}
.vq-alert-option:hover,.vq-picker .vq-alert-settings summary:hover{color:var(--link)}
.vq-alert-option input{margin:0;flex:none;cursor:pointer;accent-color:var(--link);width:16px;height:16px}
@media (forced-colors:none){
  .vq-alert-option input{appearance:none;width:30px;height:17px;background:color-mix(in srgb,var(--ink) 28%,transparent);
    border-radius:12px;padding:3px}
  .vq-alert-option input::after{content:"";display:block;width:11px;height:11px;border-radius:50%;background:var(--panel);transition:translate .13s}
  .vq-alert-option input:checked{background:var(--link)}
  .vq-alert-option input:checked::after{translate:13px 0}
}
.vq-picker small{display:block;font-size:11px;margin-top:5px;line-height:1.45;color:var(--ink-3)}
.vq-picker small[role=alert]{color:var(--amber)}
.vq-picker .vq-system-motion{display:none}
.vq-page .vq-wallet .vq-balance[data-budget=high] :is(span#vq-balance-label,strong),
.vq-state[data-state=waiting],.vq-line[data-kind=waiting] .vq-line-caption{color:var(--amber)}
.vq-page .vq-wallet .vq-balance[data-budget=limit] :is(span#vq-balance-label,strong),
.vq-tag--failed,.vq-state[data-state=failed],.vq-line[data-kind=failed] .vq-line-caption{color:var(--red)}
.vq-state[data-state=completed],.vq-line[data-kind=completed] .vq-line-caption{color:var(--mint)}
.vq-line[data-kind=failed] .vq-node,.vq-tag--failed .vq-dot,.vq-state[data-state=failed] .vq-dot{background:var(--red)}
.vq-line[data-kind=waiting] .vq-node,.vq-state[data-state=waiting] .vq-dot{background:var(--amber-dot)}
.vq-line[data-kind=completed] .vq-node,.vq-state[data-state=completed] .vq-dot{background:var(--mint)}
.vq-picker .vq-palettes{display:grid;gap:1px;padding-bottom:6px;border-bottom:1px solid var(--line)}
.vq-picker .vq-palette,.vq-picker .vq-btn,.vq-picker .vq-link{justify-content:flex-start;gap:10px;padding:0 12px;min-height:36px;font-size:14px}
.vq-picker .vq-palette span{width:28px;height:14px}
.vq-picker .vq-btn svg{width:16px;height:16px}
.vq-appearance .vq-menu-symbol{display:inline-grid;place-items:center;flex:0 0 28px;height:20px;
  font-size:16px;line-height:1;font-weight:550}
.vq-page .vq-topbar+.vq-msg,.vq-topbar+.vq-sync-error{margin:0 0 14px}

/* Keep scenery below the controls even when a translated heading needs an extra line. */
.vq-overview{--card-gap:clamp(10px,1.05cqw,16px);row-gap:0;
  --inset:clamp(16px,2.25cqw,30px);--card-top:clamp(16px,1.55cqw,22px);
  --figure:clamp(19px,1.96cqw,28px);--height:clamp(144px,14cqw,200px)}
.vq-window{display:contents}
.vq-grid .vq-scene{--art:clamp(42px,3.8cqw,54px);--moon-x:76%}
.vq-overview button{padding:0;cursor:pointer;font:inherit;text-align:left;background:transparent;
  color:var(--ink-2);border:none;min-width:0;overflow-wrap:anywhere}
.vq-page .vq-overview button:enabled:active{transform:none}
.vq-grid .vq-window-toggle{display:flex;min-height:var(--height);justify-content:space-between;gap:10px;border-radius:inherit;
  padding:var(--card-top) var(--inset) max(60px,calc(var(--height) * .46));align-items:flex-start;outline-offset:-3px}
.vq-page[data-theme="dark"]:is([data-palette="aurora"],[data-palette="island"]) .vq-grid .vq-window-toggle{
  background:linear-gradient(180deg,color-mix(in srgb,var(--scene-sky) 26%,transparent),transparent 66%)}
.vq-window-info{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;min-width:0;max-width:62%}
.vq-window-status{display:flex;align-items:center;gap:8px;color:var(--amber);font-weight:600;font-size:clamp(14px,1.16cqw,16px)}
.vq-window-status .vq-dot{background:currentColor;width:6px;height:6px;box-shadow:0 0 0 4px color-mix(in srgb,currentColor 11%,transparent)}
.vq-window-status[data-inside="true"]{color:var(--mint)}
.vq-window-range{flex-basis:100%;font-size:clamp(14px,1.1cqw,16px);line-height:1.5}
.vq-page[data-theme="dark"][data-palette="island"] .vq-window-range{color:color-mix(in srgb,var(--ink-2) 60%,var(--ink))}
.vq-zone{white-space:nowrap}
.vq-window-clock{flex:none;max-width:38%;text-align:right;line-height:1.5;padding-top:2px}
.vq-window-clock,.vq-wallet button{font-size:clamp(13px,1.07cqw,15px)}
.vq-window-clock strong{display:block;font-size:clamp(16px,1.5cqw,21px);color:var(--ink);margin-top:1px;line-height:1.35;font-weight:650}
.vq-grid .vq-scene .vq-lights{height:calc(var(--art) * 1.95)}
.vq-reflection{transform-box:fill-box;transform-origin:center}
.vq-bloom{position:absolute;bottom:0;left:0;width:100%;height:var(--art);opacity:0;
  background:radial-gradient(ellipse 62% 100% at 50% 100%,var(--accent),transparent)}
.vq-page[data-theme="light"] .vq-grid .vq-scene[data-scene="aurora"]{
  --rock:#9bb1ef;--ice:#fff;--range:#b7ceff;--ridge:#98aee8;
  background:radial-gradient(ellipse 48% 65% at 62% 98%,#a6c5ff9c,transparent),linear-gradient(120deg,#f4f6ff,#e1eaff 58%,#f3f2ff)}
.vq-page[data-theme="light"] .vq-grid .vq-scene .vq-lights{opacity:.74}
.vq-grid .vq-scene[data-scene="aurora"]::before{content:"";position:absolute;inset:0;
  background:radial-gradient(ellipse 29% 11% at 58% 46%,color-mix(in srgb,var(--polar) 62%,transparent),transparent),
    radial-gradient(ellipse 36% 16% at 55% 56%,color-mix(in srgb,var(--blue) 55%,transparent),transparent),
    radial-gradient(ellipse 30% 15% at 68% 61%,color-mix(in srgb,var(--violet) 29%,transparent),transparent);
  transform:skewY(-13deg);filter:blur(4px)}
.vq-day-title,.vq-balance strong,.vq-spent strong{display:block;color:var(--ink);font-size:var(--figure);
  font-weight:650;line-height:1.3;letter-spacing:-.012em}
.vq-day-title{display:inline-flex;align-items:center;gap:.22em;min-width:0;text-wrap:balance}
.vq-day-title svg{width:.52em;height:.52em;flex:none;color:var(--ink-3);transition:transform .18s var(--ease)}
.vq-window-toggle:hover .vq-day-title,.vq-appearance>summary:hover,.vq-balance:hover>span,.vq-manage>summary:hover,
.vq-usage-toggle:hover .vq-spent strong{color:var(--link)}
.vq-wallet{--wallet-bottom:14px;display:grid;isolation:isolate;min-width:0;min-height:var(--height);border-radius:var(--r-card);
  grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);grid-template-rows:auto minmax(46px,1fr) auto;
  background:color-mix(in srgb,var(--vq-b) 8%,var(--panel));--curve:var(--link);
  padding:var(--card-top) clamp(15px,2cqw,26px) var(--wallet-bottom)}
.vq-page[data-palette="island"] .vq-wallet{--curve:color-mix(in srgb,var(--link) 65%,var(--vq-c))}
.vq-page[data-palette="aurora"] .vq-wallet{--curve:color-mix(in srgb,var(--accent-alt) 60%,var(--accent))}
.vq-wallet .vq-balance{grid-area:1/1;align-self:start;z-index:1;padding-right:10px}
.vq-balance>span{display:flex;align-items:center;gap:.35em}
.vq-balance>span svg{order:-1;width:1em;height:1em;flex:none}
.vq-balance strong,.vq-spent strong{margin-top:4px}
.vq-balance strong[data-empty="true"]{font-size:1.1em;margin-top:.35em}
.vq-usage-toggle{grid-area:1/1/-1/-1;display:grid;position:relative;grid-template-columns:subgrid;grid-template-rows:subgrid}
.vq-spent{grid-area:1/2;align-self:start;padding-left:clamp(12px,2cqw,30px);border-left:1px solid var(--line-2)}
.vq-spent strong{display:flex;align-items:center;gap:6px;color:var(--link)}
.vq-spent svg{flex:none;color:var(--ink-3);transition:transform .2s var(--ease)}
.vq-usage-toggle[aria-expanded="true"] .vq-spent svg{transform:rotate(90deg)}
.vq-week{grid-area:3/1/4/-1;display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 12px;color:var(--ink)}
.vq-wallet:has(.vq-panorama[data-drawn]) .vq-week{text-shadow:0 1px 3px var(--scene-sky)}
.vq-week strong{font-weight:650}
.vq-usage-toggle:not(:has(.vq-trend)) .vq-week{justify-content:space-between}
.vq-trend{grid-area:2/1/3/-1;position:absolute;inset:0;width:100%;height:100%;overflow:visible;
  color:var(--curve);pointer-events:none;filter:drop-shadow(0 1px 2px #01142a94)}
.vq-page[data-theme="light"] .vq-trend{color:var(--link);filter:drop-shadow(0 1px 2px #fff9)}
/* Align the curve with the waterline, leaving the last row for the weekly total. */
.vq-page[data-palette="island"] .vq-trend{
  height:clamp(28px,calc(100% + 1.25em + var(--wallet-bottom) - var(--sea-offset,40px)),100%)}
.vq-page[data-palette="island"] .vq-week{line-height:1.25;position:relative;
  top:clamp(0px,calc(var(--wallet-bottom) + 1lh + 4px - var(--sea-offset,40px)),calc(var(--wallet-bottom) - 5px))}
.vq-trend path:last-child{stroke:var(--ink);filter:drop-shadow(0 0 3px currentColor)}
.vq-overview+.vq-pricing-source{margin-top:8px}
.vq-digit{display:inline-block;vertical-align:bottom;overflow:clip}
.vq-digit>span{display:block;position:relative}
.vq-digit>span[data-was]::before{content:attr(data-was) / "";position:absolute;left:0;top:100%;pointer-events:none}
.vq-digit>span[data-rise]::before{top:-100%}

/* The two views use the same navigation baseline. */
.vq-layout,.vq-queue{--sheet:color-mix(in srgb,var(--panel) 78%,var(--bg));
  border:1px solid var(--rule);background:var(--sheet);border-radius:var(--r-card);box-shadow:var(--sheet-shadow);
  padding:16px clamp(14px,1.8cqw,26px) 0;margin-top:18px}
.vq-layout[data-inspecting="true"]{display:grid;grid-template-columns:minmax(0,2fr) minmax(272px,1fr);column-gap:24px;
  grid-template-rows:auto 1fr;grid-template-areas:"views inspector" "track inspector"}
.vq-layout .vq-viewbar{grid-area:views}
.vq-viewbar,.vq-views,.vq-jumps{display:flex;gap:10px;align-items:center}
.vq-viewbar{justify-content:space-between;align-items:flex-start;flex-wrap:wrap;border-bottom:1px solid var(--rule);container:vqviews/inline-size}
.vq-find{display:flex;align-items:center;flex:0 1 22em;margin:0 0 .56em auto;min-width:0;gap:.5em;
  border:1px solid var(--rule);border-radius:9px;background:color-mix(in srgb,var(--ink) 3.5%,transparent);padding:0 .75em;
  font-size:max(12px,.92em);color:var(--ink-3);transition:border-color .16s,box-shadow .16s,background-color .16s}
.vq-find:hover{border-color:var(--line-2)}
.vq-find:focus-within{background:var(--panel);border-color:var(--link);box-shadow:0 0 0 3px var(--tint)}
.vq-find svg{flex:none}
.vq-find input{min-width:0;flex:1;margin:0;padding:0;border:none;background:none;color:var(--ink);font:inherit;
  height:max(32px,2.2em);appearance:none}
.vq-find input:focus-visible{outline:none}
.vq-find input:placeholder-shown{text-overflow:ellipsis}
.vq-find input::placeholder{color:var(--ink-3)}
.vq-find input::-webkit-search-cancel-button{display:none}
.vq-find button{display:grid;place-items:center;cursor:pointer;border:0;padding:6px;margin-right:-5px;
  appearance:none;background:none;color:var(--ink-2);border-radius:5px}
.vq-find button:hover{color:var(--link);background:var(--selected)}
.vq-find span{white-space:nowrap;color:var(--link)}
.vq-page :is(.vq-line-title,.vq-tname) mark{color:var(--ink);background:color-mix(in srgb,var(--accent) 26%,var(--panel));
  font:inherit;border-radius:3px;padding:0}
.vq-findbar,.vq-dispatch-toggle,.vq-dispatch-limit,.vq-stepper,.vq-dispatch-warning{
  display:flex;align-items:center;gap:10px}
.vq-findbar{container:vqtools/inline-size;margin:0 0 12px auto;min-width:0;flex:1 1 16em;font-size:max(12px,.92em)}
.vq-findbar .vq-find{flex:1 1 0;max-width:22em;margin:0 0 0 auto;font-size:inherit}
.vq-dispatch-toggle,.vq-dispatch-choices button,.vq-stepper button{font:inherit;cursor:pointer;color:var(--ink-2);
  appearance:none;background:none;border:0;padding:0;white-space:nowrap}
.vq-dispatch-toggle{gap:.5em;max-width:48%;height:max(34px,calc(2.2em + 2px));padding:0 .8em;border-radius:9px;
  background:var(--panel);box-shadow:inset 0 0 0 1px var(--line-2);font-weight:500;transition:background-color .16s}
.vq-dispatch-toggle span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.vq-dispatch-name{flex:none}
.vq-dispatch-value{border-inline-start:1px solid var(--line-2);padding-inline-start:.6em;color:var(--link)}
.vq-dispatch-toggle svg,.vq-dispatch-warning svg{flex:none}
.vq-dispatch-toggle svg:first-child{color:var(--link)}
.vq-dispatch-toggle svg:last-child{transform:rotate(90deg);transition:transform .2s var(--ease)}
.vq-dispatch-toggle[aria-expanded="true"] svg:last-child{transform:rotate(-90deg)}
.vq-dispatch-toggle:hover{background:var(--panel-hover);color:var(--link)}
.vq-dispatch-toggle[aria-expanded="true"]{background:var(--selected);color:var(--link)}
.vq-dispatch-editor,.vq-dispatch-warning{order:4;flex:1 1 100%;min-width:0;margin:0 0 6px}
.vq-dispatch-summary{order:3;flex:1 1 100%;min-width:0;display:flex;align-items:center;
  flex-wrap:wrap;gap:4px 14px;font-size:12px;line-height:1.5;color:var(--ink-2);padding-bottom:8px;overflow-wrap:anywhere}
.vq-dispatch-cap{display:inline-flex;align-items:center;gap:5px;min-width:0;font-variant-numeric:tabular-nums}
.vq-dispatch-cap strong{color:var(--link);font-weight:600}
.vq-dispatch-summary .vq-digit{min-width:0;max-width:100%}
.vq-dispatch-reason{color:var(--ink-3);min-width:0}
.vq-dispatch-summary [data-state="held"] .vq-dot{background:var(--amber-dot)}
.vq-dispatch-impact{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 14px;padding:8px 10px;
  border-radius:8px;color:var(--ink-2);background:var(--selected);font-size:12px;overflow-wrap:anywhere}
.vq-dispatch-impact strong{color:var(--link);font-variant-numeric:tabular-nums;font-weight:600}
/* Keep the same grid for every mode so the field and actions stay in place. */
.vq-editor.vq-dispatch-editor{grid-template-columns:minmax(0,1fr) auto auto;
  grid-template-areas:"modes limit actions" "info info info";row-gap:6px;
  padding-block:12px;color:var(--ink-2);font-size:var(--unit);line-height:1.5}
.vq-viewbar:has(.vq-dispatch-editor){border-bottom-color:transparent}
.vq-dispatch-choices{grid-area:modes;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));position:relative;
  gap:4px;min-width:0;width:min(100%,clamp(300px,32cqw,410px))}
.vq-mode-slider{position:absolute;inset-block:0;transform-origin:left;background:var(--selected);border-radius:.48em;pointer-events:none}
.vq-dispatch-choices button{display:flex;align-items:center;justify-content:center;gap:6px;
  position:relative;padding:0 4px;min-height:36px;border-radius:.48em;font-weight:500;transition:background-color .16s}
.vq-dispatch-choices button[aria-pressed="false"]:enabled:hover,.vq-stepper button:enabled:hover{
  color:var(--link);background:var(--panel-hover)}
.vq-dispatch-choices button[aria-pressed="true"]{font-weight:650;color:var(--link)}
.vq-dispatch-limit{grid-area:limit;justify-content:flex-end;gap:10px;min-width:0}
.vq-dispatch-limit label{font-weight:500;line-height:1.3;text-wrap:balance}
.vq-stepper,.vq-dispatch-fixed{width:var(--settings-field);flex:none}
.vq-dispatch-fixed{display:grid;place-items:center;height:36px;color:var(--link);font-weight:550}
.vq-stepper{gap:0;padding:1px}
.vq-stepper button{display:grid;place-items:center;width:32px;height:100%;border-radius:var(--r-sm);color:var(--link);flex:none}
.vq-stepper input{flex:1 1 0;font:inherit;font-size:14px;font-weight:550;font-variant-numeric:tabular-nums;
  text-align:center;min-width:0;color:var(--ink);background:none;border:0;padding:0 3px}
.vq-stepper input:focus-visible{outline:none}
.vq-stepper input[aria-invalid="true"],.vq-dispatch-info[role="alert"]{color:var(--red)}
.vq-dispatch-editor button:disabled{cursor:default;opacity:.48}
.vq-dispatch-info,.vq-dispatch-counts{font-size:12px;color:var(--ink-3);overflow-wrap:anywhere;min-width:0}
.vq-dispatch-info{grid-area:info;display:flex;gap:6px;text-wrap:balance}
.vq-dispatch-info svg{flex:none;align-self:flex-start;margin-top:2px}
/* Share a grid cell so the tallest localized hint reserves the space.
   Only the selected hint is visible and included in the accessible text. */
.vq-dispatch-hints{display:grid;min-width:0}
.vq-dispatch-hints span{grid-area:1/1;align-self:center}
.vq-dispatch-hints span[aria-hidden="true"]{visibility:hidden}
.vq-dispatch-counts{display:flex;justify-content:flex-start;gap:2px 14px;
  flex-wrap:wrap;color:var(--ink-2);font-variant-numeric:tabular-nums}
.vq-dispatch-counts>span{display:inline-flex;align-items:center;gap:5px;min-width:0}
.vq-dispatch-counts strong{font-weight:600;color:var(--ink)}
.vq-dispatch-buttons{grid-area:actions}
.vq-dispatch-warning{color:var(--amber);font-size:var(--unit)}
@media (forced-colors:active){
  .vq-dispatch-choices button[aria-pressed="true"]{outline:1px solid Highlight;outline-offset:-2px}
  .vq-dispatch-toggle[aria-expanded="true"]{outline:1px solid Highlight;outline-offset:-1px}
  .vq-stepper:has(input:focus-visible){outline:2px solid Highlight}
}
.vq-line[data-kind="held"] .vq-node{border:1px dashed var(--link);background:var(--bg)}
@container vqtools (max-width:440px){
  .vq-dispatch-value{display:none}
}
@container vqtools (max-width:350px){
  .vq-dispatch-toggle svg:first-child{display:none}
}
@container vqtools (max-width:310px){
  .vq-find:has([role="status"]){gap:3px;padding-inline:6px}
  .vq-find:has([role="status"])>svg{display:none}
  .vq-find input{flex-basis:6em}
  .vq-find span{white-space:normal;word-break:keep-all;line-height:1.15;text-align:center}
}
@container vqviews (min-width:920px){
  .vq-findbar{font-size:13px}
  .vq-views button{--title:16px}
  .vq-editor.vq-dispatch-editor{grid-template-columns:clamp(290px,31cqw,410px) minmax(0,1fr) auto auto;
    grid-template-areas:"modes info limit actions";row-gap:8px;padding-block:13px}
  .vq-dispatch-info:not([role="alert"]) svg{display:none}
}
@container vqviews (min-width:1230px){
  .vq-editor.vq-dispatch-editor{grid-template-columns:clamp(350px,29cqw,410px) minmax(0,1fr) auto auto;
    padding-block:14px}
  .vq-dispatch-choices{width:100%}
}
@container vqviews (max-width:820px){
  .vq-editor.vq-dispatch-editor{column-gap:12px}
  .vq-dispatch-editor .vq-dispatch-buttons{border:0;padding:0;justify-self:end}
}
@container vqviews (max-width:800px){
  .vq-views button{--tab-space:6px}
  .vq-findbar{order:3;flex:1 1 100%;margin:0 0 8px}
  .vq-findbar .vq-find{order:0;flex:1 1 0;max-width:none;margin:0}
}
@container vqviews (max-width:770px){
  .vq-editor.vq-dispatch-editor{grid-template-columns:minmax(0,1fr) 8em var(--settings-field) auto;
    grid-template-areas:"modes modes modes modes" "info limit limit actions";row-gap:10px}
  .vq-dispatch-choices{width:min(100%,356px)}
}
@container vqviews (max-width:570px){
  .vq-editor.vq-dispatch-editor{
    grid-template-columns:minmax(0,1fr) 4em auto;gap:9px 10px;padding:13px;
    grid-template-areas:"modes modes modes" "info info info" "limit limit actions"}
  .vq-dispatch-choices{width:100%}
  .vq-dispatch-limit{justify-content:space-between}
  .vq-dispatch-editor .vq-dispatch-buttons .vq-btn{padding-inline:9px}
}
@container vqviews (max-width:460px){
  .vq-editor.vq-dispatch-editor{grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"modes modes" "info info" "limit limit" "actions actions"}
  .vq-dispatch-summary,.vq-dispatch-counts{column-gap:10px}
  .vq-dispatch-reason{width:100%}
  .vq-dispatch-choices button svg{display:none}
  .vq-findbar{gap:6px}
  .vq-dispatch-toggle{padding-inline:.6em;gap:.35em}
}
@container vqviews (max-width:355px){
  .vq-dispatch-summary,.vq-dispatch-counts{column-gap:8px}
  .vq-dispatch-counts>span,.vq-dispatch-cap{gap:3px}
  .vq-dispatch-choices{font-size:12px;gap:1px}
  .vq-dispatch-choices button{white-space:normal;padding:1px;overflow-wrap:anywhere}
  .vq-dispatch-toggle svg:last-child{display:none}
  .vq-editor.vq-dispatch-editor{padding:10px;column-gap:6px}
  .vq-dispatch-editor .vq-dispatch-buttons .vq-btn{padding-inline:7px}
}
@container vqviews (max-width:750px){
  .vq-find{order:3;flex:1 1 100%;margin:0 0 8px}
}
.vq-views{position:relative;gap:24px}
.vq-views button{position:relative;cursor:pointer;appearance:none;background:none;font:inherit;font-size:var(--title);font-weight:500;
  line-height:34px;color:var(--ink-3);border:0;padding:0 0 var(--tab-space,12px);transition:color .16s}
.vq-views button[aria-pressed="true"]{color:var(--ink);font-weight:700}
.vq-view-line{position:absolute;bottom:-1px;height:3px;background:var(--accent);border-radius:3px;transform-origin:left;pointer-events:none}
.vq-views button:hover{color:var(--link)}
.vq-layout .vq-link,.vq-viewbar .vq-link,.vq-queue .vq-row-actions>.vq-link{
  min-height:2em;height:auto;font-size:var(--unit);padding:.16em .32em;gap:.4em;color:var(--link);font-weight:500}
.vq-layout .vq-link svg,.vq-viewbar .vq-link svg,.vq-queue .vq-row-actions>.vq-link svg{height:1.12em;width:1.12em;flex:none}
.vq-layout .vq-link--danger{color:var(--red)}
.vq-jumps{min-height:34px;font-size:var(--unit)}
.vq-jumps .vq-link{color:var(--ink-2);font-weight:500;padding-inline:.1em}
.vq-jumps .vq-link+.vq-link::before{margin-inline:.35em .5em}
.vq-app .vq-link.vq-review-link,.vq-queue .vq-row-actions>.vq-review-link{color:var(--amber)}
.vq-review-link svg:first-child,.vq-tag--amber svg,.vq-state[data-state="review"] svg,.vq-review-card>svg{color:var(--amber-dot);flex:none}

/* Ordered list, fixed time column and one shared spine. */
.vq-track{grid-area:track;--time:82px;--rail:40px;--node:10px}
.vq-queue{position:relative}
.vq-departures{position:absolute;inset:0;z-index:3;pointer-events:none;overflow:clip}
.vq-departures>.vq-trow{position:absolute;pointer-events:none}
.vq-tbody{position:relative}
.vq-line time,.vq-k-time{border-radius:.42em}
.vq-track ol{position:relative;margin:12px 0 16px;padding:0;list-style:none;isolation:isolate}
.vq-track ol::before{content:"";position:absolute;top:0;bottom:0;left:calc(var(--time) + var(--rail) / 2 - 1px);
  width:2px;opacity:.32;background:linear-gradient(transparent,var(--accent) 32px,var(--accent) calc(100% - 32px),transparent)}
.vq-line{display:grid;grid-template-columns:var(--time) var(--rail) minmax(0,1fr) auto;
  position:relative;align-items:center;min-height:66px;padding:3px 0}
.vq-line::before{content:"";position:absolute;inset:2px 0 2px var(--time);border-radius:11px;z-index:-1;
  transition:background-color .16s}
.vq-line:hover::before{background:var(--panel-hover)}
.vq-line[data-selected="true"]::before{background:var(--tint);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 20%,transparent)}
.vq-line[data-selected="true"][data-kind="review"]::before{background:var(--notice);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--amber-dot) 22%,transparent)}
.vq-line time{text-align:right;padding-right:10%;color:var(--ink-2);font-size:15px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.vq-line time span{display:block;color:var(--ink-3);font-size:12px;font-weight:400;margin-bottom:2px}
.vq-node{width:var(--node);height:var(--node);border-radius:50%;justify-self:center;display:grid;place-content:center;
  position:relative;background:var(--accent);color:var(--amber-dot);box-shadow:0 0 0 3px var(--sheet)}
.vq-node>i{position:absolute;inset:-1px;opacity:0;border-radius:50%;pointer-events:none;color:var(--accent);
  border:1px solid currentColor;background:color-mix(in srgb,currentColor 21%,transparent)}
.vq-line[data-kind="running"] .vq-node>i{color:var(--mint-dot)}
.vq-line[data-kind="running"] .vq-node{background:var(--mint-dot);box-shadow:0 0 0 3px var(--sheet),0 0 0 6px color-mix(in srgb,var(--mint-dot) 23%,transparent)}
.vq-line:is([data-kind="pending"],[data-kind="paused"],[data-kind="loading"]) .vq-node{background:var(--ink-3)}
.vq-line[data-kind="review"] .vq-node{width:18px;height:18px;background:var(--sheet)}
.vq-line[data-kind="review"] .vq-node svg{width:18px;height:18px}
.vq-line-title{display:grid;gap:.2em;min-width:0;cursor:pointer;padding:.35em .5em .35em .65em;text-align:left;
  border:0;background:none;font:inherit;color:var(--ink);font-size:var(--unit);line-height:1.45}
.vq-line-title strong,.vq-line-title span,.vq-name-stack small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.vq-line-title strong{font-size:var(--title);font-weight:600;transition:color .16s}
.vq-line-title:hover strong{color:var(--link)}
.vq-line-title span{color:var(--ink-3)}
.vq-line-title .vq-line-caption{display:flex;align-items:center;white-space:pre}
.vq-line-title .vq-line-caption>span{min-width:0;color:inherit;white-space:nowrap}
.vq-line[data-kind="review"] .vq-line-title span{color:var(--amber)}
.vq-line[data-kind="running"] .vq-line-title span{color:var(--mint);font-weight:550}
.vq-running{display:inline-block;width:.94em;height:.94em;border:2px dotted var(--mint-dot);border-radius:50%;vertical-align:-.09em;flex:none}
.vq-line-title .vq-running{margin-right:.55em}
.vq-line>.vq-link{color:color-mix(in srgb,var(--link) 65%,var(--ink-2));padding-inline:.7em}
.vq-now{position:relative;display:flex;align-items:center;min-height:32px}
.vq-now::after{content:"";flex:1;border-top:1px dashed var(--accent);opacity:.75;mask-image:linear-gradient(to right,#000,#0004)}
.vq-now span{width:var(--time);text-align:center;padding:4px 0;background:var(--tint);color:var(--link);font-size:12px;font-weight:600;border-radius:8px}

/* Task details open alongside the timeline or below it on narrow panels. */
.vq-inspector{grid-area:inspector;border-left:1px solid var(--rule);padding:0 0 var(--gap) 24px;overflow-wrap:anywhere;color:var(--ink-2);font-size:var(--unit)}
.vq-inspector[aria-hidden=true]{pointer-events:none}
.vq-inspector>section{position:sticky;top:12px;padding-top:2px;scroll-margin-top:12px}
.vq-inspector h2[tabindex="-1"]:focus{outline:none}
.vq-inspector h2{margin:0;color:var(--ink);font-size:17px;font-weight:700;line-height:1.4;text-wrap:balance}
.vq-requeue-hint{margin:.5em 0 .8em;font-size:max(12px,.88em);color:var(--ink-3)}
.vq-inspect-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:1.08em;color:var(--ink-3)}
.vq-inspector .vq-inspect-head .vq-link{padding:0;min-height:1.5em}
.vq-inspect-head svg{transform:rotate(180deg)}
.vq-inspector .vq-inspect h2{font-size:17px;scroll-margin-top:4em}
.vq-context{margin-top:.32em;display:flex;align-items:center;gap:.5em}
.vq-context svg{flex:none;width:1.2em;height:1.2em}
.vq-review-card{display:flex;gap:.6em;padding:12px;margin:1em 0 0;border-radius:12px;
  border:1px solid color-mix(in srgb,var(--amber-dot) 22%,transparent);background:var(--notice)}
.vq-review-card>svg{width:1.4em;height:1.4em;margin-top:.1em}
.vq-review-card strong{color:var(--amber);font-size:1.14em}
.vq-review-card p{margin:.32em 0 0;font-size:max(12px,.88em);line-height:1.65;color:var(--ink)}
.vq-facts{display:grid;grid-template-columns:minmax(0,34%) 1fr;gap:.56em .6em;margin:1.1em 0 .62em;
  padding-bottom:1.1em;border-bottom:1px solid var(--rule);color:var(--ink-3)}
.vq-facts dd{margin:0;color:var(--ink)}
.vq-verify{margin:1.14em 0 .7em}
.vq-verify label{display:flex;align-items:center;gap:.72em;color:var(--ink);cursor:pointer}
.vq-verify input{font:inherit;margin:0;width:1.1em;height:1.1em;flex:none;cursor:pointer}
.vq-verify .vq-btn{margin-top:.95em;width:80%;height:2.8em;font-size:1em;border-radius:.5em}
.vq-verify .vq-btn:disabled{opacity:1;color:var(--ink-3);background:color-mix(in srgb,var(--ink) 9%,var(--bg));box-shadow:none}
.vq-inspector .vq-diag-trigger,.vq-inspect-more>summary{font-size:.94em;justify-content:flex-start;gap:.5em;padding:.4em 0;height:auto}
.vq-diag-trigger[aria-expanded="true"] svg,.vq-inspect-more[open] summary svg{transform:rotate(90deg)}
.vq-inspector .vq-detail{padding:0;margin-top:1em;animation:none}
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
.vq-queue-title,#vq-insights-title{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap;margin:0;padding:0;border:0}
.vq-queue .vq-queue-head{justify-content:space-between;padding:12px 0;gap:6px 10px;font-size:var(--unit);border-bottom:0}
.vq-queue .vq-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:3px;border-radius:11px;
  background:color-mix(in srgb,var(--ink) 5%,transparent)}
.vq-queue .vq-tabs .vq-tab{font-size:inherit;padding:.25em .86em;gap:.45em;border-radius:8px;min-height:30px;
  font-weight:500;transition:background-color .16s,color .16s,box-shadow .16s}
.vq-queue .vq-tabs .vq-tab[aria-selected="true"]{font-weight:600;background:var(--menu);color:var(--ink);
  box-shadow:0 1px 4px #0001,inset 0 0 0 1px var(--rule)}
.vq-queue .vq-tabs .vq-tab[aria-selected="false"]:hover{background:var(--panel-hover)}
.vq-activity .vq-state strong{font:inherit;color:inherit}
.vq-queue .vq-activity{padding:0;gap:.12em .5em;border-bottom:0;font-size:var(--unit)}
.vq-queue .vq-state{font-size:inherit;padding:.3em .48em}
.vq-queue .vq-state svg{width:1.18em;height:1.18em}
.vq-queue .vq-state[data-state="review"]{font-weight:600}
.vq-queue .vq-tbody .vq-trow[data-review="true"]::before{transform:none;opacity:1;background:var(--amber-dot)}
.vq-queue .vq-trow:has(.vq-row-menu[open]){z-index:3}
.vq-outcome{--signal:var(--mint);background:color-mix(in srgb,var(--signal) 4%,var(--panel));
  border:1px solid color-mix(in srgb,var(--signal) 25%,var(--rule));border-radius:12px;margin-top:12px;
  color:var(--ink);font-size:var(--unit);min-width:0}
.vq-outcome[data-attention=true]{--signal:var(--amber)}
.vq-outcome-bar,.vq-outcome-toggle{display:flex;align-items:center;min-width:0;gap:9px}
.vq-outcome-bar{gap:0;padding-right:4px}
.vq-outcome-toggle{flex:1;cursor:pointer;background:none;border:none;font:inherit;color:inherit;
  text-align:left;padding:11px 8px 11px 13px;border-radius:11px;line-height:1.5}
.vq-outcome-toggle:hover{background:var(--panel-hover)}
.vq-outcome-toggle strong{font-weight:600}
.vq-outcome-toggle span{flex:1;color:var(--ink-2);text-wrap:balance}
.vq-outcome-toggle bdi{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.vq-outcome-toggle svg{flex:none;color:var(--signal)}
.vq-outcome-toggle svg:last-child{color:var(--ink-3);transition:transform .2s var(--ease)}
.vq-outcome-toggle[aria-expanded=true] svg:last-child{transform:rotate(90deg)}
.vq-page .vq-outcome .vq-outcome-close{display:grid;place-items:center;min-width:34px;height:34px;padding:0;color:var(--ink-3)}
.vq-outcome-filters{display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:0 13px 10px}
.vq-outcome-filters button{display:inline-flex;align-items:baseline;justify-content:center;gap:6px;
  background:none;border:1px solid transparent;border-radius:8px;font:inherit;font-size:12px;color:var(--ink-2);
  padding:6px 10px;min-height:32px;line-height:1.45;cursor:pointer}
.vq-outcome-filters button:enabled:hover{background:var(--panel-hover)}
.vq-outcome-filters button:disabled{cursor:default;color:var(--ink-3);opacity:.72}
.vq-outcome-filters button[aria-pressed=true]{background:var(--selected);color:var(--link);font-weight:600;
  border-color:color-mix(in srgb,var(--link) 35%,transparent)}
.vq-outcome-filters span{font-variant-numeric:tabular-nums}
.vq-outcome-list{list-style:none;margin:0;padding:0 13px;max-height:min(42vh,320px);overflow:auto;
  scrollbar-width:thin;scrollbar-color:var(--ring) transparent}
.vq-outcome-list:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}
.vq-outcome-list li{display:grid;align-items:start;grid-template-columns:auto minmax(0,1fr) auto;
  gap:6px 12px;padding:11px 0;border-top:1px solid var(--rule);line-height:1.55}
.vq-outcome-state{color:var(--amber);font-size:12px;font-weight:600;line-height:1.7}
.vq-outcome-list li[data-status=done] .vq-outcome-state{color:var(--mint)}
.vq-outcome-list li[data-status=failed] .vq-outcome-state{color:var(--red)}
.vq-outcome-info{display:flex;align-items:baseline;flex-wrap:wrap;min-width:0;gap:2px 7px}
.vq-outcome-info strong{font-weight:550;min-width:0;overflow-wrap:anywhere}
.vq-outcome-info>span{color:var(--ink-3);font:11px var(--font-mono);overflow-wrap:anywhere}
.vq-outcome-info small{width:100%;font-size:12px;color:var(--ink-2);overflow-wrap:anywhere}
.vq-outcome-info .vq-outcome-advice{color:var(--ink-3)}
.vq-single-shift{order:5;flex:1 1 100%;min-width:0;margin-bottom:8px;padding:9px 12px;border-radius:10px;
  background:var(--tint);font-size:var(--unit);line-height:1.5;overflow-wrap:anywhere}
.vq-single-shift>div:first-child{display:flex;align-items:center;gap:5px 10px;min-width:0}
.vq-single-shift strong{color:var(--link);font-weight:600;flex:none}
.vq-single-shift bdi{color:var(--ink);min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.vq-single-shift .vq-link{margin-left:auto;min-width:30px;min-height:30px;justify-content:center}
@container vqviews (max-width:520px){
  .vq-single-shift>div:first-child{flex-wrap:wrap}
  .vq-single-shift bdi{order:2;flex:1 1 100%}
  .vq-single-shift strong{max-width:calc(100% - 42px)}
}
.vq-reschedule{display:flex;flex-wrap:wrap;align-items:center;gap:5px 16px;width:100%;
  font-size:12px;line-height:1.5;margin-top:3px;overflow-wrap:anywhere}
.vq-reschedule>div{display:flex;align-items:baseline;flex-wrap:wrap;gap:1px 7px;min-width:0;color:var(--ink-3)}
.vq-reschedule time{display:block;color:var(--ink-2);font-variant-numeric:tabular-nums}
.vq-reschedule b{color:var(--mint);font-weight:550}
.vq-slot-roll{overflow:clip;min-width:0}
.vq-slot-roll time{position:relative;font-weight:550;color:var(--ink)}
.vq-slot-roll time[data-before]::before{content:attr(data-before) / "";position:absolute;left:0;bottom:100%;pointer-events:none}
.vq-slot-roll time[data-earlier=true]::before{bottom:auto;top:100%}
.vq-page .vq-outcome .vq-locate{align-self:center;min-height:30px;color:var(--link);padding-inline:5px}
@container vqapp (max-width:520px){
  .vq-outcome-toggle{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:1px 7px;padding:9px 10px}
  .vq-outcome-toggle span{grid-column:2;grid-row:2;font-size:12px;overflow-wrap:anywhere}
  .vq-outcome-toggle svg:last-child{grid-column:3;grid-row:1/-1}
  .vq-outcome-filters{padding-inline:9px;gap:4px}
  .vq-outcome-filters button{padding:6px 8px}
  .vq-outcome-list{padding-inline:10px}
  .vq-outcome-list li{grid-template-columns:auto minmax(0,1fr);gap:4px 9px}
  .vq-page .vq-outcome .vq-locate{grid-column:2;justify-self:start;padding:0}
}
@container vqapp (max-width:380px){
  .vq-outcome-filters{display:grid;grid-template-columns:repeat(6,minmax(0,1fr))}
  .vq-outcome-filters button{grid-column:span 2;padding-inline:2px;gap:4px;overflow-wrap:anywhere}
  .vq-outcome-filters button:nth-last-child(-n+2){grid-column:span 3}
  .vq-outcome-list li{grid-template-columns:minmax(0,1fr);gap:2px}
  .vq-page .vq-outcome .vq-locate{grid-column:1}
  .vq-outcome-list{max-height:min(48vh,360px)}
  .vq-reschedule{gap:3px}
  .vq-reschedule>div{width:100%}
}
.vq-name-stack{min-width:0;display:grid;gap:2px;text-align:left}
.vq-name-stack small{color:var(--ink-3);font-size:12px}
.vq-page .vq-match-source{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:12px;line-height:1.45;color:var(--link)}
.vq-task-context{display:flex;align-items:center;gap:6px;min-width:0}
.vq-task-context .vq-tid{max-width:none;margin-left:2px;padding-left:8px;line-height:1.1;border-left:1px solid var(--line-2)}
.vq-queue .vq-task{gap:.65em}
.vq-queue .vq-task .vq-chev{height:1.08em;width:1.08em}
.vq-queue .vq-tid{font-size:max(11px,.74em)}
.vq-queue .vq-tname{font-size:14px;font-weight:600;line-height:1.4}
.vq-tag--waiting{color:var(--link)}
.vq-tag--waiting .vq-dot{background:var(--accent)}
.vq-queue .vq-tag{font-size:inherit;gap:.5em;font-weight:500}
.vq-queue .vq-tag .vq-dot{width:7px;height:7px}
.vq-queue .vq-tag svg{height:1.2em;width:1.2em}
.vq-queue .vq-trow{border-color:var(--rule)}
.vq-queue .vq-cell{font-size:inherit}
.vq-queue .vq-k-cost{color:var(--ink);font-weight:550}
.vq-queue .vq-thead{font-size:12px;font-weight:550;color:var(--ink-3);border-radius:9px;
  background:color-mix(in srgb,var(--ink) 4%,transparent)}
.vq-queue .vq-right{text-align:left}
.vq-row-menu>summary{padding:0 .3em;min-height:max(32px,1.8em);min-width:32px;letter-spacing:.1em;line-height:1;
  color:var(--ink-3);border-radius:8px;transition:color .16s,background-color .16s}
.vq-row-menu>summary:hover,.vq-row-menu[open]>summary{background:var(--panel-hover);color:var(--ink)}
.vq-row-menu .vq-picker{min-width:144px;width:max-content;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.vq-row-menu .vq-link{font-size:13px;border-radius:8px}
.vq-row-menu .vq-link:not(:has(svg)){padding-inline-start:37px}
.vq-row-menu .vq-link--danger{color:var(--red)}
.vq-page [data-above]>.vq-picker{top:auto;bottom:calc(100% + 4px);transform-origin:bottom right}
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
.vq-manage-scope,.vq-scope-note{font-size:12px;color:var(--ink-2);line-height:1.55;overflow-wrap:anywhere}
.vq-manage-scope{text-align:right;margin-bottom:5px;text-wrap:balance}
.vq-scope-note{display:flex;align-items:center;flex-wrap:wrap;gap:2px 12px;width:100%;padding-top:10px}
.vq-page .vq-scope-note .vq-link{margin-left:auto;color:var(--link);min-height:32px}
.vq-app>.vq-insights{border-top:1px solid var(--rule);padding-top:.48em;margin:var(--gap) 0 0;font-size:var(--unit)}
.vq-app>.vq-insights>summary{font-size:14px;font-weight:600;color:var(--ink);gap:.55em}
.vq-app>.vq-insights>summary>.vq-chev{width:1.05em;height:1.05em}
.vq-app>.vq-foot-side{justify-content:flex-end;font-size:12px;color:var(--ink-3);padding:12px 4px 0}
#vq-usage-detail{font-size:var(--unit);margin:clamp(10px,1.05cqw,16px) 0 0}
@container vqapp (min-width:601px){
  .vq-queue .vq-tbody>.vq-trow:first-child{border-top-color:transparent}
  .vq-table .vq-empty{border-top:0}
}
@container vqapp (min-width:355px){
  .vq-queue .vq-k-status .vq-tag{padding:4px 8px;border-radius:8px;background:color-mix(in srgb,currentColor 7%,transparent)}
}
@container vqapp (min-width:761px){
  .vq-queue .vq-trow{grid-template-columns:minmax(0,2.12fr) minmax(112px,1fr) minmax(90px,1fr) minmax(92px,.86fr) minmax(146px,.94fr);
    padding:4px 12px 4px 18px;min-height:60px}
  .vq-queue .vq-thead{min-height:36px}
}
@container vqapp (min-width:1000px){
  .vq-queue .vq-tname{font-size:15px}
  .vq-queue .vq-k-time,.vq-queue .vq-k-cost{font-size:14px}
}

@container vqapp (max-width:960px){
  .vq-window-range,.vq-window-status{font-size:13px}
  .vq-window-info{column-gap:10px}
  .vq-window .vq-zone{display:none}
  .vq-wallet{padding-inline:16px}
  .vq-layout[data-inspecting="true"]{grid-template-columns:minmax(0,1fr) 284px}
  .vq-layout .vq-inspector{padding-left:2.3cqw}
  .vq-line-title{padding-inline:.26em}
  .vq-track{--rail:34px}
  .vq-jumps{gap:.3em}
  .vq-jumps .vq-link+.vq-link::before{margin-inline:.1em}
}
@container vqapp (max-width:760px){
  .vq-layout,.vq-queue{padding-top:12px}
  .vq-queue .vq-tabs .vq-tab{padding-inline:.68em}
  .vq-layout[data-inspecting="true"]{grid-template-columns:100%;grid-template-areas:"views" "track" "inspector";grid-template-rows:auto auto auto}
  .vq-layout .vq-inspector{border-left:0;border-top:1px solid var(--rule);padding:var(--gap) 0 0}
  .vq-inspector>section{position:relative;top:auto}
  .vq-overview{grid-template-columns:minmax(0,1fr);--height:128px;--figure:20px;--card-top:14px}
  .vq-wallet{--wallet-bottom:10px;margin-top:var(--card-gap);min-height:112px;grid-template-rows:auto minmax(36px,1fr) auto}
  .vq-verify .vq-btn{max-width:360px}
  .vq-queue .vq-row-actions{justify-content:flex-end}
  .vq-window .vq-hero{grid-template-columns:1fr 1fr;gap:12px 0}
  .vq-window .vq-hero .vq-budget{grid-column:1/-1;border:0;padding-top:10px;border-top:1px solid var(--line-2)}
  .vq-topbar .vq-actions .vq-report{font-size:0;padding:0 6px}
  .vq-topbar .vq-actions .vq-report svg{width:17px;height:17px;display:block}
  .vq-topbar .vq-appearance>summary{padding-inline:8px}
  .vq-topbar .vq-actions{gap:8px}
  .vq-topbar .vq-actions>.vq-btn--primary{padding-inline:.8em}
  .vq-window .vq-stat{flex-direction:column;align-items:flex-start}
}
@container vqapp (max-width:600px){
  /* Release both gutters to the task content in the narrow host pane. */
  .vq-layout,.vq-queue{--sheet:var(--bg);padding:0;border:0;background:none;box-shadow:none}
  .vq-app>.vq-foot-side{border-top:1px solid var(--rule)}
  .vq-queue .vq-trow:not(.vq-thead){grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"task task" "time actions" "status actions";gap:2px 10px;padding:8px 6px 8px 11px}
  .vq-queue .vq-trow:not([data-session-detail],[data-selecting]){--task-indent:20px}
  .vq-queue .vq-trow::before{left:2px}
  .vq-queue .vq-trow>.vq-k-time,.vq-queue .vq-trow>.vq-k-status,.vq-queue .vq-trow .vq-detail{padding-left:var(--task-indent,0px)}
  .vq-queue .vq-trow>.vq-k-time{color:var(--ink-3);font-size:12px}
  .vq-queue .vq-trow .vq-tag{font-size:12px}
  .vq-queue .vq-trow>.vq-k-status{min-width:0}
  .vq-queue .vq-trow .vq-row-actions{max-width:none}
  .vq-queue .vq-trow .vq-tname{font-size:15px}
  .vq-queue .vq-trow>.vq-task{gap:.45em;padding-block:2px}
  .vq-queue .vq-trow>.vq-row-actions>.vq-link:has(svg){font-size:13px;gap:.25em;padding:0 .3em}
  .vq-window .vq-hero .vq-stat+.vq-stat{border-left:0}
  .vq-window .vq-hero{grid-template-columns:1fr}
  .vq-window .vq-hero .vq-stat{padding:0 14px}
  .vq-topbar .vq-actions{gap:5px}
  .vq-topbar .vq-h1{font-size:18px;gap:6px}
  .vq-topbar .vq-appearance>summary{gap:5px;padding-inline:4px;background:none;box-shadow:none}
  .vq-topbar .vq-swatch{width:1.55em;height:.8em}
  .vq-viewbar{gap:5px 10px}
  .vq-jumps svg:last-child{display:none}
  .vq-views{gap:14px}
  .vq-app>.vq-foot-side{gap:4px 10px}
}
@container vqapp (min-width:355px) and (max-width:600px){
  .vq-queue .vq-trow:not(.vq-thead,[data-session-detail],[data-selecting]){
    grid-template-columns:minmax(0,max-content) minmax(96px,1fr) auto;
    grid-template-areas:"task task task" "time status actions"}
  .vq-queue .vq-trow>.vq-k-status{padding-left:0}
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
  .vq-overview{--figure:18px;--inset:12px}
  .vq-overview button,.vq-window-status,.vq-window-range,.vq-window-clock{font-size:12px}
  .vq-window-info{gap:3px 9px}
  .vq-window-clock strong{font-size:15px}
  .vq-wallet{padding-inline:12px}
  .vq-balance strong[data-empty="true"]{font-size:13px}
  .vq-track{--time:76px;--rail:29px}
  .vq-track .vq-line{grid-template-columns:var(--time) var(--rail) minmax(0,1fr) auto;min-height:62px}
  .vq-line-title strong{font-size:15px}
  .vq-line-title span{font-size:12px}
  .vq-track .vq-line>.vq-link{font-size:12px;gap:2px;padding-inline:1px;min-height:34px}
  .vq-track .vq-line>.vq-link svg{display:none}
  .vq-track .vq-line time{padding-right:6%;font-size:14px}
  .vq-line[data-kind="review"] .vq-node{box-shadow:0 0 0 1px var(--sheet)}
}
@container vqapp (max-width:350px){
  .vq-day-title{font-size:16px}
  .vq-page .vq-topbar{gap:5px 4px}
  .vq-topbar .vq-h1{font-size:15px;gap:4px}
  .vq-topbar .vq-actions>.vq-btn--primary{font-size:12px;padding-inline:7px}
  .vq-topbar .vq-actions .vq-report{width:22px}
  .vq-topbar .vq-actions .vq-btn--primary svg{display:none}
  .vq-views button{font-size:15px}
  .vq-queue .vq-tabs:has(>.vq-tab:nth-child(4)) .vq-tab{padding-inline:.42em;gap:.32em}
  .vq-jumps .vq-link{font-size:12px}
  .vq-jumps svg{display:none}
  .vq-topbar .vq-appearance .vq-picker{right:-52px}
  .vq-track{--time:71px;--rail:25px}
  .vq-track .vq-line{grid-template-columns:var(--time) var(--rail) minmax(0,1fr);padding:5px 0}
  .vq-track .vq-line>time,.vq-track .vq-line>.vq-node{grid-row:1/3}
  .vq-track .vq-line>.vq-link{grid-column:3;justify-self:start;min-height:29px;padding-inline:.35em}
}
@container vqapp (max-width:280px){
  .vq-queue .vq-tabs:has(>.vq-tab:nth-child(4)){display:grid;grid-template-columns:repeat(2,1fr);width:100%}
}

@media(max-height:800px){
  .vq-app{padding-bottom:24px}
  @container vqapp (min-width:761px){
    .vq-overview{--card-top:14px;--height:144px}
    .vq-wallet{--wallet-bottom:10px}
    .vq-track ol{margin-block:10px}
    .vq-layout,.vq-app>.vq-insights{margin-top:12px}
    .vq-layout .vq-inspector{padding-bottom:12px}
    .vq-layout .vq-line{min-height:58px}
  }
}
/* A delivered session keeps one summary line and one place for the details. */
.vq-queue .vq-trow[data-session-detail]{
  grid-template-columns:minmax(0,1fr) auto auto auto;grid-template-areas:"task status cost actions";
  padding:10px 14px 6px;gap:5px clamp(14px,2.2cqw,32px)}
.vq-trow[data-session-detail]>.vq-task{grid-area:task}
.vq-trow[data-session-detail]>.vq-k-status{grid-area:status;min-width:0}
.vq-trow[data-session-detail]>.vq-cell.vq-k-cost{grid-area:cost;display:block;font-weight:600;color:var(--ink)}
.vq-trow[data-session-detail]>.vq-row-actions{grid-area:actions;justify-self:end;gap:.65em}
.vq-trow[data-session-detail] .vq-detail{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:0 8px 0 1.73em}
.vq-trow[data-session-detail] .vq-detail>*{flex:1 1 100%;min-width:0;margin:0}
.vq-trow[data-session-detail] .vq-detail>.vq-receipt-note{flex:1 1 220px;color:var(--ink-3)}
.vq-trow[data-session-detail] .vq-detail>.vq-detail-actions{flex:0 1 auto;margin-left:auto;justify-content:flex-end}
.vq-trow[data-session-detail] .vq-detail>.vq-detail-actions .vq-btn{gap:4px;padding-inline:5px;font-size:12px}
.vq-trow[data-session-detail] .vq-detail>.vq-detail-actions svg{transition:transform .2s var(--ease)}
.vq-trow[data-session-detail] .vq-detail>.vq-detail-actions [aria-expanded="true"] svg{transform:rotate(90deg)}
@container vqapp (min-width:761px){
  .vq-queue .vq-trow.is-open:not(:has(>.vq-confirm)){row-gap:0}
  .vq-trow .vq-fold-body>.vq-detail{margin-top:10px}
  .vq-trow[data-session-detail] .vq-fold-body>.vq-detail{margin-top:5px}
}
.vq-session-facts{display:grid;grid-template-columns:minmax(0,2.5fr) minmax(180px,1fr);
  gap:8px clamp(18px,3cqw,48px);border-block:1px solid var(--line);padding:13px 0;line-height:1.55}
.vq-session-facts dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 16px;align-content:start;margin:0}
.vq-session-facts dl:only-child{grid-column:1/-1}
.vq-session-facts dl>div{display:grid;grid-column:1/-1;grid-template-columns:subgrid}
.vq-session-facts dt{color:var(--ink-3);font-size:12px;line-height:1.68}
.vq-session-facts dd{margin:0;color:var(--ink);overflow-wrap:anywhere;text-wrap:balance}
@container vqapp (max-width:760px){
  .vq-queue .vq-trow[data-session-detail]{grid-template-columns:auto auto minmax(0,1fr);
    grid-template-areas:"task task task" "status cost actions";gap:4px 12px}
  .vq-trow[data-session-detail] .vq-detail{padding:0 3px}
}
@container vqapp (max-width:620px){
  .vq-session-facts{grid-template-columns:minmax(0,1fr);gap:7px}
  .vq-session-facts dl{grid-template-columns:min(34%,9em) minmax(0,1fr);gap:7px 10px}
}
@container vqapp (max-width:375px){
  .vq-queue .vq-trow[data-session-detail]{grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"task task" "status actions" "cost actions";padding:10px 12px;gap:3px 6px}
  .vq-trow[data-session-detail] .vq-detail{padding:6px 0 0;gap:7px}
  .vq-session-facts dl{grid-template-columns:fit-content(40%) minmax(0,1fr);overflow-wrap:anywhere}
}
@container vqapp (max-width:300px){
  .vq-queue .vq-trow[data-selecting]{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);
    grid-template-areas:"task task" "time status" "actions actions"}
  .vq-queue .vq-trow[data-session-detail]{grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"task task" "status cost" "actions actions"}
}
.vq-history-tools{display:flex;align-items:center;gap:.35em .55em;flex-wrap:wrap;color:var(--ink-2);font-size:max(12px,.93em)}
.vq-history-tools:has(>small){flex-basis:100%;padding-top:.55em;border-top:1px solid var(--rule)}
.vq-queue-head:has(.vq-history-tools>.vq-link:only-child) .vq-activity{margin-left:auto}
.vq-history-tools>.vq-link:only-child{background:var(--tint);border-radius:8px;padding-inline:11px}
.vq-history-tools>.vq-link:only-child:hover{background:var(--selected)}
.vq-history-tools .vq-link{min-height:32px;height:auto;font:inherit}
.vq-history-tools .vq-link:not(.vq-link--danger){color:var(--link)}
.vq-history-tools .vq-link--danger{color:var(--red)}
.vq-history-tools .vq-link:last-of-type{margin-left:auto}
.vq-history-tools small{font-size:inherit;color:var(--ink-3)}
.vq-history-tools strong{font-variant-numeric:tabular-nums;color:var(--ink)}
.vq-queue .vq-tbody .vq-trow[data-selecting],.vq-queue .vq-table:has([data-selecting]) .vq-thead{padding-left:44px}
.vq-queue .vq-trow[data-selecting]:has(.vq-select-record input:checked){background:var(--selected)}
.vq-select-record{display:grid;place-items:center;position:absolute;inset:0 auto auto 5px;width:36px;height:48px}
.vq-select-record input{margin:0;cursor:pointer;height:17px;width:17px;accent-color:var(--link)}
.vq-select-record input:disabled{cursor:default;opacity:.42}
.vq-select-record:has(:enabled){cursor:pointer}
/* Paint above the scenery. The mask leaves chart tips, menus and focus rings unclipped. */
.vq-sweep{display:none}
:is(.vq-grid,.vq-wallet,.vq-hero,.vq-chart,.vq-settings-bar,.vq-trow.is-open){
  position:relative;box-shadow:var(--card-shadow)}
@supports (mask-composite:exclude){
  @media (forced-colors:none){
    :is(.vq-hero,.vq-chart,.vq-editor.vq-settings-bar){border-color:transparent;--edge-inset:-1px}
    :is(.vq-grid,.vq-wallet,.vq-hero,.vq-chart,.vq-settings-bar,.vq-trow.is-open,.vq-window-toggle)::after,
    .vq-sweep{
      content:"";position:absolute;inset:var(--edge-inset,0);border-radius:inherit;
      pointer-events:none;z-index:2;padding:1px;background:var(--card-edge);
      mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude}
    .vq-grid .vq-window-toggle::after{opacity:0;z-index:3;border-radius:var(--r-card);
      background:radial-gradient(ellipse 120px 90px at var(--shine-at,50% 0),var(--accent) 2%,
        color-mix(in srgb,var(--accent) 52%,transparent) 41%,transparent 96%);
      transition:opacity .15s ease-out}
    @media (prefers-reduced-motion:no-preference){
      .vq-grid .vq-window-toggle[data-shine]::after{opacity:.95}
      @supports (offset-path:inset(0 round 10px)){
        .vq-sweep{display:block;overflow:hidden;padding:1.5px;background:none;border-radius:var(--r-md)}
        .vq-line .vq-sweep{inset:2px 0 2px var(--time);border-radius:11px}
        .vq-sweep::before{content:"";position:absolute;opacity:0;
          width:clamp(110px,18%,210px);height:46px;offset-path:inset(0 round var(--r-md));offset-rotate:auto;
          background:radial-gradient(ellipse closest-side,var(--mint) 4%,var(--mint-dot) 25%,
            color-mix(in srgb,var(--vq-b) 60%,transparent) 65%,transparent)}
      }
    }
  }
}
@media (prefers-reduced-motion:no-preference){
  .vq-page[data-motion=full] :is(.vq-toast[data-show=true][data-tone=error],.vq-sync-error,
    .vq-ws-new[data-failed=true] .vq-input,.vq-composer:has(.vq-textarea[data-failed=true]),
    .vq-pin[data-failed=true] :is(.vq-choice[data-kind=model],.vq-effort-options),
    .vq-budget-edit:has(#vq-budget-error),.vq-input[aria-invalid=true],.vq-stepper:has(input[aria-invalid=true])){
    animation:vqErrorBorder 180ms ease-out}
  @keyframes vqErrorBorder{from{border-color:transparent}to{border-color:color-mix(in srgb,var(--red) 68%,var(--line))}}
  .vq-page[data-motion=full] .vq-choice[data-confirmed=true]{animation:vqWorkspace 220ms var(--ease)}
  .vq-page[data-motion=full] .vq-choice[data-confirmed=true] .vq-glyph{animation:vqWorkspaceTick 220ms var(--ease)}
  @keyframes vqWorkspace{from{box-shadow:inset 0 0 0 1px var(--link),0 0 0 5px var(--selected)}}
  @keyframes vqWorkspaceTick{from{opacity:0;scale:.8;clip-path:inset(0 100% 0 0)}to{opacity:1;scale:1;clip-path:inset(0)}}
  .vq-page[data-motion=full] .vq-line[data-selected="true"][data-kind="review"]::before{animation:vqSelect .18s var(--ease)}
  @keyframes vqSelect{from{opacity:0;clip-path:inset(0 95% 0 0)}to{opacity:1;clip-path:inset(0)}}
  @container vqapp (max-width:760px){.vq-inspector{--vq-enter:0 8px}}
}
.vq-page :is(.vq-toast[data-tone=error],.vq-sync-error,.vq-budget-edit:has(#vq-budget-error),
  .vq-ws-new[data-failed=true] .vq-input,.vq-composer:has(.vq-textarea[data-failed=true]),
  .vq-pin[data-failed=true] :is(.vq-choice[data-kind=model],.vq-effort-options)){
  border-color:color-mix(in srgb,var(--red) 68%,var(--line))}
@container vqapp (max-width:520px){
  .vq-page .vq-match-source{white-space:normal;overflow-wrap:anywhere;line-height:1.45}
  .vq-line-title strong,.vq-queue .vq-tname{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;
    -webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
  .vq-queue .is-open .vq-tname,.vq-line[data-selected=true] .vq-line-title strong{-webkit-line-clamp:unset}
  .vq-queue .vq-history-tools{row-gap:6px}
  .vq-queue .vq-history-tools .vq-link{min-height:32px}
  .vq-page .vq-scopes .vq-btn{min-height:36px}
  .vq-queue .vq-confirm .vq-editor-title{min-width:0;overflow-wrap:anywhere}
}
@media (max-width:420px){
  .vq-page .vq-toast{gap:7px;padding:9px 10px;bottom:12px}
  .vq-page .vq-toast .vq-undo{min-height:36px;padding:5px 8px}
}
.vq-page[data-motion=simple] *,.vq-page[data-motion=simple] *::before,.vq-page[data-motion=simple] *::after{
  transition:none!important;animation:none!important;scroll-behavior:auto!important}
@media (prefers-reduced-motion:no-preference){
  .vq-page[data-motion=simple] :is(.vq-toast[data-show=true],.vq-ws-new,.vq-pin-fields,
    .vq-choice[data-confirmed=true] .vq-glyph,.vq-editor:not(.vq-budget-edit,.vq-confirm)){
    animation:vqFade 80ms ease-out!important}
}
.vq-page[data-motion=simple] .vq-choice .vq-select::picker(select){animation:none!important}
.vq-page[data-motion=off],.vq-page[data-motion=off] *,.vq-page[data-motion=off] *::before,.vq-page[data-motion=off] *::after{
  transition:none!important;animation:none!important;scroll-behavior:auto!important}
.vq-page[data-motion=off] .vq-choice .vq-select::picker(select){animation:none!important}
.vq-page[data-motion=off] :is(.vq-grid:hover .vq-ripples,.vq-grid:hover .vq-lights,.vq-palette:hover span,
  .vq-h1:hover .vq-mark,button:enabled:active,.vq-dialog-foot .vq-btn--primary:enabled:hover svg,
  .vq-pin-toggle:hover .vq-glyph,.vq-choice:hover .vq-glyph,.vq-report:hover svg){transform:none}
@media (prefers-reduced-motion:reduce){
  .vq-picker .vq-system-motion{display:block}
  .vq-page[data-motion] *{transition:none!important;animation:none!important}
  .vq-page, .vq-page *, .vq-page *::before, .vq-page *::after,
  .vq-overlay, .vq-dialog, .vq-toast{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important}
  .vq-grid:hover :is(.vq-ripples,.vq-lights),.vq-h1:hover .vq-mark,.vq-palette:hover span,.vq-page button:enabled:active,
  .vq-dialog-foot .vq-btn--primary:enabled:hover svg,.vq-pin-toggle:hover .vq-glyph,.vq-choice:hover .vq-glyph,.vq-report:hover svg{transform:none}
  .vq-choice .vq-select::picker(select){animation:none!important}
}
@media (forced-colors:active){
  .vq-appearance .vq-swatch,.vq-palette span{forced-color-adjust:none;outline:1px solid ButtonText}
  .vq-btn--primary{border:1px solid ButtonText}
  .vq-dot{outline:1px solid CanvasText;outline-offset:-1px}
  .vq-view-line{border-bottom:3px solid Highlight}
  .vq-tab[aria-selected="true"]:not(:focus-visible),.vq-state[aria-pressed="true"]:not(:focus-visible),
  .vq-outcome-filters button[aria-pressed=true]:not(:focus-visible),
  .vq-appearance button[aria-pressed="true"]:not(:focus-visible),.vq-line[data-selected="true"]::before{
    outline:1px solid Highlight;outline-offset:-2px}
  .vq-track ol::before{border-left:1px solid CanvasText;opacity:1}
  .vq-line:not([data-kind="review"]) .vq-node{border:2px solid CanvasText}
  .vq-line[data-kind="running"] .vq-node{outline:1px solid Highlight;outline-offset:2px}
  .vq-composer:focus-within,.vq-find:focus-within{outline:2px solid Highlight}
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

    function slotWall(local, timeZone) {
      if (typeof local !== 'string') return null
      const match = /^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?)(?: \(([^()]+)\))?$/.exec(local)
      if (!match || (match[2] && timeZone && match[2] !== timeZone)) return null
      const wall = match[1].replace('T', ' ')
      const localMs = clockMs(parseLocal(wall))
      const stamp = new Date(localMs).toISOString().replace('T', ' ').slice(0, wall.length)
      return stamp === wall ? { wall, localMs, zone: timeZone || match[2] } : null
    }

    // Write receipts carry both an absolute time and the wall clock displayed
    // by the Host. Check them in the Host's zone, including daylight changes.
    function matchesSlot(instant, local, timeZone) {
      if (typeof instant !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(instant)) return false
      const at = Date.parse(instant)
      if (!Number.isFinite(at) || new Date(clockMs(parseLocal(instant))).toISOString().slice(0, 19) !== instant.slice(0, 19)) return false
      const slot = slotWall(local, timeZone)
      if (!slot || Math.abs(slot.localMs - at) > 14 * 3_600_000 + 60_000) return false
      const { wall, zone } = slot
      if (!zone) return true
      try {
        const format = new Intl.DateTimeFormat('en-US', {
          timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        })
        const p = Object.fromEntries(format.formatToParts(at).map(part => [part.type, part.value]))
        const formatted = p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second
        return wall === formatted.slice(0, wall.length)
      } catch {
        // An older browser may lack the Host's zone. The calendar and
        // plausible UTC offset checks above still apply.
        return true
      }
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

    function moneySymbol(currency) {
      return currency === 'cny' ? '¥' : '$'
    }

    // Round after conversion. A positive charge must not look free, and
    // rounding spend up to the daily limit must not imply exhaustion.
    function money(value, currency, cap) {
      const number = hostNumber(value)
      if (number === null) return '—'
      const symbol = moneySymbol(currency)
      const rate = currency === 'cny' ? CNY_PER_USD : 1
      const amount = number * rate
      const text = amount.toFixed(2)
      if (amount > 0 && text === '0.00') return '<' + symbol + '0.01'
      if (number < cap && amount < Number(text) && text === (cap * rate).toFixed(2)) return '<' + symbol + text
      return symbol + text
    }

    function estimatedMoney(value, currency) {
      const amount = money(value, currency)
      return amount.startsWith('<') ? amount : '≈ ' + amount
    }

    // The editable field and the slider readout share the draft's precision.
    function budgetText(amount) {
      const cents = amount.toFixed(2)
      return Number(cents) === amount ? cents : String(amount)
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
      if (typeof code === 'string' && Object.hasOwn(t.errors, code)) return t.errors[code]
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
            if (!state && part?.ok === true && part.window && Array.isArray(part.queue?.items)) {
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

    async function fetchPanelJson(path, init) {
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
          // Keep codes and known reasons for translation, without exposing
          // private paths or other Host diagnostics in the dialog.
          const failure = new Error(`HTTP ${response.status}`)
          failure.code = typeof payload?.error === 'string' ? payload.error : 'http_error'
          failure.status = response.status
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
    const IconMinus = icon(['M5.5 12h13'])
    const IconReport = icon([
      'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v6a3.5 3.5 0 0 1-3.5 3.5H11l-5.5 4v-4A3.5 3.5 0 0 1 3 13.5v-6A3.5 3.5 0 0 1 6.5 4Z',
      'M7.5 9h9m-9 3.5h5.5',
    ])
    const IconFolder = icon(['M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18'])
    const IconPaperclip = icon(['M20.5 11.5 11 21a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7L8.7 17.7a2 2 0 0 1-2.8-2.8l8.7-8.7'])
    const IconLayers = icon(['m12 3 10 5-10 5L2 8l10-5ZM2.5 12l9.5 5 9.5-5M2.5 16l9.5 5 9.5-5'])
    const IconThought = icon(['M9 18c0-3-4-4-4-9a7 7 0 1 1 14 0c0 5-4 6-4 9M9 18h6m-5 3h4M9.5 10l2.5 2.5 2.5-2.5M12 12.5V18'])
    const IconModel = icon(['m12 2 9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5'])
    const IconShield = icon(['M12 2.5 4 6v5c0 4.8 3.2 8.4 8 10.5 4.8-2.1 8-5.7 8-10.5V6l-8-3.5Z', 'm8.8 11.7 2.2 2.2 4.3-4.5'])
    const IconInfo = icon(['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 11v5M12 7.5v.2'])
    const IconTick = icon(['m4.5 12.5 5 5 10-11'])
    const IconQueue = icon(['M4 6h16M4 12h8M4 18h6M17.5 12v8m-4-4h8'])
    const IconDuplicate = icon(['M8 10a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2ZM16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1'])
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
        if (item.dispatchHeld && item.status === 'active') return { kind: 'held', reason: 'held' }
        if (item.verifyBeforeResume) return { kind: 'review', reason: 'verify' }
        if (item.status === 'active' && now - Date.parse(item.scheduledAt) >= 60000) {
          return { kind: 'review', reason: 'overdue' }
        }
        return null
      }
      if (item.receipt?.state === 'waiting') return { kind: 'waiting', reason: 'waiting' }
      if (item.executionActive || item.receipt?.state === 'running') return { kind: 'running' }
      if (!sent) return { kind: 'review', reason: 'missing' }
      if (pendingCosts && !item.receipt) return { kind: 'loading' }
      const kind = item.receipt?.state
      if (['pending', 'done', 'completed', 'failed'].includes(kind)) return { kind, reason: kind }
      const age = now - Date.parse(item.delivery?.deliveredAt || item.lastDelivery?.deliveredAt)
      if (age >= 0 && age < 60_000) return { kind: 'pending', reason: 'syncing' }
      if (kind === 'notFound') return { kind, reason: kind }
      return { kind: 'review', reason: 'unknown' }
    }

    function StatusTag(props) {
      const { status, activity, t } = props
      const tone = activity === 'failed' ? 'failed' : activity === 'running' || activity === 'completed' ? 'mint'
        : activity === 'review' || activity === 'waiting' ? 'amber'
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
      const glyph = props.confirmed ? IconTick : kind === 'workspace' ? IconFolder : kind === 'model' ? IconModel : IconShield
      const option = entry => h('option', {
        key: entry.value,
        value: entry.value,
        title: entry.detail || entry.name,
        'data-detail': entry.detail && entry.detail !== entry.name ? entry.detail : undefined,
      }, entry.name)

      return h('div', {
        className: 'vq-choice', 'data-kind': kind, 'data-default': value === '' ? 'true' : undefined,
        'data-confirmed': props.confirmed ? 'true' : undefined,
      },
        h('div', { className: 'vq-choice-face', 'aria-hidden': 'true' },
          h('span', { className: 'vq-glyph' }, h(glyph, { size: 18 })),
          h('span', { className: 'vq-choice-copy' },
            kind !== 'workspace' ? h('span', { className: 'vq-choice-label' },
              label, group ? h('span', null, ' · ', group.label) : null) : null,
            h('strong', { key: value }, name),
            hint ? h('span', { className: 'vq-choice-hint' }, hint) : null),
          h(IconChevron, { size: 15, className: 'vq-choice-chevron' })),
        h('select', {
          className: 'vq-select', 'aria-label': label, title, disabled: props.disabled,
          'aria-describedby': props.describedBy,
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
          props.savingDefault ? h('span', { role: 'status' }, h(IconRefresh, { size: 13, className: 'vq-spin' }), t.savingTask)
            : props.onSaveDefault ? h('div', { className: 'vq-model-actions' },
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
          kind: 'model', label: t.modelLabel, value: model, onChange: onModel, disabled: props.busy,
          describedBy: props.modelFailed ? 'vq-form-feedback' : undefined,
          options: [inherit(modelText(t, props.defaults?.model)), ...modelGroups(t, modelOptions)], fallback: modelText(t, model),
        }),
        h(Select, {
          kind: 'permission', label: t.permissionLabel, value: permission, onChange: onPermission, disabled: props.busy,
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
      // Older hosts may repeat the cumulative session bill on every delivery.
      // Select the most recent one before assigning it to a local day.
      const latest = new Map()
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || item.status !== 'ended' || item.receipt?.sharedCost) continue
        const when = parseLocal(item.delivery?.deliveredAtLocal ?? item.receipt?.finishedAtLocal)
        if (!when) continue
        const id = item.delivery?.targetSessionId || item.lastDelivery?.targetSessionId || item
        const at = Date.parse(item.delivery?.deliveredAt ?? item.lastDelivery?.deliveredAt) || clockMs(when)
        if (latest.get(id)?.at > at) continue
        latest.set(id, { item, when, at })
      }
      for (const { item, when } of latest.values()) {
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
      const today = t.dateLine(t.weekdayNames[new Date(Date.UTC(now.y, now.mo - 1, now.d)).getUTCDay()], now.mo, now.d)
      const hasWindows = Array.isArray(info?.windows) && info.windows.length > 0
      const zone = info?.windowZone || info?.timeZone
      const position = percent.toFixed(2) + '%'

      return h('section', { className: 'vq-chart vq-band-block', 'aria-label': t.bandTitle },
        h('div', { className: 'vq-chart-head' },
          h('h3', null, h(IconTiers, { size: 17 }), t.bandTitle),
          h('span', { className: 'vq-hero-date' }, today),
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
          zone ? h('span', null, zone) : null,
          props.duration ? h('span', null, h(IconClock, { size: 14 }), props.duration) : null) : null,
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

    // Each card owns its drawing resources. The dialog and the dashboard have
    // different sizes and independent pointer targets, even with the same palette.
    const landscapes = new WeakMap()
    const sceneryTextures = {}
    const VALLEY_ENTRY_MS = 6000
    const SCENE_HEIGHT = 216
    const SEA_LEVEL = 168

    function Landscape({ kind, theme, motionLevel = 'full', dialog = false, obscured = false, inside }) {
      const ref = useRef(null)
      // Preserve the timeline while changing appearance, without restarting on clock ticks.
      const entry = useRef({ start: null })
      useLayoutEffect(() => {
        const node = ref.current
        if (!node) return
        return attachLandscape(node, kind, theme === 'light', dialog, entry.current, motionLevel)
      }, [dialog])
      useLayoutEffect(() => {
        landscapes.get(ref.current)?.update(inside, !dialog && obscured, kind, theme === 'light', motionLevel)
      }, [inside, obscured, kind, theme, dialog, motionLevel])

      const layers =
        kind === 'island'
          ? islandLayers()
          : kind === 'aurora'
            ? auroraLayers(dialog ? 'vq-dialog-tide' : 'vq-north')
            : sunsetLayers()
      return h(
        'div',
        { className: 'vq-scene', ref, 'data-scene': kind, 'aria-hidden': 'true' },
        ...layers,
        h('span', { className: 'vq-bloom' }),
        // The number of fallback SVG layers varies by palette. Keep the same backing store.
        h('canvas', { key: 'landscape', className: 'vq-landscape', 'data-mode': theme }),
      )
    }

    function attachLandscape(node, kind, light, dialog, entry, motionLevel) {
      const canvas = node.querySelector('canvas')
      const host = node.parentElement
      const edge = dialog ? null : host.querySelector('.vq-window-toggle')
      if (!canvas?.getContext || !window.Path2D || !window.requestAnimationFrame) return
      // Paint through the gap on one canvas, then show the far crop behind the wallet.
      // The two cards always share the same waterline, terrain, clock and pointer motion.
      const overview = dialog ? null : host.closest('.vq-overview')
      const tail = overview?.querySelector('.vq-panorama')
      const crop = tail?.querySelector('canvas')
      const context = crop?.getContext('2d', { alpha: false })
      const surfaces = context ? [host, tail.parentElement] : [host]
      const picker = overview?.closest('.vq-page')?.querySelector('.vq-appearance')
      const preference = window.matchMedia?.(REDUCE_MOTION)
      const labelSelector = dialog ? '.vq-plan' : '.vq-window-info, .vq-window-clock'
      const still = () => motionLevel !== 'full' || preference?.matches
      let painting,
        startFrame = null,
        frame = 0,
        timer = 0,
        idle = null,
        preparing = false,
        last = 0,
        air = 0,
        nextPaint = 0
      let panX = 0,
        panY = 0,
        hover = 0,
        targetX = 0,
        targetY = 0,
        over = 0
      let ready = false,
        disposed = false,
        visible = true,
        covered = false
      const canShow = () => !disposed && visible && !covered && document.visibilityState !== 'hidden'
      const enabled = () => ready && !preparing && canShow()
      const resizeObserver = window.ResizeObserver && new ResizeObserver(resize)
      const visibilityObserver =
        window.IntersectionObserver &&
        new IntersectionObserver(entries => {
          const next = entries[entries.length - 1].isIntersecting
          if (visible === next) return
          visible = next
          sync()
        })

      function cancel() {
        if (frame) window.cancelAnimationFrame(frame)
        if (timer) clearTimeout(timer)
        frame = timer = last = nextPaint = 0
      }

      // Only warm other palettes while the appearance picker is in use.
      function warm() {
        if (!picker || idle !== null || !enabled() || !window.requestIdleCallback) return
        idle = window.requestIdleCallback(deadline => {
          idle = null
          if (!enabled() || (!picker.open && !picker.matches(':hover,:focus-within'))) return
          if (deadline.timeRemaining() < 1) return warm()
          const until = performance.now() + Math.min(5, deadline.timeRemaining())
          try {
            if (!painting.prepare('aurora', light, until) ||
                !painting.prepare('sunset', light, until) ||
                !painting.prepare('aurora', !light, until)) warm()
          } catch {
            // Opportunistic preparation must not disturb the visible palette.
          }
        })
      }

      function schedule() {
        // While switching, the timer continues preparation even if the pointer leaves.
        if (preparing) return
        if (timer) {
          clearTimeout(timer)
          timer = 0
        }
        if (!frame && enabled() && !still()) frame = window.requestAnimationFrame(tick)
      }

      function tick(now) {
        frame = 0
        if (!enabled() || still()) return
        if (now < nextPaint) return schedule()
        const dt = last ? Math.max(0, Math.min(0.14, (now - last) / 1000)) : 0.016
        last = now
        air += dt
        const speed = 1 - Math.exp(-dt * 5.7)
        panX += (targetX - panX) * speed
        panY += (targetY - panY) * speed
        hover += (over - hover) * (1 - Math.exp(-dt * 4))
        const animating = paint(now)
        const moving = Math.abs(targetX - panX) + Math.abs(targetY - panY) + Math.abs(over - hover) > 0.002
        if (!enabled()) return
        // Keep ambient motion inexpensive. A pointer or price change wakes it immediately.
        if (animating || moving) {
          nextPaint = now + (kind === 'aurora' ? 30 : 15)
          schedule()
        } else {
          timer = setTimeout(
            () => {
              timer = 0
              schedule()
            },
            kind === 'aurora' ? 91 : 65,
          )
        }
      }

      function paint(now) {
        const elapsed = entry.start === null ? 0 : Math.max(0, Math.min(VALLEY_ENTRY_MS, now - entry.start))
        const entering = entry.start !== null && elapsed < VALLEY_ENTRY_MS
        try {
          painting.paint(kind, light, elapsed, air, panX, panY, hover)
          if (context) {
            if (crop.width !== painting.cropWidth) crop.width = painting.cropWidth
            if (crop.height !== canvas.height) crop.height = canvas.height
            context.drawImage(canvas, canvas.width - crop.width, 0, crop.width, crop.height,
              0, 0, crop.width, crop.height)
            tail.toggleAttribute('data-drawn', true)
          }
          node.toggleAttribute('data-drawn', true)
          node.toggleAttribute('data-entering', entering)
        } catch {
          // A failed or unsupported graphics context must never disable queue actions.
          dispose()
        }
        return entering
      }

      function resize() {
        if (disposed || startFrame !== null || (!ready && !canShow())) return
        const box = node.getBoundingClientRect()
        if (!box.width || !box.height) {
          ready = false
          cancel()
          return
        }
        // If a translation wraps or the dialog is short, reserve sky above the
        // drawing. Neither layout nor the aspect ratio of the sun is changed.
        let room = box.height
        for (const label of host.querySelectorAll(labelSelector))
          room = Math.min(room, box.bottom - label.getBoundingClientRect().bottom)
        const height = Math.max(1, Math.min(box.height, Math.floor(room / (dialog ? 0.61 : 0.55))))
        // The top of a tall aurora may pass between the two text blocks. The
        // dialog has two full rows of figures, so keep its highlights below both.
        let textEnd = 0.27
        if (!dialog) {
          const range = document.createRange()
          for (const label of host.querySelectorAll('.vq-day-title,.vq-window-status,.vq-window-range')) {
            range.selectNodeContents(label)
            textEnd = Math.max(textEnd, (range.getBoundingClientRect().right - box.left) / box.width)
          }
        }
        const cutoff = Math.max(0, height - room)
        canvas.style.maskImage = dialog
          ? 'linear-gradient(transparent, #0001 ' +
            cutoff +
            'px, black ' +
            (cutoff + Math.min(24, height * 0.2)) +
            'px)'
          : height < box.height - 1
            ? 'linear-gradient(transparent, black 14%)'
            : ''
        const ratio = Math.min(2, Math.max(1.4, window.devicePixelRatio || 1))
        const widthPx = Math.round(box.width * ratio)
        const heightPx = Math.round(height * ratio)
        const right = context && tail.getBoundingClientRect()
        const cropWidth = right ? Math.max(1, Math.round(right.width * ratio)) : 0
        const gap = right ? Math.round(Math.max(0, right.left - box.right) * ratio) : 0
        const total = widthPx + gap + cropWidth
        if (right) {
          const water = Math.min(height, right.height) * (1 - SEA_LEVEL / SCENE_HEIGHT)
          tail.parentElement.style.setProperty('--sea-offset', water + 'px')
        }
        if (ready && painting.total === total && painting.height === heightPx && painting.textEnd === textEnd &&
            painting.leftWidth === widthPx && painting.cropWidth === cropWidth) return
        try {
          painting ??= createLandscape(canvas)
          canvas.style.height = height + 'px'
          if (context) {
            canvas.style.width = (100 * total / widthPx) + '%'
            crop.style.height = height + 'px'
            crop.style.maskImage = canvas.style.maskImage
          }
          painting.resize(widthPx, heightPx, total, cropWidth, textEnd)
          ready = true
          sync()
        } catch {
          dispose()
        }
      }

      function sync() {
        if (disposed) return
        cancel()
        if (!canShow() || still()) {
          targetX = targetY = over = panX = panY = hover = 0
          edge?.removeAttribute('data-shine')
          if (entry.start !== null) entry.start = performance.now() - VALLEY_ENTRY_MS
          node.removeAttribute('data-entering')
        }
        if (!canShow()) return
        if (!ready) return resize()
        try {
          // A quick click can beat the idle work. Yield between batches, leave
          // the previous panorama intact and let subsequent choices supersede it.
          preparing = !painting.prepare(kind, light, performance.now() + 5)
          if (preparing) {
            timer = setTimeout(sync, 0)
            return
          }
        } catch {
          return dispose()
        }
        const entering = paint(performance.now())
        if (!enabled()) return
        if (entering) schedule()
        else if (!still()) timer = setTimeout(schedule, kind === 'aurora' ? 91 : 65)
        if (picker?.open) warm()
      }

      function point(event) {
        if (!enabled() || still()) return
        const primary = event.currentTarget === host
        const box = event.currentTarget.getBoundingClientRect()
        const x = event.clientX - box.left
        const y = event.clientY - box.top
        targetX = Math.max(-1, Math.min(1, (2 * x) / box.width - 1))
        targetY = Math.max(-1, Math.min(1, (2 * y) / box.height - 1))
        if (edge) {
          const near = primary && event.pointerType !== 'touch' && Math.min(x, y, box.width - x, box.height - y) < 48
          if (near) edge.style.setProperty('--shine-at', Math.round(x) + 'px ' + Math.round(y) + 'px')
          edge.toggleAttribute('data-shine', near)
        }
        over = 1
        schedule()
      }

      function leave(event) {
        if (event.type === 'pointerup' && event.pointerType === 'mouse') return
        targetX = targetY = over = 0
        edge?.removeAttribute('data-shine')
        schedule()
      }

      const listeners = {
        pointerenter: point,
        pointermove: point,
        pointerdown: point,
        pointerleave: leave,
        pointercancel: leave,
        pointerup: leave,
      }
      function dispose() {
        disposed = true
        if (startFrame !== null) window.cancelAnimationFrame(startFrame)
        cancel()
        resizeObserver?.disconnect()
        visibilityObserver?.disconnect()
        if (idle !== null) window.cancelIdleCallback?.(idle)
        picker?.removeEventListener('pointerenter', warm)
        picker?.removeEventListener('toggle', warm)
        preference?.removeEventListener?.('change', sync)
        document.removeEventListener('visibilitychange', sync)
        window.removeEventListener('resize', resize)
        for (const surface of surfaces)
          for (const [type, fn] of Object.entries(listeners)) surface.removeEventListener(type, fn)
        tail?.removeAttribute('data-drawn')
        tail?.parentElement?.style.removeProperty('--sea-offset')
        canvas.style.removeProperty('width')
        edge?.removeAttribute('data-shine')
        edge?.style.removeProperty('--shine-at')
        landscapes.delete(node)
        node.removeAttribute('data-drawn')
        node.removeAttribute('data-entering')
      }

      landscapes.set(node, {
        enter() {
          if (!canShow() || still() || entry.start !== null) return
          entry.start = performance.now()
          sync()
        },
        update(inside, obscured, nextKind, nextLight, nextMotion) {
          const changed = kind !== nextKind || light !== nextLight || motionLevel !== nextMotion
          motionLevel = nextMotion
          kind = nextKind
          light = nextLight
          const reset = !inside && entry.start !== null
          if (reset) entry.start = null
          if (!changed && !reset && covered === obscured) return
          covered = obscured
          if (changed) {
            air = 0
            panX = panY = hover = targetX = targetY = over = 0
          }
          sync()
        },
      })
      for (const surface of surfaces)
        for (const [type, fn] of Object.entries(listeners)) surface.addEventListener(type, fn, { passive: true })
      picker?.addEventListener('pointerenter', warm, { passive: true })
      picker?.addEventListener('toggle', warm)
      preference?.addEventListener?.('change', sync)
      document.addEventListener('visibilitychange', sync)
      window.addEventListener('resize', resize)
      // Let the queue and SVG reach the screen before generating textures.
      // ResizeObserver also runs before paint, so gate its first callback too.
      startFrame = window.requestAnimationFrame(() => {
        startFrame = window.requestAnimationFrame(() => {
          startFrame = null
          resize()
        })
      })
      visibilityObserver?.observe(overview || node)
      resizeObserver?.observe(node)
      if (context) resizeObserver?.observe(tail)
      for (const label of host.querySelectorAll(labelSelector + ',.vq-window-status,.vq-window-range'))
        resizeObserver?.observe(label)
      return dispose
    }

    // One painter per mounted surface. Palette changes reuse the same textures,
    // logical coordinate system and animation clock, including during a valley entry.
    function createLandscape(canvas) {
      const g = canvas.getContext('2d', { alpha: false })
      if (!g) throw new Error('Canvas unavailable')
      let kind, light, view, w, span,
        scale,
        t = 0,
        air = 0,
        panX = 0,
        panY = 0,
        hover = 0
      const tau = Math.PI * 2,
        clamp = v => Math.min(1, Math.max(0, v)),
        mix = (a, b, t) => a + (b - a) * t
      function smooth(a, b, x) {
        let k = clamp((x - a) / (b - a))
        return k * k * (3 - 2 * k)
      }
      let seed = 73192
      function rnd() {
        seed = (1664525 * seed + 1013904223) >>> 0
        return seed / 4294967296
      }
      const noiseTable = Float32Array.from({ length: 4096 }, () => rnd() * 2 - 1)
      function noise(x) {
        const i = Math.floor(x)
        return mix(noiseTable[i & 4095], noiseTable[(i + 1) & 4095], smooth(0, 1, x - i))
      }
      const rgb = s => [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16))
      const blend = (a, b, t) => a.map((c, i) => mix(c, b[i], t))
      const ink = (a, alpha = 1) => 'rgba(' + a.map(Math.round).join(',') + ',' + clamp(alpha) + ')'
      function gradient(gr, stops) {
        for (const [p, c] of stops) gr.addColorStop(p, c)
        return gr
      }
      function wash(x, y, w, h, c, opacity, falloff = 0.42) {
        g.save()
        g.translate(x, y)
        g.scale(w, h)
        g.fillStyle = gradient(g.createRadialGradient(0, 0, 0, 0, 0, 1), [
          [0, ink(c, opacity)],
          [falloff, ink(c, opacity * 0.51)],
          [1, ink(c, 0)],
        ])
        g.fillRect(-1, -1, 2, 2)
        g.restore()
      }

      const H = SCENE_HEIGHT
      function bitmap(width, height, gen) {
        const tex = document.createElement('canvas')
        tex.width = width
        tex.height = height
        const ctx = tex.getContext('2d'),
          d = ctx.createImageData(width, height)
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) gen(d.data, (x + y * width) * 4, x, y)
        ctx.putImageData(d, 0, 0)
        return tex
      }
      // Fine, feathered layers of mist. Cache the texture, then advect it along the valley.
      function vapor(id) {
        const n = (x, y) => {
          let ix = Math.floor(x),
            iy = Math.floor(y),
            u = smooth(0, 1, x - ix),
            v = smooth(0, 1, y - iy)
          const at = (a, b) => noiseTable[(a + b * 127 + id * 281) & 4095]
          return mix(mix(at(ix, iy), at(ix + 1, iy), u), mix(at(ix, iy + 1), at(ix + 1, iy + 1), u), v)
        }
        return bitmap(820, 80, (d, i, x, y) => {
          const u = x / 820,
            v = y / 80
          const density =
            0.58 * n(u * 10, v * 3) + 0.26 * n(u * 30, v * 8) + 0.13 * n(u * 85, v * 18) + 0.065 * n(u * 180, v * 31)
          const center = 0.49 + 0.095 * noise(u * 8 + id * 16) + 0.065 * noise(u * 18 + id * 9)
          let a = Math.exp(-Math.pow((v - center) * (id === 1 ? 7 : 4), 2)) * smooth(0, 0.14, u) * smooth(1, 0.86, u)
          const light = clamp((density + 0.33) * 1.42)
          d[i] = 255
          d[i + 1] = id === 1 ? 169 : 209
          d[i + 2] = id === 1 ? 132 : 198
          d[i + 3] = Math.round(255 * light * a)
        })
      }

      const { sin, cos, abs, exp, pow, sqrt, PI } = Math
      function makeRand(v) {
        return () => {
          v = (Math.imul(v, 1664525) + 1013904223) >>> 0
          return v / 4294967296
        }
      }
      function line(x1, y1, x2, y2, c, lineW = 1) {
        g.strokeStyle = c
        g.lineWidth = lineW
        g.beginPath()
        g.moveTo(x1, y1)
        g.lineTo(x2, y2)
        g.stroke()
      }
      function dot(x, y, r, col) {
        g.fillStyle = col
        g.beginPath()
        g.arc(x, y, r, 0, tau)
        g.fill()
      }
      function oval(x, y, rx, ry, col) {
        g.fillStyle = col
        g.beginPath()
        g.ellipse(x, y, rx, ry, 0, 0, tau)
        g.fill()
      }
      function shape(ps, c) {
        g.fillStyle = c
        g.beginPath()
        for (const [x, y] of ps) g.lineTo(x, y)
        g.closePath()
        g.fill()
      }
      function spark(x, y, r, c, opacity) {
        g.save()
        g.translate(x, y)
        wash(0, 0, r * 2.4, r * 2.4, c, opacity * 0.24)
        shape(
          [
            [-0.88 * r, 0],
            [-0.18 * r, -0.135 * r],
            [0, -r * 1.43],
            [0.15 * r, -0.16 * r],
            [r * 0.88, 0],
            [0.16 * r, 0.135 * r],
            [0, r * 1.37],
            [-0.16 * r, 0.135 * r],
          ],
          ink(c, opacity),
        )
        g.restore()
      }
      function vgrad(y1, y2, stops) {
        return gradient(
          g.createLinearGradient(0, y1, 0, y2),
          stops.map(([n, c]) => [n, c[0] === '#' || c.startsWith('rgb') ? c : '#' + c]),
        )
      }
      function distantStars(count, bright, twinkle, minY, maxY) {
        const rand = makeRand(8976)
        for (let i = 0; i < count * span / w; i++) {
          const u = rand(),
            v = mix(minY, maxY, rand()),
            r = pow(rand(), 3) * 0.82 + 0.25
          const cx = u * span - panX * 1.3
          const clear = Math.max(
            smooth(82, 111, v),
            smooth(0.29, 0.43, cx / w) * smooth(0.85, 0.75, cx / w) * smooth(350, 810, w),
          )
          const luminosity = bright * (0.54 + 0.28 * sin(air * 0.9 + i * 2.1) + twinkle * 0.14) * (0.18 + 0.82 * clear)
          if (luminosity < 0.045) continue
          dot(cx, v, r, ink(i % 5 ? [227, 251, 255] : [255, 217, 184], luminosity))
          if (r > 0.89 && i % 3 === 0) wash(cx, v, 3.8, 3.8, [162, 247, 255], luminosity * 0.4)
        }
      }
      function vaporLayer(tex, x, y, width, height, a) {
        g.globalAlpha = clamp(a)
        g.drawImage(tex, x, y, width, height)
        g.globalAlpha = 1
      }
      function axis(points, u) {
        let i = 1
        while (i < points.length - 1 && points[i][0] < u) i++
        const a = points[i - 1],
          b = points[i]
        return mix(a[1], b[1], clamp((u - a[0]) / (b[0] - a[0])))
      }
      // Keep the original composition in the left card and dialog. Beyond its
      // edge, distribute the new control points across the available second card.
      function extendProfile(points, continuation) {
        if (span === w) return points
        const edge = points.at(-1)[0]
        return points.concat(continuation.map(([u, y]) => [mix(edge, span / w, u), y]))
      }
      function breath(p) {
        return sin(smooth(0, 1, p) * PI)
      }
      function locationCache(fn) {
        let key = '',
          ret
        return (s, ...params) => {
          if (s !== key) {
            key = s
            ret = fn(...params)
          }
          return ret
        }
      }

      const nebula = sceneryTextures.nebula ??= vapor(0)
      let clouds
      if (!sceneryTextures.grain) {
        sceneryTextures.grain = bitmap(205, 203, (d, i) => {
          d[i] = d[i + 1] = d[i + 2] = rnd() > 0.5 ? 255 : 0
          d[i + 3] = Math.round(rnd() * 6)
        })
        sceneryTextures.starSeed = seed
      }
      const pattern = g.createPattern(sceneryTextures.grain, 'repeat')
      const views = new Map()
      // Consume each preparation step once. An actual selection can take over a
      // partially warmed view without duplicating work or changing the active one.
      function prepareOnce(steps) {
        let job
        return until => {
          if (job === null) return true
          job ??= steps()
          do {
            if (job.next().done) {
              job = null
              return true
            }
          } while (performance.now() < until)
          return false
        }
      }
      const painter = {
        textEnd: 0.27,
        prepare(palette, isLight, until) {
          if (palette !== 'aurora') clouds ??= sceneryTextures.clouds ??= vapor(1)
          if (!views.has(palette)) {
            views.set(palette, palette === 'island' ? createIsland() : palette === 'aurora' ? createAurora() : createSunset())
          }
          return views.get(palette).prepare?.(until, isLight) ?? true
        },
        resize(width, height, total, cropWidth, textEnd) {
          this.cropWidth = cropWidth
          if (this.total === total && this.height === height && this.leftWidth === width && this.textEnd === textEnd) return
          this.total = total
          this.height = height
          this.textEnd = textEnd
          scale = height / H
          this.leftWidth = width
          w = width / scale
          span = total / scale
          views.clear()
        },
        paint(palette, isLight, elapsed, seconds, x, y, over) {
          // Resizing clears a canvas. Delay it until the replacement frame is ready.
          if (canvas.width !== this.total) canvas.width = this.total
          if (canvas.height !== this.height) canvas.height = this.height
          kind = palette
          light = isLight
          view = views.get(kind)
          t = elapsed
          air = seconds
          panX = x
          panY = y
          hover = over
          g.setTransform(scale, 0, 0, scale, 0, 0)
          g.globalAlpha = 1
          g.globalCompositeOperation = 'source-over'
          view.draw()
          g.setTransform(1, 0, 0, 1, 0, 0)
          g.globalAlpha = kind === 'sunset' ? 0.68 : 0.59
          g.fillStyle = pattern
          g.fillRect(0, 0, canvas.width, canvas.height)
          g.globalAlpha = 1
        },
      }
      return painter
      function createIsland() {
        // A lagoon with independent coastal silhouettes, forward-scattering light and moving capillary waves.
        const shores = [
          [
            [0, 137],
            [0.026, 142],
            [0.052, 143],
            [0.095, 158],
            [0.134, 162],
            [0.182, 166],
            [0.24, 167],
            [0.29, 160],
            [0.312, 160],
            [0.351, 151],
            [0.366, 151],
            [0.387, 146],
            [0.402, 144],
            [0.421, 147],
            [0.441, 155],
            [0.459, 156],
            [0.478, 161],
            [0.51, 162],
            [0.536, 166],
            [0.565, 168],
            [0.735, 169],
            [0.755, 165],
            [0.779, 164],
            [0.807, 156],
            [0.832, 154],
            [0.868, 143],
            [0.905, 146],
            [0.96, 136],
            [1, 137],
          ],
          [
            [0, 134],
            [0.03, 138],
            [0.055, 149],
            [0.079, 151],
            [0.107, 160],
            [0.156, 166],
            [0.221, 170],
            [0.267, 166],
            [0.29, 166],
            [0.328, 158],
            [0.38, 168],
            [0.413, 169],
            [0.45, 163],
            [0.475, 166],
            [0.513, 170],
            [0.793, 170],
            [0.821, 163],
            [0.851, 161],
            [0.863, 155],
            [0.9, 152],
            [0.925, 146],
            [0.939, 135],
            [0.951, 132],
            [0.966, 135],
            [0.982, 134],
            [1, 129],
          ],
          [
            [0, 148],
            [0.043, 153],
            [0.054, 158],
            [0.088, 161],
            [0.115, 168],
            [0.141, 169],
            [0.18, 171],
            [0.831, 171],
            [0.85, 166],
            [0.876, 163],
            [0.9, 163],
            [0.936, 156],
            [0.955, 155],
            [0.985, 146],
            [1, 145],
          ],
        ]
        const headlands = [
          [[.09, 144], [.16, 137], [.24, 141], [.34, 135], [.41, 138], [.56, 119], [.65, 123], [.82, 104], [1, 94]],
          [[.12, 148], [.24, 151], [.38, 140], [.48, 143], [.61, 129], [.72, 130], [.91, 103], [1, 102]],
          [[.08, 154], [.23, 163], [.35, 154], [.48, 149], [.62, 138], [.75, 130], [.86, 117], [1, 94]],
        ]
        const coastPaths = locationCache(() => {
          return shores.map((shore, i) => {
            const pts = extendProfile(shore, headlands[i])
            const path = new Path2D()
            path.moveTo(-45, 175)
            for (let a = -45; a < span + 45; a += 0.72) {
              const u = a / w,
                y = axis(pts, u)
              const rough =
                (noise(u * 43 + 67 * i) * 1.45 +
                  noise(u * 112 + 29 * i) * 0.7 +
                  0.51 * noise(u * 272 + 13 * i) +
                  0.35 * noise(u * 600)) *
                smooth(169, 151, y)
              path.lineTo(a, y + rough)
            }
            path.lineTo(span + 45, 176)
            path.closePath()
            return path
          })
        })
        // Separate arc and feather shapes let the tips bend further than the crown.
        function palmTree(x, y, sz, lean, breeze, trunk, leaves, rim) {
          g.save()
          g.translate(x, y)
          g.scale(sz, sz)
          const xt = lean + breeze * 1.65,
            yt = -47 + Math.abs(lean) * 0.19
          const tr = new Path2D()
          tr.moveTo(-2.9, 0)
          tr.quadraticCurveTo(xt * 0.13 - 2, -31, xt - 1.42, yt)
          tr.lineTo(xt + 1.5, yt)
          tr.quadraticCurveTo(xt * 0.13 + 1.4, -31, 2.45, 0)
          tr.closePath()
          g.fillStyle = trunk
          g.fill(tr)
          g.strokeStyle = rim
          g.lineWidth = 0.6
          g.beginPath()
          g.moveTo(2.45, 0)
          g.quadraticCurveTo(xt * 0.13 + 1.4, -31, xt + 1.5, yt)
          g.stroke()
          const rand = makeRand(470)
          const tufts = [
            [-28, -5, 14],
            [-31, 9, 16],
            [-18, 16, 9],
            [-7, 15, 6],
            [8, 16, 9],
            [25, 11, 16],
            [31, -3, 14],
            [19, -15, 13],
            [-19, -15, 12],
            [9, -23, 5],
          ]
          for (let k = 0; k < tufts.length; k++) {
            let [dx, dy, bow] = tufts[k]
            dx += breeze * 2.3
            dy += breeze * (dx * 0.105) + 0.6 * sin(k + air * 1.83)
            const dir = Math.sign(dx)
            const pt = u => [
              xt + dx * u + dir * sin(PI * u) * (k >= 7 ? -2.6 : 0.72),
              yt + dy * u - 4 * bow * u * (1 - u) * 0.64,
            ]
            const leaf = leaves[k % leaves.length]
            g.beginPath()
            for (let j = 0; j <= 13; j++) g.lineTo(...pt(j / 13))
            g.strokeStyle = leaf
            g.lineWidth = 1
            g.stroke()
            g.beginPath()
            for (let j = 1; j < 20; j++) {
              const u = j / 20
              const [a, b] = pt(u),
                [c, d] = pt(u - 0.087)
              const len = pow(sin(PI * u), 0.64) * (4.3 + 2.7 * rand()) * (k >= 7 ? 0.8 : 1)
              const drop = dy > 0 ? 0.96 : 0.7
              g.moveTo(c, d)
              g.lineTo(a, b - 0.45)
              g.quadraticCurveTo(a + dir * len * 0.51, b + 0.8, a + dir * len * 0.67, b + len * drop)
              g.lineTo(c + dir * len * 0.21, d + len * 0.45)
              g.closePath()
            }
            g.fillStyle = leaf
            g.fill()
          }
          dot(xt - 1.5, yt + 2.8, 2.15, trunk)
          dot(xt + 2, yt + 2, 1.98, trunk)
          g.restore()
        }
        function atoll(x, y, strength, tide) {
          const sz = 0.81 + 0.19 * smooth(360, 780, w),
            rand = makeRand(561)
          const trunk = light ? '#185e65' : '#081f31',
            scrub = light ? '#14817c' : '#0b3543',
            sand = light ? '#ffdc98' : '#346675'
          g.save()
          g.translate(x, y)
          g.scale(sz, sz)
          for (let k = 0; k < 32; k++) {
            const z = rand(),
              cx = (rand() - 0.5) * (115 - z * 65) + sin(air * 1.1 + z * 12) * 3
            oval(cx, z * 23 + 2, rand() * 18 * (1 - z) + 4, rand() + 0.4, light ? '#1e839c32' : '#04193259')
          }
          oval(0, 1, 93, 2.2, light ? '#eefff890' : '#99ffef59')
          oval(-5, 0, 78, 2.9, sand)
          shape(
            [
              [-70, 0],
              [-52, -3],
              [-30, -6],
              [-15, -9],
              [6, -11],
              [23, -8],
              [35, -6],
              [45, -5],
              [55, -2],
              [78, 1],
            ],
            trunk,
          )
          for (let j = 0; j < 65; j++) {
            let a = rand() * 85 - 42
            dot(a, -6 + abs(a) * 0.095, 1 + rand() * (6 - abs(a) * 0.1), j % 3 ? trunk : scrub)
          }
          const breeze = sin(air * 0.96) * 0.48 + sin(air * 1.4 + 1.8) * 0.2 + strength + panX * 0.8
          palmTree(
            9,
            -7,
            0.84,
            14,
            breeze * 0.91,
            trunk,
            light ? ['#0c8176', '#168f7c', '#166a6a'] : ['#0a3040', '#0a3540', '#0b2839'],
            light ? '#ffcd73' : '#51a395',
          )
          palmTree(
            -10,
            -8,
            1.15,
            -12,
            breeze,
            trunk,
            light ? ['#086a69', '#167769', '#127c68'] : ['#08293a', '#0b3340', '#072535'],
            light ? '#71ceb1' : '#2a7879',
          )
          for (let j = 0; j < 18; j++) {
            const pos = rand() * 75 - 39,
              hy = -2 + abs(pos) * 0.062
            oval(pos, hy - 2.3, 3 + 4 * rand(), 1 + rand() * 3.3, j % 2 ? trunk : scrub)
          }
          g.fillStyle = sand
          g.beginPath()
          g.moveTo(-84, 0.55)
          g.bezierCurveTo(-22, 0.8, 4, -5.8, 82, 0.6)
          g.quadraticCurveTo(-5, 3, -84, 0.55)
          g.fill()
          for (let j = 0; j < 13; j++) {
            const v = rand(),
              pos = (rand() - 0.5) * 152 + sin(air * 1.2 + v * 14) * 4
            oval(pos, 1 + v * 10 + tide * 0.58, rand() * 12 + 1, 0.45, light ? '#ffffedab' : '#79e1ce86')
          }
          g.restore()
        }
        function sailboat(flow) {
          const swell = sin(flow * 1.4)
          const x = w + (span - w) * (0.29 + 0.018 * sin(flow * 0.17)) - panX * 5
          const size = Math.min(1, (span - w) / 370)
          g.save()
          g.translate(x, SEA_LEVEL - 2 + 0.65 * swell)
          g.scale(size, size)
          for (let i = 0; i < 8; i++) {
            const drift = sin(flow * 1.9 + i * 2.7)
            oval(drift * 2, 5 + i * 1.9, 7 - i * .65 + drift, .55, light ? '#ffeed2ab' : '#ffdc908c')
          }
          g.rotate(0.035 * swell)
          line(0, 0, 0, -27, '#574536', .85)
          shape([[-10, -4], [-1, -25], [-1, -4]], light ? '#f8a866' : '#ffe3ac')
          shape([[1, -24], [8, -10], [10, -4], [1, -4]], '#fff9e3')
          shape([[-12, -3], [12, -3], [8, 0], [-8, 0]], '#192f40')
          line(-11, -3, 11, -3, '#f9c37e', .9)
          g.restore()
        }
        function lagoon() {
          const p = t / VALLEY_ENTRY_MS,
            crest = breath(p),
            drop = smooth(0.065, 0.83, p),
            radiance = 1 - smooth(0.4, 0.86, p),
            reflection = 0.3 + 0.7 * radiance,
            flow = air + p * 3.8
          const breeze = crest * 1.48 + hover * 0.87
          // The water covers the disc and the crescent's sparks as they set.
          // Fade out pointer lift too, so hovering cannot bring them back.
          const h = SEA_LEVEL,
            cx = w * 0.671 - 2 * panX + drop * 4,
            cy = mix(133 - 6 * hover + panY * 2, h + 22, drop)
          const aqua = light ? [44, 216, 203] : [32, 199, 192],
            pearl = light ? [255, 253, 214] : [255, 228, 159]
          g.fillStyle = vgrad(
            0,
            h,
            light
              ? [
                  [0, 'd6ecff'],
                  [0.42, 'c8eff9'],
                  [0.78, '9de7ed'],
                  [1, 'fff5cd'],
                ]
              : [
                  [0, '11283f'],
                  [0.47, '164158'],
                  [0.8, '1c7180'],
                  [1, '4cb1ad'],
                ],
          )
          g.fillRect(0, 0, span, h + 1)
          wash(w * 0.12, 167, w * 0.6, 93, aqua, light ? 0.3 : 0.43)
          wash(cx, 165, w * 0.35, 85, light ? [255, 219, 156] : [250, 186, 120], 0.46 + 0.18 * crest)
          wash(cx, 167, w * 0.23, 44, pearl, 0.59)
          if (!light) distantStars(120, 0.62 + 0.18 * drop, crest, 5, 144)
          vaporLayer(nebula, (-0.12 + 0.04 * sin(air * 0.064)) * w, 84, w * 0.78, 67, light ? 0.47 : 0.14)
          vaporLayer(nebula, (0.64 + 0.03 * sin(air * 0.14)) * w, 98, w * 0.47, 52, light ? 0.6 : 0.19)
          vaporLayer(clouds, (0.17 + 0.036 * sin(air * 0.16)) * w, 122, w * 0.52, 38, light ? 0.46 : 0.24)
          if (radiance > 0) {
            wash(cx, cy, 110, 79, light ? [255, 217, 105] : [255, 218, 154], (0.25 + 0.17 * crest) * radiance)
            wash(cx, cy, 55, 54, pearl, (0.29 + 0.15 * hover + 0.1 * crest) * radiance)
            if (light) {
              wash(cx, cy, 32, 32, [255, 176, 47], 0.95 * radiance)
              dot(
                cx,
                cy,
                16.5,
                vgrad(cy - 16, cy + 16, [
                  [0, 'ffffe0'],
                  [0.5, 'fff498'],
                  [1, 'ffd063'],
                ]),
              )
            } else {
              g.save()
              g.translate(cx, cy)
              g.rotate(-0.15 + 0.05 * breeze)
              const cres = new Path2D('M -2 -16.89 A 17 17 0 1 0 13.81 9.95 A 15.85 15.85 0 0 1 -2 -16.89 Z')
              g.fillStyle = vgrad(-17, 17, [
                [0, 'ffffec'],
                [1, 'ffdb91'],
              ])
              g.fill(cres)
              g.restore()
              spark(cx + 17, cy - 14, 3.35 + 0.8 * sin(air * 1.62), [255, 250, 212], 1)
              spark(cx - 30, cy + 6, 2.42 + 0.48 * cos(air * 1.3), [255, 253, 217], 0.96)
              spark(cx + 32, cy - 3, 1.25, pearl, 0.8)
            }
          }
          const paths = coastPaths(w + ':' + span)
          const bases = light ? ['#70bfc6', '#389da9', '#247b8c'] : ['#32697a', '#1b5064', '#11394d']
          for (let i = 0; i < 3; i++) {
            g.save()
            g.translate(-(i + 1) * 2.9 * panX, -panY * i * 0.65)
            g.fillStyle = bases[i]
            g.fill(paths[i])
            g.clip(paths[i])
            wash(cx, h, 0.47 * w, 62, pearl, [0.74, 0.36, 0.16][i])
            g.restore()
          }
          const sea = vgrad(
            h,
            216,
            light
              ? [
                  [0, '8ee6dd'],
                  [0.46, '43cdd1'],
                  [1, '169aaf'],
                ]
              : [
                  [0, '258994'],
                  [0.42, '17677b'],
                  [1, '0b3b5a'],
                ],
          )
          g.fillStyle = sea
          g.fillRect(0, h, span, H - h + 1)
          wash(cx, h, w * 0.18, 73, pearl, 0.28 + 0.15 * radiance + 0.14 * crest)
          wash(cx, h, w * 0.061, 72, pearl, (0.4 + 0.22 * crest) * reflection)
          wash(0.08 * w, 217, w * 0.29, 58, aqua, 0.48)
          wash(0.92 * w, 218, w * 0.33, 52, aqua, 0.3 + 0.23 * crest)
          line(0, h + 0.2, span, h + 0.2, light ? '#fffff4b3' : '#a0f2de88', 1)
          const rand = makeRand(862)
          // Foreshortened rows, with broken, phase-shifted highlights as the tide moves toward the viewer.
          for (let j = 0; j < 24; j++) {
            const depth = j / 23,
              offset = 1 + depth * depth * 48
            const cyw = h + offset,
              drift = flow * (0.97 + depth * 0.96) + rand() * 13
            const roller = smooth(-0.23, 0, p * 1.4 - 0.12 - depth) * smooth(0.28, 0.01, p * 1.4 - 0.12 - depth)
            let x0 = -40
            while (x0 < span + 30) {
              const length = 1 + rand() * (10 + depth * 45)
              const a = x0 + (1 + depth * 5) * sin(drift + rand() * 3) + panX * depth * 8
              const y0 = cyw + (rand() - 0.5) * depth * 3 + sin(drift + a * 0.046) * (0.4 + depth * 0.68)
              const shade = rand(),
                f = sin(drift + rand() * 12) * 0.5 + 0.5
              const bright = shade > 0.39
              const alpha = (0.045 + 0.27 * f + roller * 0.38) * (1 - 0.38 * depth)
              g.fillStyle = bright ? (light ? '#ebffff' : '#7cede9') : light ? '#058ba1' : '#052239'
              g.globalAlpha = alpha
              g.fillRect(a, y0, length * (0.58 + 0.24 * f), 0.4 + rand() * (0.36 + depth * 1.3))
              x0 += length + rand() * 9
            }
            g.globalAlpha = 1
            const wave = sin(drift * 0.78) * 0.5 + 0.5
            const mid = cx + sin(drift * 1.29) * (1 + depth * 10)
            for (let k = 0; k < 4; k++) {
              const d = (rand() - 0.5) * 2,
                spread = (23 + depth * 34) * (1 + 0.52 * crest + 0.44 * hover)
              const a = mid + d * spread,
                shine = (1 - abs(d) * 0.9) * (0.57 + 0.37 * sin(drift + rand() * tau))
              const len = (1 + rand() * 16 + wave * 14) * (1 - 0.57 * depth) * (0.75 + shine + 0.34 * hover)
              oval(
                a,
                cyw + 0.48 * sin(a * 0.04 + drift) + rand() * 1.1,
                len * 0.54,
                0.39 + shine * 0.49 + depth * 0.36,
                ink(pearl, (0.21 + shine * 0.86) * reflection),
              )
            }
            oval(
              mid,
              cyw + 0.2,
              2 + wave * 10 * (1 - depth) + roller * 5,
              0.32 + 0.48 * wave,
              ink([255, 251, 217], (0.45 + 0.55 * wave) * reflection),
            )
          }
          const glimmer = crest * 0.91 + hover * 0.39
          for (let i = 0; i < 23; i++) {
            let u = rand(),
              v = rand(),
              x1 = w * u - panX * 6
            const e = smooth(0.12, 0.03, abs(v * 0.19 + 0.81 * u - p * 1.3 + 0.08))
            const strength = 0.25 + glimmer * (0.6 + 0.85 * e)
            const tw = pow(0.5 + 0.5 * sin(air * 2.37 + i * 12 + p * 8), 4) * strength
            if (tw > 0.13) spark(x1, h + 3 + v * 40, 1.12 + tw * 2.25, pearl, tw)
          }
          atoll(0.243 * w - panX * 14, 193 - panY * 2.5 + crest * 0.65, breeze, sin(flow))
          if (span > w) sailboat(flow)
        }

        return { draw: lagoon }
      }

      function createAurora() {
        // The lower edges are eased splines in space. Each ray reaches upward at its own angle.
        const northW = 940,
          northH = 187
        const northCanvas = document.createElement('canvas')
        northCanvas.width = northW
        northCanvas.height = northH
        const polarCtx = northCanvas.getContext('2d')
        const northernFrame = polarCtx.createImageData(northW, northH)
        const northLight = new Float32Array(northW * northH * 3)
        const pathField = [
          // A faint sweep well behind the green fold.
          [
            [-0.16, 78],
            [0.06, 80],
            [0.24, 168],
            [0.437, 143],
            [0.573, 128],
            [0.612, 102],
            [0.685, 103],
            [0.839, 107],
            [0.893, 116],
            [1.16, 32],
          ],
          // Subordinate high violet train.
          [
            [0.09, 173],
            [0.304, 148],
            [0.452, 160],
            [0.591, 130],
            [0.745, 97],
            [0.663, 76],
            [0.736, 54],
            [0.772, 39],
            [0.924, 30],
            [1.05, -25],
          ],
          // A folded, pale-green lower edge.
          [
            [-0.18, 155],
            [0.108, 160],
            [0.447, 149],
            [0.548, 121],
            [0.706, 77],
            [0.394, 128],
            [0.408, 91],
            [0.425, 47],
            [0.642, 79],
            [0.779, 1],
            [0.838, -34],
            [0.892, -37],
            [0.956, -45],
          ],
          // A dim detached foreground wisp.
          [
            [0.14, 180],
            [0.306, 146],
            [0.516, 139],
            [0.612, 90],
            [0.68, 57],
            [0.52, 84],
            [0.46, 45],
          ],
        ]
        function polarArc(ps, k) {
          const n = (ps.length - 1) / 3,
            i = Math.min(n - 1, Math.floor(k * n)),
            j = i * 3
          const q = k * n - i,
            f = 1 - q,
            c0 = f ** 3,
            c1 = 3 * f * f * q,
            c2 = 3 * f * q * q,
            c3 = q ** 3
          return [
            ps[j][0] * c0 + ps[j + 1][0] * c1 + ps[j + 2][0] * c2 + ps[j + 3][0] * c3,
            ps[j][1] * c0 + ps[j + 1][1] * c1 + ps[j + 2][1] * c2 + ps[j + 3][1] * c3,
          ]
        }
        const trails = pathField.map((path, id) => {
          const pts = []
          for (let k = 0; k < (path.length - 1) / 3; k++) {
            const seg = path.slice(k * 3, k * 3 + 4)
            const len = Math.ceil(
              seg.slice(1).reduce((sum, p, i) => sum + Math.hypot(northW * (p[0] - seg[i][0]), p[1] - seg[i][1]), 0) *
                1.74,
            )
            const num = (path.length - 1) / 3
            for (let j = 0; j < len; j++) {
              const u = (k + j / len) / num
              const [x, y] = polarArc(path, u)
              pts.push({ x, y, u })
            }
          }
          return pts
        })
        const diffuse = Float32Array.from({ length: 811 }, (_, i) => {
          const q = i / 400
          return exp(-q * 3.48) * (0.93 + 0.19 * exp(-q * 11)) * (1 - smooth(1.2, 2, q))
        })
        function* traceRays(p, flare, air, panX, panY, hover, sliced) {
          const field = northLight,
            W = northW,
            H = northH,
            phi = 0.212 * air + p * 2.5
          const openness = smooth(490, 810, w),
            lift = 11 * flare + 5 * hover - 96 * smooth(0.32, 0.96, p)
          const center = panX * 0.27 + 0.5,
            travel = smooth(0.04, 0.98, p)
          field.fill(0)
          for (let id = 0; id < trails.length; id++) {
            const main = id === 2,
              trail = trails[id],
              off = phi + id * 2.8
            let prevX, prevY
            for (let n = 0; n < trail.length; n++) {
              if (sliced && n % 192 === 0) yield
              const { x, y, u } = trail[n]
              const walk = u * 2.83 - phi * 0.06 + id * 11
              const coil = sin(u * PI)
              const ripple = 2.3 * noise(walk * 5) + 0.74 * noise(walk * 16) + 0.34 * noise(walk * 48)
              const billow = sin(9 * u + off) + 0.43 * sin(21 * u - 0.8 * off)
              const bend = main ? 0.56 + 0.52 * coil : 0.87
              const a =
                x * W +
                (17 * sin(off + 0.7 + 5 * u) + 6 * sin(17 * u - off * 0.75) + 20 * panX + 14 * flare * cos(6 * u)) *
                  bend
              const b =
                y +
                (150 - y) * 0.35 * (1 - openness) +
                billow * (3.8 + 1.2 * hover) +
                ripple * 1.14 -
                bend * (lift + 2.8 * panY) +
                panX * 4 * sin(7 * u)
              if (n === 0) {
                prevX = a
                prevY = b
                continue
              }
              const run = abs(a - prevX),
                climb = abs(b - prevY)
              prevX = a
              prevY = b
              if (b < -9 || a < -160 || a > W + 160) continue
              const weight = Math.min(1.15, Math.sqrt(run * run + climb * climb * 0.24) + 0.001)
              const squeeze = smooth(0, 0.153, u) * smooth(1, 0.808, u)
              const ruffle =
                0.84 +
                0.117 * noise(walk * 71) +
                0.09 * noise(walk * 184) +
                0.06 * noise(walk * 387) +
                0.045 * noise(walk * 808)
              const peak = exp(-pow((u - travel * 0.94 - 0.015) / 0.139, 2))
              const local = exp(-pow((x - center) / 0.19, 2))
              const pulse = peak * flare
              const modulus =
                (0.95 + 0.13 * noise(walk * 7) + 0.11 * sin(u * 25 + off)) *
                (1 + 0.22 * hover * local + 0.17 * flare + 0.62 * pulse)
              const intensity =
                [0.33, 0.73, 0.85, 0.2][id] * squeeze * modulus * (main ? 0.68 + 0.43 * sin(PI * u) : 0.87)
              const ramp = main ? smooth(0.09, 0.41, u) : smooth(0.03, 0.68, u)
              const alt = main ? smooth(0.45, 0.75, u) : smooth(0.2, 0.89, u)
              const cr = main ? 0.07 + 0.23 * alt + 0.1 * ramp : id === 3 ? 0.08 : 0.27 + 0.4 * ramp
              const cg = main ? 1.13 - 0.49 * alt : id === 3 ? 0.79 : 0.37 - 0.17 * ramp
              const cb = main ? 0.22 + 0.28 * ramp + 0.73 * alt : id === 3 ? 0.79 : 1
              const ray = 0.83 + 0.21 * noise(walk * 14) + 0.14 * noise(walk * 46) + 0.045 * noise(walk * 173)
              const len = Math.max(16, ([62, 99, 121, 56][id] + 12 * billow + 10 * hover + 12 * pulse) * ray)
              const slant = 0.42 + 0.2 * sin(u * 6 + off * 0.46) + 0.53 * (0.48 - x) + 0.062 * noise(walk * 88)
              const fold = main
                ? 1 - 0.96 * exp(-pow((u - 0.322) / 0.078, 2)) - 0.7 * exp(-pow((u - 0.49) / 0.07, 2))
                : 1
              const color = intensity * weight
              const end = Math.min(H - 1, Math.floor(b + 13)),
                start = Math.max(0, Math.floor(b - len * 1.96))
              const radius = 3.8 + 1.12 * noise(walk * 7) + 0.84 * flare
              for (let j = start; j <= end; j++) {
                const h = b - j
                const dx = a + h * (slant + 0.00115 * h)
                if (dx < 0 || dx > W - 2) continue
                const px = dx | 0,
                  frac = dx - px
                const corona = 1 / (1 + (h / radius) ** 2)
                const volume = h > 0 ? diffuse[((h * 400) / len) | 0] * ruffle : 0.36 * corona
                const power = color * ((0.38 + 0.24 * fold) * corona + (0.095 + 0.69 * fold) * volume)
                const fringe = main ? clamp(h / len) * 0.57 : 0.05
                const r = power * (cr + fringe * 0.36 + 0.14 * corona)
                const green = power * cg * (1 - 0.67 * fringe)
                const blue = power * (cb + fringe * 0.35)
                const q = (j * W + px) * 3
                field[q] += r * (1 - frac)
                field[q + 1] += green * (1 - frac)
                field[q + 2] += blue * (1 - frac)
                field[q + 3] += r * frac
                field[q + 4] += green * frac
                field[q + 5] += blue * frac
              }
            }
          }
        }
        function* colorSky(light, target, sliced) {
          const W = northW, H = northH, field = northLight, openness = smooth(490, 810, w)
          // Integrate the thin rays; keep both text areas free of moving high-contrast detail.
          const d = northernFrame.data
          for (let i = 0; i < W; i++) {
            if (sliced && i % 100 === 0) yield
            const x = i / W,
              gap = smooth(painter.textEnd, painter.textEnd + 0.158, x) * smooth(0.825, 0.678, x) * openness
            const warm = light ? 1.14 : 0.98
            for (let j = 0; j < H; j++) {
              const k = j * W + i,
                idx = k * 3,
                z = k * 4
              const e = field[idx] + field[idx + 1] + field[idx + 2]
              if (e < 0.0008) {
                d[z + 3] = 0
                continue
              }
              const vis = 0.06 + 0.94 * (gap + (1 - gap) * smooth(72, 111 + 22 * openness, j))
              const f = warm * vis
              const r = field[idx] * f,
                green = field[idx + 1] * f,
                b = field[idx + 2] * f
              if (light) {
                const lum = Math.max(green, b, r)
                const blueRim = clamp((1.4 * (b - green)) / lum)
                d[z] = 15 + 117 * blueRim
                d[z + 1] = 218 - 100 * blueRim
                d[z + 2] = 193 + 62 * blueRim
                d[z + 3] = Math.min(208, (lum * 259) / (1 + 0.56 * lum))
              } else {
                d[z] = (222 * r) / (1 + 0.85 * r)
                d[z + 1] = (222 * green) / (1 + 0.7 * green)
                d[z + 2] = (203 * b) / (1 + 0.8 * b)
                d[z + 3] = 255
              }
            }
          }
          target.putImageData(northernFrame, 0, 0)
        }
        // Both modes share the same resting ray field. Bake the two tone maps
        // separately so a mode change never needs to trace those rays again.
        const skies = new Map()
        const prepareSky = prepareOnce(function* () {
          yield* traceRays(0, 0, 0, 0, 0, 0, true)
          for (const mode of [false, true]) {
            const still = document.createElement('canvas')
            still.width = northW
            still.height = northH
            yield* colorSky(mode, still.getContext('2d'), true)
            skies.set(mode, still)
          }
        })
        function spinSky(p, flare, opacity) {
          // Let the curtains sink behind the ridges, leaving the diffuse sky and stars.
          if (opacity === 0) return
          let sky = skies.get(light)
          if (air || p || hover) {
            traceRays(p, flare, air, panX, panY, hover, false).next()
            colorSky(light, polarCtx, false).next()
            sky = northCanvas
          }
          g.save()
          g.globalCompositeOperation = light ? 'source-over' : 'lighter'
          g.globalAlpha = (light ? 0.71 : 0.72) * opacity
          g.filter = 'blur(' + 0.88 * scale + 'px)'
          g.drawImage(sky, 0, 0, w, H)
          g.globalAlpha = (light ? 0.52 : 0.62) * opacity
          g.filter = 'blur(' + 6.3 * scale + 'px)'
          g.drawImage(sky, 0, 0, w, H)
          g.restore()
        }

        // A high pass: snow and rock rise above three overlapping belts of firs.
        const northernRidges = [
          [
            [-0.08, 142],
            [0.032, 156],
            [0.085, 149],
            [0.121, 154],
            [0.176, 147],
            [0.192, 150],
            [0.236, 148],
            [0.247, 151],
            [0.293, 142],
            [0.315, 148],
            [0.339, 146],
            [0.376, 152],
            [0.409, 146],
            [0.42, 149],
            [0.455, 143],
            [0.47, 147],
            [0.492, 146],
            [0.517, 151],
            [0.55, 145],
            [0.572, 147],
            [0.625, 137],
            [0.672, 145],
            [0.721, 139],
            [0.773, 142],
            [0.809, 136],
            [0.872, 147],
            [0.915, 141],
            [0.962, 146],
            [1.024, 134],
          ],
          [
            [-0.02, 143],
            [0.044, 148],
            [0.071, 154],
            [0.101, 153],
            [0.145, 145],
            [0.168, 143],
            [0.195, 133],
            [0.208, 138],
            [0.221, 137],
            [0.247, 148],
            [0.261, 147],
            [0.287, 154],
            [0.336, 161],
            [0.367, 165],
            [0.426, 173],
            [0.482, 166],
            [0.519, 168],
            [0.562, 161],
            [0.586, 157],
            [0.621, 146],
            [0.645, 153],
            [0.681, 144],
            [0.715, 139],
            [0.73, 134],
            [0.746, 136],
            [0.779, 116],
            [0.787, 118],
            [0.799, 113],
            [0.812, 121],
            [0.827, 124],
            [0.858, 140],
            [0.876, 138],
            [0.899, 147],
            [0.933, 139],
            [0.966, 145],
            [1.06, 132],
          ],
          [
            [-0.03, 150],
            [0.06, 166],
            [0.126, 159],
            [0.151, 162],
            [0.195, 159],
            [0.234, 170],
            [0.262, 168],
            [0.317, 177],
            [0.355, 174],
            [0.452, 187],
            [0.505, 186],
            [0.54, 180],
            [0.602, 176],
            [0.641, 169],
            [0.672, 172],
            [0.752, 151],
            [0.799, 166],
            [0.833, 165],
            [0.857, 161],
            [0.92, 155],
            [0.969, 161],
            [1.047, 157],
          ],
          [
            [-0.03, 157],
            [0.01, 166],
            [0.075, 176],
            [0.111, 182],
            [0.177, 183],
            [0.229, 190],
            [0.263, 187],
            [0.299, 192],
            [0.34, 192],
            [0.45, 202],
            [0.485, 199],
            [0.518, 202],
            [0.555, 198],
            [0.612, 196],
            [0.685, 185],
            [0.727, 185],
            [0.812, 174],
            [0.895, 172],
            [0.951, 162],
            [1.036, 155],
          ],
          [
            [-0.04, 158],
            [0.042, 176],
            [0.072, 183],
            [0.14, 193],
            [0.201, 192],
            [0.271, 203],
            [0.335, 201],
            [0.381, 205],
            [0.49, 213],
            [0.542, 207],
            [0.601, 209],
            [0.635, 206],
            [0.751, 198],
            [0.853, 186],
            [0.91, 180],
            [0.979, 164],
            [1.04, 160],
          ],
          [
            [-0.072, 156],
            [0.023, 180],
            [0.075, 193],
            [0.157, 203],
            [0.224, 206],
            [0.28, 210],
            [0.328, 208],
            [0.43, 218],
            [0.503, 219],
            [0.59, 222],
            [0.669, 212],
            [0.763, 209],
            [0.819, 201],
            [0.894, 198],
            [0.967, 185],
            [1.09, 162],
          ],
        ]
        function firOutline(rnd, c, x, y, h, col, frost) {
          const half = h * (0.122 + rnd() * 0.098),
            lean = (rnd() - 0.5) * h * 0.094
          const ps = []
          const count = 5 + Math.floor(h * 0.147)
          const branch = dir => {
            const side = []
            for (let i = 1; i <= count; i++) {
              const u = i / count,
                wide = half * pow(u, 0.74) * (0.75 + 0.42 * rnd())
              const fy = y - h + u * h * 0.952
              const px = x + lean * (1 - u)
              side.push(
                [px + dir * wide * 0.29, fy - (h * (0.7 + rnd() * 0.85)) / count],
                [px + dir * wide, fy + h * 0.045],
              )
              if (h > 10) side.push([px + dir * wide * 0.72, fy + h * 0.007], [px + dir * wide * 0.76, fy + h * 0.043])
            }
            return side
          }
          ps.push(...branch(-1).reverse(), [x + lean, y - h * 1.1], ...branch(1))
          c.fillStyle = col
          c.beginPath()
          ps.forEach(p => c.lineTo(...p))
          c.closePath()
          c.fill()
          c.fillRect(x - half * 0.084, y - h * 0.45, half * 0.168, h * 0.54)
          if (frost && h > 12) {
            c.strokeStyle = frost
            c.lineWidth = 0.62
            c.beginPath()
            for (let k = 1; k < ps.length; k++)
              if (ps[k][1] < ps[k - 1][1] - h * 0.14) {
                c.moveTo(...ps[k - 1])
                c.lineTo(...ps[k])
              }
            c.stroke()
          }
        }
        const easternPass = [
          [[.13, 143], [.21, 136], [.28, 144], [.4, 130], [.48, 143], [.6, 137], [.78, 147], [1, 126]],
          [[.1, 148], [.22, 141], [.31, 124], [.35, 127], [.39, 115], [.43, 128], [.46, 126], [.51, 142],
            [.56, 138], [.69, 146], [.76, 145], [.85, 133], [1, 129]],
          [[.16, 167], [.26, 150], [.38, 155], [.52, 164], [.64, 155], [.75, 159], [.91, 142], [1, 138]],
          [[.16, 174], [.3, 163], [.39, 173], [.52, 166], [.63, 172], [.78, 159], [.93, 148], [1, 143]],
          [[.08, 171], [.25, 182], [.35, 177], [.49, 181], [.66, 172], [.86, 161], [1, 136]],
          [[.15, 180], [.32, 190], [.51, 193], [.69, 178], [.8, 168], [.94, 151], [1, 148]],
        ]
        const terrain = new Map()
        function* buildTerrain(light) {
          const shade = light
            ? ['#98b6d7', '#678bc0', '#6887b7', '#5879a6', '#375888', '#26406b']
            : ['#344c80', '#1e335c', '#1e3056', '#172340', '#0d1a34', '#081023']
          const face = light
            ? ['#d3dff3', '#a1bbdf', '#91acd4', '#7694bb', '#54739e', '#3e5581']
            : ['#7187b9', '#4d689d', '#394f7c', '#253b5c', '#172947', '#12203a']
          const frost = light ? ['#f9ffff', '#c8ecff', '#dbe6ff'] : ['#95ddf1', '#72a2d6', '#a8b6ed']
          const plans = []
          for (const [k, ridge] of northernRidges.entries()) {
            yield
            const line = extendProfile(ridge, easternPass[k])
            const tex = document.createElement('canvas'),
              bb = tex.getContext('2d'),
              rand = makeRand(65612 + k)
            tex.width = Math.ceil((span + 80) * scale)
            tex.height = Math.ceil(134 * scale)
            bb.setTransform(scale, 0, 0, scale, scale * 40, -scale * 96)
            const at = u =>
              axis(line, u) +
              (0.65 + 0.35 * smooth(460, 840, w)) *
                (noise(u * 73 + k * 14) * 1.59 +
                  noise(u * 155 + 129 * k) * 0.97 +
                  noise(u * 357 + 749 * k) * 0.91 +
                  noise(u * 586 + k * 34) * 0.36)
            const mask = new Path2D()
            mask.moveTo(-40, 237)
            for (let x = -40; x <= span + 40; x += 0.55) mask.lineTo(x, at(x / w))
            mask.lineTo(span + 40, 237)
            mask.closePath()
            const base = bb.createLinearGradient(0, 128, 0, 210)
            base.addColorStop(0, face[k])
            base.addColorStop(1, shade[k])
            bb.fillStyle = base
            bb.fill(mask)
            if (k <= 2) {
              bb.save()
              bb.clip(mask)
              const poly = (pts, fill, a) => {
                bb.fillStyle = fill
                bb.globalAlpha = a
                bb.beginPath()
                pts.forEach(q => bb.lineTo(...q))
                bb.closePath()
                bb.fill()
              }
              for (let m = 1; m < line.length; m++) {
                const [a, b] = line[m - 1],
                  [d, e] = line[m],
                  sign = a < 0.4 ? 1 : -1
                const visible = b > e === a > 0.4
                const high = Math.min(b, e)
                const shadowDrift = (0.024 + rand() * 0.027) * w
                const edge = (a < 0.4 ? -1 : 1) * shadowDrift
                const apex = (b > e ? d : a) * w
                const ledge = apex + edge
                poly(
                  [
                    [a * w, b - 4],
                    [d * w, e - 4],
                    [mix(d * w, ledge, 0.53), e + 10],
                    [ledge, Math.max(e, b) + 23],
                    [mix(a * w, ledge, 0.68), b + 13],
                  ],
                  visible ? face[k] : shade[k],
                  visible ? 0.15 : 0.27,
                )
                const budget = Math.ceil((d - a) * w * 0.85)
                for (let n = 0; n < budget; n++) {
                  const u = mix(a, d, rand()),
                    x = w * u,
                    y = at(u) - 1
                  const snow = smooth(k === 0 ? 160 : 165, k === 0 ? 140 : 120, y)
                  const len =
                    (0.52 + rand() * 0.67) * ((visible ? 22 : 12) * snow + 1.2) * (k === 2 ? 0.56 : k === 0 ? 0.49 : 1)
                  const wid = (0.5 + rand() * 3.9) * (0.5 + snow * 0.66)
                  const shift = sign * len * (0.17 + 0.81 * rand()) + (rand() - 0.5) * 5
                  const mid = 0.35 + 0.25 * rand()
                  const q = rand() * 2.4 - 1.2
                  const tip = x + shift
                  const tint =
                    rand() < (visible ? 0.15 : 0.55)
                      ? shade[k]
                      : frost[visible ? (u < 0.66 ? 0 : rand() < 0.6 ? 0 : 1) : 2]
                  const edgeFade = smooth(169, 143, y) * (0.32 + 0.55 * rand()) * (visible ? 1 : 0.48)
                  poly(
                    [
                      [x - wid, y - 0.5],
                      [x + wid, y - 1],
                      [x + shift * mid + q + wid * 0.35, y + len * mid],
                      [tip, y + len],
                      [x + shift * mid + q - wid * 0.46, y + len * mid],
                    ],
                    tint,
                    edgeFade,
                  )
                }
              }
              bb.restore()
            }
            if (k >= 3) {
              const frostline = light ? '#d6f4ff90' : null
              for (let x = -36; x < span + 36; ) {
                const u = x / w,
                  proximity = x <= w || span === w ? smooth(0.15, 0.52, abs(u - 0.476))
                    : 1 - .85 * sin(PI * clamp((x - w) / (span - w)))
                const base = [0, 0, 0, 7, 14, 28][k]
                const cluster = clamp(
                  0.62 + 0.62 * noise(u * 17 + k * 14) + 0.32 * noise(57 * u + 90 * k) + 0.2 * noise(113 * u + k),
                )
                const ht = (1.7 + base * (0.25 + proximity) * (0.28 + 0.72 * cluster)) * (0.44 + rand() * 0.83)
                firOutline(rand, bb, x, at(u) + 1.2, ht, rand() < 0.78 ? shade[k] : face[k], frostline)
                x += 0.51 + rand() * (ht * 0.142 + 0.5)
              }
              if (k === 5)
                for (const [u, height] of [
                  [0.015, 37],
                  [0.04, 29],
                  [0.114, 22],
                  [0.91, 28],
                  [0.965, 34],
                  [0.983, 32],
                ]) {
                  firOutline(rand, bb, u * w, at(u) + 2, height * 0.99, shade[5], frostline)
                }
            }
            plans.push({ mask, tex })
          }
          terrain.set(light, plans)
        }
        const buildDark = prepareOnce(() => buildTerrain(false))
        const buildLight = prepareOnce(() => buildTerrain(true))
        function prepare(until, isLight) {
          return prepareSky(until) && (isLight ? buildLight : buildDark)(until)
        }
        function polar() {
          const p = t / VALLEY_ENTRY_MS,
            flare = breath(p),
            afterglow = smooth(0.42, 0.96, p)
          const tinge = light ? [96, 206, 220] : [27, 174, 166],
            amethyst = light ? [177, 160, 238] : [124, 93, 220]
          const zenith = w * (0.51 + 0.024 * sin(0.23 * air) + panX * 0.031)
          g.fillStyle = vgrad(
            0,
            216,
            light
              ? [
                  [0, 'd7e5fd'],
                  [0.42, 'e0f3ff'],
                  [0.77, 'f3eeff'],
                  [1, 'aec7dc'],
                ]
              : [
                  [0, '0a142f'],
                  [0.44, '132551'],
                  [0.77, '39396e'],
                  [1, '182145'],
                ],
          )
          g.fillRect(0, 0, span, H)
          wash(w * 0.315, 163, w * 0.53, 91, tinge, 0.32 + 0.1 * flare)
          wash(w * 0.835, 163, w * 0.38, 80, amethyst, 0.42 + 0.08 * hover)
          wash(zenith, 129, w * 0.26, 120, tinge, light ? 0.12 : 0.19)
          wash(w * 0.5, 168, w * 0.42, 57, light ? [249, 239, 252] : [169, 151, 211], 0.53)
          if (afterglow > 0) {
            wash(w * 0.44, 149, w * 0.24, 56, tinge, 0.45 * afterglow)
            wash(w * 0.63, 142, w * 0.19, 48, amethyst, 0.38 * afterglow)
          }
          spinSky(p, flare, 1 - afterglow)
          if (!light) distantStars(407, 1.14, 0.1 * hover, 1, 166)
          const skytint = light ? [255, 255, 255] : [219, 249, 255]
          for (const [x, y, r] of [
            [0.055, 114, 1.2],
            [0.287, 110, 1.37],
            [0.405, 46, 2.1],
            [0.494, 25, 1.14],
            [0.586, 118, 1.75],
            [0.668, 68, 1.26],
            [0.902, 119, 1.56],
          ]) {
            if (w < 655 && y < 95) continue
            const factor = 0.82 + 0.21 * sin(air * 1.12 + x * 145) + 0.29 * flare
            spark(x * w - panX * 0.76, y, r * factor, skytint, 0.9 * factor)
          }
          const plans = terrain.get(light)
          for (let k = 0; k < plans.length; k++) {
            const { tex, mask } = plans[k]
            const dx = -[0.8, 2.6, 4.5, 7.4, 10.5, 15][k] * panX
            g.save()
            g.translate(dx, -panY * [0.32, 0.45, 0.7, 1.25, 1.87, 2.64][k])
            g.drawImage(tex, -40, 96, span + 80, 134)
            if (k <= 3) {
              g.clip(mask)
              wash(0.47 * w, 165, 0.41 * w, 49, light ? [219, 237, 250] : [90, 135, 187], 0.41 - k * 0.066)
              wash(w * 0.78, 133, 0.31 * w, 64, amethyst, 0.2 - k * 0.05)
              wash(w * 0.245, 136, w * 0.25, 49, tinge, 0.195 - k * 0.044)
              const travel = smooth(0.02, 0.87, p)
              wash(
                (0.09 + 0.83 * travel) * w,
                140,
                w * 0.19,
                49,
                light ? [238, 251, 255] : [129, 255, 221],
                0.3 * flare,
              )
            }
            g.restore()
            if (k === 2)
              vaporLayer(nebula, (0.01 + 0.045 * sin(0.12 * air)) * w, 151, w * 0.94, 46, light ? 0.29 : 0.103)
            if (k === 3) vaporLayer(nebula, (0.27 - 0.044 * sin(0.17 * air)) * w, 168, w * 0.59, 39, light ? 0.2 : 0.08)
          }
        }

        return { draw: polar, prepare }
      }

      function createSunset() {
        // Each contour is anchored to the same valley mouth. Offsets increase towards the viewer.
        const profiles = [
          [
            [0, 148],
            [0.09, 157],
            [0.195, 143],
            [0.22, 144],
            [0.263, 136],
            [0.29, 144],
            [0.32, 142],
            [0.355, 149],
            [0.394, 146],
            [0.435, 156],
            [0.47, 155],
            [0.526, 169],
            [0.566, 174],
            [0.617, 165],
            [0.657, 155],
            [0.71, 151],
            [0.742, 143],
            [0.76, 144],
            [0.805, 135],
            [0.837, 143],
            [0.875, 137],
            [0.92, 144],
            [0.958, 139],
            [1, 132],
          ],
          [
            [0, 158],
            [0.042, 158],
            [0.077, 148],
            [0.124, 157],
            [0.157, 154],
            [0.212, 162],
            [0.25, 161],
            [0.272, 164],
            [0.315, 157],
            [0.36, 162],
            [0.377, 159],
            [0.412, 164],
            [0.43, 164],
            [0.493, 176],
            [0.521, 175],
            [0.57, 185],
            [0.64, 176],
            [0.686, 162],
            [0.723, 159],
            [0.765, 150],
            [0.821, 162],
            [0.866, 150],
            [0.884, 152],
            [0.949, 140],
            [1, 151],
          ],
          [
            [0, 149],
            [0.045, 154],
            [0.119, 171],
            [0.159, 168],
            [0.18, 166],
            [0.226, 176],
            [0.273, 170],
            [0.33, 181],
            [0.392, 174],
            [0.427, 181],
            [0.49, 185],
            [0.535, 193],
            [0.57, 194],
            [0.61, 187],
            [0.65, 186],
            [0.74, 172],
            [0.806, 170],
            [0.87, 165],
            [0.934, 157],
            [1, 146],
          ],
          [
            [0, 166],
            [0.065, 176],
            [0.099, 182],
            [0.151, 177],
            [0.195, 187],
            [0.26, 190],
            [0.307, 185],
            [0.346, 188],
            [0.394, 194],
            [0.443, 193],
            [0.54, 204],
            [0.601, 199],
            [0.635, 193],
            [0.69, 194],
            [0.764, 181],
            [0.845, 185],
            [0.907, 174],
            [0.961, 166],
            [1, 161],
          ],
          [
            [0, 175],
            [0.047, 183],
            [0.082, 181],
            [0.17, 197],
            [0.25, 199],
            [0.31, 196],
            [0.395, 203],
            [0.427, 206],
            [0.5, 207],
            [0.577, 216],
            [0.654, 205],
            [0.701, 202],
            [0.752, 195],
            [0.79, 194],
            [0.84, 188],
            [0.885, 190],
            [0.939, 180],
            [1, 168],
          ],
        ]
        const foothills = [
          [[.1, 141], [.19, 134], [.27, 138], [.45, 116], [.55, 126], [.65, 118], [.8, 123], [1, 100]],
          [[.06, 144], [.17, 148], [.32, 132], [.41, 140], [.52, 131], [.65, 139], [.8, 115], [1, 113]],
          [[.12, 155], [.21, 149], [.31, 155], [.48, 139], [.6, 145], [.72, 132], [.83, 136], [1, 109]],
          [[.14, 167], [.29, 156], [.39, 159], [.54, 146], [.59, 151], [.77, 142], [.96, 112], [1, 108]],
          [[.1, 173], [.21, 169], [.33, 177], [.44, 166], [.56, 168], [.76, 148], [.93, 108], [1, 93]],
        ]
        function elevation(layer, points, x) {
          let i = 1
          while (i < points.length - 1 && points[i][0] < x) i++
          const a = points[i - 1],
            b = points[i],
            u = clamp((x - a[0]) / (b[0] - a[0]))
          const y = mix(a[1], b[1], mix(u, smooth(0, 1, u), 0.35))
          const seed = layer * 197 + 32
          const rough =
            2 * noise(x * 48 + seed) +
            noise(x * 110 + seed + 31) * 1.12 +
            noise(x * 240 + seed + 57) * 0.68 +
            noise(x * 420 + seed + 121) * 0.4
          return y + rough * (0.34 + 0.52 * smooth(0.015, 0.19, Math.abs(x - 0.57)))
        }

        const paths = []
        seed = sceneryTextures.starSeed
        const stars = Array.from({ length: 84 }, () => [
          0.012 + 0.98 * rnd(),
          0.03 + 0.61 * rnd(),
          0.35 + rnd() * 0.84,
          rnd() * tau,
        ])
        function* terrain() {
          seed = 5744
          for (const [layer, profile] of profiles.entries()) {
            yield
            const points = extendProfile(profile, foothills[layer])
            const solid = new Path2D()
            for (let x = -40; x < span + 41; x += 0.72) {
              const y = elevation(layer, points, x / w)
              if (x === -40) solid.moveTo(x, y)
              else solid.lineTo(x, y)
            }
            solid.lineTo(span + 42, 242)
            solid.lineTo(-41, 242)
            solid.closePath()
            const trees = new Path2D()
            if (layer >= 3) {
              const near = layer === 4
              for (let x = -20; x < span + 20; x += 0.45 + rnd() * (near ? 1.3 : 0.85)) {
                const u = x / w,
                  edge = smooth(0.19, 0.5, Math.abs(u - 0.51))
                const grove = clamp(0.47 + noise(u * 17 + 19 * layer) * 0.58 + noise(u * 44 + 7) * 0.33)
                const ht = (near ? 13 : 6) * Math.pow(rnd(), 1.25) * (0.25 + grove) * edge
                if (ht < 0.45) continue
                const y = elevation(layer, points, u) + 1.2,
                  foot = ht * (0.105 + rnd() * 0.095),
                  tip = x + (rnd() - 0.5) * ht * 0.05
                for (let j = 0; j < 3; j++) {
                  const v = 0.25 * j
                  trees.moveTo(tip, y - ht * (1 - v))
                  trees.lineTo(x + foot * (0.52 + v), y - ht * (0.53 - v) + 1.5)
                  trees.lineTo(x - foot * (0.57 + v), y - ht * (0.53 - v) + 1.5)
                  trees.closePath()
                }
              }
            }
            paths.push({ solid, trees })
          }
        }
        // Color keys for the two modes share geometry, solar position and motion.
        const lightStops = [
          ['303352', '171f3e', 'f0ebff', 'ddd9f7'],
          ['493e64', '342f59', 'fff0e6', 'f6e4ed'],
          ['ac5a78', '674473', 'ffccc1', 'ffcfbf'],
          ['f78568', 'ba607a', 'ffad83', 'ffa48d'],
          ['ffb170', 'fa9369', 'ffe0a2', 'ffbc92'],
          ['875079', '413b69', 'c894b3', 'ad91bd'],
          ['724368', '333558', 'b185ab', '9b83ad'],
          ['57385e', '272c52', '996fa0', '8977a7'],
          ['393153', '1c2448', '826599', '776594'],
          ['202441', '121a37', '5e507e', '5a517c'],
          ['ff9e70', 'ae587d', 'ffba86', 'ee93a5'],
          ['ffce88', 'f1886c', 'fff0ac', 'ffb36d'],
        ].map(set => set.map(rgb))
        function drawSunset() {
          const p = t / VALLEY_ENTRY_MS,
            fade = smooth(0.16, 0.96, p),
            drop = smooth(0.065, 0.745, p)
          const lift = hover * (1 - smooth(0, 0.46, p))
          const x = w * 0.565 - panX * 0.9 + drop * 3,
            y = 163 + drop * 42 - 10 * lift - 3 * Math.sin(p * Math.PI * 2.3) * smooth(0, 0.08, p) * (1 - drop)
          const r = 20.7
          const flame = Math.sin(Math.PI * smooth(0.015, 0.84, p)),
            lightPulse = clamp(0.61 + lift * 0.32 + flame * 0.32 - fade * 0.38)
          const tones = lightStops.map(([a, b, c, d]) => (light ? blend(c, d, fade) : blend(a, b, fade)))
          g.setTransform(scale, 0, 0, scale, 0, 0)
          g.globalAlpha = 1
          g.fillStyle = gradient(g.createLinearGradient(0, 0, 0, H), [
            [0, ink(tones[0])],
            [0.37, ink(tones[1])],
            [0.615, ink(tones[2])],
            [0.79, ink(tones[3])],
            [1, ink(tones[4])],
          ])
          g.fillRect(0, 0, span, H)
          wash(x, 177, w * 0.49, 116, tones[10], 0.42 + lightPulse * 0.39, 0.49)
          wash(x, 174, w * 0.28, 67, tones[11], 0.63 + 0.2 * lightPulse)
          wash(x, 174, w * 0.43, 23, tones[11], 0.28 + 0.12 * flame)
          // A few pinpoints only become visible as the canopy cools.
          for (const [u, v, radius, phase] of stars) {
            const opacity =
              (0.075 + fade * 0.77) *
              Number(!light) *
              (0.75 + 0.25 * Math.sin(air * 0.84 + phase)) *
              (1 - smooth(0.34, 0.67, v)) *
              (0.19 + 0.81 * smooth(0.15, 0.32, u) * smooth(0.87, 0.69, u))
            if (opacity < 0.04 || (v < 0.44 && (u < 0.34 || u > 0.76 || w < 630))) continue
            g.fillStyle = ink([250, 224, 209], opacity)
            g.beginPath()
            g.arc(u * w, v * H, radius, 0, tau)
            g.fill()
          }
          // The broad haze survives after the disk itself is occluded.
          g.save()
          g.beginPath()
          g.rect(0, 0, w, H)
          g.clip()
          const radiance = 1 - smooth(0.38, 0.85, p)
          if (radiance > 0.001) {
            wash(x, y, 138, 86, [255, 165, 94], (0.51 + 0.16 * lift) * radiance)
            wash(x, y, 63, 58, [255, 206, 112], (0.82 + 0.14 * flame) * radiance)
            wash(x, y, 32, 32, [255, 234, 159], 0.82 * radiance, 0.71)
            g.beginPath()
            g.arc(x, y, r, 0, tau)
            g.fillStyle = gradient(g.createLinearGradient(0, y - r, 0, y + r), [
              [0, '#fffde2'],
              [0.38, '#fff4bd'],
              [0.82, '#ffda85'],
              [1, '#ffbe77'],
            ])
            g.fill()
          }
          g.restore()
          const drift = Math.sin(air * 0.078)
          function haze(pic, x, y, width, height, alpha) {
            g.globalAlpha = clamp(alpha)
            g.drawImage(pic, x, y, width, height)
            g.globalAlpha = 1
          }
          haze(clouds, w * (-0.05 + 0.029 * drift), 92, w * 0.54, 42, (0.23 + 0.14 * lift) * (1 - fade * 0.56))
          haze(clouds, w * (0.3 - 0.016 * drift), 119, w * 0.37, 26, 0.3 * (1 - fade * 0.5))
          haze(
            clouds,
            w * (0.6 + 0.026 * Math.sin(air * 0.086 + 2)),
            91,
            w * 0.46,
            44,
            (0.3 + 0.09 * lift) * (1 - fade * 0.7),
          )
          haze(clouds, w * (0.14 + 0.019 * drift), 127, w * 0.34, 21, 0.34 * (1 - fade * 0.52))
          if (span > w) haze(clouds, w * (0.92 - 0.014 * drift), 87, span - w * .82, 48, .17 * (1 - fade))
          const fog = 0.3 + 0.18 * hover + 0.075 * Math.cos(air * 0.28)
          const dx = [0.5, 2.5, 5, 9, 15]
          for (let i = 0; i < paths.length; i++) {
            const { solid, trees } = paths[i],
              spread = [0.405, 0.36, 0.29, 0.26, 0.255][i],
              strength = [0.86, 0.77, 0.66, 0.42, 0.19][i]
            const shift = -dx[i] * (panX + flame * 0.09)
            g.save()
            g.translate(shift, -panY * dx[i] * 0.18 + drop * 0.36 * i)
            const color = tones[5 + i],
              glow = blend(color, tones[10], strength * lightPulse * 1.32)
            const base = gradient(g.createLinearGradient(-shift, 0, w - shift, 0), [
              [0, ink(color)],
              [0.565 - spread, ink(color)],
              [0.565, ink(glow)],
              [0.565 + spread, ink(color)],
              [1, ink(color)],
            ])
            if (i < 4) {
              // A slightly raised silhouette leaves a lit rim when the opaque
              // mountain is painted over it, without stroking a long gradient path.
              const middle = 0.565 + panX * 0.012
              g.save()
              g.translate(0, i === 0 ? -1.15 : -0.84)
              g.fillStyle = gradient(g.createLinearGradient(0, 0, w, 0), [
                [0.17, ink(tones[11], 0)],
                [middle - 0.1, ink(tones[11], (0.46 - i * 0.065) * lightPulse)],
                [middle, ink([255, 226, 147], lightPulse * (1.08 - i * 0.115))],
                [middle + 0.18, ink(tones[11], 0.22 * lightPulse)],
                [0.9, ink(tones[11], 0)],
              ])
              g.fill(solid)
              g.restore()
            }
            g.fillStyle = base
            g.fill(solid)
            g.fill(trees)
            if (i < 4) {
              g.clip(solid)
              wash(x - shift, 176, w * (0.23 - i * 0.017), 33, tones[11], lightPulse * (0.72 - 0.14 * i))
            }
            g.restore()
            if (i === 1) {
              haze(nebula, (-0.12 + 0.046 * Math.sin(air * 0.15)) * w - panX * 3, 148, w * 0.64, 45, fog * 0.78)
              haze(nebula, (0.58 + 0.045 * Math.cos(0.14 * air)) * w - panX * 3, 138, w * 0.48, 55, fog * 0.72)
            }
            if (i === 2) {
              haze(
                nebula,
                (0.12 - 0.06 * Math.sin(0.13 * air + 1)) * w - panX * 5,
                164,
                w * 0.62,
                49,
                fog * (0.85 + 0.22 * flame),
              )
              haze(nebula, (0.45 + 0.05 * Math.sin(0.13 * air + 2)) * w - panX * 5, 155, w * 0.53, 52, fog * 0.7)
            }
            if (i === 3) haze(clouds, w * (0.23 + 0.05 * drift) - panX * 8, 181, w * 0.57, 36, fog * 0.63)
          }
        }

        return { draw: drawSunset, prepare: prepareOnce(terrain) }
      }
    }

    function islandLayers() {
      const palm = transform => h('g', { transform },
        h('path', { d: 'M-1.4 0Q-.4-11-5-21L-4-21Q1-13 1.5 0Z' }),
        h('path', { d: 'M-4-20Q-11-24-18-19Q-14-26-6-23Q-11-29-17-27Q-9-31-4-24Q-5-29 0-31Q-3-27-2-23Q4-28 10-24Q3-24-1-21Q6-22 9-15Q4-20-3-20Q0-17-1-12L-5-20Q-10-18-13-12Q-13-18-4-20Z' }))
      return [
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
          h('path', { className: 'vq-reflection', stroke: 'var(--glint)', opacity: .85, strokeLinecap: 'round', d: 'M27 30.5h35M35 33h22M37 35.5h14M45 38h7M41 40h4' }))]
    }

    function auroraLayers(id) {
      const light = 'url(#' + id + ')'
      const arc = 'M-30 43C148 66 248 12 381 39C426 48 374 54 454 50S571 17 712 36S813 65 938 35Q978 25 1030 32'
      const fold = 'M-30 22C111 29 47 45 140 45S236 13 358 27S486 56 588 42S645 17 768 28S888 64 1030 22'
      return [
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
          h('path', { fill: 'var(--rock)', d: 'M0 30L62 36L150 31L187 36L243 15L223 32L266 29L315 37L378 31L482 39L551 33L603 39L693 30L731 35L796 16L785 30L828 27L875 36L947 28L1000 23V42H0Z' }))]
    }

    function sunsetLayers() {
      return [
        h('svg', { className: 'vq-land', viewBox: '0 0 1000 46', preserveAspectRatio: 'none', focusable: 'false' },
          h('path', { fill: 'var(--distant)', opacity: .62,
            d: 'M0 27Q49 12 103 16T224 21Q297 7 365 17T482 25Q511 26 550 33T628 27Q656 17 706 23T825 12Q892 3 1000 24V46H0Z' }),
          h('path', { fill: 'var(--hills)', opacity: .87,
            d: 'M0 9Q66 11 118 25T225 29Q287 22 344 28T459 33Q503 31 560 39L608 36Q674 23 713 26T794 22Q865 9 925 19T1000 20V46H0Z' }),
          h('path', { fill: 'var(--near-hills)',
            d: 'M0 20C86 25 83 15 170 28S309 30 386 37S473 35 552 41Q631 43 693 34T801 32C901 37 911 10 1000 11V46H0Z' }))]
    }

    function isFullDay(start, end) {
      return start && end && msOfDay(start) === 0 && clockMs(end) - clockMs(start) === DAY_MS
    }

    // The inner flow root includes the panel's spacing. A fractional track follows
    // its natural height even when a chart arrives or text wraps mid-transition.
    function useFold(open, value = true, durationMs) {
      const ref = useRef(null)
      const progress = useRef(0)
      const last = useRef(null)
      const [retained, retain] = useState(false)
      const content = open ? value : retained && last.current
      useLayoutEffect(() => {
        // Updating the budget slider must not trigger another render per input.
        if (open) last.current = value
      }, [open, value])
      useLayoutEffect(() => {
        const node = ref.current
        if (!node || node.hidden) return
        const panel = node.closest('.vq-page')
        const row = node.closest('.vq-trow')
        if (!open && node.contains(document.activeElement)) {
          const trigger = row?.querySelector('.vq-task') ||
            (node.querySelector('.vq-sync-error') ? panel?.querySelector('.vq-topbar .vq-btn--icon') :
              panel?.querySelector('[aria-controls="' + node.querySelector('[id]')?.id + '"]'))
          trigger?.focus({ preventScroll: true })
        }
        node.inert = !open
        if (open) retain(true)
        const mode = motionMode(panel)
        const start = progress.current
        const end = open ? 1 : 0
        const settle = () => {
          progress.current = end
          node.removeAttribute('data-folding')
          if (!open) {
            last.current = null
            retain(false)
          } else if (row) {
            // Another task above this one may have just finished collapsing.
            revealSection(node, true)
          }
        }
        if (start === end || mode === 'off' || (!open && mode === 'simple')) {
          settle()
          return
        }
        const frame = fraction => ({ gridTemplateRows: fraction + 'fr', opacity: fraction })
        const simple = mode === 'simple'
        const duration = simple ? 80 : (durationMs ?? (open ? 220 : 160)) * Math.abs(end - start)
        if (!simple) node.setAttribute('data-folding', '')
        const animation = playMotion(node, 'fold', simple
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [frame(start), frame(end)], duration, 0, { fill: 'both' })
        const title = !simple && row?.querySelector('.vq-tname')
        let wrap
        if (title) {
          const line = parseFloat(getComputedStyle(title).lineHeight)
          const extra = title.scrollHeight - line
          const limit = n => ({ maxHeight: line + extra * n + 'px' })
          if (extra > 1) wrap = playMotion(title, 'title', [limit(start), limit(end)], duration, 0, { fill: 'both' })
        }
        const done = () => {
          animation.onfinish = animation.oncancel = null
          settle()
          animation.cancel()
          if (open) wrap?.cancel()
        }
        animation.onfinish = animation.oncancel = done
        return () => {
          // Reverse from the interpolated position, never the previous endpoint.
          if (animation.onfinish) {
            const at = animation.effect.getComputedTiming().progress ?? 1
            progress.current = start + (end - start) * at
            animation.onfinish = animation.oncancel = null
            animation.cancel()
          }
          wrap?.cancel()
          node.removeAttribute('data-folding')
        }
      }, [open, Boolean(content)])
      return {
        content,
        wrap: child => h('div', { className: 'vq-fold', hidden: !content, 'data-closing': !open && content ? '' : undefined, ref },
          h('div', { className: 'vq-fold-body' }, child)),
      }
    }

    function WindowHero(props) {
      const { t, info, nextSlotText, deferredStart, nowMs, syncedMs } = props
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
      const countdown = remainMs === null ? '--:--:--' : countdownText(remainMs)
      const zone = info?.timeZone === 'Asia/Shanghai' ? t.localZone : info?.timeZone
      const day = start && now && dayNumber(start) !== dayNumber(now)
        ? slotText(t, inside ? current?.startLocal : next?.startLocal, info.nowLocal).split(' ')[0] : ''
      // Keep the two summary lines short. The full zone and exact seconds stay in the disclosure.
      const minutes = Math.floor(remainMs / 60_000)
      const timeLeft = remainMs === null ? null : remainMs < 60_000
        ? t.secondsLeft(Math.ceil(remainMs / 1000))
        : t.hoursLeft(Math.floor(minutes / 60), minutes % 60)
      const [open, setOpen] = useState(false)
      const schedule = useFold(open)
      return h('div', { className: 'vq-window' },
        h('div', { className: 'vq-grid' },
          h(Landscape, { ...props.backdrop, inside }),
          h('button', { className: 'vq-window-toggle', type: 'button',
            'aria-expanded': open, 'aria-controls': 'vq-window-detail', onClick: () => setOpen(!open) },
            h('span', { className: 'vq-window-info' },
              h('span', { className: 'vq-day-title' }, t.planHeading, h(IconChevron, { size: 16 })),
              h('span', { className: 'vq-window-status', 'data-inside': inside },
                h('span', { className: 'vq-dot' }), inside ? t.valleyNow : start ? t.valleyNext : t.peak),
              h('span', { className: 'vq-window-range', title: zone },
                [day, range].filter(Boolean).join(' '),
                zone && zone.length <= 12 ? h('span', { className: 'vq-zone' }, ' · ', zone) : null)),
            timeLeft && h('span', { className: 'vq-window-clock', title: countdown },
              inside ? t.valleyEnds : t.valleyStarts, h('strong', null, timeLeft)))),
        schedule.wrap(h('section', { className: 'vq-hero', id: 'vq-window-detail', hidden: !schedule.content, 'aria-label': inside ? t.opened : t.nextWindow },
          h('div', { className: 'vq-stat' },
            h(Pill, { tone: inside ? 'mint' : 'amber' }, inside ? t.inside : t.outside),
            h('strong', { className: 'vq-stat-value' }, range),
            zone && h('span', null, t.timeDisplayed(zone)),
            h('span', { className: 'vq-countdown' }, inside ? t.remaining : t.toStart, ' ', h('span', { className: 'vq-num' }, countdown))),
          h('div', { className: 'vq-stat' },
            h('span', { className: 'vq-stat-title' }, t.slotLabel),
            h('strong', { className: 'vq-stat-value' }, h(IconClock, { size: 18 }), nextSlotText || '—'),
            deferredStart && h('span', null, t.windowFull)),
          props.budgetCard)))
    }

    const BUDGET_RANGE_MAX = 100

    function BudgetRange({ t, draft, disabled, onSlide }) {
      const symbol = moneySymbol(draft.currency)
      const amount = draft.valid && draft.value !== '' ? Number(draft.value) : null
      const value = Math.min(BUDGET_RANGE_MAX, Math.round(amount ?? 0))
      const withinRange = amount !== null && amount <= BUDGET_RANGE_MAX
      const text = withinRange ? budgetText(amount) : ''
      const slide = event => {
        if (disabled) return
        const next = Math.min(BUDGET_RANGE_MAX, Math.max(0, Number(event.target.value)))
        if (Number.isFinite(next)) onSlide(next.toFixed(2))
      }
      return h('div', { className: 'vq-budget-range' },
        h('span', { 'aria-hidden': 'true' }, '0'),
        h('div', { className: 'vq-range-control' },
          h('div', { className: 'vq-range-track', 'aria-hidden': 'true',
            style: { '--fill': (100 * value / BUDGET_RANGE_MAX) + '%', '--roll': draft.roll || '0em' } },
            h('div', { className: 'vq-range-fill' }),
            withinRange ? h('div', { className: 'vq-range-tag' },
              symbol, h('span', null, Array.from(text, (digit, i) =>
                h('b', { key: (text.length - i) + ':' + digit }, digit)))) : null),
          h('input', {
            type: 'range', id: 'vq-budget-range', min: 0, max: BUDGET_RANGE_MAX, step: 1, disabled, value,
            'aria-label': t.budgetRange(symbol), 'aria-valuetext': symbol + (text || value.toFixed(2)),
            'aria-describedby': 'vq-budget-hint', onInput: slide,
            // A click on an already-clamped end does not fire input.
            onClick: withinRange ? undefined : slide,
          })),
        h('span', { 'aria-hidden': 'true' }, String(BUDGET_RANGE_MAX)))
    }


    // The headline and the expanded daily bars must use the same seven local days.
    function recentSpend({ items, info, t, currency, pendingCosts, costsUnavailable }) {
      const days = pendingCosts || costsUnavailable ? [] : dailySpend(items, info?.nowLocal)
      const total = days.reduce((sum, day) => sum + day.total, 0)
      const peak = days.reduce((max, day) => Math.max(max, day.total), 0)
      const incomplete = days.some(day => day.incomplete)
      const amount = money(total, currency)
      const status = pendingCosts ? t.readingCosts
        : costsUnavailable || (incomplete && !total) ? t.costsMissing
          : incomplete ? t.knownCosts(amount) : !days.length ? '—' : null
      return { days, peak, incomplete, hasPlot: days.length > 0 && (!incomplete || peak > 0), summary: status ?? amount,
        spendLabel: status ?? t.spendTotal(amount) }
    }

    function SpendTrend({ week, island }) {
      const id = useRef(null)
      if (!id.current) id.current = 'vq-curve-' + ++nextMark
      if (!week.peak || week.incomplete) return null
      // Horizontal control points keep each segment between its two actual readings.
      const values = week.days.map(day => 50 - 44 * day.total / week.peak)
      let line = 'M0 ' + values[0]
      for (let i = 1; i < values.length; i++) {
        const mid = i * 50 - 25
        line += ' C' + mid + ' ' + values[i - 1] + ' ' + mid + ' ' + values[i] + ' ' + i * 50 + ' ' + values[i]
      }
      return h('svg', { className: 'vq-trend', 'aria-hidden': 'true', focusable: 'false',
        viewBox: island ? '0 0 300 50' : '0 0 300 64', preserveAspectRatio: 'none' },
        h('defs', null, h('linearGradient', { id: id.current, x2: 0, y2: 1 },
          h('stop', { stopColor: 'currentColor', stopOpacity: .36 }),
          h('stop', { offset: 1, stopColor: 'currentColor', stopOpacity: 0 }))),
        h('path', { d: line + ' V64 H0 Z', fill: 'url(#' + id.current + ')' }),
        h('path', { d: line, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, vectorEffect: 'non-scaling-stroke' }),
        h('path', { d: 'M300 ' + values[6] + 'h0', stroke: 'currentColor', strokeWidth: 7,
          strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' }))
    }

    // A blank field restores the configured cap. The receipt supplies its
    // effective value, which must also be visible in the post-write snapshot.
    function confirmedBudget(reply, snapshot, requested) {
      const result = reply?.result
      const saved = result?.dailyBudgetUsd
      const info = snapshot?.window
      const policy = info?.policy ?? snapshot?.queue?.policy
      const ledger = snapshot?.queue?.summary?.budget ?? info?.budget
      return reply?.ok === true && result?.code === undefined && Number.isFinite(saved) && saved >= 0 &&
        typeof result.persistent === 'boolean' && (requested === null || requested === saved) &&
        !info?.budgetLoadFailed && policy?.dailyBudgetUsd === saved &&
        (info?.budgetPersistent === undefined || info.budgetPersistent === result.persistent) &&
        (ledger?.dailyBudgetUsd == null || ledger.dailyBudgetUsd === saved)
    }

    function QueueSummary(props) {
      const { t, budget, onRefresh, onBudgetSaved, currency } = props
      // The policy survives a failed ledger read. Missing spend is not zero.
      const spent = hostNumber(budget?.spentTodayUsd)
      const daily = hostNumber(budget?.dailyBudgetUsd) ?? hostNumber(props.dailyBudgetUsd)
      const hasBudget = daily > 0
      const measured = hasBudget && spent !== null
      const level = measured && spent >= daily ? 'limit' : measured && spent / daily >= 0.8 ? 'high' : ''
      // Keep the meter, its accessible label and the warning in the same band.
      const pct = !measured ? null : level === 'limit' ? 100
        : Math.min(level === 'high' ? 99 : 79, Math.max(0, Math.round((spent / daily) * 100)))
      const alert = level === 'limit' ? t.budgetReached : level ? t.budgetHigh(pct) : ''
      const temporary = props.info?.budgetPersistent === false
      const unreadable = props.info?.budgetLoadFailed === true
      const remaining = measured ? hostNumber(budget.remainingUsd) ?? Math.max(0, daily - spent) : null
      const remainingLabel = remaining === null ? '' : money(remaining, currency)
      const [usageOpen, setUsageOpen] = useState(false)
      const week = recentSpend(props)
      const today = week.days.at(-1)
      // The host skips its daily meter when there is no cap. Label queue-only receipts explicitly.
      const queueOnly = !hasBudget && spent === null
      const spentLabel = spent !== null ? money(spent, currency, daily)
        : queueOnly && today && !today.incomplete ? money(today.total, currency)
          : '—'
      const missing = Array.isArray(props.info?.windows) && !props.info.windows.length
      const warning = missing ? t.noWindows : props.info?.hoursOrigin === 'fallback' ? t.sourceUnavailable : ''
      const bar = measured ? h('div', {
        className: 'vq-bar', role: 'progressbar',
        'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': t.usedPct(pct),
      }, h('i', { style: { width: pct + '%' } })) : null
      // A display currency change must not reinterpret an amount being edited.
      const [input, setDraft] = useState(null)
      const [saving, setSaving] = useState(false)
      const writingBudget = useRef(false)
      const savedBalance = useRef(null)
      const trigger = useRef(null)
      const editing = input !== null
      const editor = useFold(editing, input)
      const draft = editor.content
      const budgetField = useRef(null)
      useLayoutEffect(() => {
        // Reversing an exit reuses the input, so mount-only autofocus misses it.
        if (editing) budgetField.current?.focus()
        else if (savedBalance.current) {
          if (allowMotion(trigger.current?.closest?.('.vq-page'))) {
            rollBalance(trigger.current.querySelector('#vq-balance-amount'), savedBalance.current, 220)
          }
          savedBalance.current = null
        }
      }, [editing])
      const validation = editing && !draft.valid
        ? Number(draft.value) < 0 ? t.budgetNegative : t.budgetInvalid
        : draft?.error
      const openEdit = () => {
        // Discard binary noise from conversion (0.001 USD becomes 0.0072 CNY).
        // Save the original USD value until the user edits the draft.
        const amount = currency === 'cny' && daily !== null ? Number((daily * CNY_PER_USD).toPrecision(15)) : daily
        setDraft({
          currency, value: amount === null || unreadable ? '' : budgetText(amount),
          dailyBudgetUsd: unreadable ? null : daily, original: daily, valid: true,
        })
      }
      const cancelEdit = () => {
        setDraft(null)
        trigger.current?.focus({ preventScroll: true })
      }
      const updateDaily = (value, validity) => {
        if (saving) return
        const amount = Number(value)
        const rate = draft.currency === 'cny' ? CNY_PER_USD : 1
        const dailyBudgetUsd = value === '' ? null : amount / rate
        // Only an explicit zero can remove the limit, never a positive
        // amount that underflowed on input or conversion to USD.
        const underflow = dailyBudgetUsd === 0 && /[1-9]/.test(value.split(/[eE]/)[0])
        // Browsers also expose an incomplete number as an empty value.
        const valid = !underflow && validity?.valid !== false && !validity?.badInput
          && (value === '' || (value.trim() !== '' && Number.isFinite(amount) && amount >= 0))
        const roll = amount < Number(draft.value) ? '-.52em' : '.52em'
        setDraft({ ...draft, value, valid, roll, error: '', dailyBudgetUsd })
      }
      const saveBudget = async () => {
        if (writingBudget.current || saving || !draft?.valid) return
        writingBudget.current = true
        setSaving(true)
        try {
          const before = trigger.current?.querySelector?.('#vq-balance-amount')?.textContent
          const body = JSON.stringify({ dailyBudgetUsd: draft.dailyBudgetUsd,
            ...(typeof props.info?.budgetPersistent === 'boolean' && draft.original !== null && !unreadable
              ? { expectedDailyBudgetUsd: draft.original } : {}) })
          // Losing a response does not mean the write failed. Read once and
          // keep the editor open until both answers confirm the same cap.
          const reply = await props.requestJson('/budget', { method: 'POST', body }).catch(() => null)
          const snapshot = await onRefresh({ manual: true, quiet: true })
          if (!confirmedBudget(reply, snapshot, draft.dailyBudgetUsd)) {
            const code = reply?.result?.code
            const error = code === 'budget_changed' ? t.budgetChanged
              : code === 'budget_save_failed' ? t.budgetEditFailed : t.budgetUnconfirmed
            setDraft({ ...draft, error })
            return
          }
          savedBalance.current = before
          cancelEdit()
          onBudgetSaved(reply.result.persistent ? t.budgetEditSaved : t.budgetTemporary)
        } finally {
          writingBudget.current = false
          setSaving(false)
        }
      }

      const budgetCard = h('section', { className: 'vq-budget vq-stat', 'aria-label': t.budgetTitle },
        h('span', { className: 'vq-stat-title' }, t.budgetTitle),
        h('div', { className: 'vq-money vq-stat-value' },
          h('strong', null, spent === null ? '—' : spentLabel),
          h('span', { className: 'vq-total' }, hasBudget ? '/' + money(daily, currency) : t.noBudget)),
        h('div', { className: 'vq-meta' },
          measured ? h('span', null, t.usedPct(pct))
            : !hasBudget ? t.budgetResetDaily : props.pendingCosts ? t.readingCosts : t.budgetUnreadable,
          bar,
          remaining === null ? null : h('span', null, t.leftMoney(remainingLabel))))
      return h('div', null,
        h('div', { className: 'vq-overview' },
          h(WindowHero, { ...props, budgetCard }),
          h('div', { className: 'vq-wallet' },
            h('div', { className: 'vq-panorama', 'aria-hidden': 'true' }, h('canvas')),
            h('button', {
              type: 'button', ref: trigger, className: 'vq-balance', disabled: props.readOnly,
              'data-budget': unreadable ? 'limit' : level,
              onClick: saving || props.readOnly ? undefined : editing ? cancelEdit : openEdit,
              'aria-expanded': editing, 'aria-disabled': saving || props.readOnly, 'aria-controls': editing ? 'vq-budget-edit' : undefined,
              'aria-label': t.budgetEdit, 'aria-describedby': 'vq-balance-label vq-balance-amount',
              title: alert ? t.leftToday + ' · ' + alert + ' · ' + t.budgetScope : t.budgetEdit,
            },
              h('span', { id: 'vq-balance-label', 'aria-live': 'polite' }, alert || (hasBudget ? t.leftToday : t.budgetTitle),
                h(alert || unreadable ? IconWarning : IconSliders, { size: 16 })),
              h('strong', { id: 'vq-balance-amount', key: currency, 'data-empty': !hasBudget },
                unreadable ? '—' : remainingLabel.startsWith('<') ? remainingLabel
                  : remaining !== null ? [remainingLabel[0], ...Array.from(remainingLabel.slice(1), (digit, i) =>
                  digit === '.' ? digit : h('span', { className: 'vq-digit', key: i }, h('span', null, digit)))]
                  : hasBudget ? '—' : t.noBudget),
              hasBudget && !measured ? h('small', null, props.pendingCosts ? t.readingCosts : t.budgetUnreadable) : null),
            h('button', { type: 'button', className: 'vq-usage-toggle',
              'aria-expanded': usageOpen, 'aria-controls': 'vq-usage-detail', 'aria-label': t.insights,
              'aria-describedby': 'vq-today-spend vq-week-spend', title: t.spendScope, onClick: () => setUsageOpen(!usageOpen) },
              h('span', { id: 'vq-today-spend', className: 'vq-spent' },
                queueOnly ? t.queueToday : t.spentToday,
                h('strong', null, spentLabel, h(IconChevron, { size: 16 }))),
              h(SpendTrend, { week, island: props.backdrop.kind === 'island' }),
              h('span', { id: 'vq-week-spend', className: 'vq-week' }, t.spendTitle, h('strong', null, week.summary))))),
        warning && h('div', { className: 'vq-pricing-source' }, h('span', { className: 'vq-warning' }, warning)),
        unreadable ? h('div', { className: 'vq-pricing-source', role: 'alert' }, t.budgetLost) : null,

        editor.wrap(draft ? h('section', {
          id: 'vq-budget-edit', className: 'vq-editor vq-settings-bar vq-budget-edit', 'aria-label': t.budgetEdit,
          onKeyDown: event => { if (!saving) onEscape(event, cancelEdit) },
        },
          h('div', { className: 'vq-editor-title' },
            h('span', { className: 'vq-glyph' }, h(IconSliders, { size: 18 })),
            h('div', null, h('label', { htmlFor: 'vq-budget-daily' }, t.budgetDaily(moneySymbol(draft.currency))),
              h('small', { id: 'vq-budget-hint' }, t.budgetEditHint, ' ', temporary ? t.budgetTemporary : t.budgetScope))),
          h(BudgetRange, { t, draft, disabled: saving, onSlide: updateDaily }),
          h('div', { className: 'vq-amount' },
            h('span', { className: 'vq-currency-sign', 'aria-hidden': 'true' }, moneySymbol(draft.currency)),
            h('input', {
              id: 'vq-budget-daily', className: 'vq-input', type: 'number', min: 0, step: 'any',
              ref: budgetField, disabled: saving, 'aria-invalid': !draft.valid,
              onKeyDown: event => {
                if (event.key !== 'Enter' || isComposing(event) || event.repeat || event.defaultPrevented) return
                event.preventDefault()
                return saveBudget()
              },
              'aria-describedby': validation ? 'vq-budget-error vq-budget-hint' : 'vq-budget-hint',
              value: draft.value, onInput: event => updateDaily(event.target.value, event.target.validity), placeholder: t.budgetDailyPh,
            }),
            validation ? h('small', { id: 'vq-budget-error', role: 'alert' }, validation) : null),
          h('div', { className: 'vq-editor-actions' },
            h(Button, { variant: 'ghost', onClick: cancelEdit, disabled: saving }, t.budgetEditCancel),
            h(Button, { variant: 'primary', icon: IconTick, onClick: saveBudget, disabled: saving || !draft.valid },
              saving ? t.working : t.budgetEditSave))) : null),
        h(UsageDetails, { ...props, week, open: usageOpen }))
    }

    function SpendPlot({ t, week, currency, pendingCosts, onRefresh }) {
      const { days, peak, incomplete } = week
      const [retrying, setRetrying] = useState(false)
      // No readings and a confirmed zero are different chart states.
      if (!week.hasPlot) {
        const reading = pendingCosts || retrying
        const retry = async () => {
          setRetrying(true)
          try { await onRefresh({ manual: true }) } finally { setRetrying(false) }
        }
        return h('div', { className: 'vq-spend-state' },
          h('div', { role: 'status' },
            h('strong', null, reading ? t.readingCosts : t.costsMissing),
            !reading && h('span', null, incomplete ? t.costsIncomplete : t.costsReadFailed)),
          !pendingCosts && h(Button, { variant: 'ghost', icon: IconRefresh, spin: retrying,
            disabled: retrying, onClick: retry }, t.retryCosts))
      }
      return h('div', { className: 'vq-spend-plot' },
        peak === 0 ? h('p', { className: 'vq-empty-spend' }, t.noSpend) : null,
        h('div', { className: 'vq-spark', 'data-empty': peak === 0 ? 'true' : undefined },
          days.map(day => {
            const recorded = money(day.total, currency)
            const amount = !day.incomplete ? recorded : day.total ? t.knownCosts(recorded) : t.costsMissing
            return h('div', {
              key: day.key, className: 'vq-day', role: 'img',
              'aria-label': day.date + ' · ' + amount, 'data-tip': amount,
              'data-today': day.isToday || undefined, 'data-incomplete': day.incomplete || undefined,
            },
              h('div', { className: 'vq-day-track' },
                day.total > 0 ? h('span', { className: 'vq-sb', style: { height: day.total / peak * 100 + '%' } }) : null),
              h('span', null, String(day.dayOfMonth)))
          })))
    }

    // Keep the two charts and their sources available below the compact summary.
    function UsageDetails(props) {
      const usage = useFold(props.open)
      const { t, budget, info, currency } = props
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
      const { hasPlot, spendLabel } = props.week
      const duration = hours > 0 && (isFullDay(start, end) ? t.fullDay : t.duration(Number(hours.toFixed(2)), clockText(start), clockText(end)))
      return usage.wrap(h('section', { className: 'vq-insights', id: 'vq-usage-detail', hidden: !usage.content, 'aria-labelledby': 'vq-insights-title' },
        h('h2', { id: 'vq-insights-title' }, t.insights),
        h('div', { className: 'vq-charts' },
          h(PriceBand, { t, info, duration, nowMs: props.nowMs, syncedMs: props.syncedMs }),
          h('section', { className: 'vq-chart vq-spend', 'aria-label': t.spendTitle },
            h('div', { className: 'vq-chart-head' },
              h('h3', { title: t.spendScope }, h(IconBars, { size: 17 }), t.spendTitle),
              hasPlot ? h('strong', null, spendLabel) : null),
            h(SpendPlot, props),
            h('dl', { className: 'vq-spend-stats' },
              h('div', null, h('dt', null, t.statCost),
                h('dd', null, hasAverage ? money(averageCost, currency)
                  : props.perTask === null ? '—' : estimatedMoney(props.perTask, currency),
                hasAverage ? h('small', null, ' ' + t.unitPerTask) : null)),
              h('div', null, h('dt', null, t.statQueued),
                h('dd', null, String(props.activeCount), h('small', null, t.unitTask),
                  props.pausedCount > 0 && h('small', null, t.statusPaused, ' ', String(props.pausedCount), t.unitTask)))),
            h('div', { className: 'vq-chart-caption' },
              hasAverage || measured ? h('span', null, hasAverage ? t.estimateHistory(samples) : t.estimateNone) : null,
              hasAverage && measured && affordable !== null ? h('strong', null, t.affordable(Math.max(0, affordable))) : null,
              h('span', null, h(IconRefresh, { size: 14 }), t.budgetResetDaily))))))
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

    // This form submits a path, never a choice between multiple projects.
    // Trust only a unique registry entry matching both the path and receipt.
    function confirmedWorkspace(reply, target, workspaces) {
      const entry = reply?.workspace
      const key = folderKey(target)
      if (reply?.ok !== true || reply.error !== undefined || reply.code !== undefined || reply.uncertain ||
          (reply.reused !== undefined && typeof reply.reused !== 'boolean') ||
          typeof entry?.id !== 'string' || entry.id.trim() !== entry.id || !key ||
          folderKey(entry.path) !== key || !Array.isArray(workspaces)) return null
      const matches = workspaces.filter(row => folderKey(row?.path) === key || (entry.id && row?.id === entry.id))
      const live = matches[0]
      return matches.length === 1 && live.id === entry.id && folderKey(live.path) === key ? live : null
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
            !['running', 'pending', 'waiting'].includes(item.receipt?.state)) continue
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
          : pick(item.receipt?.state, ['running', 'waiting', 'completed', 'failed', 'pending', 'done', 'notFound'])),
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
      return h('section', { className: 'vq-diagnostic', 'aria-label': t.diagnostic, ref: revealSection },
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

    // This form posts exactly one task. A count alone cannot prove which
    // reservation was created, and partial outcomes cannot describe this form.
    function createdTask(reply, zone) {
      const result = reply?.result
      const entry = result?.scheduled?.[0]
      if (reply?.ok !== true || result?.code !== undefined || result?.uncertain ||
          !Array.isArray(result?.scheduled) || result.scheduled.length !== 1 || result.scheduledCount !== 1 ||
          !Array.isArray(result.unscheduled) || result.unscheduled.length || result.unscheduledCount !== 0 || result.shortfall !== 0 ||
          entry?.taskNumber !== 1 || typeof entry.id !== 'string' || !entry.id || entry.id.trim() !== entry.id ||
          (result.timeZone !== undefined && zone && result.timeZone !== zone) ||
          !matchesSlot(entry.scheduledAt, entry.scheduledAtLocal, zone || result.timeZone)) return null
      return entry
    }

    function confirmedDefault(reply, snapshot, model, level) {
      const result = reply?.result
      const saved = snapshot?.taskDefaults
      // /state omits an empty effort, but the write always echoes both.
      return reply?.ok === true && reply.error === undefined && reply.code === undefined && !reply.uncertain &&
        result?.code === undefined && result?.error === undefined && !result?.uncertain &&
        result?.model === model && result.reasoningEffort === level && snapshot?.canSaveDefaults === true &&
        saved?.model === model && (saved.reasoningEffort === undefined ? '' : saved.reasoningEffort) === level
    }

    // A successful write and a fresh read describe the same operation. A
    // previous poll, even one with the requested values, cannot confirm it.
    function writeReceipt(reply) {
      const result = reply?.result
      if (reply?.ok !== true || !result || typeof result !== 'object' || Array.isArray(result) ||
          reply.code !== undefined || reply.error !== undefined || reply.uncertain ||
          result.code !== undefined || result.error !== undefined || result.uncertain ||
          (result.ok !== undefined && result.ok !== true)) return null
      return result
    }

    function confirmedDispatch(reply, snapshot, mode, limit) {
      const result = writeReceipt(reply)
      const current = snapshot?.queue?.dispatch
      return result?.dispatchMode === mode && result.maxConcurrency === limit &&
        typeof result.persistent === 'boolean' && current?.dispatchMode === mode &&
        current.maxConcurrency === limit && current.persistent === result.persistent
    }

    function savedTask(snapshot, id, status, instant) {
      const matches = snapshot?.queue?.items?.filter(item => item?.id === id)
      const task = matches?.length === 1 && matches[0]
      if (!task || !canClear(task) || task.status !== status || task.scheduledAt !== instant ||
          !matchesSlot(instant, task.scheduledAtLocal, snapshot.window?.timeZone)) return null
      return task
    }

    function editTitle(item, prefix) {
      if (typeof item.editTitle === 'string') return item.editTitle
      const raw = typeof item.title === 'string' ? item.title.trim() : ''
      return prefix && raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw
    }

    function textToEdit(item, prefix) {
      const title = editTitle(item, prefix)
      return {
        id: item.id, title, ...splitFiles(item.prompt ?? ''), originalTitle: title, originalPrompt: item.prompt ?? '',
        updatedAt: item.updatedAt ?? null, titleLimit: item.titleLimit, status: item.status,
        scheduledAt: item.scheduledAt, scheduledAtLocal: item.scheduledAtLocal,
      }
    }

    function sameTextSource(item, draft, prefix) {
      return item && canToggleTask(item) && item.status === draft.status && item.scheduledAt === draft.scheduledAt &&
        (item.updatedAt ?? null) === draft.updatedAt && editTitle(item, prefix) === draft.originalTitle &&
        (item.prompt ?? '') === draft.originalPrompt
    }

    function confirmedText(reply, snapshot, draft, prompt) {
      const result = writeReceipt(reply)
      const task = savedTask(snapshot, draft.id, draft.status, draft.scheduledAt)
      if (!task || result?.id !== draft.id || typeof result.changed !== 'boolean' ||
          result.scheduledAt !== draft.scheduledAt || (result.updatedAt !== undefined && result.updatedAt !== task.updatedAt)) return false
      const body = prompt === draft.originalPrompt ? prompt : prompt.trim()
      // Clearing the title asks the Host to use the first line, with room
      // reserved for the ownership prefix and any session pins.
      let title = draft.originalTitle
      if (draft.title !== title) {
        title = draft.title.trim() || body.split(/\r?\n/, 1)[0].trim().slice(0, 60) || '任务'
        if (title.length > draft.titleLimit) title = title.slice(0, Math.max(0, draft.titleLimit - 1)) + '…'
      }
      return result.title === title && editTitle(task, snapshot.queue.titlePrefix) === title &&
        task.prompt === body && (result.prompt === undefined || result.prompt === body) &&
        result.changed === (title !== draft.originalTitle || body !== draft.originalPrompt)
    }

    function confirmedIdentity(reply, snapshot, before, wanted) {
      const result = writeReceipt(reply)
      const task = savedTask(snapshot, before.id, before.status, before.scheduledAt)
      if (!task || result?.id !== before.id || typeof result.changed !== 'boolean' ||
          result.sessionId !== task.sessionId || (before.sessionId && task.sessionId !== before.sessionId) ||
          (result.scheduledAt !== undefined && result.scheduledAt !== before.scheduledAt)) return false
      if ((wanted.model || wanted.permission) && (typeof task.sessionId !== 'string' || !task.sessionId.trim())) return false
      const matches = entry => entry.model === (wanted.model || null) && entry.permission === (wanted.permission || null) &&
        (entry.reasoningEffort ?? '') === (wanted.reasoningEffort || '')
      return matches(result) && matches(task) && result.changed === !matches(before)
    }

    function confirmedTransition(reply, snapshot, before, action, info) {
      const result = writeReceipt(reply)
      const resume = action === 'resume'
      if (!result || !Array.isArray(result.changed) || result.changed.length !== 1 || result.changed[0] !== before.id ||
          !Array.isArray(result.skipped) || result.skipped.length ||
          before.status !== (resume ? 'paused' : 'active')) return null
      if (resume || result.moved !== undefined) {
        if (!Array.isArray(result.moved) || result.moved.length > (resume ? 1 : 0)) return null
      }
      const zone = info?.timeZone
      if (zone && ((result.timeZone !== undefined && result.timeZone !== zone) ||
          (snapshot?.window?.timeZone && snapshot.window.timeZone !== zone))) return null
      const moved = result.moved?.[0]
      let at = before.scheduledAt
      if (resume && result.moved.length) {
        if (moved?.id !== before.id || !matchesSlot(moved.to, moved.toLocal, zone) ||
            !matchesSlot(at, before.scheduledAtLocal, zone) || !matchesSlot(moved.from, before.scheduledAtLocal, zone) ||
            Date.parse(moved.from) !== Date.parse(at) || Date.parse(moved.to) <= Date.parse(at) ||
            (moved.fromLocal !== undefined && !matchesSlot(moved.from, moved.fromLocal, zone))) return null
        at = moved.to
      }
      const task = savedTask(snapshot, before.id, resume ? 'active' : 'paused', at)
      if (!task || (!resume && task.dispatchHeld)) return null
      if (resume && [info?.nowUtc, snapshot.window?.nowUtc].some(now => Date.parse(at) <= Date.parse(now))) return null
      return { task, change: moved ? {
        from: before.scheduledAt, fromLocal: before.scheduledAtLocal, to: at, toLocal: task.scheduledAtLocal,
      } : null }
    }

    function confirmedFollowup(reply, mode, items, info) {
      const result = reply?.result
      if (reply?.ok !== true || reply.error !== undefined || reply.code !== undefined || reply.uncertain ||
          result?.mode !== mode || result.code !== undefined || result.error !== undefined || result.uncertain) return false
      if (mode === 'now') return result.accepted === true
      const { id, scheduledAt, scheduledAtLocal } = result
      if (typeof id !== 'string' || !id || id.trim() !== id || items.some(item => item.id === id) ||
          (result.accepted !== undefined && result.accepted !== true)) return false
      // Until 1.1.4 this route returned only the Host's local clock.
      if (scheduledAt === undefined) return Boolean(slotWall(scheduledAtLocal, info?.timeZone))
      if (!matchesSlot(scheduledAt, scheduledAtLocal, info?.timeZone)) return false
      const now = Date.parse(info?.nowUtc)
      return !Number.isFinite(now) || Date.parse(scheduledAt) > now
    }

    function advanceQuestion(t, plan, nowLocal, currency) {
      const limit = plan.dailyBudgetUsd > 0
        ? t.advanceRemaining(money(plan.remainingUsd, currency)) : t.advanceNoBudget
      return [t.replaceStart(slotText(t, plan.fromLocal, nowLocal), plan.delaySeconds),
        t.advancePrices[plan.price], limit]
    }

    function validAdvancePlan(reply, item, zone) {
      const plan = reply?.result
      if (reply?.ok !== true || plan?.code !== undefined || plan?.id !== item.id ||
          typeof plan.quote !== 'string' || !plan.quote.trim() || plan.quote.trim() !== plan.quote ||
          plan.delaySeconds !== 10 || !['peak', 'valley', 'closing', 'unknown'].includes(plan.price) ||
          !matchesSlot(item.scheduledAt, plan.fromLocal, zone)) return false
      const { dailyBudgetUsd: cap, remainingUsd: left } = plan
      return Number.isFinite(cap) && cap >= 0 && (cap === 0 ? left == null
        : Number.isFinite(left) && left >= 0 && left <= cap)
    }

    function confirmedTiming(reply, action, info) {
      const result = reply?.result
      if (reply?.ok !== true || result?.code !== undefined || result?.id !== action.id ||
          result.from !== action.scheduledAt || !matchesSlot(result.to, result.toLocal, info?.timeZone)) return false
      const from = Date.parse(result.from)
      const to = Date.parse(result.to)
      if (to <= Date.parse(info?.nowUtc)) return false
      return action.kind === 'advance' ? to < from : to > from
    }

    function compactTime(t, local, nowLocal) {
      const parts = parseLocal(local)
      const today = parseLocal(nowLocal)
      return parts && today && dayNumber(parts) === dayNumber(today)
        ? clockText(parts) : slotText(t, local, nowLocal) || '—'
    }

    function titleFor(item, labelOf) {
      const label = item.editTitle || labelOf(item.title) || labelOf(item.prompt) || '—'
      return item.followup && !label.startsWith('↪ ') ? '↪ ' + label : label
    }

    function sessionFor(item) {
      return item.delivery?.targetSessionId || item.lastDelivery?.targetSessionId || item.sessionId || ''
    }

    function openableSession(item) {
      return item.receipt?.state === 'notFound' ? '' : sessionFor(item)
    }

    // The session on a waiting schedule can be an empty pre-created one.
    // Offer continuations only for a confirmed delivery.
    function followupTarget(item) {
      if (item?.status !== 'ended' || item.receipt?.state === 'notFound') return null
      const delivery = item.delivery ?? item.lastDelivery
      return delivery?.targetSessionId && delivery.deliveredAt ? delivery : null
    }

    function canToggleTask(item) {
      return !item.lastDelivery && !item.delivery && !item.executionActive && !item.verifyBeforeResume &&
        (item.status === 'active' || item.status === 'paused')
    }

    function canClear(item) {
      return (item.status === 'active' || item.status === 'paused') &&
        !item.executionActive && !item.lastDelivery && !item.delivery
    }

    function canManageQueue(view, tab, query, filter) {
      return view === 'list' && (tab === 'all' || tab === 'live') && !filter && !searchTerms(query).length
    }

    // A receipt must account for each requested task once. A task cannot
    // be both completed and skipped. Repair computes its own list on the host.
    function validOutcomes(done, skipped, requested) {
      if (!Array.isArray(done) || !Array.isArray(skipped)) return false
      const seen = new Set()
      const accept = id => {
        if (typeof id !== 'string' || !id.trim() || id.trim() !== id || seen.has(id)) return false
        seen.add(id)
        return true
      }
      return done.every(accept) && skipped.every(entry =>
        typeof entry?.reason === 'string' && entry.reason.trim() && accept(entry.id)) &&
        (!requested || (seen.size === requested.length && requested.every(id => seen.has(id))))
    }

    function batchResult(reply) {
      const result = reply?.result
      if (!result || reply.code !== undefined || reply.error !== undefined || reply.uncertain ||
          result.code !== undefined || result.error !== undefined || result.uncertain) return null
      return result
    }

    function repairReceipt(reply, zone, nowUtc) {
      const result = batchResult(reply)
      if (reply?.ok !== true || !result ||
          !Number.isSafeInteger(result.keptCount) || result.keptCount < 0 ||
          !Array.isArray(result.moved) || !validOutcomes(result.moved.map(move => move?.id), result.rejected)) return null
      const { timeZone } = result
      if (timeZone !== undefined && (typeof timeZone !== 'string' || !timeZone.trim() || (zone && zone !== timeZone))) return null
      const now = Date.parse(nowUtc)
      for (const move of result.moved) {
        const { from, fromLocal, to, toLocal } = move
        if (move.reason !== undefined || move.code !== undefined || move.error !== undefined || move.uncertain ||
            !matchesSlot(to, toLocal, zone || timeZone) || Date.parse(to) <= now) return null
        // The host sends two explicit nulls when assigning the first slot.
        if (from === null && fromLocal === null) continue
        if (!matchesSlot(from, fromLocal, zone || timeZone) || Date.parse(from) === Date.parse(to)) return null
      }
      return result
    }

    function deletionReceipt(reply, requested, kind) {
      const result = batchResult(reply)
      if (!result) return null
      const { deleted, skipped } = result
      if (!validOutcomes(deleted, skipped, requested)) return null
      if (kind === 'clear' && requested.length === 0) return reply.ok === true ? result : null
      // The history endpoint returns ok:false for an explicitly all-skipped batch.
      if (kind === 'history' && !deleted.length) return reply.ok === false ? result : null
      return reply.ok === true && deleted.length ? result : null
    }

    function workspaceFor(t, item) {
      return item.workspaceMissing ? t.workspaceMissing : item.workspaceTitle || item.cwd?.split(/[\\/]/).filter(Boolean).pop() || ''
    }

    const IconFindTask = icon(['M16 16l5 5', 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z'])
    const IconArchive = icon(['M3 4h18v4H3z', 'M5 8v12h14V8M10 12h4'])
    const IconRestoreHistory = icon(['M3 5v6h6', 'M3 11a9 9 0 1 1 2 7'])

    const IconDispatch = icon(['M3 12h3a4 4 0 0 0 4-4 3 3 0 0 1 3-3h8m-3-3 3 3-3 3M6 12a4 4 0 0 1 4 4 3 3 0 0 0 3 3h8m-3-3 3 3-3 3'])
    const IconSerial = icon(['M3 12h18m-5-5 5 5-5 5M7 8v8'])
    const IconStaggered = icon(['M3 5h9m-6 7h10m-5 7h10'])
    const dispatchIcons = { serial: IconSerial, limited: IconDispatch, staggered: IconStaggered }

    function dispatchCap(t, mode, limit) {
      return mode === 'staggered' ? t.dispatchUnlimited : mode === 'serial' ? 1 : limit
    }

    function dispatchReason(t, dispatch) {
      if (!dispatch || dispatch.warning || !Number.isSafeInteger(dispatch.running) || dispatch.running < 0) {
        return t.dispatchUnknown
      }
      if (dispatch.dispatchMode === 'staggered') return t.dispatchSync
      const limit = dispatchCap(t, dispatch.dispatchMode, dispatch.maxConcurrency)
      return dispatch.running >= limit ? t.dispatchFull : t.dispatchQueue
    }

    function DispatchNumber({ value }) {
      const ref = useRef(null)
      const last = useRef(value)
      useLayoutEffect(() => {
        const before = last.current
        last.current = value
        const el = ref.current
        if (!el || before === value || before === '—' || value === '—') return
        const mode = motionMode(el.closest('.vq-page'))
        if (mode === 'off') return
        if (mode === 'simple' || !Number.isSafeInteger(value) || !Number.isSafeInteger(before)) {
          const fade = playMotion(el, 'dispatch-count', [{ opacity: .36 }, { opacity: 1 }], mode === 'simple' ? 80 : 220)
          return () => fade.cancel()
        }
        el.dataset.was = String(before)
        el.toggleAttribute('data-rise', value > before)
        const roll = playMotion(el, 'dispatch-count', [
          { translate: value > before ? '0 100%' : '0 -100%' }, { translate: '0 0' },
        ], 220)
        const clear = () => { delete el.dataset.was; delete el.dataset.rise }
        roll.onfinish = roll.oncancel = clear
        return () => { roll.onfinish = roll.oncancel = null; roll.cancel(); clear() }
      }, [value])
      return h('strong', { className: 'vq-digit' }, h('span', { ref }, String(value)))
    }

    function DispatchStatus({ t, dispatch, stale }) {
      const count = key => !stale && !dispatch.warning && Number.isSafeInteger(dispatch[key]) && dispatch[key] >= 0
        ? dispatch[key] : '—'
      return h('div', { className: 'vq-dispatch-summary', role: 'group', 'aria-label': t.dispatchStatus },
        h('span', { className: 'vq-dispatch-cap' }, t.dispatchCap, h(DispatchNumber, {
          value: dispatchCap(t, dispatch.dispatchMode, dispatch.maxConcurrency),
        })),
        h('div', { className: 'vq-dispatch-counts' },
          ['running', 'held'].map(kind => h('span', { key: kind, 'data-state': kind, title: t.activity[kind] },
            h('span', { className: 'vq-dot', 'aria-hidden': 'true' }),
            kind === 'held' ? t.dispatchHeld : t.activity.running, h(DispatchNumber, { value: count(kind) })))),
        count('held') > 0 ? h('span', { className: 'vq-dispatch-reason' }, dispatchReason(t, dispatch)) : null)
    }

    function DispatchImpact({ t, dispatch, mode, limit, valid, stale }) {
      const from = dispatchCap(t, dispatch.dispatchMode, dispatch.maxConcurrency)
      const to = dispatchCap(t, mode, limit)
      const changed = mode !== dispatch.dispatchMode || limit !== dispatch.maxConcurrency
      const note = dispatch.warning || !Number.isSafeInteger(dispatch.running) || dispatch.running < 0 ? t.dispatchUnknown
        : from === to ? t.dispatchNoChange : mode === 'staggered' ? t.dispatchUncapped
        : dispatch.running >= to ? t.dispatchReduced : t.dispatchRaised
      const impact = useFold(changed && valid && !stale, { from, to, note,
        stored: mode !== 'limited' && limit !== dispatch.maxConcurrency ? t.dispatchStored(limit) : '',
      }, 180)
      const data = impact.content
      return impact.wrap(data ? h('div', { className: 'vq-dispatch-impact', role: 'status' },
        h('strong', null, t.dispatchImpact, ' · ', t.dispatchCap, ' ', String(data.from), ' → ', String(data.to)),
        h('span', null, data.note, data.stored ? ' ' + data.stored : '')) : null)
    }

    function DispatchEditor({ t, settings, draft, setDraft, onClose, saving, setPending }) {
      const { dispatch, writeAndRead, onToast, busy, sending } = settings
      const choices = useRef(null)
      const slider = useViewLine(draft?.mode, 'dispatch-mode', 200)
      const priorSave = useRef(false)
      useLayoutEffect(() => {
        const failed = priorSave.current && !saving && draft
        priorSave.current = saving
        if (!draft || saving || !choices.current) return
        const editor = choices.current.closest('.vq-dispatch-editor')
        if (failed && document.activeElement !== document.body && !editor.contains(document.activeElement)) return
        const initial = choices.current.querySelector('[aria-pressed="true"]:enabled')
        const target = (failed && editor.querySelector('#vq-concurrency:enabled')) || initial || editor.querySelector('.vq-btn--ghost')
        target?.focus({ preventScroll: true })
      }, [Boolean(draft), saving])
      if (!draft) return null
      const { original, mode, value, error } = draft
      const setError = message => setDraft({ ...draft, error: message })
      const stale = dispatch?.maxConcurrency !== original.maxConcurrency || dispatch?.dispatchMode !== original.dispatchMode
      const number = Number(value)
      const valid = /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0
      const invalid = mode === 'limited' && !valid
      const locked = saving || busy || stale
      const limit = valid ? number : original.maxConcurrency
      const update = next => setDraft({ ...draft, value: next, error: '' })
      const step = amount => update(String(Math.max(1, limit + amount)))
      const conflict = !dispatch ? t.dispatchRestart : stale ? t.errors.dispatch_changed : ''
      const problem = error && conflict && error !== conflict ? error + ' ' + conflict
        : conflict || (invalid ? t.dispatchInvalid : error)
      const save = async () => {
        if (locked || invalid || sending.current) return
        sending.current = true
        setPending(true)
        setError('')
        try {
          const body = JSON.stringify({
            dispatchMode: mode, maxConcurrency: limit,
            expectedDispatchMode: original.dispatchMode, expectedMaxConcurrency: original.maxConcurrency,
          })
          const { reply, snapshot } = await writeAndRead('/dispatch', body)
          if (!confirmedDispatch(reply, snapshot, mode, limit)) {
            setError(describeFailure(t, reply?.result?.code, t.dispatchCheck))
            return
          }
          onClose()
          onToast(reply.result.persistent ? t.dispatchSaved : t.dispatchTemporary)
        } catch {
          setError(t.dispatchCheck)
        } finally {
          setPending(false)
          sending.current = false
        }
      }
      return h('section', {
        className: 'vq-editor vq-settings-bar vq-dispatch-editor', id: 'vq-dispatch-settings', 'aria-label': t.dispatch, 'aria-busy': saving,
        onKeyDown: event => { if (!sending.current) onEscape(event, onClose) },
      },
        h('div', { ref: choices, className: 'vq-dispatch-choices', role: 'group', 'aria-label': t.dispatch },
          h('span', { className: 'vq-mode-slider', ref: slider, 'aria-hidden': true }),
          Object.entries(t.dispatchModes).map(([key, name]) => h('button', {
            key, type: 'button', 'aria-pressed': mode === key, disabled: locked,
            onClick: () => setDraft({ ...draft, mode: key, error: '' }),
          }, h(dispatchIcons[key], { size: 15 }), name))),
        h('div', { className: 'vq-dispatch-limit' },
          h('label', { htmlFor: mode === 'limited' ? 'vq-concurrency' : 'vq-fixed-limit' }, t.dispatchLimit),
          mode === 'limited' ? h('div', { className: 'vq-input vq-stepper' },
            h('button', { type: 'button', disabled: locked || (valid && limit === 1),
              'aria-label': t.dispatchLess, onClick: () => step(-1) }, h(IconMinus, { size: 16 })),
            h('input', {
              id: 'vq-concurrency', type: 'text', inputMode: 'numeric', autoComplete: 'off', value, disabled: locked,
              'aria-label': t.dispatchLimit, 'aria-invalid': invalid, 'aria-describedby': 'vq-dispatch-info',
              onChange: event => update(event.target.value),
              onKeyDown: event => {
                if (isComposing(event) || event.defaultPrevented || locked) return
                if (event.key === 'Enter' && !event.repeat) { event.preventDefault(); save() }
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (event.key === 'ArrowDown' || limit < Number.MAX_SAFE_INTEGER) step(event.key === 'ArrowUp' ? 1 : -1)
                }
              },
            }),
            h('button', { type: 'button', disabled: locked || limit === Number.MAX_SAFE_INTEGER,
              'aria-label': t.dispatchMore, onClick: () => step(1) }, h(IconPlus, { size: 16 }))) :
            h('output', { id: 'vq-fixed-limit', className: 'vq-dispatch-fixed' },
              mode === 'serial' ? t.dispatchSingle : t.dispatchUnlimited)),
        h('div', { id: 'vq-dispatch-info', className: 'vq-dispatch-info', role: problem ? 'alert' : 'status' },
          h(problem ? IconWarning : IconInfo, { size: 14 }),
          h('div', null, saving ? t.dispatchPending : problem || h('div', { className: 'vq-dispatch-hints' },
            Object.entries(t.dispatchHints).map(([key, hint]) => h('span', { key, 'aria-hidden': key !== mode }, hint))),
            !problem && !saving && !dispatch.persistent ? h('div', null, t.dispatchTemporary) : null)),
        h('div', { className: 'vq-editor-actions vq-dispatch-buttons' },
          h(Button, { variant: 'ghost', disabled: saving, onClick: onClose }, t.cancel),
          h(Button, { variant: 'primary', icon: saving ? IconRefresh : IconTick, spin: saving, disabled: locked || invalid,
            onClick: save }, t.budgetEditSave)),
        h(DispatchImpact, { t, dispatch: dispatch ?? original, mode, limit, valid: !invalid, stale: stale || settings.stale }))
    }

    // Keep the underline at its final position in layout. Retarget a quick
    // reversal from the painted position, and follow font/host resizes quietly.
    function useViewLine(view, name = 'view-line', duration = 180) {
      const line = useRef(null)
      useLayoutEffect(() => {
        const node = line.current
        if (!node) return
        const bar = node.parentElement
        const button = bar.querySelector('[aria-pressed="true"]')
        const place = () => {
          const box = button.getBoundingClientRect()
          node.style.left = box.left - bar.getBoundingClientRect().left + 'px'
          node.style.width = box.width + 'px'
          return box
        }
        const from = node.getBoundingClientRect()
        for (const animation of node.getAnimations?.() || []) {
          if (animation.id === 'vq-' + name) animation.cancel()
        }
        const to = place()
        if (from.width && to.width && allowMotion(node.closest('.vq-page'))) {
          playMotion(node, name, [
            { translate: from.left - to.left + 'px 0', scale: from.width / to.width + ' 1' },
            { translate: '0 0', scale: '1 1' },
          ], duration)
        }
        if (!window.ResizeObserver) {
          window.addEventListener('resize', place)
          return () => window.removeEventListener('resize', place)
        }
        const observer = new window.ResizeObserver(place)
        observer.observe(bar)
        bar.querySelectorAll('button').forEach(target => observer.observe(target))
        return () => observer.disconnect()
      }, [view, name, duration])
      return line
    }

    function ViewBar({ t, view, onView, review, counts, onList, query, onQuery, onClearSearch, matches, settings }) {
      const timeline = view === 'timeline'
      const line = useViewLine(view)
      const [draft, setDraft] = useState(null)
      const { pending, setPending } = settings
      const trigger = useRef(null)
      const dispatch = settings.dispatch
      // A linked desktop plugin can serve a fresh client while the scheduler
      // still runs the previous version. Keep the entry visible in that case.
      const mode = Object.hasOwn(dispatchIcons, dispatch?.dispatchMode) &&
        Number.isSafeInteger(dispatch.maxConcurrency) && dispatch.maxConcurrency > 0 ? dispatch.dispatchMode : null
      const label = mode === 'limited' ? t.dispatchShort(dispatch.maxConcurrency) : t.dispatchModes[mode]
      const expanded = mode ? Boolean(draft?.original) : Boolean(draft)
      const restore = useRef(false)
      const close = () => { restore.current = true; setDraft(null) }
      useLayoutEffect(() => {
        if (!restore.current || expanded || pending) return
        restore.current = false
        trigger.current?.focus({ preventScroll: true })
      }, [expanded, pending])
      // Keep the IME's candidate text local. Changing the committed query
      // also resets selection, so a cancelled composition must never filter.
      const composing = useRef(false)
      const [preedit, setPreedit] = useState(null)
      const search = h('div', { className: 'vq-find' },
        h(IconFindTask, { size: 16 }),
        h('input', {
          type: 'search', value: preedit ?? query, placeholder: t.findTask, title: t.searchHint, 'aria-label': t.searchTasks,
          'aria-description': t.searchHint, 'aria-keyshortcuts': 'Enter ArrowDown',
          autoComplete: 'off',
          onCompositionStart: () => { composing.current = true },
          onCompositionEnd: event => {
            composing.current = false
            setPreedit(null)
            onQuery(event.target.value)
          },
          onChange: event => {
            if (composing.current || event.nativeEvent?.isComposing) setPreedit(event.target.value)
            else onQuery(event.target.value)
          },
          onKeyDown: event => {
            if (composing.current) return event.stopPropagation()
            if (query) onEscape(event, () => onQuery(''))
          },
        }),
        query.trim() ? h('span', { role: 'status' }, t.matches(matches)) : null,
        query ? h('button', { type: 'button', 'aria-label': t.clearSearch, title: t.clearSearch,
          onClick: onClearSearch }, h(IconClose, { size: 15 })) : null)
      return h('div', { className: 'vq-viewbar' },
        h('div', { className: 'vq-views', role: 'group', 'aria-label': t.queue },
          ['list', 'timeline'].map(key => h('button', {
            key, type: 'button', 'aria-pressed': view === key, onClick: () => onView(key),
          }, key === 'timeline' ? t.timeline : t.taskList)),
          h('span', { ref: line, className: 'vq-view-line', 'aria-hidden': true })),
        h('div', { className: 'vq-findbar' }, search,
          h('button', {
            ref: trigger, type: 'button', className: 'vq-dispatch-toggle', disabled: pending,
            'aria-expanded': expanded, 'aria-controls': expanded ? 'vq-dispatch-settings' : undefined,
            'aria-label': label ? t.dispatch + ' · ' + label : t.dispatch,
            title: label ? t.dispatch + ' · ' + label : t.dispatch,
            onKeyDown: event => { if (expanded) onEscape(event, close) },
            onClick: () => {
              if (!expanded) settings.onOpen()
              setDraft(expanded ? null : mode
                ? { original: { ...dispatch }, mode, value: String(dispatch.maxConcurrency) } : { original: null })
            },
          }, h(dispatchIcons[mode] ?? IconDispatch, { size: 16 }), h('span', { className: 'vq-dispatch-name' }, t.dispatch),
          label ? h('span', { className: 'vq-dispatch-value' }, label) : null, h(IconChevron, { size: 13 }))),
        mode ? h(DispatchStatus, { t, dispatch, stale: settings.stale }) : null,
        mode || draft?.original ? h(DispatchEditor, { t, settings, draft: expanded ? draft : null, setDraft, saving: pending, setPending, onClose: close })
          : expanded ? h('div', { id: 'vq-dispatch-settings', className: 'vq-dispatch-warning', role: 'status' },
            h(IconWarning, { size: 15 }), t.dispatchRestart) : null,
        dispatch?.warning ? h('div', { className: 'vq-dispatch-warning', role: 'status' },
          h(IconWarning, { size: 15 }), t.dispatchWarning) : null,
        settings.shift ? h(SingleShift, { t, shift: settings.shift, title: settings.shiftTitle,
          onDismiss: () => {
            const table = trigger.current?.closest('.vq-queue,.vq-layout')
            const row = Array.from(table?.querySelectorAll('[data-id]') ?? []).find(el => el.dataset.id === settings.shift.id)
            const button = row?.querySelector('.vq-line-title,.vq-task') ?? trigger.current
            settings.onDismissShift()
            button?.focus({ preventScroll: true })
          } }) : null,
        timeline ? h('div', { className: 'vq-jumps' },
          review > 0 ? h(LinkButton, { icon: IconWarning, className: 'vq-review-link', onClick: () => onList('all', 'review') },
            t.activity.review, ' ', String(review)) : null,
          !counts.ended && counts.archived
            ? h(LinkButton, { icon: IconArchive, onClick: () => onList('archive', '') }, t.archivedTab, ' ', String(counts.archived), h(IconChevron, { size: 15 }))
            : h(LinkButton, { icon: IconLayers, onClick: () => onList('ended', '') }, t.tabEnded, ' ', String(counts.ended), h(IconChevron, { size: 15 })))
          : null)
    }

    function matchSource(label) {
      return label ? h('small', { className: 'vq-match-source', title: label }, label) : null
    }

    // Use absolute instants when available (including repeated wall times at a
    // DST transition). Older hosts only supplied local strings for some rows.
    function Timeline(props) {
      const { t, states, nowLocal, hostNow, visible, expandedId, onInspect } = props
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
      events.sort((a, b) => a.at - b.at)
      const nodeFor = event => {
        const { item, key, local } = event
        if (event.now) return h('li', { className: 'vq-now', key },
          h('span', null, t.nowMark(pad2(now.h) + ':' + pad2(now.mi))))
        const stamp = compactTime(t, local, nowLocal)
        const clockStart = stamp.lastIndexOf(' ') + 1
        const time = h('time', { title: slotText(t, local, nowLocal) },
          clockStart ? h('span', null, stamp.slice(0, clockStart)) : null, stamp.slice(clockStart))
        const state = states.get(item.id)
        const title = titleFor(item, props.labelOf)
        const reviewing = state?.kind === 'review'
        const session = openableSession(item)
        const paused = item.status === 'paused'
        const workspace = workspaceFor(t, item)
        const selected = expandedId === item.id
        const select = () => onInspect(selected ? '' : item.id)
        const status = state ? t.activity[state.kind] : paused ? t.statusPaused : t.statusActive
        const flipping = props.flippingId === item.id
        const context = reviewing && paused ? t.statusPaused : !state ? workspace : ''
        const caption = [context, status].filter(Boolean).join(' · ')
        const primary = reviewing
          ? h(LinkButton, { className: 'vq-review-link', onClick: () => onInspect(item.id) }, t.seeReason, h(IconChevron, { size: 16 }))
          : canToggleTask(item)
            ? h(LinkButton, {
              icon: flipping ? IconRefresh : paused ? IconPlay : IconPause, className: paused ? 'vq-resume' : 'vq-pause',
              disabled: props.flipLocked, 'aria-busy': flipping,
              onClick: () => props.onFlip(item.id, paused ? 'resume' : 'pause'),
            }, flipping ? t.working : paused ? t.resume : t.pause)
            : session ? h(LinkButton, { icon: IconExternal, onClick: () => props.onOpenSession(session) }, t.openSession)
              : h(LinkButton, { onClick: select }, selected ? t.detailHide : t.detail)
        return h('li', {
          key, className: 'vq-line', 'data-id': item.id, 'data-selected': selected,
          'data-kind': state?.kind || item.status,
        }, time,
        h('span', { className: 'vq-node', 'aria-hidden': true }, reviewing ? h(IconWarning, { size: 22 }) : h('i')),
        h('button', {
          type: 'button', className: 'vq-line-title', onClick: select, title, 'aria-pressed': selected,
          ref: selected ? props.selectedTitle : null, 'aria-controls': selected ? 'vq-inspector' : undefined,
        }, h('strong', null, highlightTitle(title, props.terms)),
        h('span', { className: 'vq-line-caption', title: state?.kind === 'held'
          ? dispatchReason(t, props.dispatchSettings.dispatch) : state?.reason ? t.receiptNote[state.reason] : caption },
          state?.kind === 'running' ? h('i', { className: 'vq-running' }) : null,
          context ? h('span', null, context) : null, context ? ' · ' : null, status),
        matchSource(props.sources.get(item))),
        primary,
        state?.kind === 'running' ? h('span', { className: 'vq-sweep', 'aria-hidden': true }) : null)
      }
      return h('section', { className: 'vq-track', 'aria-label': t.timeline },
        visible.length ? null : h(EmptyState, {
          t, kind: props.terms.length ? 'search' : props.items.length ? 'live' : props.hasArchive ? 'archivedOnly' : 'all',
          onAdd: props.onAdd, onClearSearch: props.onClearSearch, scopes: props.scopes, onScope: props.onScope,
        }),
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

    // Scroll only the host pane, and keep the disclosure button in sight when
    // the newly opened section is taller than the available space.
    function revealSection(node, keepTrigger = false) {
      const row = node?.closest('.vq-trow,.vq-inspect')
      const trigger = row?.querySelector(':focus')
      if (!trigger) return
      const pane = row.closest('.vq-page')
      const bounds = pane.getBoundingClientRect()
      const room = trigger.getBoundingClientRect().top - Math.max(0, bounds.top) - 10
      const overflow = node.getBoundingClientRect().bottom - Math.min(window.innerHeight, bounds.bottom) + 10
      if (keepTrigger && room < 0) pane.scrollTop += room
      else if (room > 0 && overflow > 0) pane.scrollTop += Math.min(room, overflow)
    }

    function dismissSection(event, row, back) {
      if (row.busy) return
      if (row.timingAction || row.showDiagnostic || row.confirming) onEscape(event, row.onDismiss)
      else if (row.retaskOpen) onEscape(event, row.onCancelRetask)
      else if (back) onEscape(event, back)
    }

    function Inspector({ row, detail, title, actions, canRequeue, requeuing, confirm }) {
      const { t, item, activity, nowLocal, onInspect, busy, stale } = row
      const review = activity?.kind === 'review'
      const reason = activity?.reason
      const delivery = item.delivery ?? item.lastDelivery
      const workspace = workspaceFor(t, item)
      const session = openableSession(item)
      const locked = busy || stale
      const heading = useRef(null)
      useLayoutEffect(() => focusPanel(heading.current), [item.id])
      const back = () => onInspect('')
      const diagnostic = h(Button, {
        variant: 'ghost', icon: IconChevron, 'aria-expanded': row.showDiagnostic, className: 'vq-diag-trigger',
        onClick: row.showDiagnostic ? row.onDismiss : row.onDiagnostic,
      }, t.diagnostic)
      return h('section', {
        className: 'vq-inspect', 'aria-label': title,
        onKeyDown: event => dismissSection(event, row, back),
      },
        h('div', { className: 'vq-inspect-head' },
          h(LinkButton, { icon: IconChevron, onClick: back }, row.fromList ? t.backList : t.backTimeline), shortTaskId(item.id)),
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
          requeuing ? h('p', { className: 'vq-requeue-hint', role: 'status' }, t.requeueQuestion.slice(1).join(' ')) : null,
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

    const closingMenus = new WeakMap()

    function moveMenu(menu, picker, closing) {
      const mode = motionMode(menu.closest?.('.vq-page'))
      if (mode === 'off' || !picker?.animate) return
      if (mode === 'simple') {
        if (!closing) playMotion(picker, 'menu', [{ opacity: 0 }, { opacity: 1 }], 80)
        return
      }
      const hidden = { opacity: 0, scale: '.97', translate: menu.hasAttribute('data-above') ? '0 4px' : '0 -4px' }
      const shown = { opacity: 1, scale: '1', translate: '0 0' }
      return closing
        ? playMotion(picker, 'menu-exit', [shown, hidden], 100, 0, { fill: 'both' })
        : playMotion(picker, 'menu', [hidden, shown], 150)
    }

    function closeMenu(menu) {
      if (!menu.open || closingMenus.has(menu)) return
      const picker = menu.querySelector('.vq-picker')
      const exit = moveMenu(menu, picker, true)
      if (!exit) {
        menu.open = false
        return
      }
      closingMenus.set(menu, exit)
      picker.inert = true
      exit.onfinish = exit.oncancel = () => {
        menu.open = false
        cancelMenuExit(menu)
      }
    }

    function cancelMenuExit(menu) {
      const exit = closingMenus.get(menu)
      if (!exit) return
      closingMenus.delete(menu)
      exit.onfinish = exit.oncancel = null
      exit.cancel()
      menu.querySelector('.vq-picker').inert = false
    }

    // Let details handle native opening. Delay its close just long enough to
    // animate the picker and allow a second click to reverse the dismissal.
    function toggleSummary(event) {
      const menu = event.currentTarget.parentElement
      if (!menu.open) return
      event.preventDefault()
      if (closingMenus.has(menu)) {
        cancelMenuExit(menu)
        positionMenu(menu)
        if (menu.open) moveMenu(menu, menu.querySelector('.vq-picker'), false)
      } else closeMenu(menu)
    }

    function closeOutside(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) closeMenu(event.currentTarget)
    }

    // Use the visible host pane, which can end well above the window edge.
    function positionMenu(menu) {
      const picker = menu.querySelector('.vq-picker')
      const pane = menu.closest('.vq-page').getBoundingClientRect()
      const anchor = menu.getBoundingClientRect()
      const top = Math.max(0, pane.top)
      const bottom = Math.min(pane.bottom, window.innerHeight)
      if (anchor.top >= bottom || anchor.bottom <= top) {
        menu.open = false
        return
      }
      const below = bottom - anchor.bottom - 6
      const above = anchor.top - top - 6
      const height = picker.scrollHeight + picker.offsetHeight - picker.clientHeight
      const up = below < height && above > below
      menu.toggleAttribute('data-above', up)
      picker.style.maxHeight = Math.max(0, Math.floor(up ? above : below)) + 'px'
    }

    function onMenuToggle({ target, currentTarget }) {
      if (target !== currentTarget || !target.open || closingMenus.has(target)) return
      positionMenu(target)
      if (!target.open) return
      const picker = target.querySelector('.vq-picker')
      picker.scrollTop = 0
      moveMenu(target, picker, false)
    }

    // A closed details element hides its buttons. Return focus to its visible summary.
    function actionSource(event) {
      const button = event?.currentTarget
      const menu = button?.closest?.('.vq-row-menu')
      if (!menu) return button
      closeMenu(menu)
      return menu.querySelector('summary')
    }

    function menuAction(action) {
      return event => {
        actionSource(event)?.focus({ preventScroll: true })
        action()
      }
    }

    function closeOptions(event) {
      const menu = event.currentTarget
      if (!menu.open || closingMenus.has(menu)) return
      onEscape(event, () => {
        menu.querySelector('summary')?.focus({ preventScroll: true })
        closeMenu(menu)
      })
    }

    function Appearance({ t, palette, theme, currency, choosePalette, toggleTheme, toggleCurrency,
      motionLevel, chooseMotion, alerts, setAlert, denied }) {
      return h('details', { className: 'vq-appearance', onToggle: onMenuToggle, onBlur: closeOutside, onKeyDown: closeOptions },
        h('summary', { title: t.appearance, 'aria-label': t.appearance + ' · ' + t.colors[palette], onClick: toggleSummary },
          h('span', { className: 'vq-swatch' }), t.colors[palette], h(IconChevron, { size: 14 })),
        // Keep focus inside while a label click is passed on to its switch.
        h('div', { className: 'vq-picker', tabIndex: -1 },
          h('div', { className: 'vq-palettes', role: 'group', 'aria-label': t.palette },
            PALETTES.map(value => h('button', {
              key: value, type: 'button', className: 'vq-palette', 'data-palette': value,
              'aria-pressed': palette === value, onClick: () => choosePalette(value),
            }, h('span', { 'aria-hidden': 'true' }), t.colors[value]))),
          h(Button, { variant: 'ghost', onClick: toggleTheme, 'aria-label': theme === 'dark' ? t.toLight : t.toDark },
            h('span', { className: 'vq-menu-symbol', 'aria-hidden': 'true' }, h(theme === 'dark' ? IconSun : IconMoon)),
            h('span', null, theme === 'dark' ? t.toLight : t.toDark)),
          h(Button, { variant: 'ghost', onClick: toggleCurrency, 'aria-label': currency === 'cny' ? t.toUSD : t.toCNY },
            h('span', { className: 'vq-menu-symbol', 'aria-hidden': 'true' }, currency === 'cny' ? '¥' : '$'),
            h('span', null, currency === 'cny' ? t.toUSD : t.toCNY)),
          h('div', { className: 'vq-motion-options' },
            h('span', null, t.motion),
            h('div', { role: 'group', 'aria-label': t.motion }, Object.entries(t.motions).map(([value, label]) =>
              h('button', { key: value, type: 'button', 'aria-pressed': motionLevel === value,
                onClick: () => chooseMotion(value) }, label))),
            h('small', { className: 'vq-system-motion' }, t.motionSystem)),
          h('details', { className: 'vq-alert-settings' },
            h('summary', null, h('span', { className: 'vq-menu-symbol' }, h(IconBell, { size: 16 })), t.alerts, h(IconChevron, { size: 14 })),
            Object.entries({ ...t.alertTypes, desktop: t.desktop }).map(([key, label]) =>
              h('label', { key, className: 'vq-alert-option' }, label,
                h('input', { type: 'checkbox', role: 'switch', 'aria-label': label, checked: alerts[key],
                  onChange: event => setAlert(key, event.target.checked) }))),
            h('small', { role: denied ? 'alert' : undefined }, denied ? t.desktopBlocked : t.desktopHelp))))
    }


    // Long paths and model routes get their own column, independent of the short settings.
    function SessionFacts({ meta }) {
      const context = [], settings = []
      for (const entry of meta) {
        const group = ['effort', 'permission', 'session'].includes(entry.key) ? settings : context
        group.push(entry)
      }
      return h('div', { className: 'vq-session-facts' }, [context, settings].map((group, index) =>
        group.length ? h('dl', { key: index }, group.map(({ key, k, v }) =>
          h('div', { key }, h('dt', null, k), h('dd', null, v)))) : null))
    }

    function TaskRow(props) {
      const { t, item, nowLocal, currency, activity } = props
      // History selection locks individual actions, but still allows Escape
      // to close a diagnostic or detail without dropping the selection.
      const actionsDisabled = props.busy || props.stale || Boolean(props.selection)
      const status = item?.status ?? 'active'
      const delivery = item?.delivery ?? null
      const receipt = item?.receipt ?? null
      const sessionId = openableSession(item)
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
      const fold = useFold(expanded && !props.inspector)
      const visible = expanded || fold.content
      const confirming = props.confirming
      const paused = status === 'paused'
      const ended = status === 'ended'
      const session = visible && ended && !reviewing && !props.inspector
      const content = visible ? splitFiles(item.prompt ?? '—') : null
      // Unfold a shortened first line in place. Keep distinct titles, long prompts and files.
      const unfold = session && content.prompt.length <= 96 && !/[\r\n]/.test(content.prompt)
        && /(?:…|\.\.\.)$/.test(title) && content.prompt.startsWith(title.replace(/(?:…|\.\.\.)$/, ''))
      const heading = unfold ? content.prompt : title
      const duplicate = item.prompt?.trim() ? {
        icon: IconDuplicate, disabled: actionsDisabled, onClick: props.onDuplicate,
      } : null

      let when = ''
      if (ended) when = delivery?.deliveredAtLocal ? slotText(t, delivery.deliveredAtLocal, nowLocal) : t.neverDelivered
      else if (paused && !item.verifyBeforeResume) when = t.pausedNote
      else when = slotText(t, item?.scheduledAtLocal, nowLocal)

      let cost = ''
      if (ended) {
        const actual = hostNumber(receipt?.costUsd)
        cost = receipt?.sharedCost ? t.sharedCost : actual === null ? '' : money(actual, currency)
      } else if (!reviewing && !paused && typeof props.estimatePerTask === 'number' && Number.isFinite(props.estimatePerTask)) {
        cost = estimatedMoney(props.estimatePerTask, currency)
      }

      const meta = []
      if (visible) {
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
        const onTime = session && item.scheduledAtLocal && item.scheduledAtLocal === delivery?.deliveredAtLocal
        if (item?.scheduledAtLocal && !onTime) meta.push({ key: 'scheduled', icon: IconClock, k: t.scheduledLabel, v: slotText(t, item.scheduledAtLocal, nowLocal), mono: true })
        if (ended) {
          const state = activity?.reason === 'syncing' ? 'pending' : receipt?.state
          if (state && (!session || state !== activity?.kind)) meta.push({ key: 'receipt', icon: IconTiers, k: t.colStatus, v: t.receipt[state] ?? t.receipt.unknown })
          if (session || delivery?.deliveredAtLocal) meta.push({ key: 'delivered', icon: IconClock, k: onTime ? t.onTimeLabel : t.deliveredLabel, v: when, mono: true })
          const targetId = sessionFor(item)
          if (targetId) meta.push({ key: 'session', icon: IconExternal, k: t.sessionLabel, v: shortSessionId(targetId), mono: true })
        }
        if (item.followup && !ended) meta.push({
          key: 'session', icon: IconExternal, k: t.followupTarget, v: shortSessionId(item.sessionId), mono: true,
        })
        if (cost && !session) meta.push({ key: 'cost', icon: IconBars, k: ended ? t.costLabel : t.estimateLabel, v: cost, mono: true, compact: !ended })
      }

      const flip = paused ? props.onResume : props.onPause
      const actions = [
        canFlip ? h(LinkButton, {
          key: 'flip', disabled: props.flipLocked,
          icon: props.flipping ? IconRefresh : paused ? IconPlay : IconPause,
          className: paused ? 'vq-resume' : 'vq-pause',
          'aria-busy': props.flipping, 'aria-label': props.flipping ? t.working : paused ? t.resume : t.pause,
          onClick: reviewing && !props.inspector ? menuAction(flip) : flip,
        }, props.flipping ? t.working : paused ? t.resume : t.pause) : null,
        h(LinkButton, {
          key: 'cancel', tone: 'danger', icon: IconTrash,
          'aria-label': ended ? t.del : t.remove, 'aria-expanded': confirming,
          onClick: confirming ? props.onAskCancelBack : props.onAskCancel, disabled: actionsDisabled,
        }, ended ? t.del : t.remove),
      ]

      const confirm = confirming ? h(ConfirmAction, {
          t, busy: actionsDisabled, question: ended ? t.deleteQuestion(title) : t.removeQuestion(title),
          label: ended ? t.confirmDelete : t.confirmRemove,
          onCancel: props.onAskCancelBack, onConfirm: props.onConfirmCancel,
        }) : null
      const detail = visible
          ? h('div', { className: 'vq-detail' },
            !session || content.prompt !== heading ? h('p', { className: 'vq-detail-prompt' }, content.prompt) : null,
            content.files.length ? h(FileList, { t, files: content.files }) : null,
            session ? h(SessionFacts, { meta }) : meta.length > 0
              ? h('div', { className: 'vq-meta-grid' }, meta.map(entry => h('div', { key: entry.key, className: entry.compact ? 'vq-meta-item vq-compact-cost' : 'vq-meta-item' },
                h('span', { className: 'vq-k' }, entry.icon ? h(entry.icon, { size: 14 }) : null, entry.k),
                h('span', { className: `vq-v${entry.mono ? ' vq-mono' : ''}` }, entry.v))))
              : null,
            overlap ? h(WorkspaceNotice, { t, group: props.workspaceGroup, ownId: item.id, labelOf: props.labelOf }) : null,
            activity?.reason && !(props.inspector && reviewing) ? h('p', {
              className: 'vq-receipt-note', 'data-review': activity.kind === 'review',
            }, h(IconInfo, { size: 14 }), activity.kind === 'held'
              ? props.holdReason + ' ' + t.receiptNote.held : t.receiptNote[activity.reason]) : null,
            !props.inspector && !canRequeue && ['verify', 'missing'].includes(activity?.reason)
              ? h('p', { className: 'vq-receipt-note' }, t.checkAtHost) : null,
            h('div', { className: 'vq-detail-actions' },
              duplicate ? h(Button, { ...duplicate, variant: 'ghost' }, t.copyTask) : null,
              followupTarget(item) ? h(Button, {
                variant: 'ghost', icon: IconPlus, disabled: actionsDisabled, onClick: props.onFollowup,
              }, t.followup) : null,
              sessionId && !session && !(props.inspector && reviewing)
                ? h(Button, { variant: 'ghost', icon: IconExternal, onClick: () => props.onOpenSession(sessionId) }, t.openSession)
                : null,
              canAdvance
                ? h(Button, {
                  variant: 'ghost', icon: IconPlay, disabled: actionsDisabled,
                  'aria-expanded': Boolean(advancing),
                  onClick: advancing ? props.onDismiss : event => props.onTiming(event, 'advance'),
                }, t.advance) : null,
              canRequeue && !props.inspector
                ? h(Button, {
                  variant: 'ghost', icon: IconRepair, disabled: actionsDisabled,
                  'aria-expanded': Boolean(requeuing),
                  onClick: requeuing ? props.onDismiss : event => props.onTiming(event, 'requeue'),
                }, t.requeue) : null,
              editable
                ? h(Button, { variant: 'ghost', icon: IconEdit, disabled: actionsDisabled, onClick: props.onEditText }, t.editText)
                : null,
              editable && !item.followup
                ? h(Button, { variant: 'ghost', icon: IconSliders, className: 'vq-retask-toggle',
                  disabled: props.pendingChoices || actionsDisabled, 'aria-expanded': props.retaskOpen ? 'true' : 'false', onClick: props.onRetask }, t.retask)
                : null,
              props.inspector ? null : h(Button, {
                icon: session ? IconChevron : IconInfo, variant: 'ghost', 'aria-expanded': props.showDiagnostic,
                onClick: props.showDiagnostic ? props.onDismiss : props.onDiagnostic,
              }, t.diagnostic)),
            !props.inspector && props.showDiagnostic ? h(DiagnosticPanel, {
              t, text: diagnosticText(item, activity, props.info, props.failure),
            }) : null,
            advancing && !plan ? h('p', { className: 'vq-receipt-note', role: 'status' }, t.advanceChecking) : null,
            (!props.inspector && requeuing) || plan ? h(ConfirmAction, {
              t, busy: actionsDisabled,
              question: plan ? advanceQuestion(t, plan, nowLocal, currency) : t.requeueQuestion,
              label: plan ? t.advanceAccept : t.requeueAccept, icon: plan ? IconPlay : IconRepair,
              onCancel: props.onDismiss, onConfirm: props.onConfirmTiming,
            }) : null,
            editable && props.retaskOpen
              ? h('div', { className: 'vq-retask', ref: revealSection, 'aria-busy': props.savingIdentity },
                h(IdentityFields, {
                  t, model: props.draftModel, permission: props.draftPermission,
                  hostModel: props.hostModel, hostEffort: props.hostEffort, busy: actionsDisabled,
                  effort: props.draftEffort, onEffort: props.onDraftEffort,
                  modelOptions: props.modelOptions, permissionOptions: props.permissionOptions,
                  onModel: props.onDraftModel, onPermission: props.onDraftPermission,
                }),
                h('div', { className: 'vq-editor-actions' },
                  h(FieldHint, null, t.retaskHint),
                  h(Button, { variant: 'ghost', disabled: props.savingIdentity, onClick: props.onCancelRetask }, t.retaskCancel),
                  h(Button, { variant: 'primary', icon: props.savingIdentity ? IconRefresh : IconTick, spin: props.savingIdentity,
                    disabled: actionsDisabled, onClick: props.onSaveRetask }, props.savingIdentity ? t.savingTask : t.retaskSave)))
              : null)
          : null

      if (props.inspector) return h(Inspector, { row: props, detail, title, actions, canRequeue, requeuing, confirm })
      const folder = overlap ? h('span', { className: 'vq-overlap-icon', title: t.overlapTag }, h(IconFolder, { size: 14 })) : null
      const taskId = h('span', { className: 'vq-tid' }, shortTaskId(item?.id) || '—')
      const showWorkspace = !session && workspace
      const primary = reviewing
        ? h(LinkButton, { className: 'vq-review-link', onClick: () => props.onInspect(item.id) }, t.seeReason)
        : actions[0] || (sessionId ? h(LinkButton, { icon: session ? IconExternal : null, onClick: () => props.onOpenSession(sessionId) }, t.openSession)
          : h(LinkButton, { onClick: props.onToggle }, expanded ? t.detailHide : t.detail))

      return h('div', {
        className: `vq-trow${visible ? ' is-open' : ''}`,
        'data-kind': activity?.kind || status,
        'data-session-detail': session || undefined,
        'data-id': item?.id ?? '', 'data-review': reviewing,
        'data-selecting': props.selection ? true : undefined,
        onKeyDown: event => dismissSection(event, props, expanded ? () => {
          event.currentTarget?.querySelector?.('.vq-task')?.focus({ preventScroll: true })
          props.onToggle()
        } : undefined),
      },
        props.selection ? h('label', { className: 'vq-select-record' },
          h('input', { type: 'checkbox', disabled: props.selection.disabled,
            'aria-label': t.bulkSelect(title), checked: props.selection.checked, onChange: props.selection.toggle })) : null,
        h('button', {
          type: 'button', className: 'vq-task', 'aria-expanded': expanded,
          'aria-label': (expanded ? t.detailHide : t.detail) + ' · ' + heading + (overlap ? ' · ' + t.overlapTag : ''),
          'aria-description': props.matchSource || undefined,
          title: heading, onClick: props.onToggle,
        }, h(IconChevron, { className: 'vq-chev' }),
        h('span', { className: 'vq-name-stack' },
          h('span', { className: 'vq-tname' }, highlightTitle(heading, props.terms)),
          showWorkspace ? h('span', { className: 'vq-task-context' },
            folder, h('small', { title: workspace }, workspace), taskId) : null,
          matchSource(props.matchSource)),
        showWorkspace ? null : folder, showWorkspace ? null : taskId),
        session ? null : h('div', { className: 'vq-cell vq-mono vq-k-time' }, reviewing && paused && item.scheduledAtLocal
          ? t.original + ' ' + compactTime(t, item.scheduledAtLocal, nowLocal) : when),
        h('div', { className: 'vq-cell vq-k-status' }, h(StatusTag, { t, status, activity: activity?.kind, reason: activity?.reason })),
        h('div', { className: 'vq-cell vq-mono vq-right vq-k-cost', title: session ? t.costLabel : undefined }, cost || '—'),
        h('div', { className: 'vq-row-actions' }, primary,
          h('details', { className: 'vq-row-menu', onToggle: onMenuToggle, onBlur: closeOutside, onKeyDown: closeOptions },
            h('summary', { 'aria-label': t.more + ' · ' + title, title: t.more, onClick: toggleSummary }, '•••'),
            h('div', { className: 'vq-picker' },
              h(LinkButton, { onClick: menuAction(props.onToggle) }, expanded ? t.detailHide : t.detail),
              duplicate ? h(LinkButton, duplicate, t.copyTask) : null,
              followupTarget(item) ? h(LinkButton, {
                icon: IconPlus, disabled: actionsDisabled, onClick: props.onFollowup,
              }, t.followup) : null,
              reviewing ? actions[0] : null, actions[1]))),
        confirm,
        visible ? fold.wrap(detail) : null,
        activity?.kind === 'running' ? h('span', { className: 'vq-sweep', 'aria-hidden': true }) : null,
      )
    }

    function onEscape(event, cancel) {
      if (event.key !== 'Escape' || isComposing(event) || event.defaultPrevented) return
      // The native picker owns its first Escape, including events from customized options.
      if (event.target?.closest?.('option, optgroup') ||
          (typeof CSS !== 'undefined' && CSS.supports?.('selector(select:open)') &&
            event.currentTarget?.querySelector?.('select:open'))) return
      event.stopPropagation?.()
      cancel()
    }

    function ConfirmAction({ t, question, label, icon, busy, onCancel, onConfirm }) {
      const message = Array.isArray(question) ? question.join(' ') : question
      const confirm = useRef(null)
      useLayoutEffect(() => {
        const node = confirm.current
        if (!node) return
        const mode = motionMode(node.closest('.vq-page'))
        if (mode === 'off') return
        const animation = playMotion(node, 'confirm', mode === 'simple'
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ opacity: 0, height: '0px', paddingBlock: '0px', overflow: 'clip' },
            { opacity: 1, height: node.offsetHeight + 'px', overflow: 'clip' }], mode === 'simple' ? 80 : 200)
        return () => animation.cancel()
      }, [])
      return h('div', {
        ref: confirm, className: 'vq-editor vq-confirm' + (icon ? ' vq-timing' : ''), role: 'group', 'aria-label': message,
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

    // Lightweight silhouettes use the same five local swatches as the header.
    function EmptyLandscape() {
      const fill = (d, tone, opacity = 1) => h('path', { d, fill: 'var(--vq-' + tone + ')', opacity })
      const line = (d, tone, width = 1.5) => h('path', {
        d, fill: 'none', stroke: 'var(--vq-' + tone + ')', strokeLinecap: 'round', strokeWidth: width,
      })
      return h('svg', { className: 'vq-empty-art', viewBox: '0 0 172 78', 'aria-hidden': true, focusable: 'false' },
        h('g', { className: 'vq-mini-island' },
          fill('M129 10a13 13 0 1 0 14 17 14 14 0 0 1-14-17', 'e'),
          fill('M9 57Q34 37 66 51T113 47Q143 38 164 57Z', 'b', .18),
          fill('M14 57Q45 42 79 57Z', 'c', .92),
          line('M49 53Q51 37 41 24M56 52Q56 42 64 36', 'c', 2.5),
          fill('M42 24Q33 12 22 26Q32 21 42 24Q27 24 30 39Q35 29 42 24Q53 24 57 32Q56 21 42 24Q48 16 57 14Q44 11 42 24Q41 11 31 10Q37 15 42 24M64 36Q61 27 53 31L64 36Q67 27 75 30L64 36Q76 33 75 46Q70 38 64 36Q58 33 54 40Z', 'c'),
          fill('M89 56H119L113 60H95Z M103 29V52H91Z', 'a'),
          fill('M106 35V52H119Z', 'b'),
          line('M8 57h78m36 0h42M23 62h36m10 0h10m21 2h31M46 68h23m47-1h9', 'b')),
        h('g', { className: 'vq-mini-aurora' },
          fill('M17 40Q27 3 69 26T121 12Q112 56 68 34T17 40', 'a', .45),
          fill('M41 14Q59 41 100 21T157 27Q136 15 102 31T41 14', 'c', .55),
          line('M18 40Q33 19 69 34T118 20', 'a'),
          fill('M9 60L41 36 57 46 81 23 108 45 128 31 162 60Z', 'b', .72),
          fill('M57 46L81 23 102 40 88 35 84 41 76 34Z M108 45L128 31 146 46 130 38 125 42 124 38Z', 'a'),
          fill('M7 60Q48 42 80 56T164 60Q89 77 7 60', 'c', .8),
          fill('M23 58L29 42 35 58H23M33 58L40 35 47 58H33M117 63L124 41 131 63H117M130 61L135 47 140 61M142 60L148 41 154 60', 'b')),
        h('g', { className: 'vq-mini-sunset' },
          h('circle', { cx: 97, cy: 37, r: 29, fill: 'var(--vq-d)', opacity: .13 }),
          h('circle', { cx: 97, cy: 37, r: 19, fill: 'var(--vq-e)' }),
          line('M73 39h54m-72 5h29m23-10h31', 'd'),
          fill('M9 49Q33 22 82 47T165 43Q112 84 9 49', 'c', .75),
          fill('M11 50Q55 64 102 48T165 47Q112 85 11 50', 'a', .82),
          fill('M24 58Q54 45 95 59T158 51Q107 81 24 58', 'b'),
          line('M28 23q5-1 8 4 3-6 10-7M48 14q4 0 6 3 2-5 7-5', 'a')),
        line('M19 12v4m-2-2h4m120 23v4m-2-2h4m15-16v2m-1-1h2', 'e', 1.25))
    }

    function EmptyState(props) {
      const { t, kind } = props
      const body = {
        search: { title: t.noMatch, text: t.noMatchHint },
        archive: { title: t.archiveEmpty, text: t.archiveHint },
        archivedOnly: { title: t.allArchived, text: t.allArchivedHint },
        live: { title: t.emptyLiveTitle, text: t.emptyLiveBody, cta: t.emptyLiveCta },
        ended: { title: t.emptyEndedTitle, text: t.emptyEndedBody },
        all: { title: t.emptyAllTitle, text: t.emptyAllBody, cta: t.emptyAllCta },
      }[kind]
      return h('div', { className: 'vq-empty' },
        h(EmptyLandscape),
        h('h3', null, body.title),
        h('p', null, props.scopes?.length ? t.scopeHint : body.text),
        kind === 'search' ? h('div', { className: 'vq-scopes' },
          props.scopes?.map(({ scope, count, first }) =>
            h(Button, { key: scope, className: 'vq-scope-jump', 'data-scope': scope, variant: 'ghost',
              icon: scope === 'archive' ? IconArchive : IconLayers,
              onClick: () => props.onScope(scope, first) }, t.scopeMatches(scope, count))),
          h(Button, { variant: 'ghost', icon: IconClose, onClick: props.onClearSearch }, t.clearSearch)) : null,
        body.cta ? h(Button, { variant: 'primary', disabled: !props.onAdd, onClick: props.onAdd }, body.cta) : null)
    }

    // Never persist task contents, session ids or paths. A new delivery of the
    // same schedule must not inherit an earlier delivery's archive flag.
    const archiveKey = item => {
      const delivery = item.delivery ?? item.lastDelivery
      return JSON.stringify([item.id, delivery?.deliveredAt || delivery?.deliveredAtLocal])
    }
    const closedActivity = kind => ['done', 'completed', 'failed', 'notFound'].includes(kind)
    const historyStamp = (item, kind) => JSON.stringify([archiveKey(item), item.updatedAt, sessionFor(item), kind])
    const bulkRemovable = item => {
      const delivery = item.delivery ?? item.lastDelivery
      return Boolean(item.updatedAt && delivery?.targetSessionId && Number.isFinite(Date.parse(delivery.deliveredAt)))
    }

    function HistoryTools({ t, archived, busy, selected, eligible, selecting, onSelect, onAsk }) {
      // Reattach the ref on mode changes. The focused toggle can move by several lines.
      const toolbar = useCallback(node => {
        if (node?.contains(document.activeElement)) node.scrollIntoView({ block: 'nearest' })
      }, [selecting])
      const all = eligible.size > 0 && selected.length === eligible.size
      const removable = selected.every(bulkRemovable)
      return h('div', { className: 'vq-history-tools', ref: toolbar, role: 'group', 'aria-label': t.tabEnded },
        selecting ? h('strong', { role: 'status' }, t.bulkCount(selected.length)) : null,
        selecting ? h(LinkButton, { disabled: busy || !eligible.size, icon: IconTick,
          onClick: () => onSelect(all ? new Map() : eligible) }, all ? t.deselectAllHistory : t.selectAllHistory) : null,
        selecting ? h(LinkButton, { disabled: busy || !selected.length, icon: archived ? IconRestoreHistory : IconArchive,
          onClick: event => onAsk(event, archived ? 'restore' : 'archive') }, archived ? t.bulkRestore : t.bulkArchive) : null,
        selecting ? h(LinkButton, { disabled: busy || !selected.length || !removable, tone: 'danger', icon: IconTrash,
          onClick: event => onAsk(event, 'delete') }, t.bulkDelete) : null,
        selecting || !eligible.size ? h('small', null, removable ? t.bulkEligible : t.bulkNoVersion) : null,
        h(LinkButton, { icon: selecting ? IconClose : IconLayers, disabled: busy || (!selecting && !eligible.size),
          onClick: () => onSelect(selecting ? null : new Map()) }, selecting ? t.bulkFinish : t.bulkStart))
    }

    function navigateTabs(event) {
      if (event.defaultPrevented || isComposing(event) || event.ctrlKey || event.metaKey || event.altKey) return
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const tabs = Array.from(event.currentTarget.querySelectorAll('[role="tab"],button[data-filter]:enabled'))
      const current = tabs.indexOf(event.target)
      if (current < 0) return
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
      event.preventDefault()
      if (next === current) return
      tabs[next].focus()
      tabs[next].click()
    }

    // Timeline shortcuts and bulk confirmations disappear on navigation.
    // Keep the destination and first result above any status message.
    function focusListDestination(pane) {
      const head = pane?.querySelector('.vq-queue-head')
      if (!head) return
      const target = head.querySelector('.vq-state[aria-pressed="true"]') ?? head.querySelector('[aria-selected="true"]')
      const bounds = pane.getBoundingClientRect()
      const top = Math.max(0, bounds.top)
      const notice = pane.querySelector('.vq-toast[data-show="true"]')
      const bottom = Math.min(window.innerHeight, bounds.bottom, notice?.getBoundingClientRect().top ?? Infinity)
      const headTop = head.getBoundingClientRect().top
      const first = pane.querySelector('.vq-tbody .vq-trow') ?? pane.querySelector('.vq-queue-foot') ?? head
      const end = first.getBoundingClientRect().bottom
      if (headTop < top || end > bottom) {
        const bar = pane.querySelector('.vq-viewbar').getBoundingClientRect().top - 12
        pane.scrollTop += (end - bar <= bottom - top ? bar : headTop) - top
      }
      target?.focus({ preventScroll: true })
    }

    // The inspector frame survives a change of task. Keep transitions tied to
    // navigation, never to a refreshed task object, filter or clock update.
    function useQueueNavigation(view, inspectedId, detail) {
      const root = useRef(null)
      const previous = useRef({ view })
      const lastDetail = useRef(null)
      const [retained, retain] = useState(false)
      // Keep the last committed row in place while the inspector leaves. Its
      // controls must stop accepting focus as soon as selection is cleared.
      useLayoutEffect(() => {
        if (detail) lastDetail.current = detail
      }, [detail])
      useLayoutEffect(() => {
        const prior = previous.current
        previous.current = { view, inspectedId }
        const queue = root.current
        if (!queue) return
        const mode = motionMode(queue.closest('.vq-page'))
        const fade = (node, name) => playMotion(node, name,
          [{ opacity: 0 }, { opacity: 1 }], mode === 'simple' ? 80 : 120)
        if (view !== prior.view && mode !== 'off') {
          queue.querySelectorAll(':scope > .vq-viewbar ~ :not(.vq-inspector)').forEach(node => fade(node, 'view'))
        }
        const side = queue.querySelector('.vq-inspector')
        const hidden = { opacity: 0, translate: 'var(--vq-enter, 10px 0)' }
        const shown = { opacity: 1, translate: '0 0' }
        if (!inspectedId) {
          const release = () => {
            lastDetail.current = null
            retain(false)
          }
          if (!prior.inspectedId || !side || view !== 'timeline' || mode !== 'full') return release()
          side.inert = true
          const exit = playMotion(side, 'inspect-exit', [shown, hidden], 160, 0, { fill: 'both' })
          exit.onfinish = exit.oncancel = release
          return () => {
            exit.onfinish = exit.oncancel = null
            exit.cancel()
          }
        }
        retain(true)
        if (side.inert) {
          side.inert = false
          focusPanel(side.querySelector('.vq-inspect h2'))
        }
        if (mode === 'off') return
        if (prior.inspectedId || mode === 'simple') {
          fade(side.querySelector('.vq-inspect'), 'inspect-content')
          return
        }
        const entering = playMotion(side, 'inspect', [hidden, shown], 220)
        const reason = playMotion(side.querySelector('.vq-review-card'), 'reason', [
          { opacity: .4, translate: '0 3px' }, { opacity: 1, translate: '0 0' },
        ], 130, 90)
        return () => { entering?.cancel(); reason?.cancel() }
      }, [view, inspectedId])
      const closing = view === 'timeline' && !inspectedId && retained
      return { root, closing, content: closing ? lastDetail.current : detail }
    }

    // The order, case and repetition of words do not change the result set.
    function searchTerms(query) {
      return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].sort()
    }

    function highlightTitle(title, terms) {
      if (!terms.length) return title
      // Merge literal matches before rendering so overlapping terms and runs
      // of the same character produce a single mark. Never parse user HTML.
      const lower = title.toLowerCase()
      let hits
      for (const term of terms) {
        for (let i = lower.indexOf(term); i >= 0; i = lower.indexOf(term, i + 1)) {
          hits ??= new Uint8Array(lower.length)
          hits.fill(1, i, i + term.length)
        }
      }
      if (!hits) return title
      const parts = []
      // A character such as İ can expand when lowercased. Slice the original
      // title at its own character boundaries, including after such a match.
      let index = 0, start = 0, offset = 0, marked = false
      for (const char of title) {
        const width = lower.length === title.length ? char.length : char.toLowerCase().length
        const hit = Boolean(hits[offset] || hits[offset + width - 1])
        if (hit !== marked) {
          const text = title.slice(start, index)
          if (text) parts.push(marked ? h('mark', { key: start }, text) : text)
          start = index
          marked = hit
        }
        index += char.length
        offset += width
      }
      parts.push(marked ? h('mark', { key: start }, title.slice(start)) : title.slice(start))
      return parts
    }

    // Follow the actual display order (including the time-sorted timeline).
    // Never move focus out of an editor or activate a task on the user's behalf.
    function navigateTasks(event) {
      const { key, target, currentTarget } = event
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(key) || event.defaultPrevented || isComposing(event) ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const titles = '.vq-task:not(.vq-departures *),.vq-line-title'
      let next
      if (target.matches?.('.vq-find input')) {
        if (key === 'ArrowUp') return
        next = currentTarget.querySelector(titles)
      } else {
        if (key === 'Enter' || !target.matches?.(titles)) return
        const tasks = Array.from(currentTarget.querySelectorAll(titles))
        const index = tasks.indexOf(target)
        if (index < 0) return
        next = key === 'ArrowUp' && index === 0 ? currentTarget.querySelector('.vq-find input')
          : tasks[index + (key === 'ArrowDown' ? 1 : -1)]
      }
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      next.focus()
    }

    // Wall clocks can repeat or skip an hour. Use the actual instants for
    // elapsed time, and preserve the host's calendar dates on both sides.
    function scheduleChange(t, { from, fromLocal, to, toLocal }) {
      const stamp = local => local.slice(0, 10) + ' ' + clockText(parseLocal(local))
      const after = stamp(toLocal)
      if (from === null) return { after, label: t.firstSlot }
      const difference = Date.parse(to) - Date.parse(from)
      const earlier = difference < 0
      const parts = []
      let rest = Math.abs(difference)
      for (const [index, unit] of [DAY_MS, 3_600_000, 60_000, 1000].entries()) {
        const n = unit === 1000 ? rest / unit : Math.floor(rest / unit)
        if (n) parts.push(n + ' ' + t.shiftUnits[index])
        rest %= unit
      }
      return { before: stamp(fromLocal), after, earlier, label: t.shiftedBy(earlier, parts.join(' ')) }
    }

    function outcomeAdvice(t, kind, status, reason) {
      const advice = t.outcomeAdvice
      if (status === 'unknown') return kind === 'repair' ? advice.repair : advice.unknown
      if (reason === 'verify_delivery') return advice.delivery
      if (reason === 'budget_exceeded') return advice.budget
      if (reason === 'capacity_exceeded' || reason === 'no_valley_window') return advice.capacity
      if (status === 'failed') return advice.failed
      return kind === 'history' ? advice.history : advice.changed
    }

    // Retain only the latest report in this panel. Derive titles from the
    // local snapshot, never the prompt or error text returned by the host.
    function batchReport(t, kind, targets, labelOf, receipt, code) {
      const repair = kind === 'repair'
      const titles = new Map(targets.map(item => [item.id, labelOf(item.editTitle) || labelOf(item.title)]))
      const rows = []
      const counts = { all: 0, done: 0, skipped: 0, failed: 0, unknown: 0 }
      const add = (id, status, detail, reason, change) => {
        counts.all++
        counts[status]++
        rows.push({
          id, status, detail, change, title: id ? titles.get(id) || t.unnamedTask : t.outcomeTitle[kind],
          advice: status === 'done' ? '' : outcomeAdvice(t, kind, status, reason),
        })
      }
      if (!receipt) {
        // The host decides which tasks need rescheduling. Without a valid
        // receipt there is no trustworthy per-task list for that operation.
        const why = describeFailure(t, code, t.outcomeUnknown)
        if (repair) add(null, 'unknown', why)
        else for (const id of titles.keys()) add(id, 'unknown', why)
      } else {
        for (const { id, reason } of repair ? receipt.rejected : receipt.skipped) {
          const skipped = ['task_changed', 'history_changed', 'edit_conflict', 'schedule_conflict', 'capacity_exceeded',
            'verify_delivery', 'ended', 'not_found', 'not_queued', 'no_valley_window', 'budget_exceeded'].includes(reason)
          const uncertain = ['edit_unconfirmed', 'removal_unconfirmed', 'not_deleted'].includes(reason)
          const status = skipped ? 'skipped' : uncertain ? 'unknown' : 'failed'
          const detail = Object.hasOwn(t.reasons, reason) ? t.reasons[reason] : describeFailure(t, reason)
          add(id, status, detail, reason)
        }
        if (repair) {
          for (const move of receipt.moved) add(move.id, 'done', '', null, scheduleChange(t, move))
        } else {
          for (const id of receipt.deleted) add(id, 'done')
        }
      }
      if (!rows.length) return null
      const summary = []
      for (const [state, label] of Object.entries(t.outcomeState)) {
        const count = counts[state]
        if (count) summary.push(!receipt && repair ? label : label + ' ' + count)
      }
      if (repair && receipt?.keptCount) summary.push(t.outcomeKept(receipt.keptCount))
      return { kind, rows, counts, summary, attention: counts.done !== counts.all }
    }

    function ScheduleChange({ t, change }) {
      const { before, after, label, earlier } = change
      return h('div', { className: 'vq-reschedule' },
        before ? h('div', null, h('span', null, t.priorSlot), h('time', null, before)) : null,
        h('div', null, h('span', null, t.newSlot),
          h('span', { className: 'vq-slot-roll' },
            h('time', { 'data-before': before, 'data-earlier': earlier }, after))),
        h('b', null, label))
    }

    function rollSchedule(slot) {
      return playMotion(slot, 'reschedule', [
        { translate: slot.dataset.earlier === 'true' ? '0 -100%' : '0 100%' }, { translate: '0 0' },
      ], 240)
    }

    function SingleShift({ t, shift, title, onDismiss }) {
      const ref = useRef(null)
      useLayoutEffect(() => {
        const node = ref.current
        if (!node) return
        const mode = motionMode(node.closest('.vq-page'))
        if (mode === 'off') return
        const slot = node.querySelector('time[data-before]')
        const animation = mode === 'simple' || !slot
          ? playMotion(node, 'reschedule', [{ opacity: .25 }, { opacity: 1 }], 80) : rollSchedule(slot)
        return () => animation.cancel()
      }, [shift])
      return h('section', { className: 'vq-single-shift', ref, 'aria-label': t.resumeShift,
        onKeyDown: event => onEscape(event, onDismiss) },
        h('div', null, h('strong', null, t.resumeShift), h('bdi', { title }, title),
          h(LinkButton, { icon: IconClose, 'aria-label': t.dismissShift, title: t.dismissShift, onClick: onDismiss })),
        h(ScheduleChange, { t, change: scheduleChange(t, shift) }))
    }

    function BatchOutcome({ t, report, items, archive, states, onLocate, onDismiss }) {
      const [expanded, setExpanded] = useState(false)
      const [filter, setFilter] = useState('all')
      const fold = useFold(expanded, report, 200)
      const latest = fold.content && new Map(items.map(item => [item.id, item]))
      const heading = t.outcomeTitle[report.kind]
      const list = useRef(null)
      const positions = useRef(null)
      const choose = next => {
        if (filter === next || !report.counts[next]) return
        const node = list.current
        if (node) {
          positions.current = allowMotion(node.closest('.vq-page'))
            ? new Map(Array.from(node.children, row => [row, row.getBoundingClientRect().top])) : new Map()
        }
        setFilter(next)
      }
      useLayoutEffect(() => {
        const node = list.current
        const previous = positions.current
        positions.current = null
        if (!expanded || !node) return
        node.scrollTop = 0
        const mode = motionMode(node.closest('.vq-page'))
        if (mode === 'off') return
        const animations = []
        const viewport = node.getBoundingClientRect()
        const fade = [{ opacity: 0 }, { opacity: 1 }]
        if (mode === 'simple') {
          animations.push(playMotion(node, previous ? 'filter' : 'reschedule', fade, 80))
        } else {
          for (const row of node.children) {
            const top = row.getBoundingClientRect().top
            if (top >= viewport.bottom) break
            if (previous) {
              const offset = (previous.get(row) ?? top + 6) - top
              const dy = Math.max(-48, Math.min(offset, 48))
              animations.push(playMotion(row, 'filter', [
                { opacity: .15, translate: '0 ' + dy + 'px' }, { opacity: 1, translate: '0 0' },
              ], 180))
            }
            const slot = row.querySelector('time[data-before]')
            if (slot && (!previous || filter === 'done')) {
              animations.push(rollSchedule(slot))
            }
          }
        }
        return () => animations.forEach(animation => animation.cancel())
      }, [expanded, filter])
      return h('section', { className: 'vq-outcome', 'aria-label': heading, 'data-attention': report.attention,
        onKeyDown: event => { if (expanded) onEscape(event, () => setExpanded(false)) } },
        h('div', { className: 'vq-outcome-bar' },
          h('button', { className: 'vq-outcome-toggle', type: 'button', 'aria-expanded': expanded,
            'aria-controls': fold.content ? 'vq-outcome-details' : undefined, onClick: () => setExpanded(!expanded) },
            h(report.attention ? IconInfo : IconTick, { size: 16 }),
            h('strong', null, heading),
            h('span', null, report.summary.map((text, index) => [index ? ' · ' : '', h('bdi', { key: text }, text)])),
            h(IconChevron, { size: 15 })),
          h(LinkButton, { className: 'vq-outcome-close', icon: IconClose, 'aria-label': t.dismissOutcome,
            title: t.dismissOutcome, onClick: onDismiss })),
        fold.wrap(fold.content && h('div', { id: 'vq-outcome-details' },
          report.rows[0].id ? h('div', { className: 'vq-outcome-filters', role: 'group',
            'aria-label': t.outcomeFilters, onKeyDown: navigateTabs },
            Object.entries(report.counts).map(([key, count]) => h('button', {
              key, type: 'button', 'data-filter': key, 'aria-pressed': String(filter === key),
              'aria-controls': 'vq-outcome-list', disabled: !count, onClick: () => choose(key),
            }, key === 'all' ? t.tabAll : t.outcomeState[key], h('span', null, String(count))))) : null,
          h('ul', { className: 'vq-outcome-list', id: 'vq-outcome-list', ref: list,
            'aria-label': heading + ' · ' + (filter === 'all' ? t.tabAll : t.outcomeState[filter]), tabIndex: 0 },
          fold.content.rows.filter(row => filter === 'all' || row.status === filter).map(({ id, title, status, detail, change, advice }) => {
            const task = latest.get(id)
            const locate = task && (status !== 'done' || report.kind === 'repair')
            const archived = locate && closedActivity(states.get(id)?.kind) && archive.has(archiveKey(task))
            return h('li', { key: id || 'unknown', 'data-status': status },
              h('span', { className: 'vq-outcome-state' }, t.outcomeState[status]),
              h('div', { className: 'vq-outcome-info' },
                h('strong', { title }, title), id ? h('span', null, shortTaskId(id)) : null,
                detail ? h('small', null, detail) : null,
                advice ? h('small', { className: 'vq-outcome-advice' }, advice) : null,
                change ? h(ScheduleChange, { t, change }) : null),
              locate ? h(LinkButton, { className: 'vq-locate', icon: IconFindTask, title: t.locateTask,
                'aria-label': t.locateTask + ' · ' + title, onClick: () => {
                  onLocate(archived ? 'archive' : task.status === 'ended' ? 'ended' : 'live', id, status !== 'done')
                } }, t.locateTask) : null)
          })))))
    }

    function QueueTable(props) {
      const { t, tab, endedOpen, live, query } = props
      const states = new Map()
      const totals = { review: 0, running: 0, held: 0, waiting: 0, pending: 0, failed: 0, completed: 0, done: 0, notFound: 0 }
      const archived = []
      const items = props.items.filter(item => {
        const state = taskActivity(item, props.pendingCosts, props.hostNow)
        if (!state) return true
        states.set(item.id, state)
        // An archived session that starts running or needs attention must
        // surface in the active views again. Keep the full ledger untouched.
        if (closedActivity(state.kind) && props.archive.has(archiveKey(item))) {
          archived.push(item)
          return false
        }
        if (state.kind !== 'loading') totals[state.kind]++
        return true
      })
      const ended = items.filter(item => item.status === 'ended')
      const counts = { all: items.length, live: live.length, ended: ended.length, archived: archived.length }
      const clearCount = live.filter(canClear).length
      const terms = searchTerms(query)
      const searching = terms.length > 0
      const models = searching && new Map(props.modelOptions.filter(model => model?.value).map(model => [model.value, model]))
      const sources = new Map()
      const matches = item => {
        if (!searching) return true
        if (sources.has(item)) return sources.get(item) !== false
        const model = models.get(item.model)
        const title = titleFor(item, props.labelOf).toLowerCase()
        const other = terms.filter(term => !title.includes(term))
        const labels = new Set()
        if (other.length) {
          // A label explains a hidden hit without revealing prompt or path text.
          const fields = [
            ['id', item.id], ['id', shortTaskId(item.id)], ['workspace', item.workspaceTitle],
            ['path', item.cwd], ['model', item.model], ['model', modelText(t, item.model)],
            ['model', model?.name], ['model', model?.providerName], ['prompt', item.prompt],
          ].filter(([, value]) => typeof value === 'string' && value).map(([key, value]) => [key, value.toLowerCase()])
          for (const term of other) {
            const field = fields.find(([, value]) => value.includes(term))
            if (!field) {
              sources.set(item, false)
              return false
            }
            labels.add(t.matchSource[field[0]])
          }
        }
        sources.set(item, labels.size ? t.matchIn([...labels]) : '')
        return true
      }
      // Group by the displayed activity after the delivery grace period.
      // Keep the original receipt for status filters, details and costs.
      const endedGroup = []
      const visible = live.filter(matches)
      for (const item of ended) {
        const kind = states.get(item.id)?.kind
        if (!searching && closedActivity(kind)) endedGroup.push(item)
        else if (matches(item)) visible.push(item)
      }
      visible.sort((a, b) => Number(states.get(b.id)?.kind === 'review') - Number(states.get(a.id)?.kind === 'review'))
      const inArchive = tab === 'archive'
      const filters = inArchive ? [] : Object.entries(totals).filter(([, n]) => n > 0)
      const filter = totals[props.activityFilter] ? props.activityFilter : ''
      const shown = filter ? items.filter(item => states.get(item.id)?.kind === filter && matches(item))
        : inArchive ? archived.filter(matches) : tab === 'ended' ? ended.filter(matches) : tab === 'live' ? live.filter(matches) : visible
      const emptyKind = searching ? 'search' : inArchive ? 'archive' : tab === 'live' ? 'live'
        : archived.length ? 'archivedOnly' : tab === 'ended' ? 'ended' : 'all'
      const showEmpty = !shown.length && (tab !== 'all' || filter || !endedGroup.length)
      // Only look outside the selected scope when it has no results. The
      // ordinary timeline never reveals the contents of an archived item.
      const scopes = []
      if (searching && !(props.view === 'timeline' ? visible : shown).length) {
        if (visible.length) scopes.push({ scope: 'all', count: visible.length, first: visible[0].id })
        if (!inArchive) {
          const hidden = archived.filter(matches)
          if (hidden.length) scopes.push({ scope: 'archive', count: hidden.length, first: hidden[0].id })
        }
      }
      const tabs = [
        { key: 'all', label: t.tabAll, count: counts.all },
        { key: 'live', label: t.tabLive, count: counts.live },
        { key: 'ended', label: t.tabEnded, count: counts.ended },
      ]
      if (archived.length || inArchive) tabs.push({ key: 'archive', label: t.archivedTab, count: archived.length })
      const historical = props.view === 'list' && (tab === 'ended' || inArchive)
      const picking = historical && props.selection !== null
      const manage = canManageQueue(props.view, tab, query, props.activityFilter)
      const eligible = new Map()
      if (historical) for (const item of shown) {
        const kind = states.get(item.id)?.kind
        if (item.status === 'ended' && !item.executionActive && closedActivity(kind)) {
          eligible.set(item.id, historyStamp(item, kind))
        }
      }
      const checked = item => picking && eligible.has(item.id) && eligible.get(item.id) === props.selection.get(item.id)
      const selection = picking ? shown.filter(checked) : []
      const locked = props.busy || props.stale || props.pendingCosts
      const operation = picking && props.historyAction
      const confirmed = operation && operation !== 'changed' && selection.length > 0 && selection.length === props.selection.size
      const deleting = operation === 'delete'
      const restoring = operation === 'restore'

      const rowFor = (item, inspector = false) => h(TaskRow, {
        inspector, terms, matchSource: sources.get(item), fromList: props.fromList, onInspect: props.onInspect,
        selection: picking ? {
          checked: checked(item), disabled: locked || !eligible.has(item.id),
          toggle: () => {
            const next = new Map(selection.map(entry => [entry.id, eligible.get(entry.id)]))
            if (checked(item)) next.delete(item.id)
            else next.set(item.id, eligible.get(item.id))
            props.onSelectHistory(next)
          },
        } : null,
        key: item.id,
        t,
        item,
        nowLocal: props.nowLocal,
        labelOf: props.labelOf,
        estimatePerTask: props.estimatePerTask,
        currency: props.currency,
        activity: states.get(item.id),
        holdReason: item.dispatchHeld ? dispatchReason(t, props.dispatchSettings.dispatch) : null,
        workspaceGroup: props.folderGroups.byId.get(item.id),
        pendingChoices: props.pendingChoices,
        expanded: props.expandedId === item.id,
        confirming: Boolean(props.confirmingId) && props.confirmingId === item.id,
        retaskOpen: props.retaskId === item.id,
        savingIdentity: props.savingIdentity, flipping: props.flippingId === item.id,
        stale: props.stale,
        onFollowup: event => props.onFollowup(event, item),
        onDuplicate: event => props.onDuplicate(event, item),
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
        flipLocked: props.flipLocked || picking,
        busy: props.busy,
        onAskCancel: event => props.onAskCancel(item, event),
        onAskCancelBack: props.onAskCancelBack,
        onConfirmCancel: () => props.onCancel(item.id),
        onOpenSession: props.onOpenSession,
        onEditText: event => props.onEditText(item, event),
        onRetask: event => props.onRetask(item.id, event),
        onDraftModel: props.onDraftModel,
        onDraftPermission: props.onDraftPermission,
        onSaveRetask: () => props.onSaveRetask(item.id),
        onCancelRetask: props.onCancelRetask,
      })

      const selected = props.view === 'timeline' && visible.find(item => item.id === props.expandedId)
      const navigation = useQueueNavigation(props.view, selected?.id, selected ? rowFor(selected, true) : null)
      const onClearSearch = () => {
        navigation.root.current?.querySelector('.vq-find input')?.focus()
        props.onQuery('')
      }
      const viewBar = h(ViewBar, { t, view: props.view, counts, review: totals.review, settings: props.dispatchSettings,
        query, onQuery: props.onQuery, onClearSearch, matches: props.view === 'timeline' ? visible.length : shown.length,
        onView: props.onView, onList: props.onList })
      const section = { ref: navigation.root, onKeyDown: navigateTasks }
      if (props.view === 'timeline') {
        return h('section', { ...section, className: 'vq-layout', 'data-inspecting': Boolean(navigation.content) },
          viewBar,
          h(Timeline, { ...props, items, visible, states, terms, sources, scopes, hasArchive: archived.length > 0, onClearSearch }),
          navigation.content ? h('aside', {
            className: 'vq-inspector', id: 'vq-inspector', 'aria-hidden': navigation.closing || undefined,
          }, navigation.content) : null)
      }

      return h('section', { ...section, className: 'vq-card vq-queue', 'aria-labelledby': 'vq-queue-title' },
        viewBar,
        props.outcome ? h(BatchOutcome, { key: props.outcome.serial, report: props.outcome, t, items: props.items,
          archive: props.archive, states, onLocate: props.onLocate, onDismiss: () => {
            navigation.root.current?.querySelector('.vq-tab[aria-selected="true"]')?.focus({ preventScroll: true })
            props.onDismissOutcome()
          } }) : null,
        h('div', { className: 'vq-queue-head' },
          h('h2', { id: 'vq-queue-title', className: 'vq-queue-title' }, t.queue),
          h('div', { className: 'vq-tabs', role: 'tablist', 'aria-label': t.queue, onKeyDown: navigateTabs },
            tabs.map(entry => h('button', {
              key: entry.key,
              type: 'button',
              role: 'tab',
              className: 'vq-tab',
              tabIndex: tab === entry.key ? 0 : -1,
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
          filter ? h(LinkButton, { icon: IconClose, onClick: event => {
            event?.currentTarget?.parentElement?.querySelector('[aria-pressed="true"]')?.focus()
            props.onFilter('')
          } }, t.activityClear) : null) : null,
        historical && (picking || shown.length) ? h(HistoryTools, {
          t, archived: inArchive, busy: locked, selected: selection, eligible, selecting: picking,
          onSelect: props.onSelectHistory, onAsk: props.onAskHistory,
        }) : null),
        filter === 'review' ? h('p', { className: 'vq-receipt-note', 'data-review': true },
          h(IconInfo, { size: 14 }), t.reviewHint) : null,
        confirmed ? h(ConfirmAction, {
          t, busy: locked, icon: deleting ? null : restoring ? IconRestoreHistory : IconArchive,
          label: deleting ? t.confirmDelete : restoring ? t.confirmRestore : t.confirmArchive,
          question: (deleting ? t.deleteHistoryQuestion : restoring ? t.restoreQuestion : t.archiveQuestion)(selection.length),
          onCancel: props.onDismiss, onConfirm: () => props.onConfirmHistory(operation, selection),
        }) : operation && !locked ? h('p', { className: 'vq-msg', role: 'alert' }, t.historyChanged) : null,
        h('div', { className: 'vq-table', role: 'table' },
          h('div', { className: 'vq-trow vq-thead', role: 'row' },
            h('span', { role: 'columnheader' }, t.colTask),
            h('span', { role: 'columnheader' }, t.colTime),
            h('span', { role: 'columnheader' }, t.colStatus),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colCost),
            h('span', { role: 'columnheader', className: 'vq-right' }, t.colActions)),
          showEmpty
            ? h(EmptyState, { t, kind: emptyKind, onAdd: props.onAdd, onClearSearch, scopes, onScope: props.onScope })
            : h('div', { className: 'vq-tbody', role: 'rowgroup' }, shown.map(item => rowFor(item)))),
        h('div', { className: 'vq-queue-foot' },
          !filter && tab === 'all' && endedGroup.length > 0 ?
            h('button', {
              type: 'button',
              className: 'vq-group-head',
              'aria-expanded': endedOpen ? 'true' : 'false',
              'aria-controls': 'vq-ended-rows',
              onClick: props.onToggleEnded,
            },
              h(IconChevron, { size: 13, className: 'vq-chev' }),
              h('span', null, t.doneGroup(endedGroup.length)),
              h('span', { className: 'vq-spacer' }),
              h('span', { className: 'vq-more' }, endedOpen ? t.collapse : t.expand)) : null,
          filter && !historical && !searching ? h('div', { className: 'vq-scope-note' },
            h('span', null, t.scopeNote),
            h(LinkButton, { onClick: () => props.onList('live') }, t.fullQueue)) : null,
          manage ? h('details', { className: 'vq-manage' },
            h('summary', null, t.manage, h(IconChevron, { size: 15 })),
            h('div', { className: 'vq-manage-scope' }, t.manageScope(clearCount)),
            h('div', { className: 'vq-foot-tools' },
              h(LinkButton, { icon: IconRepair, title: t.repairHint, onClick: props.onRepair, disabled: props.busy || props.stale }, t.repair),
              h(LinkButton, {
                icon: IconEraser, tone: 'danger', onClick: props.clearing ? props.onDismiss : props.onAskClear,
                disabled: props.busy || props.stale || clearCount === 0, 'aria-expanded': props.clearing,
              }, t.clear))) : null),
        !filter && tab === 'all' && endedGroup.length > 0 && endedOpen
          ? h('div', { className: 'vq-tbody', id: 'vq-ended-rows', role: 'rowgroup' }, endedGroup.map(item => rowFor(item)))
          : null,
        manage && props.clearing && clearCount ? h(ConfirmAction, {
          t, busy: props.busy || props.stale, label: t.confirmClear, question: t.clearQuestion(clearCount),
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

    // Scheduled sessions do not exist when a file is selected. DSH's desktop
    // bridge returns a host path, which survives a restart as a quoted @ mention.
    function hostPathBridge() {
      try {
        const bridge = globalThis.__DSH_HOST_PATHS__
        return typeof bridge?.pathFor === 'function' ? bridge : null
      } catch { return null }
    }

    function validFilePath(path) {
      if (typeof path !== 'string' || /[\u0000-\u001f\u007f-\u009f\u2028\u2029"]/.test(path)) return false
      if (/(?:[\\/]|[\\/]\.{1,2})$/.test(path) || /^[a-z]:[\\/]fakepath[\\/]/i.test(path)) return false
      return /^(?:[a-z]:[\\/]|\/(?!\/)|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]).+/i.test(path)
    }

    function fileKey(path) {
      return /^(?:[a-z]:|[\\/]{2})/i.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path
    }

    function withFiles(prompt, files, heading, eol = '\n') {
      if (!files.length) return prompt
      return [prompt, '', heading, ...files.map(path => '@"' + path + '"')].join(eol)
    }

    function editedPrompt(draft, t) {
      return withFiles(draft.prompt, draft.files, draft.fileHeading || t.fileHeading, draft.fileEol)
    }

    // Parse only the exact trailing block we write. Ordinary @ mentions and
    // hand-written task instructions stay editable as plain text. Keep the
    // original line endings so opening a Windows task does not count as an edit.
    function splitFiles(prompt) {
      for (const { fileHeading } of [COPY.zh, COPY.en]) {
        for (const fileEol of ['\n', '\r\n']) {
          const marker = fileEol + fileEol + fileHeading + fileEol
          const start = prompt.lastIndexOf(marker)
          if (start < 1) continue
          const files = prompt.slice(start + marker.length).split(fileEol).map(line => line.slice(2, -1))
          const text = prompt.slice(0, start)
          if (files.every(validFilePath) && withFiles(text, files, fileHeading, fileEol) === prompt) {
            return { prompt: text, files, fileHeading, fileEol }
          }
        }
      }
      return { prompt, files: [] }
    }

    // Only send host paths, never file bytes. Preserve selection order across
    // batches, including when a user edits a task created on another machine.
    async function inspectFiles(request, paths, previous) {
      const errors = new Map(previous)
      let unavailable = false
      for (let i = 0; i < paths.length; i += 64) {
        const batch = paths.slice(i, i + 64)
        try {
          const response = await request('/check-files', {
            method: 'POST', timeoutMs: 5000, body: JSON.stringify({ paths: batch }),
          })
          const results = response?.results
          if (!response?.ok || !Array.isArray(results) || results.length !== batch.length) {
            unavailable = true
            break
          }
          results.forEach((state, idx) => {
            if (state === 'missing' || state === 'unreadable') errors.set(batch[idx], state)
            else if (state === 'ok') errors.delete(batch[idx])
            else unavailable = true
          })
        } catch {
          unavailable = true
          break
        }
      }
      return { errors, unavailable }
    }

    function FileList({ t, files, onRemove, onReplace, disabled, checks }) {
      if (!files.length) return null
      return h('ul', { className: 'vq-files', 'aria-label': t.attachments },
        files.map(path => {
          const name = path.split(/[\\/]/).pop()
          const problem = checks?.errors?.get(path)
          return h('li', { key: path },
            h(IconPaperclip, { size: 15 }),
            h('span', { className: 'vq-file-name' }, h('strong', { dir: 'auto', title: name }, name), h('small', { dir: 'ltr' }, path),
              problem ? h('small', { className: 'vq-file-invalid' }, problem === 'missing' ? t.missingFile : t.unreadableFile) : null),
            onReplace ? h(LinkButton, {
              className: 'vq-file-change', disabled, 'aria-label': t.replaceFile(name), onClick: () => onReplace(path),
            }, t.replaceOne) : null,
            onRemove ? h(LinkButton, {
              icon: IconClose, disabled, 'aria-label': t.removeFile(name), title: t.removeFile(name),
              onClick: () => onRemove(path),
            }) : null)
        }))
    }

    function TaskFiles({ t, files, checks, recheck, fileError, onFileError, onFiles, disabled }) {
      const section = useRef(null)
      const input = useRef(null)
      const replacing = useRef(null)
      const returnIndex = useRef(null)
      useLayoutEffect(() => {
        const node = section.current
        const index = returnIndex.current
        returnIndex.current = null
        if (!node || (document.activeElement !== document.body && !node.contains(document.activeElement))) return
        if (index !== null) {
          const row = node.querySelectorAll('.vq-files li')[Math.min(index, files.length - 1)]
          const next = row?.querySelector('button') ?? node.querySelector('.vq-file-actions button:last-child')
          next?.focus({ preventScroll: true })
          row?.scrollIntoView({ block: 'nearest' })
        }
        // An asynchronous warning can also reduce the visible height of the dialog.
        node.querySelector(':focus')?.scrollIntoView({ block: 'nearest' })
      }, [files, checks?.errors?.size])
      const bridge = hostPathBridge()
      const pick = path => {
        replacing.current = path
        if (input.current) {
          input.current.multiple = !path
          input.current.click()
        }
      }
      const choose = event => {
        const picked = Array.from(event.target.files || [])
        event.target.value = ''
        const replace = replacing.current
        replacing.current = null
        if (disabled || !bridge || !picked.length) return
        let paths
        try { paths = picked.map(file => bridge.pathFor(file)) } catch { paths = [] }
        if (!paths.length || !paths.every(validFilePath)) return onFileError(true)
        onFileError(false)
        const seen = new Set()
        const next = []
        const candidates = replace ? files.map(path => path === replace ? paths[0] : path) : [...files, ...paths]
        for (const path of candidates) {
          const key = fileKey(path)
          if (!seen.has(key)) next.push(path)
          seen.add(key)
        }
        if (replace) returnIndex.current = next.findIndex(path => fileKey(path) === fileKey(paths[0]))
        onFiles(next)
      }
      return h('section', { className: 'vq-attachments', ref: section, 'aria-label': t.attachments },
        h('div', { className: 'vq-file-tools' },
          h('span', { className: 'vq-file-label' }, h(IconPaperclip, { size: 15 }), t.attachments),
          bridge ? h('input', {
            type: 'file', multiple: true, id: 'vq-task-files', hidden: true, ref: input,
            'aria-label': t.addFiles, disabled, onChange: choose,
          }) : null,
          h('div', { className: 'vq-file-actions' },
            files.length && recheck ? h(LinkButton, { icon: IconRefresh, disabled: disabled || checks?.checking,
              onClick: () => recheck(files) }, t.checkFiles) : null,
            h(LinkButton, { icon: IconPlus, disabled: disabled || !bridge, onClick: () => pick(null) }, t.addFiles))),
        fileError ? h('div', { className: 'vq-err', role: 'alert' }, t.fileMissing,
          h(LinkButton, {
            icon: IconClose, 'aria-label': t.dismissFileError, title: t.dismissFileError, onClick: () => onFileError(false),
          })) : null,
        h(FileList, { t, files, disabled, checks, onReplace: bridge ? pick : null,
          onRemove: path => {
            returnIndex.current = files.indexOf(path)
            onFiles(files.filter(value => value !== path))
          } }),
        files.length && (checks?.checking || checks?.unavailable || !recheck) ? h('p', { className: 'vq-file-note', role: 'status' },
          checks?.checking ? t.checkingFiles : t.filesUnverified) : null,
        h('p', { className: 'vq-file-note' }, bridge ? t.pathHint : t.filesUnavailable))
    }

    // Match readJsonBody's limit, including escaping and multibyte file names.
    function taskTooLarge(json) {
      return new TextEncoder().encode(json).byteLength > 256 * 1024
    }

    // Keep the last committed form inert for the exit, without cloning fields,
    // ids or file inputs. An interrupted transition resumes at its visible frame.
    function TaskOverlay({ trigger, children, ...events }) {
      const open = Boolean(children)
      const overlay = useRef(null)
      const content = useRef(null)
      const progress = useRef(0)
      const [present, setPresent] = useState(false)
      const mounted = open || present
      useLayoutEffect(() => {
        if (open) content.current = children
      }, [children])
      useLayoutEffect(() => {
        const veil = overlay.current
        const end = open ? 1 : 0
        const finish = () => {
          progress.current = end
          if (!open) {
            content.current = null
            setPresent(false)
          }
        }
        if (!veil) {
          content.current = null
          progress.current = 0
          return
        }
        veil.inert = !open
        const level = motionMode(veil.closest('.vq-page'))
        if (level === 'off' || (!open && level === 'simple')) return finish()
        if (open && level === 'full') setPresent(true)
        const start = progress.current
        const duration = level === 'simple' ? 80 : Math.max(1, Math.round((open ? 220 : 160) * Math.abs(end - start)))
        // Release the entrance transform after settling. Hold only the final,
        // invisible exit frame until React removes the form.
        const options = { fill: open ? 'backwards' : 'both' }
        const fade = playMotion(veil, 'dialog-veil', [{ opacity: start }, { opacity: end }], duration, 0, options)
        let move
        if (level === 'full') {
          const box = veil.firstElementChild
          const bounds = box.getBoundingClientRect()
          const origin = trigger?.getBoundingClientRect?.()
          const offset = (point, center) => Math.max(-24, Math.min(24, (point - center) * .1))
          const x = origin ? offset(origin.left + origin.width / 2, bounds.left + bounds.width / 2) : 0
          const y = origin ? offset(origin.top + origin.height / 2, bounds.top + bounds.height / 2) : 12
          const frame = n => ({ translate: x * (1 - n) + 'px ' + y * (1 - n) + 'px', scale: .976 + .024 * n })
          move = playMotion(box, 'dialog-pop', [frame(start), frame(end)], duration, 0, options)
        }
        fade.onfinish = fade.oncancel = finish
        return () => {
          const at = fade.playState === 'finished' ? 1 : fade.effect?.getComputedTiming().progress
          if (at != null) progress.current = start + (end - start) * at
          fade.onfinish = fade.oncancel = null
          fade.cancel()
          move?.cancel()
        }
      }, [open, mounted])
      return mounted ? h('div', { className: 'vq-overlay', ref: overlay, ...events }, children || content.current) : null
    }

    function EditConflict({ t, draft, latest, available, disabled, onReload, retry }) {
      const panel = useRef(null)
      const field = useRef(null)
      const [copied, setCopied] = useState(null)
      const [choice, setChoice] = useState(null)
      const restore = useRef(false)
      const keepDraft = () => { restore.current = true; setChoice(null) }
      const asText = value => [value.title, editedPrompt(value, t)].filter(Boolean).join('\n\n')
      const text = asText(draft)
      const current = latest && asText(latest)
      // A second incoming change cancels the destructive confirmation.
      const confirming = available && choice && choice.text === text && choice.current === current &&
        choice.version === latest.updatedAt && choice.at === latest.scheduledAt && choice.status === latest.status
      useLayoutEffect(() => {
        const node = panel.current
        if (!node) return
        const mode = motionMode(node.closest('.vq-page'))
        if (mode === 'off') return
        const animation = playMotion(node, 'conflict', [{ borderColor: 'transparent' }, { borderColor: 'var(--amber-dot)' }],
          mode === 'simple' ? 80 : 180)
        return () => animation.cancel()
      }, [])
      useLayoutEffect(() => {
        if (choice && !confirming) setChoice(current => current === choice ? null : current)
        if (!choice && restore.current) {
          restore.current = false
          panel.current?.querySelector('.vq-conflict-actions button:last-child')?.focus()
        }
      }, [choice, confirming])
      const copy = async () => {
        try {
          await window.navigator.clipboard.writeText(text)
          setCopied({ text, label: t.copied })
        } catch {
          field.current?.focus()
          field.current?.select()
          setCopied({ text, label: t.editCopyManually })
        }
      }
      const preview = (title, value, ref) => h('label', null, title,
        h('textarea', { ref, className: 'vq-input', value, 'aria-label': title, readOnly: true, spellCheck: false, rows: 3 }))
      return h('section', { className: 'vq-conflict', ref: panel, 'aria-label': t.editCompare,
        onKeyDown: event => { if (confirming) onEscape(event, keepDraft) } },
        h('h3', null, h(IconWarning, { size: 16 }), t.editCompare),
        h('div', { className: 'vq-conflict-fields' },
          latest ? preview(t.editLatest, current) : null, preview(t.editDraft, text, field)),
        h('p', null, confirming ? t.editReplaceHint : retry ? t.syncFailed : available ? t.editCopyHint : t.editUnavailable),
        h('div', { className: 'vq-conflict-actions' },
          h(Button, { variant: 'ghost', disabled, onClick: copy, title: t.editCopyHint }, t.editCopy),
          confirming ? [
            h(Button, { key: 'keep', variant: 'ghost', autoFocus: true, disabled, onClick: keepDraft }, t.editKeep),
            h(Button, { key: 'replace', variant: 'primary', disabled, onClick: () => onReload(latest) }, t.editReplace),
          ] : retry ? h(Button, { variant: 'ghost', disabled, onClick: retry }, t.refresh)
            : available ? h(Button, { variant: 'ghost', disabled, onClick: () => setChoice({
              text, current, version: latest.updatedAt, at: latest.scheduledAt, status: latest.status,
            }) }, t.editReload) : null),
        copied?.text === text ? h('p', { role: 'status' }, copied.label) : null)
    }

    function TaskDialog(props) {
      const { t, editing, followup } = props
      const workspaceFailed = props.failedField === 'workspace'
      const modelFailed = props.failedField === 'model'
      const immediate = followup?.mode === 'now'
      const titleLimit = editing?.titleLimit ?? 80
      const readOnly = Boolean(props.busy || props.checkCreation || props.discarding)
      const workspacePending = !editing && !followup && (props.workspaceFormOpen || props.mustChooseWorkspace)
      const fileProblem = Boolean(props.fileChecks?.errors?.size)
      const blocked = Boolean(readOnly || props.locked || props.fileError || fileProblem || props.fileChecks?.checking || workspacePending)
      const feedback = props.discarding ? { tone: 'error', text: t.discardQuestion }
        : props.feedback ?? (fileProblem ? { tone: 'error', text: t.fixFiles }
          : workspacePending ? { tone: 'info', text: props.workspaceFormOpen ? t.workspacePending : t.workspaceUnavailable } : null)
      const dialog = useRef(null)
      const reviewingEdit = useRef(false)
      // Replacing an attachment, removing a confirmation or disabling the
      // submit button can detach the focused control. Keep Esc and Tab local.
      useLayoutEffect(() => {
        const justSubmitted = reviewingEdit.current
        reviewingEdit.current = Boolean(props.submitting || props.conflict?.loading)
        if (!props.open || !dialog.current) return
        // Reveal both labels after a failed submission on short screens.
        // A background poll must leave a user who is typing in place.
        if (props.conflict && justSubmitted && !reviewingEdit.current) {
          const compare = dialog.current.querySelector('.vq-conflict')
          compare?.querySelector('textarea')?.focus({ preventScroll: true })
          compare?.scrollIntoView({ block: 'start' })
          return
        }
        const prompt = dialog.current.querySelector('#vq-task-prompt')
        if (document.activeElement === document.body || document.activeElement === props.trigger) prompt?.focus({ preventScroll: true })
        // Autofocus can leave the last lines underneath the footer in short windows.
        if (document.activeElement === prompt) prompt?.scrollIntoView({ block: 'nearest' })
      }, [props.open, props.files, props.discarding, props.submitting, props.checkCreation, props.conflict?.loading])
      useEffect(() => {
        if (props.open && props.promptInvalid) dialog.current?.querySelector('#vq-task-prompt')?.focus()
      }, [props.open, props.promptInvalid])
      useEffect(() => {
        if (props.cwdInvalid) dialog.current?.querySelector('#vq-ws-path')?.focus()
      }, [props.cwdInvalid])
      const savingDefault = useRef(false)
      useLayoutEffect(() => {
        const saved = savingDefault.current && !props.savingDefault
        savingDefault.current = props.savingDefault
        if (!dialog.current || !props.open || props.busy || document.activeElement !== document.body) return
        if (workspaceFailed) dialog.current.querySelector('#vq-ws-path')?.focus()
        else if (saved || modelFailed) dialog.current.querySelector('.vq-choice[data-kind=model] select')?.focus()
      }, [props.open, props.busy, props.savingDefault, workspaceFailed, modelFailed])
      // Copied tasks and restored drafts can already have an expanded identity
      // section. Reveal it only when the user expands it from its own toggle.
      useEffect(() => {
        const pin = dialog.current?.querySelector('.vq-pin')
        if (props.pinOpen && pin?.contains(document.activeElement)) pin.scrollIntoView({ block: 'nearest' })
      }, [props.pinOpen])
      useEffect(() => {
        if (props.workspaceFormOpen) {
          const form = dialog.current?.querySelector('.vq-ws-new')
          const input = form?.querySelector('input')
          input?.focus({ preventScroll: true })
          form?.scrollIntoView({ block: 'nearest' })
          input?.scrollIntoView({ block: 'nearest' })
        } else {
          const target = props.workspaceConfirmed ? '.vq-choice[data-kind=workspace] select' : '.vq-ws-title button'
          dialog.current?.querySelector(target)?.focus()
        }
      }, [props.workspaceFormOpen])
      if (!props.open) return h(TaskOverlay, { trigger: props.trigger })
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
        if (!props.mustChooseWorkspace && path === props.cwd && (!props.workspaceId || entry.id === props.workspaceId)) {
          selected = value
          selectedWorkspace = entry
        }
      }
      // If the registry changes while a draft is open, leave the old
      // selection visible without transferring it to another project.
      if ((props.cwd || props.mustChooseWorkspace) && !selected) {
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
        if (event.key === 'Escape') return onEscape(event, props.onClose)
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
      const content =
        h('div', { className: 'vq-dialog-main' },
          h('header', { className: 'vq-dialog-head' },
            h(Landscape, { ...props.backdrop, dialog: true }),
            h('h2', { id: 'vq-dialog-title' }, h(editing ? IconEdit : IconQueue, { size: 21 }),
              followup ? t.followup : editing ? t.editText : props.duplicate ? t.copiedTask : t.dialogTitle),
            h('p', { id: 'vq-dialog-sub' }, followup ? t.followupHint : editing ? t.editHint : props.duplicate ? t.copyHint : props.queueFull ? t.errors.queue_full
              : !props.nextSlotText ? t.nextSlotLineNone
                : props.info?.hoursOrigin ? h(TaskPricing, { t, info: props.info, holiday: props.holiday }) : t.dialogSub),
            h('dl', { className: 'vq-plan' },
              h('div', null, h('dt', null, followup ? t.followupAt : t.plannedStart),
                h('dd', null, immediate ? t.followupNow : props.nextSlotText || '—')),
              followup ? h('div', null, h('dt', null, t.sessionLabel),
                h('dd', { title: followup.sessionId }, shortSessionId(followup.sessionId))) : editing
                ? h('div', null, h('dt', null, t.colStatus), h('dd', null, editing.status === 'paused' ? t.keepPaused : t.editOnly))
                : h('div', null, h('dt', null, t.taskEstimate), h('dd', null, props.estimatePerTask || '—'))),
            h('button', {
              type: 'button',
              className: 'vq-dialog-close',
              'aria-label': t.close,
              disabled: props.busy,
              onClick: props.onClose,
            }, h(IconClose, { size: 15 }))),
          h('div', { className: 'vq-dialog-body' },
            props.conflict ? h(EditConflict, { t, draft: editing, disabled: readOnly, ...props.conflict }) : null,
            followup ? h('div', { className: 'vq-follow-target' },
              h('span', null, t.followupTarget), h('strong', { title: followup.source }, followup.source)) : null,
            followup ? h('div', { className: 'vq-follow-mode', role: 'group', 'aria-label': t.followupMode },
              ['valley', 'now'].map(mode => h(Button, {
                key: mode, variant: 'ghost', icon: mode === 'now' ? IconPlay : IconClock,
                'aria-pressed': mode === followup.mode, disabled: readOnly || props.locked,
                onClick: () => props.onFollowupMode(mode),
              }, mode === 'now' ? t.followupNow : t.followupValley))) : null,
            immediate || (followup && !props.nextSlotText) ? h('p', { className: 'vq-follow-note' },
              immediate ? t.followupPrice : props.queueFull ? t.errors.queue_full : t.nextSlotLineNone) : null,
            props.deferredStart && !editing && !immediate && h('p', { className: 'vq-follow-note' }, t.windowFull),
            h('div', { className: 'vq-composer' },
              immediate ? null : h(Field, {
                label: h('span', { className: 'vq-editor-label' }, t.nameLabel,
                  h('small', { 'aria-hidden': 'true' }, props.title.length + ' / ' + titleLimit)),
              },
                h('input', {
                  className: 'vq-input',
                  id: 'vq-task-name', readOnly,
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
                  id: 'vq-task-prompt', readOnly,
                  value: props.prompt,
                  placeholder: followup ? t.followupPrompt : t.promptPlaceholder,
                  autoFocus: true,
                  'aria-required': 'true',
                  'aria-invalid': props.promptInvalid ? 'true' : undefined,
                  'data-failed': props.checkCreation ? 'true' : undefined,
                  'aria-describedby': props.checkCreation ? 'vq-form-feedback' : undefined,
                  onInput: event => props.onPrompt(event.target.value),
                  onChange: event => props.onPrompt(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && !isComposing(event) && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault?.()
                      props.onSubmit()
                    }
                  },
                })),
              h(TaskFiles, {
                t, files: props.files, fileError: props.fileError, onFileError: props.onFileError, onFiles: props.onFiles,
                checks: props.fileChecks, recheck: props.recheck, disabled: readOnly || props.locked,
              })),
            editing || followup ? null : h('div', { className: 'vq-workspace' },
              h('div', { className: 'vq-ws-title' },
                h('span', null, t.cwdLabel),
                props.workspaceFormOpen ? null : h(LinkButton, {
                  icon: IconPlus, onClick: props.onOpenWorkspaceForm, disabled: readOnly,
                }, t.workspaceNew)),
              h(Select, {
                kind: 'workspace', label: t.cwdLabel, value: selected, options: workspaceOptions, disabled: readOnly || props.workspaceFormOpen,
                confirmed: props.workspaceConfirmed && selectedWorkspace,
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
                ? h('div', {
                  className: 'vq-ws-new', role: 'group', 'aria-label': t.workspaceNew,
                  'data-failed': workspaceFailed ? 'true' : undefined,
                },
                  h('div', { className: 'vq-ws-heading' }, h(IconFolder, { size: 16 }), t.workspaceNew),
                  h('div', { className: 'vq-ws-inputs' },
                    h('div', { className: 'vq-field' },
                      h('label', { className: 'vq-label', htmlFor: 'vq-ws-path' }, t.workspacePathLabel),
                      h('div', { className: 'vq-ws-row' },
                        h('input', {
                          className: 'vq-input', id: 'vq-ws-path',
                          value: props.newWorkspacePath, readOnly,
                          placeholder: t.workspacePathPlaceholder,
                          spellCheck: false,
                          'aria-label': t.workspacePathLabel,
                          'aria-invalid': props.cwdInvalid ? 'true' : undefined,
                          'aria-describedby': props.cwdInvalid ? 'vq-ws-error' : workspaceFailed ? 'vq-form-feedback' : undefined,
                          onInput: event => props.onNewWorkspacePath(event.target.value),
                          onChange: event => props.onNewWorkspacePath(event.target.value),
                        }),
                        props.canPickDirectory
                          ? h(Button, { variant: 'ghost', onClick: props.onPickDirectory, disabled: readOnly }, t.workspaceBrowse)
                          : null),
                      props.cwdInvalid ? h('span', { className: 'vq-err', id: 'vq-ws-error', role: 'alert' }, t.workspaceRequired) : null),
                    h(Field, { label: t.workspaceNameLabel },
                      h('input', {
                        className: 'vq-input',
                        value: props.newWorkspaceName, readOnly,
                        placeholder: t.workspaceNamePlaceholder,
                        spellCheck: false,
                        'aria-label': t.workspaceNameLabel,
                        'aria-describedby': workspaceFailed ? 'vq-form-feedback' : undefined,
                        onInput: event => props.onNewWorkspaceName(event.target.value),
                        onChange: event => props.onNewWorkspaceName(event.target.value),
                      }))),
                  h('div', { className: 'vq-editor-actions' },
                    h(FieldHint, null, t.workspaceNewHint),
                    h(Button, { variant: 'ghost', onClick: props.onCancelWorkspace, disabled: readOnly }, t.workspaceCancel),
                    h(Button, {
                      variant: 'primary', icon: props.creatingWorkspace ? IconRefresh : IconTick, spin: props.creatingWorkspace,
                      onClick: props.onCreateWorkspace, disabled: readOnly,
                    }, props.creatingWorkspace ? t.savingTask : t.workspaceCreate)))
                : null),
            editing || followup ? null : h('div', { className: 'vq-pin', 'data-failed': modelFailed ? 'true' : undefined },
              h('button', {
                type: 'button', className: 'vq-pin-toggle',
                disabled: readOnly || props.pendingChoices,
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
                    effort: props.effort, hostModel: props.hostModel, hostEffort: props.hostEffort, busy: readOnly,
                    onEffort: props.onEffort, onSaveDefault: props.onSaveDefault,
                    modelFailed, savingDefault: props.savingDefault,
                    hasSavedDefault: props.hasSavedDefault, localOnly: props.localOnly,
                    modelOptions: props.modelOptions, permissionOptions: props.permissionOptions,
                    onModel: props.onModel, onPermission: props.onPermission,
                  }),
                  h(FieldHint, null, configuredPin ? t.configuredPinHint : t.pinHint))
                : null)))
      return h(TaskOverlay, {
        trigger: props.trigger,
        onMouseDown: event => {
          if (event.target !== event.currentTarget) return
          event.preventDefault?.()
          props.onClose()
        },
        onKeyDown,
      },
        h('div', {
          ref: dialog, onChange: props.onEdit,
          className: 'vq-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'vq-dialog-title',
          'aria-busy': props.submitting || props.creatingWorkspace || props.savingDefault || Boolean(props.conflict?.loading),
          'aria-describedby': 'vq-dialog-sub',
        },
          content,
          feedback ? h('div', {
            className: 'vq-form-feedback', id: 'vq-form-feedback', 'data-tone': feedback.tone,
            role: feedback.tone === 'error' ? 'alert' : 'status',
          }, h(feedback.tone === 'ok' ? IconTick : IconInfo, { size: 16 }),
            h('div', null, feedback.text, props.checkCreation ? h('div', { className: 'vq-form-decisions' },
              h(LinkButton, { onClick: () => props.onResolve(false), disabled: props.busy }, t.verifyAbsent),
              h(LinkButton, { onClick: () => props.onResolve(true), disabled: props.busy }, t.verifySent)) : null)) : null,
          h('div', { className: 'vq-dialog-foot' },
            props.footerText && h('span', { className: 'vq-left' }, props.footerText),
            props.discarding ? h('span', { className: 'vq-right', key: 'discard' },
              h(Button, { variant: 'ghost', onClick: props.onDiscard }, t.discardDraft),
              h(Button, { variant: 'primary', autoFocus: true, onClick: props.onKeep }, t.keepEditing)) :
              h('span', { className: 'vq-right', key: 'submit' },
                h(Button, { variant: 'ghost', disabled: props.busy, onClick: props.onClose }, t.cancel),
                h(Button, { variant: 'primary', onClick: props.onSubmit, disabled: blocked, 'aria-disabled': blocked },
                  props.submitting ? (immediate ? t.sending : editing ? t.savingTask : t.submitting)
                    : immediate ? t.followupSend : editing ? t.editSave : t.submit,
                  h(props.submitting ? IconRefresh : editing ? IconTick : IconArrow, {
                    size: 16, className: props.submitting ? 'vq-spin' : undefined,
                  }))))),
      )
    }

    function QueueSkeleton({ t }) {
      return h('section', { className: 'vq-loading', role: 'status' },
        h('span', null, t.loading),
        h('div', { className: 'vq-loading-grid', 'aria-hidden': true },
          [0, 1].map(index => h('div', { key: index }, h('i'), h('i')))),
        h('div', { className: 'vq-loading-rows', 'aria-hidden': true },
          [0, 1, 2].map(index => h('div', { key: index }, h('i'), h('i'), h('i')))))
    }

    function SyncStatus({ t, failed, checking, rate }) {
      const ref = useRef(null)
      const wasFailed = useRef(false)
      useLayoutEffect(() => {
        if (failed) wasFailed.current = true
        if (!wasFailed.current || failed || checking) return
        wasFailed.current = false
        const node = ref.current
        const mode = motionMode(node?.closest('.vq-page'))
        if (mode === 'off') return
        const animation = playMotion(node, 'reconnected', mode === 'simple'
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ opacity: .4, color: 'var(--ink-3)' }, { opacity: 1, color: 'var(--mint)' }],
        mode === 'simple' ? 80 : 200)
        return () => animation.cancel()
      }, [failed, checking])
      return h('span', { className: 'vq-sync-status', ref, 'data-failed': failed,
        title: failed ? undefined : t.refreshRate(rate) },
        h('span', { className: 'vq-dot' }), failed ? t.syncFailed : checking ? t.footChecking : t.footConnected)
    }

    function UndoButton({ t, undo, onUndo, locked }) {
      const button = useRef(null)
      // The countdown and the action share an absolute deadline. Neither
      // background throttling nor another toast may extend the undo period.
      const remaining = Math.max(1, undo.expires - Date.now())
      const seconds = Math.min(8, Math.ceil(remaining / 1000))
      // Switching motion modes or changing the OS preference can recreate
      // the CSS animation without remounting this component.
      const alignClock = event => {
        const ring = event.currentTarget.getAnimations?.().find(a => a.animationName === 'vqCountdown')
        if (ring) ring.currentTime = Math.max(0, UNDO_ARCHIVE_MS - (undo.expires - Date.now()))
      }
      const [, tick] = useState(0)
      useEffect(() => {
        let timer
        const schedule = () => {
          const ms = undo.expires - Date.now()
          if (ms > 1000) timer = setTimeout(() => {
            tick(value => value + 1)
            schedule()
          }, (ms - 1) % 1000 + 1)
        }
        schedule()
        return () => clearTimeout(timer)
      }, [undo.expires])
      useLayoutEffect(() => {
        const node = button.current
        return () => {
          if (!node || document.activeElement !== node) return
          const page = node.closest('.vq-page')
          const target = page?.querySelector('.vq-tab[aria-selected="true"]') ||
            page?.querySelector('.vq-views [aria-pressed="true"]')
          target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'nearest' })
        }
      }, [])
      return h('button', { ref: button, type: 'button', className: 'vq-undo',
        onClick: onUndo, disabled: locked, 'aria-description': t.undoLimit, title: t.undoLimit },
        h('span', { className: 'vq-undo-seconds', 'data-seconds': seconds, 'aria-hidden': true },
          h('svg', { className: 'vq-undo-clock', viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
            strokeWidth: 1.7 },
          h('circle', { cx: 10, cy: 10, r: 9 }),
          h('circle', { cx: 10, cy: 10, r: 9, pathLength: 100, strokeLinecap: 'round', onAnimationStart: alignClock }))),
        t.undoArchive)
    }

    function Toast(props) {
      const notice = props.notice
      const success = notice?.tone === 'ok' && !props.alert
      const icon = useRef(null)
      useLayoutEffect(() => {
        if (!success || !icon.current || !allowMotion(icon.current.closest('.vq-page'))) return
        const mark = playMotion(icon.current.querySelector('path'), 'success', [
          { strokeDashoffset: 24 }, { strokeDashoffset: 0 },
        ], notice.budget ? 220 : 180)
        return () => mark?.cancel()
      }, [notice, success])
      return h('div', {
        className: 'vq-toast',
        role: 'status',
        'aria-live': 'polite',
        'data-show': notice && notice.text ? 'true' : 'false',
        'data-tone': notice?.tone ?? undefined,
      }, success ? h('span', { className: 'vq-success', ref: icon }, h(IconTick, { size: 16 }))
        : h('span', { className: 'vq-dot' }),
      h('span', { className: 'vq-notices' }, notice?.text ?? '',
        props.undo && props.undo !== notice ? h('small', null, props.undo.text) : null),
      props.undo ? h(UndoButton, { key: props.undo.expires, t: props.t, undo: props.undo,
        onUndo: props.onUndo, locked: props.locked }) : null)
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

    function readArchive() {
      try {
        const keys = JSON.parse(window.localStorage.getItem(ARCHIVE_KEY) || '[]')
        return Array.isArray(keys) && keys.every(key => typeof key === 'string') ? new Set(keys) : null
      } catch {
        return null
      }
    }

    function sameArchive(a, b) {
      return a && b && a.size === b.size && [...a].every(key => b.has(key))
    }

    function undoRows(undo, snapshot) {
      if (!undo || !snapshot || Date.now() >= undo.expires) return null
      const now = Date.parse(snapshot.window.nowUtc)
      const rows = snapshot.queue.items.filter(item => undo.stamps.has(item.id))
      return rows.length === undo.stamps.size && rows.every(item => {
        const kind = taskActivity(item, false, now)?.kind
        return !item.executionActive && closedActivity(kind) && undo.stamps.get(item.id) === historyStamp(item, kind)
      }) ? rows : null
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
        if (['pending', 'running', 'waiting', 'loading'].includes(activity?.kind)) return true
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

    /* Capture the old row positions just before a new host snapshot commits.
       Only the matching commit can play them. Ticks, filters and re-mounts
       never imply an insertion or a session starting. */
    const MOTION_ROWS = '.vq-track ol > li, .vq-table .vq-tbody > .vq-trow'
    const REDUCE_MOTION = '(prefers-reduced-motion: reduce)'
    const IconBell = icon(['M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20a2.4 2.4 0 0 0 4 0'])

    function motionMode(panel) {
      if (!panel?.animate || document.visibilityState === 'hidden' || panel.dataset?.motion === 'off'
        || window.matchMedia?.(REDUCE_MOTION).matches || !panel.getClientRects().length) return 'off'
      return panel.dataset?.motion === 'simple' ? 'simple' : 'full'
    }

    function allowMotion(panel) {
      return motionMode(panel) === 'full'
    }

    function stopPanelMotion(panel) {
      for (const animation of panel?.getAnimations?.({ subtree: true }) || []) {
        if (animation.id?.startsWith('vq-')) animation.cancel()
      }
    }

    // Capture only a user-initiated change. Snapshot updates, clock ticks and
    // IME candidate changes must not replay search or archive animations.
    function captureResults(panel, kind, selected = []) {
      const mode = motionMode(panel)
      if (mode === 'off' || !panel.querySelectorAll) return null
      const rows = new Map()
      const departing = []
      const ids = new Set(selected.map(item => item.id))
      if (mode === 'full') {
        const viewport = panel.getBoundingClientRect()
        for (const node of panel.querySelectorAll(MOTION_ROWS)) {
          const rect = node.getBoundingClientRect()
          rows.set(node, rect.top)
          if (kind !== 'archive' || !ids.has(node.dataset.id) || rect.bottom < viewport.top || rect.top > viewport.bottom) continue
          // Keep only a noninteractive visual copy. The live checkboxes and
          // confirmation disappear in the same commit as the local write.
          const copy = node.cloneNode(true)
          copy.removeAttribute('data-id')
          for (const child of copy.querySelectorAll('[id]')) child.removeAttribute('id')
          departing.push({ copy, rect })
        }
      }
      return { kind, rows, departing, ids }
    }

    function playResults(panel, change) {
      const mode = motionMode(panel)
      if (mode === 'off') return
      const { kind, rows, departing, ids } = change
      const group = panel.querySelector('.vq-empty,.vq-table .vq-tbody,.vq-track ol')
      // Repeated keystrokes can narrow the match without moving a single
      // row. Keep the results readable even if that fade restarts.
      const fade = [{ opacity: kind === 'search' && !group?.classList.contains('vq-empty') ? .8 : 0 }, { opacity: 1 }]
      const duration = kind === 'search' ? 150 : kind === 'archive' ? 200 : 220
      const animations = []
      let layer
      if (mode === 'simple') {
        if (group) animations.push(playMotion(group, kind, fade, 80))
      } else {
        const queue = panel.querySelector('.vq-queue')
        const bounds = queue?.getBoundingClientRect()
        const positions = Array.from(panel.querySelectorAll(MOTION_ROWS), node => ({
          node, dy: rows.has(node) ? rows.get(node) - node.getBoundingClientRect().top : 0,
        }))
        if (departing.length && queue) {
          layer = document.createElement('div')
          layer.className = 'vq-departures'
          layer.inert = true
          layer.setAttribute('aria-hidden', 'true')
          for (const { copy, rect } of departing) {
            Object.assign(copy.style, {
              top: rect.top - bounds.top + 'px', left: rect.left - bounds.left + 'px', width: rect.width + 'px',
            })
            layer.appendChild(copy)
          }
          queue.appendChild(layer)
          const exit = playMotion(layer, 'archive', [{ opacity: 1 }, { opacity: 0, translate: '0 -5px' }], duration)
          exit.onfinish = exit.oncancel = () => layer.remove()
          animations.push(exit)
        }
        for (const { node, dy } of positions) {
          const entering = !rows.has(node) || (kind === 'undo' && ids.has(node.dataset.id))
          if (!entering && !dy) continue
          const start = entering || Math.abs(dy) > 260
            ? { opacity: 0, translate: '0 5px' } : { translate: '0 ' + dy + 'px' }
          animations.push(playMotion(node, kind + '-row', [start, { opacity: 1, translate: '0 0' }], duration))
        }
        if (group && (!animations.length || group.classList.contains('vq-empty'))) {
          animations.push(playMotion(group, kind, fade, duration))
        }
      }
      return () => {
        layer?.remove()
        for (const animation of animations) animation.cancel()
      }
    }

    function captureMotion(panel, previous, next) {
      if (!previous || previous.pendingCosts || !allowMotion(panel)) return null
      const old = new Map(previous.queue.items.map(item => [item.id, item]))
      const added = new Set()
      const moved = new Set()
      const flipped = new Set()
      for (const item of next.queue.items) {
        if (!item.id || item.status === 'ended') continue
        const prior = old.get(item.id)
        if (prior && prior.status !== item.status && canClear(prior) && canClear(item)) flipped.add(item.id)
        if (!prior) added.add(item.id)
        else if ((prior.scheduledAt || prior.scheduledAtLocal) !== (item.scheduledAt || item.scheduledAtLocal)) {
          moved.add(item.id)
        }
      }
      const rows = new Map()
      panel.querySelectorAll(MOTION_ROWS).forEach((node, index) => {
        rows.set(node, { index, top: node.offsetTop, kind: node.dataset.kind })
      })
      const amount = panel.querySelector('.vq-balance strong')
      const a = previous.window
      const b = next.window
      const start = parseLocal(a.nowLocal)
      const end = parseLocal(b.nowLocal)
      const sameDay = start && end && a.timeZone === b.timeZone && dayNumber(start) === dayNumber(end)
      return {
        next, rows, added, moved, flipped,
        opening: a.insideValley === false && b.insideValley === true,
        balance: sameDay && amount?.querySelector('.vq-digit') ? amount.textContent : null,
      }
    }

    // All frames end in the ordinary, interactive DOM state. Use independent
    // translate/scale properties to preserve the existing landscape hover transforms.
    function playMotion(node, name, frames, duration, delay = 0, options = {}) {
      return node?.animate(frames, {
        id: 'vq-' + name, duration, delay, fill: 'backwards', easing: 'cubic-bezier(.22,.72,.22,1)', ...options,
      })
    }

    function openValley(scene) {
      if (!scene) return
      const landscape = landscapes.get(scene)
      if (landscape) return landscape.enter()
      // Preserve a short SVG transition when Canvas is unavailable.
      const smooth = { easing: 'ease-in-out' }
      playMotion(scene.querySelector('.vq-bloom'), 'glow', [
        { opacity: 0, scale: '.4 1' }, { opacity: .55, offset: .36 }, { opacity: 0, scale: '1.35 1' },
      ], 1100, 0, smooth)
      if (scene.dataset.scene === 'island') {
        playMotion(scene.querySelector('.vq-ripples'), 'waves', [
          { translate: '-5% 0', opacity: .25 }, { opacity: .92, offset: .4 }, { translate: '0 0', opacity: .42 },
        ], 1100)
        playMotion(scene.querySelector('.vq-reflection'), 'reflection', [
          { scale: '.4 1' }, { scale: '2.25 1', offset: .46 }, { scale: '1 1' },
        ], 950, 40, smooth)
      } else if (scene.dataset.scene === 'aurora') {
        playMotion(scene.querySelector('.vq-lights'), 'aurora', [
          { translate: '-4% 0', scale: '1 .65', opacity: .36 },
          { translate: '-2% 0', scale: '1 1.22', opacity: 1, offset: .55 }, { translate: '0 0', scale: '1 1' },
        ], 1100, 0, smooth)
      } else {
        playMotion(scene, 'sun', [{ translate: '0 -12px' }, { translate: '0 0' }], 1060, 0,
          { ...smooth, pseudoElement: '::before' })
        scene.querySelectorAll('.vq-land path').forEach((ridge, i) => {
          playMotion(ridge, 'ridge', [{ translate: '0 ' + (i + 1) * 2 + 'px' }, { translate: '0 0' }], 980, 60 * i)
        })
      }
    }

    function rollBalance(amount, before, duration = 260) {
      const after = amount?.textContent
      if (!before || !after || before === after || before[0] !== after[0]) return
      const rise = Number(after.slice(1)) > Number(before.slice(1))
      const digits = amount.querySelectorAll('.vq-digit>span')
      const old = before.replace(/\D/g, '').padStart(digits.length, ' ').slice(-digits.length)
      digits.forEach((digit, i) => {
        if (old[i] === digit.textContent) return
        digit.dataset.was = old[i]
        digit.toggleAttribute('data-rise', rise)
        const roll = playMotion(digit, 'balance', [{ translate: rise ? '0 100%' : '0 -100%' }, { translate: '0 0' }], duration)
        roll.onfinish = roll.oncancel = () => {
          if (digit.getAnimations().some(animation => animation.id === 'vq-balance')) return
          delete digit.dataset.was
          delete digit.dataset.rise
        }
      })
    }

    function playQueueMotion(panel, change) {
      if (!allowMotion(panel)) return
      const rows = Array.from(panel.querySelectorAll(MOTION_ROWS), (node, index) => {
        const old = change.rows.get(node)
        const dy = old && old.index !== index ? old.top - node.offsetTop : 0
        return { node, old, dy }
      })
      const crossing = rows.some(({ node, dy }) => dy && node.classList.contains('vq-now'))
      for (const { node, old, dy } of rows) {
        const { id, kind } = node.dataset
        const added = !old && change.added.has(id)
        const moved = old && change.moved.has(id)
        const started = kind === 'running' && old && old.kind !== 'running' && old.kind !== 'loading'
        if (added) {
          playMotion(node, 'add', [{ opacity: 0, translate: '0 -5px' }, { opacity: 1, translate: '0 0' }], 200, 100)
          playMotion(node.querySelector('.vq-node'), 'land',
            [{ scale: .5 }, { scale: 1.15, offset: .72 }, { scale: 1 }], 220, 100)
        } else if (dy && Math.abs(dy) <= 240) {
          const frames = [{ translate: '0 ' + dy + 'px' }, { translate: '0 0' }]
          if (node.classList.contains('vq-now') || (change.moved.size && !moved)) {
            frames.splice(1, 0, { opacity: .2, offset: .5 })
          }
          playMotion(node, 'move', frames, crossing ? 260 : change.moved.size ? 280 : 220,
            0, { easing: 'cubic-bezier(.34,.08,.18,1)' })
        }
        if (added || moved) {
          const target = moved ? node.querySelector('time, .vq-k-time') : node
          const shape = added && node.classList.contains('vq-line') ? { pseudoElement: '::before' } : {}
          playMotion(target, 'highlight', [
            { backgroundColor: 'color-mix(in srgb,var(--accent) 20%,transparent)', offset: .36 },
          ], added ? 380 : 360, added ? 100 : 0, { ...shape, easing: 'ease-in-out' })
        }
        if (old && change.flipped.has(id)) {
          const paused = kind === 'paused'
          playMotion(node.querySelector('.vq-pause svg,.vq-resume svg'), 'toggle-task', [
            { scale: .62, opacity: .15, rotate: paused ? '-16deg' : '16deg' },
            { scale: 1, opacity: 1, rotate: '0deg' },
          ], 200)
          playMotion(node.querySelector('.vq-line-caption,.vq-k-status .vq-tag'), 'task-state', [
            { color: paused ? 'var(--link)' : 'var(--ink-3)', opacity: .5 }, { opacity: 1 },
          ], 200)
        }
        if (started && (old.kind === 'held' || old.kind === 'active')) {
          playMotion(node.querySelector('.vq-node,.vq-k-status .vq-running'), 'dispatch-start', [
            { backgroundColor: 'var(--ink-3)', boxShadow: '0 0 0 0 var(--mint-dot)' },
            { backgroundColor: 'var(--mint-dot)', boxShadow: '0 0 0 5px color-mix(in srgb,var(--mint-dot) 18%,transparent)', offset: .62 },
            { boxShadow: '0 0 0 9px transparent' },
          ], 400)
        }
        if (started) {
          playMotion(node.querySelector('.vq-line-caption, .vq-k-status'), 'running',
            [{ opacity: .1, translate: '0 3px' }, { opacity: 1, translate: '0 0' }], 180)
          // Travel once around the actual rounded outline, including a resized or expanded row.
          playMotion(node.querySelector('.vq-sweep'), 'sweep', [
            { offsetDistance: '0%', opacity: 0 }, { opacity: 1, offset: .08 },
            { opacity: 1, offset: .9 }, { offsetDistance: '100%', opacity: 0 },
          ], 1200, 0, { pseudoElement: '::before', easing: 'linear' })
        }
        if (added || started) {
          playMotion(node.querySelector('.vq-node>i'), 'ping', [
            { scale: .8, opacity: 0 }, { scale: 1.3, opacity: .98, offset: .28 }, { scale: 3.1, opacity: 0 },
          ], 400, added ? 80 : 60)
        }
      }
      rollBalance(panel.querySelector('.vq-balance strong'), change.balance)
      if (change.opening) openValley(panel.querySelector('.vq-grid>.vq-scene'))
    }

    function nextPanelDeadline(snapshot, anchor) {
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
      return Number.isFinite(next) ? anchor + next : 0
    }

    // A new schedule can arrive seconds before its ledger. Keep the last
    // figures visible only for the same day, budget and deliveries.
    function keepConfirmedCosts(next, previous) {
      if (!next.pendingCosts || !previous || previous.queue.costsUnavailable ||
          !previous.window.nowLocal || previous.window.nowLocal.slice(0, 10) !== next.window.nowLocal?.slice(0, 10) ||
          previous.window.policy?.dailyBudgetUsd !== next.window.policy?.dailyBudgetUsd ||
          previous.queue.policy?.dailyBudgetUsd !== next.queue.policy?.dailyBudgetUsd) return next
      const before = new Map(previous.queue.items.map(item => [item.id, item]))
      if (before.size !== next.queue.items.length) return next
      const items = []
      for (const item of next.queue.items) {
        const old = before.get(item.id)
        const sent = item.delivery ?? item.lastDelivery
        const prior = old?.delivery ?? old?.lastDelivery
        if (!old || old.status !== item.status || old.sessionId !== item.sessionId || Boolean(sent) !== Boolean(prior) ||
            sent?.targetSessionId !== prior?.targetSessionId ||
            (sent?.deliveredAt ?? sent?.deliveredAtLocal) !== (prior?.deliveredAt ?? prior?.deliveredAtLocal)) return next
        items.push(old.receipt ? { ...item, receipt: old.receipt } : item)
      }
      const budget = previous.queue.summary?.budget ?? previous.window.budget
      return {
        ...next, pendingCosts: false, refreshingCosts: true,
        window: { ...next.window, budget },
        queue: { ...next.queue, items, estimate: previous.queue.estimate, summary: { ...next.queue.summary, budget } },
      }
    }

    // The plugin owns one snapshot and the current GET. A remount can pick
    // up a stream mid-response. No polling or persistent storage while away.
    // A single observer per plugin instance also sees completed reads made
    // between panel mounts. Never send task text, paths or session ids to the OS.
    function createTaskAlerts(ctx, backgroundRead) {
      let settings = { completed: true, failed: true, review: true, waiting: true, desktop: false }
      try {
        const saved = JSON.parse(window.localStorage?.getItem(ALERT_KEY) || '{}')
        for (const key of Object.keys(settings)) if (typeof saved?.[key] === 'boolean') settings[key] = saved[key]
        if (window.Notification?.permission !== 'granted') settings.desktop = false
      } catch {}
      let previous = null
      let timer = null
      const listeners = new Set()
      const desktop = () => settings.desktop && window.Notification?.permission === 'granted'
      const background = () => !listeners.size || document.visibilityState === 'hidden'
      function schedule() {
        if (timer !== null) clearInterval(timer)
        timer = null
        if (!desktop() || ![settings.completed, settings.failed, settings.review, settings.waiting].some(Boolean)) return
        timer = setInterval(() => {
          if (desktop() && background()) backgroundRead()
        }, 15000)
      }
      function sample(payload) {
        if (payload.pendingCosts) return
        const current = new Map()
        const changes = new Map()
        for (const item of payload.queue.items) {
          if (payload.queue.costsUnavailable && item.status === 'ended' &&
              (!item.receipt?.state || item.receipt.state === 'unknown')) {
            if (previous?.has(item.id)) current.set(item.id, previous.get(item.id))
            continue
          }
          const state = taskActivity(item, false, Date.parse(payload.window.nowUtc))
          const kind = state?.kind || item.status
          current.set(item.id, kind)
          const old = previous?.get(item.id)
          if (!old || old === kind || item.receipt?.sharedCost) continue
          const category = kind === 'done' ? 'completed' : kind === 'notFound' ? 'review' : kind
          if (!settings[category] || (category === 'completed' && ['completed', 'done', 'failed'].includes(old))) continue
          if (category === 'review' && ['notFound', 'review'].includes(old)) continue
          changes.set(kind, (changes.get(kind) || 0) + 1)
        }
        previous = current
        if (!changes.size) return
        const t = copyFor(ctx)
        const text = Array.from(changes, ([kind, count]) => t.taskAlert(t.activity[kind], count)).join(' · ')
        for (const notify of listeners) notify({ text, tone: changes.has('failed') ? 'error' : 'ok' })
        if (desktop()) {
          try { new window.Notification(t.title, { body: text }) } catch {}
        }
      }
      return {
        sample, start: schedule,
        settings: () => settings,
        listen(fn) { listeners.add(fn); return () => listeners.delete(fn) },
        configure(key, enabled) {
          settings = { ...settings, [key]: enabled }
          rememberPreference(ALERT_KEY, JSON.stringify(settings))
          schedule()
          return settings
        },
        reset() { previous = null },
        stop() {
          if (timer !== null) clearInterval(timer)
          timer = null
          previous = null
          listeners.clear()
        },
      }
    }

    function createPanelMemory(ctx) {
      const alerts = createTaskAlerts(ctx, () => {
        if (!active && !writes) read().promise.catch(() => {})
      })
      // Keep unresolved writes across panel remounts, never in browser storage.
      const pendingSubmissions = new Map()
      let saved = null
      let active = null
      let writes = 0
      let started = false
      const clear = () => {
        active = null
        saved = null
      }
      const isDue = (frame, now) => now < frame.anchor || now >= frame.pollAt ||
        (frame.dueAt > 0 && now >= frame.dueAt)
      const read = ({ manual, resume } = {}) => {
        const start = Date.now()
        started = true
        if (!manual && active && !(resume && active.frame && isDue(active.frame, start))) return active
        // An idle preload can finish between the first render and its effect.
        if (resume && saved && !isDue(saved, start)) return { promise: Promise.resolve(saved) }
        const job = { frame: null, listeners: new Set() }
        active = job
        const sample = payload => {
          if (!payload?.window || !Array.isArray(payload?.queue?.items) || (payload.ok !== undefined && payload.ok !== true) ||
              payload.error !== undefined || payload.code !== undefined || payload.uncertain) {
            throw new Error('Invalid panel response')
          }
          const now = Date.now()
          const anchor = job.frame?.anchor ?? start + Math.round((now - start) / 2)
          return {
            payload, anchor, pollAt: Math.max(now + 500, start + pollDelay(payload)),
            dueAt: job.frame?.dueAt ?? nextPanelDeadline(payload, anchor),
          }
        }
        job.promise = fetchPanelJson('/state', {
          timeoutMs: STATE_TIMEOUT_MS, cache: 'no-store',
          ...(manual ? { headers: { 'x-valley-refresh': '1' } } : {}),
          onPartial: payload => {
            if (active !== job) return
            job.frame = sample(keepConfirmedCosts(payload, saved?.payload))
            for (const listener of job.listeners) listener(job.frame)
          },
        }).then(payload => {
          const frame = sample(payload)
          if (active === job && !writes && !payload.pendingCosts && !payload.pendingChoices) {
            saved = frame
            alerts.sample(payload)
          }
          return frame
        }).catch(error => {
          if (active === job && (error?.status === 401 || error?.status === 403)) {
            alerts.reset()
            pendingSubmissions.clear()
            clear()
          } else if (active === job && saved) {
            // A dropped connection can be retried, but a refusal revokes
            // access to the previous queue as well.
            saved = { ...saved, pollAt: 0 }
          }
          throw error
        }).finally(() => {
          if (active === job) active = null
          job.listeners.clear()
        })
        return job
      }
      return {
        read,
        pendingSubmissions, alerts,
        start() {
          alerts.start()
          // Let the shell paint before preloading. A first visit that beats
          // the idle callback starts the very same read immediately.
          const warm = () => {
            if (!started && !writes && document.visibilityState !== 'hidden') {
              read().promise.catch(() => {})
            }
          }
          const id = window.requestIdleCallback?.(warm, { timeout: 1500 })
          return () => {
            window.cancelIdleCallback?.(id)
            alerts.stop()
            pendingSubmissions.clear()
            clear()
          }
        },
        restore() {
          const frame = active?.frame ?? saved
          if (writes || !frame) return null
          return { ...frame, recheck: isDue(frame, Date.now()), reading: Boolean(active) }
        },
        async request(path, init) {
          if (init?.method !== 'POST' || path === '/pick-directory' || path === '/check-files') return fetchPanelJson(path, init)
          writes++
          clear()
          try {
            return await fetchPanelJson(path, init)
          } finally {
            writes--
            clear()
          }
        },
      }
    }

    function ValleyQueuePage(props) {
      const ctx = props?.ctx
      const t = copyFor(ctx)
      const [memory] = useState(() => props?.memory ?? createPanelMemory(ctx))
      const requestJson = memory.request
      const [restored, setRestored] = useState(() => memory.restore())
      const checking = Boolean(restored?.recheck)
      const [payload, setPayload] = useState(() => restored?.payload ?? null)
      const [error, setError] = useState('')
      const [fetchError, setFetchError] = useState('')
      const staleQueue = checking || Boolean(payload?.refreshingCosts || fetchError)
      const [notice, setNotice] = useState(null)
      const [formError, setFormError] = useState('')
      const [checkCreation, setCheckCreation] = useState(false)
      const [discarding, setDiscarding] = useState(false)
      const submission = useRef({ key: 'new' })
      const priorDraft = useRef(null)
      const [mustChooseWorkspace, setMustChooseWorkspace] = useState(false)
      const submitting = useRef(false)
      const showToast = (text, tone = 'ok') => setNotice({ text, tone })
      const [busy, setBusy] = useState('')
      // React may batch two clicks or a click and Enter into one render.
      // Hold the guard through file checks, the POST and its verifying read.
      const sending = useRef(false)
      const [rescheduled, setRescheduled] = useState(null)
      const [flippingId, setFlippingId] = useState('')
      // A streamed schedule is authoritative for pause/resume even while
      // its cost ledger is still arriving. A failed read is not.
      const flipLocked = Boolean(busy || checking || fetchError)
      const [spinning, setSpinning] = useState(false)
      const [nowMs, setNowMs] = useState(() => Date.now())
      const [syncedMs, setSyncedMs] = useState(() => restored?.anchor ?? Date.now())
      const panel = useRef(null)
      const motion = useRef(null)
      useEffect(() => {
        const pane = panel.current
        if (!pane || !window.ResizeObserver) return
        const observer = new window.ResizeObserver(() => {
          pane.querySelectorAll('.vq-appearance[open],.vq-row-menu[open]').forEach(positionMenu)
          pane.querySelector('.vq-picker :focus,.vq-dialog :focus')?.scrollIntoView({ block: 'nearest' })
        })
        observer.observe(pane)
        return () => observer.disconnect()
      }, [])
      useLayoutEffect(() => {
        const change = motion.current
        if (!change || change.next !== payload) return
        motion.current = null
        playQueueMotion(panel.current, change)
      }, [payload])
      // Bumped once the model catalog answers: a Host that sends route ids only
      // would otherwise keep the generated key on screen until the next poll.
      const [catalogPaint, setCatalogPaint] = useState(0)

      const [theme, setTheme] = useState(readTheme)
      const [palette, setPalette] = useState(readPalette)
      const [motionLevel, setMotionLevel] = useState(() => {
        try {
          const value = window.localStorage?.getItem(MOTION_KEY)
          if (value === 'simple' || value === 'off') return value
        } catch {}
        return 'full'
      })
      const [alerts, setAlerts] = useState(() => memory.alerts.settings())
      const [denied, setDenied] = useState(false)
      const chooseMotion = value => {
        if (value !== motionLevel) {
          motion.current = null
          stopPanelMotion(panel.current)
        }
        setMotionLevel(value)
        rememberPreference(MOTION_KEY, value)
      }
      const setAlert = async (key, value) => {
        if (key === 'desktop' && value) {
          try {
            if (window.Notification?.permission !== 'granted' &&
                await window.Notification?.requestPermission?.() !== 'granted') return setDenied(true)
          } catch {
            return setDenied(true)
          }
        }
        setDenied(false)
        setAlerts(memory.alerts.configure(key, value))
      }
      const [taskAlert, setTaskAlert] = useState(null)
      useEffect(() => memory.alerts.listen(setTaskAlert), [memory])
      useEffect(() => {
        if (!taskAlert) return
        const id = setTimeout(() => setTaskAlert(null), 6000)
        return () => clearTimeout(id)
      }, [taskAlert])
      const [currency, setCurrency] = useState(() => readCurrency(ctx))
      const [formOpen, setFormOpen] = useState(false)
      const [textDraft, setTextDraft] = useState(null)
      const followup = textDraft?.mode ? textDraft : null
      const formTrigger = useRef(null)
      const formPricing = useRef(null)
      const identitySource = useRef(null)
      useLayoutEffect(() => {
        if (!formOpen && formTrigger.current) {
          formTrigger.current.focus({ preventScroll: true })
          formTrigger.current = null
        }
      }, [formOpen])
      const [title, setTitle] = useState('')
      const [prompt, setPrompt] = useState('')
      const [files, setFiles] = useState([])
      const [fileError, setFileError] = useState(false)
      const [fileChecks, setFileChecks] = useState(null)
      const fileVersion = useRef(0)
      const [model, setModel] = useState('')
      const [effort, setEffort] = useState(null)
      const [localModel, setLocalModel] = useState(readLocalModel)
      const savingModel = useRef(false)
      const [permission, setPermission] = useState('')
      const [cwd, setCwd] = useState('')
      const [workspaceId, setWorkspaceId] = useState('')
      const [cwdInvalid, setCwdInvalid] = useState(false)
      const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false)
      const creatingWorkspace = useRef(false)
      const [newWorkspacePath, setNewWorkspacePath] = useState('')
      const [newWorkspaceName, setNewWorkspaceName] = useState('')
      const [pinOpen, setPinOpen] = useState(false)
      const [promptInvalid, setPromptInvalid] = useState(false)

      const [view, setView] = useState(readView)
      const listJump = useRef(false)
      const [tab, setTab] = useState('all')
      const [query, setQuery] = useState('')
      const [archive, setArchive] = useState(() => readArchive() || new Set())
      const archiveSnapshot = useRef(archive)
      const [archiveUndo, setArchiveUndo] = useState(null)
      const archiveIntent = useRef(null)
      const resultMotion = useRef(null)
      const [historySelection, setHistorySelection] = useState(null)
      const deletingHistory = useRef(false)
      const [activityFilter, setActivityFilter] = useState('')
      const [endedOpen, setEndedOpen] = useState(false)
      const [expandedId, setExpandedId] = useState('')
      const [queueAction, setQueueAction] = useState(null)
      const [lastIssue, setLastIssue] = useState(null)
      const [outcome, setOutcome] = useState(null)
      const outcomeSerial = useRef(0)
      const recordBatch = (kind, targets, receipt, code) => {
        const report = batchReport(t, kind, targets, labelOf, receipt, code)
        setOutcome(report && { ...report, serial: ++outcomeSerial.current })
        return report
      }
      const showPartial = report => showToast(t.outcomeTitle[report.kind] + ' · ' + report.summary.join(' · '), 'error')
      const recordIssue = (id, code) => {
        setLastIssue(previous => code
          ? { id, code: REPORT_CODES.has(code) ? code : 'request_failed' }
          : previous?.id === id ? null : previous)
      }
      const [retaskId, setRetaskId] = useState('')
      const retaskTrigger = useRef(null)
      useLayoutEffect(() => {
        if (retaskId || busy || !retaskTrigger.current) return
        const trigger = retaskTrigger.current
        retaskTrigger.current = null
        // A save can finish after the user has moved to another field.
        if (document.activeElement === document.body && trigger.isConnected) trigger.focus()
      }, [retaskId, busy])
      const [draftModel, setDraftModel] = useState('')
      const [draftEffort, setDraftEffort] = useState('')
      const [draftPermission, setDraftPermission] = useState('')
      const actionTrigger = useRef(null)
      // Row and bulk confirmations are mutually exclusive.
      const timingPending = useRef(false)
      const openAction = (event, kind, id, details) => {
        actionTrigger.current = actionSource(event)
        setQueueAction({ kind, id, ...details })
      }
      const dismissAction = () => {
        setQueueAction(null)
        actionTrigger.current?.focus({ preventScroll: true })
        actionTrigger.current?.scrollIntoView?.({ block: 'nearest' })
        actionTrigger.current = null
      }

      const inFlight = useRef(null)
      const partialListener = useRef(null)
      const mounted = useRef(false)
      const payloadRef = useRef(payload)
      // Reads are numbered: a manual refresh must describe the instant the user
      // clicked, so it never rides a poll that started before the click, and the
      // newest answer wins — an older one is dropped instead of overwriting it.
      const seqRef = useRef(0)
      // When the panel may read again, kept as an instant rather than an interval so
      // the cadence can follow the queue (see `pollDelay`).
      const pollDueRef = useRef(restored?.pollAt ?? 0)
      const spinTimer = useRef(null)
      // The instant the countdown on screen reaches zero, so the panel re-asks the
      // Host right then instead of waiting up to a poll for the window to turn over.
      const dueRef = useRef({ at: restored?.dueAt ?? 0, fired: false })

      // A storage event can arrive late, even while waiting for another
      // window to finish an archive write. Consult the current selection.
      useLayoutEffect(() => {
        archiveIntent.current = { archiveUndo, queueAction, historySelection, blocked: staleQueue || Boolean(busy) }
      }, [archiveUndo, queueAction, historySelection, staleQueue, busy])
      const mergeArchive = next => {
        const previous = archiveSnapshot.current
        if (!next || sameArchive(next, previous)) return
        archiveSnapshot.current = next
        setArchive(next)
        const { archiveUndo: undo, historySelection: selection } = archiveIntent.current
        const undoConflict = undo && undo.keys.some(key => !next.has(key))
        const selectionConflict = selection?.size && payloadRef.current?.queue.items.some(item => {
          if (!selection.has(item.id)) return false
          const key = archiveKey(item)
          return previous.has(key) !== next.has(key)
        })
        if (undoConflict) setArchiveUndo(null)
        if (selectionConflict) {
          setHistorySelection(null)
          setQueueAction(action => action?.kind === 'history' ? null : action)
        }
        if (undoConflict || selectionConflict) showToast(t.archiveChanged, 'error')
      }
      useEffect(() => {
        const sync = event => {
          if (event?.key != null && event.key !== ARCHIVE_KEY) return
          mergeArchive(readArchive())
        }
        window.addEventListener?.('storage', sync)
        window.addEventListener?.('pageshow', sync)
        window.addEventListener?.('focus', sync)
        return () => {
          window.removeEventListener?.('storage', sync)
          window.removeEventListener?.('pageshow', sync)
          window.removeEventListener?.('focus', sync)
        }
      }, [])
      useEffect(() => {
        if (!archiveUndo) return
        const timeout = setTimeout(() => setArchiveUndo(current => current === archiveUndo ? null : current),
          Math.max(0, archiveUndo.expires - Date.now()))
        return () => clearTimeout(timeout)
      }, [archiveUndo])

      /* -- data ------------------------------------------------------- */

      const refresh = useCallback(options => {
        // A write may finish after this panel has been closed. Leave the
        // next read to the newly mounted page in that case.
        if (!mounted.current) return Promise.resolve(false)
        // A poll shares whatever read is already out. A manual refresh never does:
        // it has to describe the instant it was clicked, so a read that started
        // before the click cannot answer it — and one that lands afterwards may not
        // put the older payload back on screen either, which is what `seq` guards.
        const manual = options === true || options?.manual === true
        if (inFlight.current && !manual) return inFlight.current.promise
        const seq = ++seqRef.current
        let published = false
        const publish = ({ payload: next, anchor, pollAt, dueAt }) => {
          if (seq !== seqRef.current) return false
          const previous = payloadRef.current
          motion.current = published || options?.quiet ? null : captureMotion(panel.current, previous, next)
          payloadRef.current = next
          setPayload(next)
          setRescheduled(prev => prev && next.queue.items.some(item => item.id === prev.id &&
            item.status === 'active' && item.scheduledAt === prev.to && !item.delivery && !item.lastDelivery &&
            !item.executionActive) ? prev : null)
          setExpandedId(id => id && next.queue.items.some(item => item.id === id) ? id : '')
          if (!next.pendingCosts) {
            setArchiveUndo(current => current && undoRows(current, next) ? current : null)
            const now = Date.parse(next.window.nowUtc)
            setActivityFilter(value => value && next.queue.items.some(item =>
              taskActivity(item, false, now)?.kind === value) ? value : '')
            setQueueAction(action => {
              if (action?.kind !== 'history' || action.operation === 'changed') return action
              const rows = new Map(next.queue.items.map(item => [item.id, item]))
              for (const [id, stamp] of action.selection) {
                const row = rows.get(id)
                if (!row || historyStamp(row, taskActivity(row, false, now)?.kind) !== stamp) {
                  return { ...action, operation: 'changed' }
                }
              }
              return action
            })
          }
          // Optional data belongs to the first clock sample. A slow ledger
          // must not restart the countdown or re-open a previous confirmation.
          // The first streamed frame may have no receipts yet. Set the
          // next read from the final session state, even for an ended schedule.
          pollDueRef.current = pollAt
          if (published) return true
          published = true
          setRestored(null)
          // Don't revive an old confirmation after its target leaves the queue.
          setQueueAction(action => {
            if (action?.kind === 'clear' && action.revision !== next.queue.clearRevision) return null
            if (action?.kind === 'remove' && !next.queue.items.some(item =>
              item.id === action.id && item.removeRevision === action.revision)) return null
            if (action?.expectedUpdatedAt && !next.queue.items.some(item =>
              item.id === action.id && item.updatedAt === action.expectedUpdatedAt &&
              item.status === action.status && item.scheduledAt === action.scheduledAt &&
              !item.lastDelivery && !item.executionActive && !item.delivery &&
              (action.kind === 'advance' ? item.canAdvance : item.canRequeue))) return null
            return action
          })
          setSyncedMs(anchor)
          // Rejoining a stream must not rewind the clock to its first line.
          setNowMs(current => Math.max(current, anchor))
          setFetchError('')
          setError('')
          dueRef.current = { at: dueAt, fired: false }
          return true
        }
        const read = (async () => {
          try {
            partialListener.current?.()
            const job = memory.read({ manual, resume: options?.resume })
            // A visible panel can wait for one atomic poll update. If the
            // user switches pages mid-poll the returning panel can still
            // consume the validated schedule before the ledger is ready.
            if (job.listeners && (!payloadRef.current || options?.resume)) {
              job.listeners.add(publish)
              partialListener.current = () => job.listeners.delete(publish)
              if (job.frame) publish(job.frame)
            }
            return publish(await job.promise)
          } catch (failure) {
            if (seq !== seqRef.current) return false
            if (failure?.status === 401 || failure?.status === 403) {
              payloadRef.current = null
              setPayload(null)
              setRescheduled(null)
              setOutcome(null)
              setRestored(null)
            }
            if (payloadRef.current?.pendingCosts || payloadRef.current?.pendingChoices || payloadRef.current?.refreshingCosts) {
              const stale = payloadRef.current
              payloadRef.current = {
                ...stale, pendingCosts: false, pendingChoices: false, refreshingCosts: false,
                queue: { ...stale.queue, costsUnavailable: stale.pendingCosts },
              }
              setPayload(payloadRef.current)
            }
            // A network failure carries the browser's own English message and no
            // code, so the generic wording is the honest thing to show.
            setFetchError(failureText(t, failure))
            setQueueAction(action => action?.expectedUpdatedAt || action?.revision ? null : action)
            setNotice(current => current?.text === t.refreshed ? null : current)
            // Back off to the calm cadence: a Host that is failing should not be
            // hammered, and the panel already says it could not read.
            pollDueRef.current = Date.now() + POLL_MS
            return false
          } finally {
            if (inFlight.current?.seq === seq) {
              inFlight.current = null
              partialListener.current = null
            }
          }
        })()
        inFlight.current = { seq, promise: read }
        return read
      }, [])

      const writeAndRead = async (path, body) => {
        let reply
        try {
          reply = await requestJson(path, { method: 'POST', body })
        } catch {
          // A missing reply can follow a completed write. Reconcile once,
          // without replaying it or treating a matching read alone as success.
        }
        const snapshot = await refresh({ manual: true }) ? payloadRef.current : null
        return { reply, snapshot }
      }

      useEffect(() => {
        mounted.current = true
        if (!restored || restored.recheck || restored.reading) refresh({ quiet: true, resume: true })
        return () => {
          mounted.current = false
          partialListener.current?.()
          partialListener.current = null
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
        const preference = window.matchMedia?.(REDUCE_MOTION)
        const stopMotion = () => {
          motion.current = null
          stopPanelMotion(panel.current)
        }
        const wake = event => {
          if (document.visibilityState === 'hidden') return stopMotion()
          if (event?.type === 'pageshow' && !event.persisted) return
          const now = Date.now()
          if (now >= lastWake && now - lastWake < 400) return
          lastWake = now
          refresh({ quiet: true })
        }
        // Neither listener is assumed: the test harness runs this page against a
        // document stub that has no events at all.
        document.addEventListener?.('visibilitychange', wake)
        preference?.addEventListener?.('change', stopMotion)
        window.addEventListener?.('focus', wake)
        window.addEventListener?.('pageshow', wake)
        return () => {
          document.removeEventListener?.('visibilitychange', wake)
          preference?.removeEventListener?.('change', stopMotion)
          window.removeEventListener?.('focus', wake)
          window.removeEventListener?.('pageshow', wake)
        }
      }, [refresh])

      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(null), notice.tone === 'error' ? ERROR_NOTICE_MS : NOTICE_MS)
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

      const checkFiles = async paths => {
        const version = ++fileVersion.current
        // A timeout does not make a known missing file readable. Drop a
        // problem only when its path is removed or a check confirms success.
        const errors = new Map()
        for (const path of paths) {
          if (fileChecks?.errors?.has(path)) errors.set(path, fileChecks.errors.get(path))
        }
        if (!paths.length || !payload?.canCheckFiles) {
          setFileChecks(errors.size ? { errors, unavailable: true } : null)
          return !errors.size
        }
        setFileChecks({ checking: true, errors })
        const result = await inspectFiles(requestJson, paths, errors)
        if (version !== fileVersion.current) return false
        setFileChecks(result)
        return !result.errors.size
      }

      const readDraft = () => ({
        title, prompt, files, model, permission, effort, cwd, workspaceId, mustChooseWorkspace, pinOpen,
      })
      const loadDraft = (draft = {}) => {
        setTitle(draft.title || '')
        setPrompt(draft.prompt || '')
        setFiles(draft.files || [])
        setModel(draft.model || '')
        setEffort(draft.effort ?? null)
        setPermission(draft.permission || '')
        setCwd(draft.cwd || '')
        setWorkspaceId(draft.workspaceId || '')
        setMustChooseWorkspace(Boolean(draft.mustChooseWorkspace))
        setPinOpen(Boolean(draft.pinOpen))
      }
      const duplicateOf = item => {
        const candidates = workspaces.filter(entry => item.workspaceId
          ? entry.id === item.workspaceId && (!item.cwd || item.cwd === entry.path)
          : item.cwd && entry.path === item.cwd)
        const entry = candidates.length === 1 ? candidates[0] : null
        return {
          title: (item.editTitle ?? labelOf(item.title)).slice(0, 80), ...splitFiles(item.prompt),
          model: item.model, permission: item.permission, effort: item.reasoningEffort,
          cwd: item.cwd || entry?.path, workspaceId: item.workspaceId || entry?.id,
          mustChooseWorkspace: item.workspaceMissing || (!entry && (item.cwd || item.workspaceId || item.sessionId)),
          pinOpen: Boolean(item.model || item.permission || item.reasoningEffort),
        }
      }
      // A copied task and a follow-up must not overwrite the user's unsent new task.
      const openForm = (event, item, append = false, duplicate = false) => {
        if (checking || submitting.current) return
        const delivery = append && followupTarget(item)
        if (append && (!delivery || busy || fetchError)) return
        const key = duplicate ? 'copy:' + item.id : append ? 'followup:' + item.id : item ? 'edit:' + item.id : 'new'
        const pending = memory.pendingSubmissions.get(key)
        submission.current = pending?.submission ?? { key }
        setCheckCreation(Boolean(pending))
        setDiscarding(false)
        setFileError(false)
        formPricing.current = info?.pricingKey
        const draft = pending?.textDraft ?? (append ? {
          id: item.id, sessionId: delivery.targetSessionId, deliveredAt: delivery.deliveredAt,
          source: titleFor(item, labelOf), mode: 'valley', title: '', prompt: '', files: [],
        } : item && !duplicate ? textToEdit(item, prefix) : null)
        setTextDraft(draft)
        if (duplicate) priorDraft.current = readDraft()
        const initial = pending?.newDraft ?? (duplicate ? duplicateOf(item) : null)
        if (initial) loadDraft(initial)
        checkFiles(draft?.files ?? initial?.files ?? files)
        setRetaskId('')
        formTrigger.current = actionSource(event)
        setQueueAction(null)
        setFormError('')
        setNotice(null)
        setFormOpen(true)
        setPromptInvalid(false)
      }

      const saveText = async () => {
        if (busy || sending.current || staleQueue || editChanged || !textDraft) return
        const { id, title, originalTitle, originalPrompt, updatedAt } = textDraft
        const prompt = editedPrompt(textDraft, t)
        if (!textDraft.prompt.trim()) {
          setPromptInvalid(true)
          return
        }
        if (title === originalTitle && prompt === originalPrompt) {
          closeDialog()
          showToast(t.retaskSame)
          return
        }
        const body = JSON.stringify({
          id, expectedUpdatedAt: updatedAt,
          ...(prompt === originalPrompt ? {} : { prompt: prompt.trim() }),
          ...(title === originalTitle ? {} : { title: title.trim() }),
        })
        if (taskTooLarge(body)) return setFormError(t.tooLarge)
        sending.current = true
        setBusy('edit')
        setFormError('')
        try {
          if (textDraft.files.length && !await checkFiles(textDraft.files)) return
          const current = payloadRef.current?.queue
          if (!sameTextSource(current?.items.find(item => item.id === id), textDraft, current?.titlePrefix)) {
            setFormError(t.errors.edit_conflict)
            return
          }
          const { reply, snapshot } = await writeAndRead('/retask', body)
          if (!confirmedText(reply, snapshot, textDraft, prompt)) {
            const code = reply?.result?.code || 'edit_unconfirmed'
            recordIssue(id, code)
            if (['edit_conflict', 'ended', 'not_found'].includes(code)) {
              setTextDraft(current => current && { ...current, conflict: true })
            }
            setFormError(describeFailure(t, code, t.errors.edit_unconfirmed))
            return
          }
          setFormOpen(false)
          setTextDraft(null)
          recordIssue(id, null)
          showToast(reply.result.changed ? t.editSaved : t.retaskSame)
        } catch {
          recordIssue(id, 'edit_unconfirmed')
          setFormError(t.errors.edit_unconfirmed)
        } finally {
          sending.current = false
          setBusy('')
        }
      }

      const saveModelDefault = async reset => {
        if (busy || savingModel.current) return
        const route = reset ? '' : model || taskDefaults.model || choices?.defaultModel || ''
        const level = reset ? '' : effectiveEffort
        if (!reset && !route) return
        const fail = text => {
          // A conflicting refresh can change the implicit defaults. Keep
          // the attempted selection available to review, even in that case.
          if (!reset) {
            setModel(route)
            setEffort(level)
          }
          setFormError({ field: 'model', text })
        }
        savingModel.current = true
        setBusy('defaults')
        setNotice(null)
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
              method: 'POST', timeoutMs: 60_000, body: JSON.stringify({
                model: route, reasoningEffort: level,
                expectedModel: taskDefaults.model || '', expectedReasoningEffort: taskDefaults.reasoningEffort || '',
              }),
            })
            const updated = await refresh({ manual: true })
            const receipt = response?.result
            if (response?.ok === false && typeof receipt?.code === 'string' && receipt.code.trim()) {
              return fail(describeFailure(t, receipt.code, t.errors.defaults_save_failed))
            }
            if (!updated || !confirmedDefault(response, payloadRef.current, route, level)) return fail(t.errors.defaults_check)
            showToast(reset ? t.modelReset : t.modelSaved)
          }
          setModel('')
          setEffort(null)
        } catch {
          if (!localOnly) await refresh({ manual: true })
          fail(localOnly ? t.errors.defaults_save_failed : t.errors.defaults_check)
        } finally {
          savingModel.current = false
          setBusy('')
        }
      }

      // Reuse the ID after a transport failure only for the same payload.
      // Confirmed refusals cannot be mistaken for successful submissions.
      const submissionBody = body => {
        const attempt = submission.current
        const signature = JSON.stringify(body)
        if (attempt.signature !== signature) {
          attempt.signature = signature
          attempt.requestId = globalThis.crypto?.randomUUID?.() ?? 'vq-' + Date.now() + '-' + Math.random().toString(36).slice(2)
        }
        return JSON.stringify({ ...body, requestId: attempt.requestId })
      }
      const verifyCreation = async (serverUncertain = false) => {
        const attempt = submission.current
        if (serverUncertain) delete attempt.signature
        memory.pendingSubmissions.set(attempt.key, {
          submission: attempt, textDraft, newDraft: textDraft ? null : readDraft(),
        })
        setCheckCreation(true)
        setNotice({ tone: 'error', text: followup ? t.errors.followup_uncertain : t.errors.create_unconfirmed })
        await refresh({ manual: true })
      }

      const submitFollowup = async () => {
        if (!followup || busy || submitting.current || checkCreation || followupChanged) return
        if (!followup.prompt.trim()) return setPromptInvalid(true)
        const { id, sessionId, deliveredAt, mode } = followup
        if (mode === 'valley' && formPricing.current && info?.pricingKey !== formPricing.current) {
          formPricing.current = info?.pricingKey
          return setFormError(t.errors.pricing_changed)
        }
        const json = submissionBody({
          id, sessionId, deliveredAt, mode,
          prompt: withFiles(followup.prompt.trim(), followup.files, t.fileHeading),
          ...(mode === 'valley' ? { title: followup.title.trim(), expectedPricing: info?.pricingKey } : {}),
        })
        if (taskTooLarge(json)) return setFormError(t.tooLarge)
        submitting.current = true
        setBusy('followup')
        setFormError('')
        setPromptInvalid(false)
        try {
          if (followup.files.length && !await checkFiles(followup.files)) return
          const response = await requestJson('/followup', { method: 'POST', timeoutMs: 60_000, body: json })
          const result = response?.result
          if (result?.code === 'followup_uncertain') {
            await verifyCreation(true)
            return
          }
          if (response?.ok === false && typeof result?.code === 'string' && result.code.trim()) {
            setFormError(describeFailure(t, result.code))
            if (result.code === 'pricing_changed') {
              await refresh({ manual: true })
              formPricing.current = payloadRef.current?.window?.pricingKey
            }
            return
          }
          if (!confirmedFollowup(response, mode, items, info)) {
            await verifyCreation()
            return
          }
          setNotice({ tone: 'ok', text: mode === 'now' ? t.followupSent
            : t.followupScheduled(slotText(t, result.scheduledAtLocal, info?.nowLocal)) })
          setTextDraft(null)
          setFormOpen(false)
          if (mode === 'valley') {
            setQuery('')
            setHistorySelection(null)
            setTab('all')
            setActivityFilter('')
            setExpandedId('')
          }
          await refresh({ manual: true })
        } catch {
          // A lost response cannot tell us whether a message was accepted.
          // Keep the draft visible, and do not offer a blind second send.
          await verifyCreation()
        } finally {
          submitting.current = false
          setBusy('')
        }
      }

      const submit = async () => {
        if (busy || checkCreation || submitting.current) return
        if (workspaceFormOpen || mustChooseWorkspace) return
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
          const task = { prompt: withFiles(instructions, files, t.fileHeading) }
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
          const json = submissionBody(body)
          if (taskTooLarge(json)) return setFormError(t.tooLarge)
          if (files.length && !await checkFiles(files)) return
          const result = await requestJson('/enqueue', { method: 'POST', timeoutMs: 60_000, body: json })
          const outcome = result?.result
          if (outcome?.code === 'create_unconfirmed' || outcome?.uncertain || outcome?.unconfirmed?.length ||
              outcome?.rollbackFailed?.length || (outcome?.code && (result.ok !== false || outcome.scheduledCount > 0 || outcome.scheduled?.length))) {
            await verifyCreation(true)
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
          const first = createdTask(result, info?.timeZone)
          if (!first) {
            await verifyCreation()
            return
          }
          const when = slotText(t, first.scheduledAtLocal, info?.nowLocal)
          setNotice({ tone: 'ok', text: t.added(when) })
          loadDraft(priorDraft.current || {})
          priorDraft.current = null
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          setFormOpen(false)
          setActivityFilter('')
          setQuery('')
          setHistorySelection(null)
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

      const workspaceLocked = !formOpen || busy || checkCreation || discarding
      const openWorkspaceForm = () => {
        if (workspaceLocked) return
        setNotice(null)
        setFormError('')
        setWorkspaceFormOpen(true)
        setCwdInvalid(false)
      }

      const closeWorkspaceForm = () => {
        if (workspaceLocked || !workspaceFormOpen) return
        setFormError('')
        setWorkspaceFormOpen(false)
        setCwdInvalid(false)
        setNewWorkspacePath('')
        setNewWorkspaceName('')
      }

      const pickDirectory = async () => {
        if (workspaceLocked || !workspaceFormOpen) return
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
        if (workspaceLocked || !workspaceFormOpen || creatingWorkspace.current) return
        const target = newWorkspacePath.trim()
        if (target === '') {
          setCwdInvalid(true)
          return
        }
        creatingWorkspace.current = true
        setFormError('')
        setBusy('workspace')
        const unconfirmed = () => setFormError({ field: 'workspace', text: t.workspaceCheck })
        try {
          const result = await requestJson('/workspace', {
            method: 'POST', timeoutMs: 60_000,
            body: JSON.stringify({ path: target, title: newWorkspaceName.trim() }),
          })
          const updated = await refresh({ manual: true })
          const created = updated && confirmedWorkspace(result, target, payloadRef.current?.workspaces)
          if (!created) return unconfirmed()
          const name = typeof created.title === 'string' && created.title.trim() ? created.title : created.path
          setCwd(created.path)
          setWorkspaceId(created.id)
          setMustChooseWorkspace(false)
          setCwdInvalid(false)
          setWorkspaceFormOpen(false)
          setNewWorkspacePath('')
          setNewWorkspaceName('')
          setNotice({ tone: 'ok', workspace: true, text: result.reused ? t.workspaceReused(name) : t.workspaceCreated(name) })
        } catch (failure) {
          if (failure?.code !== 'workspace-create-failed' && failure?.code !== 'workspace-unavailable') {
            await refresh({ manual: true })
            return unconfirmed()
          }
          const base = describeFailure(t, failure.code, t.workspaceCreateFailed)
          const reason = Object.hasOwn(t.workspaceReasons, failure.reason) && t.workspaceReasons[failure.reason]
          setFormError({ field: 'workspace', text: reason ? base + ' · ' + reason : base })
        } finally {
          creatingWorkspace.current = false
          setBusy('')
        }
      }

      const selectHistory = selection => {
        setHistorySelection(selection)
        setQueueAction(null)
        setExpandedId('')
        setRetaskId('')
      }

      // Serialize the local read/modify/write across tabs when supported.
      // Never wait for a network request while holding the storage lock.
      const writeArchive = operation => {
        const run = () => {
          if (!mounted.current) return
          const stored = readArchive()
          if (!stored) return showToast(t.archiveFailed, 'error')
          mergeArchive(stored)
          return operation(stored)
        }
        const locks = window.navigator?.locks
        if (!locks?.request) return run()
        return locks.request(ARCHIVE_KEY, run).catch(() => showToast(t.archiveFailed, 'error'))
      }
      const storeArchive = (stored, records, hiding) => {
        const next = new Set(stored)
        for (const item of records) {
          if (hiding) next.add(archiveKey(item))
          else next.delete(archiveKey(item))
        }
        try {
          const encoded = JSON.stringify([...next])
          window.localStorage.setItem(ARCHIVE_KEY, encoded)
          if (window.localStorage.getItem(ARCHIVE_KEY) !== encoded) return false
          archiveSnapshot.current = next
          setArchive(next)
          setArchiveUndo(current => current && current.keys.every(key => next.has(key)) ? current : null)
          return true
        } catch {
          return false
        }
      }

      const undoArchive = event => {
        if (!archiveUndo || staleQueue || busy || payloadRef.current?.pendingCosts) return
        const trigger = event?.currentTarget
        return writeArchive(stored => restoreBatch(stored, trigger))
      }
      const restoreBatch = (stored, trigger) => {
        if (archiveIntent.current.archiveUndo !== archiveUndo || archiveIntent.current.blocked ||
            payloadRef.current?.pendingCosts) return
        const rows = undoRows(archiveUndo, payloadRef.current)
        if (!rows || !archiveUndo.keys.every(key => stored.has(key))) {
          setArchiveUndo(null)
          return showToast(t.archiveChanged, 'error')
        }
        if (!storeArchive(stored, rows, false)) return showToast(t.archiveFailed, 'error')
        resultMotion.current = captureResults(panel.current, 'undo', rows)
        // The focused Undo button disappears. Return keyboard users to the
        // restored task if they are still in History, keeping other views put.
        if (trigger && document.activeElement === trigger && view === 'list') {
          if (tab === 'ended') listOrigin.current = { id: rows[0].id, scrollTop: panel.current.scrollTop }
          else if (tab === 'archive') listJump.current = true
        }
        if (tab === 'ended' || tab === 'archive') selectHistory(null)
        showToast(t.archiveRestored(rows.length))
      }

      const confirmHistory = (operation, selected) => {
        if (operation === 'archive' || operation === 'restore') {
          return writeArchive(stored => commitHistory(operation, selected, stored))
        }
        return commitHistory(operation, selected, readArchive())
      }
      const commitHistory = async (operation, selected, stored) => {
        if (archiveIntent.current.blocked || archiveIntent.current.queueAction !== queueAction ||
            deletingHistory.current || queueAction?.operation !== operation) return
        const latest = payloadRef.current
        if (!selected.length || latest?.pendingCosts || latest?.refreshingCosts) return
        const origin = actionTrigger.current
        const finishSelection = () => {
          // A slow reply must not pull focus from search or another view.
          const active = document.activeElement
          if (origin?.isConnected && (active === document.body || active?.closest('.vq-confirm'))) listJump.current = true
          selectHistory(null)
        }
        const rows = new Map(latest.queue.items.map(item => [item.id, item]))
        for (const { id } of selected) {
          const item = rows.get(id)
          const state = item && taskActivity(item, false, Date.parse(latest.window.nowUtc))
          if (item?.status !== 'ended' || !closedActivity(state?.kind) ||
              historySelection?.get(id) !== historyStamp(item, state.kind)) {
            finishSelection()
            return showToast(t.historyChanged, 'error')
          }
        }
        if (operation === 'delete') mergeArchive(stored)
        if (stored && selected.some(item => stored.has(archiveKey(item)) !== (tab === 'archive'))) {
          finishSelection()
          return showToast(t.archiveChanged, 'error')
        }
        if (operation === 'archive' || operation === 'restore') {
          const hiding = operation === 'archive'
          if (!storeArchive(stored, selected, hiding)) return showToast(t.archiveFailed, 'error')
          if (hiding) {
            resultMotion.current = captureResults(panel.current, 'archive', selected)
            setNotice(null)
            setArchiveUndo({
              keys: selected.map(archiveKey), expires: Date.now() + UNDO_ARCHIVE_MS,
              stamps: new Map(selected.map(item => [item.id, historySelection.get(item.id)])),
              text: t.archiveSaved(selected.length), tone: 'ok',
            })
          } else {
            showToast(t.archiveRestored(selected.length))
            setTab('ended')
          }
          finishSelection()
          return
        }
        if (operation !== 'delete' || !selected.every(bulkRemovable)) return
        deletingHistory.current = true
        setBusy('history')
        try {
          const history = selected.map(item => {
            const { targetSessionId, deliveredAt } = item.delivery ?? item.lastDelivery
            return { id: item.id, updatedAt: item.updatedAt, targetSessionId, deliveredAt }
          })
          const response = await requestJson('/cancel', { method: 'POST', timeoutMs: 60_000, body: JSON.stringify({ history }) })
          const receipt = deletionReceipt(response, history.map(entry => entry.id), 'history')
          const report = recordBatch('history', selected, receipt, response?.result?.code)
          if (!receipt) return showToast(t.historyUnconfirmed, 'error')
          const deleted = receipt.deleted
          const removed = selected.filter(item => deleted.includes(item.id))
          if (tab === 'archive' && removed.length) await writeArchive(current => storeArchive(current, removed, false))
          if (removed.length === selected.length) showToast(t.historyDeleted(removed.length))
          else showPartial(report)
        } catch {
          recordBatch('history', selected, null)
          showToast(t.historyUnconfirmed, 'error')
        } finally {
          // A dropped reply can follow a successful delete. Do not offer a blind retry.
          finishSelection()
          await refresh({ manual: true })
          setBusy('')
          deletingHistory.current = false
        }
      }

      const askRemoval = (event, item) => {
        if (staleQueue || busy || (!item && !canManageQueue(view, tab, query, activityFilter))) return
        const revision = item ? item.removeRevision : payload?.queue?.clearRevision
        if (!revision) return setNotice({ tone: 'error', text: t.removalUnavailable })
        openAction(event, item ? 'remove' : 'clear', item?.id, {
          revision, ids: item ? [item.id] : payload.queue.items.filter(canClear).map(row => row.id),
        })
      }
      const removing = useRef(false)
      const cancel = async id => {
        if (removing.current || busy || staleQueue || queueAction?.kind !== 'remove' || queueAction.id !== id) return
        removing.current = true
        setQueueAction(null)
        setBusy('cancel')
        try {
          const body = JSON.stringify({ remove: { id, revision: queueAction.revision } })
          const result = await requestJson('/cancel', { method: 'POST', body })
          if (!deletionReceipt(result, queueAction.ids, 'remove')) {
            const code = result?.result?.code || 'removal_unconfirmed'
            recordIssue(id, code)
            return showToast(describeFailure(t, code), 'error')
          }
          recordIssue(id, null)
          showToast(t.cancelled)
          setExpandedId(current => current === id ? '' : current)
        } catch (failure) {
          recordIssue(id, 'request_failed')
          fail(failure, t.errors.removal_unconfirmed)
        } finally {
          // A lost reply may follow a successful write. Require a fresh review.
          await refresh({ manual: true })
          removing.current = false
          setBusy('')
        }
      }

      const flip = async (id, action) => {
        if (flipLocked || sending.current) return
        const item = items.find(entry => entry.id === id)
        if (!item || !canToggleTask(item) || item.status !== (action === 'pause' ? 'active' : 'paused')) return
        const before = { ...item }
        sending.current = true
        setBusy(action)
        setFlippingId(id)
        setRescheduled(null)
        try {
          const { reply, snapshot } = await writeAndRead('/' + action, JSON.stringify({ ids: [id] }))
          const confirmed = confirmedTransition(reply, snapshot, before, action, info)
          if (!confirmed) {
            const code = reply?.result?.code || 'edit_unconfirmed'
            recordIssue(id, code)
            return showToast(describeFailure(t, code, t.errors.edit_unconfirmed), 'error')
          }
          recordIssue(id, null)
          if (confirmed.change) setRescheduled({ id, ...confirmed.change })
          showToast(confirmed.change
            ? t.resumedMoved(slotText(t, confirmed.change.toLocal, snapshot.window?.nowLocal))
            : action === 'resume' ? t.resumed : t.paused)
        } catch {
          recordIssue(id, 'edit_unconfirmed')
          showToast(t.errors.edit_unconfirmed, 'error')
        } finally {
          sending.current = false
          setFlippingId('')
          setBusy('')
        }
      }

      const clearPending = async () => {
        if (removing.current || busy || staleQueue || queueAction?.kind !== 'clear' ||
            !canManageQueue(view, tab, query, activityFilter)) return
        removing.current = true
        setQueueAction(null)
        setBusy('clear')
        const targets = items.filter(canClear)
        try {
          const body = JSON.stringify({ clearRevision: queueAction.revision })
          const result = await requestJson('/cancel', { method: 'POST', timeoutMs: 60_000, body })
          const receipt = deletionReceipt(result, queueAction.ids, 'clear')
          const report = recordBatch('clear', targets, receipt, result?.result?.code)
          if (!receipt) return showToast(describeFailure(t, result?.result?.code, t.clearUnconfirmed), 'error')
          const { deleted, skipped } = receipt
          if (skipped.length) showPartial(report)
          else showToast(deleted.length ? t.cleared(deleted.length) : t.clearEmpty)
        } catch (failure) {
          recordBatch('clear', targets, null, failure?.code)
          fail(failure, t.clearUnconfirmed)
        } finally {
          await refresh({ manual: true })
          removing.current = false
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
          if (!validAdvancePlan(reply, item, info?.timeZone)) {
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
          if (confirmedTiming(reply, queueAction, info)) {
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

      const repairing = useRef(false)
      const repair = async () => {
        if (repairing.current || busy || staleQueue || !canManageQueue(view, tab, query, activityFilter)) return
        repairing.current = true
        setQueueAction(null)
        setBusy('repair')
        try {
          const reply = await requestJson('/repair', { method: 'POST', body: JSON.stringify({}) })
          const receipt = repairReceipt(reply, info?.timeZone, info?.nowUtc)
          const report = recordBatch('repair', items, receipt, reply?.result?.code)
          if (!receipt) return showToast(describeFailure(t, reply?.result?.code, t.repairUnconfirmed), 'error')
          const { moved, keptCount } = receipt
          if (report?.attention) showPartial(report)
          else if (moved.length) showToast(t.repaired(moved.length))
          else showToast(keptCount ? t.repairKept(keptCount) : t.repairNone)
        } catch (failure) {
          recordBatch('repair', items, null, failure?.code)
          fail(failure, t.repairUnconfirmed)
        } finally {
          await refresh({ manual: true })
          repairing.current = false
          setBusy('')
        }
      }

      const saveRetask = async id => {
        if (busy || staleQueue || sending.current) return
        const before = identitySource.current
        const current = items.find(item => item.id === id)
        if (!before || before.id !== id || !current || !canToggleTask(current) || current.followup ||
            ['status', 'scheduledAt', 'updatedAt', 'model', 'permission', 'reasoningEffort', 'sessionId']
              .some(key => current[key] !== before[key])) {
          return showToast(t.errors.edit_conflict, 'error')
        }
        const wanted = {
          id, model: draftModel, permission: draftPermission, expectedUpdatedAt: before.updatedAt,
          ...(draftEffort || before.reasoningEffort ? { reasoningEffort: draftEffort } : {}),
        }
        sending.current = true
        setBusy('retask')
        try {
          const { reply, snapshot } = await writeAndRead('/retask', JSON.stringify(wanted))
          if (!confirmedIdentity(reply, snapshot, before, wanted)) {
            const code = reply?.result?.code || 'identity_unconfirmed'
            recordIssue(id, code)
            return showToast(describeFailure(t, code, t.errors.identity_unconfirmed), 'error')
          }
          recordIssue(id, null)
          showToast(reply.result.changed ? t.retaskSaved : t.retaskSame)
          setRetaskId('')
        } catch {
          recordIssue(id, 'identity_unconfirmed')
          showToast(t.errors.identity_unconfirmed, 'error')
        } finally {
          sending.current = false
          setBusy('')
        }
      }

      const openSession = async id => {
        if (!id) return
        try {
          const workspace = ctx?.get?.('uiWorkspace')
          if (typeof workspace?.openSession !== 'function') {
            showToast(t.sessionUnavailable, 'error')
            return
          }
          const result = await workspace.openSession(id)
          if (result === false || result?.ok === false) showToast(t.sessionOpenFailed, 'error')
        } catch {
          showToast(t.sessionOpenFailed, 'error')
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
      const activeCount = liveItems.filter(item => item?.status === 'active').length

      const budget = node?.summary?.budget ?? info?.budget ?? null
      const policy = info?.policy ?? node?.policy ?? null
      const budgetUnavailable = !payload?.pendingCosts && policy?.dailyBudgetUsd > 0 && hostNumber(budget?.spentTodayUsd) === null
      const maxQueued = Number(policy?.maxQueued) || 0
      const queueFull = maxQueued > 0 && activeCount >= maxQueued
      const currentWindow = info?.insideValley ?? Boolean(info?.currentValley)

      // The Host measures this from the last few real runs and sends null when
      // nothing has finished yet; a null estimate must not become a number here.
      const measuredCost = Number(node?.estimate?.costUsd)
      const perTask = Number.isFinite(measuredCost) && measuredCost > 0 ? measuredCost : null
      const remainingMoney = hostNumber(budget?.remainingUsd) !== null ? t.footLeft(money(budget.remainingUsd, currency)) : ''
      const nextSlot = queueFull ? null : node?.nextSlot ?? null
      const nextSlotWhen = nextSlot?.atLocal ?? nextSlot?.scheduledAtLocal ?? ''
      const nextSlotText = slotText(t, nextSlotWhen, info?.nowLocal)
      const deferredStart = currentWindow && info?.currentValley?.capacityRemaining === 0 && Boolean(nextSlotText)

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
      const shiftedItem = rescheduled && items.find(item => item.id === rescheduled.id && item.scheduledAt === rescheduled.to)
      const originalDelivery = followupTarget(editingItem)
      const followupChanged = Boolean(followup && (fetchError || originalDelivery?.targetSessionId !== followup.sessionId ||
        originalDelivery?.deliveredAt !== followup.deliveredAt))
      const editChanged = Boolean(textDraft && !followup && (textDraft.conflict || !sameTextSource(editingItem, textDraft, prefix)))
      const conflict = textDraft && !followup && busy !== 'edit' && (editChanged || fetchError)
      const reloadText = async expected => {
        if (!conflict || busy || sending.current || discarding) return
        sending.current = true
        setBusy('reload')
        setFormError('')
        try {
          if (!await refresh({ manual: true }) || !expected) return
          const snapshot = payloadRef.current
          const latest = snapshot?.queue
          const rows = latest?.items.filter(item => item.id === textDraft.id)
          if (rows?.length !== 1 || !sameTextSource(rows[0], expected, latest.titlePrefix) ||
              taskActivity(rows[0], snapshot.pendingCosts, Date.parse(snapshot.window?.nowUtc))?.reason === 'overdue') {
            setFormError(t.editAgain)
            return
          }
          const loaded = textToEdit(rows[0], latest.titlePrefix)
          setTextDraft(loaded)
          setPromptInvalid(false)
          setFileError(false)
          checkFiles(loaded.files)
          showToast(t.editReloaded)
        } finally {
          sending.current = false
          setBusy('')
        }
      }
      const dismissDialog = () => {
        if (busy === 'edit' || submitting.current) return
        fileVersion.current++
        if (priorDraft.current) {
          loadDraft(priorDraft.current)
          priorDraft.current = null
        }
        setDiscarding(false)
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
      const closeDialog = () => {
        if (busy || submitting.current) return
        if (discarding) return setDiscarding(false)
        const changed = textDraft && (followup
          ? followup.prompt || followup.title || followup.files.length
          : textDraft.title !== textDraft.originalTitle || editedPrompt(textDraft, t) !== textDraft.originalPrompt)
        if (!checkCreation && (changed || priorDraft.current)) return setDiscarding(true)
        dismissDialog()
      }
      const resolveSubmission = sent => {
        if (busy || submitting.current || !checkCreation) return
        memory.pendingSubmissions.delete(submission.current.key)
        setCheckCreation(false)
        setNotice(null)
        if (sent) {
          if (!textDraft && !priorDraft.current) loadDraft()
          dismissDialog()
        }
      }

      /* -- render ----------------------------------------------------- */

      const selectedTitle = useRef(null)
      const listOrigin = useRef(null)
      const [destination, setDestination] = useState(null)
      useLayoutEffect(() => {
        const pane = panel.current
        if (!destination || !pane?.querySelectorAll) return
        const row = Array.from(pane.querySelectorAll('.vq-table .vq-trow[data-id]'))
          .find(node => node.dataset.id === destination.id)
        const trigger = row?.querySelector('.vq-task')
        if (!trigger) return focusListDestination(pane)
        trigger.focus({ preventScroll: true })
        const bounds = pane.getBoundingClientRect()
        const box = trigger.getBoundingClientRect()
        const bottom = pane.querySelector('.vq-toast[data-show="true"]')?.getBoundingClientRect().top ?? Infinity
        if (box.top < bounds.top || box.bottom > Math.min(bottom, bounds.bottom)) {
          trigger.scrollIntoView({ block: 'center', behavior: 'instant' })
        }
        const mode = motionMode(pane)
        if (mode === 'off') return
        const simple = mode === 'simple'
        const fade = [{ opacity: .25 }, { opacity: 1 }]
        const scope = destination.search && playMotion(row.closest('.vq-tbody'), 'scope', simple ? fade :
          [{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], simple ? 80 : 160)
        const marker = playMotion(row, 'locate', simple ? fade : destination.attention ? [
          { backgroundColor: 'color-mix(in srgb,var(--amber-dot) 27%,transparent)' },
          { backgroundColor: 'var(--notice)', offset: .45 }, { backgroundColor: 'transparent' },
        ] : [
          { backgroundColor: 'var(--selected)' }, { backgroundColor: 'var(--tint)', offset: .45 },
          { backgroundColor: 'transparent' },
        ], simple ? 80 : destination.attention ? 800 : 600)
        return () => {
          if (scope) scope.cancel()
          marker.cancel()
        }
      }, [destination])
      useLayoutEffect(() => {
        if (view !== 'list') return
        const origin = listOrigin.current
        if (!origin && !listJump.current) return
        listJump.current = false
        listOrigin.current = null
        if (origin && panel.current) {
          const rows = panel.current.querySelectorAll('.vq-trow[data-id]')
          const row = Array.from(rows).find(node => node.dataset.id === origin.id)
          const trigger = row?.querySelector('.vq-review-link') || row?.querySelector('.vq-task')
          if (trigger) {
            panel.current.scrollTop = origin.scrollTop
            trigger.focus({ preventScroll: true })
            const bounds = panel.current.getBoundingClientRect()
            const box = trigger.getBoundingClientRect()
            if (box.top < bounds.top || box.bottom > bounds.bottom) trigger.scrollIntoView({ block: 'nearest' })
            return
          }
        }
        focusListDestination(panel.current)
      }, [view, tab, historySelection, archive])
      useLayoutEffect(() => {
        const change = resultMotion.current
        resultMotion.current = null
        if (change && panel.current) return playResults(panel.current, change)
      }, [query, archive, view, tab])
      const switchView = (next, id = '', tabKey = 'all', filter = '') => {
        setHistorySelection(null)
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
      const returnToList = () => {
        const origin = listOrigin.current
        setQuery(origin.query)
        switchView('list', origin.expandedId, origin.tab, origin.filter)
      }
      const locateTask = (scope, id, search = false, attention = false) => {
        listOrigin.current = null
        listJump.current = false
        resultMotion.current = null
        if (!search) setQuery('')
        switchView('list', '', scope)
        setDestination({ id, search, attention })
      }
      const backdrop = { kind: palette, theme, obscured: formOpen, motionLevel }
      const header = h('header', { className: 'vq-topbar' },
        h('h1', { className: 'vq-h1', title: t.subtitle }, h(PanelMark), t.title),
        h('div', { className: 'vq-actions' },
          h(ReportLink, { t }),
          h(Appearance, { t, palette, theme, currency, choosePalette, toggleTheme, toggleCurrency,
            motionLevel, chooseMotion, alerts, setAlert, denied }),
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
            icon: formOpen ? IconClose : IconPlus, disabled: (!payload || checking) && !formOpen,
            'aria-expanded': formOpen ? 'true' : 'false',
            onClick: formOpen ? closeDialog : openForm,
          }, formOpen ? t.close : t.add)))

      // A missing snapshot is distinct from a successfully read, empty queue.
      // Later failures keep the last successful snapshot and mark its age.
      const syncWarning = fetchError ? h('section', { id: 'vq-sync-error', className: 'vq-editor vq-sync-error', role: 'alert' },
        h('div', { className: 'vq-editor-title' },
          h('span', { className: 'vq-glyph' }, h(IconInfo, { size: 18 })),
          h('div', null, h('strong', null, payload ? t.stale : t.stateUnavailable),
            h('small', null, [fetchError, lastSync && t.footSync(lastSync), payload && t.syncBeforeChanges].filter(Boolean).join(' · ')))),
        h(Button, { icon: IconRefresh, spin: spinning, onClick: manualRefresh }, t.retry)) : null
      const warning = useFold(Boolean(fetchError), syncWarning)
      const undo = archiveUndo && Date.now() < archiveUndo.expires ? archiveUndo : null
      const message = error
        ? h('p', { className: 'vq-msg', 'data-tone': 'error', role: 'alert' }, error)
        : loading ? h(QueueSkeleton, { t }) : (busy && !formOpen)
          ? h('p', { className: 'vq-msg', role: 'status' }, t.batchPending[busy] || t.working)
          : null

      return h('div', {
        className: 'vq-page', ref: panel,
        'data-theme': theme,
        'data-palette': palette, 'data-motion': motionLevel,
        'aria-busy': busy || loading ? 'true' : 'false',
      },
        h('div', { className: 'vq-app' },
          header,
          warning.content ? warning.wrap(warning.content) : null,
          message,
          payload ? h(QueueSummary, {
            backdrop,
            t, info, nextSlotText, deferredStart, nowMs: displayNow, syncedMs, budget, dailyBudgetUsd: policy?.dailyBudgetUsd,
            items, activeCount, pausedCount: liveItems.length - activeCount, perTask,
            pendingCosts: payload.pendingCosts, costsUnavailable: node?.costsUnavailable, estimate: node?.estimate,
            onRefresh: async options => await refresh(options) ? payloadRef.current : null,
            onBudgetSaved: text => setNotice({ text, tone: 'ok', budget: true }),
            currency, requestJson, readOnly: checking,
          }) : null,
          payload && h(PriceChanges, { t, info, items, labelOf }),
          payload && h(QueueTable, {
            t,
            dispatchSettings: {
              dispatch: node?.dispatch, writeAndRead, sending, onToast: showToast, stale: staleQueue, busy: staleQueue || Boolean(busy),
              onOpen: () => setNotice(prev => prev?.text === t.refreshed ? null : prev),
              pending: busy === 'dispatch', setPending: saving => setBusy(saving ? 'dispatch' : ''),
              shift: shiftedItem && !staleQueue ? rescheduled : null,
              shiftTitle: shiftedItem && titleFor(shiftedItem, labelOf), onDismissShift: () => setRescheduled(null),
            },
            items, folderGroups, view, selectedTitle, fromList: Boolean(listOrigin.current),
            onScope: (scope, id) => locateTask(scope, id, true),
            outcome, onLocate: (scope, id, attention) => locateTask(scope, id, false, attention),
            onDismissOutcome: () => setOutcome(null),
            // Only a real view change resets filters, selection and open editors.
            // Explicit jumps to history or a task still use switchView directly.
            onView: next => {
              if (next === view) return
              if (next === 'list' && listOrigin.current) return returnToList()
              switchView(next)
            },
            onList: (key, filter) => {
              listOrigin.current = null
              listJump.current = true
              setQuery('')
              switchView('list', '', key, filter)
            },
            onInspect: id => {
              if (view === 'list' && id) {
                listOrigin.current = { id, tab, query, filter: activityFilter, expandedId, scrollTop: panel.current?.scrollTop ?? 0 }
              } else if (!id && listOrigin.current) return returnToList()
              else if (id && id !== listOrigin.current?.id) listOrigin.current = null
              if (!id) selectedTitle.current?.focus()
              switchView('timeline', id)
            },
            live: liveItems, pendingChoices: payload.pendingChoices,
            hostNow: Date.parse(info?.nowUtc), pendingCosts: payload.pendingCosts, activityFilter,
            onFilter: value => { selectHistory(null); setTab('all'); setActivityFilter(value) },
            query, archive, selection: historySelection,
            onQuery: value => {
              if (searchTerms(value).join(' ') !== searchTerms(query).join(' ')) {
                resultMotion.current = captureResults(panel.current, 'search')
                listOrigin.current = null
                selectHistory(null)
              }
              setQuery(value)
            },
            onSelectHistory: selectHistory, onConfirmHistory: confirmHistory,
            historyAction: queueAction?.kind === 'history' ? queueAction.operation : '',
            onAskHistory: (event, operation) => openAction(event, 'history', '', { operation, selection: historySelection }),
            tab,
            endedOpen,
            nowLocal,
            stale: staleQueue,
            busy: checking || Boolean(busy),
            labelOf,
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
            currency,
            clearing: queueAction?.kind === 'clear',
            onDismiss: dismissAction,
            onTab: key => {
              if (key === tab && !activityFilter) return
              selectHistory(null)
              setActivityFilter('')
              setTab(key)
            },
            onToggleEnded: () => { setQueueAction(null); setEndedOpen(!endedOpen) },
            onToggleDetail: id => { setQueueAction(null); setExpandedId(expandedId === id ? '' : id) },
            onFlip: flip, flipLocked, flippingId, savingIdentity: busy === 'retask',
            onAskCancel: (item, event) => askRemoval(event, item),
            onAskCancelBack: dismissAction,
            onCancel: cancel,
            onOpenSession: openSession,
            onEditText: (item, event) => openForm(event, item),
            onFollowup: (event, item) => openForm(event, item, true),
            onDuplicate: (event, item) => openForm(event, item, false, true),
            onRetask: (id, event) => {
              setQueueAction(null)
              retaskTrigger.current = event?.currentTarget
              const item = items.find(entry => entry?.id === id)
              identitySource.current = item && { ...item }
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
            onAskClear: event => askRemoval(event),
            onConfirmClear: clearPending,
            onAdd: checking ? undefined : openForm,
          }),
          payload && h('footer', { className: 'vq-foot-side' },
            h(SyncStatus, { t, failed: Boolean(fetchError), checking: checking || Boolean(payload?.refreshingCosts),
              rate: pollDelay(payload) / 1000 }),
            h('span', { className: 'vq-sync' }, t.footSync(lastSync || '--:--:--'))),
        ),
        h(TaskDialog, {
          backdrop,
          open: formOpen,
          trigger: formTrigger.current,
          duplicate: Boolean(priorDraft.current),
          mustChooseWorkspace,
          discarding, onKeep: () => setDiscarding(false), onDiscard: dismissDialog,
          checkCreation, onResolve: resolveSubmission,
          submitting: busy === 'edit' || busy === 'followup' || busy === 'enqueue',
          savingDefault: busy === 'defaults', creatingWorkspace: busy === 'workspace',
          failedField: formError?.field, workspaceConfirmed: notice?.workspace,
          editing: followup ? null : textDraft,
          conflict: conflict ? {
            latest: !staleQueue && editingItem ? textToEdit(editingItem, prefix) : null,
            available: !staleQueue && Boolean(editingItem && canToggleTask(editingItem) &&
              taskActivity(editingItem, payload?.pendingCosts, Date.parse(info?.nowUtc))?.reason !== 'overdue'),
            loading: busy === 'reload', onReload: reloadText, retry: fetchError ? () => reloadText(null) : null,
          } : null,
          followup,
          onFollowupMode: mode => {
            if (busy || checkCreation) return
            setTextDraft(draft => ({ ...draft, mode }))
            setFormError('')
          },
          info, holiday: nextSlot?.holiday,
          locked: editChanged || (textDraft && !followup && staleQueue) || followupChanged || checkCreation,
          t,
          title: textDraft?.title ?? title,
          prompt: textDraft?.prompt ?? prompt,
          files: textDraft?.files ?? files, fileError, onFileError: setFileError,
          fileChecks, recheck: payload?.canCheckFiles ? checkFiles : null,
          onFiles: next => {
            if (textDraft) setTextDraft(prev => ({ ...prev, files: next }))
            else setFiles(next)
            checkFiles(next)
            if (formError) setFormError('')
          },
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
          footerText: textDraft && !followup ? shortTaskId(textDraft.id) : remainingMoney,
          feedback: checkCreation ? { tone: 'error', text: followup ? t.errors.followup_uncertain : t.errors.create_unconfirmed }
            : followupChanged ? { tone: 'error', text: fetchError ? t.syncFailed : t.errors.followup_changed }
            : busy === 'reload' ? { tone: 'info', text: t.working }
            : conflict && editChanged ? { tone: 'error', text: formError === t.editAgain ? formError : t.editChanged }
            : textDraft && !followup && staleQueue ? { tone: 'error', text: formError || t.syncFailed }
            : formError || ((!textDraft || followup) && budgetUnavailable)
            ? { tone: 'error', text: formError?.text || formError || t.errors.budget_unavailable }
            : notice,
          onEdit: () => { if (formError) setFormError('') },
          nextSlotText: textDraft && !followup ? textDraft.status === 'paused' ? t.statusPaused : slotText(t, textDraft.scheduledAtLocal, nowLocal) : nextSlotText,
          queueFull, deferredStart,
          estimatePerTask: perTask === null ? '' : estimatedMoney(perTask, currency),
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
            if (notice?.workspace) setNotice(null)
            setCwd(path)
            setWorkspaceId(id)
            setMustChooseWorkspace(false)
            setFormError('')
          },
          onOpenWorkspaceForm: openWorkspaceForm,
          onCancelWorkspace: closeWorkspaceForm,
          onNewWorkspacePath: value => { setNewWorkspacePath(value); if (cwdInvalid) setCwdInvalid(false) },
          onNewWorkspaceName: setNewWorkspaceName,
          onPickDirectory: pickDirectory,
          onCreateWorkspace: createWorkspace,
          onTogglePin: () => setPinOpen(!pinOpen),
          onSubmit: () => {
            if (fileError || fileChecks?.errors?.size || fileChecks?.checking || discarding || checkCreation || busy) return
            return followup ? submitFollowup() : textDraft ? saveText() : submit()
          },
          onClose: closeDialog,
        }),
        h('div', { className: 'vq-toast-anchor' },
          h(Toast, { t, notice: formOpen ? null : notice || undo || taskAlert, alert: !notice && !undo,
            undo: !formOpen && undo, onUndo: undoArchive,
            locked: staleQueue || Boolean(busy) || payload?.pendingCosts })),
      )
    }

    return {
      /* The sidebar resolves the panel label inside its locale subscriber, so
         reading ctx.locale without declaring the service would throw there and
         leave the row unrendered ("cannot get property locale without inject"). */
      inject: ['slots', 'locale'],
      apply(ctx) {
        const memory = createPanelMemory(ctx)
        ctx.effect(memory.start)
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
          inject: () => ({ ctx, memory }),
        }, ValleyQueuePage))
      },
    }
  },
})
;
