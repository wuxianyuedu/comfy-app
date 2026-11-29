/** QA 结果的公共类型（叶子模块，谁都不依赖）。
 *
 *  下沉到这里是为了断环：`qa-rules` 消费 `geometry-qa` 的检测结果，
 *  `geometry-qa` 又要用 `QaIssue` 的形状 —— 类型放哪一边都会形成双向依赖。
 *  按 §12.7 的断环做法，把「谁都不依赖」的类型抽成叶子。 */

/** 一条 QA 失败：带可下钻的字段路径与用户可读原因。 */
export type QaIssue = {
  message: string;
  path: string;
};

/** 一份 QA 报告。 */
export type QaReport = {
  issues: Array<QaIssue>;
  ok: boolean;
};
