export type HistoryRole = "owner" | "editor" | "viewer";

export interface HistorySummary {
  id: string;
  title: string;
  owner: string;
  role: HistoryRole;
  createdAt: string;
  updatedAt: string;
  jobCount: number;
  version: number;
}

export interface HistoryDetails {
  item: HistorySummary;
  workflowYaml: string;
  breakpoints: string[];
  members?: { email: string; role: "viewer" | "editor" }[];
  audit?: { actor: string; action: string; subject: string | null; at: string }[];
}
