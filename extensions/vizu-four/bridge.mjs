import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import yaml from "js-yaml";

// The same YAML loader and step identity rules used by the workflow parser.
// The listener gives the source interval for each mapping, including multiline steps.
export function stepLocations(source) {
  if (source.length > 1_000_000) throw new Error("Workflow exceeds the one-million-character limit.");
  const starts = [];
  const ranges = new WeakMap();
  const document = yaml.load(source, { listener(event, state) {
    if (event === "open") starts.push(state.position);
    else {
      const start = starts.pop();
      if (state.kind === "mapping" && !ranges.has(state.result)) {
        const length = source.slice(start, state.position).trimEnd().length;
        ranges.set(state.result, [start, start + length]);
      }
    }
  } });
  const offsets = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") offsets.push(i + 1);
  function lineAt(offset) {
    let low = 0, high = offsets.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (offsets[middle] <= offset) low = middle;
      else high = middle;
    }
    return low;
  }
  const locations = [];
  for (const [jobId, job] of Object.entries(document?.jobs ?? {})) {
    if (!Array.isArray(job?.steps)) continue;
    job.steps.forEach((step, index) => {
      const span = ranges.get(step);
      if (!span) return;
      locations.push({ jobId, stepKey: typeof step.id === "string" ? step.id : `step-${index}`,
        first: lineAt(span[0]), last: lineAt(Math.max(span[0], span[1] - 1)) });
    });
  }
  return locations;
}

export function selectedSteps(locations, lines) {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  return locations.filter(({ first, last }) => sorted.some((line) => line >= first && line <= last))
    .map(({ jobId, stepKey }) => ({ jobId, stepKey }));
}

export async function openBridge(origin, snapshot, markers) {
  const key = randomBytes(24).toString("hex");
  let stream;
  let timer;
  function dispose() {
    clearTimeout(timer);
    stream?.end();
    server.close();
    server.closeAllConnections();
  }
  function idle() {
    clearTimeout(timer);
    timer = setTimeout(dispose, 15 * 60_000);
    timer.unref();
  }
  function publish() {
    stream?.write(`data: ${JSON.stringify(markers())}\n\n`);
  }
  const server = createServer((req, res) => {
    const path = req.url;
    if (req.headers.origin !== origin || req.method !== "GET" ||
        (path !== `/${key}/workflow` && path !== `/${key}/breakpoints`)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (path.endsWith("/workflow")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ...snapshot, ...markers() }));
      return;
    }
    clearTimeout(timer);
    stream?.end();
    stream = res;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    publish();
    res.on("close", () => {
      if (stream === res) { stream = undefined; idle(); }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  idle();
  return { url: `${origin}/editor#${server.address().port}.${key}`, publish, dispose };
}
