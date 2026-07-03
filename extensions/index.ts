import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { buildProfile } from "../src/profile.ts";
import { createEnvelope, openEnvelope } from "../src/envelope.ts";
import { uploadShare, fetchShare, deleteShare } from "../src/client.ts";
import { applyProfile, formatPreview, previewImport } from "../src/importer.ts";
import { formatProfileSummary } from "../src/summary.ts";

function parseArgs(input: string) {
  const args = input.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((s) => s.replace(/^"|"$/g, "")) ?? [];
  const flags: Record<string, string | true> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else flags[key] = true;
    } else positional.push(arg);
  }
  return { flags, positional };
}

function flagString(flags: Record<string, string | true>, name: string) {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

function shareRef(raw?: string) {
  if (!raw) throw new Error("Missing share id");
  return raw.replace(/^pi-share:/, "").replace(/^share:/, "");
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("share-export", {
    description: "Export sanitized Pi config and upload it to pi-share",
    handler: async (args, ctx) => {
      const { flags } = parseArgs(args ?? "");
      const name = flagString(flags, "name") ?? "pi-config";
      const password = flagString(flags, "password");
      const apiUrl = flagString(flags, "api");

      if (!password && ctx.hasUI) {
        const ok = await ctx.ui.confirm(
          "Export without password?",
          "Secrets/auth/sessions are excluded, but config may still include paths, repo URLs, and extension code. Continue?",
        );
        if (!ok) return;
      }

      const profile = buildProfile({ name, includeModels: flags["include-models"] === true });
      const envelope = createEnvelope(profile, password);
      const uploaded = await uploadShare(envelope, { apiUrl });

      const lines = [
        `Uploaded pi-share config: ${uploaded.id}`,
        `Name: ${profile.name}`,
        `Import: /share-import ${uploaded.id}${password ? " --password <password>" : ""}`,
        `Delete: /share-delete ${uploaded.id}:${uploaded.deleteToken}`,
        "Save the delete token if you may want to remove this shared config later.",
        `Encrypted: ${password ? "yes" : "no"}`,
        "Included:",
        formatProfileSummary(profile),
        ...(profile.excluded.length ? ["Excluded:", ...profile.excluded.map((item) => `- ${item}`)] : ["Excluded: 0"]),
        ...(profile.warnings.length ? ["Notes:", ...profile.warnings.map((warning) => `- ${warning}`)] : []),
      ];
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.registerCommand("share-preview", {
    description: "Preview a pi-share import without applying it",
    handler: async (args, ctx) => {
      const { flags, positional } = parseArgs(args ?? "");
      const id = shareRef(positional[0]);
      const apiUrl = flagString(flags, "api");
      let password = flagString(flags, "password");
      const { envelope, metadata } = await fetchShare(id, { apiUrl });
      if (envelope.encrypted && !password && ctx.hasUI) password = await ctx.ui.input("Password", "Enter share password");
      const profile = openEnvelope(envelope, password);
      ctx.ui.notify(`Resolved: ${metadata.name} (${metadata.id})\n${formatPreview(previewImport(profile), profile)}`, "info");
    },
  });

  pi.registerCommand("share-import", {
    description: "Import a pi-share config after preview/confirmation",
    handler: async (args, ctx) => {
      const { flags, positional } = parseArgs(args ?? "");
      const id = shareRef(positional[0]);
      const apiUrl = flagString(flags, "api");
      let password = flagString(flags, "password");
      const { envelope, metadata } = await fetchShare(id, { apiUrl });
      if (envelope.encrypted && !password && ctx.hasUI) password = await ctx.ui.input("Password", "Enter share password");
      const profile = openEnvelope(envelope, password);
      const preview = previewImport(profile);

      if (ctx.hasUI) {
        const ok = await ctx.ui.confirm("Import pi-share config?", `Resolved: ${metadata.name} (${metadata.id})\n${formatPreview(preview, profile)}\n\nCurrent config will be backed up first.`);
        if (!ok) return;
      }

      const result = applyProfile(profile);
      ctx.ui.notify(`Imported pi-share config. Backup: ${result.backupDir}\nRestart Pi to install/load package changes.`, "info");
    },
  });

  pi.registerCommand("share-delete", {
    description: "Delete an uploaded pi-share config by id:deleteToken",
    handler: async (args, ctx) => {
      const { flags, positional } = parseArgs(args ?? "");
      const [id, token] = shareRef(positional[0]).split(":");
      if (!id || !token) throw new Error("Usage: /share-delete <id:deleteToken>");
      await deleteShare(id, token, { apiUrl: flagString(flags, "api") });
      ctx.ui.notify(`Deleted pi-share config ${id}`, "info");
    },
  });
}
