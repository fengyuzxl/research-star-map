# 科研星图

科研星图是一款在 Windows 本地使用的研究工作手账。一张星图对应一个课题，一颗星点对应一项任务。你可以把任务连成研究路线，在每天收工时记下进展，到周末按日期回看记录并导出图文周报。

## 开始使用

**[下载 Windows x64 版 1.13.0](downloads/ResearchStarMap-1.13.0-windows-x64.zip)**。在 GitHub 文件页点「Download raw file」即可下载。可在 PowerShell 用 `Get-FileHash` 核对 ZIP 的 [SHA-256 校验值](downloads/SHA256SUMS.txt)。

运行环境为 64 位 Windows（x64）、.NET Framework 4.6.2 或更高版本，以及 Microsoft Edge WebView2 Evergreen x64 运行时。

1. 解压 Windows 发布包，双击 `科研星图.exe`。首次启动会将内嵌资源展开到当前 Windows 用户的数据目录。若窗口提示缺少 WebView2，安装提示中指定的微软运行时后重新打开。
2. 打开「星图库」→「新建星图」，例如命名为“图像分类复现”。双击画布空白处添加“准备数据”“复现基线”“分析误差”三颗星，用「连线」依次连接。之后从星图库的银河总览点课题名称即可回到这张图。
3. 点“复现基线”打开阅读卡，添加笔记和结果截图。多张图片会叠放在星点右下角。放大某张图后点「设为封面」，或点「整理顺序」拖动缩略图。
4. 点「＋ 记进展」，写下“完成第一次训练，明天核对验证集划分”，并关联“复现基线”。按 Ctrl+Enter 保存。周末打开「日志与周报」，选择周次后点「生成周报」。默认按日列出进展，也可切换成简明版。在对应记录下勾选截图即可导出带图 HTML，纯文字周报可导出 Markdown。

## 保存、备份与换电脑

桌面版将课题数据自动保存在当前 Windows 用户的 `%LOCALAPPDATA%\ResearchStarMap\Profile` 下。更新程序时先关闭旧版再打开新版，同一 Windows 用户可以继续使用已有图库。

| 想做什么 | 操作和结果 |
| --- | --- |
| 保留可继续编辑的课题 | 打开课题，选「文件」→「导出可编辑备份」。生成的 `.starmap.json` 包含该图的星点、连线、笔记、图片和已保存日志。多个课题需要分别备份。 |
| 换电脑继续写 | 在新电脑上新建并打开一张星图，选「文件」→「打开星图备份」，核对预览后确认替换。笔记引用的外部文档请一并自行复制。 |
| 保留修改过的周报稿 | 在周报窗口单独导出 HTML 或 Markdown。工作日志草稿与周报改稿保存在本机，课题备份收录的是已保存的日志。 |
| 把整张图贴进汇报 | 选「文件」→「导出全图 PNG」。交接给需要继续编辑的同事时，一并发送可编辑备份。 |

## 从源码构建

在 64 位 Windows 上打开 PowerShell，进入含 `build.ps1` 的项目目录，执行以下命令。构建脚本使用 .NET Framework 的 64 位 C# 编译器，首次构建从 NuGet 获取固定版本的 WebView2 SDK 并校验 SHA-256。校验成功的 SDK 会缓存供以后构建使用。

```powershell
.\build.ps1 -OutputFile .\dist\科研星图.exe
```

生成的桌面程序位于 `dist\科研星图.exe`。`app/` 包含界面、星图编辑器、相册和周报逻辑，`windows/` 包含桌面窗口、文件对话框和 WebView2 宿主。

随包分发的 Microsoft WebView2 SDK 组件附有微软提供的[许可与第三方声明](third-party-notices/WebView2/)。

## 运行测试

在同一项目目录中使用 Node.js 22 和本机 Edge 或 Chrome 运行测试。测试使用 Node.js 内置测试运行器。

```powershell
node --test --test-concurrency=2 tests/*.test.cjs
```

测试包括星图库读写、备份、照片排序、PNG 导出和周报配图。浏览器测试使用独立的临时用户目录。若浏览器安装在自定义位置，将环境变量 `ATLAS_TEST_BROWSER` 设置为浏览器可执行文件路径后重新运行。查看结尾的 `skipped` 数量可以确认是否有用例因找不到浏览器而跳过。
