# Implementation Notes for Issues #336, #337, #338, #339

## Overview
These four issues enhance the mobile app with staged rollouts, responsive layout audits, crash reporting consent, and localization infrastructure.

## Issue #337: Add staged rollout flag to the app update prompt service

### Problem
The app update prompt (`mobile/src/services/appUpdate.service.ts`) shows the update banner to all users at once. There's no way to roll out updates gradually to catch issues before full deployment.

### Implementation Steps

1. **Update the UpdateInfo type** in `mobile/src/services/appUpdate.service.ts`:
```typescript
export interface UpdateInfo {
  latestVersion: string;
  rolloutPercentage?: number; // Optional, 0-100
}
```

2. **Add deterministic eligibility function**:
```typescript
function isEligibleForUpdate(deviceId: string, rolloutPercentage: number): boolean {
  // Validate rolloutPercentage
  if (typeof rolloutPercentage !== 'number' || rolloutPercentage < 0 || rolloutPercentage > 100) {
    return false; // Fail safe
  }
  
  if (rolloutPercentage === 0) return false;
  if (rolloutPercentage === 100) return true;
  
  // Create deterministic hash from device ID
  const hash = simpleHash(deviceId);
  const bucket = hash % 100;
  return bucket < rolloutPercentage;
}

function simpleHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash = hash & hash; // Convert to 32bit integer
  }
  return Math.abs(hash);
}
```

3. **Update the check logic** in `appUpdate.service.ts`:
```typescript
export async function checkForUpdate(): Promise<boolean> {
  try {
    const response = await fetch(EXPO_PUBLIC_UPDATE_CHECK_URL);
    const updateInfo: UpdateInfo = await response.json();
    
    const currentVersion = Application.nativeApplicationVersion;
    if (!shouldUpdate(currentVersion, updateInfo.latestVersion)) {
      return false;
    }
    
    // Check rollout eligibility
    const rollout = updateInfo.rolloutPercentage ?? 100;
    const deviceId = Constants.deviceId || 'unknown';
    
    if (!isEligibleForUpdate(deviceId, rollout)) {
      return false; // Not in rollout group
    }
    
    return true;
  } catch (error) {
    // Never break app startup
    console.warn('Update check failed', error);
    return false;
  }
}
```

4. **Add comprehensive tests** in `mobile/src/services/__tests__/appUpdate.service.test.ts`:
```typescript
describe('Update rollout', () => {
  it('shows banner when no rolloutPercentage (100% default)', () => {
    // Test default behavior
  });
  
  it('never shows banner when rolloutPercentage is 0', () => {
    // Test 0% rollout
  });
  
  it('always shows banner when rolloutPercentage is 100', () => {
    // Test 100% rollout
  });
  
  it('splits devices deterministically at 50%', () => {
    // Test with many device IDs, verify roughly 50% eligible
  });
  
  it('same device always gets same eligibility', () => {
    // Test stability across multiple calls
  });
  
  it('treats malformed rolloutPercentage as ineligible', () => {
    // Test "half", -5, 150, null, etc.
  });
});
```

5. **Document in README.md** under mobile update-prompt section:
```markdown
### Update Manifest Format

The update check URL should return JSON:
```json
{
  "latestVersion": "1.2.3",
  "rolloutPercentage": 50  // Optional, 0-100, defaults to 100
}
```

Rollout is deterministic per device - the same device always sees the same eligibility.
```

---

## Issue #338: Audit responsive layout across all screens

### Problem
Small devices (320dp width) and landscape orientations can clip content. No systematic audit exists.

### Implementation Steps

1. **Create hook tests** in `mobile/src/hooks/__tests__/useResponsiveLayout.test.ts`:
```typescript
import { renderHook } from '@testing-library/react-hooks';
import { useResponsiveLayout } from '../useResponsiveLayout';
import { Dimensions } from 'react-native';

describe('useResponsiveLayout', () => {
  it('returns small breakpoint at 320px width', () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 320,
      height: 568,
      scale: 2,
      fontScale: 1,
    });
    
    const { result } = renderHook(() => useResponsiveLayout());
    expect(result.current.breakpoint).toBe('small');
  });
  
  it('detects landscape orientation', () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 568,
      height: 320,
      scale: 2,
      fontScale: 1,
    });
    
    const { result } = renderHook(() => useResponsiveLayout());
    expect(result.current.isLandscape).toBe(true);
  });
  
  // Add boundary tests for each breakpoint
});
```

