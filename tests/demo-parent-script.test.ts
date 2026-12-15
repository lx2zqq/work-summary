import { describe, expect, it } from "vitest";
import { buildDemoParentScript } from "@/lib/demo-parent-script";

const BASE = {
  studentName: "林小满",
  grade: "高一",
  subjects: "数学",
  scenario: "feedback" as const,
  tone: "warm" as const,
  extraNote: "这周自习很认真",
};

describe("buildDemoParentScript", () => {
  it("按学生、科目、补充要点生成自然话术", () => {
    const script = buildDemoParentScript(BASE);

    expect(script).toContain("林小满");
    expect(script).toContain("数学");
    expect(script).toContain("这周自习很认真");
    expect(script).not.toContain("[家长姓氏]");
  });

  it("换一版返回不同措辞", () => {
    for (const scenario of ["feedback", "renewal", "referral"] as const) {
      for (const tone of ["warm", "concise"] as const) {
        const first = buildDemoParentScript({ ...BASE, scenario, tone }, 0);
        const second = buildDemoParentScript({ ...BASE, scenario, tone }, 1);
        expect(first).not.toBe(second);
      }
    }
  });

  it("没有补充要点时仍可生成", () => {
    const script = buildDemoParentScript({ ...BASE, extraNote: "" });
    expect(script).toContain("林小满");
    expect(script).not.toContain("另外");
  });

  it("转介绍场景语气轻松并提到推荐", () => {
    const script = buildDemoParentScript({
      ...BASE,
      scenario: "referral",
      tone: "concise",
    });
    expect(script).toContain("推荐");
  });
});
