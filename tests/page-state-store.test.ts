import { beforeEach, describe, expect, it } from "vitest";
import {
  getPageScrollY,
  getPageState,
  resetPageStateStore,
  setPageScrollY,
  setPageState,
} from "@/lib/page-state-store";

beforeEach(() => {
  resetPageStateStore();
});

describe("page state store", () => {
  it("读写页面 UI 状态与滚动位置", () => {
    setPageState("memories", { query: "林小满", showArchived: true });
    setPageScrollY("memories", 320);

    expect(getPageState("memories")).toEqual({
      query: "林小满",
      showArchived: true,
    });
    expect(getPageScrollY("memories")).toBe(320);
  });

  it("不同页面 key 的状态与滚动位置互不影响", () => {
    setPageState("memories", { query: "正式记忆" });
    setPageState("demo:memories", { query: "演示记忆" });
    setPageScrollY("memories", 100);
    setPageScrollY("history", 200);

    expect(getPageState("memories")).toEqual({ query: "正式记忆" });
    expect(getPageState<{ query: string }>("demo:memories")).toEqual({
      query: "演示记忆",
    });
    expect(getPageScrollY("memories")).toBe(100);
    expect(getPageScrollY("history")).toBe(200);
    expect(getPageState("students")).toBeNull();
    expect(getPageScrollY("students")).toBe(0);
  });

  it("工作台展开状态按 live 与 demo 的 key 隔离", () => {
    setPageState("workspace", {
      archiveBannerExpanded: true,
      followUpCollapsed: false,
      followUpExpanded: true,
    });
    setPageState("demo:workspace", {
      archiveBannerExpanded: false,
      followUpCollapsed: true,
      followUpExpanded: false,
    });

    expect(getPageState("workspace")).toEqual({
      archiveBannerExpanded: true,
      followUpCollapsed: false,
      followUpExpanded: true,
    });
    expect(getPageState("demo:workspace")).toEqual({
      archiveBannerExpanded: false,
      followUpCollapsed: true,
      followUpExpanded: false,
    });
  });

  it("resetPageStateStore 清空所有页面状态", () => {
    setPageState("history", { query: "复盘" });
    setPageScrollY("history", 480);
    setPageState("demo:weekly", { weekStart: "2026-12-07" });
    setPageState("workspace", {
      archiveBannerExpanded: true,
      followUpCollapsed: true,
      followUpExpanded: true,
    });
    setPageScrollY("workspace", 260);
    setPageState("demo:workspace", {
      archiveBannerExpanded: false,
      followUpCollapsed: false,
      followUpExpanded: true,
    });
    setPageScrollY("demo:workspace", 120);

    resetPageStateStore();

    expect(getPageState("history")).toBeNull();
    expect(getPageScrollY("history")).toBe(0);
    expect(getPageState("demo:weekly")).toBeNull();
    expect(getPageState("workspace")).toBeNull();
    expect(getPageScrollY("workspace")).toBe(0);
    expect(getPageState("demo:workspace")).toBeNull();
    expect(getPageScrollY("demo:workspace")).toBe(0);
  });

  it("非法滚动位置不会覆盖已有值", () => {
    setPageScrollY("students", 120);

    setPageScrollY("students", Number.NaN);
    setPageScrollY("students", Number.POSITIVE_INFINITY);
    setPageScrollY("students", -10);

    expect(getPageScrollY("students")).toBe(120);
  });
});
