/**
 * 镜头级生产看板数据层（ISSUE #5513 / G-BOARD / #5486）：状态汇总与筛选纯函数。
 *
 *   ① `boardStageCounts`：按状态档汇总镜头数（8 档固定列，便于 Kanban / 甘特共用）；
 *   ② `boardFilterShots`：按 stage / owner / 阻塞 / 返修筛选看板镜头。
 *
 * 纯函数口径：只吃既有 Task / Shot 的只读快照，吐计数与筛选结果；看板视图与批量操作留后续切片，
 * 只读数据按 §17 走既有 controller。
 */
/** 看板 8 个状态档：剧本 / 设定 / 分镜 / 生图 / 生视频 / 配音 / 合成 / 审片。 */
export const BOARD_STAGES = [
  "script",
  "setup",
  "storyboard",
  "image",
  "video",
  "voice",
  "compose",
  "review",
] as const;

export type BoardStage = (typeof BOARD_STAGES)[number];

/** 看板消费的镜头形状（从既有 Task / Shot 只读快照归一，缺字段当缺省）。 */
export type BoardShotInput = {
  /** 阻塞原因；空串 / 缺省 = 未阻塞。 */
  blockedReason?: string;
  /** 镜头 id。 */
  id: string;
  /** 负责人。 */
  owner?: string;
  /** 返修次数；缺省 0。 */
  reworkCount?: number;
  /** 当前状态档；脏值 / 缺省归 script（看板第一列）。 */
  stage?: string;
};

export type BoardStageCount = {
  count: number;
  stage: BoardStage;
};

function normalizeStage(value: unknown): BoardStage {
  return BOARD_STAGES.find((stage) => stage === value) ?? "script";
}

/** 状态汇总：对每个状态档都给计数（缺失档为 0），镜头顺序无关。 */
export function boardStageCounts(shots: ReadonlyArray<BoardShotInput>): Array<BoardStageCount> {
  const counts = new Map<BoardStage, number>(BOARD_STAGES.map((stage) => [stage, 0]));
  for (const shot of shots) {
    const stage = normalizeStage(shot.stage);
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return BOARD_STAGES.map((stage) => ({ count: counts.get(stage) ?? 0, stage }));
}

/** 看板筛选项：缺省 / 空 = 不按这一维筛。 */
export type BoardShotFilter = {
  onlyBlocked?: boolean;
  onlyRework?: boolean;
  owner?: string;
  stage?: BoardStage;
};

/** 按筛选条件过滤镜头；条件之间是「与」关系。 */
export function boardFilterShots(
  shots: ReadonlyArray<BoardShotInput>,
  filter: BoardShotFilter,
): Array<BoardShotInput> {
  return shots.filter((shot) => {
    if (filter.stage !== undefined && normalizeStage(shot.stage) !== filter.stage) {
      return false;
    }
    if (filter.owner !== undefined && filter.owner !== "" && shot.owner !== filter.owner) {
      return false;
    }
    if (
      filter.onlyBlocked === true &&
      !(typeof shot.blockedReason === "string" && shot.blockedReason !== "")
    ) {
      return false;
    }
    if (
      filter.onlyRework === true &&
      !(typeof shot.reworkCount === "number" && shot.reworkCount > 0)
    ) {
      return false;
    }
    return true;
  });
}
