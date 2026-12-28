import { createServer, type IncomingHttpHeaders } from 'node:http';
import { once } from 'node:events';
import type { TestContext } from 'node:test';

// dropped says the caller closed the connection before it had an answer.
export type Call = { path: string; headers: IncomingHttpHeaders; body: string; dropped?: boolean };

// Exercise the installed SDK drivers over real loopback HTTP. No external requests.
export async function endpoint(t: TestContext, respond: (call: Call) => string | undefined | Promise<string | undefined>,
  status = 200, usage?: { prompt_tokens?: number | null; completion_tokens?: number | null }, finish = 'stop') {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    const call: Call = { path: req.url!, headers: req.headers, body };
    res.on('close', () => { if (!res.writableEnded) call.dropped = true; });
    calls.push(call);
    const text = await respond(call);
    if (text === undefined) return; // Leave open until the caller aborts.
    const { model } = JSON.parse(body);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status !== 200 ? { error: { message: text, type: 'invalid_request_error' } } :
      call.path === '/v1/messages' ? {
        id: 'msg_1', type: 'message', role: 'assistant', model, stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text }], usage: { input_tokens: 20, output_tokens: 12 },
      } : {
        id: 'chat-1', object: 'chat.completion', created: 1, model, usage,
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: finish }],
      }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  const baseURL = 'http://127.0.0.1:' + address.port + '/v1';
  const model = 'claude-sonnet-4-5';
  return {
    calls, baseURL,
    routine: { driver: 'openai-compatible', baseURL, model, apiKeyEnv: 'ROUTINE_KEY', sessionHeader: 'x-opencode-session' },
    reasoning: { driver: 'anthropic', baseURL, model, apiKeyEnv: 'REASONING_KEY' },
  } as const;
}

// Read the reference sent by the parent in either provider's user message.
export function submitted(call: Call) {
  return materials(call)[0];
}

// Every material sent, in order.
export function materials(call: Call) {
  const messages = JSON.parse(call.body).messages;
  const { content } = messages.find((m: { role: string }) => m.role === 'user');
  return JSON.parse(typeof content === 'string' ? content : content[0].text).context.materials;
}
