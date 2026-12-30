#!/usr/bin/env node
/**
 * `ci-mirror-lfs-push.mjs` —— 镜像格的 LFS 对象推送跳（现排在 refs 之前，见主文件第 9 条）的参数表与执行。
 *
 * ## 为什么它单独成模块
 *
 * 这一族随 `ci-github-mirror-push.mjs` 一起长，而那个文件已经贴着 900 行硬闸（§12.6 R5）：
 * 回退路径（`--object-id`）加进来之后就顶穿了。切法与 `ci-mirror-failure-report.mjs`
 * 同一纪律 —— **按职责拆出去，主文件再转出**，导入面一行不用改。
 *
 * ## 它守的那两件事
 *
 * 1. **不带本仓钩子**（`-c core.hooksPath=`）：这一跳在别人的仓库上写对象，本仓
 *    `.githooks/pre-push` 对它没有管辖权。`-c` 只作用于这一次调用，不落盘。
 * 2. **不带 `--all`**：`git lfs push <url> HEAD` 的语义是「HEAD 可达且远端还没有的对象」,
 *    增量由 git-lfs 按 LFS API 自己对账，存量历史不重复计带宽。
 *
 * ## 回退（ISSUE #3146）
 *
 * `git lfs push <url> HEAD` 有两处依赖「本地 ref 可枚举」：按 ref 对账该推哪些对象、
 * 以及参数 `HEAD` 本身要能解析。平台合成的合并提交 / 工作区形态下这两件都可能不成立
 * （现场 `Error getting local refs.`）。那一形的真出口是 `--object-id`：清单由
 * `git lfs ls-files --long` 按 **index** 取（实测删光 `refs/**` 之后照样给得出 OID），
 * 不经任何 ref 解析。
 *
 * 所以 `LOCAL_REFS` 这一形**自动回退**：回退通了就是通（原路径的 ref 枚举失败不构成
 * 结论）；回退也失败才 FAIL。清单为空（本地压根没有 LFS 对象）⇒ 回退没有对象，按原失败
 * 交账。认证 / 配额 / egress 那几类**不回退** —— `--object-id` 救不了它们。
 *
 * ## 重试窗口（2026-11-05 第二批）
 *
 * 这一跳原先是「至多 2 次 + 5s 退避」，与内容推送那次改动前同一个毛病：瞬时
 * `Connection was reset` 一次 0.3s ⇒ **6s 就交账**。现在整档（主路径 + 可能的回退）
 * 共用 `LFS_PUSH_RETRY_BUDGET_MS` = 300s、至多 5 次；常量与取法在
 * `ci-mirror-retry-policy.mjs`。预算特意盖过 240s 的单跳超时上限：首刀挂到超时后
 * 仍剩约 55s 发起一次重试，不会「挂一次就交账」。**两跳共用一个窗口**，不各领一份。
 *
 * ## 第 11 条：目标只能用**具名 remote**，不能是裸 URL（ISSUE #5534）
 *
 * 现场（`cnb-qtc-1k8o156vd` 的 `GitHub master 镜像` 格）：refs 推通了，LFS 那一跳一直是
 * 通用失败，原文两行 ——
 *   `Remote "<url>" does not support the Git LFS locking API.` +
 *   `missing protocol: ""`（或 `EOF`）。
 *
 * 根因：`git lfs push <url> HEAD` 里那个 `<url>` 是**裸 URL**，而 git-lfs 从这个 URL
 * 派生不出 remote 名（`lfs/<url>.locksverify` 那一条配置的键里 remote 段是空串，
 * 见它自己打出来的 `git config lfs..locksverify false`）。派生不出 ⇒ 它回退到
 * 「拿本地 remote 去匹配这个 URL」，匹配不上就**一次 batch 请求都发不出去**：
 * 锁 API 那句 + `missing protocol: ""` 合起来说的是「我不知道该往哪发」，
 * 不是「GitHub 不支持锁」。本地用裸路径裸 URL 逐条复现过（见
 * `tests/ci-github-mirror-push.test.ts` 的那一组）：同一个仓库、同一批对象，
 * 换成具名 remote 一次就通、对象确实落到远端；继续用裸 URL 重试多少次都同形。
 *
 * 所以这一跳**先挂一枚一次性 remote**（{@link MIRROR_REMOTE_NAME}，URL 带凭据）再按
 * 名字推，收尾必拆（{@link detachMirrorRemote}）。顺带还落了第 12 条：锁 API 显式关掉。
 *
 * ## 第 12 条：`lfs.locksverify=false`（同一条现场的回声）
 *
 * git-lfs 自己给的下一动作就是这一条 —— 仓库没开 LFS 锁 API（或本格只用 `push`
 * 那一面）时它只打一句提醒，但那句提醒混在真失败里读起来像根因。显式关掉之后
 * 「锁 API 不支持」就不会再出现在这一格的日志里，真失败那一行才看得见。
 * 键的形态是 `lfs.<remote 名>.locksverify`（git-lfs 3.x 按 remote 名收口），
 * 加在同一枚 `-c` 上，同样不落盘。
 */
