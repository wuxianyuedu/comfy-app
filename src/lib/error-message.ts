// ── unknown 抛值 → 可读兜底文案 ─────────────────────────────────────────────
// catch 到的变量是 unknown，项目里此前出现过 8 份各自实现的
// `(e as any)?.message ?? fallback`（组件、hook、Route Handler 各一份）。
// 收敛到这一处：失败路径统一有可读文案（硬规则 4），「未知的 unknown 怎么取值」
// 也只有一个地方可改。
//
// 注意长度判空：`new Error("")` 会把空串当成有效文案渲染成空白提示条，
// 因此空消息一律回落 fallback。

import { LOG_DETAIL_MAX, clampText } from "~/lib/text-clamp";

/**
 * 常见网络层故障的可读翻译。
 *
 * 背景（ISSUE #220）：tRPC / fetch 收到非 JSON 响应（dev server 重启窗口、
 * standalone 包未起好、代理返回错误页）时，`res.json()` 抛出
 * `Unexpected token '<', "<!DOCTYPE "...is not valid JSON`——原文对用户毫无
 * 信息量，且这类错误的真实原因（服务端此刻不可用）在原文里完全看不出来。
 * 在取值出口统一翻译成人话，各调用方无需各自判断。
 */
const NETWORK_ERROR_TRANSLATIONS: Array<[RegExp, string]> = [
  [
    /Unexpected token '?.<'?.*is not valid JSON/i,
    "服务返回了非预期内容（通常是应用服务正在重启或未就绪），请稍候重试",
  ],
  /* **响应体是空的**（ISSUE #5450）：服务端回了 200/500，但正文一个字节都没有，
   * 于是浏览器在 `res.json()` 里抛 `Unexpected end of JSON input`。这与上一条
   * （回了 HTML 错误页）是同一族的两个方向，而原文对用户同样毫无信息量 ——
   * 用户看到的是「自动保存失败：Failed to execute 'json' on 'Response':
   * Unexpected end of JSON input」，据此既不知道该等还是该动。
   *
   * 为什么会空：请求打到的是一个**没有返回体**的上游（空响应 / 被中间层截断 /
   * 连接在正文之前就断了）。给用户的动作与上一条一致 —— 稍候重试；真故障
   * （库表缺失这类）在服务端日志里有完整 stack，面板里另有「完整错误」。 */
  [
    /Unexpected end of JSON input|Failed to execute 'json' on 'Response'/i,
    "服务返回了空响应（通常是应用服务正在重启或未就绪），请稍候重试",
  ],
  [/Failed to fetch|NetworkError|Load failed/i, "网络请求失败，请检查应用服务是否正在运行"],
  [
    /fetch failed|ECONNREFUSED|ECONNRESET|socket hang up/i,
    "连接被拒绝或中断，应用服务可能尚未就绪",
  ],
  [/signal is aborted without reason|AbortError/i, "请求被中断，应用服务可能正在重启，请稍候重试"],
  [/aborted|timeout|ETIMEDOUT/i, "请求超时或被中断，请稍候重试"],
];

/** 把网络层原始报错翻译成可读文案；无法识别时返回 null（走原 message）。 */
function translateNetworkError(message: string): string | null {
  for (const [pattern, readable] of NETWORK_ERROR_TRANSLATIONS) {
    if (pattern.test(message)) {
      return readable;
    }
  }
  return null;
}

/**
 * 传输层「包装式」文案的特征：它描述的是**传输过程**，不含业务/服务端信息。
 *
 * tRPC 客户端在批量流式链路上失败时，顶层 `message` 常是这类通用文案
 * （如 `signal is aborted without reason`——React Query 重试时中止上一轮请求
 * 所致），而**真正的原因**在 `shape.message`（服务端 procedure 抛出的原文，
 * 如 `no such table: llmConfig`）。只看顶层就会把「库里没有这张表」误报成
 * 「请求被中断」，用户按提示去等重启自然永远修不好。
 */
const TRANSPORT_WRAPPER_RE =
  /signal is aborted without reason|^AbortError|aborted without reason|The operation was aborted/i;

