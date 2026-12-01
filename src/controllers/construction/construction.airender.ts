/**
 * AI photo render: turns a studio render of the design (the "guide picture") into a photo-style image through a paid
 * image service. Everything that needs no network lives here so it can be tested without a key.
 *
 * The key is read from the SERVER's environment and never reaches the browser or the single-file build. With no key the
 * studio says plainly that no AI service is connected, and nothing is ever sent anywhere.
 *
 * Environment (all optional; without AI_RENDER_PROVIDER=openrouter and a key, the feature is off):
 *   AI_RENDER_PROVIDER              "openrouter" (the only provider so far) or "none"
 *   OPENROUTER_API_KEY              the key, kept on the server
 *   AI_RENDER_MODEL                 the image model id, as the provider names it (for example one that accepts an image and returns an image)
 *   AI_RENDER_COST_PER_IMAGE_INR    what one image is expected to cost, in rupees; used for the budget and shown to the user. The real bill is the provider's.
 *   AI_RENDER_MONTHLY_CAP_INR       no new render once this month's estimated spend reaches it (default 2000)
 *   AI_RENDER_DAILY_LIMIT           most renders per organisation per day (default 30)
 *   AI_RENDER_BASE_URL              default https://openrouter.ai
 */
export const MAXIMUM_GUIDE_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAXIMUM_RESULT_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAXIMUM_PROMPT_CHARACTERS = 2500;

export interface AiRenderConfig {
  providerId: "none" | "openrouter";
  apiKey: string;
  model: string;
  baseUrl: string;
  estimatedCostPerImageInr: number;
  monthlyCapInr: number;
  dailyLimit: number;
}

const positiveNumber = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const readAiRenderConfig = (environment: Record<string, string | undefined>): AiRenderConfig => ({
  providerId: environment.AI_RENDER_PROVIDER === "openrouter" ? "openrouter" : "none",
  apiKey: (environment.OPENROUTER_API_KEY ?? "").trim(),
  model: (environment.AI_RENDER_MODEL ?? "").trim(),
  baseUrl: (environment.AI_RENDER_BASE_URL ?? "https://openrouter.ai").replace(/\/+$/, ""),
  estimatedCostPerImageInr: positiveNumber(environment.AI_RENDER_COST_PER_IMAGE_INR, 0),
  monthlyCapInr: positiveNumber(environment.AI_RENDER_MONTHLY_CAP_INR, 2000),
  dailyLimit: Math.floor(positiveNumber(environment.AI_RENDER_DAILY_LIMIT, 30)),
});

/** Why the feature is off, or null when it is ready. */
export const aiRenderNotReadyReason = (config: AiRenderConfig): string | null => {
  if (config.providerId === "none") return "No AI image service is connected yet.";
  if (!config.apiKey) return "The AI service key is not set on the server.";
  if (!config.model) return "The AI image model is not chosen on the server.";
  if (config.estimatedCostPerImageInr <= 0) return "The expected cost per image is not set, so the monthly budget cannot be applied.";
  return null;
};

/** Rules that are always sent with the picture, whatever the user typed. */
export const AI_RENDER_GUARD = [
  "Edit the attached architectural render into a photorealistic photograph. Keep the building exactly as drawn:",
  "the same number of floors, the same building outline and proportions, the same windows, doors and balconies in the same places, the same roof line and the same camera angle.",
  "Do not add or remove floors, windows, doors or balconies. Do not add text, logos, people or watermarks.",
].join(" ");

export const composeRenderPrompt = (userPrompt: string): string => `${AI_RENDER_GUARD}\n\n${userPrompt.trim().slice(0, MAXIMUM_PROMPT_CHARACTERS)}`;

export type ImageParse = { ok: true; mimeType: string; base64: string; bytes: number } | { ok: false; reason: string };
/** Accepts only a PNG, JPEG or WebP data URL under the size limit. */
export const parseImageDataUrl = (value: unknown, maximumBytes: number): ImageParse => {
  if (typeof value !== "string") return { ok: false, reason: "The picture is missing." };
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return { ok: false, reason: "The picture must be a PNG, JPEG or WebP image." };
  // const bytes = Math.floor((match[2].length * 3) / 4) - (match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0);
  // if (bytes <= 0) return { ok: false, reason: "The picture is empty." };
  // if (bytes > maximumBytes) return { ok: false, reason: `The picture is larger than ${Math.round(maximumBytes / 1024 / 1024)} MB.` };
  // return { ok: true, mimeType: match[1], base64: match[2], bytes };

  const mimeType = match[1];
  const base64 = match[2];
  if (!mimeType || !base64) return { ok: false, reason: "The picture must be a PNG, JPEG or WebP image." };

  const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  if (bytes <= 0) return { ok: false, reason: "The picture is empty." };
  if (bytes > maximumBytes) return { ok: false, reason: `The picture is larger than ${Math.round(maximumBytes / 1024 / 1024)} MB.` };
  return { ok: true, mimeType, base64, bytes };

};

