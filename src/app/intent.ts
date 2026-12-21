/** "Open this record", "start a new one", or "copy this one", handed to a
 *  screen from the header search, the + New menu or a customer's own list
 *  of documents. `n` changes on every request, so asking twice for the same
 *  thing still acts twice.
 *
 *  "copy" carries the id of the document to copy. It is a request to the
 *  screen that OWNS that document type, deliberately: the copy's number is
 *  drawn from the series on the server, and that draw has one
 *  implementation. */
export interface Intent {
  kind: "open" | "new" | "copy";
  id?: string;
  n: number;
}