/**
 * 从 tRPC 错误对象里取「最贴近根因」的文案。
 *
 * 优先级：服务端原始 message（`shape.message`，与顶层不同且非空时）→
 * 顶层 message。顶层只是传输层包装时才让位给服务端原文。
 */
function pickUnderlyingMessage(e: object): string | null {
  /* SAFETY: 类型断言已复核 */
  const top = (e as { message?: unknown }).message;
  const topStr = typeof top === "string" && top.length > 0 ? top : null;
  /* SAFETY: 类型断言已复核 */
  const shape = (e as { shape?: { message?: unknown } }).shape;
  const shapeStr =
    shape && typeof shape.message === "string" && shape.message.length > 0 ? shape.message : null;
  // 服务端原文更能说明问题；与顶层重复时不必替换。
  /* shapeStr 的产出端已过滤空串，非 null 即非空 */
  if (shapeStr !== null && shapeStr !== topStr) {
    return shapeStr;
  }
  return topStr;
}

/** 从 unknown 抛值里取出 message；取不到（或非字符串、空串）则用 fallback。 */
export function errorMessage(e: unknown, fallback: string): string {
  if (typeof e === "object" && e !== null && "message" in e) {
    const underlying = pickUnderlyingMessage(e);
    /* pickUnderlyingMessage 的产出端已过滤空串，非 null 即非空 */
    if (underlying !== null) {
      /* 顶层是传输层包装且服务端另有原文 → 直接用原文（它是根因描述）。 */
      if (
        /* SAFETY: 类型断言已复核 */
        underlying !== (e as { message?: unknown }).message &&
        !TRANSPORT_WRAPPER_RE.test(underlying)
      ) {
        return underlying;
      }
      return translateNetworkError(underlying) ?? underlying;
    }
  }
  return fallback;
}

/**
 * 这一条错误是不是**传输层失败**（应用服务没应答 / 连接被拒 / 超时）。
 *
 * 用途：把「服务不可达」与「业务失败」分开 —— 前者要说的是「本地服务可能已退出，
 * 重试或去 ComfyUI 页」，后者说的是「这次请求本身有问题」。判据与
 * {@link errorMessage} 的网络层翻译**共用同一份词表**
 * （{@link NETWORK_ERROR_TRANSLATIONS}），不另写一套正则：两处漂移会让同一句
 * 失败在两个地方给出不同结论。
 *
 * **中止 / 传输层包装不算**（`TRANSPORT_WRAPPER_RE`）：React Query 取消上一轮
 * 请求、批量流式链路的中止包装，都是「这一轮被取消了」，不是「服务没了」。
 */
export function isNetworkError(e: unknown): boolean {
  if (typeof e !== "object" || e === null) {
    return false;
  }
  const message = pickUnderlyingMessage(e);
  if (message === null || TRANSPORT_WRAPPER_RE.test(message)) {
    return false;
  }
  return NETWORK_ERROR_TRANSLATIONS.some(([pattern]) => pattern.test(message));
}

