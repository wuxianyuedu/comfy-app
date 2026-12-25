"use client";
/* 成片工作室口型同步字段：逐镜开关（项目镜头）+ 影片级口型工作流下拉。 */
import { FormField } from "~/components/ui/form-field";
import { SelectMenu } from "~/components/ui/select-menu";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import type { FilmStudioController } from "../hooks/use-film-studio";
import type { ShotListItem } from "./film-studio-config";

type Props = {
  c: FilmStudioController;
  selectedShot: ShotListItem;
};

/** 逐镜口型同步开关：auto = 现行判定；on = 强制走口型；off = 强制图生视频。 */
export const FilmStudioShotLipSyncToggle = ({ c, selectedShot }: Props) => (
  <div>
    <span className="text-ink-faint text-2xs mb-1.5 block">逐镜口型同步</span>
    <ToggleGroup
      aria-label="逐镜口型同步"
      className="gap-1"
      multiple={false}
      onValueChange={(vals) => {
        const next = vals[0];
        if (next === "auto" || next === "on" || next === "off") {
          void c.setShotLipSync(selectedShot.id, next);
        }
      }}
      value={[selectedShot.lipSync ?? "auto"]}
    >
      <ToggleGroupItem className="h-auto flex-1 rounded-lg px-2 py-1 text-xs" value="auto">
        自动
      </ToggleGroupItem>
      <ToggleGroupItem className="h-auto flex-1 rounded-lg px-2 py-1 text-xs" value="on">
        开启
      </ToggleGroupItem>
      <ToggleGroupItem className="h-auto flex-1 rounded-lg px-2 py-1 text-xs" value="off">
        关闭
      </ToggleGroupItem>
    </ToggleGroup>
    <span className="text-ink-fainter text-2xs mt-1 block">
      auto = 有对白且配了口型工作流才走口型；关闭后本镜走图生视频并在成片日志留回落读数。
    </span>
  </div>
);

/** 影片级口型工作流：候选只含带 `{{audio}}` 占位的视频工作流；空 = 全局 JSON 缺省。 */
export const FilmStudioLipSyncWorkflowField = ({ c }: Pick<Props, "c">) => (
  <FormField label="口型工作流（可选，工作流库）" labelClassName="text-ink-faint mb-1.5 text-2xs">
    {(field) => (
      <>
        <SelectMenu
          {...field}
          fullWidth
          labels={{
            __none__: "跟随全局 JSON 口型配置",
            ...Object.fromEntries(c.lipSyncWorkflows.map((wf) => [wf.id, wf.name])),
          }}
          onChange={(value) => {
            c.setLipSyncWorkflowId(value === "__none__" ? "" : value);
          }}
          options={["__none__", ...c.lipSyncWorkflows.map((wf) => wf.id)]}
          placeholder="跟随全局 JSON 口型配置"
          value={c.lipSyncWorkflowId === "" ? "__none__" : c.lipSyncWorkflowId}
        />
        <span className="text-ink-fainter text-2xs mt-1 block">
          有对白音轨的镜头优先走口型通道；未选择时沿用全局 lipSyncWorkflow 配置。候选仅列出含{" "}
          {"{{audio}}"} 占位的视频工作流。
        </span>
      </>
    )}
  </FormField>
);
