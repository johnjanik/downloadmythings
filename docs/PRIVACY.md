# Privacy policy

DownloadMyThings is a browser extension that saves your Claude projects, ChatGPT chats and Codex transcripts to your computer. This page says what it reads, what it can change, where it puts things, and what it never does.

## What it reads

When you use it, the extension reads from your signed-in claude.ai session, in your browser:

- your conversations, projects, project instructions, knowledge files and uploads, the files Claude made in them, and account memory when claude.ai returns it
- your Claude Code sessions on claude.ai: their titles, their messages and tool calls, and the files Claude sent you from them
- your usage against your plan's limits, to show it in the panel
- your organization ID, which claude.ai's addresses require

The **ChatGPT & Codex** tab reads web history only when requested. It asks for optional access to `https://chatgpt.com/*` and `https://files.oaiusercontent.com/*` and uses the browser's signed-in session. It reads a session token and, when available, the workspace ID in memory for requests to ChatGPT and the optional Codex Cloud service. They are never saved in extension storage or included in downloads. Lists and details can include titles, dates, IDs, messages, models, summaries, tool output and code changes. **Use open tab** checks the address of the original tab.

**All web data** can also read ChatGPT projects, native Library folders, generated images and Codex environments and tasks. **Export everything** also requests saved memories. File lookups and the ChatGPT Library `project-content` API use your session. The exporter checks the file and Library IDs against the requested item before using that API. Signed downloads on chatgpt.com can retry with cookies. If a direct file request fails, the extension can load a file reader into an open ChatGPT tab. This isolated script accepts file requests only from the extension's export tab. It never reads the page or sends data to page scripts. Signed file requests never include the session token. Requests to files.oaiusercontent.com omit cookies and credentials. File downloads reject redirects and arbitrary links from messages.

File imports stay offline. A ChatGPT ZIP or extracted export can supply attachments matched by ID. **Select from previous manifest** matches IDs against the current list locally. The local Codex session picker reads rollout logs including embedded images, available source changes and a project folder name. It never opens paths mentioned in a log. **Add project folder** separately copies all files supplied by the browser from the folder you choose. Projects, logs and exported patches may contain credentials and private material. Review exports before sharing them.

Codex dashboard tasks and environment lists use chatgpt.com. The exporter skips setup scripts and environment variables when writing environment metadata. **Include Codex Cloud threads** is enabled by default under **All web data** and **Codex cloud** and applies to **Compare with ChatGPT**. It requests optional access to `https://codex-cloud-backend.chatgpt.com/*`. With that permission the exporter sends the session token and workspace ID to this host only for read-only thread, turn and item requests. These requests omit cookies and reject redirects. Turn the option off to skip the additional host.

**Verify a backup** reads selected ZIPs, manifests and comparison folders on your computer. The standalone HTML checker runs offline. In the extension, **Compare with ChatGPT** separately reads current web data and original files with the permissions described above. It takes its request IDs from the current web lists. It skips saved memories and never uploads the archive, folder contents, paths or hashes. **Save counts only** includes the public exporter build ID and totals by file type, error and address category. Names, account and file IDs, signed links, file hashes and file contents are excluded.

## What it can change

Two actions change your claude.ai account, and only when you start them: moving chats into a project, and deleting chats. Each shows how many chats it will affect and waits for you to confirm. ChatGPT and Codex exports are read-only. Your original files are left in place.

## Where it goes

- Exports are written to your Downloads folder, or to the folder you chose for Sync to a folder.
- Nothing is sent to the developer. The export services are `claude.ai` and, only for web data you request, `chatgpt.com`, `files.oaiusercontent.com` and `codex-cloud-backend.chatgpt.com`. There is no server, no analytics, no advertising, no account and no install ID.

## What it keeps in the browser

The ChatGPT and Codex tab holds selections and file references in memory. Closing the tab releases them. The browser remembers any site permission you grant until you revoke it in extension settings.

The extension stores these settings and Claude records on your computer in its own browser storage.

- your settings, including the backup schedule
- when each conversation was last exported, and which model each conversation used, for the table view
- the organization ID
- a reference to the sync folder you chose
- your folders: their names and which chats and projects are in them
- where you dragged the download button, and whether you hid it
- if you switch on search inside messages: the text of your conversations, as a search index

Removing the extension removes all of it. Files already saved to your disk are yours and stay where they are.

## Permissions

| Permission | Why |
| --- | --- |
| Access to `claude.ai` | To read your own data from your signed-in session, and to move or delete chats when you ask |
| Optional access to `chatgpt.com` | To read the web history, projects and files you request. Local files need no site permission |
| Optional access to `codex-cloud-backend.chatgpt.com` | To read Codex Cloud threads, turns and items in the selected workspace |
| Optional access to `files.oaiusercontent.com` | To read signed file downloads returned by ChatGPT |
| `storage` | Settings and the items listed above |
| `tabs` | To see which conversation or project is open in the current tab, and to open the extension's own pages |
| `scripting` (Chrome) | To add the Claude download button to existing tabs and retry file requests in a signed-in ChatGPT tab |
| `sidePanel` (Chrome) | To open the panel as a side panel |
| `alarms` | To run automatic backups on the schedule you set |

## Changes and contact

Changes to this policy are made in this file, with their history, in the public repository. Questions and reports: [open an issue](https://github.com/johnjanik/downloadmythings/issues).

DownloadMyThings is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.
