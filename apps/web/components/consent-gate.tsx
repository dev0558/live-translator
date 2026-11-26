"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import { api, ApiError, type ServiceInfo } from "@/lib/api";
import { clearConsent, hasConsentFor, saveConsent } from "@/lib/storage/prefs";

const KNOWN_ERRORS = new Set(["invalid-code", "rate-limited", "network", "no-grant"]);

/**
 * Notice and consent screen. Lists the services that will receive audio (from the server's own
 * configuration, so it cannot drift from reality), requires an explicit acknowledgement, and
 * exchanges the shared access code for an HttpOnly grant cookie.
 */
export function ConsentGate() {
  const t = useTranslations("consent");
  const te = useTranslations("errors");
  const router = useRouter();

  const [info, setInfo] = useState<ServiceInfo | null>(null);
  const [granted, setGranted] = useState<boolean | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.info(), api.accessStatus()])
      .then(([i, a]) => {
        if (cancelled) return;
        setInfo(i);
        setGranted(a.granted);
        setAgreed(hasConsentFor(i.providers.map((p) => p.id)));
      })
      .catch(() => !cancelled && setError("network"));
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!info || !agreed) return;
    setBusy(true);
    setError(null);
    try {
      if (!granted) await api.redeemCode(code);
      saveConsent(info.providers.map((p) => p.id));
      router.push("/live");
    } catch (err) {
      const c = err instanceof ApiError ? err.code : "unknown";
      setError(KNOWN_ERRORS.has(c) ? c : "unknown");
      setBusy(false);
    }
  };

  const forget = async () => {
    clearConsent();
    await api.forget().catch(() => undefined);
    setGranted(false);
    setAgreed(false);
  };

  if (!info || granted === null) {
    return (
      <p className="text-muted" aria-live="polite">
        {error ? te(error) : t("loading")}
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <h1 className="text-3xl leading-tight font-semibold">{t("title")}</h1>
      <div className="flex flex-col gap-3 text-base leading-relaxed">
        <p>{t("howItWorks")}</p>
        <p>{t("noStorage")}</p>
      </div>

      <section data-guide="providers" className="rounded-2xl border border-border bg-surface p-4">
        <h3 className="mb-3 font-semibold">{t("providersHeading")}</h3>
        <ul className="flex flex-col gap-3">
          {info.providers.map((p) => (
            <li key={p.id} className="flex flex-col gap-1">
              <span className="font-medium">{p.name}</span>
              <span className="text-sm text-muted">{p.thirdParty ? t("thirdParty") : t("local")}</span>
              {p.privacyUrl && (
                <a href={p.privacyUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-accent underline">
                  {t("privacyLink")}
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>

      <p className="text-sm text-muted">{t("otherPeople")}</p>

      <div data-guide="access" className="flex flex-col gap-6">
        <label className="flex min-h-11 items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 size-6 shrink-0 accent-accent"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            required
          />
          <span>{t("agree")}</span>
        </label>

        {!granted && (
          <label className="flex flex-col gap-2">
            <span className="font-medium">{t("accessCode")}</span>
            <input
              type="password"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={256}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="min-h-12 rounded-xl border border-border bg-bg px-4 text-lg"
            />
            <span className="text-sm text-muted">{t("accessCodeHint")}</span>
          </label>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 px-4 py-3 text-danger">
          {te(error)}
        </p>
      )}

      <button
        type="submit"
        data-guide="launch"
        disabled={!agreed || busy || (!granted && code.length === 0)}
        className="min-h-14 rounded-2xl bg-fg px-6 text-lg font-semibold text-bg disabled:opacity-40"
      >
        {busy ? t("working") : t("continue")}
      </button>

      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <Link href="/audio-check" className="text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
          {t("audioCheck")}
        </Link>
        {granted && (
          <button type="button" onClick={forget} className="text-muted underline underline-offset-4">
            {t("forget")}
          </button>
        )}
      </div>
    </form>
  );
}
