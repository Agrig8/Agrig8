/**
 * PII redaction for structured logs.
 *
 * Two layers, both applied to every log record:
 *  1. A field-name denylist — any key that looks like it holds PII
 *     (phone, email, secrets, etc.) is fully replaced regardless of value.
 *  2. A pattern pass over every remaining string value, scrubbing
 *     email/phone-shaped substrings that show up in fields we didn't think
 *     to denylist (free-text notes, error messages, webhook payloads).
 *
 * This is deliberately conservative about the pattern pass — the goal is to
 * catch PII embedded in prose (denylist can't), not to redact every 7+
 * digit number in the app (would gut logs of trade ids, amounts, ledger
 * sequence numbers). See `logPiiScanner` for a runtime sweep that flags
 * anything this misses so leaks don't quietly persist forever.
 */

const REDACTED = "[REDACTED]";

/** Field names (case/punctuation-insensitive) fully redacted regardless of value. */
const PII_FIELD_DENYLIST = new Set(
  [
    // Identity
    "email",
    "emailaddress",
    "username",
    "name",
    "drivername",
    "buyername",
    "sellername",
    "customername",
    "contactname",
    "fullname",
    "firstname",
    "lastname",
    // Phone
    "phone",
    "phonenumber",
    "mobile",
    "mobilenumber",
    "msisdn",
    "contactphone",
    "whatsapp",
    "whatsappnumber",
    // Device identifiers (deviceContext)
    "deviceid",
    "devicehash",
    "devicefingerprint",
    "advertisingid",
    "pushtoken",
    "pushnotificationtoken",
    "fcmtoken",
    "apnstoken",
    // Webhook payload bodies and headers
    "webhookpayload",
    "webhookbody",
    "payload",
    "headers",
    "xsignature",
    "xapikey",
    // Dispute note free text
    "disputenote",
    "disputenotes",
    "resolutionnote",
    // Government IDs
    "ssn",
    "socialsecuritynumber",
    "nationalid",
    "idnumber",
    "driveridnumber",
    "passportnumber",
    "dateofbirth",
    "dob",
    // Addresses
    "address",
    "homeaddress",
    "streetaddress",
    "postaladdress",
    "mailingaddress",
    "billingaddress",
    "shippingaddress",
    "city",
    "state",
    "province",
    "country",
    "zipcode",
    "postalcode",
    "postcode",
    "location",
    // Financial
    "bankaccount",
    "accountnumber",
    "routingnumber",
    "iban",
    "bic",
    "swiftcode",
    "cardnumber",
    "creditcardnumber",
    "cvv",
    // Secrets / credentials
    "password",
    "passwordhash",
    "pin",
    "otp",
    "secretkey",
    "privatekey",
    "walletsecret",
    "seedphrase",
    "mnemonic",
    // Auth tokens
    "sessiontoken",
    "authorization",
    "authtoken",
    "accesstoken",
    "refreshtoken",
    "bearertoken",
    "apikey",
    "xapikey",
    "cookie",
    "csrftoken",
  ].map(normalizeFieldName),
);

function normalizeFieldName(key: string): string {
  // Case/punctuation-insensitive so camelCase, snake_case, kebab-case and
  // header-style names (e.g. `X-Signature`, `x_signature`) all collapse to
  // the same denylist key.
  return key.toLowerCase().replace(/[^a-z]/g, "");
}

function isDenylistedField(key: string): boolean {
  return PII_FIELD_DENYLIST.has(normalizeFieldName(key));
}

// Deliberately conservative: matches only strings that look like a phone
// number written with typical separators or an E.164 `+countrycode` prefix,
// not any 7+ digit run (which would false-positive on trade/ledger ids).
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_PATTERN =
  /(?:\+\d{6,15})|(?:\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)|(?:\b\(\d{2,4}\)[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b)/g;

function scrubPatternsInString(value: string): string {
  return value
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]")
    .replace(PHONE_PATTERN, "[REDACTED_PHONE]");
}

const MAX_DEPTH = 8;

/**
 * Deep-clones `value`, replacing denylisted fields and PII-shaped
 * substrings. Safe against circular references and does not mutate the
 * input (log call sites often reuse objects after logging).
 */
export function redactPii<T>(value: T, seen: WeakSet<object> = new WeakSet(), depth = 0): T {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return scrubPatternsInString(value) as unknown as T;
  }

  if (typeof value !== "object" || depth >= MAX_DEPTH) {
    return value;
  }

  if (value instanceof Date || value instanceof RegExp) {
    return value;
  }

  if (Buffer.isBuffer(value)) {
    return value;
  }

  if (value instanceof Error) {
    const redactedError = new Error(scrubPatternsInString(value.message));
    redactedError.name = value.name;
    // The stack's first line embeds the original (unredacted) message —
    // scrub the whole string, not just `.message`, or it leaks right back out.
    redactedError.stack = value.stack ? scrubPatternsInString(value.stack) : value.stack;
    return redactedError as unknown as T;
  }

  if (seen.has(value as object)) {
    return "[CIRCULAR]" as unknown as T;
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => redactPii(item, seen, depth + 1)) as unknown as T;
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isDenylistedField(key)) {
      result[key] = val === null || val === undefined ? val : REDACTED;
      continue;
    }
    // Free-text fields (dispute notes, etc.) are not denylisted outright so
    // operators keep the non-PII context, but any embedded email/phone-shaped
    // substrings are scrubbed by the pattern pass above.
    result[key] = redactPii(val, seen, depth + 1);
  }
  return result as T;
}

/**
 * Fields whose free text is preserved but pattern-scrubbed (emails/phones).
 * Exported so the leak scanner and docs stay in sync with the redactor.
 */
const FREE_TEXT_FIELDS = new Set(
  ["disputenote", "disputenotes", "resolutionnote", "note", "notes", "message", "description"].map(
    normalizeFieldName,
  ),
);

function isFreeTextField(key: string): boolean {
  return FREE_TEXT_FIELDS.has(normalizeFieldName(key));
}

export { PII_FIELD_DENYLIST, FREE_TEXT_FIELDS, isFreeTextField, EMAIL_PATTERN, PHONE_PATTERN };
