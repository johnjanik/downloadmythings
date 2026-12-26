# Privacy policy

DownloadMyThings is a browser extension that saves your Claude projects, ChatGPT chats and Codex transcripts to your computer. This page says what it reads, what it can change, where it puts things, and what it never does.

## What it reads

When you use it, the extension reads from your signed-in claude.ai session, in your browser:

- your conversations, projects, project instructions, knowledge files and uploads, the files Claude made in them, and account memory when claude.ai returns it
- your Claude Code sessions on claude.ai: their titles, their messages and tool calls, and the files Claude sent you from them
- your usage against your plan's limits, to show it in the panel
- your organization ID, which claude.ai's addresses require

The **ChatGPT & Codex** tab reads web history only when requested. It asks for optional access to `https://chatgpt.com/*` and uses the browser's signed-in session. It reads a session token and, when available, the workspace ID in memory for requests to that site. They are never saved in extension storage or included in downloads. Lists and details can include titles, dates, IDs, messages, models, summaries, tool output and code changes. **Use open tab** checks the address of the original tab.

**All web data** also lists ChatGPT projects, native Library folders and files, and generated images. A download can include project instructions, uploads, generated files, Canvas documents, code and media from multiple branches. File metadata requests use your session. The extension fetches signed file content from the chatgpt.com file endpoint without sending cookies or the session token. It rejects redirects and outside hosts. It does not store the signed download addresses it receives or follow arbitrary links in messages.

File imports stay offline. When you choose a ChatGPT ZIP or extracted folder, the exporter loads the conversation JSON files and can read attachments matched by file ID. Selecting only the JSON files leaves those attachments unavailable. In a local Codex session folder the exporter reads only `rollout-*.jsonl` files, including embedded images. It never opens paths mentioned in a log. Tool logs can contain sensitive data, including secrets. Review exports before sharing them.

## What it can change

Two actions change your claude.ai account, and only when you start them: moving chats into a project, and deleting chats. Each shows how many chats it will affect and waits for you to confirm. ChatGPT and Codex exports are read-only. Your original files are left in place.

## Where it goes

- Exports are written to your Downloads folder, or to the folder you chose for Sync to a folder.
- Nothing is sent to the developer or to anyone else. The export services are `claude.ai` and, only for web history you request, `chatgpt.com`. There is no server, no analytics, no advertising, no account and no install ID.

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
| `storage` | Settings and the items listed above |
| `tabs` | To see which conversation or project is open in the current tab, and to open the extension's own pages |
| `scripting` (Chrome) | To add the download button to claude.ai pages that were open before the extension was installed or updated |
| `sidePanel` (Chrome) | To open the panel as a side panel |
| `alarms` | To run automatic backups on the schedule you set |

## Changes and contact

Changes to this policy are made in this file, with their history, in the public repository. Questions and reports: [open an issue](https://github.com/johnjanik/downloadmythings/issues).

DownloadMyThings is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.
