import React from 'react';
import { render, waitFor } from '@testing-library/react';

import {
  ANALYTICS_EVENTS,
  validateAnalyticsEvent,
  type AnalyticsEventName,
} from '../analytics-events';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type FieldSpec = {
  name: string;
  required?: boolean;
  type?: string;
  enum?: string[];
  format?: string;
};

type EventSpec = {
  name: string;
  fields: FieldSpec[];
};

/**
 * Build a minimal valid payload for a given event spec, using the catalog's
 * own field metadata so the tests stay in sync with the schema.
 */
function buildValidPayload(spec: EventSpec): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (field.enum && field.enum.length > 0) {
      payload[field.name] = field.enum[0];
      continue;
    }
    if (field.format === 'date-time' || field.type === 'timestamp') {
      payload[field.name] = new Date().toISOString();
      continue;
    }
    switch (field.type) {
      case 'number':
      case 'integer':
        payload[field.name] = 1;
        break;
      case 'boolean':
        payload[field.name] = true;
        break;
      case 'object':
        payload[field.name] = {};
        break;
      case 'array':
        payload[field.name] = [];
        break;
      case 'string':
      default:
        payload[field.name] = 'test-value';
        break;
    }
  }
  return payload;
}

function getCatalogSpecs(): EventSpec[] {
  const catalog = ANALYTICS_EVENTS as unknown as Record<string, EventSpec>;
  return Object.values(catalog);
}

function findRequiredField(spec: EventSpec): FieldSpec | undefined {
  return spec.fields.find((f) => f.required !== false);
}

function findEnumField(spec: EventSpec): FieldSpec | undefined {
  return spec.fields.find((f) => Array.isArray(f.enum) && f.enum.length > 0);
}

function findTimestampField(spec: EventSpec): FieldSpec | undefined {
  return spec.fields.find(
    (f) => f.format === 'date-time' || f.type === 'timestamp',
  );
}

// ---------------------------------------------------------------------------
// Catalog validation tests
// ---------------------------------------------------------------------------

describe('analytics event catalog', () => {
  const specs = getCatalogSpecs();

  it('exposes at least one event definition', () => {
    expect(specs.length).toBeGreaterThan(0);
  });

  describe.each(specs.map((spec) => [spec.name, spec] as const))(
    'event %s',
    (_name, spec) => {
      it('accepts a valid payload', () => {
        const payload = buildValidPayload(spec);
        const result = validateAnalyticsEvent(spec.name, payload);
        expect(result.valid).toBe(true);
        expect(result.errors).toEqual([]);
      });

      it('rejects a payload missing a required field', () => {
        const required = findRequiredField(spec);
        if (!required) {
          // No required fields on this event; nothing to assert.
          return;
        }
        const payload = buildValidPayload(spec);
        delete payload[required.name];

        const result = validateAnalyticsEvent(spec.name, payload);
        expect(result.valid).toBe(false);
        expect(result.errors.some((e) => e.field === required.name)).toBe(true);
      });

      it('rejects a payload with a wrong enum value', () => {
        const enumField = findEnumField(spec);
        if (!enumField) {
          // No enum fields on this event; nothing to assert.
          return;
        }
        const payload = buildValidPayload(spec);
        payload[enumField.name] = '__not_a_valid_enum_value__';

        const result = validateAnalyticsEvent(spec.name, payload);
        expect(result.valid).toBe(false);
        expect(result.errors.some((e) => e.field === enumField.name)).toBe(
          true,
        );
      });

      it('rejects a payload with a malformed timestamp', () => {
        const tsField = findTimestampField(spec);
        if (!tsField) {
          // No timestamp fields on this event; nothing to assert.
          return;
        }
        const payload = buildValidPayload(spec);
        payload[tsField.name] = 'not-a-timestamp';

        const result = validateAnalyticsEvent(spec.name, payload);
        expect(result.valid).toBe(false);
        expect(result.errors.some((e) => e.field === tsField.name)).toBe(true);
      });
    },
  );

  it('rejects an unknown event name', () => {
    const result = validateAnalyticsEvent(
      'definitely_not_a_real_event' as AnalyticsEventName,
      {},
    );
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Provider tests
// ---------------------------------------------------------------------------

// These tests exercise AnalyticsProvider's validation gate. The provider is
// imported lazily so that the suite still runs if the provider is refactored
// to a different export shape.
describe('AnalyticsProvider validation gate', () => {
  let AnalyticsProvider: React.ComponentType<{
    children?: React.ReactNode;
    dispatch?: (event: unknown) => void;
  }>;
  let useAnalytics: () => { track: (name: string, payload: unknown) => void };

  beforeAll(async () => {
    const mod = await import('../../components/AnalyticsProvider');
    AnalyticsProvider = (mod as any).AnalyticsProvider ?? (mod as any).default;
    useAnalytics = (mod as any).useAnalytics;
  });

  it('drops invalid events and never dispatches them', async () => {
    const dispatch = jest.fn();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    let trackFn: ((name: string, payload: unknown) => void) | undefined;

    function Harness() {
      const analytics = useAnalytics();
      trackFn = analytics.track;
      return null;
    }

    render(
      <AnalyticsProvider dispatch={dispatch}>
        <Harness />
      </AnalyticsProvider>,
    );

    expect(trackFn).toBeDefined();

    // Emit an invalid event (unknown name) and a valid one.
    trackFn!('definitely_not_a_real_event', {});
    const validSpec = getCatalogSpecs()[0];
    trackFn!(validSpec.name, buildValidPayload(validSpec));

    await waitFor(() => {
      expect(dispatch).toHaveBeenCalledTimes(1);
    });

    const dispatched = dispatch.mock.calls[0][0] as { name?: string };
    expect(dispatched.name).toBe(validSpec.name);

    // Dev warning should mention the failing event name.
    expect(warnSpy).toHaveBeenCalled();
    const warnMessage = warnSpy.mock.calls
      .map((args) => args.join(' '))
      .join('\n');
    expect(warnMessage).toContain('definitely_not_a_real_event');

    warnSpy.mockRestore();
  });

  it('warns with the failing field name in dev mode', async () => {
    const dispatch = jest.fn();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    let trackFn: ((name: string, payload: unknown) => void) | undefined;

    function Harness() {
      const analytics = useAnalytics();
      trackFn = analytics.track;
      return null;
    }

    render(
      <AnalyticsProvider dispatch={dispatch}>
        <Harness />
      </AnalyticsProvider>,
    );

    const spec = getCatalogSpecs().find((s) => findRequiredField(s));
    if (!spec) {
      warnSpy.mockRestore();
      return;
    }
    const required = findRequiredField(spec)!;
    const payload = buildValidPayload(spec);
    delete payload[required.name];

    trackFn!(spec.name, payload);

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    });

    const warnMessage = warnSpy.mock.calls
      .map((args) => args.join(' '))
      .join('\n');
    expect(warnMessage).toContain(spec.name);
    expect(warnMessage).toContain(required.name);
    expect(dispatch).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });
});