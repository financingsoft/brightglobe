import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { AccountNav, PrivateLibrary } from "@/components/account-components";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My library", robots: { index: false, follow: false } };

export default async function LibraryPage({ params }: { params: Promise<{ locale: string }> }) {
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
        <div className="page-heading"><div className="eyebrow">{locale === "en" ? "Your account" : "你的账户"}</div><h1>{locale === "en" ? "My library" : "我的收藏库"}</h1><p className="section-copy">{locale === "en" ? "Your saved apps and followed publishers, private to your BrightGlobe account." : "仅你本人可见的应用收藏和关注开发者。"}</p></div>
        <PrivateLibrary locale={locale} />
      </div>
    </main>
  );
}
