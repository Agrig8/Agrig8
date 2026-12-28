import {
  DEFAULT_DISPUTE_FILTERS,
  parseDisputeFilters,
  serializeDisputeFilters,
  applyDisputeFilters,
  type DisputeFilters,
} from '../filterQuery';
import { disputeFixtures } from '@/lib/storyFixtures';

describe('parseDisputeFilters', () => {
  it('returns defaults for an empty query string', () => {
    expect(parseDisputeFilters('')).toEqual(DEFAULT_DISPUTE_FILTERS);
  });

  it('returns defaults for a query string with unrelated params', () => {
    expect(parseDisputeFilters('?foo=bar&baz=1')).toEqual(DEFAULT_DISPUTE_FILTERS);
  });

  it('parses valid status, age, and category values', () => {
    const parsed = parseDisputeFilters('?status=open&age=over48h&category=quality');
    expect(parsed).toEqual({
      status: 'open',
      age: 'over48h',
      category: 'quality',
    });
  });

  it('falls back to defaults for invalid status values', () => {
    const parsed = parseDisputeFilters('?status=not-a-status');
    expect(parsed.status).toBe(DEFAULT_DISPUTE_FILTERS.status);
  });

  it('falls back to defaults for invalid age values', () => {
    const parsed = parseDisputeFilters('?age=forever');
    expect(parsed.age).toBe(DEFAULT_DISPUTE_FILTERS.age);
  });

  it('falls back to defaults for invalid category values', () => {
    const parsed = parseDisputeFilters('?category=unknown-category');
    expect(parsed.category).toBe(DEFAULT_DISPUTE_FILTERS.category);
  });

  it('keeps valid values while falling back on invalid ones', () => {
    const parsed = parseDisputeFilters('?status=resolved&age=bogus&category=payment');
    expect(parsed).toEqual({
      status: 'resolved',
      age: DEFAULT_DISPUTE_FILTERS.age,
      category: 'payment',
    });
  });

  it('accepts a URLSearchParams instance', () => {
    const params = new URLSearchParams({ status: 'open', age: 'under48h', category: 'quality' });
    expect(parseDisputeFilters(params)).toEqual({
      status: 'open',
      age: 'under48h',
      category: 'quality',
    });
  });
});

describe('serializeDisputeFilters', () => {
  it('omits default values from the serialized query string', () => {
    expect(serializeDisputeFilters(DEFAULT_DISPUTE_FILTERS)).toBe('');
  });

  it('serializes non-default values', () => {
    const filters: DisputeFilters = {
      status: 'open',
      age: 'over48h',
      category: 'quality',
    };
    const serialized = serializeDisputeFilters(filters);
    const params = new URLSearchParams(serialized);
    expect(params.get('status')).toBe('open');
    expect(params.get('age')).toBe('over48h');
    expect(params.get('category')).toBe('quality');
  });

  it('round-trips through parseDisputeFilters', () => {
    const filters: DisputeFilters = {
      status: 'resolved',
      age: 'under48h',
      category: 'payment',
    };
    const serialized = serializeDisputeFilters(filters);
    expect(parseDisputeFilters(serialized)).toEqual(filters);
  });

  it('round-trips defaults', () => {
    const serialized = serializeDisputeFilters(DEFAULT_DISPUTE_FILTERS);
    expect(parseDisputeFilters(serialized)).toEqual(DEFAULT_DISPUTE_FILTERS);
  });
});

describe('applyDisputeFilters', () => {
  it('returns all disputes when filters are at defaults', () => {
    const result = applyDisputeFilters(disputeFixtures, DEFAULT_DISPUTE_FILTERS);
    expect(result).toHaveLength(disputeFixtures.length);
  });

  it('filters by status', () => {
    const result = applyDisputeFilters(disputeFixtures, {
      ...DEFAULT_DISPUTE_FILTERS,
      status: 'open',
    });
    expect(result.every((d) => d.status === 'open')).toBe(true);
  });

  it('filters by category', () => {
    const result = applyDisputeFilters(disputeFixtures, {
      ...DEFAULT_DISPUTE_FILTERS,
      category: 'quality',
    });
    expect(result.every((d) => d.category === 'quality')).toBe(true);
  });

  it('filters by age bucket against the trade deadline', () => {
    const over = applyDisputeFilters(disputeFixtures, {
      ...DEFAULT_DISPUTE_FILTERS,
      age: 'over48h',
    });
    const under = applyDisputeFilters(disputeFixtures, {
      ...DEFAULT_DISPUTE_FILTERS,
      age: 'under48h',
    });
    expect(over.length + under.length).toBe(disputeFixtures.length);
  });

  it('composes multiple filters', () => {
    const result = applyDisputeFilters(disputeFixtures, {
      status: 'open',
      age: 'over48h',
      category: 'quality',
    });
    expect(
      result.every(
        (d) => d.status === 'open' && d.category === 'quality',
      ),
    ).toBe(true);
  });
});