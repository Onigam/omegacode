import type { CreateEngine } from "./api.ts";

// Placeholder so dependants compile; replaced by the real engine.
export const createEngine: CreateEngine = async () => {
  throw new Error("Engine not implemented yet");
};
