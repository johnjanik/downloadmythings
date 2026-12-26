# Export ChatGPT and Codex

[Build and load DownloadMyThings](INSTALL.md), then choose **ChatGPT & Codex** in the panel. Keep the export tab open until the last download finishes. You can close the popup. You do not need a Claude account.

## Back up a web workspace

1. Sign in to [chatgpt.com](https://chatgpt.com/) in the same browser profile, select your workspace and leave that tab open. The exporter can use it to retry refused file downloads.
2. Choose **All web data**. Leave **Markdown** selected for readable transcripts or choose **JSON** to include all available visible branches.
3. For a complete web backup, choose **Export everything**. Allow access to ChatGPT and its file host. This loads a fresh list, includes all available files and requests saved memories. It ignores selection, filters and file exclusions. If the format is set to PDF, this action uses Markdown transcripts.
4. Allow multiple downloads if prompted. Extract all ZIP parts into the same directory. Open `manifest.json` in the last part and check the original file count, byte count, missing references and warnings.

For a custom backup, use **Load history**. Review warnings before you download. Choose an entire project from the project menu, filter by title, item type, date or archive status, or select individual rows. **Download selected** saves checked rows. **Download all matches**, **Download files only** and **Download chats only** apply to all matches, including rows beyond **Show more**. Changing filters clears your selection. Only **Export everything** requests saved memories.

### What the browser can retrieve

| Source | Contents |
| --- | --- |
| ChatGPT | Active and archived conversations, including those in projects. Attachments, generated files, Canvas documents and code can come from any visible branch. |
| ChatGPT projects | Instructions, available project files and a project manifest. Choose **Download entire project** to include its chats, attachments and artifacts. |
| Library and images | Native Library folders, files and generated images. External provider mounts are skipped. |
| Codex cloud | Active and archived tasks, available environment names and IDs, environment-specific tasks, turns, messages, embedded images, patches and recoverable source. Some tasks return only their current turns. A warning appears if the workspace returns no tasks. |
| Local Codex | Sessions from the CLI, IDE or desktop app, plus any project folders you explicitly choose. These are separate from web history. |

**ChatGPT** and **Codex cloud** can each load just that history. For a single item use **Use open tab**, or paste a private link under **Load one chat or task by link**. Supported paths on chatgpt.com include `/c/<id>`, `/g/<project-or-GPT>/c/<id>` and `/codex/tasks/<id>`. Shared conversation links are unsupported.

## Retry an incomplete download

1. Keep a signed-in ChatGPT tab open. Check the workspace and the extension's site access. After a rate limit, wait for it to clear.
2. Choose **All web data → Load history**. Choose **Select from previous manifest…** and open the root `manifest.json` from the last ZIP. On the same page immediately after an export you can use **Select incomplete items**.
3. Review the selection and file settings, then click **Download selected**. This creates a separate backup of matching items, including their files. Keep the earlier ZIP.

The selection is local. The exporter matches source and ID against the current list. It ignores URLs and paths in the manifest. It selects failures and items with warnings, missing files, incomplete reconstructions or extracted text. An older manifest cannot select tasks it never listed. Use a fresh **Export everything** to include newly discovered items.

A `lookup` error means the service did not provide a usable file link. A `content` error concerns the file transfer, and `validation` means the response failed a file check. `not-requested` means an earlier session failure or rate limit prevented a request. A 403 indicates refusal and a 404 can indicate an expired or unavailable file. The extension cannot restore deleted files or content the service no longer returns. Never paste credentials into the extension.

## Import a ChatGPT data export offline

Use **ChatGPT → Open ChatGPT files** to select a [ChatGPT data export](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data) ZIP. For a large archive, extract it and choose **Open export folder**. You can also select `conversations.json` or all numbered files such as `conversations-000.json` together.

The importer reads conversation JSON and looks up referenced attachments by file ID. A ZIP or extracted folder can supply file bytes. JSON alone can still supply inline artifacts. Missing and ambiguous matches are reported. Offline imports never request missing files online.

Extract the ZIP first if it or its combined conversation JSON exceeds 256 MiB. Individual attachments over 256 MiB are skipped during offline ChatGPT import. Large JSON files can use substantial memory.

## Import local Codex projects and sessions

For the exact current project tree, use **Local Codex → Add project folder…** and select the source directory. This copies all files the browser supplies, with nested directories and native extensions. A project may contain private files and credentials. Review your selection and protect the resulting ZIP.

For transcripts and recoverable edits, use **Add folder…** for `sessions` and again for `archived_sessions` under the Codex home directory. This picker reads only `rollout-*.jsonl` files, including nested dates. **Add files…** accepts individual JSONL logs. Individually selected logs appear as **Unclassified**. Sessions are grouped by the recorded working directory when available. The exporter never follows a filesystem path from a log.

| Platform | Default Codex home |
| --- | --- |
| macOS and Linux | `~/.codex` |
| Windows | `%USERPROFILE%\.codex` |
| Custom configuration | The directory in `CODEX_HOME` |

On macOS, press Command+Shift+G in the picker and enter the path. On Linux, Ctrl+H commonly shows hidden folders. In Windows, paste the path into the address bar. For WSL sessions, use the Linux user's Codex home.

Cloud tasks and local logs can contain only patches. The exporter saves these and can reconstruct complete file additions and supported edits with an exact base. A partial change to a pre-existing file cannot provide the full source. A cloud environment listing does not provide a repository checkout.

## Choose what to keep

- **Markdown** and **Plain text** follow the selected branch when available. Optional YAML front matter adds metadata to Markdown. **JSON** preserves visible ChatGPT branches and available Codex attempts with parent links. The exporter excludes system and developer messages, private reasoning and encrypted data.
- **PDF (print)** prints transcripts only. To download existing PDFs, choose Markdown, plain text or JSON and leave **Include original files and artifacts** on.
- File settings control project files, instructions, uploads, generated files, patches, reconstructed code and snippets. The ZIP preserves native file types including PDF, Markdown, LaTeX, Python, C, Swift, images and archives. There is no extension allowlist for original files.
- **Include tool calls, results and diffs** adds tool activity to transcripts. Codex patches and source can be saved independently. Review exports before sharing them.

## Check the archive

A single transcript without accompanying files can download directly. Combined backups use `Chats/`, `Projects/<name>/`, `Codex/`, `Library/` and `Images/`. Project folders can contain `instructions.md`, `files/`, `chats/`, `attachments/`, `artifacts/` and a project manifest. Individual history exports also use `Active/`, `Archived/` and `Unclassified/`. A Codex task with files gets an `artifacts.json` index.

Each saved file entry records its archive path, byte count and SHA-256 hash. Repeated references to a stored web file share one copy. The root manifest counts original bytes once. It counts snippets separately from files. A saved chat can have missing attachments, so check both the item and file totals.

| Fidelity | Meaning |
| --- | --- |
| `original` | Available source bytes or inline content. The `source` field and separate original and inline counts distinguish them. |
| `snippet` | A code block or visible script extracted from a message. |
| `reconstructed` | A document or source file rebuilt from available edits. Later changes outside the recorded edits may be absent. |
| `incomplete` | The last complete version was saved because a later edit could not be applied reliably. |
| `extracted-text` | Only extracted attachment text was available. A separate `.txt` extension identifies it. |
| `missing` | No usable copy was available. The entry gives the reason. |

A new ZIP part starts after 256 MiB of uncompressed content, at a file boundary. A single file can exceed that size. **Stop** cancels outstanding requests and prevents further downloads. Parts already saved remain on disk. Closing the tab releases data and file references held in memory. See [Privacy](PRIVACY.md).
