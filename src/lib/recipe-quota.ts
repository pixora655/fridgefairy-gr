export const FREE_RECIPE_GENERATIONS = 2;

export type RecipeAccessCode = "SIGN_IN_REQUIRED" | "PLUS_REQUIRED" | "QUOTA_UNAVAILABLE";

// A server-verified identity is either an auth user or a signed, HttpOnly
// anonymous cookie. Neither generation counts nor entitlement come from localStorage.
export type RecipeQuotaIdentity =
  | { kind: "user"; id: string }
  | { kind: "anonymous"; id: string };

export class RecipeAccessError extends Error {
  constructor(
    public readonly code: RecipeAccessCode,
    message: string,
  ) {
    super(message);
    this.name = "RecipeAccessError";
  }
}
