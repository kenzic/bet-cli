import { describe, it, expect, vi, beforeEach } from "vitest";
import path from "node:path";
import fs from "node:fs/promises";
import {
  readReadmeContent,
  readReadmeDescription,
  readReadmePath,
} from "../src/lib/readme.js";

vi.mock("node:fs/promises", () => ({
  default: {
    readdir: vi.fn(),
    readFile: vi.fn(),
  },
}));

function withReadme(name: string, content: string): void {
  vi.mocked(fs.readdir).mockResolvedValue([name, "package.json"] as never);
  vi.mocked(fs.readFile).mockResolvedValue(content);
}

describe("readme", () => {
  beforeEach(() => {
    vi.mocked(fs.readdir).mockReset();
    vi.mocked(fs.readFile).mockReset();
  });

  describe("readReadmePath", () => {
    it("finds README.md regardless of filename case", async () => {
      vi.mocked(fs.readdir).mockResolvedValue(["src", "ReadMe.MD"] as never);
      expect(await readReadmePath("/p")).toBe(path.join("/p", "ReadMe.MD"));
    });

    it("prefers README.md when several casings exist", async () => {
      vi.mocked(fs.readdir).mockResolvedValue(["readme.md", "README.md"] as never);
      expect(await readReadmePath("/p")).toBe(path.join("/p", "README.md"));
    });

    it("returns undefined when the directory cannot be read", async () => {
      vi.mocked(fs.readdir).mockRejectedValue(new Error("EACCES"));
      expect(await readReadmePath("/p")).toBeUndefined();
    });
  });

  describe("readReadmeDescription", () => {
    it("returns title when only heading present", async () => {
      withReadme("README.md", "# My Project\n");
      expect(await readReadmeDescription("/some/project")).toBe("My Project");
    });

    it("returns first paragraph after title", async () => {
      withReadme("README.md", "# Title\n\nFirst paragraph here.\n\nSecond.\n");
      expect(await readReadmeDescription("/some/project")).toBe(
        "First paragraph here.",
      );
    });

    it("skips content inside code fences", async () => {
      withReadme(
        "README.md",
        "# Title\n\nReal paragraph.\n\n```\ncode block\n```\n\nAfter.\n",
      );
      expect(await readReadmeDescription("/some/project")).toBe("Real paragraph.");
    });

    it("returns undefined when no readme", async () => {
      vi.mocked(fs.readdir).mockResolvedValue(["src"] as never);
      expect(await readReadmeDescription("/no/readme")).toBeUndefined();
    });
  });

  describe("readReadmeContent", () => {
    it("strips HTML tags and comments", async () => {
      withReadme(
        "README.md",
        '<p align="center"><img src="logo.png"/></p>\n<!-- badge -->\n# Title',
      );
      expect(await readReadmeContent("/p", { full: true })).toBe("\n\n# Title");
    });

    it("keeps a bare < in prose instead of treating it as a tag", async () => {
      const text = "Requires node < 22.\n\nMore docs here.\n\n> A quote";
      withReadme("README.md", text);
      expect(await readReadmeContent("/p", { full: true })).toBe(text);
    });

    it("truncates to a preview unless full is requested", async () => {
      withReadme("README.md", "x".repeat(600));
      expect(await readReadmeContent("/p")).toBe(`${"x".repeat(500)}...`);
      expect(await readReadmeContent("/p", { full: true })).toHaveLength(600);
    });
  });
});