import { classifyLfsPushFailure, parseLfsObjectCount } from "./ci-mirror-failure-report.mjs";
import { LFS_PUSH_MAX_ATTEMPTS, LFS_PUSH_RETRY_BUDGET_MS } from "./ci-mirror-retry-policy.mjs";

/** 三态退码（与仓内其余档同口径）。 */
const CODE = { FAIL: 1, OK: 0 };

/**
 * 这一跳挂的那枚一次性 remote 名（文件头第 11 条）。
 *
 * 为什么不用 `origin` / `mirror` 那类「顺手」的名字：平台检出里可能根本没有 remote，
 * 也可能有一个与本格无关的 `origin`（属于本仓，不是镜像仓）。名字专属就不会撞上，
 * 而收尾要拆掉它 —— `pnpm deps:guard` 之外，任何「改了检出状态却没收尾」的东西
 * 都会在下一次跑里变成难认的读数。
 */
export const MIRROR_REMOTE_NAME = "comfy-mirror";

/**
 * LFS 对象推送（现为第一跳）的完整参数表（文件头第 9 / 11 / 12 条）。
 *
 * 与 {@link pushArgs} 同一纪律：`-c core.hooksPath=` 不带本仓钩子（pre-push 那一条
 * 对「在镜像仓写对象」没有管辖权）。**不带 `--all`**：`git lfs push <remote> HEAD` 的语义
 * 是「HEAD 可达且远端还没有的对象」—— 增量由 git-lfs 自己按 LFS API 对账，存量历史
 * 不重复计带宽。`HEAD` 本地可解析（PR 事件上是平台合成的 merge 提交，工作区跑的就是它）。
 *
 * 目标参数是**具名 remote** 而不是 URL（文件头第 11 条）：裸 URL 派生不出 remote 名，
 * git-lfs 因此发不出 batch 请求。`lfs.locksverify=false` 跟着同一条 `-c` 走（第 12 条）。
 *
 * @param {string} remote 已挂好的 remote 名（{@link MIRROR_REMOTE_NAME}）
 * @returns {string[]} git 参数表
 */
export function lfsPushArgs(remote) {
  return ["-c", "core.hooksPath=", "-c", lfsLockVerifyOff(remote), "lfs", "push", remote, "HEAD"];
}

/**
 * 「关掉这一枚 remote 的 LFS 锁校验」的那条 `-c` 配置（文件头第 12 条）。
 *
 * git-lfs 3.x 的键按 remote 名收口：`lfs.<remote>.locksverify`。同一个键它也接受
 * 不带 remote 段的 `lfs.locksverify`，但那是**全局**语义、与我们「只影响这一次调用」
 * 的纪律对不上；带 remote 名的形态才只落在这一枚 remote 上。
 *
 * @param {string} remote remote 名
 * @returns {string} `lfs.<remote>.locksverify=false`
 */
export function lfsLockVerifyOff(remote) {
  return `lfs.${remote}.locksverify=false`;
}

/**
 * LFS 那一跳的**回退**参数表：按对象 OID 清单推（文件头第 9 条之二）。
 *
 * 为什么需要这条：`git lfs push <url> HEAD` 有两处依赖「本地 ref 可枚举」——
 * ① 它默认按 ref 对账「哪些对象该推」；② 参数 `HEAD` 本身要能解析。平台合成的合并提交
 * 形态下这两件都可能不成立（现场 `Error getting local refs.`），而 `--object-id` 走的是
 * 显式清单：清单由 `git lfs ls-files --long` 按 **index** 取（实测：删光 `refs/**` 之后
 * 它照样给出 OID），不经过任何 ref 解析。所以这条回退是「ref 枚举不到」那一形的真出口，
 * 不是话术里的占位。
 *
 * 清单为空 ⇒ 返回 `null`：那时没有可推的对象，回退本身没有对象，交账仍按原失败。
 *
 * 目标同样只能是**具名 remote**（文件头第 11 条）—— 回退换的是「推哪些对象」，
 * 不换「往哪发」；裸 URL 那一形在这一条上也同样发不出 batch 请求。
 *
 * @param {string} remote 已挂好的 remote 名（{@link MIRROR_REMOTE_NAME}）
 * @param {string[]} oids 对象 OID 清单（非空）
 * @returns {string[] | null} git 参数表；清单为空时为 `null`
 */
