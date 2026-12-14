# 小圣杯 · 圣殿精炼 API v2

适用于独立客户端和 Bangumi 插件。2026-12-12 更新。配套的 [OpenAPI 3.0 文件](./refinement-v2.openapi.json) 包含请求模型、完整响应样例和错误示例，可导入支持 OpenAPI 的接口工具。

> **上线前请关闭 POST 自动重试。** 每次正常结算都会扣费，包括停滞、受损和崩坏。生产环境不要执行测试精炼。文中的数据由隔离测试生成，示例报价不可复用。

## 从旧版升级

旧接口 `POST /api/magic/refine/{characterId}` 已停止结算，只返回升级提示。新版先获取面板，再由玩家选择模式、确认费用与风险，最后提交一次。旧等级自动保留，无需调用迁移接口。

生产服务地址为 `https://tinygrail.com`。三个调用均使用当前登录账号，路径中的 `characterId` 是角色 ID，对应圣殿对象的 `CharacterId`，请勿传圣殿的 `Id` 或玩家 ID。

| 用途 | 方法与路径 | 成功时的 `Value` |
| --- | --- | --- |
| 查看或刷新面板，免费 | `GET /api/magic/refine/v2/{characterId}` | 面板对象，含最新 10 条以内的记录 |
| 结算一次 | `POST /api/magic/refine/v2/{characterId}` | 结算后的完整面板，含新报价和下一次概率 |
| 读取更早的记录 | `GET /api/magic/refine/v2/{characterId}?before={id}` | 记录数组，最多 10 条 |

### 认证与返回格式

- 原生客户端可沿用有效的小圣杯登录令牌。请求头为 `x-access-token: <token>`，直接传令牌，不加 `Bearer`。只发往小圣杯 HTTPS API，勿写入 URL、日志或源码。
- 已登录的网页可以直接携带会话 Cookie。跨域请求受服务端来源白名单限制，使用 Cookie 时设置 `credentials: "include"`。使用 Cookie 时请省略令牌头，即使空的令牌头也会优先进入令牌认证。
- 建议发送 `Accept: application/json` 和 `X-Requested-With: XMLHttpRequest`。POST 还需 `Content-Type: application/json`。收到 HTTP 401、登录跳转或登录页时重新授权，避免跟随重定向转发凭据。
- 先检查 HTTP 状态，再检查 JSON 的 `State`。只有 `State === 0` 且存在有效 `Value` 才能继续。业务错误一般为 HTTP 200、`State: 1`，提示在 `Message`。参数格式错误也可能直接返回 HTTP 400。

## 1. 获取当前报价

```http
GET /api/magic/refine/v2/1 HTTP/1.1
Host: tinygrail.com
Accept: application/json
X-Requested-With: XMLHttpRequest
x-access-token: <token>
```

以下是第一次打开一座已有 +8 等级的圣殿时的示例。客户端应禁用面板缓存。

```json
{
  "State": 0,
  "Value": {
    "Refine": 8, "Assets": 4000, "Sacrifices": 2500, "Balance": 1000000,
    "Quote": "2.3/3/2/8/0", "Legacy": true, "Previous": null,
    "Peak": 8, "TotalCost": "0", "Attempts": 0,
    "Options": [
      {"Mode":0,"Cost":42998,"BaseOdds":[7,57,14,8,14],"Odds":[7,57,14,8,14]},
      {"Mode":1,"Cost":64497,"BaseOdds":[2,57,22,13,6],"Odds":[2,57,22,13,6]},
      {"Mode":2,"Cost":51598,"BaseOdds":[29,35,9,3,24],"Odds":[29,35,9,3,24]}
    ],
    "History": []
  }
}
```

| 面板字段 | 客户端处理 |
| --- | --- |
| `Refine` / `Peak` | 当前等级 / 新版最高等级。最高等级包含起始继承等级，仅作记录，不保底。当前等级 ≥ 25 时显示彩色白金边框，降到 24 及以下恢复普通边框。 |
| `Assets` / `Sacrifices` | 固定资产 / 献祭量，两者都须至少 2,500 股。每次结算消耗 1 股固定资产。 |
| `Balance` | 当前资金余额，单位 cc，可能有小数。结算后立即同步到账户、交易页和精炼面板。 |
| `Quote` | 本次面板的报价字符串。按原样回传，不拆分、不拼接。每次结算后必须换用返回的新值。 |
| `Legacy` | 为 true 时，提交前必须向玩家说明继承等级可能清零，并取得明确确认。只查看面板不消耗资源。 |
| `Previous` | 当前生效的上一次结果编号，初始为 null。编号 0 表示奇迹，不能用真假判断代替判空。 |
| `Attempts` / `TotalCost` | 新版累计结算次数 / 累计原始扣费。调价返差额单独入账，不改写历史费用。面板的 `TotalCost` 为十进制**字符串**。 |
| `Options` | 按 `Mode` 选择方案。每项含本次费用 `Cost`、应用上次结果前的 `BaseOdds` 和实际概率 `Odds`。 |
| `History` | 按记录 ID 降序排列，最新一条在下标 0。无历史时返回空数组。 |

### 模式和结果

