/**
 * `ci-ga-verdict-hint-logs.mjs` ——「判红了，日志去哪取」那一条人读提示。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-attribution.mjs` / `ci-ga-verdict-hints.mjs` 同一个理由：这是
 * **声明层**（一句话术），而 `ci-ga-verdict-readout.mjs` 是机制层（轮询、归属、折三态）。
 * 混在一份里时声明层会把机制层推过全规则档的 `max-lines` 400 行口径 —— #6487 现场
 * 就是这一步：主文件涨到 403 行，GA `typecheck-db-format` 那一格跑 `pnpm run lint`
 * 当场红（ISSUE #6491）。
 *
 * ## 判据一个字都不在这里
 *
 * 它只是把「本格只有结论、没有失败 job 正文」这件事说清，并给出取日志的入口。改它
 * 不会改任何退码：判红仍是 1、没判过仍是 2。
 *
 * @module scripts/ci/ci-ga-verdict-hint-logs — 判红时那条「日志怎么取」的人读提示
 */

/**
 * 判红那一眼补的人读提示：本格只读 GA 结论，失败 job 的日志正文怎么取。
 *
 * 日志正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像），本地取回入口是
 * `pnpm ship --gh-logs pr:<号> --brief`（站内读、无需出站 github.com、只列失败点）。提示只在**明确判红**
 * 时打（绿 / 没判过都不打），且只读：不改三态、不改退码、不发网络请求。命令形状与
 * `ci-ga-logs-relay.mjs` 评论/描述里那条同源，由用例逐字对账，别两处各写一份形状。
 *
 * @param {string} pr PR 号（IID；前提齐全时必是数字串）
 * @returns {string[]} 逐行日志（每行自带 `[ga-readout]` 前缀）
 */
export function errorLogsHint(pr) {
  return [
    "[ga-readout] 判红了：本格只站内回读 GA 送回的结论（commit-statuses），这里没有失败 job 的日志正文。",
    `[ga-readout] 错误日志怎么取：\`pnpm ship --gh-logs pr:${pr} --brief\`（轻量直取，只列失败文件/行号/错误行；CNB 站内读、无需出站 github.com，也不需要 GitHub 令牌）。`,
    "[ga-readout] 同一份附件链也挂在本 PR 的评论与描述里，可直接点开；CNB 侧缺席会如实念一行并退回 GitHub 链路。",
  ];
}
