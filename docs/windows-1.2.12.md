# Gitty Windows 1.2.12 — 双仓共用顶栏

Windows 双仓模式的 FETCH/AUTO、横/竖、风格、图例与 T/F/R 提示统一放到顶栏；两个仓库各自保留路径选择和本地/远端切换。

- 顶栏 FETCH 分别对左右仓库发起请求；AUTO 同时启停两仓的周期性检查，并显示每侧独立状态。
- 横版左右并排，竖版上下排列；方向切换同步原生停靠窗口和两侧图形。分隔比例继续保留。
- 包豪斯主题同步切换两侧；图例在共用顶栏，点击任一面板可关闭。
- T/F/R 对当前操作的仓库生效。单仓模式不受上述双仓控件改动影响。

验证：`npm test`、`node scripts/smoke-split.mjs`、Windows 原生安装检查。安装包在 `artifacts/windows-1.2.12/`；本地构建未签名，未自动发布 GitHub Release。
