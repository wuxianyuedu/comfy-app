/** @typedef {(cmd: string, args: string[]) => import("./ship-exec.mjs").ExecResult} CloseRun */

/**
 * **认领形态**的号：带括号包裹的 `(相关记录)` / `（相关记录)`（相关记录收窄成带括号；
 * 宽度上全角 / 半角**都认** —— 相关记录：本仓 squash 标题的单号惯例是全角
 * `（相关记录）`，锚只认半角时 `--close-issue` 的两条通道对本仓自己的标题形态
 * 永远「查不到落地」。放宽的只有括号宽度，保守语义一字未动：裸写的 `相关记录`
 * 仍然是「人话引用」不参与关单，查不到照样退 2。
 *
 * 为什么要与 `issueNumbersFromText` 分开：那条是「这行文字里出现过哪些号」，
 * 而**关单需要的是「这一轮做完并认领了哪张单」**。本仓的认领形态就是提交信息末尾的
 * `(#issue)`（`git log --oneline` 上 `… (相关记录)` 全是这个形状，`ship` 取标题用的
 * branch-first 那笔也这么写），正文里裸写的 `相关记录` 是人话引用 —— 两者喂给同一条正则，
 * 实测结果就是 相关 PR 那一次：标题 `test(gates): 相关记录那格改判… (相关记录)`
 * 让 `相关记录` 也被关掉（它早在 10-04 就 closed，那次是 no-op；换成一张在世的单就是
 * 静默关掉别人的单子，而 `update-issue` 的包装退出码照旧 0）。
 *
 * ⚠️ 同一条约束仍然成立：**只喂标题本体**，不许喂拼完 PR 号的那一整行（见上面那段与
 * `pullTitleBody`）—— 收窄成带括号并没有消除「`(相关记录)` 其实是 PR 号」这一格，
 * 消除它靠的是剥回本体这一步（平台拼的尾数恒为半角，剥尾数那一条保持半角锚）。
 *
 * @param {string} text 标题本体
 * @returns {number[]}
 */
export function claimNumbersFromTitle(text) {
  /** @type {number[]} */
  const out = [];
  /* 认领形态（相关记录扩）：括号内**空格分隔的多个 `#号`**也算 —— 本仓允许在
   * 一条 PR 标题里点名多张单（`…（相关记录相关记录）`），只认单号形态会让自动关单对
   * 多号标题静默跳过。仍然**必须带 `#`**：括号里的裸数字（`(相关记录)` 那种被平台
   * 拼上来的 PR 号、正文引用）不算认领 —— 收窄语义一字未动，放宽的只是
   * 「一个括号里的号数」与分隔符（空格 / 全半角逗号顿号都认）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const m of String(text ?? "").matchAll(/[(（]\s*(?<claim>[#\s\d，,]+)[)）]/g)) {
    for (const n of String(m.groups?.["claim"] ?? "").matchAll(/#\s?(?<issue>\d{2,})/g)) {
      out.push(Number(n.groups?.["issue"]));
    }
  }
  return [...new Set(out)];
}

/**
 * 剥掉平台在 squash 那一行**末尾追加的 PR 号**，回到「标题本体」。
 *
 * 为什么必须有这一格：见 `issueNumbersFromText` 那段——PR 号与 issue 号共用一套编号空间，
 * 而对 squash 那一整行提号会把 PR 自己的号读成一张单子。`ship` 反查落地证明时读的是平台
 * 列表里的标题，那些标题已经被拼过尾数，所以先剥回本体再提号。
 *
 * `prNumber` 只认纯数字（拿到的就是 `Number(item.number)`）：不是数字就原样返回，
 * 不把它拼进正则 —— 拼进去会把「剥尾数」变成「按别人的输入构造一次正则」。
 *
 * @param {string} title 平台给的标题（可能已被拼上 PR 号）
 * @param {number | string} prNumber 那条 PR 自己的号
 * @returns {string} 标题本体
 */
export function pullTitleBody(title, prNumber) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const t = String(title ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const n = String(prNumber ?? "");
  if (!/^\d+$/.test(n)) {
    return t;
  }
  return t.replace(new RegExp(`\\s*\\(#${n}\\)\\s*$`), "");
}

/**
 * 记录一条 `is_merged` 缺键的 closed PR 标题里点名的目标单子（读数缺，不是「没证明」）。
 *
 * @param {string} body PR 标题本体
 * @param {number} prNumber PR 号
 * @param {Set<number>} want 目标单号集合
 * @param {Map<number, {prNumber: number}>} unknown 缺键记录
 */
export function collectUnknownClaims(body, prNumber, want, unknown) {
  for (const n of claimNumbersFromTitle(body)) {
    if (want.has(n) && !unknown.has(n)) {
      unknown.set(n, { prNumber });
    }
  }
}

/**
 * 记录一条已合并 PR 标题里点名的目标单子作为落地证明。
 *
 * @param {string} body PR 标题本体
 * @param {number} prNumber PR 号
 * @param {Set<number>} want 目标单号集合
 * @param {Map<number, {prNumber: number, title: string}>} proofs 落地证明
 */
export function collectMergedProofs(body, prNumber, want, proofs) {
  for (const n of claimNumbersFromTitle(body)) {
    if (want.has(n) && !proofs.has(n)) {
      proofs.set(n, { prNumber, title: body });
    }
  }
}

/**
 * 扫一条 closed PR；返回是否应计入 scanned（`is_merged === true`）。
 *
 * @param {Record<string, unknown> | null | undefined} item closed 列表里的一条
 * @param {Set<number>} want 目标单号集合
 * @param {Map<number, {prNumber: number}>} unknown 缺键记录
 * @param {Map<number, {prNumber: number, title: string}>} proofs 落地证明
 * @returns {boolean} 是否已合并（计入 scanned）
 */
export function scanClosedPull(item, want, unknown, proofs) {
  if (item === null || item === undefined) {
    return false;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  if (item?.["is_merged"] !== true) {
    /* 标题点名了目标单子而 `is_merged` 缺键 ⇒ 证明读数缺，不是「没证明」。
     * 缺键不按 false 处理：记下来，由关单那一格按读数缺失念并给独立退码。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (typeof item?.["is_merged"] !== "boolean") {
      const prNumber = Number(item["number"] ?? 0);
      const itemBody = pullTitleBody(String(item["title"] ?? ""), prNumber);
      collectUnknownClaims(itemBody, prNumber, want, unknown);
    }
    return false;
  }
  const number = Number(item["number"] ?? 0);
  const body = pullTitleBody(String(item["title"] ?? ""), number);
  collectMergedProofs(body, number, want, proofs);
  return true;
}
