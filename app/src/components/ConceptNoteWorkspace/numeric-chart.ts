/** Build the same static, sandboxed bar chart for both chat surfaces. */
export function numericChartHtml(chart: unknown): string | undefined {
  if (!chart || typeof chart !== "object") return;
  if (
    !("unit" in chart) ||
    typeof chart.unit !== "string" ||
    !("source" in chart) ||
    typeof chart.source !== "string" ||
    !("values" in chart) ||
    !Array.isArray(chart.values) ||
    !chart.values.length ||
    chart.values.length > 40
  )
    return;
  const values: { label: string; value: number }[] = [];
  for (const point of chart.values) {
    if (
      !point ||
      typeof point.label !== "string" ||
      typeof point.value !== "number" ||
      !Number.isFinite(point.value)
    )
      return;
    values.push({ label: point.label, value: point.value });
  }
  const numbers = values.map(({ value }) => value);
  const min = Math.min(0, ...numbers);
  const max = Math.max(0, ...numbers);
  // Normalize first so even opposite near-maximum finite values have a finite span.
  const extent = Math.max(-min, max) || 1;
  const span = max / extent - min / extent;
  const position = (value: number) =>
    span ? ((value / extent - min / extent) / span) * 100 : 50;
  const zero = position(0);
  const rows = values
    .map(({ label, value }) => {
      const end = position(value);
      return `<div class="row"><div class="caption"><span>${escapeText(label)}</span><strong>${value}</strong></div>
      <div class="track"><span class="bar" style="left:${Math.min(zero, end)}%;width:${Math.abs(end - zero)}%"></span><i class="zero"></i></div></div>`;
    })
    .join("");
  // Values are also printed on the rows. Leave space around the zero tick for
  // a narrow endpoint range or a very asymmetric distribution.
  const ticks = [...new Set([min, 0, max])]
    .filter((value) => value === 0 || Math.abs(position(value) - zero) >= 20)
    .map((value) => {
      const x = position(value);
      const shift = value === 0 ? -50 : x === 0 ? 0 : -100;
      return `<span data-value="${value}" style="left:${x}%;transform:translateX(${shift}%)">${value}</span>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;padding:14px 18px;font:14px/1.45 system-ui,sans-serif;color:#152843}
    .row{margin:10px 0}.caption{display:flex;justify-content:space-between;gap:14px;overflow-wrap:anywhere}
    .track,.axis{position:relative;width:100%}.track{height:16px;background:#edf2f5;border-radius:3px}
    .bar,.zero,.axis span{position:absolute}.bar{height:100%;background:#167777;border-radius:2px}
    .zero{left:var(--zero);top:-2px;bottom:-2px;border-left:1px solid #253b46}
    .axis{height:1.75em;font-size:12px}.source,.unit{color:#405467;margin:0;overflow-wrap:anywhere}
    </style></head><body><p class="unit">${escapeText(chart.unit)}</p><div class="plot" style="--zero:${zero}%">${rows}
    <div class="axis">${ticks}</div></div><p class="source">${escapeText(chart.source)}</p></body></html>`;
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
