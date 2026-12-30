# <img src="./ui/icons/mktero.svg" width="40" align="top" alt=""> Mktero

[![最新版本](https://img.shields.io/github/v/release/tenglvjun/mktero?label=)](https://github.com/tenglvjun/mktero/releases/latest)
[![Zotero 7–11](https://img.shields.io/badge/Zotero-7%E2%80%9311-cc2936.svg)](https://www.zotero.org/)
[![测试](https://github.com/tenglvjun/mktero/actions/workflows/test.yml/badge.svg)](https://github.com/tenglvjun/mktero/actions/workflows/test.yml)
[![许可证：MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

[English](./README.md) · **简体中文**

Mktero 是一款开源 Zotero 插件，让你**用 Markdown 阅读 PDF**。
多栏论文会重排成单栏正文，点击段落、公式或图表的来源链接就能跳回 PDF 原页。

[**下载 XPI**](https://github.com/tenglvjun/mktero/releases/latest) ·
[快速开始](#快速开始) ·
[在线预览](https://mktero.com/) ·
[文档](#文档) ·
[参与贡献](#参与贡献)

> [!IMPORTANT]
> Mktero 目前处于 Beta 阶段。没有可复用的转换结果时，插件会把**完整 PDF** 发送到你选择的转换服务（默认为 Mktero）。
> 使用翻译功能时，待译文本会直接发送给你配置的 AI 服务商。[数据与隐私](./docs/privacy.zh-CN.md)

![在 Zotero 中打开论文，以 Markdown 阅读并高亮一段文字](./docs/assets/mktero-demo.gif)

## 快速开始

1. 从 [GitHub Releases](https://github.com/tenglvjun/mktero/releases/latest) 下载最新的 `mktero-<version>.xpi`。
2. 在 Zotero 桌面版（7 至 11）中打开 `工具 → 插件`，从齿轮菜单选择 `从文件安装插件…`，再选中下载的 XPI 文件。
3. 打开 `设置 → Mktero → 转换`。登录或注册账号即可使用 Mktero 托管转换，无需单独申请 OCR 密钥。也可以选择 MinerU 云端、自部署 MinerU 或 Mistral OCR。[转换服务设置](./docs/conversion.zh-CN.md#选择转换服务)
4. 右键单击已下载的 PDF 附件，选择 `使用 Mktero 阅读 Markdown`，或在 PDF 阅读器工具栏点击 Mktero 图标。使用本地保存的 MinerU 云端结果重建 Markdown 时，标签页会显示文档准备和图表恢复进度。

如果你已用 llm-for-zotero 解析过论文，可以**离线导入**受支持的 MinerU 结果。启用本地缓存后，右键单击 PDF，选择 `从 llm-for-zotero 导入解析结果…`，无需账号、API 密钥或再次上传。[导入本地结果](./docs/conversion.zh-CN.md#导入-llm-for-zotero-本地结果)

## 核心能力

- **核对原文**时，选中段落并点击 `在 PDF 中查看`。已有 Markdown 缓存时，也可以在 PDF 中选中文字，选择 `在 Markdown 中打开`。
- 阅读时可在工具栏按需打开 **PDF 对照面板**，Markdown 在左、PDF 在右。PDF 上会框出当前页所有已映射的识别块，点击蓝框即可跳转并高亮对应的 Markdown 段落；跨页段落可切换来源页。
- **预览图表和文献**只需将鼠标停在引用处。图注和表题随阅读排版调整。阅读时，Mktero 还会在后台从本地 PDF 恢复图组。
- **高亮、下划线和评论**都可以在 Markdown 中添加。选区可包含带根号或上下标的行内公式，也可以把行间公式和前后正文一起选中。图表隔开同一段文字时，Mktero 可按原文区域分别定位。跨页选区在 Zotero 中每页保存一条 PDF 注释，独立成组。也可以直接将选区添加至笔记，每页都带有回到原文的链接。若无法定位完整选区，标记会保留在本地，可重试同步。
- **固定一篇 Zotero 研究笔记**，就能收集多篇论文的摘录，每条摘录都带有引用和页码链接。
- **双语对照阅读**时，两种语言的图注在同一张图下方对齐，配对的表题使用相同的字号和行距。选中译文即可查看对应原文。你可以翻译选区、章节或全文，也可以开启 `跟随阅读翻译`。
- 校对识别错误后，可**导出带图片的 Markdown**，也可以保存 Zotero 快照，或导出 EPUB、带书签的 PDF 和 Obsidian 笔记。

## 数据与隐私

- **查询托管缓存**时只发送 PDF 的 SHA-256、字节大小和内容类型，不占转换额度。服务端保存与账号关联的 PDF 标识和解析模型。托管结果 ZIP 默认在闲置 14 天后删除。
- **AI 翻译**会把选中文字或带内容块和原句编号的受保护 Markdown 发给你配置的服务商。`跟随阅读翻译` 在每个标签页默认关闭，开启后可能发送当前可见及附近的待译段落。翻译规则更新后，需主动发起全文翻译才能更新旧译文。服务商可能对这些请求收费。
- 凭据、MinerU 原始结果、缓存的 Markdown 和图片、校对、译文、阅读位置及待同步的注释均**未加密地保存在 Zotero 配置文件中**。笔记、PDF 注释和可选的完整译文附件由 Zotero 按设置同步。
- 登录、刷新令牌和后台心跳时，Mktero 会上报**插件版本**。仅在选择托管转换时上报每日阅读活动计数，计数不含论文标识和正文。

文献查询、本地保留和同步规则见[数据与隐私](./docs/privacy.zh-CN.md#数据表)。

## 文档

| 主题 | 指南 |
| --- | --- |
| 安装与配置 | [快速上手](./docs/getting-started.zh-CN.md) · [转换与本地缓存](./docs/conversion.zh-CN.md) · [配置](./docs/configuration.zh-CN.md) |
| 阅读 | [导航与翻译](./docs/reading.zh-CN.md) · [注释、笔记与校对](./docs/annotations.zh-CN.md) |
| 文库 | [参考文献与导出](./docs/references-and-export.zh-CN.md) · [工作流索引](./docs/workflows.zh-CN.md) |
| 数据与限制 | [数据与隐私](./docs/privacy.zh-CN.md) · [当前限制](./docs/limitations.zh-CN.md) |
| 实现原理 | [图组恢复流程](./docs/figure-pipeline.zh-CN.md) · [开发](./docs/development.zh-CN.md) |

## 参与贡献

**报告问题**时，请附上 Zotero 和 Mktero 的版本、复现步骤、预期结果和实际结果。[GitHub Issues](https://github.com/tenglvjun/mktero/issues)

在 Zotero 中选择 `帮助 → 报告 Mktero 问题…`，即可在本机复制或保存脱敏诊断文件。分享前请检查文件内容，避免在公开报告、聊天或 Pull Request 中贴出 API 密钥、其他凭据或私密论文内容。

欢迎通过 **Pull Request** 改进代码、测试和文档。修改运行时行为时，请补充相应测试并运行下方的检查命令。更新文档时，请同步维护中英文 README 和对应指南。

### 开发

Mktero 使用 JavaScript 和 esbuild。请使用 [`.node-version`](./.node-version) 指定的 Node.js 版本，在仓库根目录运行以下命令。

```bash
npm ci
npm run check
npm test
npm run build
```

将构建出的 `build/mktero-<version>.xpi` 安装到 Zotero 即可试用。想在浏览器中用示例论文测试阅读器，可以运行 `npm run build:preview`，再用本地静态文件服务器打开 `build/preview/`。

[仓库结构](./AGENTS.md#repository-map) · [浏览器预览](./docs/development.zh-CN.md#浏览器预览) · [开发指南](./docs/development.zh-CN.md)

## 社区

欢迎在 [GitHub Discussions](https://github.com/tenglvjun/mktero/discussions) 分享想法和阅读工作流，也可以在 [Discord](https://discord.gg/uyxmxah2sh) 交流使用问题。

| QQ 用户群（616518076） | 维护者微信 |
| :---: | :---: |
| <img src="./docs/assets/qq-group.png" width="180" alt="Mktero 用户群二维码，群号 616518076"> | <img src="./docs/assets/wechat.png" width="180" alt="Mktero 维护者的微信二维码"> |

## 支持 Mktero

你的支持将用于项目开发、维护和托管费用。

[![通过 Ko-fi 支持 Mktero](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/tenglvjun)

**通过微信支付支持 Mktero**

<img src="./docs/assets/wechat-pay.jpg" width="180" alt="支持 Mktero 的微信收款码">

## 许可证

[MIT](./LICENSE) © 2026 Tony
