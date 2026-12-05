import Image from "next/image";

export function SiteFooter() {
  return (
    <footer className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 text-center text-[11px] leading-relaxed text-ink-soft/80 sm:px-6 md:pb-8">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <a
          href="https://beian.miit.gov.cn/"
          target="_blank"
          rel="noreferrer"
          className="transition-colors hover:text-ink"
        >
          浙ICP备2026104500号
        </a>
        <a
          href="https://beian.mps.gov.cn/#/query/webSearch?code=33019202003414"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 transition-colors hover:text-ink"
        >
          <Image
            src="/beian-police.png"
            alt=""
            width={18}
            height={20}
            className="h-[18px] w-auto"
          />
          浙公网安备33019202003414号
        </a>
      </div>
    </footer>
  );
}
