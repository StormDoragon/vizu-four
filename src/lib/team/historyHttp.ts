import { isPrivateTeam } from "@/lib/deployment";
import { readJsonBody } from "@/lib/http";
import { authenticatedTeamUser, teamOrigin, validTeamWrite } from "./identity";
import { HistoryError, HistoryStore } from "./historyStore";

type HistoryOperation = (store: HistoryStore, email: string, fields: Record<string, unknown>) => unknown;
const response = (value: unknown, status: number) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });

export async function historyRequest(req: Request, operation: HistoryOperation, status = 200) {
  if (!isPrivateTeam()) return response({ error: "Private history is disabled." }, 404);
  const email = authenticatedTeamUser(req);
  if (!email) return response({ error: "Sign in through the team gateway." }, 401);
  const write = req.method !== "GET";
  const origin = teamOrigin();
  if (write && (!origin || !validTeamWrite(req, origin))) {
    return response({ error: "Use the configured team site to change history." }, 403);
  }
  let fields: Record<string, unknown> = {};
  if (write && req.method !== "DELETE") {
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return response({ error: "Send the save request as JSON." }, 415);
    }
    // JSON escaping can expand an otherwise valid 128 KiB source.
    const body = await readJsonBody<unknown>(req, 800 * 1024);
    if (!body || Array.isArray(body) || typeof body !== "object") return response({ error: "Invalid or oversized history request." }, 400);
    fields = body as Record<string, unknown>;
  }
  let store: HistoryStore | undefined;
  try {
    store = HistoryStore.open(process.env.VIZU_HISTORY_DIR ?? "", process.env.VIZU_HISTORY_KEY ?? "");
    const db = store;
    return response(db.transaction(write, () => operation(db, email, fields)), status);
  } catch (err) {
    if (err instanceof HistoryError) return response({ error: err.message }, err.status);
    return response({ error: "Private history is unavailable. Check the database volume and key." }, 503);
  } finally {
    store?.close();
  }
}
