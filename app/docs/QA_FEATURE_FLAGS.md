# QA Feature Flags - LocalStorage Override System

## Overview

The QA Feature Flags system allows Quality Assurance teams to override environment-based feature flags using localStorage. This enables independent testing of features without deployments or affecting other users.

**Key Concept:** QA overrides in localStorage take **precedence** over environment variables.

This precedence applies to browser `hasFeatureFlag()` calls. On the server,
`hasFeatureFlag()` cannot read localStorage; `hasServerFeatureFlag()` always uses
the environment list. A localStorage QA
override cannot enable a route protected with `hasServerFeatureFlag()`.

## How Flag Names Work

### Important: Flag Naming Convention

When working with feature flags, the flag names are **always the same** across all contexts:

```
Environment List Item: PROJECT_OVERVIEW_ENABLED
Code Enum:            FeatureFlags.PROJECT_OVERVIEW_ENABLED
LocalStorage Value:   PROJECT_OVERVIEW_ENABLED          ← Same name!
```

**NOT** `qa_feature_PROJECT_OVERVIEW_ENABLED` or `qa_feature_flags_PROJECT_OVERVIEW_ENABLED` ❌

### Storage Structure

LocalStorage uses a **single key** to store **all** QA overrides:

```javascript
// LocalStorage Key (only one)
localStorage.getItem('qa_feature_flags')

// Value (JSON object with flag names as keys)
{
  "PROJECT_OVERVIEW_ENABLED": false,
  "CCRA_MODULE": true,
  "ANALYTICS_ENABLED": false
}
```

## Adding a New Feature Flag

### Step 1: Add to Environment Variables

In your local `.env` file or deployment environment:

```bash
# Add the flag name to the comma-separated list
NEXT_PUBLIC_FEATURE_FLAGS="PROJECT_OVERVIEW_ENABLED,ANALYTICS_ENABLED,CCRA_MODULE,MY_NEW_FEATURE"
```

The list is read at request time through the runtime-env helper (`src/modules/shared/runtime-env/`); see "Runtime public environment variables" in [`app/README.md`](../README.md).
Use unquoted flag names inside the comma-separated value. Environment lists are
cached separately by the shared and server helpers. Restart the server after
changing its environment and reload the browser.

### Step 2: Add to TypeScript Enum

In `/app/src/modules/shared/feature-flags.ts`:

```typescript
export enum FeatureFlags {
  // ... existing flags
  MY_NEW_FEATURE = "MY_NEW_FEATURE",
}
```

### Step 3: Use in Code

```typescript
import { hasFeatureFlag, FeatureFlags } from "@/modules/shared";

if (hasFeatureFlag(FeatureFlags.MY_NEW_FEATURE)) {
  // Show new feature
}
```

### Step 4: QA Can Override

In browser console:

```javascript
// QA overrides using the SAME flag name
qaFlags.set(qaFlags.FeatureFlags.MY_NEW_FEATURE, true)
location.reload()
```

## Quick Start for QA Engineers

### Browser Console Commands

Open browser console (F12) and use the global `qaFlags` object:

```javascript
// 1. Enable a feature for testing
qaFlags.set(qaFlags.FeatureFlags.CCRA_MODULE, true)

// 2. Disable a feature for testing
qaFlags.set(qaFlags.FeatureFlags.PROJECT_OVERVIEW_ENABLED, false)

// 3. See all available feature flags
qaFlags.FeatureFlags
// Returns: {
//   ENTERPRISE_MODE: "ENTERPRISE_MODE",
//   PROJECT_OVERVIEW_ENABLED: "PROJECT_OVERVIEW_ENABLED",
//   CCRA_MODULE: "CCRA_MODULE",
//   // ... etc
// }

// 4. View your current QA overrides
qaFlags.list()
// Returns: { CCRA_MODULE: true, PROJECT_OVERVIEW_ENABLED: false }

// 5. See complete status of ALL flags
qaFlags.debug()
// Outputs detailed table showing:
// - Environment flags
// - Your QA overrides
// - Final state (which one wins)

// 6. Remove a specific override (revert to environment default)
qaFlags.clear(qaFlags.FeatureFlags.CCRA_MODULE)

// 7. Remove ALL QA overrides
qaFlags.clearAll()
```

**⚠️ IMPORTANT:** After any change, **reload the page** to update already-rendered UI.
The next flag check reads localStorage immediately, but setters do not trigger
a React render:

```javascript
qaFlags.set(qaFlags.FeatureFlags.CCRA_MODULE, true)
location.reload()
```

## Admin Feature Flags Page

### Accessing the Page

Admin users can access a visual interface at:

```
/en/admin/feature-flags
```

**Note:** No navigation links exist to this page. Type the URL directly.

