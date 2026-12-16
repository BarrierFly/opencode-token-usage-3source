<h1 align="center">opencode-token-usage</h1>

<p align="center">在 OpenCode 2 中查看 token 用量、上下文窗口、估算费用与实时性能。</p>

<p align="center">
  <a href="https://github.com/BarrierFly/opencode-token-usage-3source" target="_blank" rel="noopener noreferrer"><img alt="GitHub" src="https://img.shields.io/badge/github-BarrierFly%2Fopencode--token--usage--3source-181717?style=flat-square&logo=github" /></a>
  <a href="https://github.com/BarrierFly/opencode-token-usage-3source/stargazers" target="_blank" rel="noopener noreferrer"><img alt="GitHub stars" src="https://img.shields.io/github/stars/BarrierFly/opencode-token-usage-3source?style=flat-square&logo=github" /></a>
  <a href="https://opencode.ai/" target="_blank" rel="noopener noreferrer"><img alt="OpenCode 2" src="https://img.shields.io/badge/OpenCode-2-5A67D8?style=flat-square" /></a>
  <a href="https://github.com/BarrierFly/opencode-token-usage-3source/actions/workflows/publish.yml" target="_blank" rel="noopener noreferrer"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/BarrierFly/opencode-token-usage-3source/publish.yml?style=flat-square&branch=main&label=ci" /></a>
  <a href="LICENSE" target="_blank" rel="noopener noreferrer"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-yellow?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <strong>简体中文</strong>
</p>

