/**
 * 本地工作流「另存为在线版本」的唯一实现（#5634）。
 *
 * 三种在线动作共用这一份复制语义：
 *   · 「转为云端」/「推送到在线」→ 同名 cloud 行 find-or-create；
 *   · 「转为官方」→ 同名 official 行 find-or-create；
 *   · 两条路径都**不改动本地行**（sourcePath / mtime / checksum 原样保留），
 *     官方 / 云端只是「内置版 / 稳定版」快照，磁盘行继续跟踪文件。
 *
 * 已存在同名在线行时走 #4377 的 remap（在线行的落点 / IO 底稿尽量保留，消失
 * 端口摘线并上报），rawJson / positions / 模式以本地行为准；不存在时新建并
 * 逐字拷贝封装底稿。模型标签不拷（在线版本的标签自行管理）。
 */
import "server-only";

import { TRPCError } from "@trpc/server";

import { workflowTemplateRepository } from "~/lib/core/repository";
import { parseJsonColumn, parseNullableJsonColumn } from "~/server/db/json-columns";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import { isPlainRecord } from "~/lib/is-record";
import type { WorkflowTemplate } from "~/server/db/schema";

import { remapForUpdate, type BrokenWire } from "./workflow-update-remap";
import { parseModesJson } from "./workflow-types";

type OnlineCopyOrigin = "official" | "cloud";

export type OnlineCopyStrategy = "overwrite" | "create-new";

type OnlineCopyResult = {
  /** 更新已有在线行时，新图里消失的端口线（与 #4377 同一份上报）。 */
  broken?: Array<BrokenWire>;
  created: boolean;
  droppedIOKeys?: Array<string>;
  /** 撤销本次复制的 DB 副作用（#6298）：新建 → 删新行；覆盖 → 还原 twin 旧值 + 删覆盖前快照。
   *  只有「转为官方」会在固件写回失败时调用它；转云端 / 推送不写固件，忽略即可。 */
  rollback: () => Promise<void>;
  template: WorkflowTemplate;
  twinId: string;
};

/** 查找同名在线目标（不写库）：供确认对话框预览用。 */
export async function findOnlineCopyTarget(input: {
  name: string;
  origin: OnlineCopyOrigin;
  userId: string;
}): Promise<WorkflowTemplate | null> {
  return workflowTemplateRepository.findOnlineTwinForUser(input.userId, input.name, input.origin);
}

/** 把一条本地行复制成同名在线行；本地行由调用方保证 sourcePath 非空。 */
export async function copyLocalWorkflowToOnline(input: {
  existing: WorkflowTemplate;
  origin: OnlineCopyOrigin;
  /** 同名目标已存在时必须显式给出策略；缺省时遇到同名目标会拒绝写入。 */
  strategy?: OnlineCopyStrategy;
  userId: string;
}): Promise<OnlineCopyResult> {
  const { existing, origin, userId } = input;
  if (existing.sourcePath === null) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "这条工作流不是本地行，没有可另存为在线版本的磁盘来源",
    });
  }
  if (!isPlainRecord(existing.rawJson)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "这条本地工作流没有 RAW 原件，无法另存为在线版本",
    });
  }

  const twin = await workflowTemplateRepository.findOnlineTwinForUser(
    userId,
    existing.name,
    origin,
  );
  if (twin) {
    if (input.strategy === undefined) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `已存在同名${origin === "official" ? "官方" : "云端"}版本，请先确认是覆盖还是另存为新版本`,
      });
    }
    if (input.strategy === "overwrite") {
      // #5732：覆盖前保留可恢复快照（同来源、同名带时间戳），避免静默丢失旧稳定版。
      const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
      const snapshot = await workflowTemplateRepository.createImported({
        userId,
        name: `${twin.name}（覆盖前快照 ${stamp}）`,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        taskType: twin.taskType ?? existing.taskType,
        rawJson: twin.rawJson,
        positions: twin.positions,
        paramMap: twin.paramMap,
        workflowIO: twin.workflowIO,
        modes: parseModesJson(twin.modes),
        defaultMode: twin.defaultMode ?? twin.taskType,
        origin,
        enabled: false,
      });

      const remap = remapForUpdate({
        paramMap: twin.paramMap,
        workflowIO: twin.workflowIO,
        oldRawJson: twin.rawJson,
        newRawJson: existing.rawJson,
      });
      const updated = await workflowTemplateRepository.update(twin.id, {
        rawJson: existing.rawJson,
        positions: existing.positions,
        paramMap: parseJsonColumn("workflowTemplate.paramMap", remap.paramMap, twin.id),
        workflowIO: parseNullableJsonColumn(
          "workflowTemplate.workflowIO",
          remap.workflowIO,
          twin.id,
        ),
        taskType: existing.taskType,
        modes: existing.modes,
        defaultMode: existing.defaultMode,
      });
      invalidateWorkflowDetailCache(userId, twin.id);
      return {
        created: false,
        twinId: twin.id,
        template: updated,
        broken: remap.broken,
        droppedIOKeys: remap.droppedIOKeys,
        // 覆盖的撤销：把 twin 还原成覆盖前的旧值，再删掉那条覆盖前快照（#6298）。
        rollback: async () => {
          await workflowTemplateRepository.update(twin.id, {
            rawJson: twin.rawJson,
            positions: twin.positions,
            paramMap: twin.paramMap,
            workflowIO: twin.workflowIO,
            taskType: twin.taskType,
            modes: twin.modes,
            defaultMode: twin.defaultMode,
          });
          await workflowTemplateRepository.delete(snapshot.id);
          invalidateWorkflowDetailCache(userId, twin.id);
        },
      };
    }
    // create-new：走后面的新建云端行路径
  }

  const created = await workflowTemplateRepository.createImported({
    userId,
    name: existing.name,
    taskType: existing.taskType,
    rawJson: existing.rawJson,
    positions: existing.positions,
    paramMap: existing.paramMap,
    workflowIO: existing.workflowIO,
    modes: parseModesJson(existing.modes),
    defaultMode: existing.defaultMode,
    origin,
  });
  invalidateWorkflowDetailCache(userId, created.id);
  return {
    created: true,
    twinId: created.id,
    template: created,
    // 新建的撤销：删掉这条刚落的在线行（#6298，固件写回失败时不留孤儿）。
    rollback: async () => {
      await workflowTemplateRepository.delete(created.id);
      invalidateWorkflowDetailCache(userId, created.id);
    },
  };
}
