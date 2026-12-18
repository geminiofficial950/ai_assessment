import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTasks, LINGER_MS, startTask, WAIT_CAP } from "@/lib/progress";

const find = (id: number) => getTasks().find((t) => t.id === id);

describe("progress tracker", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

  it("starts at 1 and never moves backwards", () => {
    const t = startTask("Uploading a.docx", "Uploading");
    expect(find(t.id)).toMatchObject({ target: 1, state: "running", stage: "Uploading" });
    t.set(40);
    t.set(20);
    expect(find(t.id)?.target).toBe(40);
  });

  it("while waiting on the server, eases up but never reaches 100 by itself", () => {
    const t = startTask("Processing", "Processing");
    t.wait("Processing on server");
    vi.advanceTimersByTime(5_000);
    const mid = find(t.id)!.target;
    expect(mid).toBeGreaterThan(1);
    vi.advanceTimersByTime(600_000);
    expect(find(t.id)!.target).toBeLessThanOrEqual(WAIT_CAP);
    expect(find(t.id)!.target).toBeGreaterThan(mid);
    expect(find(t.id)!.stage).toBe("Processing on server");
  });

  it("completes at 100, then leaves the panel", () => {
    const t = startTask("Building ZIP export", "Preparing file");
    t.wait();
    vi.advanceTimersByTime(1_000);
    t.done();
    expect(find(t.id)).toMatchObject({ target: 100, state: "done" });
    t.set(50); // late updates after completion are ignored
    expect(find(t.id)?.target).toBe(100);
    vi.advanceTimersByTime(LINGER_MS);
    expect(find(t.id)).toBeUndefined();
  });

  it("marks failures without reaching 100", () => {
    const t = startTask("Uploading b.pdf", "Uploading");
    t.set(30);
    t.fail();
    expect(find(t.id)).toMatchObject({ state: "failed", target: 30 });
    vi.advanceTimersByTime(LINGER_MS);
    expect(find(t.id)).toBeUndefined();
  });
});
