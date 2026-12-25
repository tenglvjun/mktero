# Privacy and data handling

[English](./privacy.md) · [简体中文](./privacy.zh-CN.md) · [Back to README](../README.md)

This page lists what Mktero sends, where it keeps data, and what local cleanup removes.

## At a glance

- A cache miss sends the complete PDF to your account's Mktero service, or to your selected MinerU or Mistral converter instead.
- Before reusing a hosted cache, Mktero sends the PDF SHA-256, byte size, and content type to confirm the applicable parser profile. This lookup sends no PDF bytes and uses no conversion allowance.
- Local llm-for-zotero imports leave the source unchanged. Import and reopening upload neither the PDF nor the result.
- Credentials, tokens, caches, corrections, translations, reading positions, local annotations, and the research-note target preference are unencrypted in the active Zotero profile. Mktero does not sync them.
- Opt-in translation sync uses a stored attachment in your personal Zotero library for each source and language. A completed retranslation updates that attachment. Zotero handles file sync.
- PDF annotations, Zotero notes, and snapshots sync according to Zotero settings. Mktero does not send notes anywhere.
- Printing and `Save Bookmarked PDF` render the current Markdown on this computer. Mktero removes the temporary HTML and PDF after rendering. It keeps the bookmarked preview PDF in memory until you close it and writes it to the path you choose when you confirm a save.
- Reference, citation, and translation requests are bounded and local-first. Logs exclude API tokens, presigned URLs, PDF bytes, and authenticated responses.
- Problem reports stay on this computer. Copying or saving creates a redacted file; this version does not upload it.
- Version reporting and daily reading-activity totals go only to Mktero, without a device fingerprint. Mktero runs no third-party analytics.

## Data tables