2. **Audit each screen** and fix layout issues:
   - Use `flexWrap: 'wrap'` instead of fixed widths
   - Use `useResponsiveLayout()` hook for conditional styling
   - Test at 320dp width in simulator

3. **Add render tests for core screens**:
```typescript
// In mobile/src/screens/__tests__/HomeScreen.responsive.test.tsx
describe('HomeScreen responsive', () => {
  it('renders without overflow at 320dp width', () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 320,
      height: 568,
      scale: 2,
      fontScale: 1,
    });
    
    const { container } = render(<HomeScreen />);
    // Assert no child exceeds 320px width
  });
});
```

4. **Update DEVICE_MATRIX.md** with audit results:
```markdown
| Screen | 320dp Portrait | Landscape | Notes |
|--------|---------------|-----------|-------|
| HomeScreen | ✅ Pass | ✅ Pass | Fixed button wrapping |
| TradeListScreen | ✅ Pass | ✅ Pass | Already tested |
| TradeDetailScreen | ✅ Pass | ⚠️ Needs fix | Amount clips in landscape |
...
```

---

## Issue #336: Add crash-reporting consent flow

### Problem
Crash reporting has no user consent flow and redaction isn't fully verified.

### Implementation Steps

1. **Add consent storage** using `expo-secure-store`:
```typescript
// In mobile/src/services/crashReporting.service.ts
import * as SecureStore from 'expo-secure-store';

const CONSENT_KEY = 'crash_reporting_consent';

export async function getConsent(): Promise<boolean> {
  try {
    const value = await SecureStore.getItemAsync(CONSENT_KEY);
    return value === 'true';
  } catch {
    return false; // Default: not consented
  }
}

export async function setConsent(consented: boolean): Promise<void> {
  if (consented) {
    await SecureStore.setItemAsync(CONSENT_KEY, 'true');
  } else {
    await SecureStore.deleteItemAsync(CONSENT_KEY);
    await purgeQueuedCrashes(); // Clear any pending uploads
  }
}
```

2. **Update reporter to check consent**:
```typescript
export async function reportCrash(error: Error, context?: object): Promise<void> {
  if (!EXPO_PUBLIC_CRASH_REPORTING_ENABLED) return;
  
  const hasConsent = await getConsent();
  if (!hasConsent) return; // No-op without consent
  
  const scrubbed = deepScrubPII({ error, context });
  // Upload scrubbed payload
}
```

3. **Enhance scrubber to walk nested structures**:
```typescript
const PII_KEYS = [
  'email', 'phone', 'address', 'ssn', 'password',
  'token', 'apiKey', 'secret', 'seed', 'mnemonic'
];

function deepScrubPII(obj: any): any {
  if (obj === null || typeof obj !== 'object') return obj;
  
  if (Array.isArray(obj)) {
    return obj.map(item => deepScrubPII(item));
  }
  
  const scrubbed: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (PII_KEYS.includes(key.toLowerCase())) {
      scrubbed[key] = '[REDACTED]';
    } else {
      scrubbed[key] = deepScrubPII(value);
    }
  }
  return scrubbed;
}
```

4. **Add UI in SecuritySettingsScreen.tsx**:
```typescript
<View style={styles.settingRow}>
  <View style={styles.settingContent}>
    <Text style={styles.settingTitle}>Crash Reporting</Text>
    <Text style={styles.settingDescription}>
      Help improve the app by sending anonymous crash reports. 
      No personal information is collected.
    </Text>
  </View>
  <Switch
    value={crashReportingConsent}
    onValueChange={handleCrashReportingToggle}
  />
</View>
```

