import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  readSync,
  writeSync,
  fstatSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";

// Node 24.17 leaves most of a window title behind when it strips an OSC sequence, and later versions
// let an unterminated one swallow the lines after it. Remove them first, stopping at the line break.
const OSC = /(?:\x1b\]|\x9d)[^\x07\x1b\x9c\x9d\n]*(?:\x07|\x1b\\|\x9c)?/g;

export function cleanOutput(text) {
  return stripVTControlCharacters(text.replace(OSC, "")).replace(
    /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
    "",
  );
}

const active = (task) => !task.endedAt;

// Each extension instance owns its tasks. Never signal a PID restored from disk,
// change process.env, or install process-global exit handlers (children share Pi).
export class TaskManager {
  /** @param {(task: ReturnType<TaskManager["info"]>, finished: boolean) => void} onChange */
  constructor(root, onChange = () => {}, options = {}) {
    this.root = root;
    this.onChange = onChange;
    this.onMonitor = options.onMonitor ?? (() => {});
    this.maxOutputBytes = options.maxOutputBytes ?? 100 * 1024 * 1024;
    this.monitorIntervalMs = options.monitorIntervalMs ?? 2000;
    this.tasks = new Map();
    this.closed = false;
  }

  start(command, cwd, label = command, options = {}) {
    if (this.closed) throw new Error("Task manager is shutting down");
    if (process.platform === "win32")
      throw new Error("Background tasks currently require POSIX bash");
    if (!command.trim()) throw new Error("A command is required");
    if ([...this.tasks.values()].filter(active).length >= 16)
      throw new Error("At most 16 tasks may run at once");
    const timeoutMs = options.timeoutMs ?? (options.monitor ? 300000 : 0);
    const maximum = options.monitor ? 1800000 : 7200000;
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs < (options.monitor ? 1 : 0) ||
      timeoutMs > maximum
    )
      throw new Error(`timeoutMs must be ${options.monitor ? 1 : 0}–${maximum}`);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const dir = mkdtempSync(join(this.root, "task-"));
    const id = basename(dir);
    const log = join(dir, "output.log");
    const fd = openSync(log, "wx", 0o600);
    let child;
    try {
      child = spawn("bash", ["-c", command], {
        cwd: resolve(cwd),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    const task = {
      id,
      command,
      label,
      cwd: resolve(cwd),
      log,
      pid: child.pid,
      status: "running",
      startedAt: Date.now(),
      child,
      fd,
      totalBytes: 0,
      monitor: !!options.monitor,
      timeoutMs,
      notify: options.notify !== false,
      events: new EventEmitter(),
      pending: "",
      dropped: 0,
      closed: false,
      partial: { stdout: "", stderr: "" },
      decoders: { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") },
    };
    task.done = new Promise((resolveDone) => {
      task.resolveDone = resolveDone;
    });
    this.tasks.set(id, task);

    const finish = () => {
      if (!task.closed || task.killTimer || task.endedAt) return;
      clearTimeout(task.deadline);
      clearTimeout(task.drainTimer);
      clearInterval(task.monitorTimer);
      if (task.monitor) {
        for (const stream of ["stdout", "stderr"]) {
          this.monitorText(task, stream, task.decoders[stream].end(), true);
        }
        this.flushMonitor(task);
      }
      closeSync(fd);
      task.endedAt = Date.now();
      task.status = task.stopReason
        ? "stopped"
        : task.exitCode === 0 && !task.error
          ? "completed"
          : "failed";
      task.resolveDone();
      task.events.emit("done");
      this.onChange(this.info(task), true);
    };
    task.finish = finish;
    child.once("error", (error) => {
      task.error = error.message;
    });
    child.once("exit", () => {
      // A shell may exit while children still hold stdout/stderr open.
      // Kill only its process group; setsid/double-fork daemons aren't supported.
      if (!task.stopReason) this.signal(task, "SIGKILL");
      // An unsupported detached descendant must not hold Pi shutdown hostage
      // by keeping inherited pipe FDs open after the managed shell is gone.
      task.drainTimer = setTimeout(() => {
        if (task.closed) return;
        task.cleanupError =
          "Output pipes remained open after shell exit; a detached descendant may still be running";
        child.stdout.destroy();
        child.stderr.destroy();
      }, 500);
    });
    child.once("close", (code, signal) => {
      task.exitCode = code;
      task.signal = signal;
      task.closed = true;
      finish();
    });
    for (const stream of ["stdout", "stderr"]) {
      child[stream].on("data", (chunk) => {
        if (task.stopReason === "output-limit" || task.stopReason === "log-error") return;
        const accepted = chunk.subarray(0, Math.max(0, this.maxOutputBytes - task.totalBytes));
        try {
          let offset = 0;
          while (offset < accepted.length) offset += writeSync(fd, accepted, offset);
          task.totalBytes += accepted.length;
        } catch (error) {
          task.error = `Cannot write task log: ${error.message}`;
          void this.stop(id, "log-error");
          return;
        }
        if (task.monitor) this.monitorText(task, stream, task.decoders[stream].write(accepted));
        if (accepted.length < chunk.length) void this.stop(id, "output-limit");
      });
      child[stream].on("error", (error) => {
        task.error = `Cannot read ${stream}: ${error.message}`;
        void this.stop(id, "stream-error");
      });
    }
    if (timeoutMs)
      task.deadline = setTimeout(() => {
        void this.stop(id, "timeout");
      }, timeoutMs);
    if (task.monitor)
      task.monitorTimer = setInterval(() => this.flushMonitor(task), this.monitorIntervalMs);
    this.onChange(this.info(task), false);
    return this.info(task);
  }

  monitorText(task, stream, text, final = false) {
    const lines = (task.partial[stream] + text).split("\n");
    task.partial[stream] = lines.pop();
    if (final && task.partial[stream]) {
      lines.push(task.partial[stream]);
      task.partial[stream] = "";
    }
    // One partial line and one notification batch are bounded even for noisy jobs.
    if (task.partial[stream].length > 4096) {
      lines.push(task.partial[stream].slice(0, 4096) + " [line truncated]");
      task.partial[stream] = "";
    }
    for (const line of lines) {
      const clean = cleanOutput(line);
      if (!clean) continue;
      const available = 4096 - task.pending.length;
      if (available > 0) task.pending += (clean + "\n").slice(0, available);
      if (clean.length + 1 > available) task.dropped++;
    }
  }

  flushMonitor(task) {
    if (!task.pending && !task.dropped) return;
    const text =
      task.pending + (task.dropped ? `\n[${task.dropped} lines omitted/truncated; see log]` : "");
    task.pending = "";
    task.dropped = 0;
    this.onMonitor(this.info(task), text);
  }

  info(task) {
    const {
      id,
      command,
      label,
      cwd,
      log,
      pid,
      status,
      startedAt,
      endedAt,
      exitCode,
      signal,
      error,
      cleanupError,
      stopReason,
      totalBytes,
      monitor,
      timeoutMs,
      notify,
    } = task;
    return {
      id,
      command,
      label,
      cwd,
      log,
      pid,
      status,
      startedAt,
      endedAt,
      exitCode,
      signal,
      error,
      cleanupError,
      stopReason,
      totalBytes,
      monitor,
      timeoutMs,
      notify,
    };
  }
  list() {
    return [...this.tasks.values()].map((task) => this.info(task));
  }
  get(id) {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`Unknown task in this session: ${id}`);
    return task;
  }

  output(id, bytes = 16000) {
    const task = this.get(id);
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > 64000)
      throw new Error("bytes must be 1–64000");
    const fd = openSync(task.log, "r");
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, bytes);
      const buffer = Buffer.alloc(length);
      const count = readSync(fd, buffer, 0, length, size - length);
      return {
        ...this.info(task),
        output: cleanOutput(buffer.subarray(0, count).toString("utf8")),
        truncated: size > length,
        totalBytes: size,
      };
    } finally {
      closeSync(fd);
    }
  }

  async wait(id, timeoutMs = 30000, signal) {
    const task = this.get(id);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 30000)
      throw new Error("Wait timeoutMs must be 0–30000");
    signal?.throwIfAborted();
    if (!active(task) || !timeoutMs) return this.output(id);
    await new Promise((resolveWait, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        task.events.off("done", done);
        signal?.removeEventListener("abort", abort);
      };
      const done = () => {
        cleanup();
        resolveWait();
      };
      const abort = () => {
        cleanup();
        reject(new Error("Wait cancelled; background task is still running"));
      };
      const timer = setTimeout(done, timeoutMs);
      task.events.once("done", done);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
    return this.output(id);
  }

  signal(task, signal) {
    if (!task.pid) return;
    try {
      process.kill(-task.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") task.cleanupError = error.message;
    }
  }

  async stop(id, reason = "requested") {
    const task = this.get(id);
    if (!active(task)) return this.info(task);
    if (!task.stopReason) {
      task.stopReason = reason;
      task.status = "stopping";
      clearTimeout(task.deadline);
      this.signal(task, "SIGTERM");
      task.killTimer = setTimeout(() => {
        this.signal(task, "SIGKILL");
        task.killTimer = undefined;
        task.finish();
      }, 500);
    }
    await task.done;
    return this.info(task);
  }

  async shutdown() {
    this.closed = true;
    await Promise.all(
      [...this.tasks.values()].filter(active).map((task) => this.stop(task.id, "session-shutdown")),
    );
  }
}
