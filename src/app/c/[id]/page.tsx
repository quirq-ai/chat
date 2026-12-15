import { Main } from "@/components/Main";

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Main id={id} />;
}
