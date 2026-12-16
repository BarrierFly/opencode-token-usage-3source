# 内置官方价与参考价

插件按三条互相独立的口径估算费用，并排显示为 `$0.00/$0.00/$0.00`：

1. **OpenCode**：宿主当前解析的模型费率（仅完整费率参与该口径）。
2. **内置快照**：随包价格表；需要回退时使用离线快照 [`src/core/pricing/prices.generated.ts`](../src/core/pricing/prices.generated.ts)。它对每个标准模型或独立计费 SKU **只保存一个来源**，该来源可以包含多个上下文档位。
3. **自定义价格**：用户配置的逐模型、分时段费率，见下文。

三个口径各自为每条 assistant／compaction 消息计价，互不回退、不混用费率；某个口径缺少实际用到的费率时，只把该条消息计为该口径的缺失调用，不影响其他口径。报价候选只存在于生成脚本内存中。快照中的 `lab` / `id` 是模型身份，`sourceProvider` 是报价方（与 `lab` 同名时省略），`reference: true` 表示参考价。`bindings` 和 `freeReferences` 只存精确 SKU 映射，不存报价。金额均为美元 / 100 万 token。

## 模型身份与选价

[models.dev `catalog.json`](https://models.dev/catalog.json) 在同一份响应中返回 Provider 报价和独立的 LAB 型号目录。Provider 模型的 `canonical_model_id` 来源于上游 `base_model`，格式是 `LAB/模型 ID`。生成器用 LAB 目录校验它；缺失时仅接受目录中可验证的精确限定 ID，或精确的 `LAB/本地 ID`。第三方裸 ID 无法凭同名或模型系列取得报价资格。身份冲突或未登记的条目不参与报价。已知的 Free、Fast、Pro 等计费 SKU 与标准费率分开，上游发布的不同版本也不合并。

Provider ID 与 LAB 相同即视为该 LAB 的原厂 API；名称不同的可核验关系记录在 [`src/core/pricing/aliases.ts`](../src/core/pricing/aliases.ts)，例如 `tencent-tokenhub` → `tencent`、`zai` → `zhipuai`、`amazon-bedrock` → `amazon`。关联只对模型自己的 LAB 生效：Bedrock 转售的 Claude、阿里云转售的 Kimi 均不是官方价。原厂有多个有效非零报价时，优先常用直连 API，再考虑同厂商的其他云／区域 API。普通新模型无需维护系列白名单。

1. 选有效的**原厂非零价**。缺失 Cache Read / Write 不会使有效的原厂基础报价让位给第三方。
2. 否则依次选有有效非零价的 **OpenRouter**（`openrouter`）、**Vercel AI Gateway**（`vercel`）、**Amazon Bedrock**（`amazon-bedrock`）、**LLM Gateway**（`llmgateway-providers` 为指定上游路由，`llmgateway` 为同一网关的自动路由）。低优先级供应商即使更便宜，也不能覆盖已选报价。同一优先级有多条非零报价时，优先更直接的精确型号路由，再按字段覆盖度、Provider ID 和 SKU 排序。
3. 四家都没有有效非零价时，选其他 Provider 中基础档 **Input + Output** 最低的非零价。总和相同，优先选各档位最少缺失的缓存费率，再看是否有独立 Reasoning 费率，最后按 Provider ID 和 SKU 字典序。不会跨 Provider 拼接价格；该比较只是选基准，不能判断每种请求的实际最低成本。
4. 全部有效报价均为零时，按原厂、上述供应商顺序、其余 Provider ID 字典序选一条明确的零价。无有效报价则不生成记录。之后应用有来源和原因的人工例外，整条替换选定费率。

## 估算规则与边界

- Input / Output 必须同时为有限非负数字；缓存费率允许缺失，但不补零。上游单列 Reasoning 费率时采用该值，否则沿用 Output。存在正数费率的有效档位表不是零价表。上下文按该条消息的 `input + cache read + cache write` 计入档位，阈值为**严格大于**；不从旧 `context_over_200k` 字段或不完整的模式价格猜测档位。
- 每条 assistant / compaction 消息按记录的模型和实际用到的 token 类别估算，三个口径分别独立计价。OpenCode 口径只使用宿主当前目录（SDK 只按模型 ID 返回费率；若消息用 `variant` 指定已知独立计费模式，不把标准 SKU 的费率当成模式价）；内置口径只使用随包快照。某口径费率缺失或不完整时，该条消息只在该口径计为缺失，不跨口径回退、不改选其他 Provider、不混用费率。
- 若上游明确关联了 Free SKU 和付费型号，且参考价能完整覆盖该调用，则把参考费用计入**内置口径**，例如 `opencode/hy4-flash-free` 对应 `tencent/hy4-flash`。独立计费的 Contributor、Fast 等需找到同模式的付费身份。无法匹配或参考费率不完整时保留有效零价；没有有效零价才在该口径显示缺失。普通 SKU 的完整零价不会仅因参考价存在而被替换，除非有已核实的端点计费例外。
- 精确的 Provider / SKU 映射优先于精确限定 ID、明确别名和已知包装格式；只在无歧义时兼容完整裸 ID。不会去掉 `-free` / `:free` 后用裸 ID 猜测对应的付费型号。
- `/token-usage` 的 By Model 标注 `Free usage reference`；详细模式按口径、实际采用的来源和上下文档位列出五类费率（每个分类单独一行）及调用数。某口径对所有调用都无法计价时显示带单位的 `-`（美元为 `$-`，自定义沿用其单位），只对部分调用可计价时保留小计并在该口径数字后加 `+`，确认零价时显示 `$0.00`。运行时使用当前模型目录、随包价格和自定义配置；不重现历史账单。
- 只导入可用五类 token 估算的文本费率；独立音频费率、非文本输出、特殊计费或已知订阅／额度报价不能充当标准 token 价。上游 v1 报价也不一定能表达区域、分时、缓存 TTL 等条件。参考价不含其他渠道的加价、折扣、工具费、税费或非文本计费。

## 自定义价格

自定义口径完全由用户控制，用于内置快照未覆盖或需按实际结算价记账的模型。它只影响三元组中的第三项，不会改变另外两个口径的金额。实现位于 [`src/core/pricing/custom.ts`](../src/core/pricing/custom.ts) 与 [`src/services/pricing-config.ts`](../src/services/pricing-config.ts)。

### 配置来源与合并

1. **配置文件**：`~/.config/opencode/opencode-token-usage.json`，遵循 `XDG_CONFIG_HOME`，支持 JSONC 注释与尾随逗号。插件按文件的修改时间与大小判断是否需要重读，因此编辑保存后即时生效，不需要重启。没有设置 `XDG_CONFIG_HOME` 时，Windows 也使用用户主目录下的 `.config`（如 `C:\Users\<你>\.config\opencode\opencode-token-usage.json`），而不是 `%APPDATA%`。它和 OpenCode 自己的 `opencode.json(c)` 是两个独立文件，不要把自定义价格写进 `opencode.json` 的顶层。
2. **插件选项**：`opencode.json(c)` 中插件条目对象形式的 `options.customPricing`。它必须是对象，不能写成文件路径；其结构与配置文件正文相同（`timezone`、`template`、`providers`、`models`）。

配置文件示例（`~/.config/opencode/opencode-token-usage.json`）：

```jsonc
{
  "timezone": "Asia/Shanghai",
  "template": "￥0.00",
  "models": {
    "deepseek/deepseek-v4.1-flash": {
      "schedules": [
        { "prices": { "input": 4, "output": 8, "cacheRead": 0.4, "cacheWrite": 4 } }
      ]
    }
  }
}
```

插件选项示例（`opencode.jsonc`）：

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-token-usage-3source",
      "options": {
        "customPricing": {
          "models": {
            "acme/coder": { "prices": { "input": 1, "output": 2 } }
          }
        }
      }
    }
  ]
}
```

两者按模型键合并：文件提供全局基线，`options.customPricing` 中同键模型**整条替换**文件的对应规则（`schedules` 与其中的 `windows`、折扣级别、schedule 级 `template` 都随整条替换，不逐字段拼接），并新增文件中没有的模型。`providers` 按提供商键同样整条替换。options 的规则未写**规则级** `template` 时沿用文件该模型的规则级 `template`；顶层 `timezone`、`template` 也由 options 覆盖。文件无法解析时按不存在处理，options 仍然生效。

### 模型键名（对应 opencode.json 的哪一项）

`models` 的键必须与会话消息中记录的模型引用一致，格式为 **`provider/model`**：

- **provider** 是 `opencode.json` 的 `providers` 顶层键；内置提供商使用其固定 ID，例如 `openai`、`anthropic`、`deepseek`、`openrouter`、`opencode`。通过 `settings.baseURL` 指向代理或兼容端点、或用 `canonical` 继承另一个提供商的目录，都不改变这里要写的键，仍是 `providers` 中的键，而不是 `canonical` 的值。
- **model** 是 `providers.<provider>.models` 下的键；内置目录中的模型则用目录模型 ID（`/models` 中显示的 ID）。这才是可写进 `model` 字段、由 `/models` 选中的 OpenCode 模型 ID。它**不是**同一条目里的 `modelID`（发给上游的真实 ID），也**不是** `name` 显示名或 models.dev 的 LAB／canonical ID。
- 完整键与 `opencode.json` 顶层的 `model`、agent／command 的 `model`、`opencode run --model` 以及 `/models` 使用的是同一种 `provider/model` 引用。By Model 行显示的模型名就是 `provider/model`（不含 variant），可直接照抄；`/token-usage` 标题显示当前活动模型或模型数量。
- 模型段可以包含更多 `/`（OpenRouter 的模型 ID 自带斜杠）。OpenCode 的模型引用只在第一个 `/` 前识别 provider，其余部分都属于模型 ID，所以 `openrouter/anthropic/claude-sonnet-5.5` 是合法键。
- 键不区分大小写（内部统一转为小写），但 OpenCode 的 provider／模型 ID 区分大小写，建议照抄原始写法。

| opencode.json 中的配置 | 消息记录的模型引用 | 自定义键 |
| --- | --- | --- |
| `providers.acme.models.coder`（其中 `"modelID": "vendor/coder-2026-01"`） | `acme/coder` | `"acme/coder"` |
| 内置提供商 `deepseek` 的模型 `deepseek-v4.1-flash` | `deepseek/deepseek-v4.1-flash` | `"deepseek/deepseek-v4.1-flash"` |
| OpenRouter 模型 `anthropic/claude-sonnet-5.5` | `openrouter/anthropic/claude-sonnet-5.5` | `"openrouter/anthropic/claude-sonnet-5.5"` |
| 会话选择了 variant `high` | `openai/gpt-6.1-sol#high` | `"openai/gpt-6.1-sol#high"` |
| 任意提供商下的同名模型 | 裸模型 ID | `"gpt-6.1-sol"`（兜底，不推荐） |
| 所有未匹配的模型 | — | `"*"` |

