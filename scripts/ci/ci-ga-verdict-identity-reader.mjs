#!/usr/bin/env node
/**
 * `ci-ga-verdict-identity-reader.mjs` —— 回读格「回调自报身份」那条证据的**读取与缓存**
 * （ISSUE #6506 从 `ci-ga-verdict-readout.mjs` 搬出来）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-verdict.mjs` / `ci-ga-verdict-rerun.mjs` 拆开时同一个理由：回读格本体
 * 顶在 `max-lines` 的余量上，而这一段是**缓存策略**（什么才落、哪一档不落）—— 每多一种
 * 「这一读没认出来」的成因，长的都是这里，轮询链一个字都不用动。
 *
 * ## 判据一个字都不在这里
 *
 * 认法是 `ci-ga-verdict-owner.mjs` 的 `identityReadingOfCallbackLog()`；本模块只决定
 * 「这一份要不要缓存」与「念哪一行」。认不出仍是 `2`（fail-closed 拦合）。
 *
 * @module scripts/ci/ci-ga-verdict-identity-reader — 「自报身份」这条证据的读取与缓存
 */
import {
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_INPUT,
  identityReadingOfCallbackLog,
  isVerdictStageOf,
} from "./ci-ga-verdict-owner.mjs";
import { identityLine, shapeOf } from "./ci-ga-verdict-identity-hints.mjs";
/* PR 档判据（与 evidence / 归属链同一出处）：PR 事件注入令牌结构性无构建历史读权，
 * get-build-status / get-build-stage / get-build-logs 三族全 403 —— 本模块整条跳过。 */
import { prTokenLacksHistoryScope } from "./ci-token-scopes.mjs";

/**
 * 造一枚「按构建号读回调自报身份」的读取器（带缓存）。
 *
 * 缓存只缓存**认出来了的那一份**（ISSUE #6493）：每 10s 一眼时不该每眼都去读同一格
 * 日志 —— 而且这一读是**两次**平台调用（认格 id + 读日志）。但「没认出来」不能跟着
 * 缓存到底：那一读可能发生在回调 build **还没跑到结论判定**的时候，那时 `stage-0`
 * 在平台上只有骨架（PR #6487 现场：读的那一眼已等 6m，回调还在排队；等它跑完，同一
 * 格有 89 行、第 86 行就是 `callback self sha=… pr=…`）。缓存一个「当时为空」的读数
 * 等于把这一跑唯一一条走得通的归属证据永久判死。
 *
 * 「骨架」还有第二种成因（ISSUE #6500）：判定格**还没跑到**的那一眼也回骨架，而它下一眼
 * 就会变成能读的那一份 —— 那一形同样不落缓存。两者靠平台答回来的格名分开
 * （`isVerdictStageOf`：格名就是 `GA 结论判定` ⇒ 这是「还没跑到」，不是「已过清理期」）。
 *
 * @param {{run: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null,
 *   repo: string, json: boolean, log: (line: string) => void,
 *   version: (exec: any) => string, env: Record<string, string | undefined>}} io 平台执行者、
 *   仓库 slug、`--json` 档、日志出口、版本读数（只探一次、由本模块持有）、环境变量
 *   （PR 档判定 `prTokenLacksHistoryScope` 的取数面）
 * @returns {(sn: string) => {identity: {pr: string, sha: string}, mark: string, text: string,
 *   pending: boolean}} 按构建号读那一份（认不出时两枚空串 + 那一路走到了哪一步）；
 *   `pending` 是**这一读是不是骨架**的原始读数（ISSUE #6510：收工口靠它决定
 *   「落终态之后要不要再读一眼」，不按 `mark` 反推 —— 认不出时 `(no-content)` 之外
 *   还有 `(denied)` / `(broken)`，下一动作完全不同）
 */
