import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { RidePlanSchema } from "../lib/chat/ride-plan";
import { CHAT_OMITTED_PLAN_FIELDS, ChatOutputSchema } from "../lib/chat/chat-output";

// The chat was down for two months because one plan field (`avoid`, a zod
// tuple) could not be turned into the structured-output schema, and the SDK
// threw before any request left the server. These pin both halves.

test("the chat's output schema converts for the Anthropic SDK", () => {
  assert.doesNotThrow(() => zodOutputFormat(ChatOutputSchema));
});

test("a plan field the SDK cannot represent is either omitted from the chat or fixed", () => {
  const unrepresentable = Object.entries(RidePlanSchema.shape)
    .filter(([, field]) => { try { zodOutputFormat(z.object({ x: field as z.ZodType })); return false; } catch { return true; } })
    .map(([key]) => key);
  const omitted = Object.keys(CHAT_OMITTED_PLAN_FIELDS);
  for (const key of unrepresentable) assert.ok(omitted.includes(key), `plan.${key} breaks the chat schema — omit it in lib/chat/chat-output.ts or change its type`);
});
