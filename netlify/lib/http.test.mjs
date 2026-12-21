import { describe, expect, it } from "vitest";

import { guard } from "./http.mjs";

/**
 * The method guard every handler starts with.
 *
 * THE BUG THIS EXISTS FOR. `method` was one method, compared with `!==`,
 * so a handler that answers both GET and POST and said so — guard(event,
 * "GET, POST") — refused EVERY request with 405. Nothing caught it: each
 * handler's own tests call it past this line, and the bridge test only
 * counts handlers. The supplier quoting page shipped that way and could
 * not load at all; it was found by asking the deployed site.
 */

const req = (httpMethod, origin = "https://crm.example.test") => ({
  httpMethod,
  headers: { origin },
  queryStringParameters: {},
  body: "",
});

describe("which methods a handler answers", () => {
  it("lets through the one method it was given", () => {
    expect(guard(req("POST"), "POST", "POST, OPTIONS")).toBe(null);
  });

  it("refuses anything else with 405", () => {
    expect(guard(req("GET"), "POST", "POST, OPTIONS")?.statusCode).toBe(405);
  });

  it("LETS THROUGH EVERY METHOD IN A LIST", () => {
    expect(guard(req("GET"), "GET, POST", "GET, POST, OPTIONS")).toBe(null);
    expect(guard(req("POST"), "GET, POST", "GET, POST, OPTIONS")).toBe(null);
  });

  it("takes the list as an array too", () => {
    expect(guard(req("GET"), ["GET", "POST"], "GET, POST, OPTIONS")).toBe(null);
  });

  it("still refuses a method that is not in the list", () => {
    expect(guard(req("DELETE"), "GET, POST", "GET, POST, OPTIONS")?.statusCode).toBe(405);
    expect(guard(req("PUT"), ["GET", "POST"], "GET, POST, OPTIONS")?.statusCode).toBe(405);
  });

  it("answers the preflight before it looks at the method at all", () => {
    const out = guard(req("OPTIONS"), "POST", "POST, OPTIONS");
    expect(out?.statusCode).toBe(204);
  });

  it("DOES NOT TREAT A LIST AS A METHOD NAMED AFTER IT", () => {
    /* The exact shape of the original bug: the string was compared whole,
       so only a request whose method really was "GET, POST" got through —
       which is to say, none. */
    expect(guard(req("GET, POST"), "GET, POST", "GET, POST, OPTIONS")?.statusCode).toBe(405);
  });
});
