import assert from "node:assert/strict";
import test from "node:test";
import { compareNumericOsVersions, parseNumericOsVersion, validatePlatformCompatibility } from "./platform-compatibility-validation.js";

const base = {
  platform: "android" as const,
  architecture: "arm64" as const,
  minimumOsVersion: "10.0",
  deviceFamilies: ["phone"] as ("phone"|"tablet"|"desktop"|"tv"|"wearable"|"automotive")[],
  availabilityStatus: "available" as const,
  regionAllowlist: [] as string[]
};

test("numeric dotted version comparison treats omitted trailing segments as zero", () => {
  assert.equal(compareNumericOsVersions("10.0", "10"), 0);
  assert.equal(compareNumericOsVersions("10.2", "10.10"), -1);
  assert.equal(compareNumericOsVersions("11", "10.9"), 1);
});

test("version parser rejects suffixes and malformed inputs", () => {
  assert.deepEqual(parseNumericOsVersion("10.2.1"), [10,2,1]);
  assert.equal(parseNumericOsVersion("10-beta"), null);
  assert.equal(parseNumericOsVersion(""), null);
});

test("compatibility rejects max without min and invalid range", () => {
  assert.ok(validatePlatformCompatibility({ ...base, minimumOsVersion: null, maximumOsVersion: "12" }).some(x => x.code === "MAXIMUM_WITHOUT_MINIMUM"));
  assert.ok(validatePlatformCompatibility({ ...base, minimumOsVersion: "14", maximumOsVersion: "12" }).some(x => x.code === "INVALID_OS_RANGE"));
});

test("compatibility rejects platform family mismatch and duplicate regions", () => {
  assert.ok(validatePlatformCompatibility({ ...base, deviceFamilies: ["desktop"], regionAllowlist: ["US", "US"] }).some(x => x.code === "DEVICE_FAMILY_PLATFORM_MISMATCH"));
  assert.ok(validatePlatformCompatibility({ ...base, regionAllowlist: ["US", "US"] }).some(x => x.code === "DUPLICATE_REGION"));
});

test("compatibility rejects non-available targets with regions and accepts basic valid target", () => {
  assert.equal(validatePlatformCompatibility(base).length, 0);
  assert.ok(validatePlatformCompatibility({ ...base, availabilityStatus: "planned", regionAllowlist: ["US"] }).some(x => x.code === "REGIONS_ON_NONAVAILABLE_TARGET"));
});
