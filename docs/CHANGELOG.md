# Changelog

## [0.6.4] - 2026-12-30

- The Codex Cloud environment picker accepts additional list formats, configuration IDs and pagination fields. Valid environments survive a malformed entry. Unknown responses still produce a warning for the affected scope.
- Backup verification and retry selection show the original exporter version and build. The download summary identifies the running build and the ZIP containing the root manifest. A mismatched extension tab prompts for a reload.
- **Select failed items only** narrows a retry to items that failed entirely. Selected chats can use matching Library IDs and sizes from the loaded history without downloading unrelated Library files.
- Codex skips mirrored file edits in worklogs and can recover a complete file from a single verified edit that explicitly covers the first through final output line.

## [0.6.3] - 2026-12-27

- When Codex Cloud rejects a full turn page, the exporter can read turn metadata and items separately. If no turns were readable, it tries the thread's item history. A partial export keeps the available messages and identifies the failed step.
- Codex source reconstruction checks numbered edits, repeated lines, line endings and moves. A failed edit preserves the last known copy under a separate name. Files available only as patches have their own count and links in `artifacts.json`.
- ChatGPT file discovery recognizes more nested file pointers. Refused Library downloads can try another approved route with matching IDs. The ZIP checker flags same-name Library files for local review when a sandbox download failed.

## [0.6.2] - 2026-12-27

- Read active and archived threads directly from Codex Cloud with optional site access. The environment picker and dashboard stay on chatgpt.com. Exports preserve chronological order and can retrieve items separately for turns that contain only metadata.
- Added download fallbacks for generated images with a sandbox path in their storage key and for refused Library files. Short references can reuse a stored file when a descriptor explicitly links both IDs.

## [0.6.1] - 2026-12-27

- Added authenticated downloads for ChatGPT Library originals, alternate Library and conversation file lookups, and size checks against Library metadata.
- Added checks for personal and workspace Codex Cloud environments and active and archived threads alongside dashboard tasks. Partial turn downloads retain a warning. Completed source changes are recorded separately from original files.
- The ChatGPT export page and backup manifest show the version and a reproducible build ID. Use `npm run package:next` for each new patch version.

- Added support for additional ChatGPT file links in both direct downloads and the tab reader. A failed or truncated response can fall back to a second approved link. The exporter also uses stored file IDs supplied alongside short references or sandbox paths.

- **All web data** now shows how many items came from each source. An empty Codex task list is shown separately from request errors. Reloading an empty Codex list clears any previously loaded tasks.

- Added local verification of ChatGPT and Codex ZIP parts against the manifest, including original file hashes, PDF markers and a separate inventory of ZIP attachment filenames. Compare with a local source folder or the current web workspace and save a counts-only report.
- ChatGPT tries an explicit download and supported alternative links when a file preview fails. The summary now shows all error categories.

- ChatGPT file downloads can retry through an open signed-in tab, use alternative Library and project lookups, and fetch signed downloads from the optional files.oaiusercontent.com host. The manifest now distinguishes original files, inline content, snippets and reconstructed source, with SHA-256 hashes, byte counts and retryable failures.
- Added **Export everything**, whole-project, files-only and chats-only actions, plus incomplete item selection from a previous manifest. The full web backup includes saved memories when available.
- Added Codex environment discovery, source reconstruction from recorded patches, and a local project folder picker for original files.

- Fixed HTTP 400 errors when loading active and archived Codex cloud tasks by requesting smaller pages. If Codex still rejects the request, the exporter retries that page once using the service’s default page size.
- **All web data** combines ChatGPT history, project chats, project instructions and files, Codex cloud tasks, Library files and generated images in one download. Project chats also appear under **ChatGPT**.
- ChatGPT exports include available uploads, generated files, Canvas documents and code by default. Offline imports can recover referenced files from a data ZIP or its extracted folder. ZIP manifests record unavailable files and incomplete edits.
- Codex cloud requests earlier turns when task details only show the current exchange. JSON retains available alternate attempts. Codex exports can include embedded images and optional diff files.
- Added a dedicated ChatGPT and Codex export tab with optional read-only access to chatgpt.com, active and archived history, local ChatGPT data exports and Codex rollout files.
- Added transcript selection, Markdown, text, JSON and printable PDF output, optional thinking summaries and tool activity, and ZIP manifests for multiple downloads.

## [0.6.0] - 2026-12-13

### Added

