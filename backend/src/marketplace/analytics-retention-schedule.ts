export function shouldRunMarketplaceAnalyticsRetention(input: {
  enabled: boolean;
  scheduledTime: number;
}) {
  if (!input.enabled || !Number.isFinite(input.scheduledTime) || input.scheduledTime <= 0) return false;
  const scheduledAt = new Date(input.scheduledTime);
  return scheduledAt.getUTCHours() === 3 && scheduledAt.getUTCMinutes() === 0;
}
