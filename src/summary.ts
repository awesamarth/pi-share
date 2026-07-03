import type { ShareProfile } from "./types.ts";

export type ProfileSummary = {
  filesByTopLevel: Record<string, number>;
  packageRefs: string[];
  localResourceFiles: Record<"extensions" | "skills" | "prompts" | "themes", string[]>;
  configFiles: string[];
};

function readJsonFile(profile: ShareProfile, path: string) {
  const file = profile.files.find((f) => f.path === path);
  if (!file) return undefined;
  try {
    return JSON.parse(Buffer.from(file.contentBase64, "base64").toString("utf8")) as any;
  } catch {
    return undefined;
  }
}

export function getProfileSummary(profile: ShareProfile): ProfileSummary {
  const filesByTopLevel: Record<string, number> = {};
  const localResourceFiles: ProfileSummary["localResourceFiles"] = {
    extensions: [],
    skills: [],
    prompts: [],
    themes: [],
  };
  const configFiles: string[] = [];

  for (const file of profile.files) {
    const top = file.path.split("/")[0] ?? "files";
    filesByTopLevel[top] = (filesByTopLevel[top] ?? 0) + 1;
    if (top in localResourceFiles) localResourceFiles[top as keyof typeof localResourceFiles].push(file.path);
    else if (file.root === "home" && file.path.startsWith(".agents/skills/")) localResourceFiles.skills.push(`~/${file.path}`);
    else configFiles.push(file.root === "home" ? `~/${file.path}` : file.path);
  }

  const settings = readJsonFile(profile, "settings.json");
  const packageRefs = Array.isArray(settings?.packages)
    ? settings.packages
        .map((entry: unknown) => (typeof entry === "string" ? entry : (entry as any)?.source))
        .filter((entry: unknown): entry is string => typeof entry === "string")
    : [];

  return { filesByTopLevel, packageRefs, localResourceFiles, configFiles };
}

function countSkillRoots(files: string[]) {
  const roots = new Set<string>();
  for (const file of files) {
    const normalized = file.replace(/^~\//, "");
    const parts = normalized.split("/");
    if (parts[0] === "skills" && parts[1]) roots.add(parts[1]);
    else if (parts[0] === ".agents" && parts[1] === "skills" && parts[2]) roots.add(parts[2]);
  }
  return roots.size;
}

export function formatResourceLine(kind: string, files: string[]) {
  if (kind === "skills") {
    const skillCount = countSkillRoots(files);
    return `- skills: ${skillCount} skill(s), ${files.length} file(s)`;
  }
  return `- ${kind}: ${files.length} file(s)`;
}

export function formatProfileSummary(profile: ShareProfile) {
  const summary = getProfileSummary(profile);
  const lines: string[] = [];

  if (summary.packageRefs.length) {
    lines.push(`Package refs: ${summary.packageRefs.length}`);
    lines.push(...summary.packageRefs.map((pkg) => `- ${pkg}`));
  } else {
    lines.push("Package refs: 0");
  }

  const resourceEntries = Object.entries(summary.localResourceFiles).filter(([, files]) => files.length > 0);
  if (resourceEntries.length) {
    lines.push("Local resources:");
    for (const [kind, files] of resourceEntries) lines.push(formatResourceLine(kind, files));
  } else {
    lines.push("Local resource files: 0");
  }

  if (summary.configFiles.length) {
    lines.push("Config files:");
    for (const file of summary.configFiles) lines.push(`- ${file}`);
  }

  return lines.join("\n");
}
