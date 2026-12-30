# Reading

[English](./reading.md) · [简体中文](./reading.zh-CN.md) · [Back to README](../README.md)

Mktero reflows OCR output, multi-column text, formulas, tables, figures, lists, and code into a continuous reading document. This page covers navigation, the PDF source, copying, reading controls, and optional AI translation.

Adjacent inline formulas in algorithm steps render separately, preserving their boundaries without changing the algorithm's text, indentation, or ordinary code.

## Move around the document

- Use `Headings` in the left column for the outline, or `Figures` for the figure/table index.
- The original, translated, and bilingual views share the section hierarchy. PDF bookmarks refine the levels of matching headings. When a heading is missing from the conversion, Mktero can restore an outline entry if the PDF text and source map identify its location. The entry jumps to the first mapped content of that section. If a translated label is unavailable, the outline can display the printed title.
- Open previews of citations, author affiliations, figures, and tables without leaving the reader.
- Press `Cmd/Ctrl+F` to find text in the body.
- Choose `Highlight tool` or `Underline tool` beside Search, then drag over original text. Release to save each mark. Swipe in the margins to scroll. Choose the active tool again or press Esc to resume ordinary selection. [Annotations and notes](./annotations.md)
- Watch the thin progress bar at the bottom of the reading pane. It appears when the document is long enough to scroll and is hidden in focus mode.

To preview a figure, table, or cited paper, hold the pointer steady over its reference in the body for 450 ms. Quick passes, holding a mouse button, dragging to select text, or an existing body text selection prevent automatic previews. Moving away before a preview opens cancels the wait.

Move into the preview to keep it open; leaving both the reference and preview closes it after about 200 ms. Scrolling the body closes the preview and cancels any pending opening; a fresh, steady mouse hover is needed to open one again. Press `Esc` to close a preview without it automatically reopening on the same reference. Clicking to jump and keyboard controls remain available.

After a jump, use the arrows at the start of the toolbar to return or go forward. The keyboard shortcuts are:

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Back | `Alt+Left` | `Cmd+[` |
| Forward | `Alt+Right` | `Cmd+]` |

Either platform's shortcuts work on both. [History details](#move-around-the-document-1) explain which jumps are recorded and when history clears.

## Go between Markdown and the PDF

OCR mappings connect Markdown blocks to physical PDF pages and regions. Reliable source links take text, formulas, tables, and figures back to the PDF; `Copy with source` copies a passage with its source link. Ambiguous matches do not receive a guessed location.

To go from the PDF to Markdown:

1. Select text in Zotero's PDF reader. If that PDF already has a readable cache, choose `Open in Markdown`.
2. A unique overlapping source region opens its Markdown paragraph. If no region overlaps, a passage found in exactly one cached paragraph can still open it.
3. If that passage has a complete translation, an `Original` view switches to `Bilingual`. An existing `Translation` or `Bilingual` view stays as it is; no translation request starts.

The `PDF source thumbnail` shows a live PDF crop of the current paragraph. Switch it off in `Typography` (`Aa`) to hide it immediately, even if a crop is still rendering.

Open `Compare with the PDF` in the reader toolbar to show the source page beside Markdown. Mktero outlines every mapped region on the displayed page and follows the current reading position. Click an outline to jump to and highlight its Markdown passage. Use the page controls for paragraphs mapped across pages. A status message distinguishes a direct paragraph match from the nearest previous source location.

When layout evidence, page coordinates, and Markdown ranges agree, Mktero rebuilds figures from the local PDF. A background worker replaces placeholders in place, so slow restoration does not block reading; see the [figure pipeline](./figure-pipeline.md).

## Footnotes and article information

In MinerU results, footnotes appear as small, muted quoted text near the paragraph that cites them. You can search, annotate, translate, and copy them. Click a mark labeled `Go to footnote` to reach its footnote, or the mark at the start of the footnote to return; both jumps enter reading history.

Metadata outside the main reading text appears in collapsed sections:

