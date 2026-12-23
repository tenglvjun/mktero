# Mktero

**English** · [简体中文](./README.zh-CN.md)

[![Test](https://github.com/tenglvjun/mktero/actions/workflows/test.yml/badge.svg)](https://github.com/tenglvjun/mktero/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/tenglvjun/mktero)](https://github.com/tenglvjun/mktero/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)
[![Zotero](https://img.shields.io/badge/Zotero-7%20%7C%208%20%7C%209%20%7C%2010-cc2936.svg)](https://www.zotero.org/)

**Read Zotero PDFs as source-linked Markdown.**

Mktero is a restartless extension for Zotero 7, 8, 9, and 10 that opens PDFs as
Markdown, formulas, tables, figures, citations, and annotations in a temporary
reading tab. A content-addressed local cache reuses results for the same PDF
and parser profile.

[Download](https://github.com/tenglvjun/mktero/releases/latest) ·
[Product page](https://mktero.com/) ·
[Documentation](#documentation) ·
[Community](#community) ·
[Support Mktero](#support-mktero)

> [!IMPORTANT]
> Mktero is in beta. Requesting an uncached conversion with the default converter
> sends the complete PDF to the Mktero service for your account. Sign in from
> `Settings -> Mktero`; no separate OCR key is required. If you choose
> [MinerU](https://mineru.net/) or [Mistral OCR 4.1](https://docs.mistral.ai/models/ocr-4-1),
> the PDF goes there instead and is not sent to Mktero. Optional section, document and
> as-you-read translation sends protected Markdown with sentence IDs directly to the AI
> provider you configure. Read
> [Privacy and data handling](./docs/privacy.md) before processing sensitive documents.

![Mktero converting, reading, and annotating an academic PDF in Zotero](./docs/assets/mktero-demo.gif)

## Features

### Reading

- In `Typography`, choose a reading theme for the page, toolbar, outline, notes list, and reader dialogs. Choose `Pure White` for black text on white. You can also adjust the body font, weight, size, line height, column width, and alignment, or hide the PDF source thumbnail. [Reading layout](./docs/reading.md#adjust-the-reading-view)
- Use the gear on the right side of the Markdown toolbar to open the Mktero pane in Zotero Settings. [Configuration](./docs/configuration.md)
- Read multi-column papers as continuous text with formulas, tables, lists, and code, with page chrome hidden. Adjacent inline formulas in an algorithm step keep separate `$…$` boundaries, with a separator preventing adjacent delimiters from joining as `$$`; ordinary text, indentation, code blocks, and genuine display formulas are left as they are. [Reading](./docs/reading.md)
- Keep formulas and their numbers together in MinerU documents. Mktero uses the PDF text and positions to verify conflicting formula numbers and recover formula tails misplaced in number tags. When conflicting numbers cannot be verified, Mktero can still typeset the formula body. Formulas that cannot be typeset remain visible as source. [Formula handling](./docs/reading.md#copy-a-formula-a-code-block-or-a-table)
- Read display formulas that start with a spaced plus or minus sign, including formulas inside lists and quotes. [Formula handling](./docs/reading.md#copy-a-formula-a-code-block-or-a-table)
- Navigate the same section hierarchy in the original, translated, and bilingual views. Jump between Markdown and its PDF source from headings, figures, citations, and search results. [Navigation](./docs/reading.md#move-around-the-document)
- Pause over figure, table, or paper references for previews that stay out of the way while you scroll or select text. [Previews](./docs/reading.md#move-around-the-document)
- Preview matched works in author–year citation groups separated by commas or semicolons, including square-bracket citations. [Reference matching](./docs/references-and-export.md#reference-matching)
- Preview numbered citations in body text and figure captions, including when a bibliography is split by sections such as Methods. [Reference matching](./docs/references-and-export.md#reference-matching)
- Copy formula LaTeX, code, or tables as Markdown or CSV from the reader. [Copy actions](./docs/reading.md#copy-a-formula-a-code-block-or-a-table)
- Restore figures from the local PDF in the background while you read, retaining shared captions (including dash-separated figure numbers) and unnumbered graphical abstracts when their original image can be verified. For MinerU, the PDF's own text layer also restores figure numbers and legends that OCR dropped, split apart, or filed under the wrong float, keeping the printed wording; when a shared legend describes a multi-row grid of lettered panels, Mktero first verifies the whole picture component and the unique legend, so a grid written `(a–f)` or `(a–i)` stays one figure without requiring a single native PDF image. Letters already attached to their own subplots stay at their original positions just outside the image boxes when the complete PDF caption, closed group, and bounded unique ownership agree; raster letters need no separate PDF text item, while moving a letter to another subplot still requires native text evidence. Conflicting groups stay intact through fallback. A short axis note printed inside a plot is confirmed against the PDF text and stays figure text: it never acts as the picture's own legend, and it leaves the reading flow only after a successful crop. A short figure title misfiled as another float's original footnote can also stay inside the crop when its complete native text, a complete shared caption, and unique, unobstructed picture ownership agree. Touching PDF glyph runs are joined for that text check; the original fragments remain traceable, and failed crops keep the text in the reading flow. A mixed chart-and-table figure requires a unique native PDF image, a complete shared caption, and pixel verification of every OCR fragment; verified vector margins stay in the crop even when the fragment count differs from the panel count. Full-width, multi-line captions remain whole, including one whose last printed word ends at a line-final hyphen that the OCR copy continues, and a numbered caption between panel rows keeps adjacent figures separate while preserving each group’s PDF layout. A complete caption misclassified as a separate body paragraph above, below, or beside a figure can also be attached once when PDF text verifies the full region and its unique owner; uncertain content stays in place. Full-region verification can normalize PDF letter spacing such as `F I G U R E` in an OCR-identified opening caption keyword; the figure number and description must still match. On two-column pages with a narrow gutter and coincident text baselines, layout bounds of independent paragraphs or complete numbered captions separate native text runs; each run is read using its own character height and baseline. This keeps adjacent body text out of the caption and avoids inventing a second caption with the same number, allowing the shared-caption grouping rules to work. Lettered panel descriptions misfiled as captions can stay inside a restored image when one native PDF image contains them and the image pixels and full external caption verify together. A single figure occupying a full page can use the unique caption at the top of the immediately following page when the panel letters agree, the caption page contains no other figure, and no body text conflicts with the association. No “See next page” notice is required; uncertain cases keep the original fragments. [Figure pipeline](./docs/figure-pipeline.md)

- Match stacked figures and neighboring columns using PDF text and position. Verified panel descriptions stay with their images even when a crop fails. Mktero also recovers missing table numbers beside verified titles and links some numbered text-only figures to their PDF regions. [Caption ownership in MinerU documents](./docs/figure-pipeline.md#caption-ownership-in-mineru-documents)

### Annotations and translation

- To mark several passages, choose `Highlight tool` or `Underline tool` in the toolbar. Drag over original text with a finger, pen, or mouse and release to save each mark. Swipe in the margins to scroll. Choose the active tool again or press Esc to exit.
- Select text in the Markdown reader and click a highlight or underline icon to save a yellow mark. Use the color circles or the comment button in the same popup. Mktero uses PDF positions and surrounding text to distinguish repeated passages. In `Translation` and on the translated side of `Bilingual`, drag across translated text and release the mouse to see the matching original. Annotation colors and comments apply to confirmed original sentences or sentence groups. An existing PDF annotation within a verified source sentence or group marks the complete translated unit and is labeled `Located by sentence`. If only the paragraph is known, choose `Annotate in original` to select the exact text. Each selection can include up to eight original blocks. The reader reports when the annotation is saved in Zotero. Use Zotero's native editor to write item or standalone notes. [Annotations and notes](./docs/annotations.md)
- Create or choose a standalone Zotero research note from `Notes` and keep using it across papers in the same library, new reading tabs, and Zotero restarts. Add source-linked passages; a dismissible prompt then invites you to write questions, critiques, or connections directly in the native note editor. Optionally expand four static thinking prompts, initially collapsed; the prompts stay out of your note's content. Open `Reread Excerpts` to revisit passages from several papers in cached Markdown, fall back to the original PDF page when needed, and record how they changed your question. [Research notes](./docs/annotations.md#read-several-papers-with-one-research-note)
- Open Zotero's native sidebar for the current paper. It shares the right side with Mktero's `Notes`: opening the sidebar temporarily hides Notes, closing it restores your previous Notes choice, and explicitly opening Notes closes the sidebar. The native notes panel currently browses notes at library level; use Mktero's `Notes` for paper-specific note work. Third-party features that require a real Zotero Reader or a PDF selection do not automatically work in Mktero. [Side panels](./docs/annotations.md#side-panels-and-saved-layout)
- Annotate text and formulas in figure captions. Selecting a translated caption in Translation or Bilingual lets you review and annotate its original. Saved annotations appear on matching caption text in Translation and on the original caption in Bilingual. Mktero can pair a saved translation with the whole caption when the protected figure label and image path match. Annotations can match Chinese text that wraps across lines on a PDF page. Cross-page selections can omit repeated, visually separate notices at page edges. Reopened PDF annotations also handle line-end hyphens in split and compound words. [Selection and matching](./docs/annotations.md#selection-text-and-matching)
- Correct paragraphs, headings, and GFM table cells while preserving the immutable OCR result. Double-click selects words by default while reading. Turn on `Double-click to correct while reading` in Mktero settings to edit with that gesture. [Corrections](./docs/annotations.md#correct-recognition-errors)
- Hover over the translation icon in the toolbar to see how many blocks are translated. Click the icon or its arrow to open the menu. Choose `Translate document` for the whole paper or turn on `Translate as I read` to translate visible and a few nearby passages when you pause. Each passage shows its status below the original in bilingual view or above it in translated view. This option starts off in each tab. Your AI provider may charge for these requests.
- After a full translation, the menu shows the language and `Retranslate document…`. To retranslate a section, choose `Translated` beside its heading. Confirm the scope before starting. Reopening the paper restores your reading position, view and language when the matching translation is available.
- Translate a section from the outline, an entire article, or selected text with your AI provider. A section includes its subsections. Read each batch as it finishes. If you cancel, reopen the paper to continue from the last saved batch. `Finish document translation` skips blocks already translated with the same settings. Both the selection translation and its matching-original popup typeset inline and display equations. Inline formulas in translated figure captions render in both `Translation` and `Bilingual`. In `Translation` and on the translated side of `Bilingual`, the popup shows the matching source sentences or sentence groups. You can copy this original text or choose `Go to original` to read it in context. `Return to translation` restores your previous view, reading position, and selection. These reading actions need no network request or retranslation. When the translation rules change, choose `Translate document` to generate a new translation. Your provider may charge for retranslation. [AI translation](./docs/reading.md#translate-with-ai)

### Library and export

- Import supported local llm-for-zotero MinerU results without an account, API key, or another upload. [Import a result](./docs/conversion.md#import-a-local-llm-for-zotero-result)
- Check references across accessible Zotero libraries, copy existing items, or import missing metadata and an optional public PDF. [References](./docs/references-and-export.md#import-references-from-markdown)
- Explore direct reference relationships in your current library through Semantic Scholar, OpenCitations, and OpenAlex. [Citation graph](./docs/references-and-export.md#explore-the-citation-graph)
- Save a portable Zotero snapshot or export corrected Markdown and figures to a folder. [Save and export](./docs/references-and-export.md#save-a-portable-snapshot)
- Preview the current reading view in Mktero with its clickable contents. Save the preview as a PDF with sidebar bookmarks, or send it to a printer. [Print](./docs/references-and-export.md#print-or-save-as-pdf)
- Export the current reading view as EPUB with formulas rendered as images for reader compatibility, preserving supported bold notation and colored frames in both formulas and tables, or batch-export snapshots, Markdown, EPUB, and Obsidian notes for a whole selection or collection tree. [EPUB](./docs/references-and-export.md#export-epub) · [Obsidian](./docs/references-and-export.md#export-to-obsidian) · [Batch](./docs/references-and-export.md#batch-export)
- See cached Markdown availability and preparation progress in the item list's local Markdown column. [Availability](./docs/conversion.md#see-which-items-already-have-markdown)

## Quick start

1. Download the latest `mktero-<version>.xpi` from [GitHub Releases](https://github.com/tenglvjun/mktero/releases/latest) and install it in Zotero.
2. Open `Settings -> Mktero` and sign in, register, or choose your own converter.
   With your own MinerU cloud key, `Parsing model` chooses `VLM` (the default) or
   `Pipeline` for MinerU cloud operations; each operation fixes it when it starts,
   so a change applies to later operations only. The hosted Mktero service picks
   its model on the server, so that setting does not apply to it.
   In `Conversion`, choose `Recognition language` and `Enable OCR` for MinerU
   cloud or `Text recognition` for a self-hosted service.
   Choose `⋯ → Adjust parsing for this PDF…` to try
   another setting on one paper. [Parsing settings](./docs/conversion.md#mineru-cloud-parsing-model)
3. Open a PDF and click the Mktero toolbar icon, or right-click it and choose `Read as Markdown with Mktero`.
4. Follow the conversion progress, then read with the outline, find, previews, and source links. A valid cache skips remote conversion.

For requirements, installation steps, and converter setup, see [Getting started](./docs/getting-started.md).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Getting started](./docs/getting-started.md) | Requirements, installation, and your first PDF |
| [Reading](./docs/reading.md) | Navigation, source links, copying, layout, and translation |
| [Annotations, notes, and corrections](./docs/annotations.md) | PDF annotations, Zotero notes, and recognition fixes |
| [References and export](./docs/references-and-export.md) | Reference import, citation graphs, snapshots, and export |
| [Conversion and local cache](./docs/conversion.md) | Converters, quotas, batch preparation, imports, and cleanup |
| [Configuration](./docs/configuration.md) | Every setting and its default |
| [Privacy and data handling](./docs/privacy.md) | What is sent, where it is stored, and what syncs |
| [Limitations](./docs/limitations.md) | Supported PDFs, navigation, and resource limits |
| [Figure pipeline](./docs/figure-pipeline.md) | How figures are rebuilt from the local PDF |
| [Development](./docs/development.md) | Build, test, browser preview, and regression corpora |

The [workflow index](./docs/workflows.md) links to each task.

## Privacy

- An uncached conversion with the default converter sends the complete PDF to the
  Mktero service for your account. Before reusing a hosted cache, a lightweight
  lookup sends only the PDF SHA-256, byte size, and content type, without PDF
  bytes or conversion-quota use. The service stores an account-linked PDF
  identity and parser route. A changed model can require another conversion
  and PDF upload; a retained matching result can be reused.
  Hosted result ZIPs expire after a configurable idle period of 14 days by default.
- Choosing MinerU cloud, a local MinerU service, or Mistral sends the complete PDF
  there. Direct MinerU cloud requests include the model, OCR flag and optional
  language. Self-hosted MinerU receives the OCR mode. Per-PDF choices stay unencrypted in the Zotero profile.
- Local llm-for-zotero imports leave the source cache unchanged and save a separate,
  unencrypted copy and import selection. Import and local reopening upload neither
  the PDF nor the result. If all local content is missing, a later ordinary open may
  upload the PDF; an explicit reparse may also upload it. Import failure, corruption,
  read errors, or cancellation do not trigger conversion.
- Credentials, cached Markdown and figures, raw MinerU results without the PDF,
  corrections, translations and their sentence mappings, each paper's reading position, view and translation language, local annotations pending PDF sync,
  and annotation keys for grouped selections stay unencrypted in the Zotero
  profile. Mktero does not sync them.
- In a personal library, you can opt in to syncing completed full-document translations through Zotero file sync. Mktero can read matching attachments already on this computer with the setting off. See [Sync completed translations](./docs/reading.md#sync-completed-translations).
- The research-note preference stores only the library ID and note key in the
  local Zotero profile, unencrypted. Mktero neither sends nor syncs this
  preference. The note remains an ordinary Zotero note, saved and synced by
  Zotero according to your settings.
- Sign-in sends your email and password; registration also emails a verification
  code. Tokens stay in the profile. The account pane reads your profile, conversion
  counts, and supported daily quota; the service keeps account-linked usage
  aggregates for operation and capacity planning. Pending local batches are not uploaded.
- Version reporting on sign-in, token refresh, and background heartbeat sends only
  the extension version to Mktero. It carries no device fingerprint or hardware,
  operating-system, or IP-derived identifier, runs no third-party analytics, stays
  off requests to your other providers, and is not part of your account profile.
- Daily reading-activity totals (reader tabs opened, distinct PDFs opened and how
  many were scrolled or read past halfway, plus counts of annotations, exports,
  and translations) go to Mktero, so the operator can tell whether a conversion
  was actually read. They carry no paper identifier, title, path, or text, and
  they are sent only while the hosted Mktero converter is selected: choosing your
  own MinerU or Mistral service stops them immediately.
- Reference, citation, and translation requests are bounded and local-first. Logs
  never contain API tokens, presigned URLs, PDF bytes, or authenticated responses.

Full details, including local import retention and the complete data tables, are in
[Privacy and data handling](./docs/privacy.md).

## Development

Use the Node.js version in [`.node-version`](./.node-version), currently
`24.15.0`. Node.js 25 is outside the supported dependency range.

```bash
npm ci
npm run check
npm test
npm run build
```

See [Development](./docs/development.md) for the browser preview and regression corpora.

## Community

Usage questions can go to the QQ group, WeChat, or
[Discord](https://discord.gg/uyxmxah2sh). Share ideas, reading workflows, and beta
feedback in [GitHub Discussions](https://github.com/tenglvjun/mktero/discussions).
Report reproducible bugs in [GitHub Issues](https://github.com/tenglvjun/mktero/issues).

Use `Help > Report a Mktero Problem…`, the `Report a problem` button on a failed
conversion, or `⋯ > Report a problem` in a Mktero tab to copy or save a redacted
diagnostic file on this computer. Nothing is uploaded; paste the file into an
issue or send it to the group. Keep API keys, credentials, private PDF contents,
and other sensitive data out of QQ, WeChat, Discord, issues, pull requests, and logs.

Pull requests are welcome. For runtime behavior changes, run the complete
verification commands above and include tests for the affected behavior.

QQ is a group: scan the code, or search `616518076` in QQ.

<table>
  <tr>
    <td align="center" width="220">
      <img src="./docs/assets/qq-group.png" width="180" alt="QR code for the Mktero QQ group, number 616518076"><br>
      <b>QQ</b>
    </td>
    <td align="center" width="220">
      <img src="./docs/assets/wechat.png" width="180" alt="WeChat QR code for the Mktero maintainer"><br>
      <b>WeChat</b>
    </td>
  </tr>
</table>

## Support Mktero

If Mktero makes reading papers easier for you, consider buying me a coffee.
Your support helps with ongoing development, maintenance, and hosting costs.

### Support via Ko-fi

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/tenglvjun)

### Support via WeChat Pay

<img src="./docs/assets/wechat-pay.jpg" width="180" alt="WeChat Pay QR code to support Mktero">

## License

[MIT](./LICENSE) © 2026 Tony