export function lfsObjectIdPushArgs(remote, oids) {
  if (oids.length === 0) {
    return null;
  }
  return [
    "-c",
    "core.hooksPath=",
    "-c",
    lfsLockVerifyOff(remote),
    "lfs",
    "push",
    "--object-id",
    remote,
    ...oids,
  ];
}

/**
 * 从 `git lfs ls-files --long` 的输出里取对象 OID 清单（文件头第 9 条之二）。
 *
 * 行形态是 `<64 位 hex> <状态符> <路径>`（实测），只认第一列的 64 位十六进制 ——
 * 路径里的空格 / 中文都不影响。重复 OID 去重、保持出现顺序：同一份对象在多个路径下
 * 只该推一次。
 *
 * @param {string} text `git lfs ls-files --long` 的标准输出
 * @returns {string[]} 去重后的 OID 清单（读不到时为空数组）
 */
export function parseLfsObjectIds(text) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const line of String(text ?? "").split("\n")) {
    const m = /^\s*(?<oid>[0-9a-f]{64})\b/.exec(line);
    const oid = m?.groups?.["oid"];
    if (oid === undefined || seen.has(oid)) {
      continue;
    }
    seen.add(oid);
    out.push(oid);
  }
  return out;
}

/**
 * 挂上那一枚一次性 remote（文件头第 11 条）。
 *
 * 先拆后挂：上一跑的异常退出可能留下同名的 remote（平台池的容器一般不跨跑复用，但
 * 「不会留下」是推断，「先拆一次」是判据）。`--force` 的 `add` 不覆盖已存在的同名 remote，
 * 所以这一步不能省。
 *
 * @param {{label: string, log: (line: string) => void, prefix: string, remote: string,
 *   runGit: Function, sanitize: (text: string, secret: string) => string, token: string,
 *   url: string}} ctx
 * @returns {{ok: true, note: string} | {ok: false, note: string}} 挂上了没有 + 一句读数
 */
export function attachMirrorRemote(ctx) {
  const { label, log, prefix, remote, runGit, sanitize, token, url } = ctx;
  runGit(["remote", "remove", remote]);
  const added = runGit(["remote", "add", remote, url]);
  if (added.code === 0) {
    return {
      ok: true,
      note: `LFS 目标改成具名 remote \`${remote}\`（裸 URL 派生不出 remote 名，git-lfs 会发不出 batch 请求）`,
    };
  }
  const text = sanitize(`${added.stdout}\n${added.stderr}`, token).trim();
  log(
    `[${prefix}] ${label}\`git remote add ${remote}\` 失败（exit ${String(added.code)}）：${text || "（没读到原话）"}`,
  );
  return { ok: false, note: `挂不上 remote \`${remote}\` ⇒ 这一跳没有可发的目标` };
}

/**
 * 拆掉那一枚一次性 remote（文件头第 11 条）。
 *
 * **无条件跑**（成功失败都跑）：它写的是检出状态，不收尾就会留给下一段（同一工作区里
 * 后续步骤）一个带凭据的 remote 配置 —— 那是硬规则 17 在意的那一类残留。
 * 拆不掉只记一行，不改退码：这一步不是判据。
 *
 * @param {{log: (line: string) => void, prefix: string, remote: string, runGit: Function}} ctx
 * @returns {void}
 */
export function detachMirrorRemote(ctx) {
  const { log, prefix, remote, runGit } = ctx;
  const removed = runGit(["remote", "remove", remote]);
  if (removed.code !== 0) {
    log(
      `[${prefix}] 收尾：\`git remote remove ${remote}\` 没成功（exit ${String(removed.code)}）—— 这一格不改退码，但那份带凭据的 remote 配置还在检出里，下一段步骤要看一眼`,
    );
  }
}

