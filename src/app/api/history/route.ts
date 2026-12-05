import { historyRequest } from "@/lib/team/historyHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return historyRequest(req, (store, user) => ({ user, items: store.list(user) }));
}

export function POST(req: Request) {
  return historyRequest(req, (store, user, fields) => ({ item: store.create(user, fields) }), 201);
}
