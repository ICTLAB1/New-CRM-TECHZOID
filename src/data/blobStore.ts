import type { FileStore } from "./storage";
import { StorageError } from "./storage";
import type { TokenSource } from "./apiClient";

/**
 * Attachments on Azure Blob Storage.
 *
 * THE BYTES DO NOT GO THROUGH THE API. The browser asks `/api/blob` for a
 * short-lived signed URL scoped to one blob, and then talks to Azure
 * directly. A 20MB contract uploaded through a Function would be 20MB into
 * the function and 20MB out of it, on a plan billed by the second, for no
 * benefit — the permission decision is the part that needs a server, and
 * that is exactly the part that stays there.
 *
 * WHAT THE SERVER DECIDES, AND WHY IT IS NOT DECIDED HERE. Nothing in this
 * file is a security boundary. A browser can call `/api/blob` with any path
 * it likes; the endpoint looks the attachment row up AS THE CALLER, so the
 * same row-level-security policies that decide whether somebody may see an
 * attachment in a list decide whether they may open it. See `api/lib/blob.mjs`.
 */

interface SignedUrl {
  url: string;
  expiresInSeconds: number;
}

export function createBlobStore(
  endpoint: string,
  getToken: TokenSource,
  doFetch: typeof fetch = fetch,
): FileStore {
  /**
   * A fetch that REJECTED rather than answering.
   *
   * `fetch` throws a bare `TypeError: Failed to fetch` when no response
   * ever arrives — the request was blocked by the browser, the host was
   * unreachable, or the connection died. There is deliberately no detail in
   * it: the browser withholds the reason so a page cannot probe what it
   * cannot otherwise see. Nothing appears in any server log either, because
   * nothing reached a server.
   *
   * That exact string used to be shown to whoever clicked Attach — a
   * salesperson reading "TypeError: Failed to fetch" learns only that the
   * software is broken. These messages say which half failed, which is what
   * decides who can do anything about it.
   */
  function unreachable(what: "api" | "storage"): never {
    /* NO `err instanceof StorageError` RE-THROW HERE. There was one, and it
       could never fire: every try below wraps exactly one `doFetch` call and
       nothing inside one throws a StorageError. A guard no input can reach
       is not a safeguard, it is a comment that looks like code — so the
       rejection is simply translated, and the argument that was only used
       to inspect it is gone. */
    throw new StorageError(
      what === "api"
        ? "Could not reach the CRM to ask for an upload link. Check the connection and try again."
        /* NAMES THE CAUSE, because this one is almost never the network. The
           signed URL was issued, so the CRM and the permissions are fine;
           what fails is the browser's direct call to storage, and the usual
           reason is that the storage account has no CORS rule for this
           site. That is an admin's five-minute fix and nobody can guess it
           from "Failed to fetch". */
        : "The file could not be sent to storage. The browser blocked the request before it left, "
          + "which usually means the storage account is not set up to accept uploads from this site. "
          + "This needs an administrator, not a retry.",
    );
  }

  async function ask(body: Record<string, unknown>): Promise<SignedUrl & { removed?: string[] }> {
    const token = await getToken();
    if (!token) throw new StorageError("Sign in to use attachments.");

    let res: Response;
    try {
      res = await doFetch(`${endpoint}/blob`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
    } catch {
      unreachable("api");
    }

    let payload: { url?: string; expiresInSeconds?: number; removed?: string[]; error?: { message: string } };
    try {
      payload = await res.json();
    } catch {
      throw new StorageError(`The attachment service answered ${res.status}.`);
    }
    if (!res.ok || payload.error) {
      throw new StorageError(payload.error?.message ?? `The attachment service answered ${res.status}.`);
    }
    return payload as SignedUrl & { removed?: string[] };
  }

  return {
    async upload(path, file, mime) {
      const { url } = await ask({ op: "write", path });

      let res: Response;
      try {
        res = await doFetch(url, {
          method: "PUT",
          headers: {
            /* Azure requires this on every block-blob PUT and rejects the
               request without it. Not optional, and not a default — and it
               is also what makes the request non-simple, so the browser
               sends a preflight that the storage account must answer. */
            "x-ms-blob-type": "BlockBlob",
            "content-type": mime,
          },
          body: file,
        });
      } catch {
        unreachable("storage");
      }

      if (!res.ok) {
        /* 409 is the create-only permission doing its job: something is
           already at this path. The path carries a unique segment, so that
           means a collision with somebody else's file, not a retry. */
        if (res.status === 409) throw new StorageError("A file already exists at that path.");
        throw new StorageError(`The upload failed (${res.status}).`);
      }
    },

    async signedUrl(path) {
      /* The lifetime is the server's to choose, not the caller's: a browser
         that could ask for a week-long link would be a browser that could
         mint one. The argument is accepted for interface compatibility and
         deliberately ignored. */
      const { url } = await ask({ op: "read", path });
      return url;
    },

    async remove(paths) {
      if (paths.length === 0) return;
      await ask({ op: "delete", paths });
    },
  };
}
