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
  serializeJsonColumn,
} from "../src/server/db/json-columns";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCHEMA_DIR = path.join(ROOT, "src/server/db");

function jsonColumnKeys(): Array<string> {
  const keys: Array<string> = [];
  for (const name of readdirSync(SCHEMA_DIR).sort()) {
    if (!/^schema[^/]*\.ts$/.test(name)) {
      continue;
    }
    const lines = readFileSync(path.join(SCHEMA_DIR, name), "utf8").split(/\r?\n/);
    let table = "?";
    for (const line of lines) {
      const tableMatch = /export const (?<name>\w+) = sqliteTable/.exec(line);
      if (tableMatch?.groups?.name) {
        table = tableMatch.groups.name;
      }
      const colMatch = /(?<prop>\w+):\s*text\("[^"]+",\s*\{\s*mode:\s*"json"\s*\}\)/.exec(line);
      if (!colMatch?.groups?.prop) {
        continue;
      }
      keys.push(`${table}.${colMatch.groups.prop}`);
    }
  }
  return keys;
}

describe("JSON 列读侧 schema 登记表", () => {
  it("schema 文件里的 mode: json 列集合与登记表键双向相等", () => {
    const actual = new Set(jsonColumnKeys());
    const registered = new Set(Object.keys(JSON_COLUMN_SCHEMAS));
    expect(actual.size).toBeGreaterThan(40);
    expect([...actual].filter((key) => !registered.has(key))).toEqual([]);
    expect([...registered].filter((key) => !actual.has(key))).toEqual([]);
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
});
