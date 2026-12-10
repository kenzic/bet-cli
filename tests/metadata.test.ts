import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeMetadata } from "../src/lib/metadata.js";
import { DEFAULT_IGNORES } from "../src/lib/ignore.js";

const mockFg = vi.fn();
vi.mock("fast-glob", () => ({
  default: (...args: unknown[]) => mockFg(...args),
}));

vi.mock("../src/lib/readme.js", () => ({
  readReadmeDescription: vi.fn(),
}));

vi.mock("../src/lib/git.js", () => ({
  getFirstCommitDate: vi.fn(),
  getDirtyStatus: vi.fn(),
}));

describe("metadata", () => {
  beforeEach(async () => {
    mockFg.mockReset();
    const readme = await import("../src/lib/readme.js");
    const git = await import("../src/lib/git.js");
    vi.mocked(readme.readReadmeDescription).mockResolvedValue(undefined);
    vi.mocked(git.getFirstCommitDate).mockResolvedValue(undefined);
    vi.mocked(git.getDirtyStatus).mockResolvedValue(undefined);
  });

  it("returns lastIndexedAt and uses file mtimes for started/lastModified when no git", async () => {
    const now = new Date();
    mockFg.mockResolvedValueOnce([
      { stats: { mtimeMs: now.getTime() - 10000 } },
      { stats: { mtimeMs: now.getTime() - 5000 } },
    ]);
    const result = await computeMetadata("/some/project", false, DEFAULT_IGNORES);
    expect(result.lastIndexedAt).toBeDefined();
    expect(result.startedAt).toBeDefined();
    expect(result.lastModifiedAt).toBeDefined();
    expect(result.description).toBeUndefined();
    expect(result.dirty).toBeUndefined();
  });

  it("never calls git unless told the folder is a trusted git project", async () => {
    mockFg.mockResolvedValueOnce([{ stats: { mtimeMs: Date.parse("2022-03-04T00:00:00Z") } }]);
    const git = await import("../src/lib/git.js");
    vi.mocked(git.getFirstCommitDate).mockClear();
    vi.mocked(git.getDirtyStatus).mockClear();

    const result = await computeMetadata("/downloaded/repo", false, DEFAULT_IGNORES);

    expect(git.getFirstCommitDate).not.toHaveBeenCalled();
    expect(git.getDirtyStatus).not.toHaveBeenCalled();
    expect(result.dirty).toBeUndefined();
    expect(result.startedAt).toBe("2022-03-04T00:00:00.000Z");
  });

  it("uses getFirstCommitDate and getDirtyStatus when git may be used", async () => {
    mockFg.mockResolvedValueOnce([]);
    const git = await import("../src/lib/git.js");
    vi.mocked(git.getFirstCommitDate).mockResolvedValue("2021-06-01T00:00:00Z");
    vi.mocked(git.getDirtyStatus).mockResolvedValue(true);
    const readme = await import("../src/lib/readme.js");
    vi.mocked(readme.readReadmeDescription).mockResolvedValue("A cool project");

    const result = await computeMetadata("/repo", true, DEFAULT_IGNORES);
    expect(result.startedAt).toBe("2021-06-01T00:00:00Z");
    expect(result.dirty).toBe(true);
    expect(result.description).toBe("A cool project");
  });
});
