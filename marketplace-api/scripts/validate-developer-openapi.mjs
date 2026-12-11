import { readFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(new URL("../developer-openapi.json", import.meta.url), "utf8"));
const failures = [];
const expected = [
  ["/api/v1/play/developers", "get", "200"],
  ["/api/v1/play/developers/{developerId}", "get", "200"],
  ["/api/v1/play/developers", "post", "201"],
  ["/api/v1/play/developers/{developerId}/invitations", "post", "201"],
  ["/api/v1/play/developers/{developerId}/owner-transfer", "post", "201"],
  ["/api/v1/play/invitations/accept", "post", "200"],
  ["/api/v1/play/developers/{developerId}/invitations/{invitationId}", "delete", "200"],
  ["/api/v1/play/developers/{developerId}/categories", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps", "post", "201"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/localizations/{locale}", "patch", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/submissions", "post", "202"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads", "post", "201"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads/{uploadId}", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads/{uploadId}/parts/{partNumber}", "put", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads/{uploadId}/complete", "post", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/listing-media-uploads/{uploadId}/abort", "post", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/revisions/{revisionId}/media", "get", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/revisions/{revisionId}/media", "post", "201"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/revisions/{revisionId}/media/order", "patch", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/revisions/{revisionId}/media/{mediaId}", "patch", "200"],
  ["/api/v1/play/developers/{developerId}/apps/{appId}/revisions/{revisionId}/media/{mediaId}", "delete", "200"],
  ["/api/v1/play/me/notifications", "get", "200"],
  ["/api/v1/play/me/notifications/{notificationId}/read", "post", "200"],
  ["/api/v1/play/me/notification-preferences", "get", "200"],
  ["/api/v1/play/me/notification-preferences", "patch", "200"]
];
if (spec.openapi !== "3.1.0") failures.push("Private developer OpenAPI version must be 3.1.0.");
const appCreate = spec.paths["/api/v1/play/developers/{developerId}/apps"]?.post?.requestBody?.content?.["application/json"]?.schema;
if (!appCreate?.properties?.platformTargets) failures.push("App creation must document optional platformTargets.");
if (!appCreate?.properties?.localizations?.items?.properties?.privacyDisclosure || !appCreate?.properties?.localizations?.items?.properties?.rightsConfirmed || !appCreate?.properties?.localizations?.items?.properties?.contentRating) failures.push("Localized app creation must document privacy, rights and content-rating declarations.");
const appUpdate = spec.paths["/api/v1/play/developers/{developerId}/apps/{appId}/localizations/{locale}"]?.patch?.requestBody?.content?.["application/json"]?.schema;
if (!appUpdate?.properties?.platformTargets || !appUpdate?.properties?.privacyDisclosure || !appUpdate?.properties?.rightsConfirmed) failures.push("Localized app updates must document platform compatibility and required declarations.");

for (const [path, method, successStatus] of expected) {
  const operation = spec.paths?.[path]?.[method];
  if (!operation) {
    failures.push("Missing private developer operation " + method.toUpperCase() + " " + path + ".");
    continue;
  }
  if (!operation.operationId) failures.push("Missing operationId for " + method.toUpperCase() + " " + path + ".");
  if (!operation.responses?.[successStatus]) failures.push("Missing success response " + successStatus + " for " + method.toUpperCase() + " " + path + ".");
  if (!operation.responses?.["401"] && path !== "/api/v1/play/invitations/accept") failures.push("Missing 401 response for " + method.toUpperCase() + " " + path + ".");
  const response = operation.responses?.[successStatus];
  const cacheHeader = response?.headers?.["Cache-Control"]?.schema?.example ?? "";
  if (!String(cacheHeader).includes("private, no-store")) failures.push("Success response must document private no-store for " + method.toUpperCase() + " " + path + ".");
}
if (failures.length) {
  console.error("Private developer OpenAPI validation FAILED:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("Globe Play private developer OpenAPI contract validation passed.");
