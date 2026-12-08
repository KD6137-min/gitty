# Gitty Windows 1.2.2

在 1.2.1 基础上修复首次打开仓库的车道拥挤问题，保留 SSH → HTTPS fetch 自动回退。

- 修复图区域隐藏时测量高度导致使用 200px 备用尺寸的问题。先显示实际区域再计算布局，初次启动和空仓库切换均正确测量。
- 不重绘缓存现在同时检查可用尺寸，避免图数据未变时永久保留错误尺寸。
- 横版车道最小间距由 14px 提高到 32px；空间不足时增加画布高度并允许滚动，不再压缩到标签/节点相互挤压。
- Windows 横版右侧显示细滚动条，并预留其宽度，避免滚动条出现引起布局跳动。

推荐安装包：`Gitty_1.2.2_x64-setup.exe`。保留原有用户配置与仓库设置。
构建：`powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1 -SkipRuntime`。
回归：`node --test tests/*.test.mjs`、`node scripts/smoke-ui.mjs`。

历史说明见 `docs/windows-1.2.0.md`、`docs/windows-1.2.1.md`。
此构建未签名，未上传 GitHub Releases。