/**
 * 推 refs 之前那一跳：先把 LFS 对象送过去（文件头第 9 条）。
 *
 * 失败 ⇒ `CODE.FAIL`，由调用方**不派发**：refs 已在而对象不在，GitHub 侧 checkout
 * 开 `lfs: true` 的那几格会拿指针文件跑出一格假红。重试用 LFS 自己的 300s 墙钟预算
 * （`budgetMs` 由本函数按「整档还剩多少」算，主路径与回退共用，理由见文件头）；
 * 首刀不裁超时，仍是 `PUSH_TIMEOUT_MS`。
 *
 * @param {{log: (line: string) => void, prefix: string, runGit: Function,
 *   sleep: (ms: number) => Promise<void>, token: string, url: string,
 *   runGitWithRetry: Function, sanitize: (text: string, secret: string) => string,
 *   maxAttempts?: number | undefined, remote?: string | undefined}} ctx
 *   `maxAttempts` 是尝试上限覆盖：托管机实验的 once 档传 1（ISSUE #3346，三跳各只试一次）；
 *   缺省 {@link LFS_PUSH_MAX_ATTEMPTS}。`remote` 是要挂的那枚 remote 名，缺省
 *   {@link MIRROR_REMOTE_NAME}；挂不上（或拆不掉）只记读数，不改这一跳的判据
 * @returns {Promise<{attempts: number, code: number, elapsedMs: number,
 *   failure: ReturnType<typeof classifyLfsPushFailure> | null, objects: string | null,
 *   retriedByObjectId: boolean}>}
 *   仓内三态退码（这一跳只有 OK / FAIL 两态：前提那一层已由内容推送那一刀挡过）+ 收尾小结要的读数；
 *   `retriedByObjectId` 记「这一跳进过 `--object-id` 回退」（读数，不参与判定）
 */
export async function pushLfsObjects(ctx) {
  const {
    log,
    prefix,
    runGit,
    sleep,
    token,
    url,
    runGitWithRetry,
    sanitize,
    maxAttempts: attemptsCap = LFS_PUSH_MAX_ATTEMPTS,
    remote = MIRROR_REMOTE_NAME,
  } = ctx;
  const startedAt = Date.now();
  /* 第 11 条：目标只是具名 remote。挂不上就如实说「这一跳没有可发的目标」并交账 ——
   * 继续拿裸 URL 推只会把同一句 `missing protocol` 再念一遍（那正是 #5534 的现场）。 */
  const attached = attachMirrorRemote({
    label: "LFS 推送：",
    log,
    prefix,
    remote,
    runGit,
    sanitize,
    token,
    url,
  });
  if (!attached.ok) {
    return {
      attempts: 0,
      code: CODE.FAIL,
      elapsedMs: Date.now() - startedAt,
      /* 这一形没有 git-lfs 原话（连 remote 都没挂上），别塞给 `classifyLfsPushFailure`
       * 让它按「其他」念一句「看上一行 git-lfs 原话」—— 上一行是我们自己的读数，
       * 不是 git-lfs 的话。直接给这一形专属的类别与下一动作。 */
      failure: {
        evidence: attached.note.slice(0, 160),
        kind: "REMOTE_ATTACH",
        label: "LFS 目标 remote 挂不上",
        next: `这一跳得先挂一枚具名 remote（\`git remote add ${remote} <url>\`）才能发出 batch 请求（裸 URL 派生不出 remote 名，见 ci-mirror-lfs-push.mjs 文件头第 11 条）⇒ 上面那一行是 \`git remote add\` 的原话，按它查（检出是不是只读 / \`.git\` 是不是不存在 / 同名 remote 拆不掉）`,
        short: "查 `git remote add` 那一行的原话（重试无用）",
      },
      objects: null,
      retriedByObjectId: false,
    };
  }
  log(`[${prefix}] ${attached.note}`);
  try {
    return await runLfsPushAttempts({
      attemptsCap,
      log,
      prefix,
      remote,
      runGit,
      runGitWithRetry,
      sanitize,
      sleep,
      startedAt,
      token,
    });
  } finally {
    /* 收尾必跑（第 11 条）：成功失败都拆，别把带凭据的 remote 配置留给同一工作区的下一段。 */
    detachMirrorRemote({ log, prefix, remote, runGit });
  }
}

/**
 * `pushLfsObjects` 的主体：主路径 + 可能的 `--object-id` 回退（拆成一个函数只为一件事 ——
 * remote 的挂与拆要成对，而主体里有多条提前 `return`；`try/finally` 才保证拆得掉）。
 *
 * @param {{attemptsCap: number, log: (line: string) => void, prefix: string, remote: string,
 *   runGit: Function, runGitWithRetry: Function, sanitize: (text: string, secret: string) => string,
 *   sleep: (ms: number) => Promise<void>, startedAt: number, token: string}} ctx
 * @returns {Promise<{attempts: number, code: number, elapsedMs: number,
 *   failure: ReturnType<typeof classifyLfsPushFailure> | null, objects: string | null,
 *   retriedByObjectId: boolean}>}
 */
