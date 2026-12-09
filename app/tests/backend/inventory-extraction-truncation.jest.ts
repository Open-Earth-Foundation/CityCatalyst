/**
 * CC-1191: a response cut off at the token limit must never become a shorter
 * row list. A page is retried once, then reported as failed; a whole-document
 * call or chunk is retried once, then fails the import. Only an unusable
 * answer is retried on the chunk path; other errors are left to the LLM
 * client. Also covers the LLM role and the per-call log line. The LLM is mocked.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { cases } from "../helpers/cases";

type Answer = { content: string; finishReason?: string; usage?: object };
const complete = jest.fn<(args: unknown) => Promise<Answer>>();

jest.unstable_mockModule("@/modules/shared/llm", () => ({
  createLLMClient: () => ({ complete }),
  LLMError: class LLMError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
  LLMErrorCode: { BAD_REQUEST: "BAD_REQUEST" },
}));

const { extractInventoryFromDocument } =
  await import("@/backend/InventoryExtractionService");
const { logger } = await import("@/modules/shared/logger");
const { LLMError } = await import("@/modules/shared/llm");
type ExtractedRow = import("@/backend/InventoryExtractionService").ExtractedRow;

const TOTAL = 9559215;

const row = (
  gpcRefNo: string | null,
  scope: string | null,
  totalCO2e: number,
  extra: Partial<ExtractedRow> = {},
): ExtractedRow => ({
  year: 2021,
  sector: "Stationary Energy",
  subsector: "Residential Buildings",
  category: null,
  totalCO2e,
  scope,
  gpcRefNo,
  ...extra,
});

const grandTotal = (): ExtractedRow =>
  row(null, null, TOTAL, {
    sector: null,
    subsector: null,
    rowType: "total",
    category: "BASIC+",
  });

const exactTable = (): ExtractedRow[] => [
  row("I.1.1", "1", 9000000),
  row("I.1.2", "2", TOTAL - 9000000),
];

const numbers = Array.from(
  { length: 10 },
  (_, i) => `${100 + i},${100 + i}`,
).join(" ");
const page = (n: number, title: string) =>
  `<!-- page: ${n} -->\n${title}\n${numbers}\n`;
const document =
  page(15, "Table 3-1") + page(17, "Chapter 4") + page(46, "Table A-1");

/** JSON of two rows cut after the first row, as a model stopped at the limit writes it. */
const cutOff = (rows: ExtractedRow[]) =>
  JSON.stringify({ rows }).replace(/,\{[^{}]*\}\]\}$/, "");

/** Answer by page title; Chapter 4 gets `chapter`. */
function mockPages(chapter: Answer): string[] {
  const seen: string[] = [];
  complete.mockImplementation(async (args) => {
    const user = (
      args as { messages: { role: string; content: string }[] }
    ).messages.find((m) => m.role === "user")!.content;
    seen.push(user);
    if (user.includes("Chapter 4")) return chapter;
    const rows = user.includes("Table 3-1")
      ? [grandTotal()]
      : user.includes("Table A-1")
        ? exactTable()
        : [];
    return { content: JSON.stringify({ rows }), finishReason: "stop" };
  });
  return seen;
}

