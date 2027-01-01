## Fixed

- 修正 test:affected 的 CLI 参数解析：--base 正确消费其 ref，缺值 / 未知旗标退 2；--report 承接扇出全景语义，--dry-run 只报告不跑用例，--json 的 stdout 只输出可解析的一行 JSON
