/**
 * `sqlite-error.ts` — SQLite 写失败的「原因」提取与可重试判定（纯叶子，ISSUE #1250）
 *
 * 现场：桌包（standalone + host）的宿主日志里只有一句
 *   `[comfyui] fail(pkg…) 缺解释器收口异常：Failed query: update "task" set … params: FAILED,…`
 * 这是 drizzle 的**包装**消息，真正的原因挂在 `error.cause` 上（libsql 给的是
 * `SQLITE_BUSY: database is locked` 一类文案；node:sqlite（#3171）把锁族拆成
 * `code=ERR_SQLITE_ERROR` + `errcode=5` + `errstr="database is locked"`）。原因不落到日志，
 * 现场就只能猜「是没这张表，还是库被锁了」—— 而这两者的处置完全相反：前者要改代码，
 * 后者等一等就过。
 *
 * 只做四件事，且都不碰 IO / 不引驱动：
 *   ①  {@link describeSqliteWriteError} 把 cause 链上的 code / message 拼回一句可读文本；
 *   ②  {@link isSqliteBusyError} 判「这类错误等一等就能过」，供调用处决定要不要重试；
 *   ③  {@link sqliteAwareErrorText} 给**所有**库写失败的捕获点取日志文案 —— 是库失败就
 *      带上驱动码，不是就交回 `~/lib/error-message` 的 `errorText`（ISSUE #1262 的前置）；
 *   ④  {@link isSqliteUniqueViolation} 判「撞了唯一索引」，供先查后写的入口把裸
 *      SQLITE_CONSTRAINT 转成业务语义的冲突错误（ISSUE #3866）。
 *
 * 为什么不并进 `~/lib/error-message` 的 `errorText`：那条是「unknown → 可读」的通用兜底
 * （还要照顾网络错的翻译表），而这几条的判据是 **SQLite 的错误码族**，语义与生命周期都
 * 不同；③ 就是两边之间那层薄封装，方向是「库 → 通用」，通用那侧不认识库。
 */
import { errorText } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";
import { LOG_DETAIL_MAX, clampText } from "~/lib/text-clamp";

/** cause 链最多走几层：drizzle → 驱动 → native 实际只有一两层，留出余量即可，
 *  再深就当作循环引用停手（抛值可以是任何东西，`unknown` 的纪律在这里同样成立）。 */
const CAUSE_CHAIN_LIMIT = 5;

/** SQLite 里「等一等就有锁」的那一族错误码。 */
const TRANSIENT_LOCK_CODES = ["SQLITE_BUSY", "SQLITE_LOCKED", "SQLITE_PROTOCOL"];

/** 同上，但有些驱动版本只在消息里给这句话、不给 `code`。 */
const TRANSIENT_LOCK_PHRASES = ["database is locked", "database table is locked"];

/** node:sqlite 的数字锁码（`errcode`），ISSUE #3171：它的字符串 `code` 一律是
 *  `ERR_SQLITE_ERROR`，锁族只能从 `errcode` 认（5=BUSY、6=LOCKED，实测）。 */
const LOCK_ERRCODES: Readonly<Record<number, string>> = {
  5: "SQLITE_BUSY",
  6: "SQLITE_LOCKED",
};

function fieldOf(value: unknown, key: "code" | "message" | "name" | "errstr"): string {
  if (!isRecord(value)) {
    return "";
  }
  const raw = value[key];
  return typeof raw === "string" ? raw : "";
}

/** node:sqlite 的 `errcode`（原生扩展码），取不到给 `null`。 */
function errcodeOf(value: unknown): number | null {
  if (!isRecord(value)) {
    return null;
  }
  const raw = value["errcode"];
  return typeof raw === "number" ? raw : null;
}

/** 沿 cause 链收集 code / message / errstr（去重、保序）。
 *
 *  node:sqlite（ISSUE #3171）把锁族信息拆成两个驱动字段：字符串 `code` 恒为
 *  `ERR_SQLITE_ERROR`，真正的锁码在 `errcode`（5=BUSY、6=LOCKED），人话在 `errstr`。
 *  这里把数字锁码折回 `SQLITE_BUSY` / `SQLITE_LOCKED` 放进 `codes`，`errstr` 并进
 *  `messages`，下游的 `isSqliteFailure` / `isSqliteBusyError` 因此不用认识两种驱动。 */