/**
 * 带**动作前缀**的错误文案：`「<动作>：<详情>」`。
 *
 * ## 这条账的形状（ISSUE #672 / 规范 16 §16.2.4.45）
 *
 * `errorMessage` 早已是唯一出口，但它只管「详情」那一半 —— 而「**是哪个动作
 * 失败了**」那一半在收口前有四种写法并存，各自判各的：
 *
 * | 写法 | 实例 |
 * |------|------|
 * | 模板串硬拼 `：` | `` `工作流列表加载失败：${errorMessage(e, "未知错误")}` `` |
 * | `+` 拼 | `"无法读取文件：" + errorMessage(e, "未知错误")` |
 * | **绕开 `errorMessage`** | `"读取配置失败：" + String(e)` |
 * | 逐处自己写 `instanceof` 判断 | `err instanceof Error ? err.message : "未知错误"` |
 *
 * 第三种才是真正的缺陷：`String(e)` 对 `new Error("")` 产出 `"Error"`、对
 * tRPC 的对象抛值产出 `"[object Object]"`，而且**绕过网络层翻译** ——
 * 同一个文件里其它落点走 `errorMessage`，于是用户会在同一块面板上看到
 * 两种质量并存的文案（一边是人话，一边是 `[object Object]`）。
 *
 * ## 口径
 *
 * - `action` 是**动作名**（「读取配置」「导出日志」），不带标点 —— 分隔符由本
 *   函数统一给，调用处不必各自决定用全角还是半角、后面带不带空格；
 * - `fallback` 是详情取不到时的兜底（默认 `"未知错误"`）。注意它**只兜详情**，
 *   动作前缀一定会出现在结果里 —— 这正是本函数与裸 `errorMessage` 的差别：
 *   裸调时 `errorMessage(e, "保存失败")` 在取不到 message 时会把**动作名当详情**，
 *   于是「保存失败：保存失败」。前缀分开之后那种重复不可能再出现。
 *
 * ```ts
 * errorText(e, "读取配置")             // "读取配置：连接被拒绝或中断，…"
 * errorText(e, "打开 ComfyUI", "启动失败") // 详情取不到时 → "打开 ComfyUI：启动失败"
 * ```
 */
export function errorText(e: unknown, action: string, fallback = "未知错误"): string {
  return `${action}：${errorMessage(e, fallback)}`;
}

const SQL_WRAPPER_MARKER = "failed query:";
const SQL_STATEMENT_RE =
  /\b(?:insert\s+into|update\s+\S+\s+set|delete\s+from|select\s+[\s\S]*?\s+from|create\s+table|alter\s+table|drop\s+table)\b/i;
const PARAMS_MARKER_RE = /\bparams\s*:/i;

