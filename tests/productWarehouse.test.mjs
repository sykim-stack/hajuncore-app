import assert from 'node:assert/strict';
import {
  normalizeInternalCode,
  latestDecisionByCode,
  isValidationPending,
  filterOpenListingDrafts,
} from '../lib/productWarehouse.ts';

assert.equal(normalizeInternalCode('CH123'), 'onchannel:CH123');
assert.equal(normalizeInternalCode(' onchannel:CH123 '), 'onchannel:CH123');
assert.equal(normalizeInternalCode('ownerclan:ABC'), 'ownerclan:ABC');
assert.equal(normalizeInternalCode('  '), '');

const decisions = latestDecisionByCode([
  { created_at: '2026-12-23T02:00:00Z', metadata: { internal_code: 'onchannel:A', decision: 'pass' } },
  { created_at: '2026-12-23T01:00:00Z', metadata: { internal_code: 'onchannel:A', decision: 'hold' } },
  { created_at: '2026-12-23T01:30:00Z', metadata: { internal_code: 'onchannel:B', decision: 'reject' } },
]);
assert.equal(decisions.get('onchannel:A')?.decision, 'pass');
assert.equal(isValidationPending(decisions.get('onchannel:A')?.decision), false);
assert.equal(isValidationPending('hold'), true);
assert.equal(isValidationPending(null), true);

const open = filterOpenListingDrafts(
  [
    { id: 'old-a', created_at: '2026-12-23T01:00:00Z', metadata: { internal_code: 'onchannel:A', status: 'draft' } },
    { id: 'new-a', created_at: '2026-12-23T03:00:00Z', metadata: { internal_code: 'onchannel:A', status: 'draft' } },
    { id: 'b', created_at: '2026-12-23T02:00:00Z', metadata: { internal_code: 'onchannel:B', status: 'draft' } },
    { id: 'c', created_at: '2026-12-23T04:00:00Z', metadata: { internal_code: 'onchannel:C', status: 'draft' } },
  ],
  [{ metadata: { internal_code: 'onchannel:C', status: 'published' } }],
);
assert.deepEqual(open.map((item) => item.id), ['new-a', 'b']);

console.log('productWarehouse tests passed');
