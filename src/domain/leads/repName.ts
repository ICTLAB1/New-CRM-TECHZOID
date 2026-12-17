/**
 * The salesperson's name, as a stranger should see it.
 *
 * A profile is typed by the person it belongs to, and plenty of them are
 * typed in capitals — a habit from filling in forms, not a decision about
 * how to be addressed. The CRM can carry that; the public registration
 * page cannot. "ABHINAV asked for these details" reads as a shout from a
 * company the customer has never dealt with, and it was the first line on
 * the first page they ever see of us.
 *
 * SO ONLY SHOUTING IS FIXED. A name already written normally is left
 * exactly as it is: nobody's capitals are rearranged on a hunch. "McBride"
 * and "D'Souza" keep theirs, because they are not the problem and
 * title-casing them would invent a different name. Only a name with no
 * lower-case letters at all is rewritten, and then the parts inside it are
 * capitalised one by one so "RAVI KUMAR" becomes "Ravi Kumar" and
 * "O'BRIEN" becomes "O'Brien".
 */
export function displayName(raw: string | null | undefined): string {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!name) return "";
  /* Somebody's own mixed case is theirs. */
  if (/[a-z]/.test(name)) return name;

  return name.replace(/[^\s'’.-]+/g, (word) =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}
