/** 「新建代码成片」的内置起始合同（P4-C）：两镜、窗边房间、一张会折的红纸。
 *
 *  为什么在 src 而不是测试夹具里：新建按钮与测试夹具要的是**同一份**起始合同，
 *  抄两份就是第二个事实来源（§12.18）。夹具从这里取，界面也从这里取。
 */
import { codeFilmContractSchema, type CodeFilmContract } from "./contract-schema";

/** 起始合同的原始 JSON 形状（各字段本身就是 Record，便于调用方就地打补丁再 parse）。 */
export type CodeFilmContractRawDraft = {
  characters: Array<Record<string, unknown>>;
  meta: Record<string, unknown>;
  props: Array<Record<string, unknown>>;
  qaRules: Record<string, unknown>;
  render: Record<string, unknown>;
  renderBackend: string;
  sets: Array<Record<string, unknown>>;
  shots: Array<Record<string, unknown>>;
  timeline: {
    cuts: Array<Record<string, unknown>>;
    shots: Array<Record<string, unknown>>;
    totalFrames: number;
  };
};

/** 起始合同的原始 JSON（每次调用返回新对象，调用方可就地打补丁）。 */
export function starterCodeFilmContractRaw(): CodeFilmContractRawDraft {
  return {
    characters: [],
    meta: { fps: 24, title: "未命名代码成片" },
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
      size: "640x360",
      samples: 8,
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
        description: "红纸在窗台上对折",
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
        description: "折好的纸轻轻浮起",
        duration: 1,
        id: "s2",
        index: 1,
      },
    ],
    timeline: {
      cuts: [],
      shots: [
        { endFrame: 24, shotId: "s1", startFrame: 0 },
        { endFrame: 48, shotId: "s2", startFrame: 24 },
      ],
      totalFrames: 48,
    },
  };
}

/** 起始合同（已过 schema，默认值补齐）。 */
export function starterCodeFilmContract(): CodeFilmContract {
  return codeFilmContractSchema.parse(starterCodeFilmContractRaw());
}