function collect(error: unknown): { codes: Array<string>; messages: Array<string> } {
  const codes: Array<string> = [];
  const messages: Array<string> = [];
  let node: unknown = error;
  for (let depth = 0; depth < CAUSE_CHAIN_LIMIT && node !== null && node !== undefined; depth++) {
    const code = fieldOf(node, "code");
    if (code && !codes.includes(code)) {
      codes.push(code);
    }
    const errcode = errcodeOf(node);
    // nullish 而不是 `||`：errcode=0 不是锁，也不必查表。
    const errcodeName = errcode === null ? "" : (LOCK_ERRCODES[errcode] ?? "");
    if (errcodeName && !codes.includes(errcodeName)) {
      codes.push(errcodeName);
    }
    const message = fieldOf(node, "message");
    if (message && !messages.includes(message)) {
      messages.push(message);
    }
    const errstr = fieldOf(node, "errstr");
    if (errstr && !messages.includes(errstr)) {
      messages.push(errstr);
    }
    node =
      /* SAFETY: 类型断言已复核 */
      typeof node === "object" ? (node as { cause?: unknown }).cause : undefined;
  }
  return { codes, messages };
}

/**
 * 一条带原因的失败文本：`基础消息（SQLite: CODE / cause 消息）`。
 *
 * 基础消息取原错误的 message（drizzle 的 `Failed query: …` 保留了 SQL 与参数，
 * 复现现场要用它），后括号里是给**人**看的原因。找不到任何 cause 信息时退化成
 * 原 message 或 fallback —— 与本仓「失败路径必须有可读文案」（硬规则 4）同口径。
 *
 * **预算先给原因，再给 head**（ISSUE #1262 复演读数逼出来的顺序）：drizzle 的 head 里
 * 连着 `params:`，参数一长就能吃掉整个 `LOG_DETAIL_MAX` —— dev 那一格实测 655 字的一行里
 * 「工作流校验未通过…」的模型清单把 `（SQLite: SQLITE_BUSY…）` 挤成了省略号，
 * 于是这一条改造刚承诺的「原因看得见」在长 head 下又失效。原因才是判「锁 vs 没表」的那一半，
 * 永远不能被现场细节挤掉。
 */
export function describeSqliteWriteError(error: unknown, fallback = "SQLite 写失败"): string {
  const { codes, messages } = collect(error);
  const head = messages[0] ?? fallback;
  const reason = [
    codes.join(","),
    ...messages.slice(1).map((m) => clampText(m, { maxLength: 120, marker: "…" })),
  ]
    .filter(Boolean)
    .join(" / ");
  if (!reason) {
    return clampText(head, { maxLength: LOG_DETAIL_MAX, marker: "…" });
  }
  const reasonPart = `（SQLite: ${reason}）`;
  /* 原因自身超预算时先保原因（它更短也更要紧），head 让位到零也要留省略号。 */
  const headBudget = Math.max(0, LOG_DETAIL_MAX - reasonPart.length);
  return clampText(`${clampText(head, { maxLength: headBudget, marker: "…" })}${reasonPart}`, {
    maxLength: LOG_DETAIL_MAX,
    marker: "…",
  });
}

/**
 * 这一看就是一次 **SQLite 失败**吗？
 *
 * 两个证据任一即算：cause 链上带错误码，或者头一句就是 drizzle 的包装文案
 * （`Failed query: … params: …` —— 它只可能来自库操作）。第二个证据是必须的：
 * 「码取不到」恰恰是最需要标注的时刻（见 {@link sqliteAwareErrorText}），
 * 只认错误码的话，那种现场会被当成「不是库的错」而继续用通用文案，原因就又丢了。
 */
export function isSqliteFailure(error: unknown): boolean {
  const { codes, messages } = collect(error);
  if (codes.length > 0) {
    return true;
  }
  return messages.some(
    (m) =>
      /^Failed query:/i.test(m) ||
      TRANSIENT_LOCK_CODES.some((c) => m.includes(c)) ||
      TRANSIENT_LOCK_PHRASES.some((p) => m.toLowerCase().includes(p)),
  );
}

/** 那条「原因没落地」的固定尾巴：明说取不到，而不是让空白被读成「没有原因」。 */
const NO_CAUSE_TAIL = "（SQLite: 原因未取到 —— cause 链里没有错误码）";

