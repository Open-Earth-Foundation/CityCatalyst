// Climate Advisor includes id fields on text messages and can send multiline data.
export function parseChatEvents(raw) {
  return raw.split(/\r\n\r\n|\n\n|\r\r/).flatMap((frame) => {
    let type = "message";
    const data = [];
    for (const line of frame.split(/\r\n|\n|\r/)) {
      const separator = line.indexOf(":");
      if (separator <= 0) continue;
      const field = line.slice(0, separator);
      const value = line.slice(separator + 1).replace(/^ /, "");
      if (field === "event") type = value;
      if (field === "data") data.push(value);
    }
    return data.length ? [{ type, data: JSON.parse(data.join("\n")) }] : [];
  });
}

export async function withTimeout(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// A waiter may outlive a synchronous launch/click failure. Its eventual rejection
// must still be handled when the browser is closed during cleanup.
export function handled(promise) {
  promise.catch(() => {});
  return promise;
}
