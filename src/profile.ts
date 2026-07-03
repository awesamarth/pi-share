import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { homedir, hostname, platform } from "node:os";
import { join, relative, sep } from "node:path";
import type { ShareFile, ShareProfile } from "./types.ts";

export const DEFAULT_AGENT_DIR = join(homedir(), ".pi", "agent");
export const DEFAULT_HOME_DIR = homedir();

const DEFAULT_TOP_LEVEL_INCLUDES = [
  "settings.json",
  "keybindings.json",
  "AGENTS.md",
  "SYSTEM.md",
  "APPEND_SYSTEM.md",
  "models.json",
  "extensions",
  "skills",
  "prompts",
  "themes",
] as const;

const SECRET_FILE_PATTERNS = [
  /(^|[/\\])auth(\.json)?$/i,
  /(^|[/\\])trust\.json$/i,
  /(^|[/\\])sessions($|[/\\])/i,
  /(^|[/\\])backups($|[/\\])/i,
  /(^|[/\\])\.env(\..*)?$/i,
  /secret/i,
  /token/i,
  /credential/i,
  /key\.json$/i,
];

const SECRET_CONTENT_PATTERNS = [
  /sk-[A-Za-z0-9_-]{20,}/,
  /gh[pousr]_[A-Za-z0-9_]{20,}/,
  /(?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*["']?[^"'\s,}]{8,}/i,
];

export type BuildProfileOptions = {
  agentDir?: string;
  homeDir?: string;
  name?: string;
  includeModels?: boolean;
  maxFileBytes?: number;
};

function isProbablySecretPath(relPath: string) {
  return SECRET_FILE_PATTERNS.some((pattern) => pattern.test(relPath));
}

function isSkillPath(relPath: string) {
  return relPath.startsWith("skills/") || relPath.startsWith(".agents/skills/");
}

function normalizeRel(path: string) {
  return path.split(sep).join("/");
}

function shouldSkipTopLevel(name: string, options: BuildProfileOptions) {
  if (name === "models.json" && !options.includeModels) return true;
  return false;
}

function isPortablePackageSource(value: unknown) {
  if (typeof value !== "string") return true;
  return /^(npm:|git:|https?:\/\/|ssh:\/\/|git:\/\/)/.test(value);
}

function isPortableResourcePath(value: unknown) {
  if (typeof value !== "string") return true;
  let path = value;
  if (path.startsWith("!") || path.startsWith("+") || path.startsWith("-")) path = path.slice(1);
  return !(path.startsWith("/") || path.startsWith("~") || path.startsWith("../") || path.startsWith("./"));
}

function sanitizeSettingsBuffer(buf: Buffer, excluded: string[], warnings: string[]) {
  let settings: any;
  try {
    settings = JSON.parse(buf.toString("utf8"));
  } catch {
    warnings.push("settings.json is not valid JSON; exporting raw file");
    return buf;
  }

  if (Array.isArray(settings.packages)) {
    const before = settings.packages.length;
    settings.packages = settings.packages.filter((entry: unknown) => {
      const source = typeof entry === "string" ? entry : (entry as any)?.source;
      const keep = isPortablePackageSource(source);
      if (!keep) excluded.push(`settings.json packages entry ${JSON.stringify(source)} (local path)`);
      return keep;
    });
    if (before !== settings.packages.length) warnings.push("Removed local package paths from settings.json");
  }

  for (const key of ["extensions", "skills", "prompts", "themes"] as const) {
    if (!Array.isArray(settings[key])) continue;
    settings[key] = settings[key].filter((entry: unknown) => {
      const keep = isPortableResourcePath(entry);
      if (!keep) excluded.push(`settings.json ${key} entry ${JSON.stringify(entry)} (local path)`);
      return keep;
    });
  }

  return Buffer.from(`${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

function walkFiles(root: string, relBase = ""): string[] {
  const abs = join(root, relBase);
  if (!existsSync(abs)) return [];
  const stat = lstatSync(abs);
  if (stat.isFile()) return [relBase];
  if (!stat.isDirectory()) return [];

  const out: string[] = [];
  for (const entry of readdirSync(abs).sort()) {
    if (entry === "node_modules" || entry === ".git" || entry === ".DS_Store") continue;
    out.push(...walkFiles(root, join(relBase, entry)));
  }
  return out;
}

export function buildProfile(options: BuildProfileOptions = {}): ShareProfile {
  const agentDir = options.agentDir ?? process.env.PI_CODING_AGENT_DIR ?? DEFAULT_AGENT_DIR;
  const homeDir = options.homeDir ?? DEFAULT_HOME_DIR;
  const maxFileBytes = options.maxFileBytes ?? 512 * 1024;
  const files: ShareFile[] = [];
  const excluded: string[] = [];
  const warnings: string[] = [];

  for (const top of DEFAULT_TOP_LEVEL_INCLUDES) {
    if (shouldSkipTopLevel(top, options)) {
      excluded.push(`${top} (use --include-models to include)`);
      continue;
    }
    const abs = join(agentDir, top);
    if (!existsSync(abs)) continue;

    for (const rel of walkFiles(agentDir, top)) {
      const normalized = normalizeRel(rel);
      if (isProbablySecretPath(normalized)) {
        excluded.push(`${normalized} (secret-looking path)`);
        continue;
      }

      const stat = lstatSync(join(agentDir, rel));
      if (!stat.isFile()) continue;
      if (stat.size > maxFileBytes) {
        excluded.push(`${normalized} (larger than ${maxFileBytes} bytes)`);
        continue;
      }

      const rawBuf = readFileSync(join(agentDir, rel));
      const buf = normalized === "settings.json" ? sanitizeSettingsBuffer(rawBuf, excluded, warnings) : rawBuf;
      const text = buf.toString("utf8");
      if (!isSkillPath(normalized) && SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(text))) {
        excluded.push(`${normalized} (secret-looking content)`);
        continue;
      }

      files.push({
        root: "agent",
        path: normalized,
        contentBase64: buf.toString("base64"),
        mode: stat.mode & 0o777,
      });
    }
  }

  const agentsSkillsDir = join(homeDir, ".agents", "skills");
  for (const rel of walkFiles(homeDir, join(".agents", "skills"))) {
    const normalized = normalizeRel(rel);
    if (isProbablySecretPath(normalized)) {
      excluded.push(`${normalized} (secret-looking path)`);
      continue;
    }
    const abs = join(homeDir, rel);
    const stat = lstatSync(abs);
    if (!stat.isFile()) continue;
    if (stat.size > maxFileBytes) {
      excluded.push(`${normalized} (larger than ${maxFileBytes} bytes)`);
      continue;
    }
    const buf = readFileSync(abs);
    const text = buf.toString("utf8");
    if (!isSkillPath(normalized) && SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(text))) {
      excluded.push(`${normalized} (secret-looking content)`);
      continue;
    }
    files.push({ root: "home", path: normalized, contentBase64: buf.toString("base64"), mode: stat.mode & 0o777 });
  }

  if (existsSync(agentsSkillsDir)) warnings.push("Included global ~/.agents/skills skills");
  if (!existsSync(agentDir)) warnings.push(`Agent dir does not exist: ${agentDir}`);

  return {
    schemaVersion: 1,
    tool: "pi-share",
    name: options.name ?? "pi-config",
    createdAt: new Date().toISOString(),
    source: { platform: platform(), hostname: hostname() },
    files,
    excluded,
    warnings,
  };
}

export function summarizeProfile(profile: ShareProfile) {
  const counts: Record<string, number> = {};
  for (const file of profile.files) {
    const top = file.path.split("/")[0] ?? "files";
    counts[top] = (counts[top] ?? 0) + 1;
  }
  return counts;
}

export function validateProfile(profile: ShareProfile) {
  if (profile.schemaVersion !== 1 || profile.tool !== "pi-share" || !Array.isArray(profile.files)) {
    throw new Error("Invalid pi-share profile");
  }
  for (const file of profile.files) {
    if (file.root && file.root !== "agent" && file.root !== "home") {
      throw new Error(`Unsafe profile root: ${file.root}`);
    }
    if (!file.path || file.path.startsWith("/") || file.path.includes("..") || file.path.includes("\\")) {
      throw new Error(`Unsafe profile path: ${file.path}`);
    }
    if (file.root === "home" && !file.path.startsWith(".agents/skills/")) {
      throw new Error(`Unsafe home-root profile path: ${file.path}`);
    }
  }
}

export function resolveInsideAgentDir(agentDir: string, relPath: string) {
  const abs = join(agentDir, relPath);
  const rel = relative(agentDir, abs);
  if (rel.startsWith("..") || rel === "" || rel.startsWith(`..${sep}`)) {
    throw new Error(`Unsafe output path: ${relPath}`);
  }
  return abs;
}
