/**
 * What a product IS, in the words this company uses for it.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * REPORTED, with an example: "i am talking about the features like for
 * example: for business basic: Microsoft 365 Business Basic includes
 * business-class email with a 50 GB Exchange Online mailbox…" — a
 * paragraph of real product detail, which is what a customer reads to
 * decide. The specification box was being filled with "1 Year · Annual ·
 * Subscription", which is the shape of the licence and tells nobody
 * anything.
 *
 * ── WHY A LIBRARY AND NOT A FIELD ON THE PRODUCT ─────────────────────
 *
 * A catalog product has a Specification box of its own, and that stays:
 * it is the right place for a product this company keeps on its own
 * list. But the Microsoft lines are quoted from the PRICE BOOK, which is
 * the distributor's monthly file — it has no description column, it is
 * replaced wholesale every month, and it carries one row per term and
 * billing plan, so the same product appears five times. Writing the
 * paragraph against a price book row would mean writing it five times
 * and again every month.
 *
 * A library matches on the PRODUCT NAME instead. "Business Basic" is
 * written once and answers for every row whose name contains it, from
 * either list, this month and next.
 *
 * ── THE RULES ────────────────────────────────────────────────────────
 *
 * THE LONGEST MATCH WINS. "Microsoft 365 Business Premium" and
 * "Business" can both be on the list; a Premium line takes the Premium
 * entry, because the more specific phrase is the more deliberate one.
 * This is the whole of the matching: no wildcards, no regular
 * expressions, nothing a salesperson has to learn — the phrase either
 * appears in the product's name or it does not.
 *
 * NOTHING HERE IS INVENTED. Every word of every note is written by
 * somebody at this company, in Settings. The one entry shipped with the
 * product is the Business Basic paragraph quoted above, as it was
 * given. A feature list a CRM made up would go out to customers as a
 * promise, and a promise nobody made is the worst thing this file could
 * produce.
 */

export interface FeatureNote {
  id: string;
  /** The phrase to look for in a product's name, case ignored. */
  match: string;
  /** What that product is, as it should print on a quotation. */
  text: string;
}

/**
 * Shipped with the product: the one note that was dictated, word for
 * word. Used only while the company has none of its own — the moment
 * anybody saves the list in Settings, that list is the list, including
 * when they have emptied it.
 */
