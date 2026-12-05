import type { PostHog } from "posthog-js";
import { env } from "@/lib/runtime-env";
import Cookies from "js-cookie";
import { FeatureFlags, hasFeatureFlag } from "@/util/feature-flags";
import {
  CONSENT_COOKIE_NAME,
  CONSENT_SUBJECT_COOKIE,
} from "@/lib/analytics-constants";

// posthog-js is about 70 kB compressed. It is imported on demand so that it stays
// out of the JavaScript every page loads first, including when analytics is off.
let client: PostHog | null = null;
let loadStarted = false;
// Calls made while the SDK is still downloading; replayed once it is ready.
const pendingCalls: Array<(posthog: PostHog) => void> = [];

function withClient(action: (posthog: PostHog) => void) {
  if (client) {
    action(client);
  } else if (loadStarted) {
    pendingCalls.push(action);
  }
}

const CONSENT_EXPIRY_DAYS = 365;

function consentSubjectKey(): string {
  const existing = Cookies.get(CONSENT_SUBJECT_COOKIE);
  if (existing) return existing;
  const key = crypto.randomUUID();
  Cookies.set(CONSENT_SUBJECT_COOKIE, key, {
    expires: CONSENT_EXPIRY_DAYS,
    sameSite: "Lax",
    path: "/",
  });
  return key;
}

/** Best-effort server ledger write. The cookie remains the immediate analytics switch. */
function persistAnalyticsConsent(granted: boolean) {
  void fetch("/api/v1/consent", {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      consentType: "analytics",
      granted,
      subjectKey: consentSubjectKey(),
      source: "cookie_banner",
    }),
  }).catch((error: unknown) => {
    console.warn("Failed to persist analytics consent", error);
  });
}

export function initializeAnalytics() {
  if (
    typeof window === "undefined" ||
    !hasFeatureFlag(FeatureFlags.ANALYTICS_ENABLED) ||
    process.env.NODE_ENV === "test" ||
    // Disable analytics in Playwright e2e tests
    (typeof window !== "undefined" && window.location.hostname === "127.0.0.1")
  ) {
    return;
  }

  const posthogKey = env("NEXT_PUBLIC_POSTHOG_KEY");
  const posthogHost = env("NEXT_PUBLIC_POSTHOG_HOST");

  if (!posthogKey) {
    console.warn("PostHog key not provided. Analytics disabled.");
    return;
  }

  if (loadStarted) {
    return;
  }
  loadStarted = true;

  void import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(posthogKey, {
        api_host: posthogHost || "https://eu.i.posthog.com",
        person_profiles: "identified_only",
        autocapture: false, // Disable automatic event capture to prevent duplicates
        capture_pageview: false, // trackServerPageView in proxy.ts covers pageviews now
        loaded: (posthog) => {
          if (process.env.NODE_ENV === "development") posthog.debug();

          // Align the client's distinct_id with the consent-subject cookie used by
          // trackServerPageView, so server- and client-captured events land on the
          // same person. identifyUser() on login then aliases this id to the real one.
          posthog.identify(consentSubjectKey());

          // Check existing consent and apply it
          const consent = getAnalyticsConsent();
          if (consent === false) {
            posthog.opt_out_capturing();
          }
        },
      });
      client = posthog;
      for (const call of pendingCalls.splice(0)) {
        call(posthog);
      }
    })
    .catch((error: unknown) => {
      loadStarted = false;
      pendingCalls.length = 0;
      console.warn("Failed to load analytics", error);
    });
}

export function getAnalyticsConsent(): boolean | null {
  if (typeof window === "undefined") return null;

  const consent = Cookies.get(CONSENT_COOKIE_NAME);
  if (consent === undefined) return null;
  return consent === "true";
}

export function setAnalyticsConsent(consent: boolean) {
  if (typeof window === "undefined") return;

  Cookies.set(CONSENT_COOKIE_NAME, consent.toString(), {
    expires: CONSENT_EXPIRY_DAYS,
  });
  persistAnalyticsConsent(consent);

  withClient((posthog) => {
    if (consent) {
      posthog.opt_in_capturing();
    } else {
      posthog.opt_out_capturing();
    }
  });
}

export function hasAnalyticsConsent(): boolean {
  const consent = getAnalyticsConsent();
  return consent === true;
}

export function clearAnalyticsConsent() {
  if (typeof window === "undefined") return;

  Cookies.remove(CONSENT_COOKIE_NAME);

  // Opt out of capturing when consent is cleared
  withClient((posthog) => posthog.opt_out_capturing());
}

function shouldTrack(): boolean {
  // Disable tracking in test environments
  if (
    process.env.NODE_ENV === "test" ||
    (typeof window !== "undefined" && window.location.hostname === "127.0.0.1")
  ) {
    return false;
  }

  return (
    hasFeatureFlag(FeatureFlags.ANALYTICS_ENABLED) &&
    loadStarted &&
    hasAnalyticsConsent()
  );
}

export function trackEvent(
  eventName: string,
  properties?: Record<string, unknown>,
) {
  if (!shouldTrack()) {
    return;
  }

  // Add environment to all events
  const enhancedProperties = {
    ...properties,
    environment: process.env.NODE_ENV,
    deployment_env: env("NEXT_PUBLIC_DEPLOYMENT_ENV") || process.env.NODE_ENV,
  };

  withClient((posthog) => posthog.capture(eventName, enhancedProperties));
}

export function identifyUser(
  userId: string,
  properties?: Record<string, unknown>,
) {
  if (!shouldTrack()) {
    return;
  }
  const enhancedProperties = {
    ...properties,
    environment: process.env.NODE_ENV,
    deployment_env: env("NEXT_PUBLIC_DEPLOYMENT_ENV") || process.env.NODE_ENV,
  };
  withClient((posthog) => posthog.identify(userId, enhancedProperties));
}

export function resetUser() {
  if (!shouldTrack()) {
    return;
  }
  withClient((posthog) => posthog.reset());
}

export function setUserProperties(properties: Record<string, unknown>) {
  if (!shouldTrack()) {
    return;
  }
  withClient((posthog) => posthog.identify(undefined, properties));
}

export function trackPageView(url?: string) {
  if (!shouldTrack()) {
    return;
  }
  const properties = {
    $current_url: url || window.location.href,
    environment: process.env.NODE_ENV,
    deployment_env: env("NEXT_PUBLIC_DEPLOYMENT_ENV") || process.env.NODE_ENV,
  };
  withClient((posthog) => posthog.capture("$pageview", properties));
}
