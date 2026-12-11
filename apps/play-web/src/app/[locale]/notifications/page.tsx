import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { AccountNav, PrivateNotifications } from "@/components/account-components";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notifications", robots: { index: false, follow: false } };

export default async function NotificationsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== "en" && locale !== "zh-CN") notFound();
  setRequestLocale(locale);
  return (
    <main className="site-shell">
      <header className="topbar"><div className="container" style={{ display: "flex", alignItems: "center", width: "100%" }}>
        <Link className="brand" href="/"><span className="brand-mark">G</span><span>Globe Play</span></Link>
        <AccountNav locale={locale} />
      </div></header>
      <div className="container account-page">
        <div className="page-heading">
          <div className="eyebrow">{locale === "en" ? "Your account" : "你的账户"}</div>
          <h1>{locale === "en" ? "Notifications" : "通知"}</h1>
          <p className="section-copy">{locale === "en"
            ? "Private account, review and app updates for your BrightGlobe account."
            : "查看 BrightGlobe 账户的私人账户、安全、评价和应用更新通知。"}</p>
        </div>
        <PrivateNotifications locale={locale} />
      </div>
    </main>
  );
}
