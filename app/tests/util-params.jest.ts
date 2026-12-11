import { describe, expect, it } from "@jest/globals";
import { getParamValue, getParamValueRequired } from "@/util/params";
import * as helpers from "@/util/helpers";

describe("route param helpers", () => {
  it("returns a string param as is", () => {
    expect(getParamValue("en")).toBe("en");
    expect(getParamValueRequired("en")).toBe("en");
  });

  it("takes the first value of an array param", () => {
    expect(getParamValue(["de", "en"])).toBe("de");
    expect(getParamValueRequired(["de", "en"])).toBe("de");
  });

  it("returns undefined for a missing or empty param", () => {
    expect(getParamValue(undefined)).toBeUndefined();
    expect(getParamValue("")).toBeUndefined();
    expect(getParamValue([])).toBeUndefined();
  });

  it("throws for a missing required param", () => {
    expect(() => getParamValueRequired(undefined)).toThrow(
      "Required parameter is missing or undefined",
    );
    expect(() => getParamValueRequired([])).toThrow();
  });

  // Callers that still import from util/helpers must get the same functions.
  it("is re-exported unchanged from util/helpers", () => {
    expect(helpers.getParamValue).toBe(getParamValue);
    expect(helpers.getParamValueRequired).toBe(getParamValueRequired);
  });
});
