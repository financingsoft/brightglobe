import { AnalyticsWorkspace } from "@/components/portal";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Developer analytics",
  robots: { index: false, follow: false }
};

export default async function DeveloperAnalyticsPage({
  params
}: {
  params: Promise<{ developerId: string }>;
}) {
  const { developerId } = await params;
  return <AnalyticsWorkspace key={developerId} developerId={developerId} />;
}
