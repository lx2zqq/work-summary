"use client";

import { Database } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { todayISO } from "@/lib/date";

type ExportFormat = "json" | "md";

function isWeChatBrowser(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /MicroMessenger/i.test(navigator.userAgent)
  );
}

function triggerHttpDownload(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function parseExportFilename(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;

  const utf8Match = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // 解码失败时继续尝试普通 filename
    }
  }

  const asciiMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return asciiMatch?.[1]?.trim() || fallback;
}

export function DataBackup({ demoMode = false }: { demoMode?: boolean }) {
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  if (demoMode) return null;

  async function handleExport(format: ExportFormat) {
    if (exporting) return;

    const url = `/api/export?format=${format}`;

    if (isWeChatBrowser()) {
      triggerHttpDownload(url);
      toast.info(
        "微信内若未自动保存文件，请点右上角『···』选择在浏览器中打开后导出",
      );
      return;
    }

    setExporting(format);

    try {
      const response = await fetch(url);

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        toast.error(payload.error || "导出失败，请稍后重试");
        return;
      }

      const truncated =
        response.headers.get("X-Export-Truncated") === "true";
      const fallbackFilename = `work-summary-${todayISO()}.${format}`;
      const filename = parseExportFilename(
        response.headers.get("Content-Disposition"),
        fallbackFilename,
      );
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      if (truncated) {
        toast.warning(
          "部分历史记录超出单次导出上限，本次仅导出最近部分数据",
          { duration: 6500 },
        );
      } else {
        toast.success(
          format === "json" ? "已导出 JSON 备份" : "已导出 Markdown 备份",
        );
      }
    } catch {
      triggerHttpDownload(url);
      toast.info("已切换为直接下载");
    } finally {
      setExporting(null);
    }
  }

  return (
    <section className="paper-card p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-mint-soft text-success">
          <Database className="h-4 w-4" />
        </div>
        <h2 className="text-sm font-semibold text-ink">数据备份</h2>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={exporting === "json"}
          disabled={exporting !== null}
          onClick={() => {
            void handleExport("json");
          }}
        >
          导出 JSON
        </Button>
        <Button
          variant="secondary"
          size="sm"
          loading={exporting === "md"}
          disabled={exporting !== null}
          onClick={() => {
            void handleExport("md");
          }}
        >
          导出 Markdown
        </Button>
      </div>
    </section>
  );
}
