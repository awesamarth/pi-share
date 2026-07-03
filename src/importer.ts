import { existsSync, mkdirSync, readdirSync, copyFileSync, lstatSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { homedir } from "node:os";
import { DEFAULT_AGENT_DIR, summarizeProfile, validateProfile } from "./profile.ts";
import { formatResourceLine, getProfileSummary } from "./summary.ts";
import type { ShareProfile } from "./types.ts";

export type ImportOptions = {
  agentDir?: string;
  homeDir?: string;
  dryRun?: boolean;
};

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function resolveProfilePath(agentDir: string, homeDir: string, file: { path: string; root?: "agent" | "home" }) {
  const base = file.root === "home" ? homeDir : agentDir;
  const abs = join(base, file.path);
  const rel = relative(base, abs);
  if (rel.startsWith("..") || rel === "" || rel.startsWith(`..${sep}`)) {
    throw new Error(`Unsafe output path: ${file.path}`);
  }
  return abs;
}

function copyRecursive(src: string, dst: string) {
  if (!existsSync(src)) return;
  const stat = lstatSync(src);
  if (stat.isDirectory()) {
    mkdirSync(dst, { recursive: true });
    for (const entry of readdirSync(src)) copyRecursive(join(src, entry), join(dst, entry));
  } else if (stat.isFile()) {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
  }
}

export function createBackup(agentDir = process.env.PI_CODING_AGENT_DIR ?? DEFAULT_AGENT_DIR, homeDir = homedir()) {
  const backupDir = join(agentDir, "backups", `pi-share-${timestamp()}`);
  mkdirSync(backupDir, { recursive: true });
  for (const entry of ["settings.json", "keybindings.json", "AGENTS.md", "SYSTEM.md", "APPEND_SYSTEM.md", "models.json", "extensions", "skills", "prompts", "themes"]) {
    copyRecursive(join(agentDir, entry), join(backupDir, ".pi-agent", entry));
  }
  copyRecursive(join(homeDir, ".agents", "skills"), join(backupDir, ".agents", "skills"));
  return backupDir;
}

export function previewImport(profile: ShareProfile, agentDir = process.env.PI_CODING_AGENT_DIR ?? DEFAULT_AGENT_DIR, homeDir = homedir()) {
  validateProfile(profile);
  const summary = summarizeProfile(profile);
  const overwrites: string[] = [];
  const creates: string[] = [];
  for (const file of profile.files) {
    const abs = resolveProfilePath(agentDir, homeDir, file);
    const label = file.root === "home" ? `~/${file.path}` : file.path;
    if (existsSync(abs)) overwrites.push(label);
    else creates.push(label);
  }
  return { summary, overwrites, creates, excluded: profile.excluded, warnings: profile.warnings };
}

export function applyProfile(profile: ShareProfile, options: ImportOptions = {}) {
  validateProfile(profile);
  const agentDir = options.agentDir ?? process.env.PI_CODING_AGENT_DIR ?? DEFAULT_AGENT_DIR;
  const homeDir = options.homeDir ?? homedir();
  const preview = previewImport(profile, agentDir, homeDir);
  if (options.dryRun) return { backupDir: undefined, ...preview };

  const backupDir = createBackup(agentDir, homeDir);
  for (const file of profile.files) {
    const abs = resolveProfilePath(agentDir, homeDir, file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, Buffer.from(file.contentBase64, "base64"));
    if (file.mode) chmodSync(abs, file.mode);
  }
  return { backupDir, ...preview };
}

export function formatPreview(preview: ReturnType<typeof previewImport>, profile?: ShareProfile) {
  const lines: string[] = [];
  lines.push("Import preview:");

  if (profile) {
    const summary = getProfileSummary(profile);
    lines.push(`Package refs: ${summary.packageRefs.length}`);
    for (const pkg of summary.packageRefs) lines.push(`- ${pkg}`);

    const resourceEntries = Object.entries(summary.localResourceFiles).filter(([, files]) => files.length > 0);
    if (resourceEntries.length) {
      lines.push("Local resources:");
      for (const [kind, files] of resourceEntries) lines.push(formatResourceLine(kind, files));
    } else {
      lines.push("Local resources: 0");
    }
  } else {
    for (const [key, count] of Object.entries(preview.summary)) lines.push(`- ${key}: ${count} file(s)`);
  }

  lines.push(`Creates: ${preview.creates.length}`);
  lines.push(`Overwrites: ${preview.overwrites.length}`);
  if (preview.overwrites.length) lines.push(...preview.overwrites.slice(0, 10).map((p) => `- overwrite ${p}`));
  if (preview.overwrites.length > 10) lines.push(`- ...and ${preview.overwrites.length - 10} more overwrites`);
  if (preview.warnings.length) {
    lines.push("Notes:");
    lines.push(...preview.warnings.map((warning) => `- ${warning}`));
  }
  if (preview.excluded.length) {
    lines.push("Original export excluded:");
    lines.push(...preview.excluded.map((item) => `- ${item}`));
  }
  return lines.join("\n");
}