beforeEach(() => {
  complete.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** What the two hooks above do between tests, for cases merged into one test. */
const resetMocks = () => {
  jest.restoreAllMocks();
  complete.mockReset();
};

describe("cut-off response", () => {
  const chapterRows = [
    row("II.1.1", "1", 400000, { sector: "Transportation" }),
    row("II.1.2", "2", 250000, { sector: "Transportation" }),
  ];

  it("a cut-off page answer is retried once and never becomes a shorter row list", () =>
    cases(
      {
        "fixture is cut JSON that the old repair would have closed": () => {
          const text = cutOff(chapterRows);
          expect(() => JSON.parse(text)).toThrow();
          expect(JSON.parse(text + "]}").rows).toHaveLength(1);
        },
        "finish_reason length: no rows from the page, retried once, page failed":
          async () => {
            const seen = mockPages({
              content: cutOff(chapterRows),
              finishReason: "length",
            });
            const { rows, summary } = await extractInventoryFromDocument(
              document,
              {
                targetYear: 2021,
              },
            );
            expect(summary.failedPages).toEqual([17]);
            expect(seen.filter((u) => u.includes("Chapter 4"))).toHaveLength(2);
            expect(rows.some((r) => r.gpcRefNo?.startsWith("II."))).toBe(false);
          },
        "finish_reason length fails the call even when the JSON is complete":
          async () => {
            mockPages({
              content: JSON.stringify({ rows: chapterRows }),
              finishReason: "length",
            });
            const { summary } = await extractInventoryFromDocument(document, {
              targetYear: 2021,
            });
            expect(summary.failedPages).toEqual([17]);
          },
        "cut JSON without a finish reason is not repaired into fewer rows":
          async () => {
            mockPages({ content: cutOff(chapterRows) });
            const { rows, summary } = await extractInventoryFromDocument(
              document,
              {
                targetYear: 2021,
              },
            );
            expect(summary.failedPages).toEqual([17]);
            expect(rows.some((r) => r.gpcRefNo?.startsWith("II."))).toBe(false);
          },
        "finish_reason length, then a complete retry: rows kept, no failed page":
          async () => {
            let chapterCalls = 0;
            complete.mockImplementation(async (args) => {
              const user = (
                args as { messages: { role: string; content: string }[] }
              ).messages.find((m) => m.role === "user")!.content;
              if (user.includes("Chapter 4")) {
                chapterCalls++;
                return chapterCalls === 1
                  ? { content: cutOff(exactTable()), finishReason: "length" }
                  : {
                      content: JSON.stringify({ rows: exactTable() }),
                      finishReason: "stop",
                    };
              }
              const rows = user.includes("Table 3-1") ? [grandTotal()] : [];
              return {
                content: JSON.stringify({ rows }),
                finishReason: "stop",
              };
            });
            const { rows, summary } = await extractInventoryFromDocument(
              document,
              {
                targetYear: 2021,
              },
            );
            expect(chapterCalls).toBe(2);
            expect(summary.failedPages).toBeUndefined();
            expect(summary.selectedPages).toEqual([17]);
            expect(rows.map((r) => r.gpcRefNo).sort()).toEqual([
              "I.1.1",
              "I.1.2",
            ]);
          },
        "a complete response still parses": async () => {
          mockPages({
            content: JSON.stringify({ rows: [] }),
            finishReason: "stop",
          });
          const { rows, summary } = await extractInventoryFromDocument(
            document,
            {
              targetYear: 2021,
            },
          );
          expect(summary.failedPages).toBeUndefined();
          expect(summary.selectedPages).toEqual([46]);
          expect(rows.map((r) => r.gpcRefNo).sort()).toEqual([
            "I.1.1",
            "I.1.2",
          ]);
        },
      },
      { reset: resetMocks },
    ));

  // The LLM client already retries these; a page retry would run its whole
  // set of retries a second time before the page is skipped.
  it("an LLM client error on a page is not retried: page failed", () =>
    cases(
      (
        [
          ["timeout", "LLM_TIMEOUT"],
          ["rate limit", "LLM_RATE_LIMIT"],
          ["provider error", "LLM_PROVIDER_ERROR"],
        ] as const
      ).map(
        ([name, code]) =>
          [
            `a ${name} on a page is not retried: page failed`,
            async () => {
              let chapterCalls = 0;
              complete.mockImplementation(async (args) => {
                const user = (
                  args as { messages: { role: string; content: string }[] }
                ).messages.find((m) => m.role === "user")!.content;
                if (user.includes("Chapter 4")) {
                  chapterCalls++;
                  throw new LLMError(name, code as never);
                }
                const rows = user.includes("Table 3-1")
                  ? [grandTotal()]
                  : user.includes("Table A-1")
                    ? exactTable()
                    : [];
                return {
                  content: JSON.stringify({ rows }),
                  finishReason: "stop",
                };
              });
              const { rows, summary } = await extractInventoryFromDocument(
                document,
                {
                  targetYear: 2021,
                },
              );
              expect(chapterCalls).toBe(1);
              expect(summary.failedPages).toEqual([17]);
              expect(rows.map((r) => r.gpcRefNo).sort()).toEqual([
                "I.1.1",
                "I.1.2",
              ]);
            },
          ] as const,
      ),
      { reset: resetMocks },
    ));
});

describe("cut-off response on the chunk path", () => {
  // No page has enough numbers to be a candidate, so extraction skips the page
  // path: one whole-document call, or chunks above 50k characters.
  const chunkPaths = [
    ["single call", "Inventory report without tables.\n", 1],
    ["multi-chunk", "word ".repeat(12_000), 2],
  ] as const;
  const answer = (cut: boolean): Answer =>
    cut
      ? { content: cutOff(exactTable()), finishReason: "length" }
      : {
          content: JSON.stringify({ rows: exactTable() }),
          finishReason: "stop",
        };

  it("an unusable answer is retried once and fails the import the second time", () =>
    cases(
      [
        ...chunkPaths.map(
          ([name, text, chunkCount]) =>
            [
              `${name}: a cut call is retried once and its rows are imported`,
              async () => {
                let calls = 0;
                complete.mockImplementation(async () => answer(++calls === 1));
                const { rows } = await extractInventoryFromDocument(text, {
                  targetYear: 2021,
                });
                expect(calls).toBe(chunkCount + 1);
                expect(rows.map((r) => r.gpcRefNo).sort()).toEqual([
                  "I.1.1",
                  "I.1.2",
                ]);
              },
            ] as const,
        ),
        ...chunkPaths.map(
          ([name, text]) =>
            [
              `${name}: a call cut twice rejects the import`,
              async () => {
                complete.mockImplementation(async () => answer(true));
                await expect(
                  extractInventoryFromDocument(text, { targetYear: 2021 }),
                ).rejects.toThrow("cut off at the token limit");
              },
            ] as const,
        ),
        ...chunkPaths.map(
          ([name, text, chunkCount]) =>
            [
              `${name}: an answer that is not valid JSON is retried once`,
              async () => {
                let calls = 0;
                complete.mockImplementation(async () =>
                  ++calls === 1
                    ? { content: "not json", finishReason: "stop" }
                    : answer(false),
                );
                const { rows } = await extractInventoryFromDocument(text, {
                  targetYear: 2021,
                });
                expect(calls).toBe(chunkCount + 1);
                expect(rows.map((r) => r.gpcRefNo).sort()).toEqual([
                  "I.1.1",
                  "I.1.2",
                ]);
              },
            ] as const,
        ),
      ],
      { reset: resetMocks },
    ));

  // The LLM client already retries these; a second layer here would multiply
  // the requests during an outage.
  it("an LLM client error on a chunk is not retried", () =>
    cases(
      (
        [
          ["timeout", "LLM_TIMEOUT"],
          ["rate limit", "LLM_RATE_LIMIT"],
          ["provider error", "LLM_PROVIDER_ERROR"],
          ["auth error", "LLM_AUTH"],
        ] as const
      ).map(
        ([name, code]) =>
          [
            `a ${name} on a chunk is not retried`,
            async () => {
              for (const [, text, chunkCount] of chunkPaths) {
                complete.mockReset();
                complete.mockRejectedValue(new LLMError(name, code as never));
                await expect(
                  extractInventoryFromDocument(text, { targetYear: 2021 }),
                ).rejects.toThrow(name);
                expect(complete.mock.calls.length).toBeGreaterThan(0);
                expect(complete.mock.calls.length).toBeLessThanOrEqual(
                  chunkCount,
                );
              }
            },
          ] as const,
      ),
      { reset: resetMocks },
    ));
});

describe("LLM role", () => {
  it("calls the LLM with the pdf_extraction role", async () => {
    mockPages({ content: JSON.stringify({ rows: [] }) });
    await extractInventoryFromDocument(document, { targetYear: 2021 });
    const options = complete.mock.calls[0][0] as Record<string, unknown>;
    expect(options.use).toBe("pdf_extraction");
    expect(options).not.toHaveProperty("model");
    expect(options).not.toHaveProperty("temperature");
    expect(options).not.toHaveProperty("reasoningEffort");
  });
});

describe("call log", () => {
  it("logs model, finish reason, tokens and duration without document text", async () => {
    const info = jest.spyOn(logger, "info");
    complete.mockResolvedValue({
      content: JSON.stringify({ rows: [] }),
      finishReason: "stop",
      usage: {
        promptTokens: 1200,
        completionTokens: 300,
        reasoningTokens: 200,
      },
      model: "gpt-6.1-terra",
    } as Answer);
    await extractInventoryFromDocument(document, { targetYear: 2021 });
    const calls = info.mock.calls.filter(
      (call) => call[1] === "Extraction LLM call finished",
    );
    expect(calls.length).toBeGreaterThan(0);
    const entry = calls[0][0] as Record<string, unknown>;
    expect(entry).toMatchObject({
      model: "gpt-6.1-terra",
      finishReason: "stop",
      promptTokens: 1200,
      completionTokens: 300,
      reasoningTokens: 200,
    });
    expect(typeof entry.durationMs).toBe("number");
    expect(JSON.stringify(entry)).not.toContain("Table A-1");
  });
});
