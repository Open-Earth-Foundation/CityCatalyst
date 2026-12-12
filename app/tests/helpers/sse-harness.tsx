import { afterEach, beforeEach, jest } from "@jest/globals";
import { TextDecoder } from "node:util";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSSEStream, type SSEStreamController } from "@/hooks/useSSEStream";

/**
 * Renders useSSEStream(options) in a jsdom root around every test and exposes
 * the latest controller. Restores fetch, TextDecoder and spies afterwards.
 */
export function setupSSEHarness(options: Parameters<typeof useSSEStream>[0]): {
  readonly controller: SSEStreamController;
} {
  const originalFetch = globalThis.fetch;
  const originalDecoder = Object.getOwnPropertyDescriptor(
    globalThis,
    "TextDecoder",
  );
  let controller: SSEStreamController;
  let root: Root;

  function Harness() {
    const stream = useSSEStream(options);
    useEffect(() => {
      controller = stream;
    }, [stream]);
    return null;
  }

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextDecoder", {
      configurable: true,
      value: TextDecoder,
    });
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Harness />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    if (originalDecoder)
      Object.defineProperty(globalThis, "TextDecoder", originalDecoder);
    else Reflect.deleteProperty(globalThis, "TextDecoder");
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    jest.restoreAllMocks();
  });

  return {
    get controller() {
      return controller;
    },
  };
}