| Section | Content |
| --- | --- |
| `Article information` | Affiliations, contact and contribution notes, funding, dates, and a journal's first-page sidebar, below the title and author line |
| `Author biographies` | Author biographies after the references |
| `Reporting summary` | A Nature reporting summary |
| `Chart data` | Data read from a chart by a self-hosted MinerU service's high-effort tier; tables remain tables |

This leaves the title, authors, and abstract on the first screen. Sections start collapsed each time the document opens. Click their header button, or use `Enter` or `Space`, to expand them; search results, annotations, and other jumps into a section expand it first. Headings inside a section stay out of the outline.

## Copy a formula, a code block, or a table

Mktero reads the contents of a paired display formula as TeX, including leading plus and minus signs. Formulas inside list items and quotes keep their place, and math delimiters in code stay literal.

In MinerU documents, Mktero keeps formulas and their numbers together, including numbers printed at the lower right. A formula tail misplaced in a number tag is restored only when a separate number and the PDF's text and positions confirm it. When a formula ends in conflicting numeric tags, Mktero uses the number it can verify next to the formula in the PDF. If it cannot verify one, it typesets the body without the numbers and preserves the tags in the Markdown source. Repeated identical numbers render once. Formulas that still cannot be typeset remain visible as source.

Point at a display formula or table to show its copy actions in the top corner. Code blocks have a copy action in their toolbar.

| Content | Action | Clipboard text |
| --- | --- | --- |
| Display formula | `Copy LaTeX` | Standard Markdown: a `$$` block containing the rendered formula's TeX, including Mktero's OCR repairs |
| Code block | `Copy code` | The code block's text |
| Table | `Copy as Markdown` | A Markdown table |
| Table | `Copy as CSV` | Comma-separated rows with plain-text cells |

Formula copy and table `Copy as Markdown` also include HTML, so pasting into a Zotero note keeps the formula or table. A Markdown editor that renders TeX math also displays the formulas.

Use `Cmd/Ctrl+C` for a passage as standard Markdown, with formulas as inline `$…$` or `$$` blocks. A passage containing formulas or a table also includes HTML for a Zotero note; a passage without either is text only. `Copy with source` in the selection menu makes a quote with Markdown math and a source link, which pastes into a Zotero note with typeset formulas and a working link.