The complete data inventory is grouped below by destination: [services](#sent-to-services), [the Zotero profile](#stored-in-your-zotero-profile), [the Zotero library](#kept-in-your-zotero-library), and [session memory or local exports](#session-memory-and-local-exports).

## Sent to services

| Data | Sent to or stored in | Zotero sync |
| --- | --- | --- |
| PDF SHA-256, byte size, and content type before reusing a hosted cache, and the complete PDF when a conversion runs | The Mktero service for the signed-in account stores an account-linked PDF identity and parser route. It records when it last reused each hosted result or issued its download link and deletes idle ZIPs after a configurable period of 14 days by default. | Not by Mktero |
| Complete PDF on a cache miss, after you switch to your own converter | Selected MinerU cloud (also receives the model, OCR flag and optional recognition language), self-hosted MinerU (also receives the text recognition mode), or Mistral | Not by Mktero |
| Email and password when signing in or registering, and the registration verification code | The Mktero service you select; the password and code are not saved | Not by Mktero |
| Your account profile, conversion-activity counts and daily quota balance when supported, requested with the access token while the account pane is open; quota also refreshes after hosted requests settle or when you manually resume | The Mktero service you select | Not by Mktero |
| Account-linked hosted conversion admissions, successful documents, pages, result reuse and quota-block aggregates | The Mktero service; used for quota enforcement, service operation and capacity planning | Not by Mktero |
| Mktero extension version, sent with requests to the Mktero service and recorded when you sign in, refresh your token, or send a background heartbeat, so the operator can see which builds are still in use | The Mktero service you select; operations reporting only, never returned to the extension or shown in your profile | Not by Mktero |
| Daily reading-activity totals: reader tabs opened, distinct PDFs opened, of those scrolled and read to at least halfway, annotations created, exports completed, translations started, and the UTC day they belong to; no paper identifier, title, path, text, or per-action timestamp | The Mktero service you select; operations reporting only, never returned to the extension or shown in your profile | Not by Mktero |
| Research invitation email, the token link, the answers you submit, and the research-email opt-out | The Mktero service you select; the link token is not saved by the website | Not by Mktero |
| Focused DOI/arXiv/OpenAlex identifiers and provider-specific candidate identifiers | Semantic Scholar, OpenCitations, or OpenAlex | Not by Mktero |
| Bounded citation text after the user chooses `Import reference` for a title-only reference | OpenAlex | Not by Mktero |
| A normalized DOI, arXiv ID, PMID, or OpenAlex work ID plus confirmed metadata after the user clicks the import action; optional open-access PDF request | The selected metadata/PDF provider | Not by Mktero |
| Anonymous models.dev catalog request on Zotero startup | models.dev, kept only in memory until Zotero quits | No |
| Protected Markdown with block IDs and IDs for sentences or conservative sentence groups for the requested section, remaining blocks, full document, retranslation or, with `Translate as I read` enabled, visible and nearby untranslated passages | AI provider configured by you, not the Mktero translation service | Not by Mktero |
| Selected Markdown text for selection translation | AI provider configured by you | Not by Mktero |

## Stored in your Zotero profile

| Data | Sent to or stored in | Zotero sync |
| --- | --- | --- |
| MinerU cloud token, parsing defaults for cloud and self-hosted MinerU, local MinerU address, Mistral API key, and AI credentials | Active Zotero profile, unencrypted | No |
| Mktero access token and refresh token | Active Zotero profile, unencrypted | No |
| Cached Markdown, figures, figure metadata including OCR fragments, source maps, PDF indexes, corrections, section progress, partial and complete translations with mappings between original and translated sentences or conservative sentence groups, and each paper's reading position, reading mode and selected translation language | Active Zotero profile, unencrypted; see [local retention](#local-retention) | No |
| Stored MinerU results from Mktero, MinerU cloud, or a local MinerU service (the result's Markdown, content list, layout or middle JSON, and images; not the PDF copy), kept so a Mktero update can re-read a paper without converting it again | Active Zotero profile, unencrypted; see [local retention](#local-retention) | No |
| Explicitly imported llm-for-zotero results: text, structure, original or supported cropped figures, and locally restored figures; no PDF copy | A separate copy in the active Zotero profile, unencrypted | No |
| Import selection index: library ID, attachment key, PDF and imported-result hashes, cache keys, adapter version, import time, source-format category, and confirmation state; no source paths | Active Zotero profile, unencrypted, in `mktero-imports/v1` | No |
| Per-PDF choices include library ID, attachment key, PDF hash, endpoint type, and the model, OCR and recognition language or local recognition mode | Active Zotero profile, unencrypted, in `mktero-imports/v1` | No |
| Markdown availability index: library ID, item key, attachment key, cache key, parser profile, and a non-expiring readiness marker | Active Zotero profile, unencrypted | No |
| Cache ownership index: library ID, local attachment ID/key, PDF hash and byte length, resource keys, first-confirmed-absence time and whether attachment-private resources were cleaned; no titles, paths, PDF bytes or OCR text | Active Zotero profile, unencrypted, in `mktero-cache-owners/v1`; not sent to any service | No |
| Local Markdown highlights and underlines awaiting PDF sync, and Zotero annotation keys for grouped selections | Active Zotero profile, unencrypted | No |
| Pending MinerU cloud task record: a cache key derived from the PDF content hash and the parser profile, the batch ID, the task data ID, the submission time, and the parsing model and any non-default OCR and recognition language options; no PDF bytes or result | Active Zotero profile, unencrypted, in `mktero-conversions/v1`; not sent to any service | No |
| Reader layout preferences: which columns are open, their widths, and the selected left segment | Active Zotero profile, unencrypted | No |
| Research-note target preference: a library ID and its pinned note key; no note title or content | Active Zotero profile, unencrypted, in `extensions.mktero.researchNoteTargets`; not sent to any service | No |
| Obsidian export index: library ID, item key, note folder name, and content hash; the vault path preference | Active Zotero profile, unencrypted | No |

## Kept in your Zotero library

| Data | Sent to or stored in | Zotero sync |
| --- | --- | --- |
| Zotero PDF annotations | Local Zotero library | According to Zotero settings |
| Optional completed translation copy: translated blocks, sentence or sentence-group identifiers, target language, format version and matching hash | A separate unencrypted stored attachment in your personal Zotero library | Through Zotero file sync if enabled |
| Zotero notes written in the Notes column, including research notes and passages added with `Add to Note` or `Add Note from Annotations` | Zotero note items in the local Zotero library; Mktero keeps no separate note copy | According to Zotero settings |
| Saved snapshot Note and attachments, including optional figure metadata and OCR fragments | Zotero items and attachments | According to Zotero settings |
| Imported reference metadata and PDF attachments | Active Zotero profile, unencrypted | According to Zotero settings |

## Session memory and local exports

| Data | Sent to or stored in | Zotero sync |
| --- | --- | --- |
| Pending/blocked preparation list and account/provider scope | Memory only in the current Zotero session; the pending list is not uploaded or restored after restart | No |
| Session diagnostic log: recent Mktero errors and stages, conversion job ids, and the versions collected by `Report a problem` | Memory only until Zotero quits. A redacted file only if you copy or save it. Nothing is uploaded | No |
| Exported Markdown and figures | User-selected local path, including an Obsidian vault. Mktero does not sync that copy | No |
| Temporary print files and saved PDF | HTML with the current reading view and embedded images, and the rendered PDF, are kept in the Zotero temporary directory and removed after rendering. The preview PDF is kept in memory until closed. A saved PDF goes to the local path you choose. Never uploaded or written to a Mktero cache | No |

## Account requests and service records

Signing in for the default conversion sends the email and password only at sign-in. Registration also emails a verification code.

The account card shows your profile and conversion-activity counters. Its requests and the service's account-linked usage records are listed in the [service data table](#sent-to-services); pending local batch lists are not uploaded.

## Hosted model selection and cached reading

The hosted service stores the PDF identity and parser route for the signed-in account so the same PDF follows a stable model selection. The lookup sends no title, path, PDF bytes, annotations, or notes. A changed model or parser profile makes the next open seek a matching result; if none is available, conversion may upload the complete PDF again. New results follow the normal conversion-quota rules. A retained result for the same model can be reused when that model is selected again.

A converted paper can be read from retained local content while offline, but the current hosted model cannot be confirmed offline. Authentication failures and invalid or inconsistent target metadata are reported instead of silently using an unverified result. Explicit local imports keep their independent offline behavior.

This route belongs to the Mktero service alone. With your own MinerU cloud key, the `Parsing model` choice is a local preference that names a model in your own MinerU requests; each operation fixes it when it starts, so a later change only affects later operations. It is never sent to the Mktero service and does not change which hosted model a PDF follows. A pending MinerU cloud task record stays in your Zotero profile and is not uploaded.

Clearing caches keeps per-PDF choices. A successful switch to `Use default settings` removes that choice. A saved Markdown snapshot may contain its parsing settings and can sync through Zotero. Problem reports include a shortened profile digest.

## Research-note targets

Pinning a research note saves only the library ID and note key in the local `extensions.mktero.researchNoteTargets` preference. It lets new reading tabs and later Zotero sessions find the same note. Mktero does not send or sync this preference, or save a separate copy of the note's title or contents. The note itself remains a Zotero note item and syncs according to Zotero settings. Replacing or clearing a pinned target leaves the note and its contents intact.

## References and translation

Mktero does not send PDF annotations, local PDF.js indexes, Zotero notes, complete item records, local paths, or cached Markdown to reference/PDF providers. Mktero does not send notes anywhere.

Reference import requests are local-first:

- A title-only metadata lookup sends only bounded citation text, after the explicit `Import reference` action.
- A unique high-confidence match continues automatically; uncertain matches require candidate confirmation.
- Citation and reference requests use anonymous provider access. They contain only the bounded citation text, normalized identifiers, and confirmed metadata listed above, never Zotero keys or PDF bytes.

`Translate as I read` is off by default in each tab. If you enable it, a pause of 600 ms can send visible untranslated blocks and up to two more from the screen below and two from the half screen above to your configured AI provider. The provider may charge for these requests. The reader chooses the blocks locally. Switching away pauses new requests. Turn the option off in the toolbar translation menu or close the tab to stop.

For section, document and as-you-read translation (v9), Mktero sends instructions and batches of protected Markdown to your configured AI provider. A section includes its subsections. Continuing a section or finishing the document sends only blocks still needed with the current settings. Retranslating sends the selected range again and may incur charges.

Each item has a short ID for its block and, where applicable, its sentence or sentence group. Mktero replaces protected content such as formulas and citations with short markers, restores it locally and matches the translation to the original by ID. If a reply fails validation, Mktero may resend the affected blocks. If protected markers still fail validation, Mktero may send just the ordinary text fragments from that block to the same provider for one final attempt.

Mktero saves the first verified partial translation and its sentence mappings in the local Zotero profile, unencrypted. It updates this progress periodically as more batches finish. Cancelling leaves saved progress on this computer for the next time you open the paper. Only complete translations qualify for attachment sync. When translation rules change, the reader waits for you to request full-document translation again. Your configured provider receives those batches and may charge for the request.

Selecting **translated text** to see its source, showing the whole original block, or jumping to an offscreen original makes no network request. Mktero saves the sentence or sentence-group mappings with the translation, unencrypted in your Zotero profile, so they work after reopening. The IDs, hashes, and text ranges used for alignment are not included in Markdown, clipboard content, snapshots, or Obsidian exports.

When you enable translation attachment sync, the copy contains only the translated blocks and the information needed to match them to the source on your other computer. The receiving reader obtains original Markdown through its normal conversion or cache flow. With the option off, Mktero reads matching files already on this device. Writes and downloads initiated by Mktero require the option to be on. Zotero keeps managing existing copies.

Translating a selection of **original text** is a separate AI request: the only paper content sent is the selected text. The result is not written to the full-document translation cache.

## Diagnostics and logs

`Report a problem` keeps its diagnostic log in session memory, not in the profile. Open it from:

- Help > Report a Mktero Problem.
- The `Report a problem` button on a failed conversion.
- The document actions menu of a Mktero tab.

`Copy` and `Save` create a redacted package on this computer only; this version does not upload it. `Open GitHub issue` opens the empty issue form in your browser and sends nothing from the report.

The package can include:

- Extension version, Zotero version, and operating system.
- Conversion provider, parser profile label, and the paper's item key.
- The error code of its last failed conversion and conversion job ids.
- Your description and redacted log lines.

It never includes API keys, account tokens, your account email, PDF bytes, or file paths. API tokens, presigned URLs, PDF bytes, and authenticated responses are never written to logs. The log is discarded when Zotero quits.

## Version reporting

The version report carries only the extension's own build number. It goes to the Mktero service on sign-in, token refresh, and background heartbeat, so the operator can see which builds are still in use.

It collects no device fingerprint, hardware, operating-system, or IP-derived identifier. Mktero runs no third-party analytics. The version is never attached to requests to object storage, MinerU or Mistral converters, or an AI or citation provider you configure.

The version is not part of your account profile, so no product screen displays it back to you.

## Reading activity

Mktero also reports daily reading-activity totals to the same service, so the operator can tell whether a conversion was actually read or whether the reader opened it once and stopped.

**This report is sent only while the hosted Mktero converter is the selected conversion service.** Switch to your own MinerU cloud, a self-hosted MinerU service, or Mistral, and the counters stop immediately and nothing more is sent, even though you stay signed in. Switching back resumes them. Counts collected before you switched are still flushed once when Zotero quits, because they describe reading that happened while the hosted converter was selected.

One report carries seven numbers and one UTC day:

- How many Markdown reader tabs were opened.
- How many different PDFs were opened in the reader.
- How many of those were scrolled at least once.
- How many were read to at least half of the document.
- How many annotations were created.
- How many exports completed.
- Each manual section or document translation and each time you turn on `Translate as I read` counts once. Further batches, scrolling and resuming the tab add no translation starts.

The report is sent at most every two minutes, and only when at least one of those numbers changed since the last send. An idle session sends nothing: closing Zotero does not trigger a final report, so up to two minutes of unsent totals can be lost when Zotero quits unexpectedly. There is no separate switch: choosing your own converter is the switch, and it works immediately without signing out.

It contains no paper identifier, title, author, file path, file name, hash, selected text, annotation text, translated text, or timestamp per action. The report does not say which paper was read, only how many reading actions happened that day. It is never attached to requests to object storage, MinerU or Mistral converters, or an AI or citation provider you configure, and it is not shown on your account page or in any product screen.

The days a reader was active and the reading totals stay in the Mktero service as account-linked aggregates for operations and capacity planning. The extension keeps the unsent totals in memory only: nothing about them is written to your Zotero profile, and a crash loses whatever had not been sent yet.

## Research invitations

The Mktero service sends research invitations; the extension does not send or store survey answers.

Turn invitations off on the website account page, or with the link in an invitation sent after that control was added. Turning them off does not affect verification codes, password resets, or conversion, and does not delete answers already submitted.

## Details

### Local retention

Markdown and raw MinerU results are not evicted by count, total size or inactivity. Once a registered PDF attachment is confirmed permanently absent and its cache has no remaining references, background local checks can remove its orphaned results, matching corrections, PDF index, reading position, local annotations, annotation groups, import selections and availability markers. There is no extra retention period.

Checks run:

- About 5 seconds after combined permanent deletion notifications.
- About 60 seconds after startup.
- Hourly while Zotero is running.

Trash and other attachments with identical PDF bytes protect shared data. Only use of the affected attachment or cache defers its cleanup; unrelated reading does not block it. Checks read only local files and never download or upload PDFs.

When ownership or sharing cannot be confirmed:

- Uncertain ownership, shared references and incomplete scans retain the affected data; failures are retried.
- A missing file does not stop enumeration. A completely missing PDF cannot be shown to share anything, so its rebuildable caches (Markdown, raw conversion results and the PDF text index) are released, while corrections and reading positions are kept.
- A file that exists but cannot be verified still protects possible shared references.

The settings pane shows cleanup reasons, released rebuildable caches, missing local PDFs, at most ten blocking attachment keys and library IDs, and the next check. This status stays in session memory and is not sent anywhere. It contains no PDF content, file paths or content hashes. Automatic retry and `Check again` use the same local-only safety checks.

Already recorded permanent deletions follow the same policy. Previously unregistered data is adopted only when its PDF is read again and its cache identity can be established; other historical data is retained. PDF index, citation and legacy translation caches keep their existing expiry/size rules. See [Local cache cleanup](./conversion.md#local-cache-cleanup).

### Local llm-for-zotero imports

Importing a supported local result reads the source cache and current PDF on this computer without changing the source cache. Import and reopening the saved copy work offline without an account or converter key, and upload neither the PDF nor the result.

Mktero saves an independent copy of the adapted result and figures, without the PDF copy, full source metadata, or upstream absolute paths. The import-selection index records which snapshot the attachment uses and contains no source paths. Mktero does not sync these copies.

The copies are subject to orphan cleanup, manual clearing, self-healing of invalid entries, and availability of the profile filesystem. Individual archive, document, image, and parsing resource limits still apply.

- Deleting only the llm-for-zotero source cache does not affect offline reading from Mktero's copy.
- Saved corrections and prepared reading documents are used first; a retained raw result can rebuild the document offline.
- If all local content for the selected import is missing, a later ordinary `Read as Markdown with Mktero` uses the current converter and may send the complete PDF there.
- Import failure, corrupt content, read errors, or cancellation do not trigger conversion. The import action itself stays local.
- Explicitly choosing to reparse also uses the current converter and may send the PDF there.
- Optional translation and reference actions keep their separate data flows described above.

### Before sending a PDF

An uncached conversion with the default converter sends the complete PDF to the Mktero service for your account. Review that service's data handling and the privacy policies of MinerU, Mistral, and any AI or citation provider you choose instead. Do not process confidential PDFs unless those terms are suitable for your use case.