`Mode` 为整数，0 普通、1 稳固、2 极限。直接显示所选方案的 `Cost` 和 `Odds`，不要在客户端叠加节日加成或重算概率。费用为 0 表示超出费用范围，应禁用提交。余额低于费用时也应禁用提交。

`Odds` 和 `BaseOdds` 均为 5 个整数百分比，合计 100。数组下标与 `Outcome`、`Previous` 共用以下编号。

| 下标 | 结果 | 等级变化 | 影响下一次的状态 |
| --- | --- | --- | --- |
| 0 | 奇迹 | +2 | 神眷 |
| 1 | 成功 | +1 | 顺势 |
| 2 | 停滞 | 不变 | 领悟 |
| 3 | 受损 | −1，最低为 0 | 逆境 |
| 4 | 崩坏 | 归零，包括继承等级 | 余烬 |

## 2. 玩家确认后提交一次

```http
POST /api/magic/refine/v2/1 HTTP/1.1
Host: tinygrail.com
Accept: application/json
Content-Type: application/json
X-Requested-With: XMLHttpRequest
x-access-token: <token>

{"Mode":0,"Quote":"2.3/3/2/8/0","AcceptLegacyRisk":true}
```

- `Mode` 和非空的 `Quote` 必填。服务器决定费用、概率和结果。不要提交本地余额、等级或随机数。
- 上例的 `AcceptLegacyRisk: true` 仅适用于玩家已经确认继承风险的这次操作。通常传 false。官方面板还会对精炼 +10 及以上或选择极限的操作二次确认。
- 提交期间锁定按钮，每个账号和圣殿只保留一个进行中的请求。使用动画时，先同步结算数据，再等待动画结束。跳过动画不得重新发起 POST。

成功响应与 GET 的面板结构相同。下面是上例普通精炼成功后的完整响应。

```json
{
  "State": 0,
  "Value": {
    "Refine": 9, "Assets": 3999, "Sacrifices": 2500, "Balance": 957002,
    "Quote": "2.3/3/2/9/1", "Legacy": false, "Previous": 1,
    "Peak": 9, "TotalCost": "42998", "Attempts": 1,
    "Options": [
      {"Mode":0,"Cost":51598,"BaseOdds":[7,57,14,8,14],"Odds":[7,62,14,8,9]},
      {"Mode":1,"Cost":77397,"BaseOdds":[2,57,22,13,6],"Odds":[2,62,22,13,1]},
      {"Mode":2,"Cost":61917,"BaseOdds":[29,35,9,3,24],"Odds":[29,40,9,3,19]}
    ],
    "History": [
      {
        "Id": 1, "TempleId": 3, "UserId": 2, "CharacterId": 1,
        "PreviousLevel": 8, "FinalLevel": 9, "Peak": 9,
        "Mode": 0, "Outcome": 1, "Cost": 42998, "TotalCost": 42998,
        "Attempts": 1, "Odds": "7,57,14,8,14", "Roll": 42,
        "LogTime": "2026-12-14T23:07:58.7969474+08:00"
      }
    ]
  }
}
```

本次花费从 `History[0].Cost` 读取，为 42,998 cc。面板中普通模式的 51,598 cc 是**下一次**费用。使用 `History[0].Outcome` 判定本次结果，不能仅根据等级差推断。返回的 `Balance` 已扣费，不要再减一次。

## 3. 获取更早的历史记录

若面板已加载的记录数少于 `Attempts`，取当前列表最后一条的 `Id` 作为 `before`。例如最旧一条记录的 ID 为 101 时，请求 `GET /api/magic/refine/v2/1?before=101`。只返回 ID 小于 101 的记录。按 ID 去重追加，返回空数组或已加载全部记录时停止。

```json
{"State":0,"Value":[]}
```

`before` 必须为正数，省略或传 0 会返回完整面板。记录的 `Id` 是 64 位整数。记录中的 `Odds` 是逗号分隔的字符串，`Roll` 是 0 至 99 的整数，`TotalCost` 是十进制数值。大数请使用支持精确整数和十进制的解析方式。`LogTime` 为日期时间字符串，解析时兼容带偏移量和不带偏移量的形式。

## 4. 失败和超时处理

```json
{"State":1,"Message":"请先确认继承等级和新版精炼风险。"}
```

| 情况 | 建议处理 |
| --- | --- |
| 继承风险未确认 | 展示风险说明，等待玩家亲自确认，不要将确认字段固定为 true。 |
| 状态已变化、报价过期 | 重新 GET，更新费用与概率，让玩家重新决定。即使上次停滞，旧报价也会失效。 |
| 余额不足、固定资产或献祭量不足 | 提示服务端消息并刷新面板，不在本地扣减。 |
| 账号异常、圣殿不存在或受损 | 停止提交，刷新账号或圣殿信息。 |
| POST 超时、断网、5xx、无法解析或提示结算状态未知 | 禁止自动重发。重新 GET 核对 `History`、`Attempts`、`Quote` 和 `Balance`。若原请求可能仍在处理中，稍后再查。不要自动换新报价重试。 |

客户端实现可参考 [前端请求封装](../src/api/magic.js) 和 [精炼面板](../src/modules/temple-detail/Refinement.jsx)。
