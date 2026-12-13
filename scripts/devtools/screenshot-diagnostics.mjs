/**
 * screenshot-diagnostics.mjs —— `pnpm screenshot` 失败时「念得出来」的那几段（ISSUE #6470）。
 *
 * ## 为什么单独一格
 *
 * `scripts/devtools/screenshot.mjs`（#3780）只会在失败时打一句 `✗ 截图失败：<playwright 那句>`。
 * 于是「等不到选择器」这个现象背后是三种完全不同的事，工具一句都不说：
 *
 * · **路由 / 选择器写错了** —— 页面对，点错了地方；
 * · **页面真的停在骨架** —— 首屏数据没落定，截到的是空壳；
 * · **后端报错了** —— 查询抛异常，列表永远转圈。
 *
 * #6467 的现场是第三种：dev server 日志里明明有 `no such column: origin`（开发库 schema 落后），
 * 交付的人却只能从头手动起服务、翻终端、翻 `db.sqlite` 才定位。**日志其实一直都在**
 * （`startDevServer` 收进尾部缓冲、以 `log()` 返回），失败路径从头到尾没念它（第三条）。
 *
 * 本模块把这些「念什么」的判据收成纯函数（喂字符串 / 数组，返回字符串），
 * 好让它们能被单测钉住 —— 判据写在 `main()` 里就只能靠真起服务 + 真超时来验。
 *
 * ## 边界（两条，别越界）
 *
 * · **不判成败**：这里只产出文案与「这条读数要不要拦」的结论，退码由 `main()` 落。
 *   0 处 `process.exit`、0 处 `console.*`（打印归调用方）。
 * · **不猜根因**：骨架 / 空态用的是本仓 `Skeleton` 基元自己的标记（`data-slot="skeleton"`），
 *   不去猜 `animate-pulse` / `role="status"` 这类到处都在的类名与角色
 *   （`role="status"` 在 `src` 里有 72 处，按它判会把健康页判成骨架）。
 */

/** 失败时念多少行 dev server / 浏览器日志。 */
export const DIAGNOSTIC_TAIL_LINES = 30;

/** 浏览器 console / pageerror 最多收多少条（长跑页面能刷出几千条）。 */
export const BROWSER_ERROR_LIMIT = 50;

/**
 * 「开发库 schema 落后于当前检出」在日志里的形状。
 *
 * 只在**已经失败**的输出里用来加一句可行动提示（不是判据、不改变成败）：
 * #6467 那次的本机根因正是这一条，念出来的价值是「一次点破」。
 */
const DATABASE_DRIFT_PATTERNS = [
  /no such column/iu,
  /no such table/iu,
  /SQLITE_ERROR/iu,
  /has no column named/iu,
];

/**
 * 日志的末 N 行（丢掉空行）。
 *
 * @param {string[]} lines 已经按行切好的日志
 * @param {number} [limit] 最多留几行（缺省 {@link DIAGNOSTIC_TAIL_LINES}）
 * @returns {string[]} 末尾若干非空行
 */
export function tailLines(lines, limit = DIAGNOSTIC_TAIL_LINES) {
  /** @type {string[]} */
  const kept = [];
  for (const line of lines) {
    const text = String(line).trimEnd();
    if (text.trim() !== "") {
      kept.push(text);
    }
  }
  return kept.slice(-limit);
}

/**
 * 收一条浏览器侧 error 级读数（console.error / pageerror），超上限就丢最老的。
 *
 * @param {string[]} sink 收集处（就地改）
 * @param {string} line 一条读数
 * @param {number} [limit] 上限（缺省 {@link BROWSER_ERROR_LIMIT}）
 * @returns {string[]} 同一个 sink（便于串起来写）
 */
export function collectBrowserError(sink, line, limit = BROWSER_ERROR_LIMIT) {
  const text = String(line).replaceAll(/\s+/gu, " ").trim();
  if (text === "") {
    return sink;
  }
  sink.push(text);
  if (sink.length > limit) {
    sink.splice(0, sink.length - limit);
  }
  return sink;
}

/**
 * 日志里有没有「开发库 schema 落后」的形状；有就给一条可行动提示，没有就是 null。
 *
 * @param {string[]} lines dev server 日志（已切行）
 * @returns {string | null} 提示文本
 */
export function databaseDriftHint(lines) {
  const hit = lines.find((line) => DATABASE_DRIFT_PATTERNS.some((pattern) => pattern.test(line)));
  if (hit === undefined) {
    return null;
  }
  return [
    "[screenshot] ⚠ 这段日志里有「开发库 schema 落后于当前检出」的形状：",
    `  ${hit.trim()}`,
    "[screenshot]   出口：跑一次 pnpm db:push（或 pnpm db:migrate）把本地库对齐 schema.ts，再重跑本命令。",
  ].join("\n");
}

/**
 * capture 失败时要念的那一整段（#6470 第 1 条验收）。
 *
 * 三段各答一个问题：**dev server 日志**（后端报错了没）、**浏览器 error 级**
 * （前端抛了没）、**下一步**（我该改什么）。空的那几段也要明说「这里没有」——
 * 「没有读数」与「读数为零」是两件事，读者得能分辨。
 *
 * @param {{route: string, message: string, serverLog: string[] | null, browserErrors: string[]}} input
 * @returns {string} 多行文本（每行自带 `[screenshot]` 前缀）
 */