async function runLfsPushAttempts(ctx) {
  const {
    attemptsCap,
    log,
    prefix,
    remote,
    runGit,
    runGitWithRetry,
    sanitize,
    sleep,
    startedAt,
    token,
  } = ctx;
  /** 整档（主路径 + 可能的 --object-id 回退）还剩下多少预算：两跳共用一份，不各领一份。 */
  const budgetLeft = () => Math.max(0, LFS_PUSH_RETRY_BUDGET_MS - (Date.now() - startedAt));
  const lfs = await runGitWithRetry(lfsPushArgs(remote), {
    budgetMs: budgetLeft(),
    label: "LFS 推送",
    log,
    maxAttempts: attemptsCap,
    prefix,
    runGit,
    sleep,
  });
  const elapsedMs = Date.now() - startedAt;
  let attempts = lfs.attempts;
  let text = sanitize(`${lfs.stdout}\n${lfs.stderr}`, token);
  let objects = parseLfsObjectCount(text);
  /** 回退那一跳的读数（进了回退就非 null；收尾小结与话术按它说）。 */
  let retriedByObjectId = false;
  if (lfs.code !== 0 && classifyLfsPushFailure(text).kind === "LOCAL_REFS") {
    /* `HEAD` / ref 枚举不到 ⇒ 换按对象 OID 推（文件头第 9 条之二）。清单由
     * `git lfs ls-files --long` 按 index 取，不经过 ref 解析 —— 这正是那一形缺的东西。
     * 清单为空说明本地压根没有 LFS 对象，回退没有对象，按原失败交账。 */
    /* `-c core.quotePath=false`：`--long` 的第三列是路径，转义过的路径读不出原样
     * （ISSUE #2272）；这里只取第一列 OID，但守卫与全仓「读 git 路径的调用」同口径。 */
    const listed = runGit([
      "-c",
      "core.quotePath=false",
      "-c",
      "core.hooksPath=",
      "lfs",
      "ls-files",
      "--long",
    ]);
    const oids = listed.code === 0 ? parseLfsObjectIds(sanitize(listed.stdout, token)) : [];
    const fallbackArgs = lfsObjectIdPushArgs(remote, oids);
    if (fallbackArgs === null) {
      log(
        `[${prefix}] LFS 推送：本地 ref 枚举不到，且 \`git lfs ls-files --long\` 也读不到对象 OID（exit ${String(listed.code)}）⇒ 回退没有对象，按原失败交账`,
      );
    } else {
      log(
        `[${prefix}] LFS 推送：ref 枚举不到（\`Error getting local refs.\`）⇒ 回退改按对象 OID 推（清单 ${String(oids.length)} 个，取自 \`git lfs ls-files --long\`，不经 ref 解析）`,
      );
      const fb = await runGitWithRetry(fallbackArgs, {
        budgetMs: budgetLeft(),
        label: "LFS 回退推送（--object-id）",
        log,
        maxAttempts: attemptsCap,
        prefix,
        runGit,
        sleep,
      });
      attempts += fb.attempts;
      retriedByObjectId = true;
      text = sanitize(`${fb.stdout}\n${fb.stderr}`, token);
      objects = parseLfsObjectCount(text);
      if (fb.code === 0) {
        log(
          `[${prefix}] LFS 推送：通（回退路径 --object-id，${String(oids.length)} 个对象；原路径的 ref 枚举失败不构成结论）`,
        );
        return {
          attempts,
          code: CODE.OK,
          elapsedMs: Date.now() - startedAt,
          failure: null,
          objects,
          retriedByObjectId,
        };
      }
    }
  }
  if (lfs.code !== 0 || retriedByObjectId) {
    const failure = classifyLfsPushFailure(text);
    log(
      `[${prefix}] LFS 推送失败（exit ${String(lfs.code)}，重试 ${String(attempts - 1)} 次${retriedByObjectId ? "，含 --object-id 回退" : ""}）：类别=${failure.label}；最终错因=${failure.evidence || "（原文没读到）"}；${failure.next}`,
    );
    for (const line of text.split("\n")) {
      if (line.trim()) {
        log(`[${prefix}]   原文：${line}`);
      }
    }
    log(
      `[${prefix}] 结论：exit 1 —— LFS 对象没送过去 ⇒ refs 不推、不派发（先让这一跳通过；GitHub 的 pre-receive 会拒掉引用缺失 LFS 对象的推送）`,
    );
    return {
      attempts,
      code: CODE.FAIL,
      elapsedMs: Date.now() - startedAt,
      failure,
      objects,
      retriedByObjectId,
    };
  }
  log(
    `[${prefix}] LFS 推送：通（增量：只推该 ref 可达且远端还没有的对象，已在场的由 git-lfs 自己跳过）`,
  );
  return { attempts, code: CODE.OK, elapsedMs, failure: null, objects, retriedByObjectId };
}
