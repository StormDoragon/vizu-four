import { NewSavedWorkflow } from "@/components/team/WorkflowForm";

export default async function NewWorkflowPage({ searchParams }: {
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const { session } = await searchParams;
  return <NewSavedWorkflow sessionId={typeof session === "string" ? session : undefined} />;
}
