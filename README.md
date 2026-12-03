# 时区覆盖 · 浏览器环境伪装

一个只在浏览器内生效的环境伪装扩展，提供四项能力：**时区覆盖**、**语言伪造**、**中文字体探测屏蔽**、**WebRTC 防泄露**。

**不修改操作系统时间**，**不使用 Chrome 调试协议（CDP / debugger）**，因此不会出现「Chrome 正受自动测试软件控制」之类的调试横幅。

---

## 功能

| 能力 | 说明 |
| --- | --- |
| 时区覆盖 | 改写 `Date` / `Intl.DateTimeFormat`，支持全局时区与按网站设置 |
| 语言伪造 | 改写 `navigator.language(s)`、`Intl` 默认区域，并同步 `Accept-Language` 请求头 |
| 中文字体屏蔽 | 拦截 canvas 宽度探测，让页面认为微软雅黑、苹方等字体未安装 |
| WebRTC 防泄露 | 阻断绕过代理的 UDP，或彻底移除页面内的 RTCPeerConnection |
| 排除列表 | 列表中的网站完全不受影响（时区、语言、字体、请求头全部还原） |
| 实时生效 | 修改设置后当前标签页立即生效，无需刷新 |
| 导入 / 导出 | 配置以 JSON 形式备份、迁移 |

默认时区 `Asia/Shanghai`；语言与字体屏蔽默认关闭，按需开启。

---

## 安装

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）
2. 打开右上角的 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择本文件夹（含 `manifest.json` 的那一层）
4. 建议把图标固定到工具栏

需要 Chrome / Edge 111 或更高版本（依赖 `content_scripts` 的 `world: "MAIN"`）。

权限说明：`storage`（保存配置）、`privacy`（读写 WebRTC 浏览器策略）、`declarativeNetRequestWithHostAccess`（改写 `Accept-Language` 请求头）、`<all_urls>`（在页面注入脚本，这是伪装的前提）。

---

## 使用

**弹窗（点击工具栏图标）**

- 顶部开关：总开关，关闭后所有网站立即恢复系统状态
- 全局时区：按大洲分组的下拉选择
- 本站时区 / 排除此站：为当前网站单独指定时区，或整体排除
- 语言伪装 / 中文字体屏蔽：两个快捷开关（详细配置在设置页）

**设置页（弹窗底部「管理全部规则与伪装设置」）**

- 网站规则表格、排除列表
- 语言伪装：语言列表、常用预设、是否改写请求头
- 中文字体屏蔽：可增删的字体族列表（默认 53 项）
- 效果检测：输入网址查看命中的完整配置
- 备份与迁移

---

## 规则匹配

支持四种写法，匹配精度从高到低：

| 写法 | 匹配 |
| --- | --- |
| `github.com` | `github.com` 及其所有子域 |
| `*.google.com` | 仅子域，如 `mail.google.com` |
| `example.com/path` | 域名 + 路径前缀 |
| `https://example.com/x` | 完整 URL（含协议限定） |

多条规则同时命中时**域名越长越精确的优先**，与规则顺序无关。排除列表优先级高于一切规则。

---

## 语言伪造

开启后覆盖以下接口，且彼此保持一致（不会出现「navigator 说英语、日期却是中文格式」这类破绽）：

| 接口 | 效果 |
| --- | --- |
| `navigator.language` | 列表首项，如 `en-US` |
| `navigator.languages` | 完整列表，返回冻结数组且每次同一实例（与原生一致） |
| `navigator.userAgentData.languages` | 若浏览器提供，同步改写 |
| `Intl.DateTimeFormat` / `NumberFormat` / `Collator` / `RelativeTimeFormat` / `PluralRules` / `ListFormat` / `DisplayNames` / `Segmenter` | 未显式传 locale 时使用目标语言 |
| `Date.prototype.toLocaleString` 等、`Number/BigInt.prototype.toLocaleString`、`String.prototype.toLocaleUpperCase/LowerCase/localeCompare` | 未显式传 locale 时使用目标语言 |
| `Accept-Language` 请求头 | 改写为 `en-US,en;q=0.9` 形式，使服务端语言协商一致（可关闭） |

**不会**改动：`navigator.userAgent` 字符串、`Sec-CH-UA-*` 客户端提示、`navigator.platform`。这些属于另一类指纹，需要单独处理。

显式传入 locale 的调用（如 `new Date().toLocaleString('zh-CN')`）会被尊重，不强制改写——这与真实浏览器的行为一致。

---

## 中文字体屏蔽

**目的**：让脚本的「字体是否安装」探测得出「未安装」的结果，而不是真的去卸载字体。

**机制**：页面执行前重写测量接口。

| 接口 | 效果 |
| --- | --- |
| `CanvasRenderingContext2D.prototype.measureText` | 若 `ctx.font` 的字体族列表包含被屏蔽字体，则剥离后测量，返回等宽于回退字体的 `TextMetrics` |
| `OffscreenCanvasRenderingContext2D.prototype.measureText` | 同上 |
| `FontFaceSet.prototype.check`（即 `document.fonts.check`） | 命中被屏蔽字体时返回 `false` |

