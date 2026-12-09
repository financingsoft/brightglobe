import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { LoginForm, AccountNav } from "@/components/account-components";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default async function LoginPage({ params }: { params: Promise<{ locale: string }> }) {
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
        <section className="detail-panel account-auth-card">
          <h1>{locale === "en" ? "Sign in to Globe Play" : "登录 Globe Play"}</h1>
          <p className="muted-copy">{locale === "en" ? "Use your existing BrightGlobe account to save apps and manage your reviews." : "使用现有 BrightGlobe 账户收藏应用并管理评价。"}</p>
          <LoginForm locale={locale} />
        </section>
      </div>
    </main>
  );
}
