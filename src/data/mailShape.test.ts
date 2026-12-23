import { afterEach, describe, expect, it, vi } from "vitest";
import { listAttachments, listFolders, listMail } from "./mail";

/**
 * The Mail screen surviving an answer that is not a mailbox.
 *
 * REPORTED by opening Mail and getting "Something went wrong": the
 * folder list came back undefined and foldersInOutlookOrder crashed
 * on folders.map, taking the whole screen with it.
 *
 * The cause is a 200 whose body is not what we expect. The parse
 * already substitutes {} for a body that will not parse — an HTML
 * sign-in page, a gateway error page, an Azure cold start — and the
 * cast then passed that off as a mailbox. Every list below is one the
 * screen iterates, so each has to arrive as a list or not at all.
 */

afterEach(() => { vi.unstubAllGlobals(); });

const answering = (body: unknown, ok = true) => {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok, status: ok ? 200 : 500,
    json: async () => { if (body === undefined) throw new Error("not JSON"); return body; },
  })));
};

describe("a mailbox answer that is not a mailbox", () => {
  it("NEVER HANDS THE SCREEN AN UNDEFINED FOLDER LIST", async () => {
    answering({});
    expect((await listFolders()).data?.folders).toEqual([]);
  });

  it("never hands the screen an undefined message list", async () => {
    answering({ mailbox: "someone@example.com" });
    expect((await listMail()).data?.messages).toEqual([]);
  });

  it("never hands the screen an undefined attachment list", async () => {
    answering({});
    expect((await listAttachments("m1")).data?.attachments).toEqual([]);
  });

  it("survives a 200 whose body will not parse at all", async () => {
    /* The sign-in page an expired session gets served instead of JSON. */
    answering(undefined);
    expect((await listFolders()).data?.folders).toEqual([]);
  });

  it("refuses a list that arrives as something other than a list", async () => {
    answering({ folders: { inbox: 3 } });
    expect((await listFolders()).data?.folders).toEqual([]);
  });

  it("still carries a real answer through untouched", async () => {
    answering({ folders: [{ id: "f1", name: "Inbox", unread: 2 }], mailbox: "a@b.com" });
    const got = await listFolders();
    expect(got.data?.folders).toEqual([{ id: "f1", name: "Inbox", unread: 2 }]);
    expect(got.data?.mailbox).toBe("a@b.com");
  });
});
