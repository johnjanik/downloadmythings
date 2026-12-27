# Publishing DownloadMyThings

A release has two halves. The first is automated: pushing a tag builds both browsers, runs the checks and attaches the ZIPs to a GitHub release. The second, submitting to the browser stores, is done by hand, because each store needs a developer account and a first listing that only the owner can create.

Store forms and rules change. Treat the answers below as a prepared draft and read each form as you fill it in.

## 1. Cut a release

1. Run `npm run package:next` once per new version, including builds distributed for testing. This increments the patch number in `package.json` and `package-lock.json` and packages both browsers. Use `npm run package` to reproduce an existing version. Commit both version files and the `docs/CHANGELOG.md` entry and merge to `main`.
2. On `main`, tag the release commit and push the tag.

```bash
version=$(node -p "require('./package.json').version")
git tag "v$version"
git push origin "v$version"
```

The Release workflow refuses a tag that does not match `package.json` or is not on `main`. It publishes `downloadmythings-chrome-<version>.zip`, `downloadmythings-firefox-<version>.zip` and `SHA256SUMS.txt`. The ZIPs are reproducible: `npm run package` on the same commit gives the same bytes.

## 2. Before the first submission

- [ ] Run the extension on a real claude.ai account in Chrome and in Firefox. Test optional site access, active and archived ChatGPT chats, Codex cloud tasks and offline files in both browsers too.
- [ ] Take screenshots at 1280x800: the panel on a project, the Library, the Backups card, an unzipped project with its manifest.
- [ ] Decide the support contact shown in the stores. Each store publishes the developer's contact email.
- [ ] Privacy policy address: `https://github.com/johnjanik/downloadmythings/blob/main/docs/PRIVACY.md`

## 3. Listing text

**Name**: DownloadMyThings

**Summary** (fits Chrome's 132 characters):

> Download your Claude projects and files, ChatGPT chats and Codex sessions. Free, local and open source.

**Description**:

> DownloadMyThings saves your Claude, ChatGPT and Codex work on your computer. It is free and open source.
>
> Save ChatGPT and Codex transcripts from web history or local files, including archived chats and optional thinking summaries.
>
> **Claude features**
>
> - Whole projects: instructions, knowledge files and chats in one ZIP, or just the files, or just the chats
> - Export everything: every project and every chat in the account in one action
> - Chats as Markdown, JSON, plain text or PDF, with uploads saved as real files
> - Sync to a folder: an incremental copy of the whole account that rewrites only what changed (Chrome and Edge)
> - Backups on demand, or automatically every day or week
> - A Library of every chat, with search inside messages from an index kept on your computer
> - A manifest in every project ZIP that says how faithful each file is, with a SHA-256
> - Folders for chats and projects, and bulk move and delete with a confirmation that states the count
> - Your Claude limits and the size of the open chat at a glance
> - Works from any tab, as a side panel or a popup
>
> Everything runs in your browser. The extension reads claude.ai and, with optional permission for web exports, chatgpt.com. DownloadMyThings has no server, analytics or account.
>
> Source code: https://github.com/johnjanik/downloadmythings
>
> DownloadMyThings is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI. The sites' web interfaces can change without notice.

**Category**: Productivity (Chrome: Tools or Workflow and planning)

The name does not contain another company's mark. The listing identifies supported services and carries the non-affiliation line.

## 4. Chrome Web Store

Needs a Chrome Web Store developer account, which has a small one-time registration fee. Upload `downloadmythings-chrome-<version>.zip`.

**Single purpose**: Lets users export their own Claude projects and files, ChatGPT chats and Codex transcripts.

**Permission justifications**:

| Permission | Justification |
| --- | --- |
| Host access to `https://claude.ai/*` | Reads the user's own conversations, projects and files from their signed-in session so they can be saved to disk, and moves or deletes chats when the user confirms it |
| Optional host access to `https://chatgpt.com/*` | Reads signed-in ChatGPT and Codex cloud history on request. File import works offline |
| Optional host access to `https://codex-cloud-backend.chatgpt.com/*` | Reads Codex Cloud threads, turns and items when included in a web export or comparison |
| `storage` | Stores settings, export history, the backup schedule, the user's folders and, if the user switches it on, a local search index |
| `tabs` | Reads the address of the current tab to show the conversation or project open there, and opens the extension's own pages for long exports and scheduled backups |
| `scripting` | Adds the download button to claude.ai tabs that were open before the extension was installed or updated |
| `sidePanel` | Opens the extension's panel as a side panel |
| `alarms` | Runs the automatic daily or weekly backup the user sets up |

**Remote code**: No. All code ships in the package. The two bundled libraries (JSZip 3.10.1, marked 18.3.0) are byte for byte the npm releases; `tests/vendor.test.js` pins their hashes.

**Data use**: The extension handles website content and personal communications (the user's own conversations) on the user's device only, to save them to the user's disk. Nothing is transmitted to the developer or any third party, sold, or used for any other purpose. Fill in the data-use form to match and certify the three statements at its end.

## 5. Firefox Add-ons

Needs a free Firefox account at addons.mozilla.org. Upload `downloadmythings-firefox-<version>.zip` as a listed add-on.

- The manifest already carries the add-on ID and declares that no data is collected (`data_collection_permissions: none`).
- **Source code**: the package is the source. No bundler or minifier is run on our own code.
- **Notes to reviewer**: "Built with `npm ci && npm run package` from the tagged commit. The build copies `src/`, adds the source ID to the export page and writes the manifest. `vendor/jszip.min.js` is JSZip 3.10.1 and `vendor/marked.umd.js` is marked 18.3.0, unmodified from npm, with SHA-256 hashes pinned in `tests/vendor.test.js`. Web exports use signed-in sessions at claude.ai and optionally chatgpt.com. ChatGPT JSON and Codex JSONL files can be tested offline."
- Sync to a folder does not appear in Firefox, which has no folder access for extensions.

## 6. Microsoft Edge Add-ons

Needs a free Partner Center developer account. Upload the Chrome ZIP unchanged; Edge runs the same Manifest V3 package. Reuse the listing text and the permission justifications above.

## 7. After the first listing

- Each store assigns its own ID on first submission. Once they exist, uploads can be added to the Release workflow (Chrome Web Store API, `web-ext sign` for Firefox, the Edge Add-ons API) with the credentials stored as repository secrets. That step is not built yet, because it cannot be written or tested without the IDs and accounts.
- Update `README.md` and `docs/INSTALL.md` with the store links.

## 8. Translations

The interface is translated into 34 languages besides English (see `locales/`). The build writes `_locales/<language>/messages.json` for each, and the manifest's description comes from there, so the stores show the short description in the visitor's language without further work. The long description and the screenshots are still English only; each store lets you add localized listings by hand.

Two languages, Levantine Arabic and Sanskrit, are kept in `i18n-extra/` instead of `_locales/`, because browsers and stores only expect languages they offer themselves. They are chosen in Options.

The translations are machine-made. Before promoting a language in a store listing, have a native speaker read it.
