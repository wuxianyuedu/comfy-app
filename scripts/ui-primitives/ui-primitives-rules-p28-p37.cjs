#!/usr/bin/env node
/** 由 ui-primitives-rules-p1-p37.cjs 合并入口转出；规则对象顺序与拆分前一致。 */
const { stripCommentsCached, isBusySlotName } = require("./ui-primitives-engine.cjs");

module.exports = {
  P28: {
    label:
      "视图里自己读媒体的自然尺寸（应使用 ~/lib/media/natural-size 的 readNaturalSize / naturalAspectRatio）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      return (
        (t2.match(/\bnatural(?:Width|Height)\b/g) ?? []).length +
        (t2.match(/\bvideo(?:Width|Height)\b/g) ?? []).length
      );
    },
  },
  P29: {
    label: "手拼查询串（应使用 ~/lib/query-string 的 buildQueryString / withQuery）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      const re = /(?:^|[\w./\-'"`(])[?&][A-Za-z][\w.-]*=(?:\$\{|["'`])/g;
      return (t2.match(re) ?? []).length;
    },
  },
  P26: {
    label:
      "视图里自写「Enter 提交」键位判据（应使用 ~/components/ui/use-enter-commit 的 enterCommit）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 形态：`onKeyDown` 里判 `"Enter"`。这是「输入框回车提交」的签名。
       * ⚠️ **不看挂到 window / document 的全局快捷键**（那是 P20 的账，
       * 出口是 `use-hotkey`）；也够不着 `role="button"` 元素复刻浏览器默认
       * 行为那 6 处 —— 那类要的是 `<Button>`（P1 的账）。 */
      /* 只数**输入类控件**上的回车提交：`onKeyDown` 块里同时出现
       * `"Enter"` 判据，且它所在的那个元素是 `<input` / `<textarea`。
       * `role="tab"` / `role="button"` 上复刻浏览器默认行为的那几处
       * （`e.key === "Enter" || e.key === " "`）是**另一种账** ——
       * 它们要的是 `<Button>`（P1），不是「输入框回车提交」。 */
      const blocks = t2.match(/onKeyDown=\{[\s\S]{0,600}?\}\s*\}/g) ?? [];
      return blocks.filter((/** @type {string} */ b) => {
        if (!/\.key\s*===\s*"Enter"/.test(b)) {
          return false;
        }
        /* 同一段里不得出现 Space 键位判据 —— 那是「复刻按钮默认行为」
         *（`role="tab"` / `role="button"` 上补 Enter/Space），要的是
         * `<Button>`（P1 的账），不是「输入框回车提交」。 */
        if (/\.key\s*===\s*" "/.test(b)) {
          return false;
        }
        return true;
      }).length;
    },
  },
  P7: {
    label:
      "视图内自写「隐藏 <input type=file> + 手工触发」（应使用 ~/components/ui/file-picker 的 useFilePicker）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 只数**隐藏**的 input：可见 input 是另一种形态（见文件头 P7 说明）。
       * 判据要同时看到 `type="file"` 与「它被藏起来了」—— 两种常见写法是
       * 同类元素上的 `className="hidden"`，以及同文件里再写一遍
       * `className="hidden"` 的另一处；用「同一元素标签内出现两者」判定。 */
      const tags = t2.match(/<input\b[^>]*>/g) ?? [];
      return tags.filter(
        (/** @type {string} */ tag) =>
          /type\s*=\s*["']file["']/.test(tag) && /\bhidden\b/.test(tag),
      ).length;
    },
  },
  P30: {
    label:
      "按条目渲染的列表共用一块「最近一次操作」的错误位（应使用 ~/components/ui/use-item-errors 的 useItemErrors）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* ① **错误位**：变量名带 `error` 语义的字符串 state，两种写法都要认
       *    —— 字面量初始值（`useState("")`）与可空初始值（`useState<string
       *    | null>(null)`）；两种在收口前的存量里都有。
       *
       * ⚠️ 名字里的 `error` 是必须的：`useState<string | null>(null)` 这
       * 一条**本身就是 P14/P15 那些忙碌位选择器的形态**
       *（`polishBusyId` / `aiBusyId` / `editingId`：它们天生就是
       * 「当前是哪一条在忙」，写成单值是**正确**的，因为同一时刻只有一条
       * 在忙）。把它们当错误位算进来，会让判据逼着人改坏代码
       *（与 P22 / P31 同款：判据锚在唯一的签名上）。 */
      const slots =
        t2.match(
          /\bconst\s*\[\s*(?:[A-Za-z_$][\w$]*[Ee]rror)\s*,\s*(?:[A-Za-z_$][\w$]*)\s*\]\s*=\s*(?:React\.)?useState(?:<[^>]*>)?\s*\(/g,
        ) ?? [];
      if (slots.length === 0) {
        return 0;
      }
      let hits = 0;
      for (const slot of slots) {
        const m = slot.match(
          /\[\s*(?:[A-Za-z_$][\w$]*[Ee]rror)\s*,\s*(?<setter>[A-Za-z_$][\w$]*)\s*\]/,
        );
        const setter = m.groups?.setter ?? "";
        /* ② **逐条写入点**：调用这个 setter 的函数**有除错误对象之外的实参**
         *    （`polishOne(shot)` / `handleAICard(character)`）—— 说明这块错误位
         *    是被「每一条各自」写的，而同一时刻可能两条都挂着错。
         *
         * ⚠️ 判据的难点全在「不误伤批量错误位」：`genError`（一句话生成整批
         *    角色）/ `aiError`（全片拆镜）/ `loadError`（一个弹窗读源码）/
         *    `actionError`（一个面板的上传与删除）**都是合法的单槽** ——
         *    同一时刻只有一件事会失败，它们各自也只有一个写入点。
         *
         *    所以判据**不能**取 `.map(`：同一个符号在同一文件里既可能是
         *    「逐条渲染」（`characters.map(c => <Row …>)`）也可能是
         *    **状态更新助手**（`setXs(prev => prev.map(c => c.id === id ?
         *    {…c, …patch} : c))`）—— 后者离 setter 的调用点很近，实测会把
         *    `CharacterDesigner` 的 `setGenError` 误判成逐条写入。
         *    判据只能取「写入点所在的那个函数的形参」(与 P31「名字不写死」
         *    同款：锚在唯一的签名上)。 */
        /* b) 从 setter 的每个调用点往前找最近的函数头，看它有没有条目实参。 */
        let perItem = 0;
        const callRe = new RegExp(`\\b${setter}\\s*\\(`, "g");
        let cm;
        while ((cm = callRe.exec(t2)) !== null) {
          const before = t2.slice(0, cm.index);
          const fn = before.match(
            /(?:async\s+)?function\s+\w+\s*\((?<params>[^)]*)\)[^{]*\{[^{}]*$/,
          );
          if (!fn) {
            continue;
          }
          const params = (fn.groups?.params ?? "").trim();
          if (!params) {
            continue;
          }
          /* 唯一实参是错误对象 / 事件对象 → 那是「一个失败回调」，不是条目。 */
          if (/^(?:event|e|ev|err|error|reason)[\s:]/i.test(params)) {
            continue;
          }
          if (/^(?:event|e|ev|err|error|reason)$/i.test(params)) {
            continue;
          }
          perItem += 1;
        }
        if (perItem > 0) {
          hits += 1;
        }
      }
      return hits;
    },
  },
  P31: {
    label: "自写「这一轮已作废」的守卫样板（应使用 ~/lib/stale-run 的 beginStaleRun）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* `let cancelled = false;` 这类声明：名字带作废语义。 */
      const decls = t2.match(/\blet\s+(?:[A-Za-z_$][\w$]*)\s*=\s*false\s*;/g) ?? [];
      let hits = 0;
      for (const decl of decls) {
        const name = decl.match(/\blet\s+(?<name>[A-Za-z_$][\w$]*)\s*=/).groups?.name ?? "";
        if (!/cancel|abort|stale|alive|disposed/i.test(name)) {
          continue;
        }
        /* 读法：`if (x)` / `if (!x)` —— 只要有读，且有置位。 */
        const readRe = new RegExp(`if\\s*\\(\\s*!?\\s*(?:this\\.)?${name}\\b`);
        const setRe = new RegExp(`\\b${name}\\s*=\\s*true\\s*;`);
        if (readRe.test(t2) && setRe.test(t2)) {
          hits += 1;
        }
      }
      return hits;
    },
  },
  P32: {
    label:
      "手拼服务端错误信封 / 自己判它的形状（应使用 ~/lib/api-error 的 apiErrorBody / readApiError）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 写侧：`NextResponse.json({ error: errorMessage(...) })` 这类手拼
       * 的**响应信封** —— 判据要求两件事同时成立：出现了「构造响应体」的
       * 动作（`NextResponse.json(` / `data: ${JSON.stringify(`），
       * **以及**该片段里亲手拼了 `error` 键。
       *
       * ⚠️ 只数 `{ error: errorMessage(...) }` 会把**本地对象字面量**算上
       * （`cacheExtractPatch({ error: errorMessage(e, "导入失败") })` ——
       * 那是往缓存里写一条状态记录，不是 HTTP 响应）。它同形但不同源，
       * 与 P22 / P31 是同一条口径：判据锚在唯一的签名上。 */
      const responseBodies =
        t2.match(/NextResponse\.json\([\s\S]{0,400}?\)|JSON\.stringify\([^)]{0,200}\)/g) ?? [];
      const write = responseBodies.filter((/** @type {string} */ b) =>
        /\berror:\s*(?:errorMessage|apiErrorDetail)\s*\(/.test(b),
      ).length;
      /* 读取侧：自己判「响应体里的 error 是不是字符串」—— 收口前 bgm /
       * upload / materials 三份读取函数**逐字相同**，`isRecord(body) &&
       * typeof body.error === "string"` 就是那个签名。
       *
       * ⚠️ 判据要求**两件事同时成立**：`isRecord(<名>)` 式的收窄（或
       * `<名>` 带 body / json 语义），**以及**紧接着判它的 `error`。
       * 只数 `typeof x.error === "string"` 会把 SSE 帧（`msg.error`）、
       * 已落库的解析记录（`firstErr.error`）一起算上 —— 那两处的
       * 「error 字段」是**各自协议的业务字段**，不是 HTTP 错误信封
       * （与 P22「不数对内路由跳转」、P31「名字不写死」同款：判据锚在
       * 唯一的签名上，误伤一个合规者就等于逼人改坏代码）。 */
      const read =
        t2.match(
          /(?:isRecord\s*\(\s*(?<recordVar>\w+)\s*\)[\s\S]{0,80}?|\b(?<bodyVar>\w*(?:body|json|data)\w*)\s+as\s*\{[\s\S]{0,80}?)[\s\S]{0,80}?\b\k<recordVar>\k<bodyVar>\.error\b/g,
        ) ?? [];
      return write + read.length;
    },
  },
  P33: {
    label: "自写「时间戳 + 序号」的唯一 id（应使用 ~/lib/unique-id 的 nextId）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let hits = 0;
      /* ① 模板串里的 `Date.now()`，且它**参与了 id 的拼装** —— 判据要求同
       *    一串里另有 id 语义线索：`id` / `Id` / `_id` / `n_` / `msg_` 这类
       *    前缀、`Math.random()` 随机段、或 `.toString(36)`。
       *
       *    ⚠️ 只数模板串里的 `Date.now()` 会把「把时刻当值用」的落点一起算上
       *    （SSE 心跳注释行 `: hb ${Date.now()}`、文件名 `` `${Date.now()}_…` ``
       *    —— 都不是「记录 id」，它们不参与任何去重 / 排序 / 引用判据）。
       *    收口前那 6 处**每一处**都另有这三类线索之一，所以判据收窄后
       *    仍全部命中（改完为 0）。 */
      const ID_HINT_RE = /(?:\b[A-Za-z_$]*[Ii]d\b|Math\.random\(\)|\.toString\(36\)|_\$?\{)/;
      const templates = t2.match(/`[^`]*`/g) ?? [];
      for (const tpl of templates) {
        if (!/\bDate\.now\(\)/.test(tpl)) {
          continue;
        }
        if (ID_HINT_RE.test(tpl)) {
          hits += 1;
        }
      }
      /* ② 字符串拼接里的同类写法：`"x_" + Date.now()` / `Date.now() + "_"`。
       *    ⚠️ 判据要求 `Date.now()` 的**另一侧是一个字符串字面量** ——
       *    否则 `Date.now() + 10 * 60 * 1000`（算截止时刻）这类算术会被算上，
       *    而那与 id 无关（实测踩到：`VideoStudio` 的轮询超时 deadline）。 */
      hits += (
        t2.match(
          /(?:"[^"\n]*"\s*\+\s*(?:Date\.now\(\)|new Date\(\)\.getTime\(\)))|(?:(?:Date\.now\(\)|new Date\(\)\.getTime\(\))\s*\+\s*"[^"\n]*")/g,
        ) ?? []
      ).length;
      return hits;
    },
  },
  P34: {
    label:
      "自写「ComfyUI 报错 → 建议」的规则表（应使用 ~/lib/comfyui/error-advice 的 adviseOnError）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      const hasAdviceText = /建议[:：]/.test(t2);
      if (!hasAdviceText) {
        return 0;
      }
      const faultRe =
        /out of memory|OOM|cuda out|tried to allocate|checkpoint|ckpt|\.safetensors|econnrefused|econnreset|fetch failed|server_busy|prompthelperror|not installed/i;
      const literalRe = /\/(?:[^/\\\n]|\\.)*\/[gimsuy]*/g;
      const literals = t2.match(literalRe) ?? [];
      return literals.some((/** @type {string} */ re) => faultRe.test(re)) ? 1 : 0;
    },
  },
  P35: {
    label:
      "视图 / 逻辑层里亲手拼画布节点（应使用 ~/lib/project-canvas/canvas-helpers 的 placeCanvasNode）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 判据取「同一片段里同时出现 `type: "canvasNode"` 与 `position:`」——
       * 窗口取 300 字符（与 P17 的 160 字符同款：太大会把相邻的两个对象
       * 连起来误报，太小会漏掉 `data` 比较长的节点）。
       * ⚠️ 不用「花括号配对」取块：节点对象里**必然**嵌套 `position: { x, y }`，
       * `\{[^{}]*\}` 这种非嵌套匹配会整片漏掉（实测：反面用例自己先挂了）。 */
      const marker = /\btype:\s*"canvasNode"/g;
      let hits = 0;
      let m;
      while ((m = marker.exec(t2)) !== null) {
        const window = t2.slice(Math.max(0, m.index - 300), m.index + 300);
        if (/\bposition\s*:/.test(window)) {
          hits += 1;
        }
      }
      return hits;
    },
  },
  P36: {
    label:
      "视图里手写「树的缩进档 + 子行集合容器」（应使用 ~/components/ui/tree-rows 的 TreeChildren / TreeRow）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 引导线 + 缩进同处一个 class 串 —— 即「子行集合」的形态。 */
      const railRe =
        /["'`][^"'`\n]*\b(?:ml|pl)-(?:2|3|4|5|6|8)\b[^"'`\n]*\bborder-l-\d\b[^"'`\n]*["'`]/g;
      const rails = t2.match(railRe) ?? [];
      if (rails.length === 0) {
        return 0;
      }
      /* 展开判据：`isExpanded(` 这类读取，或 `<flag> && (` 条件渲染。 */
      const expandRe = /isExpanded\s*\(|\b(?:isOpen|open|expanded|expand\w*)\s*&&/;
      return expandRe.test(t2) ? rails.length : 0;
    },
  },
  P37: {
    label:
      "视图 / 逻辑层里自写「某一条在忙」的执行态（应使用 ~/components/ui/use-item-action 的 useItemAction）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 已用出口的文件直接跳过 —— 它的忙位由 `useItemAction` 给。 */
      if (/useItemAction/.test(t2)) {
        return 0;
      }
      const slotRe =
        /(?:const|let)\s*\[\s*(?<slotName>\w+)\s*,[^\]]*\]\s*=\s*(?:React\.)?useState<\s*string\s*\|\s*null\s*>\(\s*null\s*\)/g;
      let hits = 0;
      let m;
      while ((m = slotRe.exec(t2)) !== null) {
        if (isBusySlotName(m.groups?.["slotName"] ?? "")) {
          hits += 1;
        }
      }
      /* 视图侧的比较形态：`<busy 名字> === <x>.id`。 */
      const cmpRe = /\b(?<busyName>\w*[Bb]usy\w*|\w*[Rr]etry\w*Id\w*)\s*===?\s*\w+\.id\b/g;
      while ((m = cmpRe.exec(t2)) !== null) {
        if (isBusySlotName(m.groups?.["busyName"] ?? "")) {
          hits += 1;
        }
      }
      return hits;
    },
  },
};
