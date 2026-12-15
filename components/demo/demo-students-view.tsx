"use client";

import { useDemo } from "@/components/demo/demo-provider";
import { PageHeading } from "@/components/page-heading";
import { StudentManager } from "@/components/students/student-manager";

export function DemoStudentsView() {
  const { today, students, memories, reviews, studentStore, memoryStore } =
    useDemo();

  return (
    <div className="space-y-4">
      <PageHeading title="学生名单" />
      <StudentManager
        initialStudents={students}
        memories={memories}
        reviews={reviews}
        store={studentStore}
        memoryStore={memoryStore}
        today={today}
        demoMode
      />
    </div>
  );
}
