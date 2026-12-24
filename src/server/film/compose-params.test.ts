// 逐镜对白轨：起点与选段裁剪统一走有效镜头时长，避免选段后逐镜漂移。
import { describe, expect, it } from "vitest";

import { collectDialogueTracks } from "./compose-params";

const film = { fps: 16, framesPerShot: 48 };

describe("collectDialogueTracks", () => {
  it("按有效时长累加起点，选段镜头的对白轨带上裁剪区间", () => {
    const tracks = collectDialogueTracks(
      [
        { duration: 2, params: { audioPath: "/api/generated/audio/1.mp3" } },
        {
          duration: 4,
          params: {
            audioPath: "/api/generated/audio/2.mp3",
            segments: [{ end: 2, purpose: "选段", start: 1 }],
          },
        },
        { duration: 3, params: { audioPath: "/api/generated/audio/3.mp3" } },
      ],
      film,
      true,
    );
    expect(tracks).toHaveLength(3);
    expect(tracks[0]).toMatchObject({ start: 0 });
    expect(tracks[0]?.trimStart).toBeUndefined();
    expect(tracks[1]).toMatchObject({ duration: 1, start: 2, trimStart: 1 });
    expect(tracks[2]).toMatchObject({ start: 3 });
    expect(tracks[2]?.trimStart).toBeUndefined();
  });

  it("关闭对白返回空数组", () => {
    expect(
      collectDialogueTracks(
        [{ duration: 2, params: { audioPath: "/api/generated/audio/1.mp3" } }],
        film,
        false,
      ),
    ).toEqual([]);
  });
});
