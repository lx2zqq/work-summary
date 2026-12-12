import { PageHeading } from "@/components/page-heading";
import { MemoryManager } from "@/components/memories/memory-manager";
import { requireSession } from "@/lib/auth";
import {
  getSettings,
  listMemories,
  listStudents,
  syncMemoryLifecycleIfStale,
} from "@/lib/db/queries";

export const dynamic = "force-dynamic";

export default async function MemoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string | string[] }>;
}) {
  // 查询之前先鉴权：layout 和 page 是并行渲染的，不能只依赖 layout
  await requireSession();

  const { student } = await searchParams;
  const initialStudentId =
    typeof student === "string" ? student : undefined;

  // 生命周期推进按 TTL 节流，避免每次切页都串行写库
  await syncMemoryLifecycleIfStale();
  const [memories, students, settings] = await Promise.all([
    listMemories(),
    listStudents(),
    getSettings(),
  ]);

  return (
    <div className="space-y-4">
      <PageHeading title="长期记忆" />
      <MemoryManager
        key={initialStudentId ?? "all"}
        initialMemories={memories}
        students={students}
        memoryEnabled={settings.enableMemory}
        initialStudentId={initialStudentId}
      />
    </div>
  );
}
