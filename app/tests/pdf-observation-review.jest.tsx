/** @jest-environment jsdom */
import { expect, it, jest } from "@jest/globals";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act } from "react";
import { createRoot } from "react-dom/client";

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({
    t: (key: string, args?: { reason?: string }) => args?.reason ?? key,
  }),
}));
const { PdfObservationReview } =
  await import("@/components/shared/pdf-observation-review");

it("leaves confirmation and source navigation under the caller's control", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.structuredClone = (value) =>
    value === undefined ? value : JSON.parse(JSON.stringify(value));
  const container = document.createElement("div");
  const root = createRoot(container);
  const open = jest.fn(),
    change = jest.fn();
  const render = (confirmed: boolean) =>
    act(async () =>
      root.render(
        <ChakraProvider value={defaultSystem}>
          <PdfObservationReview
            lng="en"
            observation={{
              page: 25,
              label: "Residential",
              printedValue: "332,016",
              unit: "t",
              uncertainty: "GPC conflict",
            }}
            onOpenPage={open}
            confirmed={confirmed}
            onConfirmedChange={change}
          >
            {"I.1.1"}
          </PdfObservationReview>
        </ChakraProvider>,
      ),
    );
  try {
    await render(false);
    expect(container.textContent).toContain("GPC conflict");
    expect(change).not.toHaveBeenCalled();
    const buttons = () => container.querySelectorAll("button");
    await act(async () => buttons()[0].click());
    expect(open).toHaveBeenCalledWith(25);
    await act(async () => buttons()[1].click());
    expect(change).toHaveBeenCalledWith(true);
    await render(true);
    expect(buttons()[1].textContent).toBe("undo-confirmation");
    await act(async () => buttons()[1].click());
    expect(change).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => root.unmount());
  }
});