export function makeIdentityReader(io) {
  /** 构建号 → 认出来了的那一份读数（缓存规则见上）。 */
  const cache = new Map();
  /** 这一跳的 `cnb` 版本（ISSUE #6494）：只探一次，`null` = 还没问过。 */
  let /** @type {string | null} */ version = null;
  /**
   * 已经念过的「自报身份」读数形态（ISSUE #6636）：键是 `sn|mark|shape`，不是只按 sn ——
   * 形态变了（骨架 → 认出身份、`no-content` → `no-line`）要能再说一次，读者靠那次转折
   * 知道这条路走到了哪一步。同形态每 10s 重念一遍就是刷屏（现场 3 分钟刷十几到三十行）。
   * **只管说不管读**：上面的缓存规则一字未动，下一眼照样重读（#6490 / #6500 的结论）。
   */
  const said = new Set();

  /**
   * 「回调自报身份」这条证据：给了什么身份、以及这条路上走到了哪一步。
   *
   * @param {string} sn 回调 build 的构建号
   * @returns {{identity: {pr: string, sha: string}, mark: string, text: string,
   *   pending: boolean}} 身份 + 缺席形态 + 那一格**实际读到的日志正文**（ISSUE #6487：
   *   认不出时靠它分「真没有那一行」与「有、只是判据没认下」；只喂话术）+ 这一读是不是骨架
   */
  return (sn) => {
    /* PR 档 ⇒ 自报身份那条路整条跳过：认格（get-build-status）→ 读日志（get-build-stage）
     * → 终态后补读三族全要构建历史读权、结构性 403，每跑注定空手 —— 一跳不发、一行
     * 不打、补读窗不占。身份由绑定注解通道供给（ga-build / ga-pr 不经该读权，实测走得
     * 通）；非 PR 档照旧。 */
    if (prTokenLacksHistoryScope(io.env)) {
      return { identity: { pr: "", sha: "" }, mark: IDENTITY_NO_INPUT, text: "", pending: false };
    }
    const cached = cache.get(sn);
    /* 什么才落缓存，一条判据两半：**认出来了的**才认缓存（ISSUE #6493），而**骨架**
     * `(no-content)` 不落（ISSUE #6490 第三处）—— 它只是「那一笔还在跑 / 日志还没落全」
     * 的暂时形态，下一眼同一格就会变成能读的那一份；缓存一个「当时为空」的读数等于把
     * 这一跑唯一一条走得通的归属证据永久判死。
     *
     * 更前的成因（ISSUE #6493 现场）：没认出来的那一份可能只是「那一刻平台上还没有」，
     * 轮询下一眼要重新问一次 —— 认不出仍是 `2`，这里改的只是「要不要再读一眼」。 */
    if (
      cached === undefined ||
      cached.identity.pr === "" ||
      cached.identity.sha === "" ||
      cached.mark === IDENTITY_NO_CONTENT
    ) {
      /* `shape` 是那一跳的读数（哪一格 / 读没读到 / 几行 / 自报行命中没命中），只念、
       * 不判（ISSUE #6479 / #6494）。 */
      let shape = "";
      /* 这一眼读到的那一格**是不是「还没跑到」的判定格**（ISSUE #6500）：回调 build 一启动
       * 判定格就挂在排行榜上（`duration=0`、无正文），而平台答回来的格名正是
       * `GA 结论判定`。那一形要的是**再等一眼**，不是「换通路」—— 而它此前一落缓存就把
       * 整跑唯一的归属证据判死了（PR #6499 · `cnb-u38-1k9hepfvb` 现场：读到骨架的那一眼
       * 之后回调才写完 89 行，回读格却一直念着缓存里那份 `(no-content)`）。 */
      /* 这一眼读的那一格是不是「判定格还没跑到」（`undefined` = 平台没答格名 ⇒ 不知道，
       * 与「答了但不是判定格」分开 —— 落在「可以落缓存」那一侧，与旧行为一致）。 */
      /** @type {boolean | undefined} */
      let pendingVerdictStage;
      /** 这一读是不是骨架（ISSUE #6510，取自 `probe` 原始读数）：收工口要靠它决定
       * 「落终态之后要不要再读一眼」—— 骨架的两种成因都算。 */
      let pending = false;
      /** 那一格应答里**实际有哪些顶层键**（ISSUE #6506 现场复核：`(no-content)` 的两种
       * 成因 —— 平台只回骨架 vs `data` 压根没有 —— 旧读数念成同一句，下一步完全不同）。 */
      let responseShape = "";
      /** @type {{identity: {pr: string, sha: string}, mark: string, text: string,
       *   pending?: boolean}} 认身份那一读的结论（`pending` 在返回前按原始读数补上）。 */
      const reading =
        io.run === null
          ? { identity: { pr: "", sha: "" }, mark: IDENTITY_NO_INPUT, text: "" }
          : identityReadingOfCallbackLog(io.run, io.repo, sn, {
              /* 「读的是哪一格」按**平台答回来的格 id** 念（ISSUE #6488）：旧读数念的是
               * 「第一格 / 第二格」，而现场（PR #6484 · `cnb-p79-1k9gb2o1o`）那一格回的
               * 是 `prepare` 的日志、真正的判定格叫别的名字 —— 话术自己都说不出这一点，
               * 读的人只能去猜「第一格是哪个」。 */
              /* 「格名 / 几行 / 自报行命中没命中」合成**同一行**读数（ISSUE #6494）：
               * 拆两行念时读者得先自己对齐才知道它们打不打架（现场：一行说「没读到
               * content」、另一行说「里面没有那一行」，而同一次读其实回得来 89 行）。 */
              probe: (one) => {
                /* 两个出口都只读 `one`（`out.probe` 的契约对象）：形状与判据住在一起
                 * （ISSUE #6499 —— 形状漂开时这两条读数会一起静默失效）。 */
                shape = shapeOf(one);
                responseShape = one.shape ?? "";
                pendingVerdictStage = one.ok !== true && isVerdictStageOf(one);
                pending = one.ok !== true;
              },
            });
      /* 判据与上面 `if` 的入口同一份（认出来才落；骨架不落 —— ISSUE #6493 / #6490）。
       * 「骨架」有两种成因，只有**已过清理期**那一种该落缓存：判定格还没跑到的那一眼
       * （`pendingVerdictStage`，它只在「读到骨架」时才为真）下一眼就会变成能读的那一份
       * （ISSUE #6500）—— 所以它与「骨架不落」是同一件事，不必再判一次 mark。 */
      if (reading.identity.pr !== "" && reading.identity.sha !== "" && !pendingVerdictStage) {
        cache.set(sn, reading);
      }
      /* 骨架那一枚随读数交出去（ISSUE #6510）：它不参与缓存判据（上面的 `if` 已经按
       * `pendingVerdictStage` 分过），只是让收工口看得见「这一格这一刻只有骨架」。 */
      reading.pending = pending;
      /* 缓存里存的是**认出来了的那一份**，`pending` 对它恒假（认出身份必然读到正文）；
       * 补上这一枚是为了契约形状只有一份，读者不必分「缓存命中缺不缺字段」。 */
      if (cache.has(sn)) {
        cache.get(sn).pending = false;
      }
      /* 读数、不是判据（#6479）：这条路是 403 下唯一走得通的归属证据。认不出时按 mark 分开
       * 念（#6490）—— `(no-content)` 是「没读到正文」，不是「里面没有那一行」；
       * `(no-line)` 而正文在手时由 `identityLine` 转述那一行（ISSUE #6487）。 */
      /* 同形态只念一次（ISSUE #6636；去重键含 `mark` 与 `shape`，所以形态一变还会再说）：
       * 读照样每眼读，只是不再把同一句话重复三十遍。并进下面那个 `if` 是为了不把块深
       * 顶到 `max-depth` 上限之外（本仓 4 层）。 */
      const saidKey = `${sn}|${reading.mark}|${shape}`;
      if (!io.json && !said.has(saidKey)) {
        const { identity, mark } = reading;
        said.add(saidKey);
        io.log(`[ga-readout] 自报身份：build ${sn} ⇒ ${identityLine(identity, mark, shape)}`);
        /* 「读到了骨架」那一档补一行**执行者读数**（ISSUE #6494 / #6493）：同一份日志线上
         * 读不到、本机读得到时，两边已知的唯一差别是容器里那份 `cnb` CLI 的版本
         * （镜像装的是构建时的 latest）。这条只念**这一跳实际跑的那一版**，不改判决。 */
        if (mark === IDENTITY_NO_CONTENT) {
          /* 版本只探**一次**并缓存（多探一次就是多起一个子进程：这一格是 10s 一眼的
           * 轮询，探针跟着每眼跑会白耗预算）—— 所以它藏在这个工厂的闭包里，不交给调用方。 */
          if (version === null) {
            version = io.run === null ? "(这一跑没有执行者)" : io.version(io.run) || "(读不到版本)";
          }
          /* 骨架档的两枚诊断合成一行（读数、不是判据）：执行者版本区分「容器里那份 cnb
           * 与本机不同」；应答键区分「平台答了只是没正文」与「读错了格 / 形状变了」。 */
          io.log(
            `[ga-readout]   骨架诊断：执行者：cnb ${version} · 应答顶层键：${responseShape}` +
              "（data 在 ⇒ 平台答了，只是这一笔还没正文）",
          );
        }
      }
      /* 返回面把 `pending` 收成必填（缓存里那份也补过同一枚）：读者不必分「缓存命中
       * 缺不缺字段」。 */
      return { ...reading, pending };
    }
    /* 缓存命中 ⇒ 交回那一份；一次都没读过 ⇒ 与「没问过」同形（`text` 是契约必填那枚，
     * ISSUE #6487：缺了它调用方分不开「有正文但没那一行」与「压根没读到」）。 */
    return (
      cached ?? { identity: { pr: "", sha: "" }, mark: IDENTITY_NO_INPUT, pending: false, text: "" }
    );
  };
}
