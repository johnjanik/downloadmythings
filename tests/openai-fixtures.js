// Synthetic inputs shared by Vitest and the browser test. No account data.
function chat(id = 'chat1', archived = false) {
  const node = (parent, role, content, extra = {}) => ({
    parent, message: { author: { role }, content: typeof content === 'string' ? { content_type: 'text', parts: [content] } : content, ...extra }
  });
  return {
    id, title: 'Plan / review', create_time: 1740000000, update_time: 1741000000, is_archived: archived,
    current_node: 'answer', default_model_slug: 'gpt-test',
    mapping: {
      root: { parent: null, message: null },
      context: node('root', 'system', 'NEVER system'),
      user: node('context', 'user', { content_type: 'multimodal_text', parts: ['Review', { content_type: 'image_asset_pointer', asset_pointer: 'NEVER asset' }] },
        { metadata: { attachments: [{ name: 'list.csv' }] } }),
      old: node('user', 'assistant', 'Other branch'),
      hidden: node('user', 'assistant', 'NEVER hidden', { metadata: { is_visually_hidden_from_conversation: true } }),
      analysis: node('hidden', 'assistant', 'NEVER analysis', { channel: 'analysis' }),
      thinking: node('analysis', 'assistant', { content_type: 'thoughts', thoughts: [{ summary: 'Checking totals', content: 'NEVER raw' }] }),
      recap: node('thinking', 'assistant', { content_type: 'reasoning_recap', content: 'Thought for 4 seconds' }),
      tool: node('recap', 'tool', { content_type: 'execution_output', text: 'Output 123' }),
      answer: node('tool', 'assistant', 'Ready ' + id)
    }
  };
}

function task() {
  const message = (role, text) => ({ type: 'message', role, content: [{ content_type: 'text', text }] });
  return {
    task: { id: 'task_a', title: 'Fix tests', created_at: 1730000000 },
    current_user_turn: { id: 'first', input_items: [message('user', 'Run the tests')] },
    current_assistant_turn: {
      id: 'last', worklog: { messages: [
        { author: { role: 'assistant' }, content: { parts: ['Checking tests'] } },
        { author: { role: 'assistant' }, content: { parts: ['All passed'] } }
      ] },
      output_items: [message('assistant', 'All passed'), { type: 'pr', output_diff: { diff: 'diff --git a/example b/example' } }]
    }
  };
}

function rollout(id = 'local1') {
  const event = (type, payload) => ({ type: 'event_msg', payload: { type, ...payload } });
  const response = (type, payload) => ({ type: 'response_item', payload: { type, ...payload } });
  return [
    { type: 'session_meta', payload: { id, timestamp: '2026-02-01T00:00:00Z', cwd: 'NEVER private' } },
    { type: 'turn_context', payload: { model: 'codex-test' } },
    response('message', { role: 'developer', content: [{ type: 'input_text', text: 'NEVER developer' }] }),
    response('message', { role: 'user', content: [{ type: 'input_text', text: '<environment_context>NEVER environment' }] }),
    event('user_message', { message: 'Review code' }),
    response('message', { role: 'user', content: [{ type: 'input_text', text: 'Review code' }] }),
    response('reasoning', { summary: [{ type: 'summary_text', text: 'Plan review' }], encrypted_content: 'NEVER encrypted' }),
    event('agent_reasoning', { text: 'Plan review' }),
    event('agent_reasoning_raw_content', { text: 'NEVER raw' }),
    response('function_call', { name: 'test', arguments: '{"arg":1}' }),
    response('function_call_output', { output: 'tool output' }),
    event('agent_message', { message: 'Looks good' }),
    response('message', { role: 'assistant', content: [{ type: 'output_text', text: 'Looks good' }] })
  ].map((row) => JSON.stringify(row)).join('\n');
}

module.exports = { chat, task, rollout };
