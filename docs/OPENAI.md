# Export ChatGPT and Codex transcripts

[Build and load DownloadMyThings](INSTALL.md), then click **ChatGPT & Codex** at the top of the panel. The exporter opens in its own tab, so a long download can continue when the popup closes. Keep that tab open. You can use it without signing in to Claude.

## Choose a source

### ChatGPT or Codex cloud

1. Sign in to [chatgpt.com](https://chatgpt.com/) in the same browser profile. Choose the workspace that contains your history.
2. Choose **ChatGPT** or **Codex cloud** and click **Load history**. Allow access to chatgpt.com when prompted. The extension reads the active and archived lists separately. If a list fails, check the warning before treating the result as a complete backup.
3. For a single item, open the extension from the chat or task page and choose **Use open tab**. Alternatively, expand **Load one chat or task by link** and paste the private page address. Supported paths include `/c/<id>`, `/g/<project-or-GPT>/c/<id>` and `/codex/tasks/<id>` on chatgpt.com. Public share links are unsupported.

The web reader uses the site's internal APIs, which can change. It can only list items returned to the signed-in workspace. If a project chat is missing, try its direct link or an offline data export. Codex cloud supports web tasks exposed by the task list and task detail APIs. Details may contain only the current turns. Check for a warning in the transcript and manifest. Other attempts, native cloud threads outside those APIs and the repository checkout are outside this export.

If a web request fails, check sign-in, workspace and site access in the browser's extension settings. After HTTP 429, wait before trying a smaller selection. Never paste session credentials into the extension.

### ChatGPT data export

Use **ChatGPT → Open ChatGPT files** and select your [ChatGPT data export](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data) ZIP. You can also extract it and select `conversations.json` or all numbered files such as `conversations-000.json` together. Only conversation JSON entries are opened in a ZIP. Extract the archive first if the ZIP or the combined conversation entries exceed 256 MiB. Very large JSON exports can require substantial browser memory. Load fewer files at once if needed.

### Local Codex

Use **Local Codex → Add folder** twice, once for `sessions` and once for `archived_sessions` if present. Choose the session folders inside the Codex home directory. Folder mode reads only `rollout-*.jsonl` files, including nested dates. **Add files** accepts individual JSONL session logs. Individual files have no directory information, so they are shown as **Unclassified**. The exporter combines entries by session ID and uses the file's modification date for filtering.

| Platform | Default Codex home |
| --- | --- |
| macOS and Linux | `~/.codex` |
| Windows | `%USERPROFILE%\.codex` |
| Custom configuration | The directory in `CODEX_HOME` |

On macOS, press Command+Shift+G in the picker and enter the path. On Linux, Ctrl+H commonly shows hidden folders. In Windows, paste the path into the address bar. For WSL sessions, use the Linux user's Codex home. Select only the session folders. Authentication, configuration and database files are unnecessary.

## Choose what to keep

Search by title and filter by archive status or last update date. Date ranges include both local days. Items without a usable date stay in the results. Changing a filter clears the selection. **Select all matches** includes rows beyond **Show more**.

- **Markdown** and **Plain text** use the selected ChatGPT branch. **PDF** prints the same transcript as text. Choose **Save as PDF** in the browser. A print job can combine several transcripts.
- **JSON** includes the visible ChatGPT branches with IDs, parent links and the current node, or the available Codex messages. JSON uses the same privacy options as other formats. It omits internal instructions, raw event records and encrypted data.
- **Metadata** adds available dates, model and source link. **Include available thinking summaries** keeps visible summary text when present. Private reasoning cannot be recovered. **Include tool calls, results and diffs** can expose code, commands, credentials or local paths. Review before sharing.
- Transcripts reference attachment names or media placeholders where available. The exporter does not retrieve attachment bytes or run commands.

Click **Download selected** or **Download all matches**. A single item saves one file. Multiple items save a ZIP with `Active/`, `Archived/` or `Unclassified/` folders. Inspect `manifest.json` for saved paths, warnings and failures. Large downloads split at the existing 256 MiB threshold, after a complete transcript. The last part holds the manifest. **Stop** cancels outstanding requests and prevents further downloads. Already downloaded parts stay on disk.

**Clear list** removes the current selection from the page. Closing the tab releases in-memory data and file references. The browser retains granted site access until you revoke it. The Claude Library, bulk account changes, folder sync and automatic backups remain separate. See [Privacy](PRIVACY.md).
