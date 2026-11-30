/**
 * Test helpers for the Python intelligence service.
 *  - startRealIntelligence(): launches the REAL FastAPI service (uvicorn) so import tests
 *    exercise the actual contract. Returns null if Python/FastAPI is not installed.
 *  - startFakeIntelligence(): a tiny programmable HTTP server for failure tests
 *    (timeouts, 5xx, retries) that are hard to trigger in the real service.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const INTEL_TOKEN = "test-intelligence-token-123456";
const here = path.dirname(fileURLToPath(import.meta.url));
const SERVICE_DIR = path.resolve(here, "../../intelligence");

export async function startRealIntelligence(port = 18100): Promise<{ url: string; stop: () => Promise<void> } | null> {
  const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  let child: ChildProcess;
  try {
    child = spawn(python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
      cwd: SERVICE_DIR,
      env: { ...process.env, INTELLIGENCE_INTERNAL_TOKEN: INTEL_TOKEN },
      stdio: "ignore",
    });
  } catch {
    return null;
  }
  const url = `http://127.0.0.1:${port}`;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) return null; // python or fastapi missing
    try {
      if ((await fetch(`${url}/health`)).ok) {
        return { url, stop: async () => { child.kill("SIGTERM"); await exited; } };
      }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill("SIGKILL");
  return null;
}

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>;

export async function startFakeIntelligence(handler: Handler) {
  let calls = 0;
  let current = handler;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls++;
      void current(req, res, body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls: () => calls,
    reset: (h: Handler) => { calls = 0; current = h; },
    stop: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
