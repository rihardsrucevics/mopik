import { z } from "zod";
import { RidePlanSchema } from "@/lib/chat/ride-plan";

/**
 * Plan fields the chat model never writes, and why each is left out of the
 * structured-output schema it answers in.
 *
 * `avoid` holds map geometry („Izslēgt šo posmu”): lines of [lat, lon] pairs
 * a rider draws in edit mode. A chat turn has nothing to say about them, and
 * the pair is a zod tuple, which `zodOutputFormat` cannot turn into a JSON
 * schema — it threw „JSON schema must have a type defined …” before a single
 * request reached the model. From 2026-09-29, when `avoid` joined the plan,
 * every chat turn in production failed in half a second with „Neizdevās
 * saņemt čata atbildi”. The route carries the previous plan's `avoid` over
 * instead (see `normalizePlan`).
 */
export const CHAT_OMITTED_PLAN_FIELDS = { avoid: true } as const;

/** The plan as the chat model returns it. */
export const ChatPlanSchema = RidePlanSchema.omit(CHAT_OMITTED_PLAN_FIELDS);

export const ChatOutputSchema = z.object({
  plan: ChatPlanSchema,
  language: z.enum(["lv", "en"]),
  clarification: z.string().nullable(),
  /**
   * The rider's goal in one plain sentence, in their language, without a
   * "Got it" prefix — e.g. "no Rīgas līdz Baldones mežiem, tur meža aplis pa
   * takām, un atpakaļ Rīgā". Shown back so a misreading is caught before a
   * map is drawn, not after.
   */
  understanding: z.string().max(300),
});