字体族列表通过浏览器自身的 CSS 解析器拆解（设置 `style.font` 后读 `fontFamily`），不依赖正则，能正确处理 `48px/1.5 "Microsoft YaHei", monospace` 这类复合写法。测量结束后 `ctx.font` 会还原。

实测（Windows + Chrome 158，探测字符串 `mmmmmmmmmmlli`，48px）：

| | 屏蔽前 | 屏蔽后 |
| --- | --- | --- |
| `"Microsoft YaHei", monospace` | 488.09 | **312** |
| `monospace` | 312 | 312 |
| `"Arial", monospace`（未屏蔽） | 431.84 | 431.84 |
| `document.fonts.check('16px "Microsoft YaHei"')` | `true` | **`false`** |

**不改变页面实际排版**：页面里正常使用微软雅黑的文字仍然照常渲染。

**无法覆盖**：基于 DOM 布局的探测（`span.offsetWidth` / `getBoundingClientRect` 对比）。浏览器没有提供可用于拦截布局测量的钩子，这类探测仍然能识别出字体已安装。多数指纹库（如 fingerprintjs）用的正是 DOM 方案，canvas 方案多见于轻量检测脚本。

---

## WebRTC 防泄露

WebRTC 为了建立点对点连接，会绕过代理直接发包，其中 STUN 请求会把**真实公网 IP** 暴露给网页——这与是否挂着代理无关。这是最常被忽视的一种泄露。

| 选项 | 实现 | 效果 |
| --- | --- | --- |
| 关闭 | 不处理 | 浏览器默认，会泄露公网 IP |
| 仅隐藏本机地址 | `default_public_interface_only` | 隐藏内网 IP，公网出口仍暴露 |
| 阻断非代理 UDP（推荐） | `disable_non_proxied_udp` | ICE 候选降为 0；WebRTC 的 UDP 必须走代理。未用代理时会关闭 WebRTC 的 UDP 通道，可能影响视频通话 |
| 完全禁用 WebRTC | 上者 + 页面内移除 `RTCPeerConnection` | 站点无法发起任何 WebRTC 连接 |

前两项通过 `chrome.privacy.network.webRTCIPHandlingPolicy` 写入浏览器设置，**作用范围是全局的**：即使某个站点在排除列表里，该策略依然生效（这是浏览器接口的限制，无法按站点设置）。第四项的「页面内移除」是注入脚本实现的，**遵守排除列表**。

关闭功能、关闭总开关或卸载扩展后，Chrome 会把该策略恢复为默认值（扩展控制的设置会随扩展失效而还原）。

---

## 验证是否生效

在任意网页按 `F12`，控制台执行：

```js
// 时区
new Date().toString()
new Date().getTimezoneOffset()
Intl.DateTimeFormat().resolvedOptions().timeZone
new Date(2026, 0, 1, 0, 0, 0).toString()

// 语言
navigator.language
navigator.languages
Intl.DateTimeFormat().resolvedOptions().locale
new Date().toLocaleDateString()

// 字体（应等于 monospace 的宽度）
const c = document.createElement('canvas').getContext('2d');
c.font = '48px "Microsoft YaHei", monospace'; const a = c.measureText('mmmmmmmmmmlli').width;
c.font = '48px monospace';                    const b = c.measureText('mmmmmmmmmmlli').width;
console.log(a, b, a === b);                   // 屏蔽生效时应相等
document.fonts.check('16px "Microsoft YaHei"'); // 应为 false

// WebRTC（返回的候选里不应出现你的公网 IP）
const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
pc.onicecandidate = e => e.candidate && console.log(e.candidate.candidate);
pc.createDataChannel('t'); pc.createOffer().then(o => pc.setLocalDescription(o));
```

修改设置后如页面无变化，刷新一次即可（SPA 站内跳转会自动检测）。

---

## 工作原理

1. `manifest.json` 注册了两个在 **`document_start`** 注入的内容脚本：
   - `page/shim.js`：**`world: "MAIN"`**，运行在页面主世界、早于页面自身的任何脚本；
   - `shared/rules.js` + `content/bridge.js`：运行在隔离世界，负责算出本框架实际生效的配置。
2. 隔离世界直接读取 `chrome.storage.local` 并在本地解析规则（快路径），同时向 Service Worker 询问一次权威结果（能拿到标签页真实顶层地址，子框架规则更准确），再通过 `postMessage` 把配置下发给主世界。
3. 主世界补丁根据配置启用对应改写：时区（`Date` / `Intl.DateTimeFormat`）、语言（`navigator` / `Intl` / `toLocale*`）、字体（`measureText` / `FontFaceSet.check`）。
4. Service Worker 用 `declarativeNetRequest` 动态维护一条 `Accept-Language` 改写规则（条件里带上排除列表的域名），并通过 `chrome.privacy` 同步 WebRTC 浏览器策略。

