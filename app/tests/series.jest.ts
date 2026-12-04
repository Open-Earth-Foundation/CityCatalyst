import { estimate } from "@/util/series";
import { describe, it, expect } from "@jest/globals";
import { cases } from "./helpers/cases";

describe("Series", () => {
  const series0 = [{ year: 2000, value: 100 }];

  const series = [
    { year: 2000, value: 100 },
    { year: 2010, value: 200 },
    { year: 2020, value: 400 },
  ];

  it("estimates exact, interpolated and extrapolated values within the safe range", () =>
    cases({
      "should return exact value for small series on match": async () => {
        const result = estimate(series0, 2000);
        expect(result).toBe(100);
      },
      "should return null for small series on no match": async () => {
        const result = estimate(series0, 2001);
        expect(result).toBeNull();
      },
      "should return exact value": async () => {
        const result = estimate(series, 2010);
        expect(result).toBe(200);
      },
      "should return interpolated value at low rate": async () => {
        const result = estimate(series, 2005);
        expect(result).toBe(150);
      },
      "should return interpolated value at high rate": async () => {
        const result = estimate(series, 2015);
        expect(result).toBe(300);
      },
      "should return extrapolated value at low rate": async () => {
        const result = estimate(series, 1995);
        expect(result).toBe(50);
      },
      "should return extrapolated value at high rate": async () => {
        const result = estimate(series, 2025);
        expect(result).toBe(500);
      },
      "should return null if below safe extrapolation range": async () => {
        const result = estimate(series, 1979);
        expect(result).toBeNull();
      },
      "should return null if above safe extrapolation range": async () => {
        const result = estimate(series, 2041);
        expect(result).toBeNull();
      },
    }));
});
