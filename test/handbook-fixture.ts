import { readFileSync } from 'node:fs';
import type { ResourceReader } from '../src/live/chthonios.ts';

export const ns = 'context-bench-supplier-handbook-r4';
export const member = 'supplier-handbook';
const load = (name: string) => JSON.parse(readFileSync(new URL('fixtures/handbook/' + name, import.meta.url), 'utf8'));

// A reader over the handbook as the demo stack held it on 21 December 2026.
export function handbookReader(change: (files: Record<string, Buffer>) => void = () => {}): ResourceReader {
  const records: Record<string, unknown> = load('records.json');
  const lists: Record<string, unknown[]> = load('lists.json');
  const files = Object.fromEntries(
    Object.entries(load('files.json') as Record<string, string>).map(([k, v]) => [k, Buffer.from(v, 'base64')])
  );
  change(files);
  return {
    async read(api, at, kind, name) {
      return records[[api, at, kind, name].join('/')];
    },
    async list(api, at, kind) {
      return lists[[api, at, kind].join('/')] ?? [];
    },
    async file(at, name) {
      return at === ns ? files[name] : undefined;
    },
  };
}

