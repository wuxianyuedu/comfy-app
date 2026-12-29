#!/usr/bin/env node
/**
 * ui-primitives-rules-p38-p47.cjs —— P38~P47 分片（从 ui-primitives-rules-p38-p58.cjs 拆出）。
 */
const { stripCommentsCached } = require("./ui-primitives-engine.cjs");

module.exports = {
  P38: {
    label:
      "视图 / 逻辑层里手写元素几何的算术（应使用 ~/lib/dom-rect 的 offsetWithin / readLineHeight 等，量测接线走 use-element-box）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过。 */
      if (/use-element-box/.test(t2)) {
        return 0;
      }
      let hits = 0;
      /* ① 两个 rect 相减 / 相加（面板内偏移、相对定位）。 */
      const rectDiff =
        /getBoundingClientRect\s*\(\s*\)[\s\S]{0,120}?[-+]\s*[\s\S]{0,120}?getBoundingClientRect\s*\(\s*\)/g;
      hits += (t2.match(rectDiff) ?? []).length;
      /* ② 行高估算：`scrollHeight` 与另一个量做除法。 */
      const lineHeight = /scrollHeight\s*[/]|[)]\s*[/]\s*\w*[Ll]ines?\.length/g;
      hits += (t2.match(lineHeight) ?? []).length;
      /* ③ 用 `clientHeight` / `clientWidth` 算落点（除以 2、加偏移）。 */
      const viewportMath = /client(?:Height|Width)\s*[/]\s*2\b|client(?:Height|Width)\s*[+-]\s*\w/g;
      hits += (t2.match(viewportMath) ?? []).length;
      /* ④ 自己接线量测：`new ResizeObserver(` **且**手写等值判断落状态。 */
      if (
        /new\s+ResizeObserver\s*\(/.test(t2) &&
        /prev\.(?:width|height|client\w+|scroll\w+)\s*===\s*(?:next|rect|box|el|element)\b/.test(t2)
      ) {
        hits += 1;
      }
      return hits;
    },
  },

  /* ── P39「等一帧再做事」（硬闸，§16.2.4.42）────────────────────────────
   * 形态取「**裸的一帧调度**」，而不取「有没有调 `requestAnimationFrame`」：
   * `use-fps` 与 `WorkflowEditorInner` 的贴合循环是**帧循环**（`step` 自递归
   * 采样 / 收敛判断），不是「等这一轮落定再做下一件事」，形态不同、不该算。
   *
   * ⚠️ 判据要同时看两样 —— 「调了 rAF」且「回调体里没有再次 rAF 自己」：
   * 只数前者会把上面那两处循环算进来（它们是合法的采样器）。
   *
   * ⚠️ 取消是可选的**写法**，但「不取消」是这条账里真实的一半缺陷：三处
   * `use-custom-nodes-settings` 与 `json-viewer` 的高亮注入都写在 effect 里而
   * 没有清理，effect 因依赖抖动重跑时旧帧仍会落地（往已经翻走的面板上滚一次）。
   * 出口的返回取消函数就是为这件事存在的，判据不单独数它 —— 换用出口即自动有。
   *
   * 出口：`~/lib/next-frame` 的 `onNextFrame`（一帧，读刚渲染出来的 DOM）与
   * `afterNextPaint`（两帧，等三方布局库重排完成）。
   */
  P39: {
    label:
      "视图 / 逻辑层里裸写「等一帧再做事」的调度（应使用 ~/lib/next-frame 的 onNextFrame / afterNextPaint）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过。 */
      if (/from\s+"~\/lib\/next-frame"/.test(t2)) {
        return 0;
      }
      let hits = 0;
      const re = /(?:window\.)?requestAnimationFrame\s*\(\s*\(?\s*(?<param>\w+)?\s*\)?\s*=>/g;
      let m;
      while ((m = re.exec(t2)) !== null) {
        const param = m.groups?.["param"];
        /* 帧循环：回调体内再次 rAF（`step` / `tick` 这类自递归采样器）。
         * 取回调体前 900 字符，够跨过循环里的收敛判断与视口下发。 */
        const body = t2.slice(m.index, m.index + 900);
        if (param && new RegExp(`requestAnimationFrame\\s*\\(\\s*${param}\\b`).test(body)) {
          continue;
        }
        /* 双 rAF（`rAF(() => rAF(cb))`）同样计入 —— 它是同一件事的另一档。 */
        hits += 1;
      }
      return hits;
    },
  },

  /* ── P40「复制到剪贴板之后给什么反馈」（硬闸，§16.2.4.43）──────────────
   * 形态取「**调了剪贴板写入出口**」，而不取「有没有 `navigator.clipboard`」——
   * 后者已在 P5 收口（全库只剩 `~/lib/browser-io` 一处实现）。P5 之后剩下的
   * 问题变成：**成败之后界面说什么**，而它在 14 个落点里有六种答案：
   *
   *   · 完全静默（`void copyText(…)`）—— ShellTabs / DebugChainFooter /
   *     ResultCard / ErrorPanel ×2 / `log-export`，其中三处连注释里的理由都不一样
   *    （「按钮上有 flash」/「用户可手动选中」/ 干脆没写）；
   *   · `useFlashState` 亮一下 —— ProjectOutputs / WorkflowNodeJsonPopover /
   *     settings 的 `UsageTestDialog`；
   *   · `toast.success` + `toast.error` —— `use-history-detail-actions` 的复制路径；
   *   · 进 `runAsyncAction` 的成功文案 —— `use-history-list` 的「重试」实为复制；
   *   · 三态 `setOutcome("done" | "failed")` —— `logs/LogRow`；
   *   · 只判 `if (await copyText(…))` 不写失败分支 —— settings 页的加载错误复制。
   *
   * 也就是说 —— **「复制失败了界面说不说、成功了亮不亮」取决于它是哪一处写的**。
   * 用户可见结果是**不同的**：同一句「剪贴板不可用」在一种写法下能落到眼前、
   * 在另一种下连按钮都不变（用户以为复制成功了）。
   *
   * 出口：`~/components/ui/use-copy-feedback` 的 `useCopyFeedback` —— 把
   * 「写剪贴板 → 按成败执行调用处给的反馈」收一次；反馈形态（flash / toast /
   * 行内）仍由调用处决定（那是表现层选择，与 `~/lib/async/async-action` 同款口径）。
   */
  P40: {
    label:
      "视图 / 逻辑层里裸调 copyText 而不接反馈出口（应使用 ~/components/ui/use-copy-feedback 的 useCopyFeedback）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过；出口自身的实现文件也跳过。 */
      if (/use-copy-feedback/.test(t2)) {
        return 0;
      }
      if (t2.includes("~/lib/browser-io")) {
        /* 允许「只是 import 了 copyText 但没调」的情形 —— 计数靠下面的调用。 */
      }
      let hits = 0;
      /* `copyText(` / `copyLogText(` 的**调用**（不是 import 行）。 */
      const re = /\bcopy(?:Text|LogText)\s*\(/g;
      let m;
      while ((m = re.exec(t2)) !== null) {
        const line = t2.slice(Math.max(0, t2.lastIndexOf("\n", m.index)), m.index);
        if (line.includes("import") || line.includes("export function")) {
          continue;
        }
        hits += 1;
      }
      return hits;
    },
  },

  /* ── P41「REST 路由的入参收窄」（硬闸，§16.2.4.44）────────────────────
   * 形态取**两样之一**：① 手写 `isRecord` 收窄守卫；② POST 路由里
   * 「取 JSON 体 → 判是不是对象 → 回 400」那一段入参收窄。
   *
   * ⚠️ 「必填字段校验」不在这条账里：每个端点的字段语义各不相同
   *（`messages` 不能为空 / `image` 必须存在 / `stage` 要能解析），那是域判据。
   * 这条账管的是**在那之前**的公共三步 —— 读得到 JSON 吗、它是不是对象、
   * 不是的话回什么信封。
   *
   * ⚠️ 收口前的实测分歧正是它的价值：5 个文件逐字相同的 12 行；`custom-nodes`
   * 与 `llm/test` 用 `req.json().catch(() => ({}))` —— **畸形 JSON 被静默当成
   * 空对象**，于是同一个坏请求在一种写法下回 `400 请求格式错误`、在另一种下
   * 走到「字段缺失」分支回一句完全无关的话；`workshop/logs` 又把 `isRecord`
   * 就地展开成 `typeof body === "object" && body !== null`；**`llm/test` 与
   * `llm/models` 的 `await currentServerUser();` 丢弃了返回值** —— 鉴权写了
   * 但没判（这两处另有独立修复，见 §16.2.4.44 ③）。
   *
   * 出口：`~/server/lib/request-body` 的 `readJsonRecord`（读 + 判 + 回 400
   * 一次给全）/ `isRecord`（`unknown` 收窄的唯一实现处）。
   */
  P41: {
    label:
      "REST 路由里自写入参收窄 / 自己定义 isRecord（应使用 ~/server/lib/request-body 的 readJsonRecord / isRecord）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 出口自身的实现文件跳过。 */
      if (/server\/lib\/request-body/.test(t2)) {
        return 0;
      }
      let hits = 0;
      /* ① 自己定义 `isRecord`（9 处里 8 处是逐字相同的实现）。 */
      hits += (t2.match(/function\s+isRecord\s*\(/g) ?? []).length;
      /* ② 入参收窄三步：`req.json()` + 400 信封。信封认的是**键**
       *（`error:`），不是 `error` 字样 —— 后者会把 `catch (error)` 的实参、
       * `apiErrorDetail(` 这类标识符一并算成信封，一次纯改名就能判红。 */
      if (
        /(?:req|request)\.json\s*\(/.test(t2) &&
        /NextResponse\.json\(\s*\{[^}]*\berror\s*:/.test(t2)
      ) {
        hits += 1;
      }
      return hits;
    },
  },

  /* ── P42「错误文案里的『动作前缀』」（硬闸，§16.2.4.45）─────────────────
   * `~/lib/error-message` 的 `errorMessage` 早已是「详情」那一半的唯一出口，
   * 但「**是哪个动作失败了**」那一半在收口前有四种写法并存：
   *
   *   · 模板串硬拼 —— `` `工作流列表加载失败：${errorMessage(e, "未知错误")}` ``
   *     （`use-workflow-library` ×2、`server/film/orchestrator` ×2、
   *     `use-cancel-task`）；
   *   · `+` 拼 —— `"无法读取文件：" + errorMessage(e, "未知错误")`
   *     （`use-workflow-import`）；
   *   · **绕开 `errorMessage`** —— `"读取配置失败：" + String(e)`
   *     （`use-custom-nodes-settings` ×4）、
   *     `` `${err instanceof Error ? err.message : "未知错误"}` ``
   *     （`usage-field-editor`）、`"启动解析进程失败：" + e.message`
   *     （`api/custom-nodes` ×2）；
   *   · 动作名被当成 `errorMessage` 的 **fallback 参数** ——
   *     `errorMessage(e, "保存失败")`。这一档**不算违规**（结果自然就是
   *     「保存失败」），但它表达不了「动作 + 详情」两段式，所以本条判据
   *     只管前三档。
   *
   * 第三档才是真正的缺陷：`String(e)` 对 `new Error("")` 产出 `"Error"`、
   * 对 tRPC 的对象抛值产出 `"[object Object]"`，而且**绕过网络层翻译** ——
   * 同一个文件里其它落点走 `errorMessage`，于是用户会在同一块面板上看到
   * 两种质量并存的文案。
   *
   * 判据取**「动作前缀 + 冒号 + 紧跟一个错误取值动作」这个签名**：
   *
   *   ① 一个以动作名结尾的字符串字面量 / 模板串尾，紧跟全角或半角冒号；
   *   ② 冒号之后 40 字符内出现 `errorMessage(` / `String(e…)` / `.message` /
   *      `instanceof Error` 之一。
   *
   * 两个条件同时成立才计 —— 只数冒号会把任何「标题：正文」的界面文案算上
   *（那是合法的），只数 `String(` 会把日志里的其它转换算上。
   *
   * 出口：`~/lib/error-message` 的 `errorText(e, action, fallback?)`。
   */
  P42: {
    label:
      "视图 / 逻辑 / 服务端里自拼错误文案的「动作前缀」（应使用 ~/lib/error-message 的 errorText）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（与 P39/P40 同款：换用出口即自动合规）。 */
      if (/\berrorText\s*\(/.test(t2)) {
        return 0;
      }
      let hits = 0;
      /* ① 「…：」紧跟 ② 错误取值动作。冒号可为全角或半角（+ 空格）。 */
      const re = /[：:]\s*\+?\s*\$?\{?/g;
      let m;
      while ((m = re.exec(t2)) !== null) {
        /* 前缀那一侧必须有**出错语义**的字面量 —— 否则只是普通的
         * 「标题：正文」界面文案（判据太宽会逼人改坏文案）。
         *
         * 词表取实测出来的四类：`失败` / `异常` / `错误` / `无法`（含「不能」
         * 与「读取不出来」这类）。`无法读取文件：` 是这条账里的真实落点，
         * 只认「失败」会把那一处整个漏掉 —— 而漏掉的那一半恰恰是最常见的一档。 */
        const before = t2.slice(Math.max(0, m.index - 40), m.index);
        if (!/(?:失败|异常|错误|出错|无法|不能|未找到|不存在)/.test(before)) {
          continue;
        }
        const after = t2.slice(m.index, m.index + 60);
        if (
          /errorMessage\s*\(/.test(after) ||
          /String\s*\(\s*(?:e|err|error)\b/.test(after) ||
          /\bcatch(?:Message|Message)\s*\(/.test(after) ||
          /instanceof\s+Error/.test(after) ||
          /\b(?:e|err|error)\.message\b/.test(after)
        ) {
          hits += 1;
        }
      }
      return hits;
    },
  },

  /* ── P43「复制失败时那句提示」（硬闸，§16.2.4.46）───────────────────────
   * 这是 P40 的**下一层**。P40 把「成败之后界面说不说」收口之后，剩下的是
   * **说了什么** —— 实测 10 个落点给失败提示时每一处都手写同一句话，而有
   * **5 种变体**（`请手动选中后复制` ×5 / `请手动选中复制` ×1（漏了「后」）/
   * `请在下方展开后手动选中复制` ×2 / `请手动选中日志后复制` ×1 /
   * `请到创作台手动重跑` ×1）。
   *
   * 判据取**固定句的语义内核**「剪贴板不可用」（浏览器拒绝写剪贴板的唯一原因，
   * 与落点无关），而不取「复制失败」四个字 —— 后者是**标题**，与
   * `errorText` 的动作前缀同族，各面板本来就该说得不一样。
   *
   * 出口：`~/components/ui/use-copy-feedback` 的 `copyFailureText(target?)` ——
   * 固定句走出口、**界面位置**（只有调用处知道的事）经参数注入。
   */
  P43: {
    label:
      "视图 / 逻辑层里手写「复制失败」的固定提示句（应使用 ~/components/ui/use-copy-feedback 的 copyFailureText）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/\bcopyFailureText\s*\(/.test(t2)) {
        return 0;
      }
      return (t2.match(/剪贴板不可用/g) ?? []).length;
    },
  },

  /* ── P44「把一段文本按最大长度截断」（硬闸，§16.2.4.48）──────────────────
   * 全库十余处各写一遍「超长就切一刀」，而**长度上限、截断方向、省略标记**
   * 三件事各写各的：上限 600 / 2000 / 4000 / 8000 散落，标记有 `…` /
   * `\n…(truncated)` / `…(truncated, 原始 N 字符)` / **什么都不加**。
   *
   * ⚠️ **上半限的判据要取对，否则误报会把判据逼成噪音**：本仓库里
   * `slice(0, 8)` / `slice(0, 12)` 大量出现在「id / sha 短码」上
   * （`taskId.slice(0, 12)`、`hash.digest("hex").slice(0, 8)`），那些**不是**
   * 本条账 —— 短码本来就是完整标识，旁边的 `…` 是显示约定而不是「这段被切了」。
   * 两条账的分界是**量级**：prose 的预算是「一句话 / 一行」（≥ 24），
   * 短码是「几个字符」（≤ 16）。判据因此取 **N ≥ 24**。
   *
   * 判据：`slice(0, N)` / `substring(0, N)`（N ≥ 24）**且**同一条语句里
   * 出现省略标记（`…` / `truncated`）—— 两个条件同时成立。
   * 出口：`~/lib/text-clamp` 的 `clampText`（上限走具名常量，见该模块）。
   */
  P44: {
    label: "视图 / 逻辑 / 服务端里自写文本截断（应使用 ~/lib/text-clamp 的 clampText）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/\bclampText\s*\(/.test(t2)) {
        return 0;
      }
      return (
        t2.match(
          /\.(?:slice|substring)\(0, *(?:2[4-9]|[3-9][0-9]|[0-9]{3,})\)[^;\n]{0,40}(?:…|truncated)/g,
        ) ?? []
      ).length;
    },
  },

  /* ── P45「一个异步动作重试几次、退避多久」（硬闸，§16.2.4.49）────────────
   * 三处各写一份重试策略（WS 重连 / history 轮询 / Ollama 就绪），形状只有
   * 两种（指数退避 + 上限 / 固定间隔 + 有界次数），但**没有任何一处说明
   * 为什么这一处用指数、那一处用固定**。
   *
   * 判据取**指数退避的算术**这个签名 —— `… * 2 ** …`（含 `Math.pow(2, …)`）
   * 与本项目的「退避」语义**一一对应**：固定间隔里不出现 `2 **`，而
   * `2 **` 在本仓库唯一的用途就是退避（没有第二类用法）。
   * 这条判据**不**数固定间隔的循环（那太宽 —— `for (let i = 0; i < 5; i++)`
   * 到处都是），固定间隔一侧由具名常量（`retry-policy` 的 `*.baseMs` /
   * `*.maxAttempts`）在 Code Review 与 import 侧约束。
   *
   * 出口：`~/lib/retry-policy` 的 `backoffDelayMs` + 具名策略。
   */
  P45: {
    label: "视图 / 逻辑 / 服务端里自写指数退避算术（应使用 ~/lib/retry-policy 的 backoffDelayMs）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/\bbackoffDelayMs\s*\(/.test(t2)) {
        return 0;
      }
      return (t2.match(/\* *2 *\*\*|Math\.pow\( *2 *,/g) ?? []).length;
    },
  },

  /* ── P46「把一个日期写成可读格式」的**只写日期**那一档（硬闸，§16.2.4.50）─
   * `time-format` 早先收了「相对时间」与「时刻」，但「只写日期」那一档
   * （`YYYY-MM-DD` 在历史日期桶 / 消息中心 / 按天文件名三处各拼一遍；
   * `MM-DD` 行首前缀又一份）与**本地时间戳**（`YYYY-MM-DD HH:mm:ss` 在 6 处
   * runtime / 日志模块逐字相同）没有出口。
   *
   * 判据取**手拼日期的形态**：「`getFullYear()` 后面紧跟 `}-`」（即
   * `` `${d.getFullYear()}-…` `` 这个串）。它精确到「正在把年拼进一个日期串」，
   * 不会命中 `getMonth()` 的其它用法（如 `isSameDay` 的比较）。
   * 出口：`~/lib/time-format` 的 `formatDate` / `formatShortDate` /
   * `formatLocalStamp` / `formatCompactStamp`。
   */
  P46: {
    label: "视图 / 逻辑 / 服务端里手拼日期串（应使用 ~/lib/time-format 的 formatDate 家族）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/\bformat(?:Date|ShortDate|LocalStamp|CompactStamp)\s*\(/.test(t2)) {
        return 0;
      }
      return (t2.match(/getFullYear\(\)\}-/g) ?? []).length;
    },
  },
  /* ── P47「扩展名 ⇄ MIME 类型」的映射表（硬闸，§16.2.4.51）──────────────
   * 同一件事在全库有 **6 份互不相同的映射表**，而它们互相矛盾：
   * `image/avif` 只在其中两份里有、`image/webp` 在一份里缺，`api/generated`
   * 那份还多背了 `text/plain` / `application/json`（它服务磁盘上的任意产物）。
   * 同一个上传文件在「走 resolveMediaBytes 兜底」与「走 prepare 路由落盘」
   * 两条路径上会得到不同的扩展名与 Content-Type。
   *
   * 判据锚**映射表的形态**：一条形如 `"image/xxx": "ext"` 或 `".ext": "image/xxx"`
   * 的字面量对。它精确到「正在把扩展名与 MIME 记成一张表」，不会命中
   * 单个 `?? "image/png"` 兜底（那是调用处的域选择，另算）。
   * 出口：`~/lib/media/mime-ext` 的 `mimeForExt` / `extForMime` /
   * `extOfPath` / `stemOfPath` / `contentTypeForPath`。
   */
  P47: {
    label: "视图 / 逻辑 / 服务端里自写「扩展名 ⇄ MIME」映射表（应使用 ~/lib/media/mime-ext）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/\b(?:mimeForExt|extForMime|extOfPath|stemOfPath|contentTypeForPath)\s*\(/.test(t2)) {
        return 0;
      }
      const mimeToExt = t2.match(/"\w[\w.+-]*\/[-\w.]+"\s*:\s*"[a-z0-9]{2,5}"/g) ?? [];
      const extToMime =
        t2.match(/"\.?[a-z0-9]{2,5}"\s*:\s*"(?:image|video|audio)\/[-\w.+]+/g) ?? [];
      return mimeToExt.length + extToMime.length;
    },
  },

  /* ── P48「`unknown` 当宽松对象视图读」（硬闸，§16.2.4.52）────────────────
   * 收口前全库有 **四份**这个实现，而它们**各叫各的名字**：
   *   workflow-utils 的叫 `asRecord`、`lib/comfyui/raw` 的也叫 `asRecord`、
   *   `api-channel-core` 的**叫 `isPlainRecord` 却不排除数组**、
   *   `use-param-wiring` 的叫 `isPlainRecord`（真排除数组）。
   * 第三处最危险：与 `~/lib/is-record` 的严格版**同名不同义**。
   *
   * 判据锚**转成视图**的那一处形态：`typeof X === "object" && X !== null`
   * 之后紧跟 `as Record<string, unknown>`（同一变量名，反向引用钉住）。
   * 出口：`~/lib/is-record` 的 `isRecord` / `isPlainRecord` / `asRecord`。
   *
   * ⚠️ **判据刻意不数另外两种形态**（写宽了会逼人改坏代码）：
   *   · `typeof e === "object" && e !== null && "message" in e` —— 这是
   *     「就地读一个字段」，用出口要写成 `asRecord(e)?.message` 再判类型，
   *     反而多一层（`error-message.ts` / `repository-user.ts` 属此类）；
   *   · 取反早退守卫（`if (typeof body !== "object" || body === null) return null`）——
   *     取反早退的**守卫**，收窄后立刻用掉，没有「视图」这回事
   *     （`api-error.ts` / `comfy-readiness-client.ts` 属此类）。
   *   第一版判据把这两种一起算进来，实测报出 **24 处**，其中一半是上面两种 ——
   *   与 P44「N ≥ 24」、P45「不数固定间隔」同一条教训：**判据太宽会逼人改坏**。
   * 豁免 `is-record.ts` 自身（定义处）。
   */
};
