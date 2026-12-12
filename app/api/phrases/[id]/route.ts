import { NextResponse } from "next/server";
import {
  collectExistingPhrases,
  validateCustomPhrase,
} from "@/lib/ai/phrase";
import { firstIssue, requireApiSession } from "@/lib/api-helpers";
import { DAILY_PHRASES } from "@/lib/daily-phrase";
import { listStudents, mutateCustomPhrases } from "@/lib/db/queries";
import { updatePhraseSchema } from "@/lib/schema";

/** 编辑一条自定义话术的正文和主题 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const { id } = await params;

  if (!id?.trim()) {
    return NextResponse.json({ error: "话术 ID 不对" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updatePhraseSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: firstIssue(parsed.error) },
      { status: 400 },
    );
  }

  try {
    const students = await listStudents();
    const studentNames = students.map((student) => student.name);

    const result = await mutateCustomPhrases((current) => {
      const index = current.findIndex((item) => item.id === id);

      if (index === -1) {
        return { error: "这条话术不存在", status: 404 };
      }

      const existing = current[index];
      const content = (
        parsed.data.content ??
        parsed.data.phrase ??
        existing.content
      ).trim();
      const theme = parsed.data.theme ?? existing.theme;

      // 查重时排除自身，否则只改主题也会和自己判重
      const issues = validateCustomPhrase({
        phrase: content,
        existing: collectExistingPhrases(
          Object.values(DAILY_PHRASES).flat(),
          current.filter((_, currentIndex) => currentIndex !== index),
        ),
        studentNames,
      });

      if (issues.length > 0) {
        return { error: issues.join("；") };
      }

      const next = current.map((item, currentIndex) =>
        currentIndex === index ? { ...item, content, theme } : item,
      );

      return { next };
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json({ phrases: result.phrases });
  } catch (error) {
    console.error("[phrases:update]", error);
    return NextResponse.json({ error: "保存失败" }, { status: 500 });
  }
}

/** 删除一条自定义话术；内置话术不在库里，删不了 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const { id } = await params;

  if (!id?.trim()) {
    return NextResponse.json({ error: "话术 ID 不对" }, { status: 400 });
  }

  try {
    // 事务内读取最新数组再过滤，避免并发删除时丢失其他更新
    const result = await mutateCustomPhrases((current) => {
      const next = current.filter((item) => item.id !== id);

      if (next.length === current.length) {
        return { error: "这条话术不存在", status: 404 };
      }

      return { next };
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json({ phrases: result.phrases });
  } catch (error) {
    console.error("[phrases:delete]", error);
    return NextResponse.json({ error: "删除失败" }, { status: 500 });
  }
}
