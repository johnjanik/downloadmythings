import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import inputs from './openai-fixtures.js';
import transcripts from '../src/lib/openai-transcripts.js';
import files from '../src/lib/openai-files.js';
import exporting from '../src/lib/openai-export.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const { chat, task, rollout } = inputs;
const { normalize, render } = transcripts;
const row = { source: 'chatgpt', id: 'chat1' };
const local = { source: 'local', id: 'fallback', title: 'Session' };
const options = { format: 'json', includeThinking: true, includeTools: true, includeMetadata: true };
const signal = new AbortController().signal;
const report = () => {};

afterEach(() => vi.unstubAllGlobals());

describe('ChatGPT transcripts', () => {
  it('walks the active branch through hidden messages, showing attachment names', () => {
    const record = normalize(row, chat(), { format: 'markdown', includeMetadata: true });
    expect(record.messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    const { content } = render(record, 'markdown');
    expect(content).toContain('## User\n\nReview\n[Image]\n[Attachment: list.csv]');
    expect(content).toContain('## ChatGPT\n\nReady chat1');
    expect(content).toContain('https://chatgpt.com/c/chat1');
    expect(content).toContain('gpt-test');
    expect(content).toContain(new Date(1740000000 * 1000).toISOString());
    expect(content).not.toMatch(/NEVER|Other branch|Checking totals|Output 123|Claude/);
  });

  it('retains visible branches in JSON and connects nodes across filtered parents', () => {
    const record = normalize(row, chat(), options);
    const { content } = render(record, 'json');
    expect(JSON.parse(content)).toEqual(record);
    expect(record.current_node).toBe('answer');
    expect(record.messages.find((message) => message.id === 'thinking').parent_id).toBe('user');
    expect(content).toMatch(/Other branch/);
    expect(content).toContain('Checking totals');
    expect(content).toContain('Thought for 4 seconds');
    expect(content).toContain('Output 123');
    expect(content).not.toContain('NEVER');
    const plain = normalize(row, chat(), { format: 'json' });
    expect(plain.messages.find((message) => message.id === 'answer').parent_id).toBe('user');
    expect(JSON.stringify(plain)).not.toMatch(/Checking totals|Thought for|Output 123|timestamp|model|chatgpt\.com/);
  });

  it('reports missing branches, invalid inputs and cycles', () => {
    expect(normalize(row, { ...chat(), current_node: null }, {}).warnings).toHaveLength(1);
    expect(() => normalize(row, {}, {})).toThrow('tree');
    const broken = chat();
    broken.mapping.user.parent = 'answer';
    expect(() => normalize(row, broken, {})).toThrow('Cycle');
    broken.mapping.hidden.parent = 'hidden';
    expect(() => normalize(row, broken, {})).toThrow('Cycle');
  });
});

describe('Codex transcripts', () => {
  it('reports current-only tasks, renders worklogs once and optionally includes diffs', () => {
    const cloud = { source: 'codex', id: 'task_a' };
    const record = normalize(cloud, task(), options);
    const { content } = render(record, 'markdown');
    expect(record.warnings).toHaveLength(1);
    expect(content).toContain('https://chatgpt.com/codex/tasks/task_a');
    expect(content).toContain('Run the tests');
    expect(content).toContain('Checking tests');
    expect(content.match(/All passed/g)).toHaveLength(1);
    expect(content).toContain('```diff\ndiff --git');
    const turns = [task().current_user_turn, task().current_assistant_turn];
    const full = normalize(cloud, { turns }, {});
    expect(full.warnings).toEqual([]);
    expect(render(full, 'text').content).toContain('Codex: All passed');
    expect(JSON.stringify(full)).not.toContain('diff --git');
    expect(() => normalize(cloud, { task: {} }, {})).toThrow('No readable messages');
  });

  it('pairs mirrored events, excludes context and raw reasoning, and flags corrupt lines', () => {
    const record = normalize(local, rollout() + '\n{bad', options);
    expect(record.id).toBe('local1');
    expect(record.model).toBe('codex-test');
    expect(record.warnings).toHaveLength(1);
    expect(record.messages.map((m) => m.text)).toEqual(['Review code', 'Plan review', 'test\n{"arg":1}', 'tool output', 'Looks good']);
    expect(JSON.stringify(record)).not.toContain('NEVER');
    const plain = normalize(local, rollout(), {});
    expect(plain.messages).toEqual([{ role: 'user', text: 'Review code' }, { role: 'assistant', text: 'Looks good' }]);
    expect(plain.url).toBeUndefined();
  });

  it('reads either event representation alone without dropping repeated messages', () => {
    const lines = rollout().split('\n');
    for (const type of ['response_item', 'event_msg']) {
      const raw = lines.filter((line) => JSON.parse(line).type === type).join('\n');
      expect(normalize(local, raw + '\n' + raw, {}).messages.map((m) => m.text)).toEqual([
        'Review code', 'Looks good', 'Review code', 'Looks good'
      ]);
    }
    expect(() => normalize(local, '{}', {})).toThrow('No readable');
  });
});

describe('offline inputs', () => {
  it('opens split ChatGPT exports and ignores unrelated ZIP entries', async () => {
    vi.stubGlobal('JSZip', JSZip);
    const zip = new JSZip();
    zip.file('user.json', 'invalid').file('files/conversations-000.json', JSON.stringify([chat()]))
      .file('files/conversations-001.json', JSON.stringify([chat('chat2', true)]));
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const file = new File([bytes], 'export.zip');
    const { rows, warnings } = await files.readChatGPTFiles([file], signal);
    expect(warnings).toEqual([]);
    expect(rows.map((item) => item.archived)).toEqual([false, true]);
    expect(rows[0].read()).toEqual(chat());
    const mixed = new File([JSON.stringify([chat(), { unrelated: 'never' }])], 'conversations.json');
    expect((await files.readChatGPTFiles([mixed], signal)).warnings).toHaveLength(1);
  });

  it('does not read other files from the folder and identifies archived sessions', async () => {
    const unrelated = { name: 'history.jsonl', webkitRelativePath: '.codex/history.jsonl', slice: vi.fn() };
    const file = new File([rollout()], 'rollout-test.jsonl');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'archived_sessions/rollout-test.jsonl' });
    const { rows } = await files.indexCodexFiles([unrelated, file], signal);
    expect(unrelated.slice).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'local1', archived: true, title: 'Review code' });
    expect(await rows[0].read()).toBe(rollout());
  });

  it('preserves readable shards when another shard is damaged', async () => {
    vi.stubGlobal('JSZip', JSZip);
    const zip = new JSZip();
    zip.file('conversations-000.json', 'not JSON').file('conversations-001.json', JSON.stringify([chat()]));
    const file = new File([await zip.generateAsync({ type: 'nodebuffer' })], 'data.zip');
    const result = await files.readChatGPTFiles([file], signal);
    expect(result.rows).toHaveLength(1);
    expect(result.warnings[0]).toContain('conversations-000.json');
  });
});

