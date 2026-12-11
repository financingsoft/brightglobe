import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { AccountNav, PrivateNotifications } from "@/components/account-components";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (locale !== "en" && locale !== "zh-CN") return { title: "Notifications", robots: { index: false, follow: false } };
  const t = await getTranslations({ locale, namespace: "notifications" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function NotificationsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== "en" && locale !== "zh-CN") notFound();
  setRequestLocale(locale);
  const t = await getTranslations("notifications");
  return (
    <main className="site-shell">
      <header className="topbar"><div className="container" style={{ display: "flex", alignItems: "center", width: "100%" }}>
        <Link className="brand" href="/"><span className="brand-mark">G</span><span>Globe Play</span></Link>
        <AccountNav locale={locale} />
      </div></header>
      <div className="container account-page">
        <div className="page-heading">
          <div className="eyebrow">{t("eyebrow")}</div>
          <h1>{t("title")}</h1>
          <p className="section-copy">{t("description")}</p>
        </div>
        <PrivateNotifications locale={locale} />
      </div>
    </main>
  );
}
