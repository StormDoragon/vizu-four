import { HistoryDetail } from "@/components/team/HistoryDetail";

export default async function SavedWorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HistoryDetail key={id} id={id} />;
}
