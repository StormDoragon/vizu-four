import { setBreakpoint } from "./apiClient";

export function editorEndpoint(fragment: string): string | null {
  const match = /^#([1-9][0-9]{0,4})\.([0-9a-f]{48})$/.exec(fragment);
  return match && Number(match[1]) <= 65535 ? `http://127.0.0.1:${match[1]}/${match[2]}` : null;
}

export type Marker = { jobId: string; stepKey: string };
export type EditorConnection = { endpoint: string; initial: Marker[]; source: string };

export function validMarker(value: unknown): value is Marker {
  if (!value || typeof value !== "object") return false;
  const mark = value as Partial<Marker>;
  return typeof mark.jobId === "string" && typeof mark.stepKey === "string";
}

export async function mirrorMarkers(
  id: string, applied: Map<string, Marker>, requested: Marker[], update: (value: string[]) => void,
) {
  const next = new Map(requested.map((marker) => [JSON.stringify([marker.jobId, marker.stepKey]), marker]));
  for (const [key, mark] of applied) {
    if (next.has(key)) continue;
    const { session } = await setBreakpoint(id, mark.jobId, mark.stepKey, false);
    applied.delete(key);
    update(session.breakpoints);
  }
  for (const [key, mark] of next) {
    if (applied.has(key)) continue;
    const { session } = await setBreakpoint(id, mark.jobId, mark.stepKey, true);
    applied.set(key, mark);
    update(session.breakpoints);
  }
}

export function watchEditor(
  id: string, connection: EditorConnection, update: (value: string[]) => void, notice: (message: string) => void,
) {
  const stream = new EventSource(`${connection.endpoint}/breakpoints`);
  const applied = new Map(connection.initial.map((mark) => [JSON.stringify([mark.jobId, mark.stepKey]), mark]));
  let active = true;
  let pending = Promise.resolve();
  stream.onmessage = (event) => {
    pending = pending.then(async () => {
      if (!active) return;
      const data = JSON.parse(event.data);
      if (data.changed) {
        stream.close();
        notice("The editor file changed. Launch it again to debug the new version.");
        return;
      }
      if (!Array.isArray(data.breakpoints) || !data.breakpoints.every(validMarker)) {
        throw new Error("Invalid editor breakpoint update.");
      }
      await mirrorMarkers(id, applied, data.breakpoints, (values) => { if (active) update(values); });
    }).catch((err: Error) => { if (active) notice(err.message); });
  };
  stream.onerror = () => {
    if (active) notice("Editor connection interrupted. You can keep using the debugger or relaunch from the editor.");
  };
  return () => { active = false; stream.close(); };
}
