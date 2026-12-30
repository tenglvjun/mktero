# <img src="./ui/icons/mktero.svg" width="40" align="top" alt=""> Mktero

[![Latest release](https://img.shields.io/github/v/release/tenglvjun/mktero?label=)](https://github.com/tenglvjun/mktero/releases/latest)
[![Zotero 7–11](https://img.shields.io/badge/Zotero-7%E2%80%9311-cc2936.svg)](https://www.zotero.org/)
[![Test](https://github.com/tenglvjun/mktero/actions/workflows/test.yml/badge.svg)](https://github.com/tenglvjun/mktero/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

**English** · [简体中文](./README.zh-CN.md)

Mktero is an open-source Zotero extension for **reading PDFs as Markdown**.
It reflows multi-column papers into a single column and links passages, equations, and figures back to their original PDF pages.

[**Download**](https://github.com/tenglvjun/mktero/releases/latest) ·
[Install](#quick-start) ·
[Demo](https://mktero.com/) ·
[Docs](#documentation) ·
[Contribute](#contributing)

> [!IMPORTANT]
> Mktero is in beta. If there's no reusable result, conversion sends the **entire PDF** to your selected service (Mktero by default).
> Optional translation sends text directly to the AI provider you configure. [Privacy and data handling](./docs/privacy.md)

![Opening a paper in Zotero, reading it as Markdown, and highlighting a passage](./docs/assets/mktero-demo.gif)

## Quick start

1. Download `mktero-<version>.xpi` from the [latest release](https://github.com/tenglvjun/mktero/releases/latest).
2. In Zotero Desktop 7–11, open `Tools → Plugins`. From the gear menu, choose `Install Plugin From File…` and select the XPI.
3. In `Settings → Mktero → Conversion`, sign in or register for Mktero's hosted service (no separate OCR key needed). You can also choose MinerU cloud, self-hosted MinerU, or Mistral OCR. [Converter setup](./docs/conversion.md#choose-a-converter)
4. Right-click a downloaded PDF attachment and choose `Read as Markdown with Mktero`, or click the Mktero icon in the PDF reader toolbar. When Mktero rebuilds Markdown from a saved MinerU cloud result, the tab shows local preparation and figure restoration progress.

**Offline import.** If llm-for-zotero has already parsed the paper, enable local caching and right-click the PDF to choose `Import parsed result from llm-for-zotero…`. Supported MinerU results need no account, API key, or upload. [Local import guide](./docs/conversion.md#import-a-local-llm-for-zotero-result)

## Features

- **Check a quote** by selecting it and choosing `View in PDF`. If the paper has cached Markdown, select text in the PDF and choose `Open in Markdown` to jump back.
- **Compare a passage with its source** by opening the optional PDF panel in the reader toolbar. It shows Markdown beside the PDF, outlines mapped blocks on the page, and jumps to a block's Markdown when its blue outline is clicked. Page controls navigate passages that cross pages.
- **Preview figures, tables, and citations** by hovering over their references. Figure and table captions follow your reading settings. Mktero can rebuild figures from the local PDF as you read.
- **Highlight, underline, and comment** in Markdown. Drag across inline formulas with roots and scripts, or select a display equation together with the text around it. When a chart interrupts a paragraph, Mktero can locate each mapped region separately. It saves a cross-page selection as one Zotero PDF annotation per page, grouped independently of earlier marks. You can also add the selection directly to a note with a source link for each page. If Mktero cannot locate the entire selection, the mark stays local for a retry.
- **Collect excerpts from several papers** in one pinned Zotero research note. Each excerpt includes a citation and a link to its page.
- **Read in two languages.** Translate a selection, a section, or the entire paper. You can also enable `Translate as I read`. Bilingual view aligns both captions under each figure and matches the font size and line spacing of paired table captions. Select translated text to see the original passage.
- **Export corrected Markdown** with figures, save a Zotero snapshot, or export to EPUB, PDF with bookmarks, or Obsidian.

## Privacy

- **Hosted cache checks** use only the PDF's SHA-256, byte size, and content type. The check costs no conversion quota. Mktero stores the PDF identifier and parser choice with your account. Hosted result ZIPs expire after 14 idle days by default.
- **AI translation** sends selected text or protected Markdown with block and sentence IDs to your provider. `Translate as I read` is off by default in each tab. Enabling it can send visible and nearby passages. After a rule update, you must request a new full-document translation to replace an outdated result. Your provider may charge for these requests.
- Mktero stores credentials, raw MinerU results, cached Markdown and figures, corrections, translations, reading positions, and pending annotations **unencrypted in your Zotero profile**. Zotero handles sync for notes, PDF annotations, and optional full-document translation attachments.
- Mktero reports the **extension version** at sign-in, token refresh, and during background heartbeats. It sends daily reading totals only while the hosted converter is selected. These counts exclude paper identifiers and content.

For citation lookups, local retention, and sync settings, see [Privacy and data handling](./docs/privacy.md#data-tables).

## Documentation

| Topic | Guides |
| --- | --- |
| Setup | [Getting started](./docs/getting-started.md) · [Conversion and local cache](./docs/conversion.md) · [Configuration](./docs/configuration.md) |
| Reading | [Navigation and translation](./docs/reading.md) · [Annotations, notes, and corrections](./docs/annotations.md) |
| Library | [References and export](./docs/references-and-export.md) · [Workflow index](./docs/workflows.md) |
| Data and limits | [Privacy and data handling](./docs/privacy.md) · [Limitations](./docs/limitations.md) |
| Internals | [Figure pipeline](./docs/figure-pipeline.md) · [Development](./docs/development.md) |

## Contributing

**Bug reports** should include your Zotero and Mktero versions, steps to reproduce the problem, and the expected and actual results. [GitHub Issues](https://github.com/tenglvjun/mktero/issues)

In Zotero, `Help → Report a Mktero Problem…` lets you copy or save a redacted diagnostic report locally. Review it before sharing. Keep API keys, credentials, and private paper content out of public reports, chats, and pull requests.

**Pull requests** for code, tests, and documentation are welcome. For runtime changes, add tests for the affected behavior and run the checks below. Keep both READMEs and their English and Simplified Chinese guides in sync.

### Development

Mktero uses JavaScript and esbuild. Run these commands from the repository root with the Node.js version pinned in [`.node-version`](./.node-version).

```bash
npm ci
npm run check
npm test
npm run build
```

Install `build/mktero-<version>.xpi` in Zotero to try your changes. To test the reader in a browser with a sample paper, run `npm run build:preview` and serve `build/preview/` locally.

[Repository map](./AGENTS.md#repository-map) · [Browser preview](./docs/development.md#browser-preview) · [Development guide](./docs/development.md)

## Community

Share ideas and reading workflows in [GitHub Discussions](https://github.com/tenglvjun/mktero/discussions) or ask for help on [Discord](https://discord.gg/uyxmxah2sh).

| QQ group (616518076) | Maintainer on WeChat |
| :---: | :---: |
| <img src="./docs/assets/qq-group.png" width="180" alt="QR code for Mktero QQ group 616518076"> | <img src="./docs/assets/wechat.png" width="180" alt="WeChat QR code for the Mktero maintainer"> |

## Support Mktero

Your support helps cover development, maintenance, and hosting costs.

[![Support Mktero on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/tenglvjun)

**Support via WeChat Pay**

<img src="./docs/assets/wechat-pay.jpg" width="180" alt="WeChat Pay QR code to support Mktero">

## License

[MIT](./LICENSE) © 2026 Tony
