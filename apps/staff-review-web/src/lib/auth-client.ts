import { createAuthClient } from "better-auth/react";

const authUrl = process.env.NEXT_PUBLIC_AUTH_URL ?? "https://api.globeapps.com/staging/api/auth";

export const authClient = createAuthClient({
  baseURL: authUrl,
  fetchOptions: { credentials: "include" }
});
