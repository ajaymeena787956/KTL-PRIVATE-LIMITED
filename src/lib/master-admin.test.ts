import { describe, it, expect } from "vitest";
import { MASTER_ADMIN_EMAIL } from "./master-admin";

describe("Master Admin security", () => {
  it("keeps the configured permanent Master Admin email", () => {
    expect(MASTER_ADMIN_EMAIL).toBe("ajaymeena787956@gmail.com");
  });

  it("does not expose the removed public signup validator", async () => {
    const adminModule = await import("./master-admin");
    expect("validateAdminSignup" in adminModule).toBe(false);
  });
});