[![OpenCode Token Usage 插件预览](https://raw.githubusercontent.com/BarrierFly/opencode-token-usage-3source/main/docs/assets/opencode-token-usage-preview.webp)](https://github.com/BarrierFly/opencode-token-usage-3source)

### 安装

需要 **OpenCode 2** 和 **Node.js 22+**。已验证宿主版本及 OpenTUI 引擎限制见[兼容性](#兼容性)。

本 fork 不发布到 npm。安装方式是克隆仓库、构建，再把检出目录作为本地插件目录交给 OpenCode：

```bash
git clone https://github.com/BarrierFly/opencode-token-usage-3source.git
cd opencode-token-usage-3source
npm ci
npm run build
```

把检出目录的**绝对路径**加入项目 `opencode.json` 或 `opencode.jsonc` 的 `plugins`（想在所有项目生效则写进 `~/.config/opencode/opencode.jsonc`）：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/absolute/path/to/opencode-token-usage-3source"
  ]
}
```

然后重启 OpenCode。带 `package.json` 且包含 `name` 与 `exports` 的本地插件目录，会像已发布包一样解析 `.`（服务端）与 `./tui` 两个入口，不需要额外的包装文件。修改源码后需重新运行 `npm run build`，再重启 OpenCode（或执行 `opencode service restart`）以加载新构建。

`npm ci` 安装依赖但不会自动构建，随后需运行 `npm run build` 生成 `dist/`。首次构建需要可访问 npm 以获取构建依赖。若缺少 `dist/`，OpenCode 会为该目录记录加载失败，而不是显示面板。

### 项目简介

**opencode-token-usage** 是一个面向 OpenCode 2 的社区插件，在终端界面中展示 token 用量、上下文窗口占用、估算费用和性能指标。

无需离开当前对话，就能了解：当前会话及其子代理消耗了多少 token、上下文窗口还剩多少空间，以及各模型的估算费用分布。

### 主要特点

- **会话树用量汇总：** 统计整棵会话树的输入、输出、推理和缓存 token，包含未打开的子代理，避免重复计算分叉继承历史。
- **上下文可见：** 查看当前会话的上下文占用、最近一次已上报请求及提示词构成估算。
- **三口径估算费用：** 分别用 OpenCode 当前解析的价格表、插件内置价格快照和你配置的自定义价格，对每次调用独立计价，显示为 `$0.00/$0.00/$0.00`。估算费用不等于提供商账单。
- **性能一目了然：** 查看每秒 token 数（TPS）、首 token 时间（TTFT）及当前会话自身的对话耗时。TPS 和已耗时的估算值以 `~` 标记。
- **原生终端界面：** 主会话使用侧边栏，子代理视图保留单行摘要，按需打开完整面板。
- **按需查看详情：** 通过 `/token-usage` 切换紧凑／详细统计，查看各模型的用量与费率，不向模型发送提示词。

---

### 快速上手

1. **查看用量：** 打开会话。终端足够宽且 `session.sidebar` 设为 `auto` 时，原生侧边栏会显示 **Token Usage** 面板。
2. **展开详情：** 输入 `/token-usage`，或左键点击面板的 **Token Usage** 标题。按 `d` 切换紧凑／详细模式，按 Escape 关闭；打开详情不会向模型发送提示词。
3. **查看子代理：** 在子代理视图中，点击输入区上方的实时摘要可打开完整面板，关闭面板不会中断子代理。

精确统计口径及边界情况见[详细用量](#详细用量)、[指标](#指标)和[价格来源与限制](docs/pricing.md)。

关于安装、费用、子代理、推理速度及隐私的常见问题，见 [FAQ](docs/faq.zh-CN.md)。

### 其他安装方式

**仅加载终端入口。** 连接远程服务器时，把同一个本地目录加入本机 `~/.config/opencode/cli.json` 的 `plugins`，只加载终端入口；配置路径遵循 `XDG_CONFIG_HOME`。

**相对路径。** 以 `./` 开头的路径相对包含它的配置文件解析，适合把检出目录放在正在开发的仓库内：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./vendor/opencode-token-usage-3source"]
}
```

**检出目录放在别处。** 在任意位置构建一次，让所有项目都指向这个绝对路径；拉取更新后重新构建并重启生效。配置的本地路径必须是目录，不能是单个文件。

### 兼容性

需要 Node.js 22+（见[开发](#开发)中的 OpenTUI 引擎说明）。使用 SDK **2.3.0** 的完整打包集成检查已在四个固定宿主上通过：**2.0.28**（最低兼容版本）、**2.1.4** 与 **2.2.7**（中间各 minor 系列的最后一个稳定版）、**2.3.0**（与 SDK 对应）。CI 还会在运行时解析 npm 最近三个稳定版本（当前为 **2.4.1**–**2.4.3**），并与固定集合去重。固定宿主失败会阻止 npm 发布；最新稳定版失败单独报告，不阻塞发布。此前 SDK／发布组合曾验证 2.0.9–2.0.11、2.0.22、2.0.24、2.0.26 和 2.1.2；这些历史结果不代表已验证当前 SDK 的兼容性。已测试组合及边界见[验证记录](docs/verification.md)。

从 **0.4.24** 起，插件使用 `/token-usage` 打开详情，`/usage` 留给 OpenCode 原生命令。TTFT 与历史 TPS 在可用时优先采用原生首 token 时间，旧宿主保留回退。

OpenCode **2.3.0 现已通过完整检查**，包含插件详情与原生 `/usage` 共存、原生性能计时、历史恢复、子代理、分叉和压缩。此前 6,350 与 5,080 的差异来自旧夹具假设：后台子代理完成会触发父会话额外调用一次模型。冒烟现按实际模拟提供商请求独立核验总量。

### 详细用量

在会话中输入 `/token-usage`，或左键点击侧边栏的 **Token Usage** 标题，可打开同一个居中原生弹窗，查看当前会话树的 token 总量，以及按消息实际模型汇总的估算费用。弹窗默认紧凑模式。使用 ↑/↓、Page Up/Down、Home/End 滚动，按 `d` 切换紧凑／详细数字并查看模型费率，按 Escape 或点击 **esc** 关闭。两个入口均不会向模型发送消息。侧边栏其他统计行仍可选择、复制，拖选文字不会打开弹窗。

为避免与 OpenCode 原生 `/usage` 冲突，插件命令在所有支持的宿主上统一从 `/usage` 改为 `/token-usage`，不保留旧名称别名。也可通过命令面板中的 **Token usage** 打开。

子代理视图中的摘要格式为 `Token Usage · Context … · Total … · Cost … · Time … · TPS …`。Time 仅累计被查看子代理自身每轮原生显示的对话耗时，token 总量和费用仍统计整棵树。窄终端会省略优先级较低的字段，在 Time 未隐藏时优先保留它，且不增加第二行。缺失数据仍显示不可用，不会被当作零，摘要也不提示快捷键。点击后打开较小的弹窗，按侧边栏原有行序展示精确数值（包括 Steps、TPS、TTFT 和 Run Time）；关闭时不会为完整面板预留高度。Run Time 显示时，在侧边栏及该弹窗中均为最后一行。

弹窗分为五个区域，统计口径互相独立：

| 区域 | 内容 |
| --- | --- |
| Context Window | 已用 / 上限、占活动模型上下文上限的百分比，并带占用条 |
| Last Request | 被查看会话最近一次已上报调用的五类 token 与缓存命中率 |
| Context Breakdown | 提示词构成估算，按占比降序排列并带条形图 |
| Session | 全树汇总：steps、calls、tokens、缓存率与费用（紧凑模式为单行，详细模式逐类展开）；当前活动模型的自定义 `Discount` 时段与倍率行及其 `Next` 下一次变化行；独立的 `Run Time (this session)` 行仅累计被查看会话每轮原生显示的对话耗时 |
| By Model | 各模型的 tokens、calls 与费用，按费用降序；详细模式显示用于估算各模型费用的费率 |

标题下方一行注明会话与当前活动模型，正文不再重复模型名。紧凑模式使用 `K`/`M` 缩写（`812`、`139.4K`、`3.70M`），隐藏零值行，并把 Context Breakdown 中的两类工具合并为一行 `Tools`；详细模式显示精确数字、零值行及 `System Tools` / `MCP Tools` 拆分。侧边栏仍使用精确数字和原有布局。

费用使用三个互相独立的口径，按 **OpenCode 价格表／插件内置快照／自定义价格** 的顺序以 `/` 连接：`$0.00/$0.00/$0.00`。每个口径独立为每条已记录调用计价，因此同一条调用可能只有其中一个口径能给出金额。某个口径对所有调用都无法计价时显示带单位的缺失标记 `-`（美元口径为 `$-`，自定义口径沿用其单位，如 `￥-`）；只对部分调用计价时保留已知小计，并在该口径数字后加 `+`（例如 `$1.00+/$0.00/$0.00`）。详细模式下，By Model 按口径列出每一组实际采用的费率（每个分类费率单独一行），并分别统计各口径无法计价的调用数。自定义金额使用配置的单位模板（`$0.00`、`￥0.00`、`0.00 credits`、仅数字，或显式占位符 `{amount}`）；被折扣/加价改变时，其后以删除线显示未折扣原价。这些是当前对已记录调用的估算，不是历史提供商账单。

**Context Window** 需要已上报用量和有效的活动模型上下文上限。**Last Request** 展示所选 assistant 调用的实测 token，上限未知或来源估算不可用时仍可显示。其时间取自同一条消息，依次选用有效的流式结束、完成、创建时间；均不可用时隐藏时间。请求选择遵循被查看会话的回退截断和最后一次已完成压缩边界。

弹窗中的 **Context Breakdown** 将消息、系统工具、系统提示词、技能、MCP 工具及其他分开展示。它根据被查看会话**最近一次已组装的模型请求**中的文本和工具定义估算，占比的分母是六项估算值之和。其时间为该估算自身的采样时间，可能与 Last Request 对应不同请求。这些不是提供商上报的精确 token，也不会与上方含输出、推理的实测上下文窗口相加一致。媒体内容与提供商额外包装无法准确计量。服务端插件仅保存分类数值，不保存提示词正文；未捕获到请求或服务端 RPC 不可用时显示“来源估算不可用”。

### 指标

| 指标 | 定义 |
| --- | --- |
| `Input` | 输入 token，不含缓存读取和写入 |
| `Output` | 输出 token，不含推理 token |
| `Reasoning` | 推理 token |
| `Cache Rate` | `Cache Read ÷ (Input + Cache Read + Cache Write)` |
| `Total` | 五类 token 之和 |
| `Context` | 当前会话最后一次已完成压缩后的最新上下文用量，不随子树累计 |
| `Steps` | 全树（含子代理）的 assistant 消息数，口径与 OpenCode 自带统计一致，compaction 与用户消息不计为 step |
| `Est. Cost` | 全树费用估算，按 `OpenCode／内置／自定义` 三口径展示，逐条 assistant 与 compaction 消息按其实际模型计价；自定义口径被折扣/加价改变时，在三元组后以删除线附上未折扣原价 |
| `Discount` | 当前活动模型此刻的自定义倍率与生效时段，例如 `22–06 0.5×`；下一次变化单独显示为 `Next Thu 06 full price`；仅当该模型有带倍率或时段的模型规则时显示 |
| `Run Time` | 被查看会话自身的累计原生对话耗时；运行中包含仅用于显示的当前轮已耗时估算，以 `~` 标记；不额外叠加子会话耗时 |
| `TPS` | 根据上报的 `Output + Reasoning` 和 OpenCode 计时计算的全树吞吐。流式进行中时，优先显示已交付文本、完整思维链和工具输入的有效估算（UTF-8 字节数 / 4）；Provider 标记的思维摘要不计入。`~` 仅表示实时流式估算；完成后的历史 TPS 是最终值。无法测量时隐藏 |
| `TTFT` | 全树中可测 assistant step 的平均首 token 时间，优先使用 OpenCode 原生首 token 时间戳 |

#### 行为

- 用量覆盖会话树中服务端上报的 assistant 与 compaction 消息，包括未打开的子代理；不按文本长度估算 token。
- 分叉会话是独立会话树。继承消息副本只归原始来源，避免重复计费。
- `Context` 仅搜索最后一次 `status === "completed"` 的 compaction 之后；没有可靠用量或模型上限时隐藏。
- `Steps` 统计树中全部 assistant 消息，无论是否已上报用量；复用分叉副本去重，继承历史不会重复计数。
- `Run Time` 沿用 OpenCode 2.0.26 的原生回答页脚口径：assistant 完成时间减去上一条 idle 标记之后首个 user／synthetic 输入的创建时间。新会话的原生时间元数据尚未记录 idle 时，即使第一条 idle 消息尚未出现，也使用首条输入，同轮 synthetic 投递与 steer 不重置起点。没有 idle 标记的旧历史使用最近一条输入；会话时间元数据缺失时保留这项旧历史回退。没有输入则回退到 assistant 自身的创建时间。每轮只计最终已完成回答的耗时，不把各条 assistant step 的重叠时长重复相加。包含跨度内的模型调用、工具、重试和前台等待，不含轮次之间的空闲；父会话等待子代理的时间已在父会话跨度内，不再额外叠加子代理耗时。
- 被查看会话运行中时，`Run Time` 估算的是**截至当前已经过去的时间**，不是最终耗时或剩余时间，累计显示值带 `~`（例如 `~42.5s`）。共享的 500ms 时钟替换当前轮已经计入的时长，不额外叠加重叠的 steer／retry 耗时。时钟 tick 只更新内存，历史读取仍由事件触发。启动／重连时通过一次可选的服务端插件只读时间 RPC 取得服务端锚点，带时间戳的实时事件可作为回退；用本地单调时钟推进，不假定远程服务端与客户端时钟一致。中途打开正在运行的会话时，从历史恢复当前轮起点。重连时若历史刷新早于校时完成，仅在同一开放轮次仍保留且历史小计未变时冻结上次可信显示，避免回落到零。没有可信锚点或有效时间时，保留原生累计值。
- 完成、失败或中断时停止估算；上报的原生完成耗时替换估算值并移除 `~`，因此允许小幅向下校正。历史累计只包含原生已完成耗时。先累加未取整的毫秒值，再格式化（不足一秒显示毫秒，不足一分钟的秒值保留一位小数，其后显示分／小时），因此不一定等于相加各轮已取整的页脚标签。复用现有消息历史读取，重启后可恢复，也适用于安装之前的会话；不依赖实验性执行日志 API 或服务端插件。历史计时数据缺失时显示 `—`，不会显示伪零。读取失败冻结上次显示值并标注 `Not updated`（短摘要中为 `stale`）。
- `Run Time`／`Time` 仅显示耗时及估算／未更新标记，不附加运行状态文本或动画。已空闲父会话的耗时不会因子代理活跃而增长。关闭视图或切换会话时清理相应估算，无视图需要估算时停止共享耗时 ticker。不可用／未更新的耗时仍保留各自标记。
- 正常状态下确认累计值为零时，侧边栏、子代理摘要／浮窗及 `/token-usage` 紧凑／详细模式均隐藏整个 `Run Time`／`Time` 项，不留空行或空字段。当前轮实时估算非零时，首轮回答尚未完成也会显示时间。非零毫秒耗时、不可用值和未更新的耗时仍保留显示。
- 耗时随保留历史变化：切换 agent／模型与压缩保留过去轮次；分叉继承副本不计入分叉自身耗时。暂存回退不会删除轮次，但已提交回退删除消息后，也会移除这些消息对应的耗时；已删除的历史计时无法恢复。
- `Est. Cost` 按每条消息记录的实际模型分别计算，并同时给出三个互相独立的口径：OpenCode 当前解析的价格表、插件内置快照（其中已核实的 Free SKU 按其付费对应型号的参考价计价，并在 By Model 标注 `Free usage reference`）、以及用户配置的自定义价格。任何口径都不混用费率、不填补缺失类别，因此某条调用在某个口径下价格不完整时，只影响该口径。OpenCode 与内置口径的单位为美元／百万文本 token；自定义口径的金额沿用其配置的单位模板。
- 离线快照用 [models.dev](https://models.dev/catalog.json) 的 LAB／标准模型身份生成。每个模型或计费 SKU 只保留一套费率：原厂非零价优先，再依次查找 OpenRouter、Vercel AI Gateway、Amazon Bedrock、LLM Gateway，其次是其他 Provider 中基础 Input + Output 最低的非零价，最后才是明确的零价。人工例外整条替换。免费参考价只通过精确 SKU 关联已有费率，不复制报价，也不靠删后缀猜价。运行时不下载价格，也不在供应商之间重新选价。
- 确认免费时显示 `$0.00`；正费用低于 `$0.001` 时显示 `<$0.001`，不超过 `$0.01` 的费用保留三位小数，更高费用保留两位。某个口径对所有调用都无价格时显示带单位的 `-`（美元口径为 `$-`）；只对部分调用可计价的口径保留已知小计，并在该口径数字后加 `+`。自定义口径按其模板和小数位格式化（如 `￥0.00`、`0.00 credits` 或仅数字）。OpenCode 与内置口径不含网关加价、区域溢价、未列明的折扣、非文本计费、工具费和税费；Est. Cost 是估算而非账单。覆盖范围、来源和限制见[价格来源与限制](docs/pricing.md)。
- 实时 `TPS` 合并 100ms 内的增量，每个响应独立采样。快速路径保留 2 秒窗口，要求响应累计至少 80 个 UTF-8 字节、窗口内至少 3 批且跨度至少 500ms，按经过时间平滑。首批计入门槛，但只作测速基线，其字节不进入速度分子。OpenCode 的 Provider 原生元数据用于区分完整思维链与加密／脱敏思维链或 Provider 思维摘要；摘要字节不进入响应累计、基线、采样窗口或平滑，但仍和以前一样提供 TTFT 与活动状态。
- 快速估算不可用时，低速回退在不超过 30 秒的连续稀疏区间取平均。区间内至少有 12 个 UTF-8 字节（含基线）、至少 3 批且跨度至少 3 秒；最近两个批次间隔均须至少 500ms，且较长者不超过较短者的 3 倍。若单批至少有 80 字节且占测速字节超过 75%，则将其作为新基线，不显示速度尖峰。快速输出重新满足门槛即优先显示，不沿用低速平均。
- 快速估算静默 2 秒后过期；低速估算取最近最多 5 个有效间隔的下中位数乘以 3，限制在 6–30 秒。共享内存超时用本地单调时钟判断过期，不读取历史。快速估算过期不清空稀疏候选样本；低速窗口过期、工具执行或重试边界则重新建立基线，不清零同一响应累计字节，也不结束 step。没有有效估算时，回退历史 TPS，无历史值则隐藏。正估算值低于 `0.1` 时显示 `~<0.1 tok/s`。
- 重连时重置实时 TPS 窗口，并通过服务端活动会话列表对账全部已跟踪会话，包括离屏会话。未结束的流静默 60 秒后进行共享活动检查，不读取消息历史；确认会话已停止后，再保留 60 秒并回收流及其 TTFT 观察。仍在运行的工具、重试及首 token 前等待没有硬性寿命上限；活动查询失败时保留状态并重试。仅有提供商的 `streamed` 元数据不代表工具已结束。没有未结束流时停止检查。
- 历史 `TPS` 用全树可计时 assistant 的 `Σ(Output + Reasoning)` 除以 `Σ(采用的时长)`（换算为秒）。有效的 `time.streamed − time.firstToken` 达到 100ms 且 step 暴露完整思维链（或没有推理）时，单步时长与 OpenCode 原生页脚口径一致。它表示服务端观察到的交付跨度内吞吐，无法还原模型内部生成速度。Responses 集中交付、仅在 done 中返回的内容和传输缓冲会压缩交付时长；历史时间戳无法识别较长跨度内的集中交付。
- Provider 上报了推理 token，但 step 只暴露加密／脱敏思维链、思维摘要、无法分类的推理内容或没有可见思维链时，即使摘要交付跨度超过 100ms，也使用 `time.streamed − time.created` 计算。它包含首个可见 token 之前的隐藏推理时间，表示有效请求吞吐。原生交付跨度不足一个 OpenCode 增量合并周期（100ms），或首 token 时间缺失／无效时，也回退到同一整请求时长。完成后的历史 TPS 是最终值，不加 `~`；`~` 只用于实时流式估算。无法计时的 step 不贡献 TPS 的分子或分母；没有可用样本时隐藏 TPS。`time.completed` 可能包含工具结算，不用于回退。不做模型专属倍率或 TPS 硬限幅。
- `TTFT` 在历史中优先使用原生 `time.firstToken − time.created`，流式过程中使用 `session.step.first-token`；缓冲后的 delta 不会覆盖原生时间。旧宿主回退到首个非空文本／推理／工具输入 delta，或可测的历史 reasoning／tool 创建时间；没有原生首 token 时间的纯文本历史无法恢复 TTFT。原生时间可在重新打开会话和实时观察过期后恢复。重试复用消息 ID 时替换上次尝试的样本。TTFT 仍是整棵树可测 step 的平均值，而 OpenCode 页脚取当前轮首个可测 step，多步／子代理场景不保证数值相同。
- 侧边栏累计数字（`Steps`、`Input`、`Output`、`Reasoning`、`Cache Read`、`Cache Write`、`Total`、`Context` 已用／上限／百分比及 `Est. Cost`）会从屏幕上已有的值滚动到新值。首个完整快照、新出现的行及切换会话直接显示，最后一帧精确等于上报值。该效果只属于展示层，不改变统计、定价、控制器行为或历史读取。`TPS`、`TTFT` 和 `Run Time` 不做补间，因为它们每隔几百毫秒就刷新，180ms 的追赶到不了目标会一直滞后。OpenTUI 没有帧 tick 绑定的宿主（OpenCode 2.0.x）直接显示新值，只跳过滚动效果。
- 首次读取失败显示 `Unavailable`；后续失败保留上次完整快照、标注 `Not updated` 并自动重试。

### 自定义价格

第三个口径（自定义价格）由你配置，用于内置快照无法覆盖、或你想按自己的实际结算价记账的模型。每个模型可以配置多个**时段**，每个时段各自给出输入、输出、缓存读、缓存写单价，任意字段可缺省（缺省即该分类无价，不会补零）。所有金额单位由模板决定，插件不做汇率换算。

配置文件位于 `~/.config/opencode/opencode-token-usage.json`（遵循 `XDG_CONFIG_HOME`），支持注释和尾随逗号：

```jsonc
{
  "timezone": "Asia/Shanghai",
  "template": "$0.00",
  // 提供商级折扣/加价，作用于该提供商下所有已定价的调用
  "providers": {
    "deepseek": {
      "discount": 0.9,
      "discountWindows": [
        { "windows": [{ "start": "00:00", "end": "08:00" }], "discount": 0.5 }
      ]
    }
  },
  "models": {
    "deepseek/deepseek-v4-flash": {
      "template": "￥0.00",
      "discount": 0.95,
      "schedules": [
        {
          // 工作日高峰价；days 为 ISO 星期（1=周一 … 7=周日），省略表示每天
          "windows": [{ "start": "09:00", "end": "12:00", "days": [1, 2, 3, 4, 5] }],
          "prices": { "input": 9, "output": 27, "cacheRead": 0.3, "cacheWrite": 0 }
        },
        // 无 windows 的时段是兜底价，按消息创建时间匹配
        { "prices": { "input": 4.5, "output": 13.5, "cacheRead": 0.15, "cacheWrite": 0 } }
      ]
    },
    "my-gateway/my-model": {
      "prices": { "input": 1, "output": 2, "cacheRead": 0.1 },
      "template": "0.00 credits"
    },
    "*": { "prices": { "input": 1 }, "template": "{amount}" }
  }
}
```

- 匹配顺序为 `provider/model#variant`、`provider/model`、裸模型 ID，最后是通配的 `*`。键名不区分大小写。
- 键与 `opencode.json` 的 `model`、agent／command 的 `model`、`opencode run --model`、`/models` 使用同一种 `provider/model` 引用；By Model 行显示的模型名就是它（不含 variant），可直接照抄。provider 是 `providers` 的顶层键（内置提供商如 `openai`、`deepseek`、`openrouter`、`opencode` 用其固定 ID）；model 是 `providers.<provider>.models` 下的键，**不是**该条目的 `modelID`（发给上游的真实 ID）、`name` 显示名或 LAB／canonical ID。variant 写成 `#variant`。模型段可以再含 `/`，如 `openrouter/anthropic/claude-sonnet-5.5`。
- 建议始终带 `provider/`：只匹配该提供商的调用。裸模型 ID 会命中任意提供商的同名模型，`*` 会接管所有未匹配模型，两者都只适合兜底。
- 时段按**每条消息创建时间**在 `timezone` 下匹配：同一天内 `start <= t < end`；`start > end` 表示跨午夜。宿主机时区或无效时区会回退到系统本地时间，不会因此隐藏已配置的价格。
- 模板把数字放在示例数字的位置：`$0.00`、`￥0.00`、`0.00 credits`、仅数字 `0`，也可用显式占位符 `{amount}`。小数位取自示例数字（最多 6 位）。
- 也可在 `opencode.json` 的插件条目里配置同名 `options.customPricing`，其同键模型规则**整条替换**文件规则（`schedules` 与 `windows` 整体替换，不逐字段拼接）；未写 `template` 时沿用文件的该模型模板。两者都存在时按模型合并，`providers` 同理按提供商键合并。
- 折扣与加价只作用于自定义口径，是以配置费率为基准的**乘法因子**：`1` 原价、小于 `1` 折扣（`0.8` 八折、`0` 免费）、大于 `1` 加价（`1.2` 按 120%）。字段为 `discount`，坐标为 `providers.<provider>` 与 `models.<key>` 两处，各自有整体因子和按时段的 `discountWindows`，共四级，同时命中时相乘。因子可以是一个适用于全部分类的数字，也可以是按分类指定的对象（如 `{ "input": 0.5, "output": 1, "cacheRead": 2 }`）：省略的分类保持 `1`，`output` 同时作用于按输出计费的 reasoning token，各级对每个分类分别相乘。提供商折扣只缩放模型规则已给出价格的调用。
- 自定义金额被倍率改变时，在其后以删除线显示未折扣原价（如 `￥8.00 ~~￥10.00~~`），侧边栏、弹窗 Session 与 By Model 一致。全部已计价调用合计后正好等于配置费率时（倍率恰好为 `1`，或折扣与加价互相抵消）不显示第二个金额。子代理单行摘要无法绘制删除线，改为直接追加原价。
- 侧边栏与弹窗会为当前活动模型显示 `Discount` 行（该模型的规则带倍率或时段时）：当前生效时段与合并倍率，下一次变化另起 `Next` 行（例如 `Discount 22–06 0.5×` 与 `Next Thu 06 full price`），两段内容不再挤在一行。各分类倍率不同时逐项写出有变化的分类（如 `input 0.5×, cacheRead 2×`）。它按墙钟显示，只在到达下一个边界时重新计算，不轮询历史；没有自定义规则的模型不显示该行。弹窗详细模式使用完整 `HH:MM` 时间与百分比说明。
- 文件只在内容变化后重新读取（按修改时间与大小判断），无需重启；金额按当前配置重算已记录调用，不还原历史账单。价格不完整的分类不会被当作 0。Reasoning token 按 `output` 计费，自定义口径不支持上下文档位。

字段、合并与匹配的完整规则，以及缺失自定义价格时的排查方法，见[价格来源与限制的自定义价格章节](docs/pricing.md#自定义价格)。

### 开发

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run test:smoke
```

`npm pack` 会执行 `prepack` 构建 `dist/`；作为本地插件目录使用时，真正需要的是上面显式执行的 `npm run build`。用作本地插件目录的检出目录必须先构建，因为 OpenCode 加载的是 `dist/index.js` 与 `dist/tui.js`。

lint 使用 ESLint 10 Flat Config 及 JavaScript／TypeScript 推荐规则，不引入格式化或 React 规则。检查覆盖源码、测试、脚本和根目录 JavaScript 文件，忽略构建产物、依赖、临时目录及生成的价格快照。可运行 `npm run lint:fix` 自动修复支持的问题。在 Node 22 分支，ESLint 要求 >=22.13；也支持 Node >=24。该开发工具要求不改变插件运行时 Node.js 22+ 的最低要求。

针对提供 `time.firstToken` 的宿主，可运行 `npm run test:smoke -- --performance-only` 验证原生 TTFT/TPS。该专项检查覆盖流式计时、原生页脚、Responses 集中交付／done-only 的历史降级及重开会话后的历史恢复，不能替代完整集成检查。

OpenCode SDK 包精确锁定为 `2.3.0`，OpenTUI 为 `0.8.4`，Solid 与编译器为 `1.9.16`。OpenTUI 为其原生 Node 运行时声明 Node.js `>=26.4.0`，因此 Node 22 安装时 npm 会输出 `EBADENGINE`；启用 `engine-strict` 时须使用满足该依赖引擎要求的 Node 版本。插件的 TUI 在 OpenCode 内运行，并非独立的 Node 22 渲染器。项目 Node.js 22+ 的最低要求不变；该依赖组合的检查见[验证记录](docs/verification.md)。

每次推送到 `main` 都会运行 [`publish.yml`](.github/workflows/publish.yml)：lint、typecheck、测试、一次 `npm pack` 和固定 OpenCode 兼容矩阵。如果 `package.json` 版本提高，同一工作流会用 npm Trusted Publishing/OIDC 发布这份准确的 tarball，核验 registry 后通过 GitHub API 创建 `vX.Y.Z` Tag 和 GitHub Release。PR 和普通 Push 运行相同检查，但不会发布。未完成的发布可重跑失败 job，或用原提交 SHA 手动触发同一工作流，无须再次升版本。通常只需执行 `npm version patch --no-git-tag-version`、提交并 Push；详见[发布说明](docs/releasing.md)。

[价格更新工作流](.github/workflows/update-prices.yml) 每 4 小时检查 models.dev，也可在 `main` 上通过 **Run workflow** 手动触发。快照变化时提升 patch 版本，将快照及 package 文件快进推送到 `main`，并显式为该提交触发 `publish.yml`，复用同一套 CI 和 npm 发布门槛。未完成的价格发布恢复原提交；未上架的手动版本会使价格更新延期。仓库必须允许 GitHub Actions 推送 `main`；npm 必须信任 `publish.yml` 并允许执行 `npm publish`。

验证失败不会升版本。已打标签但未完成的自动价格发布会优先重试同一版本，再检查新价格；registry 故障不会被当作版本不存在。发布时跳过 npm 已有版本、防止 `latest` 倒退，并在发布后最多轮询 10 分钟核验 registry 可见性，输出进度。校验超时不代表 `npm publish` 失败：先检查 registry，再重试原标签，不另升版本；已发布版本不会重复发布。特殊的 LAB 与 Provider 关联、精确别名、人工价格例外仍需审核，普通新模型无需更新白名单。配置、校验时限和重试方法见[发布说明](docs/releasing.md)。

手动更新时，在联网的维护环境运行 `npm run prices:update`，审阅生成文件及例外差异，再执行上述检查。构建和插件刷新不会请求 models.dev。

`test:smoke` 会打包真实产物，并在隔离的 OpenCode 与本地模拟提供商中验证加载、刷新、`/token-usage`、侧边栏标题点击、子代理累计、逐消息计价、原厂价格补全、模型切换、TPS、TTFT、Responses 摘要突发／done-only 摘要／静默过期，以及会话自身的原生对话耗时（未完成回答、首轮 synthetic 延续、重开运行中 TUI、终端焦点事件、空闲、中断、消息历史恢复、分叉和窄终端子代理视图）。在 OpenCode 2.3+ 上还验证原生 `/usage` 打开宿主自身弹窗。它需要 Python 3、可用的本地端口和 npm 网络访问，不会修改现有 OpenCode 配置或调用付费模型。终端焦点检查不代表已验证物理 macOS 多屏切换、App Nap 或睡眠／唤醒行为。

性能生命周期检查还会使用真实宿主的活动会话 API，对离屏监视器过滤结束事件、注入重连握手，并加速模拟 25 小时的工具／子代理等待，确认运行时保留状态、结束后无需读取历史即可回收。

默认使用 `PATH` 中的 `opencode`。OpenCode 2.0.9 及之后的稳定版 2.x 可以运行；尚未与当前 SDK 验证的宿主会输出警告，然后继续实际兼容性检查。仅通过版本检查不代表兼容性已验证。SDK 依赖仍独立锁定，不随本机 CLI 更新而自动升级。

CI 为固定宿主 **2.0.28**、**2.1.4**、**2.2.7**、**2.3.0** 以及运行时解析的三个最新稳定 npm 版本配置完整打包冒烟任务。所有任务共用同一份 tarball，使用隔离的本地模拟提供商，记录实际安装的宿主版本并按版本上传诊断产物。固定宿主失败会使 CI 失败并阻止发布；最新稳定版失败不阻塞发布，由 `compatibility-report` 汇总。定时运行的 [Latest compatibility](.github/workflows/compatibility-latest.yml) 工作流每日检查三个最新稳定宿主，也可手动触发；失败会创建或复用 GitHub issue，并在运行中显示注解。会话树总量按实际模拟请求独立核验：新宿主的后台子代理完成通知可能让父会话额外调用一次模型。

如需用独立安装的二进制复现基准，而不降级日常使用的安装：

```bash
OPENCODE_BIN=/absolute/path/to/opencode-2.0.28 npm run test:smoke
```

`OPENCODE_BIN` 为版本检查、隔离服务端和 TUI 统一选择同一个可执行文件。相对路径以执行命令时的目录为基准解析。smoke 输出和 `result.json` 会记录宿主版本与所选二进制；已测试组合见[验证记录](docs/verification.md)。

加载插件时，先在检出目录运行 `npm ci && npm run build`，再把该目录的绝对路径加入目标项目的 `plugins`。OpenCode 会通过其 `package.json` 解析目录的 `.` 与 `./tui` 入口，因此只需一个已构建的检出目录；拉取更新后重新构建并重启生效。

### 文档

- [常见问题 FAQ](docs/faq.zh-CN.md)
- [价格来源与限制](docs/pricing.md)
- [路线图](ROADMAP.md)
- [验证记录](docs/verification.md)
- [发布说明](docs/releasing.md)
- [OpenCode 2 插件开发文档](https://opencode.ai/v2/docs/build/plugins/)
- [OpenCode 2 CLI 插件接口](https://opencode.ai/v2/docs/build/plugins/cli/)

实现遵循 OpenCode 的 [TokenUsage 定义](https://github.com/anomalyco/opencode/blob/v2/packages/schema/src/token-usage.ts)、[官方计费实现](https://github.com/anomalyco/opencode/blob/v2/packages/core/src/session/usage.ts)和[分叉历史投影](https://github.com/anomalyco/opencode/blob/v2/packages/core/src/session/projector.ts)。

### 声明

这是一个独立的社区插件，并非由 OpenCode 团队构建、维护或认可。

### 许可证

[MIT](LICENSE)
