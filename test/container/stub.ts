// Stands in for Chthonios and the model provider in smoke.sh. Serves the live fixture over HTTP.
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { add, fixture } from '../live-fixture.ts';
import { submitted } from '../live-http.ts';

const { store, records } = fixture();
add(records, 'task-ledger-field', 'Skill', 'SKILL.md', 'PersonaProfile/analyst');
createServer(async (req, res) => {
  const body = await text(req);
  const url = new URL(req.url!, 'http://stub');
  const path = url.pathname;
  const list = req.method === 'GET' && path.match(/^\/iac\/namespaces\/([^/]+)\/([^/]+)$/);
  if (list) {
    const where = url.searchParams.getAll('w');
    const items = await store.list('', list[1]!, list[2]!, { where, sort: url.searchParams.get('s') ?? undefined });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ metadata: { continue: false }, spec: { items } }));
  }
  if (req.method === 'POST' && path === '/iac/resources') {
    await store.create(JSON.parse(body));
    return res.writeHead(201).end('{}');
  }
  if (req.method === 'POST' && path === '/v1/chat/completions') {
    const ref = submitted({ path, headers: req.headers, body }).ref;
    const content = JSON.stringify({ kind: 'answer', answer: 'orderNumber', evidence: [ref] });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(
      JSON.stringify({
        id: 'chat-1',
        object: 'chat.completion',
        created: 1,
        model: JSON.parse(body).model,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      })
    );
  }
  const found = records.get(path.replace(/^\/iac\/(namespaces|documents\/context-kit)\//, ''));
  if (req.method !== 'GET' || found === undefined) return res.writeHead(404).end();
  res.end(typeof found === 'string' ? found : JSON.stringify(found));
}).listen(8080, '0.0.0.0');
