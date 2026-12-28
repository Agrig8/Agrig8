/**
 * Typed analytics event catalog and runtime validators.
 *
 * This module mirrors the canonical event contract documented in
 * `docs/event-schema.md`. Every event emitted by the frontend must be
 * validated against this catalog before it is dispatched to the backend.
 *
 * The drift-check script (`frontend/scripts/event-schema-drift.mjs`) imports
 * the introspection helpers (`getCatalogEventNames`, `getCatalogFields`) so
 * the catalog is defined in exactly one place.
 */

export type AnalyticsFieldType = 'string' | 'number' | 'boolean' | 'timestamp' | 'object';

export interface AnalyticsFieldSchema {
  /** Field name as it appears in the payload. */
  name: string;
  /** Expected runtime type of the field. */
  type: AnalyticsFieldType;
  /** Whether the field must be present in every payload. */
  required: boolean;
  /** Allowed values for enum-like string fields. */
  enumValues?: readonly string[];
  /** Human-readable description (used in error messages / docs). */
  description?: string;
}

export interface AnalyticsEventSchema {
  /** Event name as emitted to the backend. */
  name: string;
  /** Human-readable description of when the event is emitted. */
  description?: string;
  /** Fields that make up the event payload. */
  fields: readonly AnalyticsFieldSchema[];
}

export interface AnalyticsValidationError {
  field: string;
  message: string;
}

export interface AnalyticsValidationResult {
  valid: boolean;
  errors: AnalyticsValidationError[];
}

/**
 * ISO-8601 timestamp matcher. Accepts date-time strings with a `T` separator
 * and an explicit timezone designator (`Z` or `±HH:MM`), e.g.
 * `2024-01-15T12:34:56.789Z` or `2024-01-15T12:34:56+02:00`.
 */
const ISO_8601_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!ISO_8601_TIMESTAMP_RE.test(value)) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

/**
 * Canonical catalog of analytics events. Keep in sync with
 * `docs/event-schema.md`; CI enforces this via the drift-check script.
 */
export const ANALYTICS_EVENT_CATALOG = {
  funnel_step: {
    name: 'funnel_step',
    description: 'A user progressed through a step in a product funnel.',
    fields: [
      { name: 'funnel', type: 'string', required: true, description: 'Funnel identifier.' },
      { name: 'step', type: 'string', required: true, description: 'Step identifier within the funnel.' },
      {
        name: 'status',
        type: 'string',
        required: true,
        enumValues: ['started', 'completed', 'abandoned', 'skipped'],
        description: 'Outcome of the funnel step.',
      },
      { name: 'timestamp', type: 'timestamp', required: true, description: 'ISO-8601 event timestamp.' },
      { name: 'duration_ms', type: 'number', required: false, description: 'Time spent on the step in milliseconds.' },
      { name: 'metadata', type: 'object', required: false, description: 'Arbitrary additional context.' },
    ],
  },
  ui_failure: {
    name: 'ui_failure',
    description: 'A user-facing UI operation failed.',
    fields: [
      { name: 'component', type: 'string', required: true, description: 'Component where the failure occurred.' },
      { name: 'action', type: 'string', required: true, description: 'Action that failed.' },
      { name: 'error_code', type: 'string', required: true, description: 'Machine-readable error code.' },
      { name: 'message', type: 'string', required: true, description: 'Human-readable error message.' },
      { name: 'timestamp', type: 'timestamp', required: true, description: 'ISO-8601 event timestamp.' },
      {
        name: 'severity',
        type: 'string',
        required: false,
        enumValues: ['low', 'medium', 'high', 'critical'],
        description: 'Severity of the failure.',
      },
      { name: 'metadata', type: 'object', required: false, description: 'Arbitrary additional context.' },
    ],
  },
  api_failure: {
    name: 'api_failure',
    description: 'A backend API request failed.',
    fields: [
      { name: 'endpoint', type: 'string', required: true, description: 'API endpoint that was called.' },
      {
        name: 'method',
        type: 'string',
        required: true,
        enumValues: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        description: 'HTTP method used.',
      },
      { name: 'status_code', type: 'number', required: true, description: 'HTTP status code returned.' },
      { name: 'timestamp', type: 'timestamp', required: true, description: 'ISO-8601 event timestamp.' },
      { name: 'error_code', type: 'string', required: false, description: 'Machine-readable error code.' },
      { name: 'duration_ms', type: 'number', required: false, description: 'Request duration in milliseconds.' },
      { name: 'metadata', type: 'object', required: false, description: 'Arbitrary additional context.' },
    ],
  },
  auth_event: {
    name: 'auth_event',
    description: 'An authentication-related event occurred.',
    fields: [
      {
        name: 'action',
        type: 'string',
        required: true,
        enumValues: ['login', 'logout', 'signup', 'token_refresh', 'password_reset'],
        description: 'Authentication action performed.',
      },
      {
        name: 'outcome',
        type: 'string',
        required: true,
        enumValues: ['success', 'failure'],
        description: 'Outcome of the authentication action.',
      },
      { name: 'timestamp', type: 'timestamp', required: true, description: 'ISO-8601 event timestamp.' },
      { name: 'method', type: 'string', required: false, description: 'Authentication method (e.g. password, oauth).' },
      { name: 'error_code', type: 'string', required: false, description: 'Machine-readable error code on failure.' },
      { name: 'metadata', type: 'object', required: false, description: 'Arbitrary additional context.' },
    ],
  },
  admin_action: {
    name: 'admin_action',
    description: 'An administrator performed a privileged action.',
    fields: [
      { name: 'action', type: 'string', required: true, description: 'Administrative action performed.' },
      { name: 'target_type', type: 'string', required: true, description: 'Type of the affected resource.' },
      { name: 'target_id', type: 'string', required: true, description: 'Identifier of the affected resource.' },
      { name: 'timestamp', type: 'timestamp', required: true, description: 'ISO-8601 event timestamp.' },
      {
        name: 'outcome',
        type: 'string',
        required: false,
        enumValues: ['success', 'failure'],
        description: 'Outcome of the administrative action.',
      },
      { name: 'metadata', type: 'object', required: false, description: 'Arbitrary additional context.' },
    ],
  },
} as const satisfies Record<string, AnalyticsEventSchema>;

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENT_CATALOG;

