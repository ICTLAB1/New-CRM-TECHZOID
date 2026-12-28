import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentAttachments, MAX_TOTAL_BYTES } from "./documentAttachments.mjs";

/**
 * The files clipped to a document, sent with it.
 *
 * The rule under test throughout is that NOTHING GOES MISSING QUIETLY.
 * The company profile is allowed to vanish — it is ours and it is
 * marketing. A file somebody attached by hand is a deliberate act, so
 * every one that cannot be sent comes back by name with a reason.
 */

const MB = 1024 * 1024;

/* A stand-in shaped like the PostgREST client, remembering what it was
   asked so the filters can be asserted rather than assumed. */
function fakeDb(rows, { fail = false } = {}) {
  const asked = {};
  const chain = {
    select: () => chain,
    eq: (col, val) => { asked[col] = val; return chain; },
    order: () => chain,
    limit: async () => (fail ? { error: { message: "nope" } } : { data: rows, error: null }),
  };
  return { asked, from: (t) => { asked.table = t; return chain; } };
}

const row = (over = {}) => ({
  path: "u1/quotation/q1/po.pdf", name: "po.pdf",
  mime: "application/pdf", size: 1000, ...over,
});

/* Storage, stubbed at the module the code imports lazily. */
const store = { bytes: new Uint8Array(1000), status: 200, available: true };
vi.mock("../../lib/azureBlob.mjs", () => ({
  getBlobs: async () => (store.available ? { sign: async () => "https://storage.invalid/x" } : null),
}));

beforeEach(() => {
  store.bytes = new Uint8Array(1000);
  store.status = 200;
  store.available = true;
  globalThis.fetch = async () => ({
    ok: store.status === 200,
    status: store.status,
    arrayBuffer: async () => store.bytes.buffer.slice(0, store.bytes.length),
  });
});

describe("the ordinary case", () => {
  it("sends what is filed against the document", async () => {
    const { files, skipped } = await documentAttachments(fakeDb([row()]), {
      recordType: "quotation", recordId: "q1",
    });
    expect(skipped).toEqual([]);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("po.pdf");
    expect(files[0].type).toBe("application/pdf");
    expect(files[0].base64.length).toBeGreaterThan(0);
  });

  /* The id is the whole permission story: the caller has already
     established the sender may send this document. Reading by anything
     looser would be a way to ask for somebody else's file. */
  it("reads by record type and id, and nothing else", async () => {
    const db = fakeDb([row()]);
    await documentAttachments(db, { recordType: "quotation", recordId: "q1" });
    expect(db.asked.table).toBe("attachments");
    expect(db.asked.record_type).toBe("quotation");
    expect(db.asked.record_id).toBe("q1");
  });

  it("asks for nothing when the document has no id", async () => {
    const db = fakeDb([row()]);
    expect(await documentAttachments(db, { recordType: "quotation", recordId: "" }))
      .toEqual({ files: [], skipped: [] });
    expect(db.asked.table).toBeUndefined();
  });

  it("has nothing to say when nothing is filed", async () => {
    expect(await documentAttachments(fakeDb([]), { recordType: "quotation", recordId: "q1" }))
      .toEqual({ files: [], skipped: [] });
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE POINT OF THE MODULE.
   ──────────────────────────────────────────────────────────────────── */
describe("nothing goes missing quietly", () => {
  it("names a file too large to email, and sends the rest", async () => {
    const { files, skipped } = await documentAttachments(
      fakeDb([row({ name: "huge.zip", size: 4 * MB }), row({ name: "po.pdf" })]),
      { recordType: "quotation", recordId: "q1" },
    );
    expect(files.map((f) => f.name)).toEqual(["po.pdf"]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].name).toBe("huge.zip");
    expect(skipped[0].reason).toMatch(/too large/);
  });

  it("names a file there was no room left for", async () => {
    const { files, skipped } = await documentAttachments(
      fakeDb([row({ name: "spec.pdf", size: 2 * MB })]),
      { recordType: "quotation", recordId: "q1", usedBytes: 2 * MB },
    );
    expect(files).toEqual([]);
    expect(skipped[0].name).toBe("spec.pdf");
    expect(skipped[0].reason).toMatch(/no room/);
  });

  it("names a file storage refused to hand over", async () => {
    store.status = 404;
    const { files, skipped } = await documentAttachments(fakeDb([row()]), {
      recordType: "quotation", recordId: "q1",
    });
    expect(files).toEqual([]);
    expect(skipped[0]).toEqual({ name: "po.pdf", reason: "it could not be read from storage" });
  });

  it("says so when storage is not configured at all", async () => {
    store.available = false;
    const { files, skipped } = await documentAttachments(fakeDb([row(), row({ name: "b.pdf" })]), {
      recordType: "quotation", recordId: "q1",
    });
    expect(files).toEqual([]);
    expect(skipped.map((s) => s.name)).toEqual(["po.pdf", "b.pdf"]);
  });

  /* The listing itself failed, so we cannot name what is missing — but
     reporting nothing would be indistinguishable from a document with no
     attachments, which is the one thing it must not look like. */
  it("admits it when the list could not be read", async () => {
    const { files, skipped } = await documentAttachments(fakeDb([], { fail: true }), {
      recordType: "quotation", recordId: "q1",
    });
    expect(files).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toMatch(/could not be read/);
  });
});

describe("the budget is enforced on the bytes, not on the claim", () => {
  /* A row records what was uploaded; it is not proof of it. A file whose
     stored size understates the real one would otherwise walk straight
     past the check and have the whole message refused by Microsoft —
     where the failure is total and the reason is opaque. */
  it("drops a file that turns out bigger than its row claimed", async () => {
    store.bytes = new Uint8Array(MAX_TOTAL_BYTES + 1000);
    const { files, skipped } = await documentAttachments(
      fakeDb([row({ name: "liar.pdf", size: 1000 })]),
      { recordType: "quotation", recordId: "q1" },
    );
    expect(files).toEqual([]);
    expect(skipped[0].name).toBe("liar.pdf");
    expect(skipped[0].reason).toMatch(/no room/);
  });

  it("counts what it has already taken against the next one", async () => {
    store.bytes = new Uint8Array(2 * MB);
    const { files, skipped } = await documentAttachments(
      fakeDb([row({ name: "a.pdf", size: 2 * MB }), row({ name: "b.pdf", size: 2 * MB })]),
      { recordType: "quotation", recordId: "q1" },
    );
    expect(files.map((f) => f.name)).toEqual(["a.pdf"]);
    expect(skipped.map((s) => s.name)).toEqual(["b.pdf"]);
  });

  it("leaves the quotation's own PDF room", () => {
    expect(MAX_TOTAL_BYTES).toBeLessThan(4 * MB);
  });
});
