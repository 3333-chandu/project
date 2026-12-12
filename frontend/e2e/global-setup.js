import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Start every run with an empty library. The backend has not started yet at this point
// (web servers start after global setup), so nothing holds these files open.
export default function globalSetup() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), ".data");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
