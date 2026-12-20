// Match Claude's limits for Pi and its children without throttling unrelated shells.
export default function workerLimits() {
  process.env.GOMAXPROCS = "4";
  process.env.VITEST_MAX_WORKERS = "4";
}
