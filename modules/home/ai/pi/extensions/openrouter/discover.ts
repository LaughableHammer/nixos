// Live OpenRouter model discovery.
//
// Pi knows OpenRouter models from two catalogues: the one bundled with the
// installed pi-ai package and the newer snapshot published at pi.dev that
// `pi update --models` refreshes. Both are snapshots, so a model that appeared
// on OpenRouter after they were published (for example
// `meta/muse-ember-1.1:free`) cannot be selected. Pi's own `GET /models/user`
// call only filters and re-prices models it already knows, it never adds ids.
//
// Registering a provider under an existing id replaces the built-in one, so
// this rebuilds the whole `openrouter` provider from pi-ai's own parts: the
// bundled catalogue as the static baseline plus a `fetchModels` overlay that
// merges
//   1. the published pi.dev catalogue, so curated metadata stays as fresh as
//      Pi's own catalogue,
//   2. every chat model OpenRouter lists publicly that neither catalogue knows.
// `filterModels` hides chat models the active key may not use, which is the
// filtering Pi's built-in personalisation performs by rebuilding its catalogue.

import type { Model, ProviderModel, RefreshModelsContext } from "@earendil-works/pi-ai";
import { createProvider, type Provider } from "@earendil-works/pi-ai";
import { builtinProviders, getAllBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** OpenRouter catalogs are untrusted JSON; only the fields used here are read. */
type Json = any;

const PROVIDER = "openrouter";
const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const ROUTING_API = "openai-completions";
const TIMEOUT_MS = 15_000;
const CATALOG_URL = "https://pi.dev/api/models/providers/openrouter?types=chat,image,classifier";

// --- OpenRouter payloads --------------------------------------------------

async function fetchJson(url: string, signal: AbortSignal, headers: Record<string, string> = {}): Promise<Json> {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", ...headers },
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    return response.ok ? await response.json() : undefined;
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

/** OpenRouter quotes USD per token; Pi quotes USD per million. */
function perMillion(value: unknown): number {
  const price = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  return Number.isFinite(price) && price > 0 ? price * 1_000_000 : 0;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

function credentialKey(credential: RefreshModelsContext["credential"]): string | undefined {
  if (!credential) return undefined;
  return credential.type === "oauth" ? credential.access : credential.key;
}

/**
 * Ids the key may use, or undefined when `/models/user` refused the request
 * (401/403/404). Like Pi, a refused request leaves the catalogue unfiltered.
 */
function allowedChatIds(body: Json): Set<string> | undefined {
  if (!body || !Array.isArray(body.data)) return undefined;
  const ids = new Set<string>();
  for (const entry of body.data as Json[]) {
    if (entry && typeof entry.id === "string") ids.add(entry.id);
  }
  return ids;
}

/** Pi's agent needs tool calls, and a retired model must not appear at all. */
function isUsableChatModel(entry: Json): boolean {
  if (!entry || typeof entry.id !== "string" || entry.id.length === 0) return false;
  const output = entry.architecture?.output_modalities;
  if (Array.isArray(output) && !output.includes("text")) return false;
  const expires = Date.parse(typeof entry.expiration_date === "string" ? entry.expiration_date : "");
  if (Number.isFinite(expires) && expires < Date.now()) return false;
  return Array.isArray(entry.supported_parameters) && entry.supported_parameters.includes("tools");
}

function toChatModel(entry: Json): Model<typeof ROUTING_API> {
  const params: string[] = Array.isArray(entry.supported_parameters) ? entry.supported_parameters : [];
  const modalities: string[] = Array.isArray(entry.architecture?.input_modalities)
    ? entry.architecture.input_modalities
    : [];
  const top = entry.top_provider ?? {};
  const pricing = entry.pricing ?? {};

  return {
    type: "chat",
    id: entry.id,
    name: typeof entry.name === "string" && entry.name.length > 0 ? entry.name : entry.id,
    api: ROUTING_API,
    provider: PROVIDER,
    baseUrl: DEFAULT_BASE_URL,
    reasoning: params.includes("reasoning") || params.includes("include_reasoning"),
    input: modalities.includes("image") ? ["text", "image"] : ["text"],
    cost: {
      input: perMillion(pricing.prompt),
      output: perMillion(pricing.completion),
      cacheRead: perMillion(pricing.input_cache_read),
      cacheWrite: perMillion(pricing.input_cache_write),
    },
    contextWindow: positive(top.context_length) ?? positive(entry.context_length) ?? 128_000,
    maxTokens: positive(top.max_completion_tokens) ?? 16_384,
    // Matches the generated catalogue's OpenRouter entries (pi-ai's
    // src/providers/data/openrouter.json): reasoning goes out as
    // `reasoning.effort`, and strict tool schemas plus session affinity are
    // supported.
    compat: { thinkingFormat: "openrouter", supportsStrictMode: true, sendSessionAffinityHeaders: true },
  };
}

// --- Provider -------------------------------------------------------------

type OpenRouterApi = typeof ROUTING_API | "anthropic-messages";

export function registerLiveModels(pi: ExtensionAPI): void {
  /** Undefined until the first refresh, so startup shows the full catalogue. */
  let allowed: Set<string> | undefined;

  const fetchModels = async (context: RefreshModelsContext): Promise<readonly ProviderModel<OpenRouterApi>[]> => {
    const baseUrl = (context.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    const key = credentialKey(context.credential);

    const [catalog, live, user] = await Promise.all([
      fetchJson(CATALOG_URL, context.signal),
      fetchJson(`${baseUrl}/models`, context.signal),
      key
        ? fetchJson(`${baseUrl}/models/user`, context.signal, { authorization: `Bearer ${key}` })
        : Promise.resolve(undefined),
    ]);

    // Both catalogues unreachable: keep the previously published list instead of
    // persisting an empty overlay.
    if (catalog === undefined && live === undefined) {
      throw new Error("OpenRouter model discovery: no catalogue reachable");
    }

    allowed = allowedChatIds(user);

    const published: ProviderModel<OpenRouterApi>[] = Array.isArray(catalog)
      ? catalog.filter((entry: Json) => entry && typeof entry === "object")
      : [];
    const known = new Set([...getAllBuiltinModels(PROVIDER), ...published].map((model) => model.id));
    const discovered = (Array.isArray(live?.data) ? live.data : [])
      .filter(isUsableChatModel)
      .filter((entry: Json) => !known.has(entry.id))
      .map(toChatModel);

    return [...published, ...discovered];
  };

  const filterModels = (models: readonly Model<OpenRouterApi>[]): readonly Model<OpenRouterApi>[] =>
    allowed === undefined ? models : models.filter((model) => allowed!.has(model.id));

  // `@earendil-works/pi-ai/providers/all` only exposes whole providers to
  // extensions (there is no `providers/openrouter` subpath), so the built-in
  // OpenRouter provider supplies the credentials, transports, image and
  // classifier APIs, and this registration replaces only its model list.
  const base = builtinProviders().find((provider) => provider.id === PROVIDER);
  if (!base) return;

  const provider: Provider<OpenRouterApi> = createProvider<OpenRouterApi>({
    id: base.id,
    name: base.name,
    baseUrl: base.baseUrl,
    headers: base.headers,
    auth: base.auth,
    models: getAllBuiltinModels(PROVIDER) as unknown as ProviderModel<OpenRouterApi>[],
    // A single streams object: every catalogued api is dispatched by the
    // built-in provider, which keeps its transport selection per model.
    api: { stream: base.stream, streamSimple: base.streamSimple },
    images: base.generateImages ? { "openrouter-images": { generateImages: base.generateImages } } : undefined,
    classifiers: base.classify ? { "typesafe-system-one": { classify: base.classify } } : undefined,
    fetchModels,
    filterModels,
  });

  pi.registerProvider(provider);
}