export function describeCaptureFailure(input) {
  const lines = [`[screenshot] ✗ 截图失败（${input.route}）：${input.message}`];

  const serverTail = tailLines(input.serverLog === null ? [] : input.serverLog);
  if (serverTail.length > 0) {
    lines.push(
      "",
      `[screenshot] ── dev server 日志末 ${String(serverTail.length)} 行（本次自己起的应用；后端报错通常就在这里）──`,
      ...serverTail.map((line) => `  ${line}`),
    );
    const drift = databaseDriftHint(serverTail);
    if (drift !== null) {
      lines.push("", drift);
    }
  } else {
    lines.push(
      "",
      "[screenshot] · dev server 日志：空 —— 本次复用的是**已经在跑**的应用，它那一段输出不在本进程里。",
      "[screenshot]   要看它的输出，去起它的那个终端 / 用 --no-server 自己起一遍。",
    );
  }

  if (input.browserErrors.length > 0) {
    const tail = input.browserErrors.slice(-DIAGNOSTIC_TAIL_LINES);
    lines.push(
      "",
      `[screenshot] ── 浏览器 console / pageerror（error 级 ${String(input.browserErrors.length)} 条）──`,
      ...tail.map((line) => `  ${line}`),
    );
  } else {
    lines.push(
      "",
      "[screenshot] · 浏览器侧 0 条 error 级 —— 更可能是路由 / 选择器写错，而不是页面真抛错。",
    );
  }

  lines.push(
    "",
    "[screenshot] 下一步：",
    "[screenshot]   · 选择器等不到 → 先 --settle 5000 拍一张，看界面到底停在哪：pnpm screenshot <路由> --settle 5000",
    '[screenshot]   · 界面在转圈 → 给首屏数据落定的信号：--wait-for "<选择器>"',
    "[screenshot]   · 日志里是后端报错 → 那是环境 / 数据的事，不是这一屏的代码（开发库漂移见上面那句）",
  );
  return lines.join("\n");
}

/**
 * `page.evaluate` 回来的未知值 → {@link blankVerdict} 的入参。
 *
 * 形状不对就是 `null`（调用方据此按「判不出」处理，**不猜**）：这是跨进程边界回来的
 * 值，直接把它的类型断言成读数等于把「万一字段漂了」变成运行期未定义行为，
 * 而这条判据的全部意义是「别把不确定当确定」。
 *
 * @param {unknown} value evaluate 的返回值
 * @returns {{skeletons: number, textLength: number} | null} 读数；形状不对给 null
 */
export function toBlankReading(value) {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  if (!("skeletons" in value) || typeof value.skeletons !== "number") {
    return null;
  }
  if (!("textLength" in value) || typeof value.textLength !== "number") {
    return null;
  }
  return { skeletons: value.skeletons, textLength: value.textLength };
}

/**
 * 「这张图是不是真界面」的判定（#6470 第 2 条验收）：只有两个信号，都不猜。
 *
 * · `skeletons` —— 本仓 `Skeleton` 基元的标记还在场 ⇒ 首屏数据没落定；
 * · `textLength` —— 可见文本 0 字 ⇒ 空白（要么还在加载、要么这一屏真的没内容）。
 *
 * 两者都不成立时**判不出**，返回 `blank: false` —— 宁可漏报也不误杀：
 * 误杀会让一条健康的截图流程每次都退 1，那比漏报更坏（读者会开始习惯性加 `--allow-blank`）。
 *
 * @param {{skeletons: number, textLength: number}} reading
 * @returns {{blank: boolean, reason: string}}
 */
export function blankVerdict(reading) {
  const skeletons = Number(reading.skeletons);
  if (skeletons > 0) {
    return {
      blank: true,
      reason: `页面上还有 ${String(skeletons)} 个 loading 骨架（data-slot="skeleton"）—— 首屏数据没落定`,
    };
  }
  if (Number(reading.textLength) === 0) {
    return {
      blank: true,
      reason: "页面可见文本为 0 字 —— 要么还在加载，要么这一屏真的没有内容",
    };
  }
  return { blank: false, reason: "" };
}

/**
 * 一张「疑似不是真界面」的图该不该拦（#6470 第 2 条验收：loading 骨架不许报 ✓）。
 *
 * 三态：
 * · 给了 `--wait-for` ⇒ **不判**（调用方已经点名了「什么算落定」，那比这里的启发式可靠）；
 * · 判不出 / 判为真界面 ⇒ 不拦；
 * · 判为骨架/空态 ⇒ 拦（退 1），除非显式 `--allow-blank`（此时仍然念一句，只是不拦）。
 *
 * @param {{waitFor: string | null, allowBlank: boolean, blank: {blank: boolean, reason: string}}} input
 * @returns {{fail: boolean, text: string | null}} text 为 null 表示「一句话都不用念」
 */
export function blankAcceptance(input) {
  if (input.waitFor !== null || input.blank.blank === false) {
    return { fail: false, text: null };
  }
  const why = `[screenshot] ⚠ 这张图疑似不是真界面：${input.blank.reason}`;
  if (input.allowBlank) {
    return {
      fail: false,
      text: [
        why,
        "[screenshot]   已带 --allow-blank ⇒ 按成功返回（图已落盘，自己打开确认一遍）。",
      ].join("\n"),
    };
  }
  return {
    fail: true,
    text: [
      why,
      "[screenshot]   这一张**不算**交付截图：骨架/空态不是「改后真实运行」（规范 §13.12）。",
      '[screenshot]   出口：① 给首屏数据落定的信号 --wait-for "<选择器>"',
      "[screenshot]         ② 先 --settle 5000 拍一张，看界面停在哪",
      "[screenshot]         ③ 确认这一屏本来就是空的 ⇒ 加 --allow-blank 显式放行",
    ].join("\n"),
  };
}
