import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ConsentGate } from "@/components/consent-gate";
import { Credits } from "@/components/guide/entry-guide";
import { Bub } from "@/components/guide/bub";

/** Notice, consent and access code; every "Launch translator" button leads here. */
export default async function StartPage() {
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-8 px-5 py-8">
      <Link href="/" className="flex items-center gap-3 self-start rounded-xl font-semibold">
        <Bub size={40} />
        {t("name")}
      </Link>
      <ConsentGate />
      <Credits />
    </main>
  );
}
