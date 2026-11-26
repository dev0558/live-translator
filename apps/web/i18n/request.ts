import { getRequestConfig } from "next-intl/server";

// UI language. This is independent of the caption target language the user picks.
// Only English UI strings exist for now; add messages/<locale>.json and negotiate here later.
export const UI_LOCALES = ["en"] as const;
export const DEFAULT_UI_LOCALE = "en";

export default getRequestConfig(async () => {
  const locale = DEFAULT_UI_LOCALE;
  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