- **Every artifact, by default.** A chat, project, account or backup export now saves every artifact as a file without being asked. An artifact made with the artifacts tool is saved in its final version, with every later update and rewrite applied. Artifacts on branches other than the one shown are saved too.
- **Files Claude made with code.** Text files are rebuilt from the tool calls that wrote them. Files left in the sandbox's outputs folder (a spreadsheet, a chart, a document built by a script) are downloaded from claude.ai, from the conversation's sandbox or from the Code session behind it. Files Claude attached to a reply or sent you, and images its tools returned, are downloaded as well.
- **Claude Code sessions.** A new **Claude Code** card downloads every session from Claude Code on the web: the transcript (what you asked, what Claude said, each tool call and its result, subagents at the end), the pages Claude published with its Artifact tool, the files it wrote, and the files it sent you. **Export everything**, backups of everything and **Sync to a folder** include them under `Code/`. On a Code session page, the panel and the page button offer **Download this session**.
- `artifacts.json` beside the artifacts lists each file, where it sits in the ZIP and how it was obtained: `original`, `reconstructed` (rebuilt from the conversation), `incomplete` (a later change could not be applied) or `missing`, with the reason.

### Changed

- "Artifacts as separate files" is on unless you switch it off. Settings saved by an earlier version are switched on once.
- A chat with artifacts now downloads as a ZIP (the transcript plus `artifacts/`). A chat without any still downloads as a single file.
- Export summaries count artifacts and say how many files Claude made could not be downloaded.
- A file on one of Claude's own replies is saved with the artifacts, and no longer with the uploads.

### Notes

- The addresses for sandbox files and for Code sessions are claude.ai's internal ones and could not be tried against a real account from the build environment. They follow what claude.ai's own pages request. Where claude.ai refuses, the file or session is listed with the reason and the rest of the export carries on.
- A page published from Claude Code is saved as Claude wrote it in the session. A page that was built by a command, not written with the Write tool, is listed as missing with its link.
- A file Claude only edited in a Code session is not saved: the session never shows the whole of it. Your repository has it.
- The new interface text is in English in every language until the next translation pass.

## [0.5.0] - 2026-11-28

### Added

- **35 languages.** The interface follows the browser's language, and a new **Language** setting in Options chooses another one or goes back to English. Arabic, Levantine Arabic, Persian and Hebrew are laid out right to left. Counted phrases use each language's own plural forms.
- `locales/` holds one translation file per language, keyed by the English text, with a guide for translators. `npm run i18n` reports how complete each one is.

### Changed

- Every piece of interface text is now looked up through `t()` and `tn()`; the build extracts the strings from the source and writes the browser's locale files.
- Some sentences were reworded so they can be translated whole. Summaries that used "(s)" now count properly.
- Styles use logical properties, so pages mirror correctly in right-to-left languages. A printed transcript keeps its own text direction.

### Notes

- The translations were made by machine and most have not been checked by a native speaker.
- Exported content (transcripts, manifests, file names, and the prompts for Claude) stays in English.

## [0.4.1] - 2026-11-28

### Changed

- The download button on claude.ai pages no longer has to sit on top of what you are reading. Drag it anywhere in the window and it stays there, in every claude.ai tab and after a restart. It keeps to the corner you parked it in when the window changes size, and cannot be dragged out of view.
- The button has a small × that hides it. A note says how to bring it back and offers Undo for a few seconds; after that, the switch in Options brings it back.
- Options shows whether the button is hidden, and has "Put the button back in its corner".

## [0.4.0] - 2026-11-25

### Added

- **Folders** for chats and projects, without a limit. Tick chats in the Library and put them in a folder, show one folder at a time, and file a project from its card; the project picker then groups projects by folder. Folders are kept in the extension and change nothing on claude.ai.
- **Move to a project** and **Delete from claude.ai** for any number of ticked chats. Each asks first and states the count. Delete offers to save a ZIP copy first and deletes nothing if that copy is incomplete. Both read the list back from claude.ai afterwards and report what actually changed.
- **Your Claude limits**: the session and weekly windows as claude.ai reports them, with the time each resets.
- **Chat size**: an estimate of how much of a 200k context window the open conversation fills.
- **What is filling this project**: the project's files ranked by estimated tokens with each one's share, and **Back up ticked files**.
- **A prompt for originals**: after a project export, files that could not be saved in their original format are listed in a ready prompt that asks Claude to hand them over as a ZIP.

### Changed

- A single very large project is written as several ZIP parts, a new one every 256 MB, like Export everything. It is no longer held in memory whole.
- A job handed from the popup to a tab expires after two minutes, so one that never started cannot begin by surprise later.

### Notes

- Moving and deleting are the first actions that change the account. Everything else still only reads.
- The move call is undocumented and was not confirmed against a real account. If claude.ai does not accept it, the panel says so and nothing is changed.

## [0.3.0] - 2026-11-24

### Added

