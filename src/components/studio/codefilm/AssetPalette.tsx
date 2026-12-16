"use client";

/** 资产目录（程序化资产 / 角色 / 线稿样式 / 运镜 / 构图 / 配色 / 天穹 / 场景）：点选即把引用写进合同。 */
import { BUILTIN_PALETTES, BUILTIN_SETS, BUILTIN_SKIES } from "~/lib/codefilm/builtins";
import { BUILTIN_CAMERA_MOVES } from "~/lib/codefilm/builtin-camera-moves";
import { BUILTIN_CHARACTERS } from "~/lib/codefilm/builtin-characters";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import { LINE_STYLE_IDS } from "~/lib/codefilm/builtin-line-styles";
import type { DraftPatch } from "~/lib/codefilm/draft-edit";
import { Button } from "~/components/ui/button";

const LINE_STYLE_IDS_LABEL = {
  clean_anime: "干净动画",
  manga_ink: "漫画墨线",
  sketch: "速写",
} as const;

export const AssetPalette = ({ onPatch }: { onPatch: (patch: DraftPatch) => void }) => {
  return (
    <section className="border-border-subtle rounded-xl border p-3">
      <h3 className="text-ink text-sm font-medium">程序化资产</h3>
      <p className="text-ink-soft mt-1 text-xs">点选即把引用写进左侧合同（保存后生效）。</p>
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <p className="text-ink-muted text-2xs mb-1">角色</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_CHARACTERS.map((character) => (
              <Button
                key={character.id}
                onClick={() => {
                  onPatch({ addCharacterId: character.id });
                }}
                size="xs"
                variant="outline"
              >
                {character.name || character.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">线稿样式</p>
          <div className="flex flex-wrap gap-1">
            {LINE_STYLE_IDS.map((id) => (
              <Button
                key={id}
                onClick={() => {
                  onPatch({ lineStylePreset: id });
                }}
                size="xs"
                variant="outline"
              >
                {LINE_STYLE_IDS_LABEL[id]}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">运镜（全部镜头）</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_CAMERA_MOVES.map((move) => (
              <Button
                key={move.id}
                onClick={() => {
                  onPatch({ cameraMoveRef: move.id });
                }}
                size="xs"
                variant="outline"
              >
                {move.label}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">构图（全部镜头）</p>
          <div className="flex flex-wrap gap-1">
            {COMPOSITION_IDS.map((id) => (
              <Button
                key={id}
                onClick={() => {
                  onPatch({ composition: id });
                }}
                size="xs"
                variant="outline"
              >
                {id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">配色</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_PALETTES.map((palette) => (
              <Button
                key={palette.id}
                onClick={() => {
                  onPatch({ paletteRef: palette.id });
                }}
                size="xs"
                variant="outline"
              >
                {palette.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">天穹</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_SKIES.map((sky) => (
              <Button
                key={sky.id}
                onClick={() => {
                  onPatch({ skyRef: sky.id });
                }}
                size="xs"
                variant="outline"
              >
                {sky.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">场景预设</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_SETS.map((set) => (
              <Button
                key={set.id}
                onClick={() => {
                  onPatch({ setWithCameraRef: set.id });
                }}
                size="xs"
                variant="outline"
              >
                {set.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
