import { historyRequest } from "@/lib/team/historyHttp";

export const runtime = "nodejs";

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return historyRequest(req, (store, user, fields) => {
    store.member(user, id, fields);
    return { ok: true };
  });
}
