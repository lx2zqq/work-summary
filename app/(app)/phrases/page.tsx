import { PhraseManager } from "@/components/phrases/phrase-manager";
import { requireSession } from "@/lib/auth";
import { getSettings } from "@/lib/db/queries";

export const dynamic = "force-dynamic";

export default async function PhrasesPage() {
  // 查询之前先鉴权：layout 和 page 是并行渲染的，不能只依赖 layout
  await requireSession();

  const settings = await getSettings();

  return (
    <PhraseManager
      initialPhrases={settings.customPhrases}
      initialDisabledBuiltinPhrases={settings.disabledBuiltinPhrases}
      backHref="/settings"
    />
  );
}
