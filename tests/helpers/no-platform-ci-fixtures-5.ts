import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PR_GATE_PIPELINE, REGISTERED_CI_CONFIG, ROOT } from "./no-platform-ci-fixtures-1";
import { pipelineStageNames } from "./no-platform-ci-fixtures-6";

/**
 * PR 那一条流水线**自己声明的** `lock.key` 原文（`null` = 没有任何 PR 档锁带这个变量）。⚠️ 不是风格：默认 key 是 `分支名-流水线名`，而 `pull_request` 下 `CNB_BRANCH` 取**目标分支**（官方 `build-in-env.md`）。
 * 于是「分支名」在 PR 上恒等于 `master`、全仓 PR 共用一把锁，`cancel-in-progress: true` 退化成「全仓只留最新一跑」：任意两条并行 PR 互相掐停（现场一条掐了另一条），代价是白跑一整条。
 * 判法逐条：从 `pipelineLockAssignments()` 里取主列那一条（`pull_request` 事件、
 * `PR_GATE_PIPELINE` 那个名字），解到它自己引用的锁定义 —— 旧版是从 `.common` 锚点读的，
 * 而那条模板今天没人继承，读到的值与任何一条流水线的实际形态都没有因果。
 * @returns key 原文（未做变量替换），取不到时 `null`
 */
export function pipelineLockKeyTemplate(text: string): string | null {
  const defs = lockAnchorDefinitions(text);
  /* 认**主列那一条自己声明的锁**，而不是「文本里第一个带变量的 key」：R4 / R5 要比的是
   * 「别的流水线不许与 `pr-<iid>` 撞」，那份基准必须来自真正承担 PR 的那条流水线。
   * 取不到（没写锁 / 引用了不存在的锚点）才回 null —— 形状怪（如 `$CNB_BRANCH-x`）时
   * 照样把原文交出去，由调用方判它违规，不靠「解析不出来」蒙过去。 */
  const lockRef = pipelineLockAssignments(text).find(
    (r) => r.event === "pull_request" && r.name === PR_GATE_PIPELINE,
  )?.lockRef;
  if (lockRef === undefined || lockRef === null) {
    return null;
  }
  return defs.get(lockRef)?.key ?? null;
}

/**
 * `lock.key` 里允许出现的内置变量（**白名单**，缺一个就判红）。
 * 用白名单而非黑名单：失效形态是「代入一个看起来对、实际被解析成别的东西的变量」，黑名单只能拦已知的那一个。
 */
/* SAFETY: 类型断言已复核 */
export const LOCK_KEY_ALLOWED_VARS = ["CNB_PULL_REQUEST_IID"] as const;

/**
 * `lockClassViolations` 的 R2 用它两组**必然不同**的取值各代一次 `lock.key`：
 * 两代结果相同 = 那个变量根本没参与分锁（锁键退化成共用一把）。
 *
 * 白名单（`LOCK_KEY_ALLOWED_VARS`）管的是 `.common` 那条模板 —— 它的语义面是
 * 「PR 之间不许互掐」，只认 `CNB_PULL_REQUEST_IID`。**类锁**是另一回事：它按
 * 「同一件事」分（ISSUE ＃3924 的 `ga-verdict-$CNB_COMMIT` 按绑定的 sha 分）。
 * 变量名不在这里点名，只要求「换一组取值、key 就换」—— 判的是形状，不是词表。
 */
export const LOCK_KEY_PROBE_VARS: [Record<string, string>, Record<string, string>] = [
  {
    CNB_COMMIT: "1111111111111111111111111111111111111111",
    CNB_PULL_REQUEST_IID: "1980",
  },
  {
    CNB_COMMIT: "2222222222222222222222222222222222222222",
    CNB_PULL_REQUEST_IID: "1982",
  },
];

/**
 * 把 `lock.key` 原文按一次「事件 + 上下文」跑出**平台会算出来的那个 key**：只看原文判不出「两条 PR 会不会撞」，必须把变量代进去。
 * 与官方 `build/env.md` §变量替换同义：`$NAME` / `${NAME}` 都替换，无值换成空串；**查不到的变量按空串算**，于是平台不认识的变量会表现为「key 退化共用」，判据当场点名。
 * @param template `pipelineLockKeyTemplate()` 的返回值 @param vars 有值的变量（没列出的 = 无值）@returns 平台算出来的锁键
 */
export function resolveLockKey(template: string, vars: Record<string, string | undefined>): string {
  return template.replaceAll(
    /\$\{?(?<name>[A-Za-z0-9_]+)\}?/g,
    (_whole, name: string) => vars[name] ?? "",
  );
}

