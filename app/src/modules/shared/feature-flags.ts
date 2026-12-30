import { env } from "./runtime-env";

export enum FeatureFlags {
  ENTERPRISE_MODE = "ENTERPRISE_MODE",
  PROJECT_OVERVIEW_ENABLED = "PROJECT_OVERVIEW_ENABLED",
  ACCOUNT_SETTINGS_ENABLED = "ACCOUNT_SETTINGS_ENABLED",
  UPLOAD_OWN_DATA_ENABLED = "UPLOAD_OWN_DATA_ENABLED",
  OAUTH_ENABLED = "OAUTH_ENABLED",
  /**
   * CityCatalyst logs in through core-identity-service (OIDC RP).
   * After CC-1283 credentials login is gone; keep this flag on in every env.
   */
  IDENTITY_SERVICE_LOGIN = "IDENTITY_SERVICE_LOGIN",
  ANALYTICS_ENABLED = "ANALYTICS_ENABLED",
  CCRA_MODULE = "CCRA_MODULE",
  CA_SERVICE_INTEGRATION = "CA_SERVICE_INTEGRATION",
  CONCEPT_NOTE_BUILDER = "CONCEPT_NOTE_BUILDER",
  STATIONARY_ENERGY_AGENTIC = "STATIONARY_ENERGY_AGENTIC",
  NUMERICAL_FORMATS = "NUMERICAL_FORMATS",
  /**
   * Fills the results screens with a stand-in ranking built from the live
   * action catalog, so they can be reviewed before the prioritization
   * service exists. Never enable outside local review.
   */
  MEED_MOCK_RANKING = "MEED_MOCK_RANKING",
  /**
   * Serves the Brazil Phase 3 HIAP UI demo at /public/hiap/brazil-demo: a
   * clickable, fixture-only preview of the adaptation and mitigation tracks
   * for C40 / I Care review. Public and unauthenticated by design, so enable
   * it on the dev deployment only.
   */
  HIAP_BR_DEMO = "HIAP_BR_DEMO",
  /**
   * Serves the PDF extraction API (`/api/v1/pdf-extraction/runs`). Off, every
   * extraction route answers 404. Keep it off in production until stored
   * results are purged with their withdrawn document (CC-1413 PR 3).
   */
  PDF_EXTRACTOR_SERVICE = "PDF_EXTRACTOR_SERVICE",
}

const QA_FLAGS_STORAGE_KEY = "qa_feature_flags";

let cachedFeatureFlags: string[] | null = null;

