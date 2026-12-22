/**
 * JSON 列读侧 schema 登记表 ⇄ schema 文件双向对账 + 解析出口形状校验。
 * 表键 `表.列` 是唯一出处：新增/删除 `mode: "json"` 列必须同批改 `json-columns.ts`。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  JSON_COLUMN_SCHEMAS,
  parseJsonColumn,
  parseNullableJsonColumn,
  parseOptionalJsonColumn,
  serializeJsonColumn,
} from "../src/server/db/json-columns";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCHEMA_DIR = path.join(ROOT, "src/server/db");

type ColumnSite = { key: string; typed: boolean };
function jsonColumnSites(): Array<ColumnSite> {
  const sites: Array<ColumnSite> = [];
  for (const name of readdirSync(SCHEMA_DIR).sort()) {
    if (!/^schema[^/]*\.ts$/.test(name)) {
      continue;
    }
    const lines = readFileSync(path.join(SCHEMA_DIR, name), "utf8").split(/\r?\n/);
    let table = "?";
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const tableMatch = /export const (?<table>\w+) = sqliteTable/.exec(line);
      if (tableMatch?.groups?.table) {
        table = tableMatch.groups.table;
      }
      const colMatch = /(?<col>\w+):\s*text\("[^"]+",\s*\{\s*mode:\s*"json"\s*\}\)/.exec(line);
      if (!colMatch?.groups?.col) {
        continue;
      }
      const key = `${table}.${colMatch.groups.col}`;
      let block = line;
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j] ?? "";
        if (/^\s+\w+\s*:/.test(next)) {
          break;
        }
        block += `\n${next}`;
      }
      sites.push({
        key,
        typed: block.includes(`JsonColumnType<"${key}">`),
      });
    }
  }
  return sites;
}

describe("JSON 列读侧 schema 登记表", () => {
  it("schema 文件里的 mode: json 列集合与登记表键双向相等，且每列都挂 JsonColumnType", () => {
    const sites = jsonColumnSites();
    const actual = new Set(sites.map((site) => site.key));
    const registered = new Set(Object.keys(JSON_COLUMN_SCHEMAS));
    expect(actual.size).toBeGreaterThan(40);
    expect([...actual].filter((key) => !registered.has(key))).toEqual([]);
    expect([...registered].filter((key) => !actual.has(key))).toEqual([]);
    expect(sites.filter((site) => !site.typed).map((site) => site.key)).toEqual([]);
  });

  it("读写出口按登记 schema 校验：合法值通过，非法形状被拒（带列名）", () => {
    const valid = parseJsonColumn("characterProfile.tags", '["a","b"]', "row-1");
    expect(valid).toEqual(["a", "b"]);
    expect(() => parseJsonColumn("characterProfile.tags", '{"a":1}', "row-1")).toThrow(
      /characterProfile\.tags/,
    );
    expect(() => parseJsonColumn("characterProfile.tags", "not-json", "row-1")).toThrow(
      /characterProfile\.tags/,
    );
    expect(serializeJsonColumn("characterProfile.tags", ["ok"])).toBe('["ok"]');
    expect(() => serializeJsonColumn("characterProfile.tags", { bad: true })).toThrow(
      /characterProfile\.tags/,
    );
  });

  it("可空 / 可选列出口保留 null 与 undefined，非空值仍校验", () => {
    expect(parseNullableJsonColumn("characterProfile.portraits", null, "row-1")).toBeNull();
    expect(parseNullableJsonColumn("characterProfile.portraits", ["a"], "row-1")).toEqual(["a"]);
    expect(() =>
      parseNullableJsonColumn("characterProfile.portraits", { bad: true }, "row-1"),
    ).toThrow(/characterProfile\.portraits/);
    expect(parseOptionalJsonColumn("characterProfile.params", undefined, "row-1")).toBeUndefined();
    expect(parseOptionalJsonColumn("characterProfile.params", { a: 1 }, "row-1")).toEqual({ a: 1 });
  });
});
