// Operator-only setup using the adjacent toolkit. The running server needs no adjacent checkout.
import { Client } from '../../../chthonios-context-agents/src/mcp/client.js';
import { KitStore } from '../../../chthonios-context-agents/src/kit/store.js';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const client = new Client({ baseUrl: 'http://127.0.0.1:8080/iac', headers: {} }, { followRedirects: false });
const store = new KitStore(client, { cacheDir: homedir() + '/.cache/chthonios-mcp', command: 'chth-ctx' });
const items = [];
const sources = [
  ['analyst', 'PersonaProfile'],
  ['research', 'Skill'],
];
if (process.argv.includes('--secretary')) sources.push(['secretary', 'PersonaProfile'], ['briefing', 'Skill']);
for (const [dir, kind] of sources) {
  const name = 'ledger-demo-' + dir;
  const options = {
    name,
    kind,
    dir: fileURLToPath(new URL(dir, import.meta.url)),
    change: 'Initial public Ledger demo.',
  };
  const preview = await store.publish({ ...options, dryRun: true });
  if (await store.release(name)) {
    if (!preview.released) throw Error('Existing release differs for ' + name);
    continue;
  }
  console.log(kind, preview.version);
  if (process.argv[2] === '--release') items.push(await store.publish(options));
}
if (items.length)
  console.log(
    await store.setReleases(items, 'Event-triggered public Ledger demo.', undefined, (current) => !current)
  );
