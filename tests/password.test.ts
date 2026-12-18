import { describe, expect, it } from "vitest";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/server/password";

describe("password hashing (used by sign-in and scripts/create-admin.ts)", () => {
  it("verifies the right password and rejects others", () => {
    const h = hashPassword("Correct-Horse-42");
    expect(h.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(verifyPassword(h, "Correct-Horse-42")).toBe(true);
    expect(verifyPassword(h, "correct-horse-42")).toBe(false);
    expect(verifyPassword(h, "")).toBe(false);
  });
  it("uses a fresh salt each time", () => {
    expect(hashPassword("Same-Password-1").hash).not.toBe(hashPassword("Same-Password-1").hash);
  });
  it("requires at least 10 characters", () => {
    expect(validatePassword("short")).toMatch(/10 characters/);
    expect(validatePassword("long-enough-1")).toBeNull();
  });
});