export function getFeatureFlags(): string[] {
  if (cachedFeatureFlags != null) {
    return cachedFeatureFlags;
  }

  const flags = env("NEXT_PUBLIC_FEATURE_FLAGS");

  if (flags) {
    // Remove wrapping quotes and split, then clean each flag
    const cleanFlags = flags.replace(/^["']|["']$/g, "");
    cachedFeatureFlags = cleanFlags
      .split(",")
      .map((flag) => flag.trim().replace(/^["']|["']$/g, ""))
      .filter((flag) => flag.length > 0);
  } else {
    cachedFeatureFlags = [];
  }

  return cachedFeatureFlags;
}

/**
 * Get QA feature flag overrides from localStorage
 */
function getQAFeatureFlags(): Record<string, boolean> {
  if (typeof window === "undefined") {
    return {}; // Server-side, no localStorage
  }

  try {
    const stored = localStorage.getItem(QA_FLAGS_STORAGE_KEY);
    if (!stored) {
      return {};
    }

    const parsed = JSON.parse(stored);

    // Validate that the parsed object is actually an object
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      console.warn("Invalid QA feature flags format in localStorage, clearing");
      localStorage.removeItem(QA_FLAGS_STORAGE_KEY);
      return {};
    }

    // Validate that all keys are known feature flags and values are booleans
    const validFlags: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      // Check if the key is a valid feature flag
      if (Object.values(FeatureFlags).includes(key as FeatureFlags)) {
        // Check if the value is a boolean
        if (typeof value === "boolean") {
          validFlags[key] = value;
        } else {
          console.warn(
            `Invalid QA feature flag value for ${key}: expected boolean, got ${typeof value}`,
          );
        }
      } else {
        console.warn(`Unknown QA feature flag: ${key}`);
      }
    }

    return validFlags;
  } catch (error) {
    console.error("Failed to parse QA feature flags:", error);
    // Clear corrupted data
    localStorage.removeItem(QA_FLAGS_STORAGE_KEY);
    return {};
  }
}

/**
 * Check if a feature flag is enabled
 * Priority: localStorage override (for QA) > environment variables
 */
export function hasFeatureFlag(flag: FeatureFlags): boolean {
  // Check QA override first (only client-side)
  if (typeof window !== "undefined") {
    const qaFlags = getQAFeatureFlags();
    if (flag in qaFlags) {
      return qaFlags[flag];
    }
  }

  // Fall back to environment variables
  return getFeatureFlags().includes(flag);
}

export function setFeatureFlag(flag: FeatureFlags, enabled: boolean): boolean {
  // This forces the cache and always returns the same array
  const flags: string[] = getFeatureFlags();
  if (!flags) {
    throw new Error("No feature flags");
  }
  const idx = flags.indexOf(flag);

  if (enabled) {
    if (idx === -1) {
      flags.push(flag);
    }
  } else {
    if (idx !== -1) {
      flags.splice(idx, 1);
    }
  }

  // Return old enabled value

  return idx !== -1;
}

let cachedServerFeatureFlags: string[] | null = null;

export function getServerFeatureFlags(): string[] {
  if (cachedServerFeatureFlags != null) {
    return cachedServerFeatureFlags;
  }

  const flags = env("NEXT_PUBLIC_FEATURE_FLAGS");
  if (!flags) {
    cachedServerFeatureFlags = [];
    return cachedServerFeatureFlags;
  }

  cachedServerFeatureFlags = flags
    .split(",")
    .map((flag) => flag.trim())
    .filter((flag) => flag.length > 0);

  return cachedServerFeatureFlags;
}

export function hasServerFeatureFlag(flag: FeatureFlags): boolean {
  return getServerFeatureFlags().includes(flag);
}

// =============================================================================
// QA FEATURE FLAG MANAGEMENT
// =============================================================================

/**
 * Set a QA feature flag override (for testing purposes)
 * This override takes precedence over environment variables
 *
 * @example
 * // In browser console or QA UI:
 * setQAFeatureFlag(FeatureFlags.CCRA_MODULE, true)
 */
export function setQAFeatureFlag(flag: FeatureFlags, enabled: boolean): void {
  if (typeof window === "undefined") {
    console.warn("QA feature flags can only be set client-side");
    return;
  }

  // Validate that the flag is a valid FeatureFlags enum value
  if (!Object.values(FeatureFlags).includes(flag)) {
    console.error(
      `Invalid feature flag: ${flag}. Must be one of: ${Object.values(FeatureFlags).join(", ")}`,
    );
    return;
  }

  // Validate that enabled is a boolean
  if (typeof enabled !== "boolean") {
    console.error(`Invalid enabled value: ${enabled}. Must be a boolean.`);
    return;
  }

  const qaFlags = getQAFeatureFlags();
  qaFlags[flag] = enabled;
  localStorage.setItem(QA_FLAGS_STORAGE_KEY, JSON.stringify(qaFlags));

  console.log(
    `✅ QA Feature Flag ${enabled ? "ENABLED" : "DISABLED"}: ${flag}`,
  );
}

/**
 * Remove a specific QA feature flag override
 * Falls back to environment variable setting
 */
export function clearQAFeatureFlag(flag: FeatureFlags): void {
  if (typeof window === "undefined") {
    return;
  }

  // Validate that the flag is a valid FeatureFlags enum value
  if (!Object.values(FeatureFlags).includes(flag)) {
    console.error(
      `Invalid feature flag: ${flag}. Must be one of: ${Object.values(FeatureFlags).join(", ")}`,
    );
    return;
  }

  const qaFlags = getQAFeatureFlags();
  delete qaFlags[flag];
  localStorage.setItem(QA_FLAGS_STORAGE_KEY, JSON.stringify(qaFlags));

  console.log(`🔄 QA Feature Flag cleared: ${flag} (using env default)`);
}

/**
 * Clear all QA feature flag overrides
 */
export function clearAllQAFeatureFlags(): void {
  if (typeof window === "undefined") {
    return;
  }

  localStorage.removeItem(QA_FLAGS_STORAGE_KEY);
  console.log("🧹 All QA feature flags cleared");
}

/**
 * Get all current QA feature flag overrides
 */
export function listQAFeatureFlags(): Record<string, boolean> {
  return getQAFeatureFlags();
}

/**
 * Log all feature flags (env + QA overrides) for debugging
 */
export function debugFeatureFlags(): void {
  const envFlags = getFeatureFlags();
  const qaFlags = getQAFeatureFlags();

  console.group("🚩 Feature Flags Status");
  console.log("Environment Flags:", envFlags);
  console.log("QA Overrides:", qaFlags);
  console.log("\nFinal Status:");
  Object.values(FeatureFlags).forEach((flag) => {
    const isEnabled = hasFeatureFlag(flag);
    const source = flag in qaFlags ? "QA Override" : "Environment";
    console.log(`  ${flag}: ${isEnabled ? "✅ ON" : "❌ OFF"} (${source})`);
  });
  console.groupEnd();
}

declare global {
  interface Window {
    qaFlags?: {
      set: typeof setQAFeatureFlag;
      clear: typeof clearQAFeatureFlag;
      clearAll: typeof clearAllQAFeatureFlags;
      list: typeof listQAFeatureFlags;
      debug: typeof debugFeatureFlags;
      FeatureFlags: typeof FeatureFlags;
    };
  }
}

// Make QA functions globally available in browser console for easy testing
if (typeof window !== "undefined") {
  window.qaFlags = {
    set: setQAFeatureFlag,
    clear: clearQAFeatureFlag,
    clearAll: clearAllQAFeatureFlags,
    list: listQAFeatureFlags,
    debug: debugFeatureFlags,
    FeatureFlags,
  };
}
