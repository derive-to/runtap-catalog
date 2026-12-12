import type { JsonSchema } from "@runtap/sdk";

export const text = (title: string, maxLength = 500) =>
  ({ type: "string", title, minLength: 1, maxLength } as const);

export const integer = (title: string, minimum = 1, maximum = 100) =>
  ({ type: "integer", title, minimum, maximum } as const);

export function object<const P extends Record<string, JsonSchema>, const R extends readonly (keyof P & string)[]>(
  properties: P, required: R,
) {
  return { type: "object", properties, required, additionalProperties: false } as const;
}
