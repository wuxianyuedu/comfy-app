/**
 * 存量项目回填：把 `production.scenes` / `production.shots` 拆进 `scene` / `shot`
 * 独立表并校验数量与字段逐项一致（FR-SR-03）。
 *
 * 用法：
 *   pnpm exec tsx scripts/db/backfill-production-entities.ts
 *   pnpm exec tsx scripts/db/backfill-production-entities.ts --project <proj_id>
 *   pnpm exec tsx scripts/db/backfill-production-entities.ts --json
 *
 * 任一项目校验失败 → 本次事务回滚并以非零退出，报告逐项列出期望值与实际值。
 */
import {
  backfillProductionEntities,
  type BackfillReport,
} from "../../src/lib/core/production-entities-backfill";
import { workshopDb } from "../../src/server/workshop/db";

class BackfillAbort extends Error {
  constructor() {
    super("回填校验失败");
    this.name = "BackfillAbort";
  }
}

function parseArgs(argv: Array<string>): { json: boolean; projectId?: string } {
  let json = false;
  let projectId: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--project") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("--project 需要项目 id");
      }
      projectId = value;
      i += 1;
      continue;
    }
    throw new Error(`不认识的参数：${arg ?? ""}`);
  }
  return projectId === undefined ? { json } : { json, projectId };
}

function line(text: string): void {
  process.stdout.write(`${text}\n`);
}

function printReport(report: BackfillReport, json: boolean): void {
  if (json) {
    line(JSON.stringify(report, null, 2));
    return;
  }
  line(`回填项目数：${String(report.projectCount)}`);
  line(`场景行数：${String(report.sceneCount)}；镜头行数：${String(report.shotCount)}`);
  line(report.ok ? "校验通过：字段逐项一致" : "校验失败");
  for (const project of report.projects) {
    line(
      `  - ${project.projectId}：场景 ${String(project.sceneCount)}/${String(project.expectedScenes)}，镜头 ${String(project.shotCount)}/${String(project.expectedShots)}，${project.ok ? "OK" : `不一致 ${String(project.mismatches.length)} 处`}`,
    );
    for (const mismatch of project.mismatches.slice(0, 20)) {
      line(
        `      ${mismatch.kind}[${String(mismatch.index)}] ${mismatch.id}.${mismatch.field}：期望 ${JSON.stringify(mismatch.expected)}，实际 ${JSON.stringify(mismatch.actual)}`,
      );
    }
    if (project.mismatches.length > 20) {
      line(`      …… 其余 ${String(project.mismatches.length - 20)} 处见 --json 报告`);
    }
  }
}

async function main(): Promise<void> {
  const { json, projectId } = parseArgs(process.argv.slice(2));
  try {
    await workshopDb.transaction(
      async (tx) => {
        const report = await backfillProductionEntities(
          tx,
          projectId === undefined ? {} : { projectId },
        );
        printReport(report, json);
        if (!report.ok) {
          throw new BackfillAbort();
        }
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    if (error instanceof BackfillAbort) {
      process.exitCode = 1;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[backfill-production-entities] 回填失败：${message}\n`);
    process.exitCode = 1;
  }
}

void main();
