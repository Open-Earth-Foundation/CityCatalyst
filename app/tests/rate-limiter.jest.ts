import {
  describe,
  expect,
  it,
  beforeEach,
  jest,
  afterEach,
} from "@jest/globals";
import { RateLimiter } from "@/util/rate-limiter";
import { cases } from "./helpers/cases";

describe("RateLimiter", () => {
  let rateLimiter: RateLimiter;
  const windowMs = 1000; // 1 second for testing
  const maxRequests = 3;

  const setUp = () => {
    rateLimiter = new RateLimiter(windowMs, maxRequests);
    jest.useFakeTimers();
  };

  const tearDown = () => {
    jest.useRealTimers();
  };

  const resetLimiter = () => {
    tearDown();
    setUp();
  };

  beforeEach(setUp);

  afterEach(tearDown);

  describe("constructor", () => {
    it("should create a rate limiter with default and custom values", () =>
      cases(
        {
          "should create a rate limiter with default values": async () => {
            const defaultLimiter = new RateLimiter();
            expect(defaultLimiter).toBeDefined();
          },
          "should create a rate limiter with custom values": async () => {
            expect(rateLimiter).toBeDefined();
          },
        },
        { reset: resetLimiter },
      ));
  });

  describe("checkLimit", () => {
    it("allows, blocks and resets requests per key", () =>
      cases(
        {
          "should allow requests within the limit": async () => {
            const key = "test-ip";

            // First request should be allowed
            expect(rateLimiter.checkLimit(key)).toBe(true);
            // Second request should be allowed
            expect(rateLimiter.checkLimit(key)).toBe(true);
            // Third request should be allowed (at the limit)
            expect(rateLimiter.checkLimit(key)).toBe(true);
          },
          "should block requests over the limit": async () => {
            const key = "test-ip";

            // Use up all requests
            for (let i = 0; i < maxRequests; i++) {
              expect(rateLimiter.checkLimit(key)).toBe(true);
            }

            // Next request should be blocked
            expect(rateLimiter.checkLimit(key)).toBe(false);
          },
          "should allow different keys independently": async () => {
            const key1 = "ip-1";
            const key2 = "ip-2";

            // Use up limit for key1
            for (let i = 0; i < maxRequests; i++) {
              expect(rateLimiter.checkLimit(key1)).toBe(true);
            }
            expect(rateLimiter.checkLimit(key1)).toBe(false);

            // key2 should still be allowed
            expect(rateLimiter.checkLimit(key2)).toBe(true);
          },
          "should reset limit after window expires": async () => {
            const key = "test-ip";

            // Use up all requests
            for (let i = 0; i < maxRequests; i++) {
              expect(rateLimiter.checkLimit(key)).toBe(true);
            }
            expect(rateLimiter.checkLimit(key)).toBe(false);

            // Advance time past the window
            jest.advanceTimersByTime(windowMs + 1);

            // Should allow requests again
            expect(rateLimiter.checkLimit(key)).toBe(true);
          },
          "should handle first request correctly": async () => {
            const key = "new-ip";

            // First request should initialize the record and allow
            expect(rateLimiter.checkLimit(key)).toBe(true);

            const stats = rateLimiter.getStats(key);
            expect(stats).toBeTruthy();
            expect(stats!.count).toBe(1);
          },
        },
        { reset: resetLimiter },
      ));
  });

  describe("cleanup", () => {
    it("should remove expired records", () => {
      const key1 = "ip-1";
      const key2 = "ip-2";

      // Add records for both keys
      rateLimiter.checkLimit(key1);
      rateLimiter.checkLimit(key2);

      // Advance time for key1 to expire but not key2
      jest.advanceTimersByTime(windowMs + 1);

      // Make key2 active again after the time advance
      rateLimiter.checkLimit(key2);

      // Now key1 should be expired, key2 should be active
      expect(rateLimiter.getStats(key1)).toBeTruthy(); // Still exists but expired
      expect(rateLimiter.getStats(key2)).toBeTruthy(); // Active

      // Cleanup should remove expired records
      rateLimiter.cleanup();

      // key1 should be removed (expired), key2 should remain
      expect(rateLimiter.getStats(key1)).toBeNull();
      expect(rateLimiter.getStats(key2)).toBeTruthy();
    });
  });
});
