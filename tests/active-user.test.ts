import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("page owner", () => {
  it("stays the first person until the page reloads, and is sent with every request", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/review", search: "", assign } });
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "Please sign in again." }, { status: 401 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const { ACTIVE_USER_HEADER, setActiveUser, userScopedKey } = await import("../src/lib/active-user");
    const { apiRequest } = await import("../src/lib/api-client");

    expect(setActiveUser("ada")).toBe(true);
    expect(setActiveUser("grace")).toBe(false);
    expect(userScopedKey("key")).toBe("key:ada");

    await expect(apiRequest("/api/state")).rejects.toThrow("Please sign in again.");
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ [ACTIVE_USER_HEADER]: "ada" });
    expect(assign).toHaveBeenCalledWith("/login?next=%2Freview");
  });

  it("is never remembered on the server", async () => {
    const { getActiveUser, setActiveUser } = await import("../src/lib/active-user");
    expect(setActiveUser("ada")).toBe(true);
    expect(getActiveUser()).toBeNull();
  });
});
