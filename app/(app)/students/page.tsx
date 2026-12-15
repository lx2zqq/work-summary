import { PageHeading } from "@/components/page-heading";
import { StudentManager } from "@/components/students/student-manager";
import { requireSession } from "@/lib/auth";
import { todayISO } from "@/lib/date";
import { getStudentCardStats, listStudents } from "@/lib/db/queries";

export const dynamic = "force-dynamic";

export default async function StudentsPage() {
  // 查询之前先鉴权：layout 和 page 是并行渲染的，不能只依赖 layout
  await requireSession();

  // 先拿学生名单再算统计，首屏只传卡片需要的数量和日期
  const students = await listStudents();
  const stats = await getStudentCardStats(students);

  return (
    <div className="space-y-4">
      <PageHeading title="学生名单" />
      <StudentManager
        initialStudents={students}
        initialStats={stats}
        today={todayISO()}
      />
    </div>
  );
}
