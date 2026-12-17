import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { select } from '../src/preservation/manifest.ts';
import { protect, type Requirement } from '../src/preservation/protection.ts';
import { preserved } from './memory-fixture.ts';
import { ledgerText, monday, ordersPin, preservationEvidence, preservationRequirement } from './preservation-fixture.ts';

const mapping = ordersPin('Mapping', 'ledger', '7');
const seven = preservationRequirement(select(monday(mapping)).manifest);
const snapshot = (r = seven) => preservationEvidence(r, mapping, ledgerText);

test('one hundred revisions cannot assure seven years', () => {
  const authorisedSnapshot = snapshot();
  const { retention, destination } = authorisedSnapshot;
  const guaranteed = { ...authorisedSnapshot, retention: { ...retention, period: seven.period } };
  const countOnly = { ...authorisedSnapshot, copy: undefined };
  assert.equal(protect(seven, guaranteed)?.kind, 'existing');
  assert.equal(protect(seven, countOnly), undefined);
  assert.equal(protect(seven, authorisedSnapshot)?.kind, 'copy');
  for (const period of [
    { ...seven.period, from: seven.period.from + 1 },
    { ...seven.period, until: seven.period.until - 1 },
    { ...seven.period, until: Infinity },
  ]) {
    assert.equal(protect(seven, { ...countOnly, retention: { ...retention, period } }), undefined);
    assert.equal(protect(seven, { ...authorisedSnapshot, destination: { ...destination!, period } }), undefined);
  }
});

function quotation(start: number, end: number, text: string) {
  const purpose = 'verify quotation';
  const criterion = ordersPin('Criterion', 'quotation');
  const frame = monday();
  const basis = { ...frame.basis, policies: [frame.policy, criterion] };
  const view = { ...frame.view, purpose };
  const { manifest } = select({ ...frame, criterion, purpose, basis, view,
    pages: frame.pages.map(p => ({ ...p, basis, view })) });
  const digest = createHash('sha256').update(text).digest('hex');
  const quote = { ...preservationRequirement(manifest), extract: { source: mapping, start, end, digest } };
  const candidate = preserved(mapping, ledgerText, start, end);
  const extract = preservationEvidence(quote, mapping, ledgerText,
    { ...candidate, text, provenance: { ...candidate.provenance, digest } });
  return { quote, extract };
}

test('extract scope and byte boundaries', () => {
  const dependency = seven;
  const { quote, extract } = quotation(7, 12, 'reads');
  const e = snapshot();
  const wrongIdentity = { ...e, source: { ...e.source, pin: { ...mapping, identity: 'another' } } };
  const wrongDigest = { ...e, source: { ...e.source, text: ledgerText + '!' } };
  const deniedDestination = { ...e, destination: { ...e.destination!, granted: false } };
  assert.equal(protect(quote, extract)?.copy?.text, 'reads');
  for (const e of [extract, wrongIdentity, wrongDigest, deniedDestination])
    assert.equal(protect(dependency, e), undefined);
  assert.equal(protect(dependency, { ...extract, assessment: e.assessment }), undefined);
  const arrow = Buffer.from(ledgerText).indexOf('→');
  const splitArrow = preservationEvidence(quote, mapping, ledgerText, preserved(mapping, ledgerText, arrow, arrow + 1));
  assert.equal(protect(quote, splitArrow), undefined);
  // A three-byte replacement matches the claimed size and digest but
  // the start lies inside a UTF-8 character.
  const split = quotation(arrow + 1, arrow + 4, '�');
  assert.equal(protect(split.quote, split.extract), undefined);
  const exact = quotation(arrow, arrow + 3, '→');
  assert.equal(protect(exact.quote, exact.extract)?.copy?.text, '→');
});

test('identical bytes support separate uses only inside the authorised boundary and period', () => {
  const e = snapshot();
  const three = { ...seven, pin: ordersPin('Requirement', 'shorter'), period: { from: 12, until: 12 + 3 * 365 } };
  const reuse = { ...e, assessment: snapshot(three).assessment };
  assert.equal(protect(three, e), undefined);
  assert.deepEqual(protect(three, reuse)?.copy, e.copy);
  const restricted = { ...three, boundary: 'Restricted' };
  const separate = protect(restricted, snapshot(restricted));
  assert.equal(separate?.copy?.text, e.copy!.text);
  assert.notDeepEqual(separate?.copy?.location, e.copy!.location);
  assert.equal(protect(restricted, { ...reuse, assessment: snapshot(restricted).assessment }), undefined);
  const guarantee = { ...reuse, copy: undefined, retention: { ...e.retention, period: seven.period } };
  assert.equal(protect(three, guarantee)?.kind, 'existing');
  assert.equal(protect(restricted, { ...guarantee, assessment: snapshot(restricted).assessment }), undefined);
});