function rawMessageOf(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value !== null && "message" in value) {
    const message = (value as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

/**
 * 抹掉 Drizzle 包装的 SQL 与绑定参数：去掉 `Failed query:` 行 / `params:` 段与
 * 残存的 SQL 语句；清空后回落 fallback。回给调用方 / 写进日志的文案只用这一份。
 */
export function sanitizeErrorMessage(raw: string, fallback: string): string {
  let text = raw;
  const wrapperIndex = text.toLowerCase().indexOf(SQL_WRAPPER_MARKER);
  if (wrapperIndex !== -1) {
    text = text.slice(0, wrapperIndex);
  }
  const paramsIndex = text.search(PARAMS_MARKER_RE);
  if (paramsIndex >= 0) {
    text = text.slice(0, paramsIndex);
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !SQL_STATEMENT_RE.test(line));
  const cleaned = lines
    .join(" ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/[：:]\s*$/, "");
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * 取错误链最底层 `cause` 的可读消息（并抹掉 SQL / 参数）。
 *
 * DrizzleQueryError 的顶层 `message` 是整条 SQL + 全部绑定参数，真实原因
 * （如 `no such table: scene`）在 `cause` 上；工具错误出口必须沿 `cause` 走到
 * 最深处，不能把顶层包装文案直接回给 AI 或落进日志。
 */
export function rootErrorMessage(error: unknown, fallback: string): string {
  const seen = new Set<unknown>();
  let current: unknown = error;
  let deepest = "";
  let depth = 0;
  while (current !== undefined && current !== null && depth < 12 && !seen.has(current)) {
    seen.add(current);
    const candidate = sanitizeErrorMessage(rawMessageOf(current), "");
    if (candidate.length > 0) {
      deepest = candidate;
    }
    if (typeof current !== "object" || !("cause" in current)) {
      break;
    }
    current = (current as { cause?: unknown }).cause;
    depth += 1;
  }
  if (deepest.length > 0) {
    return deepest;
  }
  return sanitizeErrorMessage(rawMessageOf(error), fallback);
}

/**
 * 从 unknown 抛值里取出 **tRPC 错误码**（`FORBIDDEN` / `BAD_REQUEST` / …）。
 *
 * 为什么需要一个「取码」的出口：文案（{@link errorMessage}）回答「哪儿错了」，
 * **码**回答「我该不该再试」—— 前者是给人读的，后者是代码要分支的。全库此前只有
 * {@link rawErrorDetail} 在读码，而它把码拼进日志字符串就丢掉了，于是调用方想分
 * 「服务端确定不收这个内容」与「此刻拿不到服务端」两种失败时，只能去**匹配文案**
 * ——文案一改判决就错。§11.2.1「错误码是判据的一个独立维度」给服务端侧定了同一条口径（闸门要判整个信封、
 * 含码），客户端侧此前没有对应的取值出口。
 *
 * 取值优先级与 {@link rawErrorDetail} 共用一条链（`data.code` → `shape.code` →
 * `code`）：tRPC 客户端把码放在 `data`，服务端 `shape` 里也有一份，裸 `Error` 上
 * 可能有人自己挂了一个。取不到（不是字符串、或空串）返回 `null`。
 */
export function errorCode(e: unknown): string | null {
  if (typeof e !== "object" || e === null) {
    return null;
  }
  /* SAFETY: 类型断言已复核 */
  const obj = e as {
    code?: unknown;
    data?: { code?: unknown };
    shape?: { code?: unknown };
  };
  for (const candidate of [obj.data?.code, obj.shape?.code, obj.code]) {
    if (typeof candidate === "string" && candidate.length > 0) {
      return candidate;
    }
  }
  return null;
}

/**
 * 从 unknown 抛值里取出**原始**报错详情（给日志/「完整错误」区用，不翻译）。
 *
 * 与 {@link errorMessage} 的分工：`errorMessage` 产出**给人看**的可读文案
 * （把「Unexpected token '<'」这类无信息量的原文换成人话），本函数产出
 * **给排查用**的原文——tRPC 的 `code` / 服务端 `message` / stack 首行。
 * 两者都落进 app-runtime 日志：前者进消息，后者进 `raw` 字段。没有它时，
 * 面板里只剩翻译后的文案，服务端真实报错（如 `no such table: xxx`）丢失。
 *
 * 长度设上限：stack 可达数百行，落盘只需能定位的头几行 —— 取值走
 * `~/lib/text-clamp` 的 {@link LOG_DETAIL_MAX}（"给人读的一行"预算，
 * 上限与截断标记都收在那处，见 §16.2.4.48）。
 */
export function rawErrorDetail(e: unknown, maxLen = LOG_DETAIL_MAX): string {
  if (e === null || e === undefined) {
    return "";
  }
  const parts: Array<string> = [];
  if (typeof e === "string") {
    parts.push(e);
  } else if (typeof e === "object") {
    /* SAFETY: 类型断言已复核 */
    const obj = e as {
      cause?: unknown;
      code?: unknown;
      data?: { code?: unknown; httpStatus?: unknown };
      message?: unknown;
      name?: unknown;
      shape?: { code?: unknown; message?: unknown };
      stack?: unknown;
    };
    if (typeof obj.name === "string" && obj.name) {
      parts.push(obj.name);
    }
    const message = typeof obj.message === "string" && obj.message ? obj.message : null;
    /* message 产出端已过滤空串，非 null 即非空 */
    if (message !== null) {
      parts.push(message);
    }
    /* 码的取值链与 {@link errorCode} 同一条（两份实现会漂移：一处认 `shape.code`、
     * 另一处不认，日志里就查不到那个码，而分支代码看不见同一个错误）。 */
    const code = errorCode(e);
    /* errorCode 产出端已过滤空串，非 null 即非空 */
    if (code !== null) {
      parts.push(`code=${code}`);
    }
    if (typeof obj.data?.httpStatus === "number") {
      parts.push(`http=${obj.data.httpStatus}`);
    }
    // cause 常携带被包装的底层错误（AbortError / TypeError 等）。
    if (obj.cause instanceof Error && obj.cause.message) {
      parts.push(`cause=${obj.cause.name}: ${obj.cause.message}`);
    }
    if (typeof obj.stack === "string" && obj.stack) {
      const head = obj.stack.split("\n").slice(0, 3).join(" | ");
      if (head && message?.includes(head) !== true) {
        parts.push(head);
      }
    }
  }
  const text = parts.join(" — ");
  return clampText(text, { maxLength: maxLen });
}
