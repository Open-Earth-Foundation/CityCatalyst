import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { NextRequest } from "next/server";
import { APIError } from "openai";
import { db } from "@/models";
import { apiHandler, NextHandler } from "@/util/api";
import { setupTests, teardownTests } from "../helpers";

function call(handler: NextHandler) {
  return apiHandler(handler)(
    new NextRequest("http://localhost:3000/api/v1/error-test"),
    { params: Promise.resolve({}) },
  );
}

describe("apiHandler errors", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  afterAll(async () => {
    teardownTests();
    if (db.sequelize) await db.sequelize.close();
  });

  it("still forwards OpenAI API errors with their status", async () => {
    const res = await call(async () => {
      throw new APIError(429, { message: "Rate limit reached" }, undefined, {
        "x-request-id": "req_1",
      });
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      name: "Error",
      status: 429,
      headers: { "x-request-id": "req_1" },
      message: "429 Rate limit reached",
    });
  });

  it("maps other errors with a status field to a 500", async () => {
    const res = await call(async () => {
      throw Object.assign(new Error("boom"), { status: 418, headers: {} });
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { message: "Internal server error", error: "boom" },
    });
  });
});