export const ANALYTICS_EVENT_NAMES = Object.keys(ANALYTICS_EVENT_CATALOG) as AnalyticsEventName[];

export function isAnalyticsEventName(name: unknown): name is AnalyticsEventName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(ANALYTICS_EVENT_CATALOG, name);
}

/**
 * Introspection helpers used by the drift-check script so the catalog is not
 * duplicated outside this module.
 */
export function getCatalogEventNames(): string[] {
  return Object.keys(ANALYTICS_EVENT_CATALOG);
}

export function getCatalogFields(): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [eventName, schema] of Object.entries(ANALYTICS_EVENT_CATALOG)) {
    result[eventName] = schema.fields.map((field) => field.name);
  }
  return result;
}

function validateField(field: AnalyticsFieldSchema, value: unknown): AnalyticsValidationError | null {
  if (value === undefined || value === null) {
    if (field.required) {
      return { field: field.name, message: `Missing required field "${field.name}".` };
    }
    return null;
  }

  switch (field.type) {
    case 'string': {
      if (typeof value !== 'string') {
        return { field: field.name, message: `Field "${field.name}" must be a string.` };
      }
      if (field.enumValues && !field.enumValues.includes(value)) {
        return {
          field: field.name,
          message: `Field "${field.name}" must be one of: ${field.enumValues.join(', ')}.`,
        };
      }
      return null;
    }
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value)) {
        return { field: field.name, message: `Field "${field.name}" must be a number.` };
      }
      return null;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        return { field: field.name, message: `Field "${field.name}" must be a boolean.` };
      }
      return null;
    }
    case 'timestamp': {
      if (!isValidIsoTimestamp(value)) {
        return {
          field: field.name,
          message: `Field "${field.name}" must be an ISO-8601 timestamp.`,
        };
      }
      return null;
    }
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) {
        return { field: field.name, message: `Field "${field.name}" must be an object.` };
      }
      return null;
    }
    default:
      return { field: field.name, message: `Field "${field.name}" has an unsupported schema type.` };
  }
}

/**
 * Validate an analytics event payload against the catalog schema.
 *
 * Returns `{ valid: true, errors: [] }` when the event name is known and every
 * field satisfies its schema; otherwise returns `valid: false` with one error
 * per failing field (or a single error for an unknown event name).
 */
export function validateAnalyticsEvent(
  eventName: string,
  payload: unknown,
): AnalyticsValidationResult {
  if (!isAnalyticsEventName(eventName)) {
    return {
      valid: false,
      errors: [{ field: 'event', message: `Unknown analytics event "${eventName}".` }],
    };
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return {
      valid: false,
      errors: [{ field: 'payload', message: 'Event payload must be an object.' }],
    };
  }

  const schema: AnalyticsEventSchema = ANALYTICS_EVENT_CATALOG[eventName];
  const record = payload as Record<string, unknown>;
  const errors: AnalyticsValidationError[] = [];

  for (const field of schema.fields) {
    const error = validateField(field, record[field.name]);
    if (error) errors.push(error);
  }

  return { valid: errors.length === 0, errors };
}