/** `.lock-*` 那几把**类锁**的定义：锚点名 → `{ key 原文, cancel-in-progress 原文, wait 原文 }`（后两者 `null` = 没写 = 吃平台默认 `false`）。 */
export function lockAnchorDefinitions(
  text: string,
): Map<string, { cancelInProgress: boolean | null; key: string; wait: boolean | null }> {
  const out = new Map<
    string,
    { cancelInProgress: boolean | null; key: string; wait: boolean | null }
  >();
  const def =
    /^\.lock-[\w-]+:[ \t]*&(?<name>lock_\w+)[ \t]*$(?<body>[\s\S]*?)(?=^\S|$(?![\s\S]))/gm;
  for (const m of text.matchAll(def)) {
    const name = m.groups?.["name"];
    const body = m.groups?.["body"] ?? "";
    const key = /^[ \t]+key:[ \t]*(?<key>\S.*?)[ \t]*$/m.exec(body)?.groups?.["key"];
    if (name === undefined || key === undefined) {
      continue;
    }
    /* `null` = 这一行**没写**；`false` 是「写了、值是 false」—— 两者不同：
     * 漏写会让同一件事重复排队，而 `false` 是有意的取舍（逐笔留读数，见 R2）。 */
    const rawCancel = /^[ \t]+cancel-in-progress:[ \t]*(?<value>true|false)[ \t]*$/m.exec(body)
      ?.groups?.["value"];
    /* `wait` 同理（ISSUE ＃3207）：`null` = 没写 = 吃平台默认 `false` = **不排队**。
     * 「不终止」与「排队」是两件事，而两个默认值（`cancel-in-progress: false` /
     * `wait: false`）叠在一起是「既不终止、也不等」—— 后到那一跑在 Prepare 里当场红。 */
    const rawWait = /^[ \t]+wait:[ \t]*(?<value>true|false)[ \t]*$/m.exec(body)?.groups?.["value"];
    out.set(name, {
      key,
      cancelInProgress: rawCancel === undefined ? null : rawCancel === "true",
      wait: rawWait === undefined ? null : rawWait === "true",
    });
  }
  return out;
}

/**
 * `master:` 块里每条流水线的**锁归属**与它引用的 stage 清单：按文本解析而非 `js-yaml`（本文件其余判据全用文本形状，且它不是本仓直接依赖）。
 * 形状前提同 `resolveAnchoredRunner`：分支键 2 空格，项内 `name:` / `lock:` / `stages:` 在 6 空格那层。
 * @returns 每条流水线一项（`lockRef === null` = 这一条**没写**锁 = 落平台默认 key，判据 R1 的那一形）
 */
export function pipelineLockAssignments(text: string): Array<{
  event: string;
  lockRef: string | null;
  name: string;
  stagesRef: string | null;
}> {
  const out: Array<{
    event: string;
    lockRef: string | null;
    name: string;
    stagesRef: string | null;
  }> = [];
  let inMaster = false;
  let event = "";
  let name = "";
  let lockRef: string | null = null;
  let stagesRef: string | null;
  for (const raw of text.split(/\r?\n/)) {
    if (/^master:[ \t]*$/.test(raw)) {
      inMaster = true;
      continue;
    }
    /* 下一个顶层键 ⇒ `master:` 块结束。 */
    if (inMaster && /^\S/.test(raw) && !raw.startsWith("#")) {
      inMaster = false;
    }
    if (!inMaster) {
      continue;
    }
    if (raw.trim() === "" || /^\s*#/.test(raw)) {
      continue;
    }
    const eventKey = /^ {2}(?<event>\S.*):[ \t]*$/.exec(raw);
    const eventName = eventKey?.groups?.["event"];
    if (eventName !== undefined) {
      event = eventName.replaceAll(/^"|"$/g, "").trim();
      continue;
    }
    /* 新的一项从**它自己的 `name:`** 起：认的是 `name:`，而 `lock:` / `stages:` 只在**当前项之内**算数。少了这句，上一条的 `lock:` 会被带进下一条
     * （一条项的 `lock:` 只在它自己之内算数，否则上一条的锁归属会被带进下一条）。
     * 显式清空之后，「没写 `lock:` 的项」落到 R1 该有的读数上。 */
    const itemStart = /^ {4}-[ \t]*(?:<<:)?[ \t]*/.exec(raw) !== null;
    if (itemStart) {
      name = "";
      lockRef = null;
      /* 名字写在**项那一行**上的形状也要收（`- name: 质量门禁` 这四条自声明流水线就是它）。
       * 以前只收缩进 6 的那行 `name:`，于是这四条在表里是空名字 —— 它们过去恰好都走
       * `lockRef === null` 那一支，没人拿名字去过判，所以这个洞一直没响。 */
      const inlineName = /^ {4}-\s+name:[ \t]*(?<name>.+?)[ \t]*$/.exec(raw);
      if (inlineName?.groups?.["name"] !== undefined) {
        name = inlineName.groups["name"];
      }
      continue;
    }
    const nameKey = /^ {6}name:[ \t]*(?<name>.+?)[ \t]*$/.exec(raw);
    const nameValue = nameKey?.groups?.["name"];
    if (nameValue !== undefined) {
      name = nameValue;
      lockRef = null;
      continue;
    }
    const lockKey = /^ {6}lock:[ \t]*\*(?<ref>\w+)[ \t]*$/.exec(raw);
    const lockRefValue = lockKey?.groups?.["ref"];
    if (lockRefValue !== undefined) {
      lockRef = lockRefValue;
      continue;
    }
    const stagesKey = /^ {6}stages:[ \t]*(?<ref>\*\w+)?[ \t]*$/.exec(raw);
    if (stagesKey !== null) {
      /* 一份 `stages:` 收尾一项；内联清单（没有 `*ref`）当作**只属于这一条**，
       * 于是「同一把锁只许给同一份工作清单」那条规则对它天然要求独占。 */
      stagesRef = stagesKey.groups?.["ref"] ?? `inline:${name}`;
      out.push({ event, name, lockRef, stagesRef });
    }
  }
  return out;
}

