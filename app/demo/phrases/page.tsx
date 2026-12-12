import { redirect } from "next/navigation";
import { DemoPhrasesView } from "@/components/demo/demo-phrases-view";
import { getSession } from "@/lib/auth";

export default async function DemoPhrasesPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string }>;
}) {
  const session = await getSession();
  const { preview } = await searchParams;

  // 已登录用户默认看正式话术库；带 preview=1 时允许查看演示
  if (session && preview !== "1") redirect("/phrases");

  return <DemoPhrasesView />;
}
