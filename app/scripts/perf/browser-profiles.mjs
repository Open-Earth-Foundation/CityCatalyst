export const desktopViewport = { width: 1440, height: 900 };

export const NETWORK = {
  local: null,
  broadband: {
    offline: false,
    latency: 40,
    downloadThroughput: 10_000_000 / 8,
    uploadThroughput: 10_000_000 / 8,
  },
};

export function screenOptions(mobile) {
  return {
    viewport: mobile ? { width: 390, height: 844 } : desktopViewport,
    deviceScaleFactor: mobile ? 3 : 1,
  };
}

export async function throttleMobile(cdp) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: 1_600_000 / 8,
    uploadThroughput: 750_000 / 8,
  });
}