/**
 * 某条流水线**实际生效**的 `lock.key` 原文（按引用解到锚点定义；内联块退化读文本）。
 *
 * 为什么要这一枚而不是 `chunk.toContain("key: pr-…")`：后者钉的是文本里那行字，而锁 key
 * 现在统一走 `lock: *lock_xxx` 引用 —— 文本里没有 ≠ 没这把锁，反过来文本里有也 ≠ 解得出。
 * 判「哪一条用哪把钥匙」必须按引用展开（与平台实际读到的一致）。
 */
export function effectiveLockKey(text: string, pipelineName: string): string | null {
  const defs = lockAnchorDefinitions(text);
  const rows = pipelineLockAssignments(text);
  const row = rows.find((r) => r.name === pipelineName);
  if (row === undefined) {
    return null;
  }
  if (row.lockRef !== null) {
    return defs.get(row.lockRef)?.key ?? null;
  }
  const at = text.indexOf(`- name: ${pipelineName}`);
  if (at === -1) {
    return null;
  }
  const next = text.indexOf("\n    - name:", at + 1);
  const chunk = next === -1 ? text.slice(at) : text.slice(at, next);
  return /^\s+key:[ \t]*(?<key>\S.*?)[ \t]*$/mu.exec(chunk)?.groups?.["key"] ?? null;
}

/**
 * 锁按触发类分开后的六条规则（返回违规清单，空 = 都成立）。ISSUE \u00232114 第二条死因「非 PR 共用退化成 `pr-` 的锁」，现场 `cnb-5j9-1k5bc4p4u` 差 3 秒被 cancel、`cnb-lm1-1k5h1otqt` 244.06s 被无关 push 掐掉（差 0.2 秒）。
 * R1 每条显式写 `lock:`（没写 = 落平台默认 key，即当年那次退化的入口）；R2 类锁在场、显式写 `cancel-in-progress`、key 为字面量（与「值为 true」是两件事）；R3 一把锁只给同一份清单（三条每日口允许共用 `*daily_gates`）；R4 非 PR key 不许等于 `pr-` / `pr-<iid>`。
 * R5 PR 仍用带 `CNB_PULL_REQUEST_IID` 的模板（不许回退「全仓一把」）；R6 `push` 锁必须 `cancel-in-progress: false` **且** `wait: true`（\u00232396 + \u00233207）—— 逐提交给读数，两笔都得有结论：「不终止旧跑」与「后到的那跑会排队」是两件事，只写前者时后到者照样在 Prepare 里被判 error。
 */
