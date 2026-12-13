import type { AccountSlot, Broker } from "@runtap/sdk";
import { request } from "./http.ts";

export const origin = "https://api.atlassian.com";
export const resources = origin + "/oauth/token/accessible-resources";

export function atlassianAccount(...scopes: string[]): AccountSlot {
  return {
    origin, scope: "personal",
    oauth: {
      authorizationEndpoint: "https://auth.atlassian.com/authorize",
      clientAuthentication: "client_secret_post",
      tokenEndpoint: "https://auth.atlassian.com/oauth/token",
      authorizationParameters: { audience: "api.atlassian.com", prompt: "consent" },
      tokenRequestFormat: "json", profileEndpoint: origin + "/me", identityField: "account_id",
      scopes: ["offline_access", "read:me", ...scopes],
    },
    async health({ account }: { account: Broker }) { await request(account, resources); },
  };
}
