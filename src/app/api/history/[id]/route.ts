import { historyRequest } from "@/lib/team/historyHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  return historyRequest(req, (store, user) => store.details(user, id));
}

export async function PATCH(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  return historyRequest(req, (store, user, fields) => ({ item: store.update(user, id, fields) }));
}

export async function DELETE(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  return historyRequest(req, (store, user) => {
    store.remove(user, id);
    return { ok: true };
  });
}
