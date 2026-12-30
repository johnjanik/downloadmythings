# Export ChatGPT and Codex

[Build and load DownloadMyThings](INSTALL.md), then choose **ChatGPT & Codex** in the panel. Keep the export tab open until the last download finishes. You can close the popup. You do not need a Claude account.

## Back up a web workspace

1. Sign in to [chatgpt.com](https://chatgpt.com/) in the same browser profile, select your workspace and leave that tab open. The exporter can use it to retry refused file downloads.
2. Choose **All web data**. Leave **Markdown** selected for readable transcripts or choose **JSON** to include all available visible branches.
3. For a complete web backup, leave **Include Codex Cloud threads** checked and choose **Export everything**. Allow access to ChatGPT, its file host and Codex Cloud when prompted. This loads a fresh list, includes all available files and requests saved memories. It ignores selection, filters and file exclusions. If the format is set to PDF, this action uses Markdown transcripts.
4. Allow multiple downloads if prompted. Extract all ZIP parts into the same directory. Open `manifest.json` in the last part and check the original file count, byte count, missing references and warnings.

For a custom backup, use **Load history**. Review warnings before you download. Choose an entire project from the project menu, filter by title, item type, date or archive status, or select individual rows. **Download selected** saves checked rows. **Download all matches**, **Download files only** and **Download chats only** apply to all matches, including rows beyond **Show more**. Changing filters clears your selection. Only **Export everything** requests saved memories.

### Understand the history count

**All web data → Load history** counts every distinct row the workspace returned before filtering. The breakdown separates ChatGPT chats, projects, Library files, images, Codex cloud tasks and Codex environments. A chat listed in a project and in general history counts once. The number of matches changes with the filters. These counts describe the list before any files are downloaded.

When Codex lists return no tasks, the other sources can still have many results. Use **All types → Codex cloud tasks** to see only the tasks in this list. If a task is visible in the same workspace online, try **Load one chat or task by link**. For a local checkout, choose **Local Codex → Add project folder…**. A failed request shows a separate warning because the corresponding count may be incomplete.

### What the browser can retrieve

| Source | Contents |
| --- | --- |
| ChatGPT | Active and archived conversations, including those in projects. Attachments, generated files, Canvas documents and code can come from any visible branch. |
| ChatGPT projects | Instructions, available project files and a project manifest. Choose **Download entire project** to include its chats, attachments and artifacts. |
| Library and images | Native Library folders, files and generated images. External provider mounts are skipped. |
| Codex cloud | Active and archived tasks, available environment names and IDs, environment-specific tasks, turns, messages, embedded images, patches and recoverable source. Some tasks return only their current turns. An empty task list is noted on screen and in the export manifest. |
| Local Codex | Sessions from the CLI, IDE or desktop app, plus any project folders you explicitly choose. These are separate from web history. |

**ChatGPT** and **Codex cloud** can each load just that history. For a single item use **Use open tab**, or paste a private link under **Load one chat or task by link**. Supported paths on chatgpt.com include `/c/<id>`, `/g/<project-or-GPT>/c/<id>` and `/codex/tasks/<id>`. Shared conversation links are unsupported.

**Codex cloud → Load history** checks the task dashboard and personal and workspace Cloud environment lists on chatgpt.com. **Include Codex Cloud threads** adds active and archived threads from `codex-cloud-backend.chatgpt.com`. It requests optional permission for that host and uses the same signed-in ChatGPT workspace. Turning the option off clears the selection and skips thread requests, including during workspace comparisons. You can still export dashboard tasks and environments. Regular ChatGPT history and local imports do not request this permission.

The exporter follows page cursors and puts turns in chronological order. If Codex Cloud rejects a full page even after smaller requests, the exporter requests turn metadata and retrieves each turn's items separately. If those requests are also rejected before any turns are read, it tries the thread's item history. A failure after a partial read preserves the available messages with a warning. A failed thread entry in the manifest identifies the request under `cloudStage` as `turns` or `items`.

The environment picker checks personal (`user`) and shared (`workspace`) lists independently. If an entry cannot be read, the exporter keeps valid entries and reports the affected scope. A warning can appear alongside a nonzero environment count. A thread with no unambiguous environment match can still be exported by itself.

An environment entry records its name and ID. It can group tasks when the API provides a matching identifier. Completed file changes can produce reconstructed source. To back up the original working tree on your computer, use **Local Codex** and select its project folder. A retry selection from an older manifest only matches entries in that manifest. Use **Codex cloud** separately to download newly discovered tasks.

## Verify a backup

1. Open **ChatGPT & Codex → Verify a backup → Choose ZIP parts…**. Select every ZIP from one export together, including the last part. Keep the original ZIP names. You can also select the root `manifest.json` alone to see what was recorded.
2. Check **Verified** and **Missing refs** separately. A backup can contain every listed original and still have missing references. Expand **Show affected files on this device** to see the names. Several references can point to the same file.
3. To check your own originals, choose **Compare a folder…**. Content matches require an equal file extension, byte count and SHA-256. Project path matches also require the same relative path under one **Local Codex** project with that folder name. The check covers files the browser supplies. Run it once per folder.
4. To check web coverage, keep the correct workspace open and choose **Compare with ChatGPT** in the extension. This reads the available lists, chats, tasks and files again. It can take as long as an export and use as much bandwidth. It skips saved memories. Check the unavailable references, failed items, warnings and missing task or environment IDs.
5. **Save counts only** downloads `backup-check.json` with the archive results and the latest comparisons. **Clear results** drops the selections.

The ZIP check compares the sizes and SHA-256 hashes of files recorded in recent DownloadMyThings manifests. It also checks the presence of listed transcripts, metadata and indexes. A PDF header and end marker are basic checks for truncation. **Inside ZIPs** counts names one level inside verified ZIP attachments. The inner files have no individual hashes in the outer manifest. Files over 512 MiB and root manifests over 32 MiB exceed the checker's per-entry limits.

The current workspace can change since the export. It may omit expired files, other workspaces, local sessions or entire task lists. A matching hash confirms file content. It cannot establish that every file was discovered. If no Codex cloud data appears, see [Import local Codex projects and sessions](#import-local-codex-projects-and-sessions).

For a standalone offline copy, run `node scripts/backup-checker.mjs backup-checker.html` from the repository and open the resulting HTML file in Chrome or Firefox. You can optionally append the path to a root manifest to prefill aggregate counts. The offline page supports ZIP and folder checks. Workspace comparison requires the extension.

## Retry an incomplete download

After installing a new build, close earlier export tabs and open **ChatGPT & Codex** from the updated extension. In Chrome, loading another unpacked directory can create a second copy. Disable any older copy at `chrome://extensions` and reload the updated one. In Firefox, load the new `manifest.json` at `about:debugging#/runtime/this-firefox`. Check the version and build ID next to **DownloadMyThings**. The download summary repeats this information and names the ZIP containing the root manifest.

1. Keep a signed-in ChatGPT tab open. Check the workspace and the extension's site access. After a rate limit, wait for it to clear.
2. Choose **All web data → Load history**. Choose **Select from previous manifest…** and open the root `manifest.json` from the last ZIP. On the same page immediately after an export you can use **Select incomplete items**.
3. If the previous manifest has version information, compare its build with the active one shown in the selection message. **Select failed items only** narrows the selection to items with no successful export. This button appears when the selection can be narrowed. **Select incomplete items** restores the wider selection, including saved chats with missing files.
4. Review the selection and file settings, then click **Download selected**. This creates a separate backup of matching items, including their files. Keep the earlier ZIPs.

The selection is local. The exporter matches source and ID against the current list. It ignores URLs and paths in the manifest. It selects failures and items with warnings, missing files, incomplete reconstructions or extracted text. Earlier versions counted edits without complete source as missing files, so their sessions are selected for retry as well. From 0.6.3 onward, a saved patch alone does not trigger a retry. An older manifest cannot select tasks it never listed. Use a fresh **Export everything** to include newly discovered items.

A `lookup` error means the service did not provide a usable file link. A `content` error concerns the file transfer, and `validation` means the response failed a file check. `not-requested` means an earlier session failure or rate limit prevented a request. A 403 indicates refusal and a 404 can indicate an expired or unavailable file. The extension cannot restore deleted files or content the service no longer returns. Never paste credentials into the extension.

If ChatGPT provides two approved file links, the exporter can try the second when the first fails or returns invalid bytes. It recognizes the content, proxy and public file routes on ChatGPT and checks the byte count when the lookup supplies it. It can also request an explicit download. Unsupported addresses remain missing references. The manifest records a broad address category for diagnosis without storing the signed link.

Some Library download links require a signed-in request to ChatGPT. The exporter checks the link against the known file and Library IDs and requires a named file response. It tries an alternate Library download lookup when the preview fails. It checks the byte count against the file lookup or Library listing when available.

When a generated file has both a sandbox path and a stored file ID, the exporter can use that ID if the sandbox link fails. It also tries the conversation attachment route and explicit sandbox download when applicable. For generated images whose storage key contains a sandbox path, it can retry that exact path in the originating message. It keeps separate versions from different messages. A matching filename in another chat or in the Library cannot establish that the bytes are the same.

If a Library link returns HTTP 415, the exporter can request a named download by Library ID. It only tries the inline route when it has an independent size to check. A short reference rejected with HTTP 422 remains missing unless a descriptor supplies a corresponding stored file. Missing files stay visible in the manifest.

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

Cloud tasks and local logs can contain only patches. The exporter saves these and can reconstruct complete additions and supported edits with an exact base. A single unified edit can also supply the full output when both ranges start on line one, all line counts match and an explicit end-of-file marker identifies the final output line. A partial change to a pre-existing file cannot provide the full source. A cloud environment listing does not provide a repository checkout.

Open the session's `artifacts.json` and find the source filename. For unresolved edits, `patchPaths` lists the saved changes in order, relative to the root of the ZIP parts. A patch may cover several files. If the exporter has an earlier version but cannot apply a subsequent change, it puts that version in a separate `.last-known.txt` file. Check the patches against your project before using the earlier copy.

## Choose what to keep

- **Markdown** and **Plain text** follow the selected branch when available. Optional YAML front matter adds metadata to Markdown. **JSON** preserves visible ChatGPT branches and available Codex attempts with parent links. The exporter excludes system and developer messages, private reasoning and encrypted data.
- **PDF (print)** prints transcripts only. To download existing PDFs, choose Markdown, plain text or JSON and leave **Include original files and artifacts** on.
- File settings control project files, instructions, uploads, generated files, patches, reconstructed code and snippets. The ZIP preserves native file types including PDF, Markdown, LaTeX, Python, C, Swift, images and archives. There is no extension allowlist for original files.
- **Include tool calls, results and diffs** adds tool activity to transcripts. Codex patches and source can be saved independently. Review exports before sharing them.

## Check the archive

A single transcript without accompanying files can download directly. Combined backups use `Chats/`, `Projects/<name>/`, `Codex/`, `Library/` and `Images/`. Project folders can contain `instructions.md`, `files/`, `chats/`, `attachments/`, `artifacts/` and a project manifest. Individual history exports also use `Active/`, `Archived/` and `Unclassified/`. A Codex task with files gets an `artifacts.json` index.

Each saved file entry records its archive path, byte count and SHA-256 hash. Repeated references to a stored web file share one copy. The root manifest counts original bytes once. It counts snippets separately from files. A saved chat can have missing attachments, so check both the item and file totals.

After checking all parts, expand **Show affected files on this device**. For a missing sandbox reference, the checker lists verified Library files with the same filename when available. They can have different contents, so the missing reference remains in the total. The counts-only report excludes filenames and paths.

| Fidelity | Meaning |
| --- | --- |
| `original` | Available source bytes or inline content. The `source` field and separate original and inline counts distinguish them. |
| `snippet` | A code block or visible script extracted from a message. |
| `reconstructed` | A document or source file rebuilt from available edits. Later changes outside the recorded edits may be absent. |
| `patch-only` | Only the recorded edits are available. The source entry points to the patches and has no file path or checksum of its own. The manifest counts these entries under `files.patchOnly` when present. |
| `incomplete` | The last complete version was saved because a later edit could not be applied reliably. |
| `extracted-text` | Only extracted attachment text was available. A separate `.txt` extension identifies it. |
| `missing` | No usable copy was available. The entry gives the reason. |

A new ZIP part starts after 256 MiB of uncompressed content, at a file boundary. A single file can exceed that size. **Stop** cancels outstanding requests and prevents further downloads. Parts already saved remain on disk. Closing the tab releases data and file references held in memory. See [Privacy](PRIVACY.md).
