import assert from 'node:assert/strict';
import { compile } from '../../src/dispatch/subscriptions.ts';
import { configuration } from '../dispatch-fixture.ts';

const config = configuration();
for (let i = 1; i < 3000; i++) {
  const subscription = structuredClone(config.subscriptions[0]!);
  subscription.resource.metadata.name = 'observe-' + i;
  config.subscriptions.push(subscription);
  config.approvals.push({ ...config.approvals[0]!, subscription });
  config.bindings.push({ ...config.bindings[0]!, id: 'binding-' + i });
}
assert.throws(() => compile(config, { depth: 5, predicates: 10, candidates: 1 }), /Invalid routing configuration/);