test('a sufficiency judgement is bound to the exact account and assessor mandate', () => {
  const e = snapshot();
  const { assessment, assessor } = e;
  for (const patch of [
    { issuer: 'another' }, { authority: ordersPin('Mandate', 'curation', '2') },
    { at: seven.manifest.recordedAt - 1 }, { at: NaN }, { sufficient: false }, { reasons: [] },
    { requirement: { ...seven, manifest: { ...seven.manifest, version: 2 } } },
    { requirement: { ...seven, manifest: { ...seven.manifest, perspective: 'considered' as const } } },
    { requirement: { ...seven, custodian: 'another' } },
  ]) assert.equal(protect(seven, { ...e, assessment: { ...assessment, ...patch } }), undefined);
  for (const r of [
    { ...seven, criteria: ordersPin('Criterion', 'dependency', '2') },
    { ...seven, policy: ordersPin('Policy', 'preserve', '2') },
    { ...seven, purpose: 'another' }, { ...seven, period: { from: 12, until: 12 } },
  ]) assert.equal(protect(r, snapshot(r)), undefined);
  assert.equal(protect(seven, { ...e, assessor: { ...assessor, granted: false } }), undefined);
  assert.equal(protect(seven, { ...e, source: { ...e.source, granted: false } }), undefined);
  assert.equal(protect(seven, preservationEvidence(seven, { ...mapping, revision: '8' }, ledgerText)), undefined);
  assert.equal(protect(seven, preservationEvidence(seven, mapping, ledgerText + '!')), undefined);
});

test('the copy and independent record agree on an exact source and separate destination', () => {
  const e = structuredClone(snapshot());
  const copy = e.copy!;
  const p = e.provenance!;
  assert.equal(protect(seven, { ...e, provenance: undefined }), undefined);
  assert.equal(protect(seven, { ...e, provenance: { ...p, pin: ordersPin('Preservation', 'other') } }), undefined);
  assert.equal(protect(seven, { ...e, copy: { ...copy, text: ledgerText.replace('Ledger', 'Orders') } }), undefined);
  for (const patch of [
    { source: { ...mapping, revision: '8' } }, { source: { ...mapping, identity: 'another' } },
    { size: ledgerText.length }, { digest: '0'.repeat(64) }, { sourceDigest: '0'.repeat(64) },
    { start: -1 }, { start: 0.5 }, { end: p.size + 1 }, { location: mapping },
  ]) {
    const provenance = { ...p, ...patch };
    assert.equal(protect(seven, { ...e, provenance, copy: { ...copy, provenance: structuredClone(provenance) } }), undefined);
  }
  for (const location of [
    { ...mapping, name: 'LEDGER', identity: 'recreated', revision: '1' },
    { ...copy.location, identity: mapping.identity },
  ]) {
    const candidate = { ...copy, location, provenance: { ...p, location } };
    assert.equal(protect(seven, preservationEvidence(seven, mapping, ledgerText, candidate)), undefined);
  }
  const result = protect(seven, e)!;
  copy.provenance.source.revision = '8';
  assert.equal(result.copy?.provenance.source.revision, '7');
  assert.equal(result.source.revision, '7');
});

test('a guarantee cannot certify a quotation split inside a UTF-8 character', () => {
  const bytes = Buffer.from(ledgerText);
  const start = bytes.indexOf('→');
  const end = start + 1;
  const digest = createHash('sha256').update(bytes.subarray(start, end)).digest('hex');
  const { quote } = quotation(start, end, '�');
  const r = { ...quote, extract: { ...quote.extract, digest } };
  const e = snapshot(r);
  assert.equal(protect(r, { ...e, retention: { ...e.retention, period: r.period } }), undefined);
});

test('the source byte limit applies even when a digest matches and no new copy is needed', () => {
  function check(text: string) {
    const frame = monday();
    const digest = createHash('sha256').update(text).digest('hex');
    const members = frame.members.map(m => m.pin.kind === 'Mapping' ? { ...m, digest } : m);
    const pages = frame.pages.map(p => ({ ...p,
      digests: p.members.map((pin, i) => pin.kind === 'Mapping' ? digest : p.digests[i]!) }));
    const selected = select({ ...frame, members, pages });
    assert.ok(selected.ready);
    const r = preservationRequirement(selected.manifest);
    const e = preservationEvidence(r, mapping, text);
    return protect(r, { ...e, retention: { ...e.retention, period: r.period } });
  }
  const prefix = 'a'.repeat(1024 * 1024 - 2);
  assert.equal(check(prefix + 'ab')?.kind, 'existing');
  assert.equal(check(prefix + '→'), undefined);
  assert.equal(check('\ud800'), undefined);
});

test('an assessment needs a bounded list of actual reasons', () => {
  const evidence = snapshot();
  for (const reasons of [Array<string>(1), Array<string>(65).fill('reason')]) {
    assert.equal(protect(seven, { ...evidence, assessment: { ...evidence.assessment, reasons } }), undefined);
  }
});