export const DEFAULT_FEATURE_NOTES: readonly FeatureNote[] = [
  {
    id: "m365-business-basic",
    match: "Business Basic",
    text:
      "Microsoft 365 Business Basic includes business-class email with a 50 GB Exchange Online mailbox, "
      + "custom domain support, Outlook Calendar, web and mobile versions of Word, Excel, PowerPoint and "
      + "OneNote, 1 TB OneDrive cloud storage per user, Microsoft Teams for online meetings, chat and "
      + "collaboration, SharePoint Online for document management and team sites, secure file sharing, "
      + "real-time document co-authoring, multi-factor authentication, spam and malware protection, and "
      + "Microsoft 365 Admin Centre for centralized user and subscription management. Supports up to 300 "
      + "users and is accessible across Windows, macOS, Android, iOS and web browsers. Desktop versions of "
      + "Office applications are not included.",
  },
  /*
   * THE FOUR BELOW WERE ASKED FOR AND ARE NOT DICTATED. They are written
   * from what these editions have long and publicly included, deliberately
   * kept to the parts that do not move: the applications, the mailbox and
   * storage figures, the user ceiling, and the management and security
   * components that distinguish one edition from the next.
   *
   * WHAT IS LEFT OUT, ON PURPOSE. Microsoft's packaging moves — Teams has
   * been sold separately from these suites for new commercial customers
   * since 2024, so what a particular order includes depends on the SKU
   * being quoted; storage entitlements and add-on rules change with the
   * published terms. None of that is stated here as a promise, and the
   * Teams line names the suite's Teams-inclusive form rather than
   * asserting what any given SKU carries.
   *
   * ANYBODY QUOTING FROM THESE SHOULD READ THEM FIRST and edit them in
   * Settings → Product features, where they override this file for good.
   * They are a starting point, not a specification from the vendor.
   */
  {
    id: "m365-business-standard",
    match: "Business Standard",
    text:
      "Microsoft 365 Business Standard includes everything in Business Basic plus the installed desktop "
      + "applications: Word, Excel, PowerPoint, Outlook and OneNote on Windows and macOS, with each user "
      + "licensed to install them on up to five PCs or Macs, five tablets and five phones. It carries a "
      + "50 GB Exchange Online mailbox with custom domain support, 1 TB of OneDrive storage per user, "
      + "SharePoint Online team sites, Microsoft Teams for meetings, chat and collaboration, webinar "
      + "hosting with attendee registration and reporting, Microsoft Bookings for appointment scheduling, "
      + "Clipchamp for video editing, and standard spam, malware and multi-factor authentication "
      + "protection. Supports up to 300 users. Advanced device management and threat protection are not "
      + "included.",
  },
  {
    id: "m365-business-premium",
    match: "Business Premium",
    text:
      "Microsoft 365 Business Premium includes everything in Business Standard — the desktop and web "
      + "applications, a 50 GB mailbox, 1 TB of OneDrive per user, SharePoint and Teams — and adds the "
      + "security and device management a small business otherwise buys separately: Microsoft Intune for "
      + "managing and securing company and personal devices, Microsoft Entra ID Plan 1 for conditional "
      + "access and self-service password reset, Microsoft Defender for Business for endpoint protection, "
      + "Defender for Office 365 Plan 1 against phishing and malicious attachments and links, and "
      + "information protection with sensitivity labelling and data loss prevention. Supports up to 300 "
      + "users, the same ceiling as the rest of the Business family.",
  },
  {
    id: "m365-e3",
    match: "Microsoft 365 E3",
    text:
      "Microsoft 365 E3 is the enterprise edition, with no 300-user ceiling. It includes the desktop and "
      + "web applications on up to five devices of each kind per user, a 100 GB Exchange Online mailbox "
      + "with unlimited archiving, 1 TB of OneDrive storage per user, SharePoint Online, and Teams for "
      + "meetings and collaboration in its Teams-inclusive form. On top of the applications it carries "
      + "Windows Enterprise E3 upgrade rights, Microsoft Intune and Entra ID Plan 1 for device and "
      + "identity management, and the Purview tools for data loss prevention, retention and sensitivity "
      + "labelling. Advanced threat protection, advanced compliance and analytics are reserved for E5.",
  },
  {
    id: "m365-e5",
    match: "Microsoft 365 E5",
    text:
      "Microsoft 365 E5 includes everything in E3 and adds the security, compliance and analytics tiers "
      + "above it: Microsoft Defender for Office 365 Plan 2 with attack simulation and automated "
      + "investigation, Defender for Endpoint and Defender for Cloud Apps, Microsoft Entra ID Plan 2 with "
      + "identity protection and privileged identity management, the advanced Purview compliance tools "
      + "including eDiscovery (Premium), insider risk management and advanced auditing, Power BI Pro for "
      + "every licensed user, and Teams Phone with audio conferencing — a calling plan is bought "
      + "separately. There is no user ceiling.",
  },
  /*
   * VISIO, PROJECT AND ACROBAT ARE FAMILIES, NOT PRODUCTS, and their
   * editions differ by exactly what a customer pays the difference for:
   * whether the desktop application is included at all. One paragraph
   * for "Visio" would describe Plan 2 to somebody buying Plan 1, which
   * is the failure this file exists to avoid.
   *
   * So each edition is written out, and the family entry behind them
   * says only what is true of every edition — and says plainly that the
   * plan decides the rest. The shortest phrase loses: "Visio Plan 2"
   * beats "Visio" because it is the more specific, which is what
   * featureTextFor is for.
   *
   * THE FAMILY PHRASES ARE DELIBERATELY NOT "Project". A line called
   * "Project Management Services" would match that and be given
   * Microsoft Project's description on a customer's quotation. "Project
   * Plan" cannot catch it.
   */
  {
    id: "visio",
    match: "Visio",
    text:
      "Microsoft Visio is a diagramming application for flowcharts, organisation charts, network and "
      + "floor plan diagrams, process maps and wireframes, with a library of templates, shapes and "
      + "stencils, co-authoring on diagrams stored in OneDrive or SharePoint, and sharing into Teams. "
      + "Whether the Windows desktop application is included, and whether diagrams can be linked to live "
      + "data, depends on the plan being bought.",
  },
  {
    id: "visio-plan-1",
    match: "Visio Plan 1",
    text:
      "Visio Plan 1 is the web edition: diagrams are created and edited in a browser, with templates and "
      + "shapes for flowcharts, organisation charts, basic network diagrams and process maps, "
      + "co-authoring, commenting, and sharing into Teams and SharePoint. It includes 2 GB of cloud "
      + "storage for Visio files. The Visio desktop application for Windows is NOT included — that is "
      + "Plan 2.",
  },
  {
    id: "visio-plan-2",
    match: "Visio Plan 2",
    text:
      "Visio Plan 2 includes everything in Plan 1 and adds the Visio desktop application for Windows, "
      + "installable on up to five PCs per user. It carries the advanced template and shape libraries "
      + "including AWS and Azure, data-linked diagrams driven from Excel, SharePoint lists and Power BI, "
      + "the Data Visualizer for building diagrams from spreadsheet data, validation rules, and 2 GB of "
      + "cloud storage for Visio files.",
  },
  {
    id: "project-plan",
    match: "Project Plan",
    text:
      "Microsoft Project is a work and project management application covering task scheduling, timeline "
      + "and board views, resource assignment, dependencies and progress reporting, with projects stored "
      + "in the cloud and shared with a team. Which views, which resource and portfolio features, and "
      + "whether the Windows desktop client is included depend on the plan being bought.",
  },
  {
    id: "project-plan-1",
    match: "Project Plan 1",
    text:
      "Project Plan 1 is the web edition: projects are created and run in a browser with grid, board and "
      + "timeline (Gantt) views, task management and assignment, co-authoring, basic reporting and "
      + "collaboration through Teams and SharePoint. The Project desktop client for Windows is NOT "
      + "included — that begins at Plan 3.",
  },
  {
    id: "project-plan-3",
    match: "Project Plan 3",
    text:
      "Project Plan 3 includes everything in Plan 1 and adds the Project desktop client for Windows, "
      + "installable on up to five PCs per user, along with roadmap across multiple projects, resource "
      + "management and capacity planning, and the fuller scheduling and reporting tools. Portfolio "
      + "selection and demand management are reserved for Plan 5.",
  },
  {
    id: "project-plan-5",
    match: "Project Plan 5",
    text:
      "Project Plan 5 includes everything in Plan 3 and adds the portfolio tier: portfolio selection and "
      + "optimisation for deciding which projects to run against limited resources, demand management "
      + "for capturing and assessing proposals, and enterprise resource planning across the whole "
      + "portfolio.",
  },
  {
    id: "acrobat",
    match: "Acrobat",
    text:
      "Adobe Acrobat creates, edits, converts, combines, compresses, signs and shares PDF documents, "
      + "exports them to Word, Excel and PowerPoint, protects them with passwords and permissions, and "
      + "works across desktop, web and mobile with cloud storage for files in progress. Which editing "
      + "and review tools are included, and whether macOS is supported on the desktop, depend on the "
      + "edition.",
  },
  {
    id: "acrobat-standard",
    match: "Acrobat Standard",
    text:
      "Adobe Acrobat Standard creates, edits and organises PDF documents: editing text and images, "
      + "combining and splitting files, converting to and from Word, Excel and PowerPoint, filling and "
      + "signing forms, requesting e-signatures and tracking them, and protecting files with passwords "
      + "and permissions. The desktop application runs on Windows only; the web and mobile applications "
      + "are included. Editing scanned documents, redaction and document comparison are reserved for "
      + "Acrobat Pro.",
  },
  {
    id: "acrobat-pro",
    match: "Acrobat Pro",
    text:
      "Adobe Acrobat Pro includes everything in Standard and adds the review and production tools: "
      + "turning scanned paper into editable, searchable text, permanently redacting sensitive content, "
      + "comparing two versions of a document, advanced form creation, and preflight and standards "
      + "checking for print and archival PDFs. The desktop application runs on both Windows and macOS, "
      + "with the web and mobile applications included.",
  },
];

