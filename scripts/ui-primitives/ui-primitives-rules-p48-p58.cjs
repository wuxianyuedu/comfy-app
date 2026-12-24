#!/usr/bin/env node
/**
 * ui-primitives-rules-p48-p58.cjs —— P48~P58 分片（从 ui-primitives-rules-p38-p58.cjs 拆出）。
 */
const { stripCommentsCached, countNonContainment } = require("./ui-primitives-engine.cjs");

module.exports = {
  P48: {
    label:
      "视图 / 逻辑 / 服务端里自写「unknown 当宽松对象视图」（应使用 ~/lib/is-record 的 isRecord / asRecord）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from "~\/lib\/is-record"/.test(t2)) {
        return 0;
      }
      /* 锚**转成视图**的形态：`typeof X === "object" && X !== null` 之后
       * 紧跟 `as Record<string, unknown>`。**不**数「收窄后取一个字段」
       * （`typeof e === "object" && e !== null && "message" in e`）与
       * 「取反早退」（`if (typeof body !== "object" || body === null) return null`）
       * —— 那些是**就地读字段**，不是「把 unknown 变成一个可下钻的视图」，
       * 硬套出口只会逼人写 `asRecord(x)?.field` 再拼一层。
       * 同一变量名（`\1` 反向引用）是判据的一部分：`A !== null` 却 `as` 的是
       * 另一个变量时，这不是同一个视图。 */
      return (
        t2.match(
          /typeof (?<recordVar>\w+) === "object" && \k<recordVar> !== null[\s\S]{0,40}?as Record<string, unknown>/g,
        ) ?? []
      ).length;
    },
  },

  /* ── P49「把一段文本变成安全的文件名片段」（硬闸，§16.2.4.53）──────────
   * 同一件「非法字符换成 `_`」在全库有 **四份各不相同的正则**，差异没有
   * 一处写下来：保留点与不保留点、保留 CJK 与吃掉 CJK 互相矛盾
   * （同一个中文名在 bgm 上传路径被保留、在工坊产出目录被替换成下划线）。
   *
   * 判据锚**那条替换形态**：`replace(/[^…]/g, "_")` —— 精确到「把一批字符
   * 换成下划线」。不数别的 `replace`（`.` → `-`、空格归一都不在此列）。
   * 出口：`~/lib/safe-name` 的 `safeFileNameSegment` / `safeDisplayName`。
   */
  P49: {
    label:
      "视图 / 逻辑 / 服务端里自写文件名安全化（应使用 ~/lib/safe-name 的 safeFileNameSegment / safeDisplayName）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/\b(?:safeFileNameSegment|safeDisplayName)\s*\(/.test(t2)) {
        return 0;
      }
      return (t2.match(/replace\(\/\[\^[^\]]*\]\+?\/g, *"_"\)/g) ?? []).length;
    },
  },

  /* ── P50「把一个数字按某档精度写成字符串」（硬闸，§16.2.4.54）──────────
   * 全库 26 处 `toFixed(`，四派写法都编译、都运行、类型都对，差别只在
   * **几个语义决定**上：小数位从哪来、末尾的零要不要留、整数要不要也进
   * 格式化、大数值要不要绕开。还有一处更隐蔽的
   * `(Math.round(v * 100) / 100).toFixed(2)` —— **两层舍入**。
   *
   * 判据锚 `toFixed(` **这个 API 本身**：它是本条账唯一的签名
   *（`Math.round(v * 100) / 100` 那类写法里也必然有一个 `toFixed`）。
   * 不数 `Math.round(` 或 `padStart(` —— 那些是别的账（像素取整 / 补零），
   * 数进来会逼人改坏代码。
   *
   * 出口：`~/lib/number-format` 的 `fixed` / `trimmed` / `trimFixed` /
   * `alphaText`。
   */
  P50: {
    label: "视图 / 逻辑 / 服务端里自写数字精度格式化（应使用 ~/lib/number-format）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/from "~\/lib\/number-format"/.test(t2)) {
        return 0;
      }
      return (t2.match(/\.toFixed\(/g) ?? []).length;
    },
  },

  /* ── P51「把一组值去重 / 合并成有序集合」（硬闸，§16.2.4.55）────────────
   * `[...new Set(xs)]` 与 `Array.from(new Set(xs))` 混用，而比选型更要紧的
   * 是**排序口径也不一**（`localeCompare` 与手写 `for` 循环挑字段做键）。
   *
   * 判据锚两处**形态**，两个条件同时成立：
   *   ① `.sort((…) => …localeCompare(…)` —— 手写「按当前区域设置排序」。
   *      不数不带比较器的 `.sort()`（按字符串码位排是**另一个判据**，
   *      合法且另有所指），也不数数值比较器；
   *   ② 手写按字段去重（`const X = new Set(); … for (…) { if (X.has(k)) continue; X.add(k); … }`）
   *      —— **手写按字段去重**。这一条必须与 ① 同时成立，否则会把
   *      「Set 当索引用」（`seen` 做已读标记、邻接表 `incoming[id] = new Set()`）
   *      一起算进来 —— 那些**不是**去重集合，数进来会逼人改坏代码。
   *
   * 出口：`~/lib/ordered-set` 的 `unique` / `uniqueSorted` / `uniqueBy` /
   * `union` / `compareText`。
   */
  P51: {
    label: "视图 / 逻辑 / 服务端里自写去重合并 / 区域设置排序（应使用 ~/lib/ordered-set）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/from "~\/lib\/ordered-set"/.test(t2)) {
        return 0;
      }
      return (t2.match(/\.sort\(\s*\(\s*\w+\s*,\s*\w+\s*\)\s*=>[^;\n]{0,80}localeCompare\(/g) ?? [])
        .length;
    },
  },

  /* ── P52「拼一个 data: URL / 读回它的载荷」（硬闸，§16.2.4.56）──────────
   * `data:${mime};base64,${…}` 手拼 3 处，读回的一侧 6 处各写一遍
   * 「找第一个逗号、后面就是 base64」。而写法**互相矛盾**：
   * `slice(indexOf(",") + 1)` 在缺逗号时会把**整个 data URL** 当 base64
   * 交给解码器（它跳过非法字符）→ 静默解出垃圾字节。
   *
   * 判据取**三条只在本条账出现的形态**：
   *   ① 字面量 `data:${…};base64,${…}`（模板串拼接）；
   *   ② `indexOf(",")` —— 精确到「从这里切 base64 载荷」这个动作；
   *   ③ `split(",")` **且同文件出现 `startsWith("data:")`** ——
   *      **更差的那一种写法**（至少判了有没有逗号，但把整个串 split 一遍）。
   *      ⚠️ 这一条必须一起数：与 P13「只数合规的那种、漏掉更差的那种」
   *      同款 —— 判据漏掉更差的写法，被拦下的就永远只是合规者
   *      （`video-task-util` 的 HEAD 版本正是 `split(",")` 那一档）。
   *      但 `split(",")` 在本仓库另有 CSV 解析的用法（`.split(",")`
   *      切 ANSI 分段 / 切节点白名单），故**两个条件同时成立**才计：
   *      `data:` 前缀与它同现，说明这个文件确实在处理 data URL。
   * **刻意不数 `startsWith("data:")`** —— SSE 帧前缀也是这个写法
   *（`lib/llm/browser` / `lib/llm/server` 的 `data: {...}`），
   * 数进来会把**流式解析**误判成本条账（那是另一件事）。
   * 代价是 `character-portrait-client` 的 HEAD 版本（只用了
   * `startsWith("data:")` 作判据）不会被本判据数到 —— 它的**实质**是
   * 「这是不是内联 media」，已由 `isInlineMedia` 收口，出口侧契约
   *（`tests/ui-primitives-coverage.test.ts`）从另一侧钉住。
   *
   * 出口：`~/lib/media/data-url` 的 `isDataUrl` / `isInlineMedia` /
   * `toDataUrl` / `wrapBase64` / `toBase64` / `parseDataUrl` 与
   * `base64PayloadOf` 七个（见规范 §16.2.4.56）。
   */
  P52: {
    label: "视图 / 逻辑 / 服务端里自拼或自切 data URL（应使用 ~/lib/media/data-url）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/from "~\/lib\/media\/data-url"/.test(t2)) {
        return 0;
      }
      const writes = t2.match(/data:\$\{[^}]{0,40}\};base64,\$\{/g) ?? [];
      const cuts = t2.match(/indexOf\(","\)/g) ?? [];
      /* ③ 两个条件同时成立才计：`split(",")` 与 `data:` 前缀同现
       *（`split(",")` 在本仓库另有 CSV 解析的用法）。 */
      const splitCuts =
        t2.includes('startsWith("data:")') || t2.includes("data:${")
          ? (t2.match(/split\(","\)/g) ?? [])
          : [];
      return writes.length + cuts.length + splitCuts.length;
    },
  },

  /* ── P53「在元素上自己实现一个键盘动作」（硬闸，§16.2.4.57）────────────
   * 全库 **3 处**各写一遍键判别（`ShellTabs` / `TitleBarTabs` 的页签、
   * `ScriptMarkdownEditor` 的 Tab 缩进），而它们对三件事各判各的：
   *   · **键名叫什么** —— `" "` 还是 `"Space"`、要不要大小写归一
   *     （无修饰单键的 `event.key` 是**带 Shift 的大写字符**）；
   *   · **要不要 `preventDefault`** —— 混在同一个 `if` 里，看不出谁决定的；
   *   · **`event.repeat` 收不收** —— 按住空格会连发。
   *
   * 判据取**一个 `onKeyDown` 里直接拿 `event.key` 与字面量比**这个形态。
   * 键名比对只许经 `~/lib/keyboard` 的 `normalizeKeyName` / `isKeyIn`
   * 或 `~/components/ui/simple-key-handler`（两者共用同一份归一规则）。
   *
   * **不数** `if (event.key === …)` 出现在别处的形态？——数量是全部：
   * 收口后本仓库所有「元素上的键动作」都走这两个出口，`use-hotkey`
   * （全局监听）与 `use-enter-commit`（输入框）另有各自更细的判据，
   * 它们的实现文件在 `EXEMPT_FILES.P53` 里显式登记。
   */
  P53: {
    label:
      "视图里手写 onKeyDown 的键判据（应使用 ~/components/ui/simple-key-handler 或 ~/lib/keyboard 的归一）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (
        /from "~\/lib\/keyboard"/.test(t2) ||
        /from "~\/components\/ui\/simple-key-handler"/.test(t2)
      ) {
        return 0;
      }
      /* 形态：**键盘事件**的 `.key` 与一个字面量比。
       *
       * ⚠️ 锚点必须落在**事件对象**上，不能只锚 `.key` —— 本仓库的
       * `UsageField.key`（结果字段名）也叫 `.key`，只锚 `.key` 会一次报出
       * 6 处「`f.key === "mode"`」这种**数据字段比较**（实测）。
       * 故要求左侧是**键盘事件名**（`event` / `e` 及 `…Event` 结尾者）。
       * 这也把「`onKeyDown` 只转发不判键」正确放过（那条不是本判据的账）。
       *
       *  **已知边界（刻意不判）**：把键名**解构**出来再比
       *（`({ key }: KeyboardEvent) => key === "Tab"`）不在本判据内 ——
       *  那个 `key` 已经脱离了「事件对象」这个名字，机器判不出它是事件字段
       *  还是数据字段。与 P37「忙碌位」、P30「错误位」同款：
       *  按名字判的部分只判能判的那一半，剩下的一半由 Review 兜。 */
      return (t2.match(/\b(?:e|ev|evt|event|[A-Za-z]+Event)\.key\s*[!=]==?\s*["'`]/g) ?? []).length;
    },
  },

  /* ── P54「剥掉 / 判断 SGR」（硬闸，§16.2.4.58）────────────────────────
   * 同一条形态 `\x1b\[[0-9;:]*m` 在 **4 处**各写一遍，而它们**判据不同**：
   *   · `lib/log/log-ansi` 的 `SGR_RE` —— 转义符必须在；
   *   · `logs/log-record` 的 `stripSgr` —— 连**残缺颜色码**（只剩 `[90m`）
   *     一起剥，少剥这层会在面板上显示成 `[[OK]【[90m[OK[0m] …`；
   *   · `logs/log-row-style` 的 `hasAnsi` —— 只判不改；
   *   · 会话横幅的写侧与读侧**各持一份**同样的颜色码位字面量（写侧改色、读侧
   *     就认不出自己写的横幅）—— 那一对已随一次启动一份文件撤掉。
   *
   * 判据锚**转义符字面量本身**（`\x1b[` 或 `\u001b[`）—— 它只该出现在
   * 出口里。`\x1b` 单独出现（如光标移动）不在此列：那是另一条账。
   */
  P54: {
    label:
      "视图 / 逻辑 / 服务端里自写 SGR 转义序列（应使用 ~/lib/log/log-ansi 的 hasSgr / stripSgr / stripAnsi）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 形态：转义符字面量（`\\x1b` 或 `\\u001b`）后面在**同一个序列内**
       *  出现 `m` 收尾 —— 即「一条 SGR」。中间形态在本仓库有两种写法
       *  （正则里的 `\\[`、字符串里的 `[`），故不把「中间长什么样」写进判据；
       *  单独的 `\\x1b`（光标移动 / 清屏）不在此列。 */
      return (t2.match(/(?:\\x1b|\\u001[bB]).{0,16}?m/g) ?? []).length;
    },
  },

  /* ── P55「标识符的书写法换算」（硬闸，§16.2.4.59）──────────────────────
   * 全库只有 1 处（`lib/shell/overlay-z` 的 `zClass`），但它把判据写在
   * 表达式里：`replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)` —— 而换算
   * 结果必须与 `globals.css` 的 `@theme` 变量逐字一致，**写错时静默**
   *（Tailwind 找不到类名不报错，只是那一层没有 `z-index`）。
   *
   * 判据锚**那条替换形态**：`/[A-Z]/g` 且同串出现 `${` 插值（即「大写字母
   * 前插连字符」）。不数别的 `[A-Z]` 用法（`toUpperCase()`、校验正则）。
   *
   * 出口：`~/lib/case-token` 的 `toKebabCase` / `toCamelCase`。
   */
  P55: {
    label: "自写驼峰 ⇄ kebab 换算（应使用 ~/lib/case-token 的 toKebabCase / toCamelCase）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件跳过（换用出口即自动合规）。 */
      if (/from "~\/lib\/case-token"/.test(t2)) {
        return 0;
      }
      return (t2.match(/replace\(\/\[A-Z\]\/g[^;\n]{0,60}\$\{/g) ?? []).length;
    },
  },

  /* ── P56「把一段路径拼成可展示的相对路径 / 超长时省略中段」（硬闸，§16.2.4.60）
   * 同一件「把一条文件系统路径变成界面上的一行」散着三种各写各的写法，而它们对
   * 三件事各判各的：**相对谁**（`path.relative(REPO_ROOT,…)` / `(LOG_ROOT,…)` /
   * 原样绝对路径）、**分隔符**（`.replace(/\\/g,"/")` ×8 /
   * `.split(path.sep).join("/")` ×2 / 不归一）、**超长怎么办**（视图清一色
   * `truncate` 只留头部 —— 而路径的语义在尾部，用户看到的恰好是被切掉的那一段）。
   *
   * 判据锚**「手工把路径变成展示文本」的三种形态**：
   *   ① `path.relative(` —— 相对化，出口是 `toDisplayPath`；
   *   ② `split(/[\\/]/).pop()` / `.split("/").pop()` —— 取末段，出口是
   *     `lastSegments` / `toDisplayPath`（`path.basename` 不算：它是 Node API，
   *     在「解析已有路径」里是正确的，本条管的是展示）；
   *   ③ `.replace(/\\/g, "/")` —— 分隔符归一，出口是 `normalizeSlashes`。
   *
   * **刻意不数** `path.join` / `path.resolve` / `path.dirname`（那些在拼路径、
   * 不是展示），也不数 `path.basename`（同上）。
   *
   * 出口：`~/lib/path-display` 的 `toDisplayPath` / `stripPathPrefix` /
   * `lastSegments` / `ellipsisMiddle` / `normalizeSlashes`。
   */
  P56: {
    label:
      "视图 / 逻辑 / 服务端里手工把路径变成展示文本（应使用 ~/lib/path-display 的 toDisplayPath / lastSegments / normalizeSlashes）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from "~\/lib\/path-display"/.test(t2)) {
        return 0;
      }
      /* `path.relative` 有**两种用途**：展示（本条账）与**包含判据**
       *（`const rel = path.relative(root, p); if (rel.startsWith("..") || …)`
       *  是判断「这个路径在不在 root 里」的标准写法 —— 那不是展示）。
       * 只数**紧接着不是包含判据**的那些：锚点取 `path.relative(` 之后 150 字符内
       * 没有 `startsWith("..")` / `isAbsolute`。 */
      const relative = countNonContainment(t2);
      /* 取末段：两种写法（正则分隔符 / 字面 "/"）—— 与 P50「更差的写法也要数」
       * 同款：只数规范的那一种，被拦下的就永远只是合规者。 */
      /* `/[\\/]/` 与 `"/"` 两种分隔符写法都数（与 P50/P52「更差的写法也要数」
       * 同款）。锚点：`.split(/[...]/).pop()` 或 `.split("/").pop()`。 */
      const tail =
        (t2.match(/\.split\(\/\[[^\]\n]*\]\/\)\.pop\(\)/g) ?? []).length +
        (t2.match(/\.split\("\/"\)\.pop\(\)/g) ?? []).length;
      const slashes = (t2.match(/\.replace\(\/\\\\\/g,\s*"\/"\)/g) ?? []).length;
      const sepJoin = (t2.match(/\.split\(path\.sep\)\.join\("\/"\)/g) ?? []).length;
      return relative + tail + slashes + sepJoin;
    },
  },

  /* ── P57「透传 props 给底层元素前先剔掉自己的私有字段」（硬闸，§16.2.4.61）
   * 十几个基元都有同一段「摘掉自己的私有字段、剩下 `...rest` 透传」，
   * 而**剔除表各写各的**：类型侧 `extends Omit<Base, "a" | "b">` 与运行时侧
   * 的解构是**两份**，必须逐字一致而没有任何机器判据。表里有、解构里漏 →
   * 该字段**静默透传给 DOM**（React 19 只给一条 console 警告），`value` /
   * `onChange` 这类漏掉的表现是「双份受控」：界面有值但状态没变。
   *
   * 判据锚**「类型侧写了一张私有字段表」这个形态**：`Omit<` 后面紧跟一个
   * **字符串字面量联合**（`Omit<X, "a" | "b">`）。出口是 `~/lib/dom-props`
   * 的 `OmitOwnProps`（表只写一遍 → 类型与运行时同源）。
   *
   * **刻意不数** `Omit<SomeModel, "id">` 这类**数据模型**的排除（它们不是
   * 「透传给 DOM 的属性」，`Omit` 在这里只是表达「这条记录还没有 id」）。
   * 形态上的分界线是 **Omit 的基类型**：只有 `React.ComponentProps<…>` /
   * `HTMLAttributes<…>` / base-ui 的 `…Primitive.…Props` / `LucideProps` /
   * `typeof <组件>` 这类「底层元素的属性集」才是本条账；`Omit<LogEntry, "seq">`
   * 那类数据记录一律不算。
   */
  P57: {
    label:
      "自写「剔掉私有 prop 再透传」的剔除表（应使用 ~/lib/dom-props 的 OmitOwnProps / splitDomProps）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from "~\/lib\/dom-props"/.test(t2)) {
        return 0;
      }
      /* 形态：`Omit<` 的基类型是**底层元素 / 组件的属性集**，且第二个参数是
       * 字符串字面量键（`"a" | "b"` 或跨行的 `| "c"`）。 */
      const base = String.raw`(?:React\.)?(?:ComponentProps|HTMLAttributes|InputHTMLAttributes|ImgHTMLAttributes|VideoHTMLAttributes|ButtonHTMLAttributes|AnchorHTMLAttributes|LabelHTMLAttributes|TextareaHTMLAttributes)|LucideProps|[A-Za-z]*Primitive\.[A-Za-z.]+Props|typeof\s+\w+`;
      const oneLine = new RegExp(
        String.raw`\bOmit\s*<\s*(?:` + base + String.raw`)[^;]{0,200}?,\s*"[^"]+"`,
        "g",
      );
      const multiLine = new RegExp(
        String.raw`\bOmit\s*<[^;]{0,200}?(?:` +
          base +
          String.raw`)[^;]{0,300}?\n\s*\|[^;]{0,200}?"[^"]+"`,
        "g",
      );
      return (t2.match(oneLine) ?? []).length + (t2.match(multiLine) ?? []).length;
    },
  },

  /* ── P58「给一个异步结果加超时」（硬闸，§16.2.4.62）
   * `Promise.race` + `setTimeout` 的样板散在六处，对三件事各判各的：
   * **定时器谁来清**（`.finally` / 两个分支各清一次 / 三个分支各清一次 /
   * 只有一个分支清）、**超时之后干什么**（`reject` / `resolve` 一个哨兵值 /
   * 杀子进程再 fail）、**时长与文案**。
   *
   * 判据锚**「一个定时器在赛跑里把 Promise 结算掉」这个形态**，两种写法都数：
   *   ① **`Promise.race(` 与 `setTimeout(` 同现** —— 最常见的一档。单看
   *     `Promise.race` 会把「两路来源谁先到用谁」那种**正确的**用法误判
   *     （`comfyui/status` 的「权威查询 vs 抢跑探测」：没有定时器、没有要清的
   *     东西，那不是这条账），故两条必须同现；
   *   ② **`setTimeout(() => … resolve(` / `reject(`** —— 手写「定时器到点就把这个
   *     Promise 结算掉」的那一档（`waitForImage` 的 `reject` / `runFFmpeg` 的
   *     `resolve` 哨兵），它们**不用** `Promise.race` 而靠「谁先结算谁算数」，
   *     一样要清定时器、一样各写各的。
   *
   * **刻意不数**：
   *   · `new Promise((r) => setTimeout(r, ms))`（「等一会儿」的 sleep，没有赛跑、
   *     没有对手 —— 但它与两个出口同属「定时器」一族，收在同一文件的 `sleep` 里）；
   *   · `setTimeout(() => void fail(…))` 这种**看门狗 / 防抖**（定时器到点**做事**，
   *     不结算任何 Promise，也不在这条账里 —— 实例是 `executor-ws.armWatchdog`
   *     与 `runner-state` 的三处 debounce）。
   *
   * 出口是 `~/lib/with-timeout` 的 `withTimeout`（超时抛错）/
   * `withTimeoutResult`（超时给兜底值）—— 两者共用一条「胜出即清定时器」的收尾。
   */
  P58: {
    label:
      "自写「给异步结果加超时」的定时器样板（应使用 ~/lib/with-timeout 的 withTimeout / withTimeoutResult）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from "~\/lib\/with-timeout"/.test(t2)) {
        return 0;
      }
      /* 「必须清掉」是本条账的一半：有 `setTimeout` 却没有 `clearTimeout` 的文件
       * 是**另一种**形态（该等一个窗口就等完，没有别的路径能先赢 ——
       * `external-open.detectFolderHelper` 就是这一种），不属于本条。 */
      if (!/\bclearTimeout\s*\(/.test(t2)) {
        return 0;
      }
      const races = /\bsetTimeout\s*\(/.test(t2)
        ? (t2.match(/\bPromise\.race\s*\(/g) ?? []).length
        : 0;
      /* ② 定时器回调里结算 Promise（`resolve(` / `reject(` 就在 setTimeout 的
       * 回调体内）。锚点取「setTimeout」与「resolve/reject」在**同一条语句的
       * 200 字符内**同现 —— 手写那几档的写法都是
       * `setTimeout(() => reject(new Error(…)), ms)` 或
       * `const t = setTimeout(() => { … resolve({…}); }, ms)`。 */
      /* `[\s\S]` 而非 `[^;]`：回调体里常有 `;`（`cp.kill("SIGKILL");` 后面
       * 才是 `resolve(…)`），用 `[^;]` 会把那一档**静默漏掉**（漏掉的又恰好是
       * 更完整的那个写法 —— 与 P13/P52「更差的写法也要数」同一课）。 */
      const settles = (t2.match(/\bsettimeout\s*\([\s\S]{0,200}?\b(?:resolve|reject)\s*\(/gi) ?? [])
        .length;
      /* ③ 定时器回调里调一个**本地的结算助手**（`finish(` / `settle(` / `done(`）——
       * `waitForDetachMediator` 就是这样写的：它把「这一轮结束」收成 `finish()`
       *（内部判重入 + resolve），定时器到点调它。只看 `resolve(` 会漏掉这一档。
       * 这几个名字在本仓库的语义是「本轮到此为止」。 */
      const settledByHelper = (
        t2.match(/\bsetTimeout\s*\([\s\S]{0,200}?\b(?:finish|settle|done)\s*\(/gi) ?? []
      ).length;
      return races + settles + settledByHelper;
    },
  },

  /* ── P59「把一个数夹进一个区间」（硬闸，§16.2.4.63）────────────────────
   * 全库 19 处手写 `Math.min` / `Math.max` 的夹取，四派写法都编译、都运行、
   * 类型都对，差别只在**参数顺序**（`Math.min(max, Math.max(min, x))` 与
   * `Math.max(min, Math.min(max, x))` 都有人写）、**取整在内层还是外层**、
   * 以及**非有限数怎么办**（`Math.max(0, NaN)` 是 `NaN`，会一路静默传播）。
   *
   * 判据锚**两种 Math 的嵌套**这个形态签名：`Math.max(` 里包着 `Math.min(`、
   * 或反过来 —— 这正是「夹取」的形状，而**纯 max(max) / min(min) 不是**
   *（`NodeFrost` 的 `Math.max(1, 1 / Math.max(zoom, 0.01))` 是取值不是夹取），
   * 故要求**两种不同**的 Math 函数嵌套。
   *
   * 刻意**不数**「半个夹取」（`Math.max(0, x)` 只有一个边界）：那表达的是
   * 「不许为负 / 不许超过 n」，不是「放进区间」，换成 `clamp(x, 0, Infinity)`
   * 只会更绕。落点见 `LogPanel` / `log-virtual` 的防负索引。
   *
   * 出口：`~/lib/clamp` 的 `clamp` / `clampInt`。
   */
};
