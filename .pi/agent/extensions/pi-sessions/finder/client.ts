import { Worker } from "node:worker_threads";
import type { Query } from "./query.ts";
import type { Hit } from "./extract.ts";

export type Request = { id: number; agent: string; query: Query; stop: Int32Array };
type Reply = { id: number; hits: Hit[]; error?: Error };

function createClient() {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { execArgv: [] });
  const pending = new Map<number, (reply: Reply) => void>();
  let sequence = 0;
  worker.on("message", (reply: Reply) => pending.get(reply.id)?.(reply));
  function fail(error: Error) {
    if (shared.finderWorker === client) delete shared.finderWorker;
    for (const [id, finish] of pending) finish({ id, hits: [], error });
  }
  worker.on("error", fail);
  worker.once("exit", (code) => fail(new Error(`Session finder worker exited (${code})`)));

  function client(agent: string, query: Query, signal: AbortSignal) {
    const id = ++sequence;
    const stop = new Int32Array(new SharedArrayBuffer(4));
    return new Promise<Hit[]>((resolve, reject) => {
      function abort() {
        Atomics.store(stop, 0, 1);
        finish({ id, hits: [] });
      }
      function finish({ hits, error }: Reply) {
        signal.removeEventListener("abort", abort);
        pending.delete(id);
        if (!pending.size) worker.unref();
        if (error) reject(error);
        else resolve(hits);
      }
      pending.set(id, finish);
      signal.addEventListener("abort", abort, { once: true });
      worker.ref();
      worker.postMessage({ id, agent, query, stop } satisfies Request);
    });
  }
  return client;
}

// Extension reloads share a single worker. A dormant finder never keeps Pi alive.
const shared = globalThis as typeof globalThis & { finderWorker?: ReturnType<typeof createClient> };
export function searchIndex(agent: string, query: Query, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve([]);
  return (shared.finderWorker ??= createClient())(agent, query, signal);
}
