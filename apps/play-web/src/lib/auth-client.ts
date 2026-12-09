"use client";

import { createAuthClient } from "better-auth/react";

const authUrl = process.env.NEXT_PUBLIC_AUTH_URL;

export const authClient = createAuthClient({
  baseURL: authUrl || "http://localhost:8787",
  fetchOptions: { credentials: "include" }
});
