import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { getAnonymousQuotaId } from "./anonymous-quota.server";
import { isPlusStatus } from "./plus";
import {
  FREE_RECIPE_GENERATIONS,
  RecipeAccessError,
  type RecipeQuotaIdentity,
} from "./recipe-quota";

export type PreparedRecipeGeneration = {
  identity: RecipeQuotaIdentity;
  isPlus: boolean;
  remaining: number | null;
};

async function verifiedUserId(authorization: string): Promise<string> {
  if (!authorization.startsWith("Bearer ")) {
    throw new RecipeAccessError("SIGN_IN_REQUIRED", "Please sign in again to continue.");
  }
  const token = authorization.slice(7);
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (token.split(".").length !== 3 || !url || !key) {
    throw new RecipeAccessError("SIGN_IN_REQUIRED", "Please sign in again to continue.");
  }
  const client = createClient<Database>(url, key, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    throw new RecipeAccessError("SIGN_IN_REQUIRED", "Your session has expired. Please sign in again.");
  }
  return data.user.id;
}

async function resolveIdentity(authorization?: string): Promise<RecipeQuotaIdentity> {
  if (authorization) return { kind: "user", id: await verifiedUserId(authorization) };
  return { kind: "anonymous", id: await getAnonymousQuotaId() };
}

// Preflight avoids spending an AI request after the allowance is exhausted.
// The atomic consume call below is still the final authority under concurrency.
export async function prepareRecipeGeneration(authorization?: string): Promise<PreparedRecipeGeneration> {
  const identity = await resolveIdentity(authorization);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  if (identity.kind === "user") {
    const { data: subscription, error: subscriptionError } = await supabaseAdmin
      .from("subscriptions")
      .select("status, current_period_end")
      .eq("user_id", identity.id)
      .maybeSingle();
    if (subscriptionError) throw new RecipeAccessError("QUOTA_UNAVAILABLE", "We couldn't check your recipe allowance. Please try again.");

    const isPlus = isPlusStatus(subscription?.status, subscription?.current_period_end);
    if (isPlus) return { identity, isPlus: true, remaining: null };

    const { data: quota, error: quotaError } = await supabaseAdmin
      .from("recipe_generation_quotas")
      .select("generation_count")
      .eq("user_id", identity.id)
      .maybeSingle();
    if (quotaError) throw new RecipeAccessError("QUOTA_UNAVAILABLE", "We couldn't check your recipe allowance. Please try again.");
    const used = quota?.generation_count ?? 0;
    if (used >= FREE_RECIPE_GENERATIONS) {
      throw new RecipeAccessError("PLUS_REQUIRED", "You've used your 2 free recipe batches. Upgrade to Plus for unlimited ideas.");
    }
    return { identity, isPlus: false, remaining: FREE_RECIPE_GENERATIONS - used };
  }

  const { data: quota, error } = await supabaseAdmin
    .from("recipe_generation_quotas")
    .select("generation_count")
    .eq("anonymous_id", identity.id)
    .maybeSingle();
  if (error) throw new RecipeAccessError("QUOTA_UNAVAILABLE", "We couldn't check your recipe allowance. Please try again.");
  const used = quota?.generation_count ?? 0;
  if (used >= FREE_RECIPE_GENERATIONS) {
    throw new RecipeAccessError("SIGN_IN_REQUIRED", "You've used 2 free recipe batches on this device. Sign in for your account allowance.");
  }
  return { identity, isPlus: false, remaining: FREE_RECIPE_GENERATIONS - used };
}

// Called only after a complete, valid AI answer. The database locks and
// increments in one operation, so concurrent requests cannot exceed the limit.
export async function consumeRecipeGeneration(identity: RecipeQuotaIdentity): Promise<{ isPlus: boolean; remaining: number | null }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const args = identity.kind === "user" ? { p_user_id: identity.id } : { p_anonymous_id: identity.id };
  const { data, error } = await supabaseAdmin.rpc("consume_recipe_generation", args);
  if (error) throw new RecipeAccessError("QUOTA_UNAVAILABLE", "We couldn't confirm your recipe allowance. Please try again.");
  const result = data[0];
  if (!result) throw new RecipeAccessError("QUOTA_UNAVAILABLE", "We couldn't confirm your recipe allowance. Please try again.");
  if (!result.allowed) {
    const code = result.reason === "sign_in_required" ? "SIGN_IN_REQUIRED" : "PLUS_REQUIRED";
    const message = code === "SIGN_IN_REQUIRED"
      ? "You've used 2 free recipe batches on this device. Sign in for your account allowance."
      : "You've used your 2 free recipe batches. Upgrade to Plus for unlimited ideas.";
    throw new RecipeAccessError(code, message);
  }
  return { isPlus: result.reason === "plus", remaining: result.reason === "plus" ? null : result.remaining };
}
