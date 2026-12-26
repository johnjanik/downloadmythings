# Export ChatGPT and Codex

[Build and load DownloadMyThings](INSTALL.md), then choose **ChatGPT & Codex** at the top of the panel. Keep the export tab open until the last download finishes. You can close the popup. You do not need a Claude account.

## Back up a web workspace

1. Sign in to [chatgpt.com](https://chatgpt.com/) in the same browser profile and select your workspace.
2. Choose **All web data → Load history**. Grant access to chatgpt.com when prompted. Check the list for warnings about sources that could not be read.
3. Leave the filters clear. Keep **Include uploads, generated files, images, Canvas documents and code** checked. Choose **JSON** to retain all available visible branches. Enable **Include tool calls, results and diffs** if you want Codex patches.
4. Click **Download all matches**. Allow multiple downloads if the browser asks. Extract every ZIP part into the same directory and open `manifest.json` in the last part.

Repeat for any other workspace. Add local Codex sessions separately.

### What the list includes

| Item type | What you can save |
| --- | --- |
| ChatGPT chats | Active and archived chats, including chats found through projects. A chat listed twice is saved once. Files on other visible branches are included even when the transcript uses only the current branch. |
| Codex cloud tasks | Active and archived tasks, available turns and worklog messages. The exporter requests the turn history when the task summary only has the current exchange. Check the transcript for any warning that only current turns were available. |
| Project instructions and files | One selectable row per project. A project row saves its name and ID, available instructions and project files. Its chats have their own rows. Search by the project name to find both. |
| Library files and images | Files listed in native Library folders and images from the generated-image list. External provider mounts are skipped. |

To limit the download, filter by type, title, archive status or last update date. Dates include both local days. Items with no usable date stay in the list. **Select all matches** includes rows beyond **Show more**. Changing a filter clears the selection. **Download selected** only includes checked rows.

Use **ChatGPT** or **Codex cloud** to load just that history. For a single item, open the extension from its page and choose **Use open tab**, or paste the private address under **Load one chat or task by link**. Supported paths on chatgpt.com include `/c/<id>`, `/g/<project-or-GPT>/c/<id>` and `/codex/tasks/<id>`. Public share links are unsupported.

The web reader uses internal APIs that can change. It cannot fetch deleted chats, expired files, repository checkouts or threads outside the lists and details the workspace provides. A missing project chat may still work by direct link. Check sign-in, workspace and site access after a failed request. After HTTP 429, wait before retrying a smaller selection. Never paste session credentials into the extension.

## Import a ChatGPT data export offline

Use **ChatGPT → Open ChatGPT files** to select your [ChatGPT data export](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data) ZIP. For a large archive, extract it and choose **Open export folder**. You can also select `conversations.json` or all numbered files such as `conversations-000.json` together.

The importer reads conversation JSON and looks up referenced attachments by file ID. A ZIP or extracted folder can supply file bytes. JSON alone can still supply inline artifacts. Missing and ambiguous matches are reported. Offline imports never request the missing files online.

Extract the ZIP first if it or its combined conversation JSON exceeds 256 MiB. Individual attachments over 256 MiB are skipped during offline import. Large JSON files can use substantial memory.

## Import local Codex sessions

Use **Local Codex → Add folder** twice, once for `sessions` and once for `archived_sessions` if present. Choose the session folders inside the Codex home directory. Folder mode reads only `rollout-*.jsonl` files, including nested dates. **Add files** accepts individual JSONL session logs. Individually selected files have no directory information and appear as **Unclassified**. Sessions are combined by ID and filtered by file modification date.

| Platform | Default Codex home |
| --- | --- |
| macOS and Linux | `~/.codex` |
| Windows | `%USERPROFILE%\.codex` |
| Custom configuration | The directory in `CODEX_HOME` |

On macOS, press Command+Shift+G in the picker and enter the path. On Linux, Ctrl+H commonly shows hidden folders. In Windows, paste the path into the address bar. For WSL sessions, use the Linux user's Codex home. Select only the session folders. Authentication, configuration and database files are unnecessary.

The exporter can save embedded images and optional diffs. It never runs commands or reads filesystem paths mentioned in a log.

## Choose what to keep

- **Markdown** and **Plain text** follow the selected branch when available. **PDF** prints transcripts only. Choose **Save as PDF** in the print dialog.
- **JSON** preserves visible ChatGPT branches and available Codex attempts with parent links when a turn tree is supplied. All formats omit internal instructions, raw logs and encrypted data.
- **Metadata** adds available dates, model and source link. **Include available thinking summaries** keeps visible summaries. Private reasoning is unavailable.
- **Include tool calls, results and diffs** can expose private code, credentials and paths. Available Codex diffs are also saved as files when file export is enabled.
- File export is on by default. Turn it off for transcripts alone. This hides the separate project and Library rows. Review files before opening or sharing them.

## Check the archive

A single transcript with no accompanying files downloads directly. Multiple items or an item with files produce a ZIP. Look for `Active/`, `Archived/` and `Unclassified/`, project folders under `Projects/`, cloud tasks under `Codex/` in mixed exports, and standalone files under `Library/` or `Images/`. A chat with files has a folder containing the transcript, `files/` for uploads and `artifacts/` for generated content.

The manifest lists source warnings, successful items, failures and file paths. If a web file has several references, the archive keeps one copy and points each reference to that path. The file totals count saved copies and missing references. Incomplete files are included in the saved count.

| File status | Meaning |
| --- | --- |
| `original` | File bytes or inline content from the source, including edited writing blocks and labeled code snippets. |
| `reconstructed` | A legacy Canvas document rebuilt from creation, full rewrites and supported literal edits. |
| `incomplete` | A version gap or unsupported edit prevented a full reconstruction. The last recoverable text is saved. |
| `missing` | No usable copy was available. The entry gives the reason. |

Files can expire or be served from an unsupported address. The exporter accepts signed downloads only from the chatgpt.com file endpoint. It does not follow arbitrary links in a reply.

A new ZIP part starts after 256 MiB of uncompressed content, at a file boundary. A single file can exceed that size. **Stop** cancels outstanding requests and prevents further downloads. Parts already saved remain on disk. **Clear list** removes the current selection. Closing the tab releases the data and file references held in memory. Site access remains granted until you revoke it. See [Privacy](PRIVACY.md).
