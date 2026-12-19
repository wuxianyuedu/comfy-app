## Changed

- **`typescript/no-unnecessary-condition` 整件清零（1395 处 / 522 份）**：按既有「逐处取证」口径，
  只删/改本地类型已证明非空的多余可选链；`??` 兜底与恒真 / 恒假 / 类型无重叠 / 字面量比较 /
  `never` 等运行期判据保留（外部 JSON 缺键、子进程出参在 ENOENT/超时下为 undefined、旧存档缺字段、
  `noUncheckedIndexedAccess` 索引读、测试 DOM 取值、正则分组等），并逐行用
  `oxlint-disable-line` / `disable-next-line` 写明理由。挂账数据件删除、`LEDGERED_RULES` 12 → 11、
  `ZERO_RULES` 补登该规则。