### Page Features

1. **Feature Flags Table** - All flags with status (enabled/disabled) and source (environment/QA override)
2. **Active QA Overrides** - Highlights which flags you've overridden
3. **Console Commands** - Copy-paste ready examples
4. **Available Flags Reference** - Complete list of all flags

## Priority System

The system checks flags in this order:

```
┌─────────────────────────────────────┐
│ 1. Check localStorage                │
│    Key: "qa_feature_flags"           │
│    Value: {"PROJECT_OVERVIEW_ENABLED": false}      │
└─────────────────────────────────────┘
           │
           ├─── Found in localStorage?
           │    └─> Return QA override value ✅
           │
           └─── Not in localStorage?
                     ↓
           ┌─────────────────────────────────────┐
           │ 2. Check Environment Variable        │
           │    NEXT_PUBLIC_FEATURE_FLAGS         │
           │    = "PROJECT_OVERVIEW_ENABLED,CCRA_MODULE,..."    │
           └─────────────────────────────────────┘
                     ↓
                Return env value (true if in list, false if not)
```

### Example Scenarios

**Scenario A: QA Override Exists**
```javascript
localStorage: { "CCRA_MODULE": true }
Environment:  CCRA_MODULE not in list
Result:       ✅ TRUE (localStorage wins)
```

**Scenario B: No QA Override**
```javascript
localStorage: (not set)
Environment:  PROJECT_OVERVIEW_ENABLED in list
Result:       ✅ TRUE (env default)
```

**Scenario C: QA Override Disables Feature**
```javascript
localStorage: { "PROJECT_OVERVIEW_ENABLED": false }
Environment:  PROJECT_OVERVIEW_ENABLED in list
Result:       ❌ FALSE (localStorage wins)
```

## Available Feature Flags

The source of truth is `app/src/modules/shared/feature-flags.ts`. A flag absent from the
environment list is disabled unless a browser override enables it. Staging
settings depend on deployment configuration; inspect them with `qaFlags.debug()`.

| Flag | Purpose |
|------|---------|
| `ENTERPRISE_MODE` | Enterprise UI |
| `PROJECT_OVERVIEW_ENABLED` | Project overview |
| `ACCOUNT_SETTINGS_ENABLED` | Account settings |
| `UPLOAD_OWN_DATA_ENABLED` | Own-data uploads; also checked by server upload routes |
| `OAUTH_ENABLED` | OAuth features |
| `IDENTITY_SERVICE_LOGIN` | Login through core-identity-service (OIDC); keep on in every environment |
| `ANALYTICS_ENABLED` | Analytics |
| `CCRA_MODULE` | Climate risk module visibility |
| `CA_SERVICE_INTEGRATION` | Climate Advisor integration; required by CNB and stationary-energy guards |
| `CONCEPT_NOTE_BUILDER` | CNB pages; also requires `CA_SERVICE_INTEGRATION` |
| `STATIONARY_ENERGY_AGENTIC` | Agentic stationary-energy pages; also requires `CA_SERVICE_INTEGRATION` |
| `HIGHLIGHT_ENABLED` | Highlight instrumentation |
| `NUMERICAL_FORMATS` | Numerical-format preferences UI |
| `MEED_MOCK_RANKING` | Stand-in ranking from the live catalog; local review only |
| `HIAP_BR_DEMO` | Public fixture-only Brazil Phase 3 demo; dev deployment only |

`JN_ENABLED` is no longer an enum member. Unknown names and non-boolean stored
values are ignored. Malformed JSON and non-object storage values are cleared.

## Code Implementation Examples

### Basic Usage

```typescript
import { hasFeatureFlag, FeatureFlags } from "@/modules/shared";

export function MyComponent() {
  const showNewFeature = hasFeatureFlag(FeatureFlags.CCRA_MODULE);

  return (
    <div>
      {showNewFeature ? <NewFeatureComponent /> : <OldFeatureComponent />}
    </div>
  );
}
```

## E2E Testing with Feature Flags

Set QA overrides in Playwright tests using `context.addInitScript()`:

```typescript
import { test, expect } from "@playwright/test";
import { FeatureFlags } from "@/modules/shared";

test('should expose the browser override', async ({ page, context }) => {
  // Browser callbacks cannot capture imported variables; pass the value.
  await context.addInitScript((flag) => {
    localStorage.setItem('qa_feature_flags', JSON.stringify({ [flag]: true }));
  }, FeatureFlags.CCRA_MODULE);

  await page.goto('/en/');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('qa_feature_flags') || '{}').CCRA_MODULE
  )).toBe(true);
  // Add assertions for the actual feature UI in the flow being tested.
});
```

