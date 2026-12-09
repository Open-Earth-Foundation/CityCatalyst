/**
 * apiHandler gzips JSON responses for clients that accept gzip, because
 * `next start` never compresses route-handler responses. These tests pin what
 * is compressed and, more importantly, what is left alone.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import createHttpError from "http-errors";
import { NextRequest, NextResponse } from "next/server";
import { gunzipSync } from "node:zlib";
import { APIError } from "openai";
import { db } from "@/models";
import { GET as getModules } from "@/app/api/v1/modules/route";
import { apiHandler, jsonWithEtag, NextHandler } from "@/util/api";
import { setupTests, teardownTests } from "../helpers";

const TEST_URL = "http://localhost:3000/api/v1/compression-test";

function request(
  headers: Record<string, string> = {},
  method = "GET",
): NextRequest {
  return new NextRequest(TEST_URL, { method, headers });
}

function call(handler: NextHandler, req: NextRequest) {
  return apiHandler(handler)(req, { params: Promise.resolve({}) });
}

const largeData = {
  data: Array.from({ length: 400 }, (_, i) => ({
    id: `item-${i}`,
    name: `Activity ${i}`,
    value: i * 1.5,
    unicode: "Emissões — São Paulo",
  })),
};
const largeBody = JSON.stringify(largeData);

describe("apiHandler JSON compression", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  afterAll(async () => {
    teardownTests();
    if (db.sequelize) await db.sequelize.close();
  });

  it("leaves a small body uncompressed", async () => {
    const res = await call(
      async () => NextResponse.json({ ok: true }),
      request({ "Accept-Encoding": "gzip, deflate, br" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Encoding")).toBeNull();
    expect(await res.json()).toEqual({ ok: true });
  });

  it("gzips a large JSON body to the identical bytes", async () => {
    const res = await call(
      async () => {
        const response = NextResponse.json(largeData, {
          status: 201,
          headers: { "X-Custom": "kept" },
        });
        response.cookies.set("a", "1");
        response.cookies.set("b", "2");
        return response;
      },
      request({ "Accept-Encoding": "gzip, deflate, br, zstd" }),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
    expect(res.headers.get("Vary")).toContain("Accept-Encoding");
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("X-Custom")).toBe("kept");
    expect(res.headers.getSetCookie()).toHaveLength(2);

    const compressed = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get("Content-Length")).toBe(String(compressed.length));
    expect(compressed.length).toBeLessThan(largeBody.length / 4);
    expect(gunzipSync(compressed).toString("utf8")).toBe(largeBody);
  });

  it("sends identity when the client sends no Accept-Encoding", async () => {
    const res = await call(async () => NextResponse.json(largeData), request());
    expect(res.headers.get("Content-Encoding")).toBeNull();
    expect(res.headers.get("Vary")).toBeNull();
    expect(await res.text()).toBe(largeBody);
  });

  it("sends identity when the client refuses gzip", async () => {
    for (const acceptEncoding of ["gzip;q=0, br", "identity", "*;q=0"]) {
      const res = await call(
        async () => NextResponse.json(largeData),
        request({ "Accept-Encoding": acceptEncoding }),
      );
      expect(res.headers.get("Content-Encoding")).toBeNull();
      expect(await res.text()).toBe(largeBody);
    }
  });

  it("accepts gzip through a wildcard", async () => {
    const res = await call(
      async () => NextResponse.json(largeData),
      request({ "Accept-Encoding": "*" }),
    );
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
  });

  it("leaves an event stream untouched and unread", async () => {
    const encoder = new TextEncoder();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(encoder.encode(`data: ${"x".repeat(2048)}\n\n`));
        if (pulled >= 3) controller.close();
      },
    });
    const original = new Response(stream, {
      headers: { "Content-Type": "text/event-stream" },
    });
    const res = await call(
      async () => original,
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res).toBe(original);
    expect(res.bodyUsed).toBe(false);
    expect(res.headers.get("Content-Encoding")).toBeNull();
  });

  it("leaves responses that are already encoded alone", async () => {
    const original = new Response(largeBody, {
      headers: { "Content-Type": "application/json", "Content-Encoding": "br" },
    });
    const res = await call(
      async () => original,
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res).toBe(original);
  });

  it("does not compress HEAD responses", async () => {
    const original = NextResponse.json(largeData);
    const res = await call(
      async () => original,
      request({ "Accept-Encoding": "gzip" }, "HEAD"),
    );
    expect(res).toBe(original);
  });

  it("does not compress non-JSON bodies such as file downloads", async () => {
    const original = new Response(largeBody, {
      headers: { "Content-Type": "text/csv" },
    });
    const res = await call(
      async () => original,
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res).toBe(original);
  });

  it("keeps error responses as they were", async () => {
    const res = await call(
      async () => {
        throw new createHttpError.NotFound("x".repeat(1500));
      },
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Encoding")).toBeNull();
    expect(await res.json()).toEqual({ error: { message: "x".repeat(1500) } });
  });

  it("still forwards OpenAI API errors with their status", async () => {
    const res = await call(
      async () => {
        throw new APIError(429, { message: "Rate limit reached" }, undefined, {
          "x-request-id": "req_1",
        });
      },
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      name: "Error",
      status: 429,
      headers: { "x-request-id": "req_1" },
      message: "429 Rate limit reached",
    });
  });

  it("maps other errors with a status field to a 500", async () => {
    const res = await call(
      async () => {
        throw Object.assign(new Error("boom"), { status: 418, headers: {} });
      },
      request({ "Accept-Encoding": "gzip" }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { message: "Internal server error", error: "boom" },
    });
  });
});

describe("jsonWithEtag", () => {
  it("answers a matching If-None-Match with an empty 304", async () => {
    const first = jsonWithEtag(request(), largeData);
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("private, no-cache");
    const etag = first.headers.get("ETag");
    expect(etag).toMatch(/^W\/".+"$/);
    expect(await first.text()).toBe(largeBody);

    const repeat = jsonWithEtag(request({ "If-None-Match": etag! }), largeData);
    expect(repeat.status).toBe(304);
    expect(repeat.headers.get("ETag")).toBe(etag);
    expect(await repeat.text()).toBe("");

    // The weak/strong prefix is ignored, as the browser may send either.
    const strong = etag!.replace(/^W\//, "");
    const list = `"other", ${strong}`;
    expect(
      jsonWithEtag(request({ "If-None-Match": list }), largeData).status,
    ).toBe(304);
  });

  it("sends the new body when the data changed", async () => {
    const etag = jsonWithEtag(request(), largeData).headers.get("ETag")!;
    const changed = { data: [...largeData.data, { id: "new" }] };
    const res = jsonWithEtag(request({ "If-None-Match": etag }), changed);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(changed);
  });
});

describe("GET /api/v1/modules", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  afterAll(async () => {
    teardownTests();
    if (db.sequelize) await db.sequelize.close();
  });

  it("returns the module list with an ETag and 304 for a repeat", async () => {
    const modules = await db.models.Module.findAll();
    const first = await getModules(request(), {
      params: Promise.resolve({}),
    });
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.data).toHaveLength(modules.length);
    const etag = first.headers.get("ETag");
    expect(etag).toBeTruthy();

    const repeat = await getModules(request({ "If-None-Match": etag! }), {
      params: Promise.resolve({}),
    });
    expect(repeat.status).toBe(304);
  });
});
