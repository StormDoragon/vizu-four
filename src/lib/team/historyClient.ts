import { request } from "../apiClient";
import type { HistoryDetails, HistorySummary } from "./historyTypes";

const base = "/api/history";
const itemUrl = (id: string) => base + "/" + encodeURIComponent(id);

export function listHistory() {
  return request<{ user: string; items: HistorySummary[] }>(base, { cache: "no-store" });
}
export function readHistory(id: string) {
  return request<HistoryDetails>(itemUrl(id), { cache: "no-store" });
}
export function saveHistory(title: string, workflowYaml: string, breakpoints: string[]) {
  return request<{ item: HistorySummary }>(base, {
    method: "POST", body: JSON.stringify({ title, workflowYaml, breakpoints }),
  });
}
export function updateHistory(id: string, version: number, title: string, workflowYaml: string, breakpoints: string[]) {
  return request<{ item: HistorySummary }>(itemUrl(id), {
    method: "PATCH", body: JSON.stringify({ title, workflowYaml, version, breakpoints }),
  });
}
export function setMember(id: string, email: string, role: "editor" | "viewer" | null) {
  return request<{ ok: boolean }>(itemUrl(id) + "/members", {
    method: "PUT", body: JSON.stringify({ email, role }),
  });
}
export function deleteHistory(id: string) {
  return request<{ ok: boolean }>(itemUrl(id), { method: "DELETE" });
}

// Private source survives navigation in this tab and is discarded on reload.
const privateSources = new Map<string, string>();
export function rememberTeamSource(id: string, yaml: string) {
  privateSources.delete(id);
  privateSources.set(id, yaml);
  if (privateSources.size > 5) privateSources.delete(privateSources.keys().next().value!);
}
export function teamSource(id: string) {
  return privateSources.get(id);
}
