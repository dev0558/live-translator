import { getTranslations } from "next-intl/server";
import { ConsentGate } from "@/components/consent-gate";

export default async function HomePage() {
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 px-5 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("name")}</h1>
        <p className="text-lg text-muted">{t("tagline")}</p>
      </header>
      <ConsentGate />
    </main>
  );
}