时区偏移按 IANA 数据库实时计算（`Intl` + `formatToParts`），**夏令时自动正确**，无需内置时区表。`getTime()` / `Date.now()` / `toISOString()` 始终返回真实时间戳，提交给服务器的时间不会错乱。

---

## 性能开销

补丁注入耗时 **约 0.85 ms**（脚本解析 + 初始化），常驻内存 **约 38 KB**。单次调用成本（Node V8 实测，单位：纳秒）：

| 操作 | 原生 | 启用时区后 | 说明 |
| --- | --- | --- | --- |
| `Date.now()` / `getTime()` | 48 ns | 190 ns | 仅 Proxy 构造开销 |
| `getHours()`（同一毫秒内） | 81 ns | **208 ns** | 按时间戳记忆，命中即返回 |
| `getHours()`（跨毫秒） | 81 ns | 4.9 µs | 需一次 `Intl.formatToParts` |
| `toLocaleString()` | 1.1 µs | **2.9 µs** | v1.2.1 起缓存 formatter |
| `String(date)` | 0.9 µs | 7.6 µs | 一次 `formatToParts` + 一次时区名 |

换算：60fps 动画每帧读一次 `getHours` 约 0.3 ms/秒（单核 0.03%）；渲染 1000 行表格、每行一次 `toLocaleString()` 约 2.9 ms。

`toLocaleString` 在 v1.2.0 及之前是 47 µs（每次调用都会重建 `Intl.DateTimeFormat`），v1.2.1 改为按「语言 + options」缓存实例后降到 2.9 µs。

---

## 与基于调试协议的方案对比

| | 本扩展 | CDP / debugger 方案 |
| --- | --- | --- |
| 调试横幅 | 无 | 有（「正在调试此浏览器」） |
| 修改系统时间 | 否 | 否 |
| 页面加载前即生效 | 除首 5ms 内联脚本外均生效 | 完全生效 |
| 覆盖 Worker | 否 | 是 |
| 语言 / 字体伪造 | 支持 | 通常不支持 |

---

## 已知限制

1. **首屏内联脚本存在约 5ms 竞态。**
   配置只能通过异步接口（`chrome.storage`）取得，而 `document_start` 到第一段内联脚本之间往往不足 1ms。实测配置在文档开始执行后约 5.6ms 下发，因此**文档最顶部、由内联脚本同步读取**的情况可能读到系统原值；此后的一切读取（站点打包脚本、事件回调、DOMContentLoaded 之后）均正确。外部脚本受网络延迟保护，通常不受影响。
2. **DOM 布局方式的字体探测无法拦截**（见上文字体一节），这是浏览器能力的边界。
3. **Web Worker / Service Worker 内的 `Date`、`navigator` 不覆盖**，它们有独立的 JS 全局环境。
4. **浏览器内部页面无法注入**：`chrome://`、扩展页、应用商店等。
5. **`Accept-Language` 改写作用于请求层**，排除列表中的域名会被跳过；但 IP 形式的排除项（如 `127.0.0.1`）无法表达为 DNR 的域名条件，这些站点的请求头仍会被改写。
6. **WebRTC 的浏览器策略是全局的**：`chrome.privacy` 只能设置浏览器级开关，无法按站点区分；只有「完全禁用 WebRTC」里的页面级移除遵守排除列表。若需要某个站点保留 WebRTC 通话，选「关闭」而不是「完全禁用」。
7. **`getHours()` 等读取类方法在跨毫秒调用时约 4.9 µs**（原生 81 ns）。绝大多数页面无感；若有页面在紧循环里大量读取时间字段，可等待后续的偏移量缓存优化。
8. **不修改系统时间**：命令行、其他浏览器、其他应用都不受影响——这正是本扩展的设计目标。

---

## 隐私

- 无任何网络请求、无遥测、无远程配置。
- 配置仅保存在本机 `chrome.storage.local`。
- 扩展不上报、不记录任何浏览记录。

---

## 目录结构

```
manifest.json
background.js          Service Worker：配置查询、Accept-Language 规则、WebRTC 策略同步
page/shim.js           主世界补丁（Date / Intl / navigator / canvas 测量 / RTCPeerConnection）
content/bridge.js      隔离世界桥接：读取配置并下发
shared/rules.js        设置模型、域名匹配、规则优先级、默认字体列表
shared/zones.js        时区列表、中文名、偏移格式化
shared/ui.css          公共样式
popup/                 工具栏弹窗
options/               设置页
icons/                 图标（16/32/48/128）
tests/test-shim.js     单元测试：82 项断言，可指定系统时区
tests/test-tolocale.js 等价性测试：607 项，验证 toLocale* 与原生逐字节一致
tests/e2e.js           端到端：71 项，真实 Chrome + CDP 加载扩展
```
