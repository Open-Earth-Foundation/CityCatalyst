import { describe, expect, it } from "@jest/globals";
import { classifyCase } from "../../scripts/gpc-classify/run";
import type { LLMMessage } from "@/backend/llm/types";

const refs = new Set(["I.1.1", "I.2.1", "II.1.1"]);

const row = (gpc_ref: string | null, label: string) => ({
  source_label: label,
  gpc_ref,
  scope: 1,
  emissions_tco2e: 10,
  notation_key: null,
  row_role: "emission",
  total_inclusion: "included",
  scope_basis: "single",
});

const quoteField = (i: number, pdf_page: number, quote: string) => ({
  field_id: `/rows/${i}/source_label`,
  status: "found",
  observations: [{ value: "x", evidence: [{ pdf_page, quote }] }],
});

const envelope = () => ({
  benchmark: { secret: "never sent" },
  result: {
    city: "Testville",
    data: {
      reporting_year: 2021,
      rows: [
        row("I.1.1", "Homes gas"),
        row(null, "Shops gas"),
        row(null, "Trucks diesel"),
      ],
    },
    fields: [
      quoteField(0, 3, "Homes gas 10"),
      quoteField(1, 4, "Shops gas 10"),
      quoteField(2, 5, "Trucks diesel 10"),
    ],
  },
});

const label = (msgs: LLMMessage[]) =>
  msgs
    .map((m) => m.content)
    .join("\n")
    .includes("Shops gas")
    ? "shops"
    : "trucks";

describe("classifyCase", () => {
  it("sets only accepted references and audits each row", async () => {
    const complete = async (msgs: LLMMessage[]) =>
      label(msgs) === "shops"
        ? {
            ref: "I.2.1",
            level: "full",
            evidenceQuote: "Shops gas 10",
            evidencePage: 4,
            reason: "commercial fuel",
          }
        : {
            ref: "I.9.9",
            level: "full",
            evidenceQuote: "Trucks diesel 10",
            evidencePage: 5,
            reason: "guess",
          };
    const { envelope: out, audit } = await classifyCase(envelope(), {
      complete,
      refs,
    });
    const rows = (out as ReturnType<typeof envelope>).result.data.rows;
    expect(rows.map((r) => r.gpc_ref)).toEqual(["I.1.1", "I.2.1", null]);
    expect(audit.map((a) => [a.rowIndex, a.code])).toEqual([
      [1, "ok"],
      [2, "ref_not_in_taxonomy"],
    ]);
  });

  it("writes a subsector partial as the envelope's subsector prefix, and leaves a sector-only partial unwritten", async () => {
    const complete = async (msgs: LLMMessage[]) =>
      label(msgs) === "shops"
        ? {
            ref: "I.2.x",
            level: "partial",
            evidenceQuote: "Shops gas 10",
            evidencePage: 4,
            reason: "commercial, scope unclear",
          }
        : {
            ref: "II.x",
            level: "partial",
            evidenceQuote: "Trucks diesel 10",
            evidencePage: 5,
            reason: "transport only",
          };
    const { envelope: out, audit } = await classifyCase(envelope(), {
      complete,
      refs,
    });
    const rows = (out as ReturnType<typeof envelope>).result.data.rows;
    expect(rows.map((r) => r.gpc_ref)).toEqual(["I.1.1", "I.2", null]);
    expect(
      audit.map((a) => [a.rowIndex, a.code, a.acceptedRef, a.writtenRef]),
    ).toEqual([
      [1, "ok", "I.2.x", "I.2"],
      [2, "ok", "II.x", null],
    ]);
  });

  it("marks a failed call as call_failed and still classifies the other rows", async () => {
    const complete = async (msgs: LLMMessage[]) => {
      if (label(msgs) === "trucks") throw new Error("timeout");
      return {
        ref: "I.2.1",
        level: "full",
        evidenceQuote: "Shops gas 10",
        evidencePage: 4,
        reason: "commercial fuel",
      };
    };
    const { envelope: out, audit } = await classifyCase(envelope(), {
      complete,
      refs,
    });
    expect(audit.map((a) => [a.rowIndex, a.code])).toEqual([
      [1, "ok"],
      [2, "call_failed"],
    ]);
    const rows = (out as ReturnType<typeof envelope>).result.data.rows;
    expect(rows[2].gpc_ref).toBeNull();
    expect(audit[1].error).toBe("timeout");
    expect(audit[0].error).toBeUndefined();
  });

  it("marks an answer that is not a Classification as call_failed", async () => {
    const { audit } = await classifyCase(envelope(), {
      complete: async () => "not json",
      refs,
    });
    expect(audit.every((a) => a.code === "call_failed")).toBe(true);
  });

  it("flags an accepted reference already present in the envelope", async () => {
    const complete = async (msgs: LLMMessage[]) =>
      label(msgs) === "shops"
        ? {
            ref: "I.1.1",
            level: "full",
            evidenceQuote: "Shops gas 10",
            evidencePage: 4,
            reason: "x",
          }
        : {
            ref: null,
            level: "none",
            evidenceQuote: null,
            evidencePage: null,
            reason: "x",
          };
    const { audit } = await classifyCase(envelope(), { complete, refs });
    expect(audit.find((a) => a.rowIndex === 1)?.duplicateRef).toBe(true);
    expect(audit.find((a) => a.rowIndex === 2)?.duplicateRef).toBe(false);
  });

  it("leaves rows with a reference and the rest of the envelope unchanged", async () => {
    const input = envelope();
    const { envelope: out } = await classifyCase(input, {
      complete: async () => ({
        ref: null,
        level: "none",
        evidenceQuote: null,
        evidencePage: null,
        reason: "x",
      }),
      refs,
    });
    expect(JSON.stringify(out)).toBe(JSON.stringify(envelope()));
    expect(JSON.stringify(input)).toBe(JSON.stringify(envelope()));
  });

  it("never sends the envelope's benchmark field to the model", async () => {
    const sent: string[] = [];
    await classifyCase(envelope(), {
      complete: async (msgs) => {
        sent.push(msgs.map((m) => m.content).join("\n"));
        return {
          ref: null,
          level: "none",
          evidenceQuote: null,
          evidencePage: null,
          reason: "x",
        };
      },
      refs,
    });
    expect(sent.join("\n")).not.toContain("never sent");
  });
});
