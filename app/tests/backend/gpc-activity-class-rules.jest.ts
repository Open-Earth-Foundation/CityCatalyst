import { describe, expect, it } from "@jest/globals";
import { hasLossOrConsumptionLabel } from "@/util/GHGI/activity-class-rules";

describe("hasLossOrConsumptionLabel", () => {
  it("detects loss and consumption labels", () => {
    expect(hasLossOrConsumptionLabel("Electricity T&D Losses")).toBe(true);
    expect(hasLossOrConsumptionLabel("Perdas na rede")).toBe(true);
    expect(hasLossOrConsumptionLabel("Consumo eléctrico")).toBe(true);
    expect(hasLossOrConsumptionLabel("Electricity supplied to grid")).toBe(
      false,
    );
  });
});