export function lockClassViolations(text: string, prIid = "1982"): Array<string> {
  const bad: Array<string> = [];
  const defs = lockAnchorDefinitions(text);
  const rows = pipelineLockAssignments(text);
  if (rows.length === 0) {
    return ["解析不出 `master:` 块里的任何流水线 —— 判据在这一份配置上恒转（要修解析器）"];
  }
  const commonTemplate = pipelineLockKeyTemplate(text);
  if (commonTemplate === null) {
    return [
      "主列那条 `pull_request` 流水线没有声明可用的 `lock.key` —— 全部流水线回落到平台默认 key",
    ];
  }
  const prKey = resolveLockKey(commonTemplate, {
    CNB_PULL_REQUEST_IID: prIid,
    CNB_PULL_REQUEST: "true",
  });
  /* 非 PR 事件上那个变量无值 ⇒ 这就是那份退化后的形状本身。 */
  const degenerateKey = resolveLockKey(commonTemplate, {});

  /** 同一把工作清单 → 允许共用它的那些锁；反过来锁 → 它只能给一份清单。 */
  const lockToWork = new Map<string, Set<string | null>>();

  for (const row of rows) {
    if (row.event === "pull_request") {
      /* R5：PR 那一条的 key 必须随 PR 编号变。用两个编号各代一次、比结果 ——
       * 只看原文里有没有那个变量名是不够的（\u00231981 那个 bug 的原文里也有变量，
       * 只是代进去之后两条 PR 逐字相同）。 */
      const template =
        row.lockRef === null ? commonTemplate : (defs.get(row.lockRef)?.key ?? commonTemplate);
      const a = resolveLockKey(template, { CNB_PULL_REQUEST_IID: "1980" });
      const b = resolveLockKey(template, { CNB_PULL_REQUEST_IID: "1982" });
      if (a === b) {
        bad.push(
          `PR 流水线「${row.name}」的 key 与 PR 编号无关（两代都是「${a}」）—— 并行 PR 会互相掐停，这是 \u00231981 修掉的形态回潮`,
        );
      }
      continue;
    }
    /* R1：每一条都必须自己声明锁 —— 那次退化就是从「靠默认值」进来的。 */
    if (row.lockRef === null) {
      bad.push(
        `流水线「${row.name}」（事件 ${row.event}）没有显式的 lock 覆盖 —— 它会落平台默认 key（分支名-流水线名），而 ` +
          "`pull_request` 事件上分支名恒等于目标分支，等于全仓 PR 共用一把锁、并行时互相掐停",
      );
      continue;
    }
    const def = defs.get(row.lockRef);
    if (def === undefined) {
      bad.push(`「${row.name}」引用了不存在的锁锚点 *${row.lockRef}`);
      continue;
    }
    /* R2 的「必须显式写」这一半：`cancel-in-progress: false` 与「漏写」在配置里长得
     * 一样，所以漏写默认判红。 */
    if (def.cancelInProgress === null) {
      bad.push(
        `锁 *${row.lockRef} 没有显式写 cancel-in-progress —— 漏写与「有意排队」在配置里长得一样，重复排队就收不成一条（要排队的那一档写 false 并说明理由）`,
      );
    }
    /* R2 的「key 不许带变量」这一半，判的是**退不退化**，不是「有没有 `$`」：
     * 原样带 `$` 不等于退化（ISSUE \u00233924 的 `ga-verdict-$CNB_COMMIT` 是刻意的按 sha 分锁），
     * 而「无值时会不会塌成共用一把」实测不出来 —— 要代一遍。用两组**必然不同**的取值
     * 各代一次比结果：两代相同、且其中一代产出了字面量 key，就说明变量在缺值的那一侧
     * 白留了一个 `$`，锁键跟着退化成共用（\u00231981 那条教训的另一面）。
     * 原来的写法是 `def.key.includes("$")` 一刀切，把「按 sha / 按 PR 编号分锁」这一族
     * 正确用法一起判红 —— 于是干净 master 上恒红（ISSUE \u00233982）。 */
    const keyedA = resolveLockKey(def.key, LOCK_KEY_PROBE_VARS[0]);
    const keyedB = resolveLockKey(def.key, LOCK_KEY_PROBE_VARS[1]);
    if (keyedA === keyedB && (def.key.includes("$") || keyedA.includes("$"))) {
      bad.push(
        `锁 *${row.lockRef} 的 key「${def.key}」带变量但代出来的结果与取值无关（两代都是「${keyedA}」）—— 变量在某个事件上无值就退化成共用一把（\u00231981 那条教训的另一面）`,
      );
    }
    /* R4：不许等于退化形状，也不许等于 PR 那把的形状。 */
    if (def.key === degenerateKey || def.key === prKey) {
      bad.push(
        `「${row.name}」的 key「${def.key}」与非 PR 退化 / PR 那把逐字相同 —— 跨事件互掐回来了`,
      );
    }
    const seen = lockToWork.get(def.key);
    /* R3 的「同一份工作」按**格名签名**认，不按 stagesRef 语法认：\u00233504 起触发口的
     * stage 清单从锚点引用（`*daily_gates`）改成了内联（`stagesRef = inline:<流水线名>`），
     * 两条触发口的 inline 引用名必然不同，但它们是**同一件事**（同一格派发）。
     * 内联时把那条流水线的实际格名拼成签名 —— 「同一把锁只挡同一件事」判的是事，不是引用写法。 */
    const workKey = (job: { name: string; stagesRef: string | null }): string =>
      job.stagesRef !== null && !job.stagesRef.startsWith("inline:")
        ? job.stagesRef
        : `names:${pipelineStageNames(text, job.name).join("|")}`;
    if (seen === undefined) {
      lockToWork.set(def.key, new Set([workKey(row)]));
    } else {
      seen.add(workKey(row));
    }
  }
  /* R6：`push` 那一档逐提交卖读数，**两笔都得有结论** ⇒ 两个开关一起判：
   *   · `cancel-in-progress: false` —— 别终止**旧**的那一跑（\u00232396 现场：前一笔被判 `cancel`）；
   *   · `wait: true` —— 别掐掉**新**的那一跑（\u00233207 现场：`cnb-o1g-1k6m7jj8q` 在 Prepare 里
   *     `The lock (…-push) is occupied and the current process is terminated`，6 格全 skipped）。
   * 只写前者时「不终止」并不等于「排队」——`wait` 的默认值就是 `false`（`grammar.md#pipeline-lock`），
   * 于是语义变成「既不终止、也不等」，后到的照样红。判的是**代出来的 key**，
   * 不是锚点名 —— 改名 / 换锚点都逃不掉。 */
  for (const row of rows) {
    if (row.lockRef === null) {
      continue;
    }
    const def = defs.get(row.lockRef);
    if (def?.key !== "push") {
      continue;
    }
    if (def.cancelInProgress !== false) {
      bad.push(
        `锁 *${row.lockRef}（key「${def.key}」）的 cancel-in-progress 不是 false —— ` +
          "「master 合并复核」的读数是逐提交给的，终止旧的一跑等于把前一笔的结论删掉（ISSUE \u00232396）",
      );
    }
    if (def.wait !== true) {
      bad.push(
        `锁 *${row.lockRef}（key「${def.key}」）没有写 wait: true —— ` +
          "`wait` 缺省是 false，于是两跑重叠时**后到那一跑**在 Prepare 里直接被判 " +
          "`the lock … is occupied and the current process is terminated`，它那一笔没有读数；" +
          "而合并后紧跟的删源分支（branch.delete）正是最常见的重叠形态，没人会去补跑它（ISSUE \u00233207）",
      );
    }
  }
  for (const [key, works] of lockToWork) {
    if (works.size > 1) {
      const list = [...works].map((w) => w ?? "(没收到 stages 引用)").join(" / ");
      bad.push(
        `锁 key「${key}」被 ${works.size} 份不同的 stage 清单共用（${list}）—— 同一把锁只该挡「同一件事被重复排队」，不同事之间不该互掐`,
      );
    }
  }
  return bad;
}