- **Sync to a folder** (Chrome and Edge): an incremental copy of the whole account as ordinary files. Each run reads only the conversations that changed and rewrites only the files whose content changed. It can be stopped and resumed, follows renames, and never deletes a file because its conversation is gone from claude.ai.
- **Backups**: a card that backs up everything or chosen projects, as a dated ZIP or as an update to the sync folder. Automatic backups run every day or every week while the browser is open. The card shows when the last one ran and what it saved.
- **Search inside messages** in the Library: full-text search over every chat from a private index kept on this computer, with an excerpt showing where the words were found and no cap on results. It is off until you switch it on.
- **Move to Claude Code**: a project laid out as `CLAUDE.md`, `docs/` and `chats/`, with a prompt to paste into Claude Code.
- **Front matter for Obsidian**: title, dates, model and link as YAML properties at the top of each Markdown chat.
- **Stop** ends the requests already in flight, not only the ones still waiting.

### Changed

- Multi-project exports start a new ZIP file every 256 MB, as Export everything does, so memory use stays bounded.
- The extension now asks for the `alarms` permission, which the backup schedule uses. It adds no install warning.
- The `activeTab` permission is no longer requested. Nothing used it.
- Added a privacy policy (`docs/PRIVACY.md`) and a publishing guide with store listing text (`docs/PUBLISHING.md`).

## [0.2.1] - 2026-11-24

### Fixed

- Dropdown lists in the panel (the project picker, the file and chat formats, and the Side panel / Popup switch) showed light text on a white list, so only the highlighted row could be read. Every dropdown and its list rows now have solid colours from the theme.

## [0.2.0] - 2026-11-24

### Added

- **The panel**: one interface that opens as a side panel or a popup, chosen with a switch at its bottom. It works from any tab: it shows the conversation or project open in the current tab, and offers a project picker when there is none.
- **Project export**: Download Entire Project, Download All Files and Download All Chats. A project ZIP holds `instructions.md`, `files/`, `chats/`, `artifacts/` and a `manifest.json` that records how faithful each file is (original, PDF rendition, extracted text, preview or missing) with its size and SHA-256.
- **Export settings**: ZIP name, file format (native or Markdown), chat format, a date range for chats, chat attachments, thinking, metadata and artifacts.
- **Export everything**: every project and every other chat in one action, written as several ZIP files when the account is large. Memory is included when claude.ai returns it.
- **Library**: every chat in the account with its project and date, title search, select all, export, and its own tab.
- **Files and Chats explorer** for a project, with a download button per row.
- **Attachments as files**: uploads and pasted text saved beside the transcript, listed in `attachments.json`.
- **PDF export** through the browser's print dialog, for one chat or several as one document with a contents list.
- **A download button on claude.ai pages**, with a switch in Options.
- **Projects view** on the table page, with multi-project export.

### Changed

- The colours and style follow the PracticallyZen design tokens, held in one `theme.css`. Dark is the default.
- The old popup is replaced by the panel. Exports now run in the extension's own pages, so no claude.ai tab has to be open.
- claude.ai calls are retried after a rate-limit answer.
- Same-titled chats are numbered in list order, not in the order their downloads finished.

### Notes

- The project and file endpoints come from current open source exporters and are undocumented.
- New permission on Chrome: `sidePanel`.

## [0.1.0] - 2026-11-24

First release as DownloadMyThings. Forked from Claude Exporter 1.10.17 and diverged from it. For the history before the fork, see the [Claude Exporter changelog](https://github.com/agoramachina/claude-exporter/blob/main/docs/CHANGELOG.md).

### Changed

- Renamed to DownloadMyThings, with a new icon and a new Firefox add-on ID. Export, backup and diagnostics files are now named `downloadmythings-*`. Backups made by Claude Exporter still import.
- One source tree (`src/`) now builds both the Chrome and the Firefox extension. The version is set in `package.json` only.
- The browse page, popup and options page call claude.ai directly, so the browse page no longer needs a claude.ai tab to be open. If a direct call is refused, the request is relayed through an open claude.ai tab as before.
- The popup and the browse page share one export implementation. Bulk exports from the popup now fetch three conversations at a time, like the browse page.
- Bug reports go to the project's GitHub issues. The upstream author's contact and donation links were removed.

### Fixed

- Includes the fixes from Claude Exporter's unreleased 1.10.18 to 1.10.24: safe and unique export filenames, a Firefox fix for cancelled downloads, model names for any model family, and conversation dates in model snapshots.
- When a claude.ai tab does not answer the popup (for example, it was open before the extension was installed), the popup now injects the content script and retries, instead of failing with a connection error.
- "Export All" from the popup now honours the Extended Thinking checkbox.
- With "Chats" off and an artifact option on, a conversation with no artifacts is now skipped. Before, a single export saved the chat anyway.
- "Export All" with nothing selected to export now says so at once, instead of fetching every conversation first.

### Security

- Extension pages are no longer exposed to websites (`web_accessible_resources` removed).
- The popup's status line is built from text, never from HTML.
- GitHub Actions are pinned to commit hashes, and release ZIPs are reproducible.
