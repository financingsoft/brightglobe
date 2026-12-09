import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

const authUrl = process.env.NEXT_PUBLIC_AUTH_URL;
if (!authUrl) throw new Error("NEXT_PUBLIC_AUTH_URL is required.");

export const authClient = createAuthClient({
  baseURL: authUrl,
  fetchOptions: { credentials: "include" },
  plugins: [twoFactorClient()]
});
