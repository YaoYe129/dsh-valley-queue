# <img src="icon.svg" width="38" height="38" alt="" align="top"> 谷价队列

[English](README.en.md) · [配置](#配置) · [对话工具](#对话工具) · [反馈问题](#反馈问题) · [更新记录](CHANGELOG.md) · [MIT 许可](LICENSE)

把适合稍后处理的任务交给 DeepSeek Harness（DSH）。插件按谷价时间寻找空位，错开启动，每项任务使用独立会话。你可以提前看排期、选择工作区和执行身份，投递后从队列打开对应会话。

![海岛深色面板，展示谷价倒计时、预计启动时间、七日花费和任务列表](docs/panel-dark.png)

> **请保持宿主运行。** 谷价窗口决定预计启动时间。长任务可能持续到峰价时段，预算和收尾提醒都不会强制终止运行中的会话。

## 安装

插件要求 Node.js 20 或更高版本，兼容的 DSH 版本范围为 `>=0.2.2-rc.5 <0.4.0-0`。运行宿主时还需满足该版本 DSH 的 Node.js 要求。侧栏面板随插件提供，无需单独构建前端。

**在 Harness 中安装**　打开「插件 → 添加插件」，将下面的内容粘贴到「包名」框，点击「安装」。按提示启用插件或重新加载宿主。

```text
dsh-valley-queue
```

包名会安装当前正式版。要固定版本，可填 `dsh-valley-queue@0.14.1`。若安装源尚未同步，将下面的发行包地址粘贴到同一栏。

```text
https://github.com/YaoYe129/dsh-valley-queue/releases/download/v0.14.1/dsh-valley-queue-0.14.1.tgz
```

也可以从 [GitHub 发行页](https://github.com/YaoYe129/dsh-valley-queue/releases/tag/v0.14.1)下载安装包，填写文件的绝对路径，无需解压。要试用主分支代码，填入 `git+https://github.com/YaoYe129/dsh-valley-queue.git`。

**使用命令行**　以下命令安装到 Web 配置。若使用自定义配置，请将 `web` 改为对应名称。

```sh
dsh plugin --profile web add dsh-valley-queue
```

<details>
<summary>从源码打包安装</summary>

在项目根目录运行以下命令。

```sh
npm test
npm pack
dsh plugin --profile web add "$PWD/dsh-valley-queue-0.14.1.tgz"
```

</details>

可选的 `dsh-cost-meter` 提供价表和费用数据。插件默认读取它的峰价表，读取失败时使用配置里的备用时段，初始值为北京时间 **00:30–08:30**。首次使用请核对「价段与花费」中的来源和时区是否符合实际计费规则。

## 第一个任务

1. 打开「谷价队列」，查看现在加入的预计开始时间和剩余位置。
2. 点击「加入任务」，写下完整的任务内容。名称留空时自动取内容首行。新会话看不到当前对话，请写明所需路径、限制和验收标准。
3. 确认工作区的实际目录、模型和权限，点击「排入队列」，或在内容框按 `Ctrl / ⌘ + Enter`。
4. 在「未执行」中查看等待和暂停项。投递后展开详情并打开目标会话核对结果。投递回执只表示宿主已发出任务。

也可以直接在对话中提出请求。

> 帮我预览两项谷价任务。第一项读取项目最近一周的变更，整理发布说明草稿。第二项运行已有测试，列出失败用例和复现命令。两项都不要提交代码，等我确认排期后再加入。

<details>
<summary>查看加入任务、工作区和执行身份</summary>

![任务录入和执行身份选择，使用示例目录](docs/panel-form.png)

</details>

## 界面

海岛是默认配色，浅色显示日光海岸，深色显示月下椰林。点击顶部色样可改为极光或晚霞。极光在雪峰上方铺开光带，晚霞深色在山间留下一轮落日。主面板和「加入任务」弹窗会一起切换。明暗模式、配色和显示货币分别保存在本机。下图均采用虚拟任务及示例账单。

<details>
<summary>展开三种配色的深色和浅色预览</summary>

| 配色 | 深色 | 浅色 |
| --- | --- | --- |
| 海岛 | ![海岛深色](docs/panel-dark.png) | ![海岛浅色](docs/panel-light.png) |
| 极光 | ![极光深色](docs/panel-aurora-dark.png) | ![极光浅色](docs/panel-aurora-light.png) |
| 晚霞 | ![晚霞深色](docs/panel-sunset-dark.png) | ![晚霞浅色](docs/panel-sunset-light.png) |

</details>

面板优先显示队列、工作区和谷价时间。账单、回执和执行身份选项随后加载，填写中的内容会保留。可以在页脚查看上次同步时间，数据异常时点顶部「刷新」。

<details>
<summary>面板如何与宿主通信</summary>

面板使用本机同源接口 `/api/valley-queue/`。普通 `GET state` 返回完整 JSON。首次打开面板时，如果宿主支持 `application/x-ndjson`，第一行返回队列、窗口、工作区和任务默认值，之后的 `choices` 与 `costs` 按就绪顺序抵达，各自等待最多 4 秒。提交任务时会重新检查预算和容量。

`POST enqueue`、`preview`、`repair`、`budget`、`retask`、`pause`、`resume` 和 `cancel` 与对应工具共用执行逻辑。`workspace` 和 `pick-directory` 依赖宿主提供工作区和目录选择服务。

</details>

## 反馈问题

点击面板顶部的「反馈问题」打开 GitHub 表单。队列读取失败时入口仍可用。如果插件无法安装或面板打不开，可以直接[填写问题表单](https://github.com/YaoYe129/dsh-valley-queue/issues/new?template=bug_report.yml)。

从面板打开时，链接只预填插件版本。登录 GitHub 后，用中文或英文写明 Harness 版本、操作步骤、预期结果和实际结果。只有你在 GitHub 上提交后才会公开。请先从截图和日志中移除密钥、账号、路径和任务内容。

[使用疑问和改进建议](https://github.com/YaoYe129/dsh-valley-queue/discussions)可以发到讨论区。安全漏洞请[私下报告](https://github.com/YaoYe129/dsh-valley-queue/security/advisories/new)。

## 排期与费用

- **连续谷价只预留一次。** 若 08:30 转入峰价，默认最晚启动时间是 08:15。相邻或重叠规则按连续谷价计算余量，单个时段的数量上限仍独立生效。若启用收尾提醒，插件在 08:25 左右向本段谷价内已投递且确认仍在运行的会话各提醒一次。错过提醒、状态不明或自动价表不可用时跳过。
- **排期可以调整。** 暂停会释放位置，恢复时先检查原时间，必要时往后顺延。启用插件、价表变化或手动重排时，插件保留有效预约，处理过期、冲突和不符合谷价规则的等待任务。无法安排时保留原记录并报告原因。休眠、离线或宿主投递延迟都可能影响实际开始时间。
- **执行身份跟随任务。** 工作目录和 Agent 预设依次取单项任务、批量请求、插件配置和发起会话的值。侧栏没有发起会话，最后使用宿主默认值。指定模型或权限时会预建会话，其他任务到点新建会话。若宿主重启后丢失预建会话，请在执行前核对目标。
- **预算用于入队检查。** 默认关闭。启用后读取宿主今天的总花费，并根据最近最多 5 个已完成且有正数账单的样本估算本批费用。没有样本时只核对已花金额。无法读取今日账单时暂缓新任务入队。已排队及正在执行的任务仍会继续，最终金额以实际结算为准。
- **七日图按投递日统计。** 图表只统计保留的队列记录，与宿主今日总花费的范围不同。回执可缓存约 20 秒。部分账单缺失时显示已知金额。预算以美元为单位，人民币按固定 1 美元兑 7.2 元折算。
- **删除前确认范围。** 清空未执行只处理尚未投递的等待和暂停任务。删除已结束记录会保留会话，但可能影响图表及均价。只有能确认由当前实例预建、空白、空闲且无其他预约引用的会话，才会在取消或回滚时尝试归档。

## 配置

默认配置见 [cordis.patch.yml](cordis.patch.yml)。需要自定义时间时，将下列字段写入插件的 `config` 配置并重新启用。只改 `windows` 仍可能被自动价表覆盖。

```yaml
windowsSource: config
timeZone: Asia/Shanghai
windows:
  - start: '00:30'
    end: '08:30'
    weekdays: [1, 2, 3, 4, 5]
  - start: '00:00'
    end: '00:00'
    weekdays: [6, 7]
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `timeZone` | `Asia/Shanghai` | 界面显示与自定义窗口使用的 IANA 时区。自动价表可使用独立计算时区。 |
| `windows` | `00:30–08:30` | 自定义或备用时段。支持多段及非零秒数，结束不晚于开始表示跨午夜。 |
| `windows[].weekdays` | `[]` | 星期一至星期日用 1–7 表示，留空代表每天。 |
| `windowsSource` | `costMeter` | 每分钟读取宿主价表。设为 `config` 后只使用手写时段。 |
| `staggerSeconds` | `300` | 两个启动时间之间的最小间隔，跨批次同样生效。 |
| `minLeadSeconds` | `60` | 从提交到首次启动的最短准备时间。 |
| `minWindowRemainingSeconds` | `900` | 启动后至少还需多少秒连续谷价。设为 0 可关闭额外预留。 |
| `maxTasks` | `20` | 单次入队上限，最多 50 项。 |
| `maxPerWindow` | `0` | 同一时段内各批次共享的上限。0 表示按空闲时间计算。 |
| `maxQueued` | `40` | 等待总数上限。暂停及结束项不占名额。 |
| `maxTasksPerDay` | `0` | 每日新增上限，0 关闭。恢复任务不重复计算。 |
| `dailyBudgetUsd` | `0` | 每日美元预算，0 关闭。启用时需要可读取的今日账单。 |
| `defaultModel` | `''` | 用 `provider/model` 指定默认模型，留空跟随宿主。 |
| `defaultPermission` | `''` | 宿主权限预设名，留空跟随宿主。 |
| `windowEndReminder` | `false` | 可选的收尾消息，在实际谷价结束前约 5 分钟发送。 |
| `repairOnStart` | `true` | 启用时检查和重排失效的等待任务。 |
| `repairOnWindowChange` | `true` | 价表实际变动后重新核对排期。 |
| `titlePrefix` | `【谷价】` | 识别本队列任务的标题前缀。多个实例应分别设置不重叠的前缀。 |
| `titlePrefixHistory` | `[]` | 本队列曾使用的前缀列表。改名时显式填写，避免旧任务失去管理。 |
| `cwd` | `''` | 新任务的默认工作目录。 |
| `agentPreset` | `''` | 新会话的默认 Agent 预设。 |

**升级或运行多个实例时请检查前缀。** 任务归属按标题前缀识别。每个实例只认当前前缀及 `titlePrefixHistory` 中明确列出的旧前缀。请避免同名或彼此包含的前缀。更换前缀前，先把本队列原有前缀加入历史列表。手动改动任务标题及末尾的身份标记可能影响识别。

## 对话工具

| 工具 | 用途 |
| --- | --- |
| `valley_window` | 检查时区、价表来源、当前及下个时段、可用位置和预算。 |
| `valley_options` | 列出宿主提供的模型、供应商和权限预设。 |
| `valley_preview` | 用 `count` 试排 1–50 项。查看 `slots`、`shortfall`、`requiredBatches` 和 `admissionRefused`。 |
| `valley_enqueue` | 传入 `tasks` 数组。每项需要 `prompt`，可选 `title`、`cwd`、`agentPreset`、`model` 和 `permission`。 |
| `valley_queue` | 默认列出等待项。传 `active: false` 包含暂停和历史项，`detail: true` 附带任务说明。 |
| `valley_pause` | 按 `ids` 暂停并释放名额。 |
| `valley_resume` | 按 `ids` 顺序恢复，原位被占时只向后排。 |
| `valley_retask` | 传 `id` 和要改的 `model` 或 `permission`。省略字段保持原值，空串恢复宿主默认值。 |
| `valley_cancel` | 按 `ids` 删除指定定时记录。`all: true` 只清空未投递的等待和暂停任务。 |
| `valley_repair` | 核对等待任务，可用 `ids` 限定范围。查看移动和未能安排的任务。 |
| `valley_budget` | 无参数读取。`dailyBudgetUsd` 为临时美元额度，`0` 关闭，`null` 恢复配置。 |

### 处理异常

- 数量或预算检查未通过时整批拒绝。可用时间不足时按输入顺序安排能放下的任务，最多向后查找 14 个窗口。`scheduled` 和 `unscheduled` 中的 `taskNumber` 从 1 开始，只需重试未安排项。
- 发生 `schedule_failed` 时，查看 `rolledBack` 和 `rollbackFailed`，先核对尚未确认撤回的编号，避免重复提交。每日新增计数在运行时保留当天最高值，重载后依靠仍存在的记录恢复。
- 改模型或权限时，插件会检查定时记录的版本。遇到 `edit_conflict` 请刷新。单项写入失败时会尝试恢复原值。若出现 `identity_unconfirmed`，请在执行前核对目标会话，避免盲目重试。

## 卸载与开发

停用或移除插件后，DSH 持久化的定时任务仍会保留。若希望停止投递，请先取消未执行任务，或在宿主的定时任务页逐项处理。

`npm test` 运行本地测试。`npm run pack:check` 检查发布文件。维护说明见 [贡献指南](CONTRIBUTING.md)，安全问题请按 [安全说明](SECURITY.md) 私下报告。
