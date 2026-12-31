/**
 * 一次同步子进程的**收场**：三种，不是两种。
 *
 * 为什么必须有这一层：`spawnSync` 在墙钟预算处砍掉子进程时
 * `status` 是 **null**，而调用方普遍写着 `res.status ?? 1` —— 于是「**测量没发生**」
 * 与「测量结果是红的」在退出码上逐字同形。两种收场的下一动作完全相反：前者去查
 * 预算 / 这台机器上还有谁在跑，后者去修用例。实测现场：全量档（10 分钟量级）
 * 撞上 `runPnpmSync` 的缺省 600_000，harness 打「退出码 信号 / 不记账」，
 * 而看的人只能去猜那是红的哪一种。
 *
 * 判据取**进程自己给的证据**，不取退出码的形状：
 *   · `error` 在 —— 命令压根没起来，或被预算砍（超时时 `error.code` 是 `ETIMEDOUT`）；
 *   · `error` 不在而 `status === null` —— 被信号打死（`signal` 会带着 `SIGTERM` 那一族）。
 *
 * 这一层**不替代**各自的判决（判据照样由调用方自己的退出码 / 指纹定），它只回答
 * 「这一遍到底有没有量到」—— 那是两份调用方都不该各写一遍的判据（§12.12）。
 *
 * @param {{status: number | null, error?: unknown, signal?: NodeJS.Signals | null}} res
 * @returns {"ran" | "aborted"} `aborted` = 没量到（跑不起来 / 被预算或信号砍掉）
 */
export function classifyOutcome(res) {
  if (res.error) {
    return "aborted";
  }
  if (res.status === null) {
    return "aborted";
  }
  /* 有信号、又拿到了退出码：`spawnSync` 只在被信号打死时给 `signal`，那种情况下
   * `status` 本来就是 null（上一条已经收了）。这里不再按 `signal` 二次判 ——
   * 多一条永远走不到的判据就是一条会静默失效的账。 */
  return "ran";
}

/**
 * 「被预算砍」与「跑完了但非零」要长得不一样 —— 一段给调用方直接打的话术。
 *
 * aborted 一族有**三种成因**，下一动作完全不同，共用一句就会把人引去查错的地方
 * （现场：GA hosted runner 上子进程在收尾段被信号打死，读到的却是
 * 「预算砍」—— 而那一跑只活了 3m07s，30 分钟预算从未到）：真预算砍会带
 * `error=ETIMEDOUT`（spawnSync 超时的形状），信号杀是 `error` 不在而 `signal` 在
 * —— 源头上分得开，话术跟着分三态。与 `e2e-run-playwright.mjs` 的 `runChild()`
 * 「退出码 / 被信号打死 / 起不来」三条出口同一条拆法（§13.6.4 第十五处）。
 *
 * 不带 `signal` / `errorCode` 调用时保持预算话术（兼容没带读数的调用方）。
 *
 * @param {{label: string, timeoutMs: number, signal?: string | null,
 *           errorCode?: string | null}} args `label` 是这一档的名字（如「全量单测 + 覆盖率」）
 * @returns {string}
 */
export function abortedAdvice({ label, timeoutMs, signal = null, errorCode = null }) {
  /* 三态共用的首尾两条：测量没发生（账不记），也不许按「判据红」去隔离重跑。
   * 各态自己的那条弹点按既有 lit+lit 形态收成常量，return 用单一模板串插值
   * —— `+` 拼标识符会撞 prefer-template 的已清零棘轮。 */
  const head = "        · 它不该被记进任何一份新鲜度账（账记的是「上一次真跑绿」）；\n";
  const tail = "        · **不要**按「判据红」去隔离重跑单份文件，那回答的是另一个问题。\n";
  const oomBullet =
    "        · 预算没到（真被预算砍会带 error=ETIMEDOUT，不是这个形状）—— 最大嫌疑是内存耗尽\n" +
    "          （OOM killer）或被外部杀树：先取内核证据（dmesg 的 OOM 行 / 内存读数）定性，再复跑整档；\n";
  const notStartedBullet =
    "        · **要修的不是用例** —— 查可执行文件落点与参数形态（`pnpm check:toolchain` / §2.1.1）；\n";
  const budgetBullet = "        · **要修的不是用例** —— 先看这台机器上还有谁在跑，让开再跑一次；\n";
  const prefix = `${label}的子进程`;
  if (signal && !errorCode) {
    /* 外击那一态：OOM killer / 外部杀树。下一动作是「先定性再复跑」，不是「让开」
     * —— hosted runner 上没有「别人」，共享节点语境的那句话在这里会指错方向。 */
    return `${prefix}**被信号打死**（${signal}）—— 这是**测量没发生**，不是判据红：\n${head}${oomBullet}${tail}`;
  }
  if (errorCode && errorCode !== "ETIMEDOUT") {
    return `${prefix}**压根没起来**（error=${errorCode}）—— 这是**测量没发生**，不是判据红：\n${head}${notStartedBullet}${tail}`;
  }
  /* ETIMEDOUT（真预算砍），或调用方没带读数 ⇒ 预算话术（缺省保持旧形状）。 */
  return `${prefix}**在墙钟预算处被砍**（${Math.round(timeoutMs / 60_000)} 分钟）—— 这是**测量没发生**，不是判据红：\n${head}${budgetBullet}${tail}`;
}