This setup only changes browser checks. Set server flags before starting the
app for guarded routes. CNB test selection also requires both CNB flags in the
Playwright runner's environment; see [../README.md](../README.md).

### Testing Multiple Flags

```typescript
test('test with multiple flag overrides', async ({ page, context }) => {
  await context.addInitScript(() => {
    const qaFlags = {
      CCRA_MODULE: true,
      PROJECT_OVERVIEW_ENABLED: false,
      ANALYTICS_ENABLED: false
    };
    localStorage.setItem('qa_feature_flags', JSON.stringify(qaFlags));
  });

  await page.goto('/');
  // ... your tests
});
```

## Troubleshooting

### Flag not working after setting

**Solution:**
1. Verify flag name is correct (use `qaFlags.FeatureFlags` to see all)
2. **Reload the page** to update rendered UI
3. For guarded routes, enable required flags in the server environment
4. Check with `qaFlags.debug()` to see actual state

```javascript
// Wrong - flag name doesn't exist
qaFlags.set("my_feature", true)  // ❌

// Correct - use the enum
qaFlags.set(qaFlags.FeatureFlags.CCRA_MODULE, true)  // ✅
location.reload()
```

### Can't see my overrides

**Solution:**
```javascript
// Check what's actually stored
qaFlags.list()
// or
localStorage.getItem('qa_feature_flags')
```

### Overrides not persisting

**Causes:**
- Using incognito/private mode (clears on close)
- Browser data was cleared
- Different domain (localhost vs production)

**Solution:**
- Save your config: `JSON.stringify(qaFlags.list())`
- Restore when needed

### Feature still shows old behavior

**Solution:**
1. Hard reload: `Ctrl+Shift+R` (Windows) or `Cmd+Shift+R` (Mac)
2. Clear browser cache
3. Verify override is set: `qaFlags.debug()`

## LocalStorage Details

### Storage Key and Structure

```javascript
// Single storage key for ALL QA overrides
localStorage.getItem('qa_feature_flags')

// Returns JSON string:
'{"CCRA_MODULE":true,"PROJECT_OVERVIEW_ENABLED":false}'

// Parsed:
{
  "CCRA_MODULE": true,      // Flag name (same as enum)
  "PROJECT_OVERVIEW_ENABLED": false        // Flag name (same as enum)
}
```

## Security & Best Practices

### Security Notes

- **Browser override only** - Server checks do not read localStorage.
- **Not a security boundary** - Exposing UI can invoke backend behavior; backend authorization must remain independent.
- ✅ **Safe for feature testing** - Perfect for QA workflows
- ❌ **NOT for authorization** - Never use for permissions/security
- ⚠️ **Can be manipulated** - Anyone can set localStorage flags

### Best Practices

**For QA Engineers:**
- ✅ Always reload after setting flags
- ✅ Use `qaFlags.debug()` to verify state
- ✅ Clear overrides when done testing
- ✅ Document your test scenarios with flag configs

**For Developers:**
- ✅ Use `hasFeatureFlag()` for browser checks and `hasServerFeatureFlag()` for server guards
- ✅ Add new flags to the enum
- ✅ Document what each flag does
- ✅ Test both enabled and disabled states
- ❌ Never use feature flags for security/permissions

## API Reference

### Global `qaFlags` Object

Available in the browser after the feature-flags module loads (client-side only):

```javascript
qaFlags.set(flag, enabled)     // Set QA override
qaFlags.clear(flag)            // Remove specific override
qaFlags.clearAll()             // Remove all overrides
qaFlags.list()                 // Get all QA overrides
qaFlags.debug()                // Print detailed status
qaFlags.FeatureFlags           // Enum of all available flags
```

### Functions (for code use)

```typescript
import {
  hasFeatureFlag,
  hasServerFeatureFlag,
  setQAFeatureFlag,
  clearQAFeatureFlag,
  clearAllQAFeatureFlags,
  listQAFeatureFlags,
  debugFeatureFlags,
  FeatureFlags
} from "@/modules/shared";

hasFeatureFlag(flag: FeatureFlags): boolean
hasServerFeatureFlag(flag: FeatureFlags): boolean
setQAFeatureFlag(flag: FeatureFlags, enabled: boolean): void
clearQAFeatureFlag(flag: FeatureFlags): void
clearAllQAFeatureFlags(): void
listQAFeatureFlags(): Record<string, boolean>
debugFeatureFlags(): void
```

## Support

**Admin UI:** `/en/admin/feature-flags`  
**Implementation:** `/app/src/modules/shared/feature-flags.ts`  
**Console:** `qaFlags.debug()` for current state

For issues, check the console with `qaFlags.debug()` and verify localStorage with `localStorage.getItem('qa_feature_flags')`.
