# Gitty Windows 1.2.5 — 简化分支标签

2026-12-08 本地 Windows 构建，未签名。

- 按用户要求移除分支名后附加的短哈希、标签虚线引线和额外尖端刻度。
- 保留分支名、↑/↓/已同步状态、现有提交节点以及悬停详情中的完整哈希。
- 保留 1.2.4 的真实父子节点连线修复，不恢复共享历史的重复车道投影。
- 继承 Windows 原生窗口、SSH fetch 失败临时回退 HTTPS、AUTO 远端检查和完整祖先关系计算。

## 验证

- 30 项 Node 测试、3 项 Rust 测试与 UI smoke。
- smoke-ref-geometry：实际仓库横/竖版、本地/远端、折叠开/关；真实父子边与节点坐标；标签无短哈希和额外引线，悬停详情保留。
- smoke-native-geometry：安装后的真实 WebView2 检查，无源码替换。
- 未修改 easygrade 工作文件、分支、远端配置。

## 安装与源码

安装包在 artifacts/windows-1.2.5，EXE/MSI 选择一种安装。源码分支 windows/1.2.5 与远端 macOS main 分开维护，避免覆盖已有平台改动。安装包不作为 Git 源码提交；未自动发布 GitHub Release。
