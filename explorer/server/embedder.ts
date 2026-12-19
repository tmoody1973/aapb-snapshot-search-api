import fs from "node:fs";
import path from "node:path";

export const EMBED_MODEL_ID = "Xenova/all-MiniLM-L6-v2";
export const EMBED_DIM = 384;

type Extractor = (texts: string[], opts: { pooling: "mean"; normalize: true }) => Promise<{ data: Float32Array; dims: number[] }>;

let extractorPromise: Promise<Extractor> | null = null;

/** Directories that may hold server/model/<model-id> depending on dev vs. built layout. */
function modelRootCandidates(): string[] {
  const here = typeof import.meta.dirname === "string" ? import.meta.dirname : process.cwd();
  return [
    path.resolve(process.cwd(), "server", "model"),
    path.resolve(here, "..", "server", "model"),
    path.resolve(here, "model"),
    path.resolve(process.cwd(), "dist", "server", "model"),
  ];
}

/** Loads the quantized MiniLM model from disk (no network needed once bundled). */
export function getExtractor(): Promise<Extractor> {
  if (extractorPromise) return extractorPromise;
  extractorPromise = (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    const root = modelRootCandidates().find(dir => fs.existsSync(path.join(dir, EMBED_MODEL_ID, "config.json")));
    if (root) {
      env.localModelPath = root;
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
    } else if (process.env.EMBED_CACHE_DIR) {
      env.cacheDir = process.env.EMBED_CACHE_DIR;
    }
    return (await pipeline("feature-extraction", EMBED_MODEL_ID, { dtype: "q8" })) as unknown as Extractor;
  })().catch(err => {
    extractorPromise = null;
    throw err;
  });
  return extractorPromise;
}

/** Mean-pooled, L2-normalized 384-d vectors. */
export async function embedTexts(texts: string[]): Promise<Float32Array[]> {
  const extractor = await getExtractor();
  const out = await extractor(texts, { pooling: "mean", normalize: true });
  const [n, dim] = out.dims;
  const vecs: Float32Array[] = [];
  for (let i = 0; i < n; i++) vecs.push(out.data.slice(i * dim, (i + 1) * dim));
  return vecs;
}

export async function embedText(text: string): Promise<Float32Array> {
  const [v] = await embedTexts([text]);
  return v;
}

export function vecToBase64(v: Float32Array): string {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
}

export function base64ToVec(b64: string): Float32Array {
  const buf = Buffer.from(b64, "base64");
  const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(copy);
}
