import type { Broker, BrokerResponse, FetchOptions } from "@runtap/sdk";

export function segment(value: string | number) {
  const part = String(value);
  if (!part || part === "." || part === "..") throw new Error("Provide a valid resource identifier.");
  return encodeURIComponent(part);
}

export function query(url: string, params: Record<string, string | number | boolean | undefined>) {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) target.searchParams.set(key, String(value));
  }
  return target.href;
}

export function json(method: string, body: unknown): FetchOptions {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

const guidance: Record<number, string> = {
  400: "Check the supplied fields and identifiers.",
  401: "Reconnect the account and try again.",
  403: "Check the account permissions and access to this resource.",
  404: "Check the resource ID and account access.",
  409: "Read the current version before making another change.",
  422: "Check the field values and required fields.",
  429: "Rate limit reached. Wait before trying again.",
};

export async function request<T>(account: Broker, url: string, init?: FetchOptions): Promise<T> {
  return responseJson<T>(await account.fetch(url, init));
}

export async function responseJson<T>(response: BrokerResponse): Promise<T> {
  if (!response.ok) {
    const wait = response.headers["retry-after"];
    const hint = wait && /^\d{1,8}$/.test(wait) ? " Retry after " + wait + " seconds." : "";
    const action = guidance[response.status] ?? "Check the service status and verify the outcome before retrying.";
    throw new Error("Provider returned HTTP " + response.status + ". " + action + hint);
  }
  const body = await response.text();
  if (!body) return undefined as T;
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error("The service returned invalid JSON. Verify the outcome before retrying.");
  }
}
