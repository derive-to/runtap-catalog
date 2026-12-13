import type { AccountSlot } from "@runtap/sdk";

export function googleAccount(origin: string, purpose: string, scopes: readonly string[]): AccountSlot {
  return {
    scope: "personal", origin, purpose, oauth: {
      authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      clientAuthentication: "client_secret_post",
      tokenEndpoint: "https://oauth2.googleapis.com/token",
      authorizationParameters: { access_type: "offline", prompt: "consent" },
      allowedOrigins: [
        "https://www.googleapis.com", "https://gmail.googleapis.com", "https://sheets.googleapis.com",
        "https://docs.googleapis.com", "https://openidconnect.googleapis.com",
      ],
      profileEndpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      identityField: "sub",
      scopes: ["openid", ...scopes.map(scope => "https://www.googleapis.com/auth/" + scope)],
    },
  };
}