describe('downloads', () => {
  it('keeps filenames safe on Windows and within a filesystem byte limit', () => {
    expect(exporting.openAIFileBase('NUL')).toBe('_NUL');
    expect(exporting.openAIFileBase('../../a\\b*')).not.toMatch(/[\\/*]|^\./);
    expect(Buffer.byteLength(exporting.openAIFileBase('🗺'.repeat(150)))).toBeLessThanOrEqual(200);
  });

  it('includes every success and failure in the manifest and avoids collisions', async () => {
    vi.stubGlobal('JSZip', JSZip);
    const downloaded = vi.fn();
    vi.stubGlobal('downloadFile', downloaded);
    const manifest = await exporting.exportOpenAIZip([
      { ...row, read: () => chat() },
      { ...row, id: 'chat2', read: () => chat('chat2', true) },
      { ...row, id: 'missing', read: () => ({}) }
    ], options, null, { signal, report, warnings: ['partial list'] });
    expect(downloaded).toHaveBeenCalledOnce();
    const zip = await JSZip.loadAsync(await downloaded.mock.calls[0][0].arrayBuffer());
    expect(zip.file('Active/Plan _ review.json')).toBeTruthy();
    expect(zip.file('Archived/Plan _ review (2).json')).toBeTruthy();
    expect(manifest.failures[0].id).toBe('missing');
    expect(manifest.warnings).toEqual(['partial list']);
    expect(JSON.parse(await zip.file('manifest.json').async('string'))).toEqual(manifest);
  });

  it('stops before a download or another read when cancelled', async () => {
    const controller = new AbortController();
    const detail = vi.fn(() => { controller.abort(); return chat(); });
    const downloaded = vi.fn();
    vi.stubGlobal('downloadFile', downloaded);
    const result = await exporting.exportOpenAIZip([row, row], options, { detail }, { signal: controller.signal, report });
    expect(result).toBeNull();
    expect(detail).toHaveBeenCalledOnce();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('reports every remaining item after rate limiting without sending more requests', async () => {
    vi.stubGlobal('JSZip', JSZip);
    vi.stubGlobal('downloadFile', vi.fn());
    const detail = vi.fn().mockResolvedValueOnce(chat()).mockRejectedValue(Object.assign(new Error('Try later'), { status: 429 }));
    const rows = [row, { ...row, id: 'two' }, { ...row, id: 'three' }];
    const result = await exporting.exportOpenAIZip(rows, options, { detail }, { signal, report });
    expect(detail).toHaveBeenCalledTimes(2);
    expect(result.failures.map((failure) => failure.id)).toEqual(['two', 'three']);
    expect(result.saved).toHaveLength(1);
  });
});