是否带 provider：

- **推荐始终带 `provider/`**，即写完整引用。只匹配该提供商的模型，不会因别家同名模型或网关别名误命中。
- 只写**裸模型 ID** 也支持，但仅当该消息的 `provider/model#variant` 与 `provider/model` 键都未命中时才启用，且会命中所有提供商的同名模型，容易误伤，只适合兜底。这里的「裸模型 ID」指 OpenCode 模型 ID 原样，本身可以含 `/`：对 OpenRouter 而言就是 `anthropic/claude-sonnet-5.5`。因此这类键也会同时被当成 `provider/model` 参与前一步匹配（provider 为 `anthropic`、模型为 `claude-sonnet-5.5`），带 provider 的完整写法可以避免这种歧义。
- `*` 是最后的通配兜底，会接管所有未匹配模型。它通常会让三元组第三项不再显示缺失，排查时先确认没有一条兜底规则掩盖了键名问题。
- 查找顺序固定为 `provider/model#variant` → `provider/model` → 裸模型 ID → `*`，命中即止。消息带 variant 时先找带 `#variant` 的键，找不到再回落到不带 variant 的键；不带 variant 的调用不会命中 variant 键。
- `#variant` 取自模型引用（如 `openai/gpt-6.1-sol#high`），可在 `providers.<provider>.models.<model>.variants[].id` 中定义，也可来自目录内置的推理档位。只有该模型以这个 variant 实际调用时才命中该键。
- 在 `opencode.json` 里给模型改名、换 provider 或换别名后，旧键不再命中，需要同步修改自定义键。

