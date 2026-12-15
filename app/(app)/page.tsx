import { Workspace } from "@/components/workspace/workspace";
import { requireSession } from "@/lib/auth";
import { isValidISODate, todayISO } from "@/lib/date";
import {
  getReviewRowByDate,
  getSettings,
  listPendingArchiveMemories,
  listStudents,
  listUpcomingFollowUpMemories,
  mapReviewRow,
  syncMemoryLifecycleIfStale,
} from "@/lib/db/queries";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  // 查询之前先鉴权：layout 和 page 是并行渲染的，不能只依赖 layout
  await requireSession();

  const { date } = await searchParams;
  const reviewDate =
    date && isValidISODate(date) ? date : todayISO();

  // 生命周期推进不阻塞首屏，失败只记日志
  void syncMemoryLifecycleIfStale().catch((error) => {
    console.error("[memories:lifecycle]", error);
  });

  // 设置与首屏数据并发查询，拿到设置后再映射复盘正文
  const [settings, reviewRow, students, followUpMemories, pendingMemories] =
    await Promise.all([
      getSettings(),
      getReviewRowByDate(reviewDate),
      listStudents(),
      listUpcomingFollowUpMemories(20),
      listPendingArchiveMemories(),
    ]);

  const review = mapReviewRow(reviewRow, settings);
  const memoryEnabled = settings.enableMemory;

  return (
    <Workspace
      initialDate={reviewDate}
      initialReview={review}
      initialStudents={students}
      initialSettings={settings}
      initialFollowUpMemories={memoryEnabled ? followUpMemories : []}
      initialPendingMemories={memoryEnabled ? pendingMemories : []}
    />
  );
}
