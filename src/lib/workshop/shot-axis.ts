/**
 * 景别阶梯与 180° 轴线只读判据（ISSUE #5308，借鉴 liblibTv 工艺手册 2.6 / 2.8）：
 * 相邻两镜景别必须有落差（避免连续同景别像跳帧），环绕机位限定 180° 内（避免越轴空间崩塌）。
 * 纯函数：只吃景别与可选的画面方向/轴线侧，吐可读提示，不阻断生成；缺数据只给温和提示。
 */
import type { ShotType } from "./types";

/** 画左朝右 / 画右朝左（手册 2.8：视线方向要写死）。 */
export const SCREEN_DIRECTIONS = ["toward-left", "toward-right"] as const;
export type ScreenDirection = (typeof SCREEN_DIRECTIONS)[number];

/** 机位在轴线哪一侧；成片中同一场应保持一致。 */
export const AXIS_SIDES = ["left", "right"] as const;
export type AxisSide = (typeof AXIS_SIDES)[number];

/** 阶梯档的中文标签（提示文案用）。 */
const SCALE_LABELS = { far: "远景", mid: "中景", near: "近景" } as const;

/** 景别 → 阶梯档：远 / 中 / 近；认不出的值（缺省 / 脏值）返回 null 不参与阶梯。 */
export function shotScaleOf(shotType: ShotType | undefined): "far" | "mid" | "near" | null {
  if (shotType === "extreme_wide" || shotType === "wide" || shotType === "full") {
    return "far";
  }
  if (shotType === "medium") {
    return "mid";
  }
  if (shotType === "close" || shotType === "extreme_close") {
    return "near";
  }
  return null;
}

export type AxisShotInput = {
  /** 机位在轴线哪一侧；留空 = 这一镜不核对轴线。 */
  axisSide?: AxisSide | undefined;
  /** 画面里主体的移动 / 视线方向；留空 = 这一镜不核对轴线。 */
  screenDirection?: ScreenDirection | undefined;
  /** 归一后的景别（写侧 schema 已保证是 SHOT_TYPES 之一）。 */
  shotType?: ShotType | undefined;
};

export type AxisFindingKind = "shot-scale-flat" | "axis-violation";

export type AxisFinding = {
  kind: AxisFindingKind;
  message: string;
};

/**
 * 相邻镜景别落差 + 轴线一致性检查：
 *  - 两镜都是同一阶梯档（且非机位类）→ `shot-scale-flat` 温和提示补一个不同景别；
 *  - 两镜都填了方向却相反 → `axis-violation` 越轴提示；
 *  - 两镜都填了轴线侧却分属两侧 → `axis-violation` 越轴提示。
 * 缺字段不发声；severity 由调用方（分镜质量口径）决定。
 */
export function shotAxisFindings(shots: ReadonlyArray<AxisShotInput>): Array<AxisFinding> {
  const findings: Array<AxisFinding> = [];
  for (let i = 1; i < shots.length; i += 1) {
    const prev = shots[i - 1] ?? {};
    const cur = shots[i] ?? {};
    const pair = `镜头 ${i}→${i + 1}`;

    const prevScale = shotScaleOf(prev.shotType);
    const curScale = shotScaleOf(cur.shotType);
    if (prevScale !== null && curScale !== null && prevScale === curScale) {
      findings.push({
        kind: "shot-scale-flat",
        message: `${pair} 景别同档（都是${SCALE_LABELS[prevScale]}），建议补一个不同景别避免跳帧`,
      });
    }

    const prevDir = prev.screenDirection;
    const curDir = cur.screenDirection;
    if (
      (prevDir === "toward-left" && curDir === "toward-right") ||
      (prevDir === "toward-right" && curDir === "toward-left")
    ) {
      findings.push({
        kind: "axis-violation",
        message: `${pair} 画面方向相反（${prevDir}→${curDir}），越过 180° 轴线会空间崩塌：请统一视线方向`,
      });
    }

    const prevSide = prev.axisSide;
    const curSide = cur.axisSide;
    if (
      (prevSide === "left" && curSide === "right") ||
      (prevSide === "right" && curSide === "left")
    ) {
      findings.push({
        kind: "axis-violation",
        message: `${pair} 机位从轴线 ${prevSide} 侧跳到 ${curSide} 侧，涉嫌越轴：请保持同一侧`,
      });
    }
  }
  return findings;
}

/** 兼容既有调用面：只吐可读提示串。 */
export function shotAxisIssues(shots: ReadonlyArray<AxisShotInput>): Array<string> {
  return shotAxisFindings(shots).map((finding) => finding.message);
}
