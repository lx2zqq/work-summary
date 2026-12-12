"use client";

import { useMemo } from "react";
import { useDemo } from "@/components/demo/demo-provider";
import { PhraseManager } from "@/components/phrases/phrase-manager";

export function DemoPhrasesView() {
  const { settings, phraseStore, updateSettings } = useDemo();

  const store = useMemo(
    () => ({
      updatePhrase: phraseStore.update,
      removePhrase: phraseStore.remove,
      updateSettings,
    }),
    [phraseStore, updateSettings],
  );

  return (
    <PhraseManager
      initialPhrases={settings.customPhrases}
      initialDisabledBuiltinPhrases={settings.disabledBuiltinPhrases}
      backHref="/demo/settings"
      demoMode
      store={store}
    />
  );
}
