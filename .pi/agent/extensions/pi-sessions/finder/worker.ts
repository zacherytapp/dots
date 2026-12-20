import { parentPort } from "node:worker_threads";
import type { Request } from "./client.ts";
import { searchStore } from "./store.ts";

parentPort!.on("message", async ({ id, agent, query, stop }: Request) => {
  const cancelled = () => Atomics.load(stop, 0) !== 0;
  if (cancelled()) return;
  try {
    const hits = await searchStore(agent, query, cancelled);
    if (!cancelled()) parentPort!.postMessage({ id, hits });
  } catch (error) {
    parentPort!.postMessage({ id, error });
  }
});
