import { test, expect } from "@playwright/test";
import { createCityAndInventoryViaApi } from "./helpers";

test("large inventory JSON decodes once through the real Next server", async ({
  page,
}) => {
  const { inventoryId } = await createCityAndInventoryViaApi(page.request);
  const url = `/api/v1/inventory/${inventoryId}/`;
  const identity = await page.request.get(url, {
    headers: { "Accept-Encoding": "identity" },
  });
  expect(identity.ok()).toBeTruthy();
  const expected = await identity.json();
  expect(expected.data.inventoryId).toBe(inventoryId);
  expect(Buffer.byteLength(JSON.stringify(expected))).toBeGreaterThan(1024);

  const compressed = await page.request.get(url, {
    headers: { "Accept-Encoding": "gzip" },
  });
  expect(compressed.ok()).toBeTruthy();
  expect(compressed.headers()["content-encoding"]).toBe("gzip");
  // Playwright decodes the wire encoding. Any leftover gzip bytes mean that
  // a route compressed its body before Next compressed the response again.
  expect(await compressed.json()).toEqual(expected);
});
