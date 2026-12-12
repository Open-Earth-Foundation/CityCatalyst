import { estimate } from "@/util/series";
import { describe, it, expect } from "@jest/globals";

describe("Series", () => {
  const series0 = [{ year: 2000, value: 100 }];

  const series = [
    { year: 2000, value: 100 },
    { year: 2010, value: 200 },
    { year: 2020, value: 400 },
  ];

  it("should return exact value for small series on match", async () => {
    expect(estimate(series0, 2000)).toBe(100);
  });

  it("should return null for small series on no match", async () => {
    expect(estimate(series0, 2001)).toBeNull();
  });

  it("should return exact value", async () => {
    expect(estimate(series, 2010)).toBe(200);
  });

  it("should return interpolated value at low rate", async () => {
    expect(estimate(series, 2005)).toBe(150);
  });

  it("should return interpolated value at high rate", async () => {
    expect(estimate(series, 2015)).toBe(300);
  });

  it("should return extrapolated value at low rate", async () => {
    expect(estimate(series, 1995)).toBe(50);
  });

  it("should return extrapolated value at high rate", async () => {
    expect(estimate(series, 2025)).toBe(500);
  });

  it("should return null if below safe extrapolation range", async () => {
    expect(estimate(series, 1979)).toBeNull();
  });

  it("should return null if above safe extrapolation range", async () => {
    expect(estimate(series, 2041)).toBeNull();
  });
});
