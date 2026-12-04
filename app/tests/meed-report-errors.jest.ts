import { describe, expect, it } from "@jest/globals";

import {
  MeedReportBlockedError,
  isMissingRankSnapshot,
  isReportNotFound,
} from "@/app/[lng]/cities/[cityId]/MEED/[inventory]/results/report/useMeedReport";
import { cases } from "./helpers/cases";

// The distinction this makes is expensive to get wrong: anything it calls
// "not found" triggers a 10-30 s LLM call per selected action.
describe("isReportNotFound", () => {
  it("treats only a numeric 404 as not found", () =>
    cases({
      "is true only for a 404": () => {
        expect(isReportNotFound({ status: 404, data: undefined })).toBe(true);
      },
      "is false for auth and server failures": () => {
        expect(isReportNotFound({ status: 401, data: undefined })).toBe(false);
        expect(isReportNotFound({ status: 500, data: undefined })).toBe(false);
      },
      "is false for fetch and parse failures, which carry no numeric status":
        () => {
          expect(
            isReportNotFound({ status: "FETCH_ERROR", error: "offline" }),
          ).toBe(false);
          expect(
            isReportNotFound({ status: "PARSING_ERROR", originalStatus: 404 }),
          ).toBe(false);
        },
      "is false for a plain thrown Error": () => {
        expect(isReportNotFound(new Error("boom"))).toBe(false);
        expect(isReportNotFound(undefined)).toBe(false);
      },
    }));
});

// The POST 404 is structural — no inventory, or no rank snapshot behind the
// ranking on screen. Neither is fixed by trying the next action.
describe("isMissingRankSnapshot", () => {
  it("treats only a generation 404 as a missing snapshot", () =>
    cases({
      "is true for a 404 from generation": () => {
        expect(
          isMissingRankSnapshot({
            status: 404,
            data: {
              error: { message: "Rank snapshot not found - run ranking first" },
            },
          }),
        ).toBe(true);
      },
      "is false for a 429 or a 5xx, which are worth retrying per action":
        () => {
          expect(isMissingRankSnapshot({ status: 429, data: undefined })).toBe(
            false,
          );
          expect(isMissingRankSnapshot({ status: 503, data: undefined })).toBe(
            false,
          );
        },
    }));
});

describe("MeedReportBlockedError", () => {
  it("carries the reason the caller needs to pick an instruction", () => {
    const blocked = new MeedReportBlockedError("no-snapshot");
    expect(blocked).toBeInstanceOf(Error);
    expect(blocked.reason).toBe("no-snapshot");
    expect(blocked.name).toBe("MeedReportBlockedError");
  });
});