These actions read only the rendered document. They send nothing and do not change cached OCR Markdown, corrections, or comments. [Copy details](#copy-a-formula-a-code-block-or-a-table-1) cover table conversion, selections inside formulas and cells, and other applications.

## Adjust the reading view

Open `Typography` (`Aa`) in the toolbar to choose:

- The text font and a body size from 14 to 28 px. Open the font list and select a font to apply it immediately to the current reading view.
- `Body weight` defaults to 400. If text looks thin, try 500 or 600. Some fonts look the same at adjacent weights.
- `Reading theme` defaults to `Auto`, which switches between Soft White and Dark Gray with the system. You can also choose a fixed theme of Soft White, Pure White, Snow, Sepia, or Dark Gray. Pure White gives you black text on white.
- Tight, standard, or loose line height.
- A narrow, standard, or wide column.
- Left alignment, the default, or justified body text.
- `PDF source thumbnail`, on by default.

Single-line figure and table captions are centered. When a caption wraps, it follows the body text alignment, with the last line aligned to the left. In reading areas 720 px wide or narrower, wrapped captions align left. Captions in hover previews always align left.

In `Bilingual`, a paired translation sits just below the original figure caption. The two captions share a starting edge, font size, and line spacing, even when one fits on a single line. A blue line marks the translation.

In bilingual view, one caption may sit inside the table and the other outside it. When Mktero can match both to the same table, they share a font size, line spacing, and color, with both table numbers in bold. Hover over the number outside the table to preview it.

The reader toolbar and both side panels use a slightly darker shade of the page color. Toolbar menus, search, and dialogs opened from the reader follow the reading theme. These include the PDF parsing settings, problem report, citation graph, and print preview. The preview shows white paper to match the printed page. Zotero's native sidebar and note editor follow Zotero's appearance. Figures and PDF crops keep their original colors.

Theme and weight apply immediately across open Markdown tabs and carry over to new ones. They work in the original, translation, bilingual view, and saved snapshots.

The column follows the window width up to the chosen maximum; text, figures, tables, and code share that width. The same options are available in [Configuration](./configuration.md), which lists their defaults and width limits.

Click the gear on the right side of the toolbar to open the Mktero pane in Zotero Settings.

`Focus mode` hides the side panels and the progress bar. It also hides the back and forward buttons, the citation graph, the settings gear, `Save and export`, and `⋯`. Use `Exit focus mode` or press `Escape` to leave. If a reader menu or search is open, `Escape` closes it first.

## Translate with AI

### Translate a section or the article

1. Configure and enable AI translation in [Mktero settings](./configuration.md).
2. In the outline, hover over a heading or focus it with the keyboard. Choose `Translate` beside it. Clicking the heading itself jumps to the section. Click the translation icon or its arrow in the toolbar to open the menu. Choose `Translate this section` or `Translate document`. Hover over a section action to see the heading.
3. The selected range includes the heading, its text and its subsections up to the next heading at the same or a higher level. The first translation opens in `Bilingual`. Untranslated passages appear once in the original language, including in `Translation`.
4. Choose `Continue` on a parent section to translate its remaining blocks, or `Finish document translation` for the rest of the article. With the same source and AI settings, both skip successful blocks. Failure navigation covers only failed requests.

The thin bar below the toolbar shows progress for the current request. Hover over `Cancel` to see the block count. When a manual section or document translation finishes, a brief message appears at the bottom of the reading pane. Hover over the translation icon to see how many blocks are translated across the document.

Mktero requests the batch containing your current passage first when it needs translation. You can read each batch as soon as Mktero checks the returned IDs and Markdown. Batches can finish in any order. The reader keeps the passages in article order and respects your chosen view. While you select text, check the original or edit a comment, the progress bar keeps updating and the text waits to refresh.

Use `Cancel` to stop. You can keep reading the latest visible translation in this tab. Reopening the paper loads the last progress saved on this computer. Choose `Continue` or `Finish document translation` to resume. If saving fails, the reader shows a warning and you can keep reading in the open tab.

Reopening a paper restores your reading position, view and selected translation language, including partially translated papers. If the matching translation is unavailable, the paper opens in `Original`. You can switch views and read a saved translation without starting an AI request.

Open the toolbar translation menu to check the progress for the selected language. Once the entire document is translated, the menu shows the language and `Retranslate document…` wherever you are in the paper. Choose `Translated` beside a heading to view or retranslate that section. The confirmation shows the language and whether the section includes subsections. Confirming sends that range to your provider again and may incur charges. You can read the previous translation while waiting or after cancellation or failure.

The language menu opens existing translations and section progress locally. Choosing `Translate document into` a new language starts a full translation. When a section covers all translatable blocks, the action is labeled `Translate document`. You can use selection, document or as-you-read translation even without an outline.

Mktero groups the article into bounded Markdown batches, protects formulas, citations, links, code, images, and structural placeholders, and runs at most five requests concurrently. A reference list is left untranslated from its heading until the next heading of the same or a higher level, so back matter a journal sets after the references, such as Acknowledgements, Author contributions, or Data availability, is still translated. Cache and correction rules are in [translation details](#translate-with-ai-1).

### Translate as I read

Open the translation menu in the toolbar and click anywhere on the `Translate as I read` row. A check mark means it is on for this tab. It starts off each time you open a paper. When the document is complete or only failed blocks remain, it turns off and the option disappears. With no translation yet, the first verified result opens in `Bilingual`. You can keep reading in `Bilingual` or `Translation`.

Each pending passage has its own indicator. A clock means `Queued for translation` and a spinner means `Translating…`. In `Bilingual` view, the indicator sits in the translation block below the original and the translation fills that space when it arrives. In `Translation` view, a short indicator appears above the original so you can keep reading until the translation replaces it.

After you pause for 600 ms, Mktero sends visible untranslated blocks to your AI provider first. It may include up to two blocks in the next screen and two in the half screen above. These requests may incur charges. A table or list counts as one whole block. The reader keeps sentences that span a display equation together. Each round uses at most two batches. If more visible text remains, another round can finish it while you stay there. To retry a failed passage, request its section or finish the document manually.

Moving to another tab or window pauses new requests. Return to resume. To stop, turn the option off in the same menu or choose `Original`. Starting a manual section or document translation, changing language or provider settings, editing a correction, reparsing or closing the tab also turns it off. You can reuse saved progress the next time you open the paper.

### Sync completed translations

On the computer where you translate, turn on **Sync completed translations with Zotero** under **General** in Mktero settings. This is off by default and requires Zotero file sync in your personal library. Finish a full-document translation or reopen a paper with a matching saved translation. Zotero syncs the separate `Mktero Translation` attachment. A completed retranslation updates the existing attachment for that source and language. After the update, Mktero moves any verified duplicate copies to the Zotero Trash.

After Zotero downloads the attachment file, reopen the same PDF in Mktero on the second computer. An available matching attachment takes priority over the local translation cache under **Translation**, even with the setting off. You can check the original sentences without configuring an AI provider on that computer. If the attachment is unavailable, Mktero can still show a matching local translation from its cache.

Turning off this setting stops Mktero from writing translation attachments or requesting their downloads. Zotero continues to sync existing attachments according to its own settings. With the Mktero setting on, reopening can fill a missing attachment from the local cache. To remove a synced copy, turn off the setting on devices using it and delete that translation attachment in Zotero.

### Translate a selection

1. Select a term or passage in `Original`, or on the source side of `Bilingual`.
2. Choose `Translate selection` at the end of the selection popup's action row. A compact panel expands below it for loading, results, or errors.
3. With a streaming provider, text appears as it arrives and you can still cancel. A non-streaming provider shows the result when finished.
4. The result typesets inline formulas, fractions and numbered equations. Wide equations scroll horizontally within the popup. After success, use `Translate selection again` or `Copy selection translation` to copy plain text.

`Automatically translate Markdown selections` is off by default. When enabled, a stable selection starts one bounded request after a short delay. Selection translation is unavailable on the translated side of `Bilingual`, in `Translation`, and in saved HTML snapshots.

Each request sends only the selected text to your configured AI provider and may incur provider usage costs. The result stays in the popup: it does not change Markdown or comments and does not enter the full-document translation cache.

### See the original behind a translation

Select even one word in a reliably aligned translation to look up the **original sentence** it came from. For section, document and as-you-read translation (v9), Mktero assigns a short ID to each sentence, sentence group or whole block before sending it to your AI provider. Mktero checks the returned IDs, protected markers and Markdown structure, then matches each translation to its source locally. This mapping identifies the source passage. Translation accuracy and word-by-word correspondence still require your judgment.

Dotted identifiers such as section numbers, model versions and decimals stay together during segmentation. When a sentence boundary is uncertain, Mktero conservatively groups the nearby sentences rather than discarding the other mappings in the block. Selecting any part of that translation shows the complete corresponding source group, labeled `Original for this selection (includes a sentence group)`. The reader does not infer a sentence match inside the group. Lists and table cells keep their own boundaries; structures that cannot be safely aligned still require whole-block access.

In `Translation` and on the translated side of `Bilingual`, drag to select text. When you release the mouse, the selection toolbar opens with the matching original beneath it. Selecting part of a translated sentence shows the complete source sentence or group. You can select across paragraphs, list items and table cells. Long passages scroll inside the popup. The original keeps its inline formulas and any display equations that the selection crosses.

- Click `Add highlight` or `Add underline` to save a yellow annotation on the matching original. Choose a color circle or add a comment in the same popup. Saving a comment directly from the selection creates a yellow highlight. Each annotation can cover up to eight original blocks.
- Use `Add to Note` to insert the original into an open Zotero note when its PDF position can be found. When source information is available, you can also open the PDF location or copy with a source link.
- The copy icon below the result copies the displayed original. To copy the selected translation, use the usual keyboard copy shortcut while the reader selection is active.
- Choose `Go to original` to read the passage in context. In Bilingual, this goes to the original in the same view. In Translation, it switches to Original. `Return to translation` restores the previous view, reading position and selection.

Looking up the original works offline using the saved translation. A selection can show both confirmed sentences and whole paragraphs for context. Annotations and additions to notes use the confirmed passages. After you save an annotation, the reader reports how many passages it marked and how many it skipped. When the entire selection can only be located at paragraph level, choose `Annotate in original` below the text and select the words you want to mark.

Drag across a translated figure caption to see its original. If the saved translation lacks sentence alignment, Mktero can confirm the whole caption by its protected figure label and image path. The highlight and underline icons annotate the original caption shown in the popup.

Separate original fragments keep their own ranges. Mktero saves the annotation locally while it locates the original in the PDF. Once all fragments have a Zotero annotation, the reader confirms the PDF save. If a match fails, choose `View annotation` in the message to open the entry in the left sidebar, see the reason and retry.

After saving, the annotation appears on the matching passage in Translation and on the original side in Bilingual. The left column's `Annotations` segment lists the same annotation across views. Annotations stay anchored to the source for PDF location. When the mark expands to a whole translated sentence or caption, the sidebar shows how it was located.

## Details

### Move around the document

History records opening a citation, table reference, or figure reference; choosing an outline entry or annotation; following an in-document link; and searching. Moving through matches of one search counts as one jump. Scrolling by hand creates no history entries.

Going back saves the spot you leave so forward can return to it. A new jump after going back discards the forward steps. Each open document keeps up to 50 positions in memory; closing its tab or replacing the document, such as by reparsing, clears them.

### Go between Markdown and the PDF

For MinerU documents, safe PDF-native HTTP(S) link annotations and MinerU hyperlinks retain their original destinations, including underscores in URLs. Mktero does not infer a destination from the visible text; missing or unsafe targets stay ordinary text. Markdown renders in an isolated shadow root with a restricted link and image policy.

Academic captions are recognized in common publisher formats, including `Figure N | ...` after an empty OCR image. This keeps prose figure references previewable in cached documents.

Mktero reads the PDF's text layer locally to repair MinerU reading text: it rejoins a paragraph split at a full stop by a page or column break, levels headings by type in papers without section numbers, and restores single words that OCR changed in a typeset PDF, such as a name or an author's spelling.

### Footnotes and article information

#### Placement and recognition

- A page-bottom footnote follows the first paragraph on that page carrying its mark: a superscript number, `*`, or `†`.
- If no mark is found, the footnote follows that page's last paragraph without crossing a heading.
- Table and figure notes use the same style immediately below their table or figure.
- Layout and page wording guide recognition. An unusual mark can put a footnote after a different paragraph; unrecognized metadata remains in the text.

Mktero hides publisher mastheads, first-page copyright notices, repeated headers and footers, and page numbers. Long article titles retain their heading style.

For a confirmed publisher cover followed by the same article title and an abstract or introduction, MinerU reading uses the article page's title and authors and omits the cover's duplicate title and byline. It omits submission prompts, view counts, related-article controls, and associated icons. Citation, DOI, and publication-date fields stay in `Article information` alongside metadata from the article page. Physical PDF page numbers and source locations stay unchanged.

#### Saved and exported sections

[Snapshots](./references-and-export.md#save-a-portable-snapshot) and [Zotero notes](./annotations.md#zotero-notes-beside-the-reader) show a section's label in bold followed by its content. [Markdown](./references-and-export.md#export-markdown) and [Obsidian](./references-and-export.md#export-to-obsidian) exports keep the content as ordinary text. Section markers are HTML comments and do not show in Obsidian.

### Copy a formula, a code block, or a table

#### Formulas and tables

- A display formula too large to render, or using a command Mktero refuses to render, copies its source alone. Display formulas in saved snapshots offer the same copy action when opened in the reader.
- For a table rendered from GFM, `Copy as Markdown` copies that GFM block, so it pastes back as the same table.
- An HTML table from the paper, or any table in a saved snapshot, becomes a pipe table. The `thead` row is the header; without one, the first row is promoted. Merged cells expand, alignment follows cells' own `align` attributes, and bold, italic, code, links, formulas, superscripts, and subscripts keep their meaning.
- CSV reduces inline formatting, links, and formulas to the text shown on screen, retaining a citation's `[1]` marker. Cells containing commas or quotes use RFC 4180 quoting; captions are excluded.
- A table beyond the reader's export budget is refused rather than truncated.

#### Keyboard selections and paste destinations

`Cmd/Ctrl+C` uses the TeX the reader typesets, turns HTML tables into pipe tables with their formulas, and omits hidden headers, footers, and page labels. When HTML is included for a Zotero note, it contains every formula, even a single letter such as `$i$`.

| Selection | Result |
| --- | --- |
| Inside a rendered formula | The whole formula |
| Inside a table cell | That cell's text and formulas |
| Across cells of a rendered table | Those cells as a table |
| A formula too large or refused for rendering | Its source |
| A long passage with very many formulas | Markdown only |

An application that reads clipboard HTML, such as a word processor or browser editor, receives the passage with formulas as TeX between `$` signs. Paste as plain text there to get Markdown. CSV and code copy are unchanged by these formula and table rules.

### Translate with AI

#### Cache and corrections

After a translation rule update, Mktero keeps earlier translations and partial progress on this device. The language menu shows results that match the current rules. If a language has only outdated results, choose `Translate document` to start a new translation. Your provider may charge for it.

Full-document translation supports up to 2,000 translatable blocks. For papers with 2,001–5,000 blocks, section translation and `Translate as I read` are unavailable for a language with only outdated progress. You can still use `Translate selection` on the original text. Each selection sends a separate request to your provider and may incur charges.

Within the same translation profile, translations are cached independently by source content, provider, protocol, model, language, reasoning effort, and prompt version. This lets partial work resume. When an update rereads a MinerU result, unchanged blocks keep their translations; changed blocks become pending. Sentence mappings are cached unencrypted with the translation in your Zotero profile. After a correction, a block may still be readable even if its sentence mappings can no longer be verified against the current text.

| Change | Translation behavior |
| --- | --- |
| Delete a block with a local correction | Other blocks keep their translations; the deleted block disappears from `Bilingual`, and a selection in its former place highlights nothing |
| Restore a deleted block | Earlier source versions are retained, so a complete translation can be reused even after the corrected document was translated |
| Delete a citation marker | That block keeps its translation if protected placeholders can be mapped unambiguously; ambiguous changes remain pending for block-only retranslation |
| Edit a translated block | Other translations stay; the changed block becomes pending and Mktero offers to retranslate only that block |
| Restore all corrections | A complete cached translation of the original Markdown reloads when available, without a new AI request |

#### Providers and connection rules

Vercel AI SDK Core adapters support OpenAI, Anthropic, Google Gemini, DeepSeek, Alibaba Cloud Model Studio, Moonshot/Kimi, MiniMax, and custom OpenAI-compatible or Open Responses services. Remote endpoints must use HTTPS; loopback services such as Ollama or LM Studio may use HTTP. A custom OpenCode Go base such as `https://opencode.ai/zen/go/v1` also receives a per-conversation `x-opencode-session` header.

#### Reasoning effort

Mktero fetches the catalog from `https://models.dev` once when Zotero starts, keeps it only in memory, and drops it when Zotero quits. For models known to the catalog:

- Models without reasoning support offer only `none`.
- Models that cannot disable thinking omit `none`.
- Other known models offer their supported levels, which may include `on`, `minimal`, or `max`.

Unknown models, or a failed catalog fetch, use `none`, `low`, `medium`, `high`, and `xhigh`. Reasoning output is not saved as translation text.