/* ------------------------------------------------------------------ budget */

const INDIA_OFFSET_MILLISECONDS = 5.5 * 3_600_000;
/** Start of the Indian calendar day and month that contain `now`, as real instants. */
export const startOfIndianDay = (now: Date): Date => {
  const shifted = new Date(now.getTime() + INDIA_OFFSET_MILLISECONDS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - INDIA_OFFSET_MILLISECONDS);
};
export const startOfIndianMonth = (now: Date): Date => {
  const shifted = new Date(now.getTime() + INDIA_OFFSET_MILLISECONDS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - INDIA_OFFSET_MILLISECONDS);
};

export type BudgetDecision = { allowed: true } | { allowed: false; reason: string };
export const checkBudget = (config: AiRenderConfig, spentThisMonthInr: number, rendersToday: number): BudgetDecision => {
  if (rendersToday >= config.dailyLimit) return { allowed: false, reason: `The daily limit of ${config.dailyLimit} AI renders is reached. Try again tomorrow.` };
  if (spentThisMonthInr + config.estimatedCostPerImageInr > config.monthlyCapInr) return { allowed: false, reason: `This month's AI render budget of ₹${config.monthlyCapInr.toLocaleString("en-IN")} would be exceeded (₹${Math.round(spentThisMonthInr).toLocaleString("en-IN")} used, ₹${config.estimatedCostPerImageInr} per image).` };
  return { allowed: true };
};

/* ------------------------------------------------------------------ provider */

export type ImageFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads the first image out of an OpenRouter chat-completions answer (message.images[].image_url.url). */
export const extractImageFromOpenRouter = (answer: unknown): string | null => {
  if (!isRecord(answer) || !Array.isArray(answer.choices)) return null;
  for (const choice of answer.choices) {
    const message = isRecord(choice) ? choice.message : null;
    if (!isRecord(message) || !Array.isArray(message.images)) continue;
    for (const image of message.images) {
      const imageUrl = isRecord(image) && isRecord(image.image_url) ? image.image_url.url : null;
      if (typeof imageUrl === "string" && imageUrl.startsWith("data:image/")) return imageUrl;
    }
  }
  return null;
};

export class AiRenderError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 502) { super(message); this.name = "AiRenderError"; this.statusCode = statusCode; }
}

/**
 * Sends the guide picture and the prompt to OpenRouter. The request shape follows OpenRouter's documented image
 * generation through chat completions; it has not been run against the live service from this workspace [Verify].
 */
export const renderWithOpenRouter = async (config: AiRenderConfig, guideDataUrl: string, prompt: string, send: ImageFetch, timeoutMilliseconds = 120_000): Promise<string> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const reply = await send(`${config.baseUrl}/api/v1/chat/completions`, {
      method: "POST", signal: controller.signal,
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.model, modalities: ["image", "text"], messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: guideDataUrl } }] }] }),
    });
    if (!reply.ok) {
      const detail = (await reply.text().catch(() => "")).slice(0, 200);
      throw new AiRenderError(reply.status === 401 || reply.status === 403 ? "The AI service refused the key." : reply.status === 402 ? "The AI service account is out of credit." : reply.status === 429 ? "The AI service is busy. Try again in a minute." : `The AI service answered ${reply.status}. ${detail}`.trim());
    }
    const image = extractImageFromOpenRouter(await reply.json());
    if (!image) throw new AiRenderError("The AI service answered but returned no image. The model may not support image output.");
    const parsed = parseImageDataUrl(image, MAXIMUM_RESULT_IMAGE_BYTES);
    if (!parsed.ok) throw new AiRenderError(`The AI service returned a picture the studio cannot use. ${parsed.reason}`);
    return image;
  } catch (error) {
    if (error instanceof AiRenderError) throw error;
    if (error instanceof Error && error.name === "AbortError") throw new AiRenderError("The AI service took too long. Nothing was charged by the studio's budget.", 504);
    throw new AiRenderError(`The AI service could not be reached (${error instanceof Error ? error.message : "network error"}).`);
  } finally {
    clearTimeout(timer);
  }
};
