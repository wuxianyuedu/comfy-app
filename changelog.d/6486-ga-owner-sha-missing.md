## Fixed

- **枚举出来的记录缺 `sha` 字段时，自报身份那一份别再被扔掉**（ISSUE #6486 第二处）。
  PR #6466 那一形：`get-build-logs --sha <本跑预合并 sha>` 回了一条记录，`title` 里
  自报着 `(#6466)`、**`sha` 字段却是空的** —— `ownerOf()` 折出来的 `.sha` 于是空串。

  而 `latestOwner` 的 `onlyOneEnum` 那一支（`target_url` 缺席时唯一能拿到身份的入口）
  直接把这枚空串交出去，于是同一笔回调 build **自己的日志**里那句
  `[ga-verdict] callback self sha=… pr=…` 明明读得到，身份读数却是空的 —— 回读格念
  「认不出归属」、恒退 `2`（fail-closed 拦合）。

  改法：记录读回来了、可它给不出对号证据时，身份读数退到 `selfDescribed`（回调自报
  那一份），`selfReported` 一起带上 —— 人读面据此不拿这枚 sha 与本跑预合并 sha 做等号
  （自报的 sha 是合并态合成提交，ISSUE #6473）。

  退码一个字不改：真的认不出仍是 `2`。用例钉住这一形（记录缺 sha + 自报认得出 ⇒
  认得出、`selfReported=true`、不再念「认不出」），把这一支摘掉当场红（已验）。
