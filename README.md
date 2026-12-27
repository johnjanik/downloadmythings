# DownloadMyThings

A free, open source Chrome and Firefox extension for saving your Claude projects and files, ChatGPT chats, Codex cloud tasks and local Codex sessions. Everything runs in your browser. DownloadMyThings has no account or server.

DownloadMyThings is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.

## ChatGPT and Codex

Open **ChatGPT & Codex** at the top of the panel. This opens a separate tab and works without a Claude account.

- Keep a signed-in ChatGPT tab open. Choose **All web data → Export everything** for a fresh backup including saved memories, or **Load history** for more control. This combines active and archived ChatGPT chats, project chats, project instructions and files, Codex cloud tasks, Library files and generated images.
- **ChatGPT** and **Codex cloud** let you export one source. You can also load one chat or task by link, or use the tab where you opened the panel.
- **Include Codex Cloud threads** uses optional access to `codex-cloud-backend.chatgpt.com` with your ChatGPT session. Turn this off to skip the thread service while keeping dashboard tasks and environments.
- **Open ChatGPT files** reads a data export ZIP or conversation JSON files offline. **Open export folder** reads an extracted export.
- **Local Codex** reads session JSONL files from the CLI, IDE or desktop app. Add the `sessions` and `archived_sessions` folders separately. Use **Add project folder…** for the full source tree on disk.
- **[Verify a backup](docs/OPENAI.md#verify-a-backup)** checks all ZIP parts on your computer. Compare the saved originals with a local folder or with a fresh read of the signed-in workspace. Save just the counts to share a diagnostic report.

Files are included by default with Markdown, plain text and JSON. The ZIP can contain uploads, generated files, images, Canvas documents and code. Available Codex patches and recoverable source are included by default. Use **Select from previous manifest…** after loading history to retry incomplete items. Choose JSON to keep alternate visible branches. PDF prints transcripts only.

Check the list warnings and the ZIP’s `manifest.json` for missing files, incomplete edits and failed items. If Codex recorded only patches, the session’s `artifacts.json` links each affected source to its edits. Use **Local Codex → Add project folder…** for the original files in a checkout. [The export guide](docs/OPENAI.md) covers file locations, permissions and what each source returns.

## Claude features

- **Whole projects**: instructions, knowledge files, the project's chats and artifacts in one ZIP, or just the files, or just the chats
- **Every artifact**: each artifact in its final version, on every branch of a chat, plus the files Claude made with code, the files it attached or sent, and the images its tools returned. `artifacts.json` says how each one was obtained
- **Claude Code sessions**: every session from Claude Code on the web as a transcript, with the pages Claude published, the files it wrote and the files it sent you
- **Export everything**: every project, every other chat and every Claude Code session in the account in one action, split into several ZIP files when the account is large
- **Chats** as Markdown, JSON (every branch), plain text or PDF, with uploads and pasted text saved as real files if you want them
- **A manifest in every project ZIP** that says how faithful each file is: original, PDF rendition, extracted text, preview or missing, with a SHA-256. A file claude.ai will not serve is reported, never dropped silently
- **Sync to a folder**: an incremental copy of the whole account as ordinary files. Each run rewrites only what changed, and can be stopped and resumed
- **Backups**: everything or the projects you choose, on demand or automatically every day or week
- **Library**: every chat in the account with its project and date, with select and export
- **Search inside messages**: the Library can search what was said in every chat, from a private index kept on your computer, with no cap on results
- **Folders**: group chats and projects your own way, as many folders as you like. They are kept on your computer and change nothing on claude.ai
- **Move and delete in bulk**: tick chats in the Library and move them into a project or delete them from claude.ai, any number at once. Each asks first and states the count; delete offers to save a copy first
- **Your Claude limits**: the current session and the week as claude.ai reports them, and an estimate of how much of the context window the open chat fills
- **What is filling this project**: a project's files ranked by size with each one's share, and a backup of the ones you tick
- **A prompt for originals**: when claude.ai will not serve a file in its original format, a ready prompt asks Claude to hand it over from inside the project
- **Hand-off layouts**: a project as a Claude Code folder (`CLAUDE.md`, `docs/`, `chats/`) with a ready prompt, and Markdown chats with front matter for Obsidian
- **Files and Chats explorer** for a project, with a download button on each row
- **Works from any tab**: the panel shows the conversation or project open in the current tab, and lets you pick one when there is none
- **Side panel or popup**: your choice, switched at the bottom of the panel
- **A download button on claude.ai's own pages**, which you can drag to wherever it is out of your way, hide with its ×, or turn off
- **Export tracking** and **model history** on the table view

## Languages

The interface comes in 35 languages. It follows your browser's language where there is a translation, and **Options, Language** lets you choose another, or go back to English.

English, العربية (Arabic), العربية الشامية (Levantine Arabic), Azərbaycan dili, Български, Dansk, Deutsch, Ελληνικά, Español, فارسی, Suomi, Français, ગુજરાતી, עברית, हिन्दी, Magyar, Հայերեն, Italiano, 日本語, ქართული, 한국어, Lietuvių, Latviešu, Norsk bokmål, Nederlands, Polski, Português, Русский, संस्कृतम्, Српски, Svenska, தமிழ், Türkçe, 简体中文, 繁體中文.

- Arabic, Levantine Arabic, Persian and Hebrew are laid out right to left.
- Levantine Arabic and Sanskrit are not languages a browser offers for its own interface, so they are never picked automatically: choose them in Options.
- The translations were made by machine and most have not been checked by a native speaker. Corrections are welcome; [locales/README.md](locales/README.md) explains the files.
- What you export stays as it is: transcripts, manifests and file names are not translated.

## Privacy

- Web exports read your signed-in session on `claude.ai` or, with optional permission, `chatgpt.com`. Local input files stay on your computer.
- No analytics, licence server or install ID. See [Privacy](docs/PRIVACY.md) for details.
- It changes your account only when you ask it to: moving chats into a project and deleting chats, each after a confirmation that states how many chats are affected. Everything else only reads.
- The in-page button runs only on `claude.ai`. The read-only ChatGPT exporter can retry file requests through an open `chatgpt.com` tab and download signed files from `files.oaiusercontent.com`. No extension page is exposed to websites.
- The source is public under the MIT licence, and release ZIPs are built reproducibly from a tagged commit, so a build can be checked against the code.

## Install

DownloadMyThings is not in the browser stores yet; [docs/PUBLISHING.md](docs/PUBLISHING.md) has the steps and the listing text. To run it from source, see [docs/INSTALL.md](docs/INSTALL.md). The short version:

```bash
npm install
```

```bash
npm run build
```
## Load and Debug Extensions Temporarily

### Chrome

1. Settings
2. Extensions in the left sidebar.
3. Toggle on Developer Mode
4. Then load `dist/chrome` as an unpacked extension in Chrome, 

### Firefox 

Firefox does not use a single "Developer mode" toggle switch for extensions. Instead, you use `about:debugging` to temporarily load and debug extensions. 

1. Type `about:debugging` in the Firefox address bar and press Enter.
2. Select `This Firefox` in the left sidebar.
3. Click Load Temporary Add-on... and select your extension's `manifest.json` file found in `dist/firefox/manifest.json` as a temporary add-on in Firefox.

## Using the Claude tools

1. Sign in to claude.ai in the same browser.
2. Click the DownloadMyThings icon. It opens the panel, as a side panel where the browser has one.
3. On the **Export** tab, the panel shows the project or conversation open in the current tab. On any other tab, pick a project from the list. Then:
   - **Download Entire Project** saves instructions, files and chats in one ZIP.
   - **Download All Files** and **Download All Chats** save one part each.
   - **Export everything** saves the whole account.
   - **Move to Claude Code** saves the project laid out for Claude Code and shows a prompt to paste there.
4. On the **Library** tab, search your chats, tick some, and export them. **Search inside messages too** switches on full-text search; the first time, it reads every chat once to build its index.

Tick chats in the Library and a menu appears under the list: **Put in a folder**, **Move to a project on claude.ai**, or **Delete from claude.ai**. Folders are yours alone: the **Folders** button adds, renames and removes them, the list above the chats shows one folder at a time, and a project is filed from its card on the Export tab. Moving and deleting change your account, so each shows what it is about to do and waits for you to confirm. Delete saves a ZIP of the chats first unless you untick that, and deletes nothing if the copy could not be completed. Afterwards the panel reads the list back from claude.ai and reports what actually changed.

The Export tab also shows **Your Claude limits** and, for the conversation open in the tab, an estimate of its size against a 200k context window. Under the project's Files and Chats, **What is filling this project** ranks its files by size; tick some and **Back up ticked files** saves just those.

A running export shows a **Stop** button. Stopping ends the requests in flight as well as the ones not yet started.

**Export settings** (under the project buttons) set the ZIP name, whether knowledge files keep their format or are saved as Markdown text, the chat format, a date range for chats, and whether to include chat attachments.

The switch at the bottom of the panel chooses between **Side panel** and **Popup**. Which side of the window the side panel sits on is a browser setting, not something the extension controls. A long export started from the popup moves to its own tab, because a popup closes as soon as you click elsewhere.

### Sync to a folder

In Chrome and Edge, **Sync to a folder** keeps a copy of the whole account in a folder you pick: `Projects/<name>/` with instructions, files and chats, and `Chats/` for everything else. The first run writes everything. Later runs read only the conversations that changed and rewrite only the files whose content changed, so they are much shorter than the first. A renamed chat is moved, a file you deleted from the folder is written again, and nothing is ever deleted because it is gone from claude.ai. Its record of what it wrote is in `.downloadmythings/sync-index.json` inside the folder. Firefox has no folder access for extensions, so this card does not appear there.

### Backups

The **Backups** card backs up **Everything** or **Projects I choose**, as a dated ZIP in your Downloads folder or, once a sync folder is set, as an update to that folder. **Back up now** runs it at once. **Automatic backup** runs it every day or every week:

- It runs while the browser is open, in a background tab that closes itself when it has finished. A run missed while the browser was closed happens about a minute after the browser starts again.
- A scheduled run cannot ask for permission. If the browser has withdrawn access to the sync folder, that run saves a ZIP instead.
- If your browser is set to ask where to save every download, it will ask for each backup too.
- The card shows when the last backup ran and what it saved.

**Table view** (linked at the bottom of the panel) is the full-width table of all conversations and projects, with sorting, model history and export tracking.

### What a project ZIP contains

```
instructions.md         the project's custom instructions
files/                  knowledge files
chats/                  one transcript per conversation
artifacts/<chat>/       artifacts and the files Claude made, unless that option is off
attachments/<chat>/     uploads and pasted text, when that option is on
manifest.json           what was saved, from where, how faithful, with hashes
```

### What a Claude Code session contains

```
<Session title>.md      what you asked, what Claude said, each tool call and its result
artifacts/              pages Claude published with its Artifact tool
files/                  files Claude wrote, rebuilt from the session
files/sent/             files Claude sent you, as claude.ai stores them
artifacts.json          each file above and how it was obtained
```

**Download Code sessions** saves one folder like this per session in a ZIP with a `manifest.json`. Export everything and Sync to a folder put the same folders under `Code/`. With the JSON chat format, the transcript is the session and its full event stream as claude.ai returns them.

### Chat formats

| Format | Contents |
| --- | --- |
| Markdown | The current branch, readable, with optional metadata, thinking and artifacts |
| JSON | Everything the API returns, including every branch and all metadata |
| Plain text | The current branch with `User:` and `Claude:` prefixes |
| PDF | Opens a print view; choose "Save as PDF". Single chats, or several as one document |

## Development

```
src/                 the extension, one copy for every browser
  panel.html/js      the main interface: toolbar popup, side panel and tab in one page
  openai.html/js/css the ChatGPT and Codex export tab
  verify.js          backup verification controls shared with the offline checker
  lib/openai-*.js    read web history and local files, build transcripts and ZIPs
  panel-library.js   the Library tab: search, folders, and actions on ticked chats
  panel-insights.js  limits, sizes, and the prompt for originals
  background.js      content-script injection, the side panel or popup choice, the backup alarm
  browse.html/js     the full table view
  print.html/js      the print view behind PDF export
  page-button.js     the download button on claude.ai pages
  theme.css          design tokens; every page reads its colours from here
  lib/api.js         claude.ai client (direct calls, with a relay through an open tab as fallback)
  lib/files.js       file downloads and the fidelity record
  lib/exporter.js    chat exports and ZIPs
  lib/projects.js    project export
  lib/account.js     export everything
  lib/sync.js        sync to a folder
  lib/code.js        Claude Code sessions: transcripts, published pages, files written and sent
  lib/usage.js       usage limits and the size estimate for a chat
  lib/folders.js     the user's own folders
  lib/manage.js      moving and deleting chats, checked against a fresh list
  lib/search.js      the index behind search inside messages
  lib/store.js       extension storage helpers
  lib/i18n.js        translations: t() and tn(), the language chosen in Options, right-to-left
  lib/utils.js       Markdown and text conversion, artifacts, model names, backup, diagnostics
  vendor/            JSZip 3.10.1 and marked 18.3.0, byte for byte from npm
scripts/manifest.mjs the manifest for each browser, generated from one definition
scripts/build.mjs    copies src/ into dist/chrome and dist/firefox and writes each manifest
scripts/i18n.mjs     finds every English string in src/, checks the translations, writes the locale files
locales/             one translation file per language, keyed by the English text
tests/               unit tests (Vitest) and an end-to-end smoke test
```

| Command | What it does |
| --- | --- |
| `npm run build` | Build `dist/chrome` and `dist/firefox` |
| `npm run package` | Build and also write a release ZIP for each browser |
| `npm run package:next` | Start a new version by increasing the patch number once and packaging both browsers |
| `npm run check` | Syntax, missing-file and remote-resource checks |
| `npm run i18n` | How complete each translation is; `-- --check de` checks one language in full |
| `npm test` | Unit tests |
| `npm run test:e2e` | Loads the built Chrome extension in Chromium against simulated Claude, ChatGPT and Codex responses and offline files. Needs Playwright; see the note at the top of `tests/e2e/smoke.js` |

Interface text is written in English where it is used: `t('Saved {0}', name)` and `tn('{n} chat', '{n} chats', count)` in scripts, plain text in the HTML pages. The first argument must be a plain string literal, because the build finds the strings by reading the source.

The version lives in `package.json` only. Files in `src/lib/` and `src/content.js` can be injected into a tab more than once, so they must not declare anything with `const`, `let` or `class` at the top level; a test enforces this.

The web exporters rely on internal APIs at claude.ai and chatgpt.com. Those APIs can change without notice.

## Known limitations

- ChatGPT and Codex only expose the history and files available to your account. Some cloud tasks return only current turns. Files can expire, and some Canvas edits cannot be reconstructed. Private reasoning is excluded. Library management, scheduled backups and folder sync remain Claude features.
- The project and file endpoints are claude.ai's internal ones. They are undocumented and can change without notice.
- Word files usually come back as the text claude.ai extracted, and images sometimes as a preview. The manifest says which.
- Files Claude made in its sandbox are downloaded through claude.ai's internal addresses. Once claude.ai has discarded a conversation's sandbox, a file that was built by a script can no longer be had: it is listed as missing in `artifacts.json`. A text file Claude wrote with its file tools is rebuilt from the conversation and marked `reconstructed`; if Claude later changed it by running a command, the real file differs.
- The addresses for sandbox files and for Claude Code sessions could not be tried against a real account when this was written. A refusal is reported in the summary and in the manifest, never hidden.
- A Claude Code session is saved from claude.ai's record of it. Files Claude wrote in full are rebuilt from that record; files it only edited are not saved, and neither is anything a command produced unless Claude sent it to you. A published page that was built by a command is listed with its link.
- Memory is included in Export everything only when claude.ai returns it. Styles are not exported yet.
- ZIP exports are built in memory. Every export starts a new ZIP file each time it passes 256 MB, so a very large project or account arrives as several parts that unzip into the same folders. Sync to a folder writes file by file and has no such limit.
- Sync to a folder needs Chrome or Edge.
- Moving chats into a project relies on a call that could not be confirmed against a real account when it was written. The panel checks the result and says so if claude.ai moved nothing.
- The limits come from an undocumented call and are shown as claude.ai reports them. The size of a chat is an estimate from its text; project files, instructions and images are not counted, and some models have a larger window than 200k.
- Folders live in the extension on one computer. They do not appear in claude.ai's own sidebar and are not shared between browsers.
- Cowork tasks are not exported. Sessions of Claude Code run on your own computer and never synced to claude.ai are not on claude.ai to download.
- Automatic backups need the browser to be open.
- The translations are machine-made and largely unreviewed. A string that is missing in a language is shown in English.
- Exported files are not translated, and neither are the prompts the extension offers for Claude and Claude Code.
- Markdown and plain text exports contain only the currently selected branch.
- The ChatGPT and Codex web exports use chatgpt.com's internal addresses and could not be tried against a real account when they were written. Test them in your browser before relying on them for backups; the file imports work without them.
- The Firefox build is checked with Mozilla's linter. Its Claude tools have not been run in Firefox against a real account.

## Credits and licence

MIT; see [LICENSE](LICENSE).

DownloadMyThings began as a fork of [Claude Exporter](https://github.com/agoramachina/claude-exporter) by agoramachina, which builds on [Claude Conversation Exporter](https://github.com/socketteer/Claude-Conversation-Exporter) by socketteer. It bundles [JSZip](https://stuk.github.io/jszip/) and [marked](https://marked.js.org/) (both MIT). The colours and style follow the PracticallyZen design tokens.