/**
 * 捕获到的失败要写进日志时用它：**是库失败就把驱动码与原因带上，其余一律走通用文案**。
 *
 * 为什么要有这一层，而不是让每处 catch 自己判断（ISSUE #1262 的直接起因）：
 * `errorText` 的本职是「动作：详情」那一行字，它只取 `message`，
 * 而 drizzle 把真实原因挂在 `error.cause` 上 —— 于是执行链上那些**库写失败**的捕获点
 * （领取、等待提示、回收器对账、续跑、收口异常）到今天为止都只打出一句
 * `Failed query: update "task" set …`，看现场的人分不清是锁、是没表、还是别的东西。
 * #1250 只把「终态那一次写」那一条修好了；剩下的路都还是瞎的。
 *
 * 参数与 `errorText(e, action, fallback)` **逐位同形**（换过去不改任何一处调用语义）：
 * `action` 是动作名、一定会出现在结果里，`fallback` 只兜「详情取不到」那一半。
 *
 * 三条分支：
 *   · 认得出码 ⇒ `动作：原句（SQLite: CODE / cause 消息）`；
 *   · 是库失败但链上没码 ⇒ 同一句 + **明说取不到**的尾巴 —— 空白会被读成「没有原因」，
 *     而真实情况是「原因在链路里丢了」，这两件事必须区分开写；
 *   · 不是库失败 ⇒ 原样交给 `errorText`（网络错翻译那些本领一条不丢）。
 */
export function sqliteAwareErrorText(
  error: unknown,
  action: string,
  fallback = "未知错误",
): string {
  if (!isSqliteFailure(error)) {
    return errorText(error, action, fallback);
  }
  const detail = describeSqliteWriteError(error, fallback);
  /* 描述里已经带上了「（SQLite: …）」就用它自己那份；否则补那句明说的尾巴。
   * 两种情况都不动 action 前缀 —— 同一块面板上「哪个动作失败了」永远要在。 */
  return `${action}：${detail.includes("（SQLite:") ? detail : `${detail}${NO_CAUSE_TAIL}`}`;
}

/**
 * 这一类错误「等一等就有锁」吗？
 *
 * 只认上面那一族错误码，**不看 message 里有没有 timeout 字样**：drizzle 的
 * `Failed query` 消息本身不含驱动错误码以外的信息，而「查询超时」在本项目里是
 * 另一条已经明确处置过的路径（comfy-cli 看门狗），混进来会让一次不该重试的失败
 * 被重试三次。认不出原因 ⇒ 判 false（不重试，直接走穷尽路径），宁可少重试一次
 * 也不要把一个真故障拖成三次。
 */
export function isSqliteBusyError(error: unknown): boolean {
  const { codes, messages } = collect(error);
  if (codes.some((c) => TRANSIENT_LOCK_CODES.some((t) => c.startsWith(t)))) {
    return true;
  }
  // 兜底：个别驱动只在 message 里给 `database is locked` / `SQLITE_BUSY`。
  return messages.some(
    (m) =>
      TRANSIENT_LOCK_PHRASES.some((p) => m.toLowerCase().includes(p)) ||
      TRANSIENT_LOCK_CODES.some((c) => m.includes(c)),
  );
}

/**
 * 这次失败是「撞了唯一索引」吗？（ISSUE #3866）
 *
 * 先查后写的入口在并发/重名时，后到者原先拿到的是裸 `SQLITE_CONSTRAINT`（500）；
 * 有了这个判据，调用处可以把它转成业务语义的冲突错误（CONFLICT / 409），
 * 或者按「冲突即复用既有行」的口径复读回落。libsql 与 node:sqlite 的人话文案
 * 都含 `UNIQUE constraint failed`；libsql 另给 `SQLITE_CONSTRAINT_UNIQUE` 码，
 * node:sqlite 的字符串码恒为 `ERR_SQLITE_ERROR`、真码在 `errcode=19`（约束族）——
 * 消息短语是两种驱动都可靠给出的证据，错误码族作补充。
 */
export function isSqliteUniqueViolation(error: unknown): boolean {
  const { codes, messages } = collect(error);
  if (codes.some((c) => c.startsWith("SQLITE_CONSTRAINT"))) {
    return true;
  }
  return messages.some((m) => /UNIQUE constraint failed/i.test(m));
}

/**
 * 撞唯一索引时，从 cause 链的消息里取涉及到的列（`table.column` 全名数组）。
 *
 * SQLite / libsql 的人话文案形如
 * `UNIQUE constraint failed: season.seriesId, season.seasonNumber`（复合索引用
 * 逗号列出全部列）。调用方按列名把裸约束翻成业务语义的冲突文案（哪条业务键
 * 撞了给哪句 409），而不是一句笼统的「写入失败」。不是唯一冲突、或消息里取
 * 不到列名 ⇒ 空数组（调用方按「不知道撞了哪条」兜底）。
 */
export function sqliteUniqueColumns(error: unknown): Array<string> {
  if (!isSqliteUniqueViolation(error)) {
    return [];
  }
  const { messages } = collect(error);
  const marker = "UNIQUE constraint failed:";
  for (const m of messages) {
    const at = m.indexOf(marker);
    if (at !== -1) {
      return m
        .slice(at + marker.length)
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
    }
  }
  return [];
}
