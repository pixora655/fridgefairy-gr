import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  consume: vi.fn(),
  prefs: vi.fn(),
  ai: vi.fn(),
}));
vi.mock("./recipe-quota.server", () => ({
  prepareRecipeGeneration: mocks.prepare,
  consumeRecipeGeneration: mocks.consume,
}));
vi.mock("./plus.server", () => ({ getVerifiedRecipePrefs: mocks.prefs }));
vi.mock("./ai.server", async () => {
  const actual = await vi.importActual<typeof import("./ai.server")>("./ai.server");
  return { ...actual, streamResponseText: mocks.ai };
});

import { generateRecipeSuggestions } from "./recipe-generation.server";

const identity = { kind: "anonymous" as const, id: "4d3f2f0e-6c46-4b5f-a7f0-fcb7a1d6d90a" };
const recipes = Array.from({ length: 3 }, (_, index) => ({
  title: `Dish ${index + 1}`,
  description: "A simple dinner",
  minutes: 15,
  difficulty: "Easy",
  category: "bowl",
  uses: ["rice"],
  missing: index === 2 ? ["avocado"] : [],
  steps: ["One", "Two", "Three", "Four"],
  tags: [],
}));
const input = { ingredients: ["rice"], filters: [] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.prepare.mockResolvedValue({ identity, isPlus: false, remaining: 2 });
  mocks.prefs.mockResolvedValue({});
  mocks.consume.mockResolvedValue({ isPlus: false, remaining: 1 });
  mocks.ai.mockResolvedValue(JSON.stringify({ recipes }));
});

describe("recipe generation quota accounting", () => {
  it("consumes one allowance only after a complete valid AI answer", async () => {
    const result = await generateRecipeSuggestions(input);
    expect(result.recipes).toHaveLength(3);
    expect(result.quota).toEqual({ isPlus: false, remaining: 1 });
    expect(mocks.consume).toHaveBeenCalledExactlyOnceWith(identity);
  });

  it("does not consume an allowance when the AI request fails", async () => {
    mocks.ai.mockRejectedValue(new Error("AI unavailable"));
    await expect(generateRecipeSuggestions(input)).rejects.toThrow("AI unavailable");
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it("does not consume an allowance for incomplete or invalid AI output", async () => {
    mocks.ai.mockResolvedValue(JSON.stringify({ recipes: recipes.slice(0, 2) }));
    await expect(generateRecipeSuggestions(input)).rejects.toThrow();
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it("does not call the AI after a server-side quota denial", async () => {
    mocks.prepare.mockRejectedValue(new Error("allowance exhausted"));
    await expect(generateRecipeSuggestions(input)).rejects.toThrow("allowance exhausted");
    expect(mocks.ai).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
  });
});