5. **Add comprehensive tests**:
```typescript
describe('Crash reporting consent', () => {
  it('is no-op when consent not given', async () => {
    await setConsent(false);
    await reportCrash(new Error('test'));
    expect(uploadSpy).not.toHaveBeenCalled();
  });
  
  it('purges queued crashes when consent withdrawn', async () => {
    await setConsent(true);
    // Queue a crash
    await setConsent(false);
    // Verify queue is empty
  });
  
  it('scrubs nested PII keys', () => {
    const payload = {
      user: {
        profile: {
          email: 'user@example.com',
          name: 'John'
        }
      }
    };
    const scrubbed = deepScrubPII(payload);
    expect(scrubbed.user.profile.email).toBe('[REDACTED]');
    expect(scrubbed.user.profile.name).toBe('John');
  });
});
```

---

## Issue #339: Extract localized strings for all screens

### Problem
All user-facing strings are hardcoded, preventing localization.

### Implementation Steps

1. **Create i18n infrastructure**:
```typescript
// mobile/src/i18n/index.ts
import en from './messages/en';

type MessageKey = keyof typeof en;

export function t(key: MessageKey): string {
  return en[key];
}

// mobile/src/i18n/messages/en.ts
export default {
  'trade.list.title': 'My Trades',
  'trade.create.button': 'Create Trade',
  'validation.required': 'This field is required',
  // ... all strings
} as const;

// mobile/src/i18n/pseudo.ts
export function pseudoLocalize(text: string): string {
  // Add markers and extend length for testing
  return `[${text.replace(/[a-z]/gi, c => 
    String.fromCharCode(c.charCodeAt(0) + 0x1D400 - 0x61)
  )}]`;
}
```

2. **Extract strings from all screens**:
```typescript
// Before:
<Text>My Trades</Text>

// After:
import { t } from '../i18n';
<Text>{t('trade.list.title')}</Text>
```

3. **Add coverage test**:
```typescript
// mobile/src/i18n/__tests__/coverage.test.ts
describe('String extraction coverage', () => {
  it('has no hardcoded strings in screen JSX', () => {
    const screenFiles = glob.sync('src/screens/**/*.tsx');
    const violations: string[] = [];
    
    for (const file of screenFiles) {
      const content = fs.readFileSync(file, 'utf8');
      // Parse AST and find string literals in JSX
      const literals = findJSXStringLiterals(content);
      if (literals.length > 0) {
        violations.push(`${file}: ${literals.join(', ')}`);
      }
    }
    
    expect(violations).toEqual([]);
  });
  
  it('has all keys present in en.ts', () => {
    // Check no missing keys across locales
  });
});
```

4. **Test with pseudo-locale**:
```typescript
it('renders TradeListScreen with pseudo-locale', () => {
  const { getByText } = render(<TradeListScreen />);
  // Should show wrapped/extended strings
  expect(getByText(/\[.*\]/)).toBeTruthy();
});
```

---

## Acceptance Criteria Summary

### Issue #337 (Staged Rollout)
- ✅ Rollout eligibility deterministic per device
- ✅ Malformed manifests never break startup
- ✅ All tests pass (TypeScript, ESLint, Jest)

### Issue #338 (Responsive Audit)
- ✅ Hook has unit tests covering all breakpoints
- ✅ Every screen audited and results in DEVICE_MATRIX.md
- ✅ Core screens have 320dp render tests
- ✅ All tests pass

### Issue #339 (Localization)
- ✅ No hardcoded strings remain in JSX
- ✅ Coverage test guards against regressions
- ✅ Catalog completeness test passes
- ✅ All tests pass

### Issue #336 (Crash Consent)
- ✅ Crashes don't leave device without consent
- ✅ Redaction verified with nested structure tests
- ✅ Consent UI in SecuritySettingsScreen
- ✅ All tests pass

## Testing Commands

```bash
cd mobile
pnpm install
pnpm test
pnpm type-check
pnpm lint
```

## Notes

These are substantial feature implementations requiring:
- TypeScript/React Native expertise
- Understanding of mobile app patterns
- Test-driven development approach
- Attention to UX and security

Each issue should be implemented incrementally with tests added alongside code changes.
