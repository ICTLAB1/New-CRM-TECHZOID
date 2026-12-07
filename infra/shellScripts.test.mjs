import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

/**
 * The shell scripts in infra/ parse, and do not contain the one mistake
 * this repository has now made twice.
 *
 * ── THE BUG THIS EXISTS FOR, BOTH TIMES ──────────────────────────────
 *
 * `: "${VAR:?the CRM's address}"` is VALID BASH and does the wrong thing.
 * The apostrophe in "CRM's" opens a single-quoted string, and everything
 * from there to the next apostrophe anywhere in the file becomes part of
 * one word — in fix-blob-cors.sh, twenty-seven lines of it, including the
 * assignments the rest of the script depends on. The symptom is a variable
 * reported as unbound on a line that plainly sets it.
 *
 * `bash -n` does not catch it: there is nothing syntactically wrong. It
 * was found, both times, only by running the script.
 *
 * The first time it was "the CRM's own address" and was fixed by rewording.
 * The second was "the storage account's resource group", written months
 * later into the same file, and cost a deploy.
 */

const DIR = import.meta.dirname;
const scripts = readdirSync(DIR).filter((f) => f.endsWith(".sh"));

describe("infra shell scripts", () => {
  it("there are some to check", () => {
    /* A glob that quietly matches nothing is a test that passes for the
       wrong reason. */
    expect(scripts.length).toBeGreaterThan(0);
  });

  it.each(scripts)("%s parses", (file) => {
    /* Catches the ordinary mistakes — an unclosed `if`, a stray `fi`. Not
       the one below, which is why both checks are here. */
    execFileSync("bash", ["-n", join(DIR, file)]);
  });

  it.each(scripts)("%s has no apostrophe inside a ${VAR:?...} message", (file) => {
    /* The whole point. Written as a scan for the shape rather than for the
       words, because the next one will be somebody else's possessive. */
    const offenders = readFileSync(join(DIR, file), "utf8")
      .split("\n")
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => {
        const m = /\$\{[A-Za-z_][A-Za-z0-9_]*:[?-]([^}]*)\}/.exec(line);
        return m && m[1].includes("'");
      })
      .map(([n, line]) => `${file}:${n}: ${line.trim()}`);

    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});