### 规则结构

```jsonc
{
  "models": {
    "acme/coder": {
      "template": "￥0.00",
      "schedules": [
        {
          "windows": [{ "start": "09:00", "end": "18:00", "days": [1, 2, 3, 4, 5] }],
          "prices": { "input": 9, "output": 27, "cacheRead": 0.3, "cacheWrite": 0 }
        },
        { "prices": { "input": 4.5, "output": 13.5, "cacheRead": 0.15, "cacheWrite": 0 } }
      ]
    },
    "acme/flat-rate": {
      "prices": { "input": 1, "output": 2, "cacheRead": 0.1 }
    }
  }
}
```

- 每个模型规则可包含多个 `schedules`。每个 schedule 的 `prices` 必需，`windows` 与 `template` 可选。
- 模型规则还可包含折扣或加价：`discount`（整体因子或按 token 分类的因子对象）与 `discountWindows`（按时间窗的因子），详见[折扣与加价](#折扣与加价)。
- 模型规则必须至少有一个有效费率：只写 `discount` 而没有 `prices`／`schedules` 的模型规则会被整体丢弃。若只想调整某提供商的全部模型，请在 `providers` 下配置；需要模型级折扣时，规则里仍要给出基础费率。
- 省略 `schedules`、直接在规则上写 `prices`，等价于一个没有 `windows` 的兜底 schedule，适合单价固定的模型。此简写只使用 `prices`，规则级 `start`／`end`／`days` 会被忽略。
- 规则同时写了 `schedules` 和 `prices` 时通常以 `schedules` 为准；只有 `schedules` 缺失、不是数组，或其所有项都无法解析时，才回退到规则级 `prices`。
- `rates` 可作为 `prices` 的别名；在**没有** `windows` 数组的 schedule 上，`start`／`end`／`days` 也可直接写在 schedule 对象上，等价于只含一个 window 的 `windows`。同时写 `windows` 数组时，schedule 级的 `start`／`end`／`days` 会被忽略。
- 无法解析的规则、schedule 或字段会被忽略，不会猜测或报错。单个无效费率会被丢弃而不影响同类中其他有效费率（如 `{ "input": "1", "output": 2 }` 只保留 `output`）；某个 schedule 没有任何有效费率时整条 schedule 被丢弃，规则没有任何有效 schedule 时整条规则被丢弃。
- `options.customPricing` 必须写在插件条目的 `options` 内；写错层级（例如放到 `plugins` 项外层或直接用配置文件正文替换整个 `options`）不会被识别。

### 费率含义

- 所有费率都是**每百万 token** 的有限非负数，对应 `input`、`output`、`cacheRead`、`cacheWrite` 四类。
- 缺省的分类**不补零**：该次调用实际出现这类 token 时，自定义口径把整条调用记为缺失（该口径显示带 `+` 的部分小计，或整个口径显示 `-`），不会按免费计算。
- Reasoning token 按 `output` 计费。自定义配置没有单独的 `reasoning` 费率字段，OpenCode 价格表或内置快照里的单列 reasoning 费率不适用于此口径。
- 不支持上下文档位。匹配到的 schedule 对整个调用使用同一套费率；`opencode.json` 的 `cost` 可以用数组表达档位，自定义配置不能。
- 金额单位完全由 `template` 决定，插件不做汇率换算，也不校验单位是否与费率数字匹配。

### 时段与匹配

- `windows` 中每项可用 `start`、`end`（`HH:MM`，解析后补零为两位小时）和 `days`（ISO 星期，1=周一 … 7=周日）。`24:00` 是唯一合法的 24 点写法；`24:30` 之类不存在的时间会被丢弃，而不是让窗口越过当天末尾。
- 省略 `start` 表示 00:00，省略 `end` 表示 24:00，省略或空 `days` 表示每天。因此只写 `start: "22:00"` 表示 22:00–24:00，只写 `end: "06:00"` 表示 00:00–06:00；要跨午夜必须同时写出两者，且 `end` 小于 `start`。
- 同一 schedule 的多个 window 是「或」关系，命中任意一个即使用该 schedule。`prices` 缺失的 schedule 不参与。
- 有 `windows` 的 schedule 按数组顺序检查，第一个命中的生效；没有 `windows` 的**第一个** schedule 作为兜底。`"windows": []` 等同于没有 `windows`，也会成为兜底。所有 schedule 都未命中时，该条调用在自定义口径记为缺失。
- 注意：无法解析的 `start`／`end`／`days` 字段会被单独丢弃，不会让整条规则报错。例如 `{ "start": "9点", "end": "18:00" }` 会变成 00:00–18:00，`{ "start": "09:00", "end": "18:00", "days": [0] }` 会变成每天。窗口因此可能比预期更宽。若某个 window 的所有字段都无效，该 window 被丢弃；若 `windows` 数组中的项全部被丢弃，该 schedule 就等价于没有 `windows`，成为兜底时段。保存后请在 By Model 中核对实际结果。
- 当天窗口使用 `start <= 时刻 < end`，因此 `start` 与 `end` 相等（如 `00:00–00:00`）不匹配任何时刻。`start > end` 表示跨午夜，`days` 始终指开放日：例如 `days: [5]` 的 `22:00–06:00` 覆盖周五晚间和周六凌晨。
- 匹配使用**每条 assistant／compaction 消息的创建时间**，不是当前时间；视图刷新或重新打开会用当前配置重算历史调用。消息没有可用的创建时间时，按当前时间匹配。
- `timezone` 只写在顶层，是全部时段共用的 IANA 名称（如 `Asia/Shanghai`）；缺失或无效时回退系统本地时间，不会因此隐藏已配置金额。

### 单位模板

- `template` 可写在顶层（默认单位）和每个模型规则上，模型规则优先；schedule 上也接受 `template`，只影响该时段被选中时的格式化。为避免同一模型在不同视图里单位不一致，建议把单位写在**模型规则**上：By Model 的模型行只按规则级（或顶层）模板格式化，不读取 schedule 模板；Session 汇总仅在所有已计价调用解析出的模板一致时采用该模板，否则回退顶层模板（仍没有则 `$0.00`）。
- 模板把数字放在示例数字的位置：`$0.00`、`￥0.00`、`0.00 credits`、仅数字 `0`；小数位取自示例数字，最多 6 位。也可用显式占位符 `{amount}`，此时固定保留两位小数，示例数字不再决定精度。
- 缺失金额按同一装饰显示 `-`（如 `$-`、`￥-`、`- credits`）。正金额小于显示精度的一半时使用 `<$0.01` 一类的下限写法，不显示为 0。

### 折扣与加价

折扣与加价只作用于**自定义口径**（三元组第三项），不会改动 OpenCode 报价或内置快照。它们是对配置费率的**乘法因子**：

- `1` 表示原价；小于 `1` 是折扣（`0.8` 按八折计费，`0` 免费）；大于 `1` 是加价（`1.2` 按 120% 计费）。只能是非负有限数字，因此不会出现负费用。
- 字段名统一为 `discount`（也可用别名 `multiplier`、`factor`）。数值不是百分比：写 `0.8`，不是 `20`。
- 因子可以是一个数字（同时作用于所有 token 分类），也可以是按分类指定因子的对象：`{ "input": 0.5, "output": 1, "cacheRead": 2 }`。对象支持的键与费率相同：`input`、`output`、`cacheRead`、`cacheWrite`；省略或无效的分类按 `1` 处理，不补零。`output` 因子同时作用于按输出费率计费的 reasoning token。单个对象没有任何有效分类时，该字段视为无效并被丢弃。
- 对象因子同样可用于 `discountWindows` 条目；不同级别对同一分类的因子分别相乘，分类之间互不影响。

共四级，同时命中时**相乘**：

| 级别 | 配置位置 | 触发条件 |
| --- | --- | --- |
| 提供商整体 | `providers.<provider>.discount` | 该提供商的所有调用 |
| 提供商时间窗 | `providers.<provider>.discountWindows[]` | 调用创建时间落入匹配的 window |
| 模型整体 | `models.<key>.discount` | 该模型的所有调用 |
| 模型时间窗 | `models.<key>.discountWindows[]` | 调用创建时间落入匹配的 window |

```jsonc
{
  "timezone": "Asia/Shanghai",
  "providers": {
    "acme": {
      "discount": 0.95,
      "discountWindows": [
        { "windows": [{ "start": "00:00", "end": "08:00" }], "discount": 0.5 }
      ]
    }
  },
  "models": {
    "acme/coder": {
      "prices": { "input": 10, "output": 30 },
      "discount": 0.9,
      "discountWindows": [
        { "windows": [{ "start": "09:00", "end": "18:00", "days": [1, 2, 3, 4, 5] }], "discount": 1.1 }
      ]
    }
  }
}
```

工作日 10:00 的调用命中提供商整体、模型整体和模型时段，但不命中 `00:00–08:00` 的提供商时段，因子为 `0.95 × 0.9 × 1.1 = 0.9405`，费率按此缩放。凌晨 03:00 的调用改为命中提供商时段而不命中模型时段，因子为 `0.95 × 0.5 × 0.9 = 0.4275`。

按分类设置不同因子时，把数字换成对象即可，例如 `{ "input": 0.5, "output": 1, "cacheRead": 2 }` 表示输入按五折、输出原价、缓存读按两倍计费，未写的 `cacheWrite` 保持原价；四级中命中的输入因子、输出因子和缓存读因子会分别相乘后再乘到对应费率上。

规则细节：

- 每个级别最多取**一个**因子：`discountWindows` 按数组顺序检查，第一个命中的生效；没有 `windows` 的条目是兜底。同一级别里多个时段需要同时生效时，把它们合并进同一个条目的 `windows` 数组（数组内是「或」）。不同级别之间才是相乘关系。
- `providers` 的键是**提供商 ID**（`opencode.json` 中 `providers` 的顶层键，或内置提供商 ID），不是 `provider/model`。查找时先取精确的提供商条目，再用 `*` 补齐它未写的字段（`discount` 与 `discountWindows` 各自独立回退，同名字段整块取值，不逐条合并时段）。模型级 `*` 仍按原有查找顺序生效。
- **提供商折扣只缩放已经由模型规则给出价格的调用。** 如果某次调用没有匹配的模型规则（没有 `prices`／`schedules`），自定义口径仍记为缺失，折扣不会凭空创造价格。
- 提供商和模型两级都会作用到同一条调用；不同级别的因子都会相乘，因此可以叠加出很低的等效价格（例如各级都是 `0.1` 时），也可以叠加成加价。使用分类对象时按分类分别相乘，未配置的分类按 `1` 参与。插件不做上下限截断，只保证结果非负。
- 当 `discount` 改变了已定价调用的自定义金额时，侧边栏、弹窗 Session 与 By Model 会在自定义金额后附上未折扣原价并加删除线（如 `￥8.00 ~~￥10.00~~`）。合计后正好等于配置费率时（倍率全为 `1`，或折扣与加价互相抵消）不显示第二个金额；分类因子只影响调用中实际出现的分类，若合计与原价一致同样不显示。自定义口径无价时仍只显示带单位的 `-`。子代理单行摘要无法绘制删除线，改为直接追加原价。
- 侧边栏与弹窗的 `Discount` 行显示当前活动模型的生效时段与四级合并倍率（如 `22–06 0.5×`），下一次变化另起 `Next` 行（如 `Next Thu 06 full price`），避免两段内容挤在一行。各分类合并倍率不同时逐项列出有变化的分类（如 `input 0.5×, cacheRead 2×`），省略的分类即原价；详细模式为每项附上百分比说明。它按当前时间解析，并在到达下一个时段边界时重新计算，不轮询历史；弹窗详细模式使用完整 `HH:MM` 与百分比。只有带倍率或时段的**模型**规则才显示这两行：仅有提供商级配置而该模型没有费率时，调用本身仍无法计价，因此不显示。
- 时间窗与费率时段共用顶层 `timezone`，匹配的是**每条消息的创建时间**，规则与[时段与匹配](#时段与匹配)完全一致（含跨午夜、`days` 归属开放日、无效时区回退）。
- By Model 详细模式的费率行会附带因子，例如 `Custom · Custom · all incoming sizes · 12 calls · 0.72× (28% off)`，加价则显示 `1.25× (25% markup)`；展示的是四级相乘后的**单一**因子，已缩放到每个展示费率。分类因子不同时改为逐项列出有变化的分类，例如 `input 0.5× (50% off), cacheRead 2× (100% markup)`。因子全为 `1` 时不显示。
- `discountWindows` 可简写为 `discounts`；条目内也可用 `windows` 数组或直接写 `start`／`end`／`days`。
- 折扣参与文件与 `options.customPricing` 的合并：同键模型整条替换、同键提供商整条替换，未覆盖的级别保持文件配置。

### 排查

三元组第三项显示 `-`（无任何调用可计价）或数字后带 `+`（部分调用可计价）时，打开 `/token-usage` 查看 By Model。紧凑模式会在模型行下提示 `Custom price missing for N calls`；详细模式下，每个模型按实际采用的口径与费率分组列出费率行（自定义行以 `Custom · Custom · …` 开头），末尾的 `Unpriced: …` 行给出各口径无法计价的调用数，可直接找到 `Custom` 对应的计数。常见原因：

- 键写成了 `modelID`、`name` 或缺少 provider 前缀。
- 只配置了带 `#variant` 的键，而实际调用不带 variant：不带 variant 的调用不会命中 variant 键，也不会反向回落到它。反之，只配置 `provider/model` 可以覆盖该模型的所有 variant。
- variant 名称与实际调用不一致。键和 variant 都不区分大小写，所以 `#High` 能匹配 `#high`，但 `#fast` 与 `#high`、或目录内置档位（如 `#thinking`、`#pro`）与自定义名称之间是不同的键。
- 没有兜底 schedule，且消息创建时间落在所有 `windows` 之外。
- 实际出现了未配置的 token 类别：例如只配了 `input`／`output`，但调用有 `cache write` 用量。
- 该提供商只配了 `providers.<provider>.discount`，却没有给模型配置 `prices`／`schedules`：折扣只缩放已存在的费率，不会让无价调用变成有价。
- 分类折扣对象写成了无法识别的键（如 `cache_read`、`reasoning`）或非数字值：这些字段会被丢弃并按 `1` 处理；应使用 `input`、`output`、`cacheRead`、`cacheWrite`，reasoning 跟随 `output`。
- 文件不是有效 JSON(C)，被整体忽略；或 `options.customPricing` 拼写／层级错误。
- 规则被 `options.customPricing` 的整条替换覆盖，丢掉了文件里的 `schedules`。

改完保存后，无需重启；下一次刷新统计（例如切换会话、发出一条新消息或重新打开 `/token-usage`）会按新配置重算。

## 例外与更新

[`PRICE_OVERRIDES`](../src/core/pricing/overrides.ts) 保留出处和原因，例如 DeepSeek 的可核实峰值价、Kimi K3 的五分钟缓存写入费率、OpenAI Fast 的长上下文档位，以及腾讯 Hy3 的按量价格。人工条目也不能用假定费率填补未知档位。另有少量已知字段修正：xAI 在 200K 起涨价，换算为 199,999 的严格大于阈值；Z.ai 按时间收费的缓存存储不解释为免费写入；阿里云隐式和显式写入价格不同，不能用聚合写入计数选择其一。

本地手动更新：

```sh
npm run prices:update
npm run lint
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

[价格更新工作流](../.github/workflows/update-prices.yml) 每 4 小时检查一次，也可在 `main` 上手动触发。检查日期、记录顺序、未胜出的费率变化和无关元数据不会触发发布；选定来源、费率或查找结果实际变化时，才检查差异、升级 patch、快进推送价格提交并显式触发该 SHA 的 CI。完整 CI 通过并验证 npm 发布后，才确认 Tag 与 GitHub Release。待发布的手动版本会延期，未完成的自动价格版本只恢复原提交。详见[发布说明](releasing.md)。更新脚本联网，插件运行、正常构建和测试离线。
