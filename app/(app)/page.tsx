import { Workspace } from "@/components/workspace/workspace";
import { requireSession } from "@/lib/auth";
import { isValidISODate, todayISO } from "@/lib/date";
import {
  getReviewByDate,
  getSettings,
  listStudents,
  listUpcomingFollowUpMemories,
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

  const settings = await getSettings();
  const [review, students, followUpMemories] = await Promise.all([
    getReviewByDate(reviewDate, settings),
    listStudents(),
    settings.enableMemory
      ? listUpcomingFollowUpMemories(6)
      : Promise.resolve([]),
  ]);

  return (
    <Workspace
      initialDate={reviewDate}
      initialReview={review}
      initialStudents={students}
      initialSettings={settings}
      initialFollowUpMemories={followUpMemories}
    />
  );
}
