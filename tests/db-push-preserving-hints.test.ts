/**
 * falsy-0 加列的「保数据等价语句」识别（#5368，ISSUE #5103 的根因现场）：
 * drizzle-kit 0.31 把 `.default(0)` 的 0 当成「没有默认值」，给新列生成
 * `delete from <表>` + 带 DEFAULT 的 ADD —— 清表那一步是多余的，跳过即可
 * 保数据收敛。同时钉 DROP INDEX 的白名单档（#5358：删索引不丢用户数据）。
 */
import { describe, expect, it } from "vitest";

import {
  canAutoApply,
  preservingPlan,
  preservingSuggestions,
} from "../scripts/db/db-push-core.mjs";

describe("preservingSuggestions —— 保数据等价语句（#5368）", () => {
  it("delete from + 同表带 DEFAULT 的 ADD ⇒ 给出保数据的 ADD（跳过清表）", () => {
    const pending = [
      "delete from task;",
      "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;",
    ];
    expect(preservingSuggestions(pending)).toEqual([
      { table: "task", alter: "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;" },
    ]);
  });

  it("只有 ADD、没有对应 delete from ⇒ 不给建议（本来就不用清表）", () => {
    expect(
      preservingSuggestions(["ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;"]),
    ).toEqual([]);
  });

  it("ADD 不带 DEFAULT ⇒ 不认（NOT NULL 无默认值确实需要值，交人工）", () => {
    expect(
      preservingSuggestions(["delete from task;", "ALTER TABLE `task` ADD `x` text NOT NULL;"]),
    ).toEqual([]);
  });

  it("delete from 与 ADD 不是同一张表 ⇒ 不配对", () => {
    const pending = ["delete from a;", "ALTER TABLE `b` ADD `x` integer DEFAULT 0 NOT NULL;"];
    expect(preservingSuggestions(pending)).toEqual([]);
  });

  it("同表多列时逐条保留等价 ADD（不能只留最后一条）", () => {
    const pending = [
      "delete from task;",
      "ALTER TABLE `task` ADD `a` integer DEFAULT 0 NOT NULL;",
      "ALTER TABLE `task` ADD `b` integer DEFAULT 0 NOT NULL;",
    ];
    expect(preservingSuggestions(pending)).toEqual([
      { table: "task", alter: "ALTER TABLE `task` ADD `a` integer DEFAULT 0 NOT NULL;" },
      { table: "task", alter: "ALTER TABLE `task` ADD `b` integer DEFAULT 0 NOT NULL;" },
    ]);
  });
});

describe("preservingPlan —— 整批能否按保数据口径收敛（#6156）", () => {
  it("只有清表 + 带 DEFAULT 的 ADD ⇒ 给出等价语句", () => {
    const pending = [
      "delete from task;",
      "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;",
      "CREATE INDEX `task_claim_order_idx` ON `task` (`status`,`sortOrder`);",
    ];
    expect(preservingPlan(pending)).toEqual([
      { table: "task", alter: "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;" },
    ]);
  });

  it("还有别的危险语句（删列 / 重建表）⇒ 整批不按保数据口径走", () => {
    const pending = [
      "delete from task;",
      "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;",
      "ALTER TABLE `user` DROP COLUMN `legacy`;",
    ];
    expect(preservingPlan(pending)).toBeNull();
  });

  it("同表上还有不带 DEFAULT 的 ADD ⇒ 只跳过清表不够，仍交 force / 人工", () => {
    const pending = [
      "delete from task;",
      "ALTER TABLE `task` ADD `sortOrder` integer DEFAULT 0 NOT NULL;",
      "ALTER TABLE `task` ADD `x` text NOT NULL;",
    ];
    expect(preservingPlan(pending)).toBeNull();
  });

  it("没有清表 / 没有可配对的 ADD ⇒ null（不是保数据场景）", () => {
    expect(preservingPlan(["ALTER TABLE `task` ADD `x` integer DEFAULT 0 NOT NULL;"])).toBeNull();
    expect(preservingPlan(["delete from task;"])).toBeNull();
  });
});

describe("canAutoApply —— DROP INDEX 白名单档（#5358）", () => {
  it("单条 DROP INDEX 可自动应用（删索引不丢用户数据）", () => {
    expect(canAutoApply(["DROP INDEX `wt_user_name_uniq`;"])).toBe(true);
  });

  it("含清表语句的批次仍整体交人工", () => {
    expect(canAutoApply(["DROP INDEX `x`;", "delete from task;"])).toBe(false);
  });
});
