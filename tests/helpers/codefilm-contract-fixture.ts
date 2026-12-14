/**
 * 代码成片测试夹具（P4-B）：一份两镜的合法 blender 合同 + 立面合同编织器。
 *
 * 只放「实现体」，不放 `vi.mock` 声明（那份留在各用例文件里，§12.12 的边界）。
 * 两镜各 1s @24fps（帧 0–24 / 24–48），场景/道具/机位都齐，能过静态 QA。
 */

import { codeFilmContractSchema, type CodeFilmContract } from "~/lib/codefilm/contract-schema";

/** 两镜合同（原始 JSON 形状；需要打补丁的用例直接改它再 parse）。 */
export function twoShotBlenderContractRaw(): {
  meta: Record<string, unknown>;
  props: Array<Record<string, unknown>>;
  qaRules: Record<string, unknown>;
  render: Record<string, unknown>;
  renderBackend: string;
  sets: Array<Record<string, unknown>>;
  shots: Array<Record<string, unknown>>;
  timeline: { shots: Array<Record<string, unknown>>; totalFrames: number };
} {
  return {
    meta: { fps: 24, title: "两镜夹具" },
    props: [
      {
        color: "#d7263d",
        id: "sheet",
        kind: "sheet",
        position: { x: 0, y: 1.6, z: 0.05 },
        size: 0.7,
      },
    ],
    qaRules: { maxFrames: 500, maxShots: 8 },
    render: {
      backend: "blender",
      outlineWidth: 2,
      paletteRef: "paper_red",
      setPresetRefs: ["window_room"],
      size: "320x180",
      samples: 4,
      skyRef: "dusk",
    },
    renderBackend: "code",
    sets: [],
    shots: [
      {
        actions: [{ actionRef: "fold", actorId: "sheet", t: 0 }],
        cameraSpec: {
          lens: 40,
          position: { x: 1, y: 0.2, z: 0.6 },
          target: { x: 0, y: 1.6, z: 0.1 },
        },
        duration: 1,
        id: "s1",
        index: 0,
      },
      {
        actions: [{ actionRef: "hover", actorId: "sheet", t: 0 }],
        cameraSpec: {
          lens: 50,
          position: { x: 0.8, y: 0.1, z: 0.5 },
          target: { x: 0, y: 1.6, z: 0.1 },
        },
        duration: 1,
        id: "s2",
        index: 1,
      },
    ],
    timeline: {
      shots: [
        { endFrame: 24, shotId: "s1", startFrame: 0 },
        { endFrame: 48, shotId: "s2", startFrame: 24 },
      ],
      totalFrames: 48,
    },
  };
}

/** 两镜合同（已 parse，默认值补齐）。 */
export function twoShotBlenderContract(): CodeFilmContract {
  return codeFilmContractSchema.parse(twoShotBlenderContractRaw());
}
