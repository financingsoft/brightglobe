import type { CanonicalPlatformCompatibility } from "./canonical-listing-schema.js";

export type CompatibilityIssue = { code: string; path: string; message: string };

/** Numeric dotted versions only. Platform-specific suffixes are intentionally rejected. */
export function parseNumericOsVersion(value: string): number[] | null {
  const trimmed = value.trim();
  if (!trimmed || !/^\d+(?:\.\d+)*$/.test(trimmed)) return null;
  const parts = trimmed.split(".").map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) return null;
  return parts;
}

export function compareNumericOsVersions(left: string, right: string): number | null {
  const a = parseNumericOsVersion(left);
  const b = parseNumericOsVersion(right);
  if (!a || !b) return null;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

const allowedFamilies: Record<CanonicalPlatformCompatibility["platform"], readonly string[]> = {
  android: ["phone", "tablet", "tv", "wearable", "automotive"],
  ios: ["phone", "tablet"],
  web: ["phone", "tablet", "desktop"],
  windows: ["desktop", "tablet"],
  macos: ["desktop"],
  linux: ["desktop"]
};

export function validatePlatformCompatibility(value: CanonicalPlatformCompatibility): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = [];
  if (!value.deviceFamilies.length) {
    issues.push({ code: "DEVICE_FAMILY_REQUIRED", path: "deviceFamilies", message: "Select at least one device family." });
  }
  const invalidFamilies = value.deviceFamilies.filter((family) => !allowedFamilies[value.platform].includes(family));
  if (invalidFamilies.length) {
    issues.push({ code: "DEVICE_FAMILY_PLATFORM_MISMATCH", path: "deviceFamilies", message: "One or more device families are not supported by this platform." });
  }
  if (value.minimumOsVersion && !parseNumericOsVersion(value.minimumOsVersion)) {
    issues.push({ code: "INVALID_MINIMUM_OS_VERSION", path: "minimumOsVersion", message: "Use a numeric dotted OS version." });
  }
  if (value.maximumOsVersion && !parseNumericOsVersion(value.maximumOsVersion)) {
    issues.push({ code: "INVALID_MAXIMUM_OS_VERSION", path: "maximumOsVersion", message: "Use a numeric dotted OS version." });
  }
  if (value.maximumOsVersion && !value.minimumOsVersion) {
    issues.push({ code: "MAXIMUM_WITHOUT_MINIMUM", path: "maximumOsVersion", message: "A maximum OS version requires a minimum version." });
  }
  if (value.maximumOsVersion && value.minimumOsVersion) {
    const comparison = compareNumericOsVersions(value.minimumOsVersion, value.maximumOsVersion);
    if (comparison === null) {
      issues.push({ code: "UNCOMPARABLE_OS_RANGE", path: "maximumOsVersion", message: "The OS version range could not be compared." });
    } else if (comparison > 0) {
      issues.push({ code: "INVALID_OS_RANGE", path: "maximumOsVersion", message: "Maximum OS version must not be lower than minimum." });
    }
  }
  if (value.availabilityStatus !== "available" && value.regionAllowlist.length) {
    issues.push({ code: "REGIONS_ON_NONAVAILABLE_TARGET", path: "regionAllowlist", message: "Region restrictions are only meaningful for available targets." });
  }
  if (new Set(value.regionAllowlist).size !== value.regionAllowlist.length) {
    issues.push({ code: "DUPLICATE_REGION", path: "regionAllowlist", message: "Regions must not contain duplicates." });
  }
  return issues;
}
