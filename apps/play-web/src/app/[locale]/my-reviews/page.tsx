import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { AccountNav, PrivateReviewHistory } from "@/components/account-components";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My reviews", robots: { index: false, follow: false } };

export default async function MyReviewsPage({ params }: { params: Promise<{ locale: string }> }) {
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
        <div className="page-heading"><div className="eyebrow">{locale === "en" ? "Your account" : "你的账户"}</div><h1>{locale === "en" ? "My reviews" : "我的评价"}</h1><p className="section-copy">{locale === "en" ? "See published reviews and pending revisions without exposing them publicly." : "查看已发布评价和审核中的修改版本；这些内容不会公开展示。"}</p></div>
        <PrivateReviewHistory locale={locale} />
      </div>
    </main>
  );
}
