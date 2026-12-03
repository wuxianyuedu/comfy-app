/**
 * 历史列表 / 详情**读取失败**的派生（ISSUE #5697）：纯函数，无 React、无 IO。
 *
 * 为什么单独成一处（而不是写在 `use-history-list` 里）：那一支 hook 本来就够长了，
 * 再往里塞失败态的推导会把「函数长度硬闸（>400 行）」顶穿（#5649 那一轮 CI 就是这么
 * 红的一次）。按职责切出去，hook 只留接线。
 *
 * 这一层要回答的是三件事：
 *   · **失败 ≠ 没有记录**：此前失败与空记录落进同一分支（`filteredCount === 0` ⇒
 *     「暂无任务记录」），用户分不清「没生成过」与「没读到」；
 *   · **失败 ≠ 不存在**：详情此前两者共用一句「未找到任务。」—— 请求失败也被说成
 *     「这条任务没了」，用户以为记录被删了；
 *   · **失败是不是「服务不可达」**：那一档的出口要指向「去 ComfyUI 页」（启动与运行
 *     状态都在那里），而不是让用户反复点重试。判据走 `~/lib/error-message` 的
 *     `isNetworkError`，与那里的网络层翻译共用一份词表。
 */
import { errorCode, errorMessage, isNetworkError } from "~/lib/error-message";

/** 两个查询的失败态派生结果。 */
export type HistoryErrorState = {
  /** 详情读取失败的文案（null = 没失败）。 */
  detailError: string | null;
  /** 详情**确实不存在**（服务端 NOT_FOUND）—— 与「读取失败」分开。 */
  detailMissing: boolean;
  /** 列表读取失败的文案（null = 没失败）。 */
  listError: string | null;
  /** 这次失败是**服务不可达**（本地服务退出 / 连接被拒）。 */
  listUnreachable: boolean;
};

/**
 * 由两个查询的成败事实派生失败态。
 *
 * 入参是**原始事实**（查询失败没失败、错误对象、是否已读到过数据），出参是视图直接
 * 用的四个字段 —— 派生逻辑与 React 无关，可以单测。
 */
export function deriveHistoryErrorState(input: {
  /** 详情查询的错误对象（没失败时为 null / undefined）。 */
  detailError: unknown;
  /** 详情查询失败了吗。 */
  detailFailed: boolean;
  /** 列表查询的错误对象（没失败时为 null / undefined）。 */
  listError: unknown;
  /** 列表查询失败了吗。 */
  listFailed: boolean;
}): HistoryErrorState {
  return {
    detailError: input.detailFailed ? errorMessage(input.detailError, "读取任务详情失败") : null,
    detailMissing: input.detailFailed && errorCode(input.detailError) === "NOT_FOUND",
    listError: input.listFailed ? errorMessage(input.listError, "读取任务记录失败") : null,
    listUnreachable: input.listFailed ? isNetworkError(input.listError) : false,
  };
}
