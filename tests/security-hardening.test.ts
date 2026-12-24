import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

const root = process.cwd();

function walk(dir: string): string[] {
  const absolute = path.join(root, dir);
  const entries = readdirSync(absolute);
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(absolute, entry);
    if (statSync(full).isDirectory()) {
      files.push(...walk(path.join(dir, entry)));
    } else {
      files.push(path.join(dir, entry));
    }
  }
  return files;
}

describe("route authorization coverage", () => {
  it("every admin API route enforces admin access except public auth endpoints", () => {
    const files = walk("app/api/v1/admin").filter((file) =>
      file.endsWith("route.ts"),
    );
    expect(files.length).toBeGreaterThan(10);
    const publicAdminAuth = new Set([
      path.join("app/api/v1/admin/auth/sign-in/route.ts"),
      path.join("app/api/v1/admin/auth/forgot-password/route.ts"),
    ]);
    for (const file of files) {
      if (publicAdminAuth.has(file)) continue;
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, `${file} must call requireAdmin`).toContain("requireAdmin");
    }
  });

  it("every customer API route authenticates the session or verifies a signature", () => {
    const files = walk("app/api/v1")
      .filter((file) => file.endsWith("route.ts"))
      .filter((file) => !file.startsWith(path.join("app/api/v1/admin")));
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const source = readFileSync(path.join(root, file), "utf8");
      const guarded =
        source.includes("requireUser") ||
        source.includes("requireFinancialSession") ||
        source.includes("requireAdmin") ||
        source.includes("isAuthorizedCronRequest") ||
        source.includes("verify");
      expect(guarded, `${file} must authenticate requests`).toBe(true);
    }
  });
});

describe("security headers", () => {
  it("configures baseline security headers for every path", async () => {
    const rules = await nextConfig.headers?.();
    expect(rules).toBeTruthy();
    const all = new Map(
      (rules ?? []).flatMap((rule) =>
        rule.headers.map((header) => [header.key, header.value]),
      ),
    );
    for (const key of [
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
      "Strict-Transport-Security",
      "Content-Security-Policy",
    ]) {
      expect(all.get(key), key).toBeTruthy();
    }
    expect(all.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(all.get("Content-Security-Policy")).toContain("object-src 'none'");
    expect(all.get("X-Frame-Options")).toBe("DENY");
  });
});

describe("secret hygiene", () => {
  it("ignores .env files and assessment documents", () => {
    const gitignore = readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\.env$/m);
    expect(gitignore).toMatch(/^\*\.docx$/m);
  });

  it("never exposes secret-shaped environment variables to the browser", () => {
    const sourceFiles = [
      ...walk("app"),
      ...walk("components"),
      ...walk("lib"),
    ].filter((file) => /\.(ts|tsx)$/.test(file));
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const source = readFileSync(path.join(root, file), "utf8");
      if (
        /NEXT_PUBLIC_(HEPAID_SECRET_KEY|BETTER_AUTH_SECRET|SMTP_PASS|ENCRYPTION_KEY|KYC_API_KEY|CRON_SECRET)/.test(
          source,
        )
      ) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
