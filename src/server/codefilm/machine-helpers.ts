/** 代码成片机器面的状态判定与合同解析（machine-surface 的内部辅助）。 */
import "server-only";

import { TRPCError } from "@trpc/server";

import { codeFilmContractSchema, type CodeFilmContract } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { isActiveRenderStatus } from "~/lib/codefilm/render-status";
import { errorText } from "~/lib/error-message";
import { artifactDiskPath } from "~/lib/media/output-paths";
import type { CodeFilm, CodeFilmRender } from "~/server/db/schema";
import type { CodeFilmShotStatus } from "~/server/mcp/codefilm-executor";

export function parseContractOrThrow(raw: unknown): CodeFilmContract {
  const parsed = codeFilmContractSchema.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new TRPCError({ code: "BAD_REQUEST", message: `制片合同不合法：${paths}` });
  }
  const report = checkContract(parsed.data);
  if (!report.ok) {
    const paths = report.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    throw new TRPCError({ code: "BAD_REQUEST", message: `合同未通过静态 QA：${paths}` });
  }
  return parsed.data;
}

export function parseFilmContract(film: CodeFilm): CodeFilmContract {
  return parseContractOrThrow(film.contract);
}

export function contractPathFor(film: CodeFilm): string | null {
  return film.finalVideo === null ? null : artifactDiskPath(film.finalVideo);
}

export function describeError(error: unknown): string {
  return errorText(error, "代码成片执行失败");
}

export function latestForShot(
  renders: Array<CodeFilmRender>,
  shotId: string,
): Array<CodeFilmRender> {
  return renders.filter((row) => row.shotId === shotId);
}

export function adoptedFor(rows: Array<CodeFilmRender>): CodeFilmRender | null {
  const adopted = rows.filter((row) => row.adoptedAt !== null);
  if (adopted.length === 0) {
    return null;
  }
  const sorted = [...adopted].sort(
    (a, b) => (b.adoptedAt?.getTime() ?? 0) - (a.adoptedAt?.getTime() ?? 0),
  );
  return sorted[0] ?? null;
}

export function doneFor(rows: Array<CodeFilmRender>): CodeFilmRender | null {
  return rows.find((row) => row.status === "DONE") ?? null;
}

export function activeFor(rows: Array<CodeFilmRender>): CodeFilmRender | null {
  return rows.find((row) => isActiveRenderStatus(row.status)) ?? null;
}

function makeShot(
  shotId: string,
  status: CodeFilmShotStatus["status"],
  fields: Partial<CodeFilmShotStatus> = {},
): CodeFilmShotStatus {
  return {
    adopted: false,
    error: null,
    outputUrl: null,
    progress: null,
    renderId: null,
    shotId,
    status,
    ...fields,
  };
}

export function shotStatusOf(
  shotId: string,
  renders: Array<CodeFilmRender>,
): { active: boolean; shot: CodeFilmShotStatus } {
  const rows = latestForShot(renders, shotId);
  const active = activeFor(rows);
  const adopted = adoptedFor(rows);
  const done = doneFor(rows);
  const latest = rows[0] ?? null;
  if (active !== null) {
    const state = active.status === "RUNNING" ? "running" : "pending";
    return {
      active: true,
      shot: makeShot(shotId, state, {
        adopted: adopted !== null,
        outputUrl: active.outputUrl,
        progress: active.progress,
        renderId: active.id,
      }),
    };
  }
  if (latest?.status === "FAILED") {
    return {
      active: false,
      shot: makeShot(shotId, "failed", {
        adopted: adopted !== null,
        error: latest.error ?? "渲染失败",
        outputUrl: latest.outputUrl,
        progress: latest.progress,
        renderId: latest.id,
      }),
    };
  }
  if (latest?.status === "CANCELLED") {
    return {
      active: false,
      shot: makeShot(shotId, "cancelled", {
        adopted: adopted !== null,
        error: latest.error ?? "渲染已取消",
        outputUrl: latest.outputUrl,
        progress: latest.progress,
        renderId: latest.id,
      }),
    };
  }
  const effective = adopted ?? done;
  if (effective !== null) {
    return {
      active: false,
      shot: makeShot(shotId, "succeeded", {
        adopted: adopted !== null,
        outputUrl: effective.outputUrl,
        progress: effective.progress,
        renderId: effective.id,
      }),
    };
  }
  return { active: false, shot: makeShot(shotId, "pending") };
}