/**
 * `.cnb.yml` 的**顶层键**清单（缩进 0、非注释、非空行，取第一个 `:` 之前）。`master:` 出现两次时 YAML 不报错，后一处静默覆盖前一处。
 * 定时执行者已在 GA `daily.yml`；「新开一个 `master:` 加几条流水线」会影响 PR/push 或派发口，配置读起来却正常（\u00232114 同族失效形态）。
 * 判据只判一件事：同一顶层键不许出现第二行 —— 新事件一律作为已有 `master:` 的子键加。@returns 顶层键（按出现顺序，**允许重复**）
 */
export function topLevelKeys(text: string): Array<string> {
  const out: Array<string> = [];
  for (const raw of text.split("\n")) {
    if (raw === "" || raw.startsWith("#")) {
      continue;
    }
    if (/^\S/.test(raw)) {
      const m = /^(?<key>[^:]+):/.exec(raw.trimEnd());
      const key = m?.groups?.["key"];
      if (key !== undefined) {
        out.push(key.trim());
      }
    }
  }
  return out;
}

/**
 * 读登记在册的平台侧配置原文。它**不存在时直接抛**：所有调用点都建立在「这份配置在」这个前提上，
 * 回 `null` 只会把「文件没了」摊成每个调用点各自的 `!` 断言。抛出的信息里带文件名。
 */
export function readRegisteredConfig(): string {
  const rel = REGISTERED_CI_CONFIG;
  const p = path.join(ROOT, rel);
  if (!existsSync(p)) {
    throw new Error(`登记在册的平台侧配置不存在：${rel}（它缺席时这套判据全都无从谈起）`);
  }
  return readFileSync(p, "utf8");
}
