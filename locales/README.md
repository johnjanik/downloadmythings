# Translations

One file per language, named by its code (`de.json`, `pt_BR.json`, `zh_CN.json`). English is not here: it is the text written in the source, and the build reads it from there.

```json
{
  "@language": "Deutsch",
  "Back up now": "Jetzt sichern",
  "Saved {0}": "{0} gespeichert",
  "{n} chat | {n} chats": { "one": "{n} Chat", "other": "{n} Chats" }
}
```

- The key is the English text, exactly. The value is the translation.
- `{0}`, `{1}` and `{n}` are filled in when the text is shown. Keep every one of them; move them wherever the sentence needs them.
- A key with ` | ` in it is a counted phrase. Its value lists the plural forms the language has (`one`, `few`, `many`, `other`, ...). `{n}` is the count. A language without plurals has only `other`.
- A string that is missing falls back to English, so a partial file is safe.

## Commands

```bash
npm run i18n
```

Lists how complete each language is.

```bash
npm run i18n -- --check de
```

Checks one file in full: every missing string, every string no longer used, and every error (a lost marker, a missing plural form).

```bash
npm run i18n -- --template de
```

Prints every English string with an empty translation, shaped for that language's plural forms. A new language also needs a line in `DMT_LANGUAGES` in `src/lib/i18n.js`.

## What not to translate

Names and file names stay as they are: DownloadMyThings, claude.ai, Claude, Claude Code, Obsidian, GitHub, Opus, Sonnet, ZIP, PDF, JSON, Markdown, YAML, UUID, HTTP, MIT, `CLAUDE.md`, `docs/`, `chats/`, `files/`, `instructions.md`, `manifest.json`, `attachments.json`, `name.zip`, `name_files.zip`, `name_chats.zip`, `.md`, `.txt`, `M/D/Y`, `D/M/Y`, `200k`.

"Save as PDF" is the name of a choice in the browser's print dialog. Use the wording the browser uses in that language.

## Where short strings appear

Most strings explain themselves. These need their setting:

| English | Where it is |
| --- | --- |
| Export | A tab name, and a button on each row: "export this" |
| Library | A tab name: the list of every chat in the account |
| Open conversation | A heading over the conversation that is open in the current tab. It describes; it is not a command |
| Open project | Stands in for the name of the project that is open in the current tab. Also a description, not a command |
| Chats, Files, Folders, Projects, Conversations | Headings over lists of those things |
| Project | A column heading and a card title |
| Folder | A label before a dropdown of the user's folders |
| Name, Model, Updated, Created, Actions | Column headings in a table of conversations |
| Original | An option: keep artifacts in their original format; also, show the model a chat originally used |
| Current | An option: show the model a chat uses now |
| Inline, Nested, Flat | Options for where artifacts are saved: inside the chat text, in a folder per chat, or all in one folder |
| Thinking, Metadata, Attachments, Instructions, Knowledge files, Project chats | Checkbox labels: what to include in an export |
| Back up | A label before a dropdown: "Back up: everything" or "Back up: projects I choose" |
| Save as | A label before a dropdown: save the backup as a ZIP, or as an update to a folder |
| Open as | A label before a dropdown: open the extension as a side panel, or as a popup |
| Off, Daily, Weekly | How often the automatic backup runs |
| From, To | The two ends of a date range |
| Saved, Failed | One-word results shown on a small button |
| Dark, Light | The colour theme |
| [Auto] | Shown in place of an ID that is detected automatically |
| New / Updated, Previously exported | Filters for the list of conversations |
| the project | Stands in for a project's name inside `Move {n} chats to "{0}"?` |
| Tick {0}, Select {0} | A checkbox's spoken label; `{0}` is a file or chat name |
| Originally {0}, Currently {0} | A tooltip; `{0}` is a model name |
| {0} original, {0} pdf-rendition, {0} extracted-text, {0} preview, {0} thumbnail, {0} missing | Parts of a list such as "5 knowledge files (2 original, 1 extracted-text, 1 preview, 1 missing)": how many files were saved as the original, as a PDF rendition, as extracted text only, as a preview image, as a thumbnail, or not at all |
| {0} written, {0} unchanged, {0} renamed, {0} failed | Parts of a list such as "12 written, 1043 unchanged": files after a folder sync |
| {0} and {1} in {2} | "12 projects and 840 other chats in 2 ZIP files" |
| {n} ZIP file, {n} ZIP files | Used only as the last part of that sentence, so several languages put it in the case that follows "in". If it is ever needed on its own, give it a string of its own |
| {0}; {1} | Joins that sentence to "3 problems, see manifest.json" |
| {0}: {1} | "2 projects: 7 knowledge files, 12 chats" |
| {0}: nothing to save | "1 project: nothing to save" |
| Saved {0}. {1} | A file name, then a summary of what is in it |
| Saved {0} ({1}) | A file name, then a note about it |
| {0} of {n} chats | "2 of 3 chats" |
| Chats {0} of {1} | Progress: "Chats 6 of 40" |
| {0} succeeded, {1} failed out of {2} | Progress counts |
| {0}% of a 200k window | How much of Claude's 200,000-token context window a chat fills |
| About {0} tokens | `{0}` is already a number such as "12.3k" |
| resets in {0} h {1} min | When a usage limit starts again |
| Bounced chats | Chats that claude.ai moved to a newer model |
| Front matter | The YAML block at the top of a Markdown file |
| Side panel, Popup | The two ways a browser can open the extension |
| Table view | A full-page table of all conversations |
| ticked | Selected with a checkbox |
| Undo | Brings back the download button on claude.ai just after it was hidden |
| Drag to move it. | The second line of a tooltip on that button |

## How these were made

The translations were produced by machine and most have not been read by a native speaker. Corrections are welcome: edit the file, run the check, and open a pull request.