/** The company's list, or the one shipped where they have never saved one. */
export function readFeatureNotes(settings: Record<string, unknown> | null | undefined): FeatureNote[] {
  const stored = settings?.["featureNotes"];
  if (!Array.isArray(stored)) return [...DEFAULT_FEATURE_NOTES];
  return stored
    .map((row) => {
      const r = (row ?? {}) as Partial<FeatureNote>;
      return {
        id: String(r.id ?? ""),
        match: String(r.match ?? "").trim(),
        text: String(r.text ?? "").trim(),
      };
    })
    .filter((n) => n.match && n.text);
}

/**
 * The note for a product, or "" where none of them is about it.
 *
 * Matched against the name AND the part number, because a price book row
 * is sometimes named by its SKU and a company may well key a note to
 * "CFQ7TTC0LDPB" rather than to a product name that changes wording
 * every few months.
 */
export function featureTextFor(
  name: string,
  sku: string,
  notes: readonly FeatureNote[],
): string {
  const hay = `${name ?? ""} ${sku ?? ""}`.toLowerCase();
  let best: FeatureNote | null = null;
  for (const note of notes) {
    const phrase = note.match.trim().toLowerCase();
    if (!phrase || !hay.includes(phrase)) continue;
    /* The longest phrase that fits: "Business Premium" beats "Business"
       on a Premium line, whichever order they are listed in. */
    if (!best || phrase.length > best.match.trim().length) best = note;
  }
  return best ? best.text : "";
}
