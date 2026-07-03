import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProfile } from "../src/profile.ts";
import { createEnvelope, openEnvelope } from "../src/envelope.ts";
import { applyProfile, previewImport } from "../src/importer.ts";

describe("pi-share profile", () => {
  test("builds sanitized profile and skips secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-share-src-"));
    mkdirSync(join(dir, "skills", "x"), { recursive: true });
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ theme: "dark" }));
    writeFileSync(join(dir, "skills", "x", "SKILL.md"), "---\nname: x\ndescription: test\n---\n");
    writeFileSync(join(dir, ".env"), "SECRET=abc");
    writeFileSync(join(dir, "auth.json"), "{}");
    const home = mkdtempSync(join(tmpdir(), "pi-share-home-"));
    mkdirSync(join(home, ".agents", "skills", "global"), { recursive: true });
    writeFileSync(join(home, ".agents", "skills", "global", "SKILL.md"), "---\nname: global\ndescription: test\n---\n");

    const profile = buildProfile({ agentDir: dir, homeDir: home, name: "test" });
    expect(profile.files.map((f) => f.path).sort()).toEqual([".agents/skills/global/SKILL.md", "settings.json", "skills/x/SKILL.md"]);
    expect(profile.files.find((f) => f.path.startsWith(".agents/"))?.root).toBe("home");
    expect(profile.name).toBe("test");
  });

  test("roundtrips plaintext envelope", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-share-src-"));
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ theme: "dark" }));
    const profile = buildProfile({ agentDir: dir });
    const envelope = createEnvelope(profile);
    expect(envelope.encrypted).toBe(false);
    expect(openEnvelope(envelope).files[0]?.path).toBe("settings.json");
  });

  test("roundtrips password envelope and rejects wrong password", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-share-src-"));
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ theme: "dark" }));
    const profile = buildProfile({ agentDir: dir });
    const envelope = createEnvelope(profile, "secret");
    expect(envelope.encrypted).toBe(true);
    expect(openEnvelope(envelope, "secret").files[0]?.path).toBe("settings.json");
    expect(() => openEnvelope(envelope, "wrong")).toThrow();
  });

  test("previews and applies import with backup", () => {
    const src = mkdtempSync(join(tmpdir(), "pi-share-src-"));
    const dst = mkdtempSync(join(tmpdir(), "pi-share-dst-"));
    writeFileSync(join(src, "settings.json"), JSON.stringify({ theme: "light" }));
    writeFileSync(join(dst, "settings.json"), JSON.stringify({ theme: "dark" }));
    const home = mkdtempSync(join(tmpdir(), "pi-share-home-"));
    const profile = buildProfile({ agentDir: src, homeDir: home });
    const preview = previewImport(profile, dst, home);
    expect(preview.overwrites).toEqual(["settings.json"]);
    const result = applyProfile(profile, { agentDir: dst, homeDir: home });
    expect(result.backupDir && existsSync(result.backupDir)).toBe(true);
  });
});
