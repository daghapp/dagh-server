// ─────────────────────────────────────────
// Legal-context screening
// ─────────────────────────────────────────
// The generic moderation endpoint answers "is this harmful?". It cannot answer
// "is this legal claim about Ghanaian land, rent or citizenship correct?", and a
// confidently wrong statutory claim is exactly the failure mode this community
// is meant to avoid. This classifier adds a second, deterministic layer:
//
//   - which statutory framework a post invokes (Land Act 1036, Rent Act 220, …)
//   - whether it makes an assertive claim rather than merely mentioning it
//
// A REVIEW result never rejects a post by itself. It routes the post to the
// admin queue with a label naming the framework, so a human can check the claim
// against the statute. Being wrong here should cost a review, not a voice.

export interface LegalFramework {
  key: string;
  label: string;
  patterns: RegExp[];
}

export const LEGAL_FRAMEWORKS: LegalFramework[] = [
  {
    key: "LAND_ACT_1036",
    label: "Land Act, 2020 (Act 1036)",
    patterns: [
      /\bland act\b/i,
      /\bact\s*(?:no\.?\s*)?1036\b/i,
      /\bland title\b/i,
      /\btitle certificate\b/i,
      /\bgelis\b/i,
      /\blands commission\b/i,
      /\bsite plan\b/i,
      /\bindenture\b/i,
    ],
  },
  {
    key: "RENT_ACT_220",
    label: "Rent Act, 1963 (Act 220)",
    patterns: [
      /\brent act\b/i,
      /\bact\s*(?:no\.?\s*)?220\b/i,
      /\badvance rent\b/i,
      /\brent advance\b/i,
      /\blandlord\b/i,
      /\btenant\b/i,
    ],
  },
  {
    key: "DATA_PROTECTION_843",
    label: "Data Protection Act, 2012 (Act 843)",
    patterns: [/\bdata protection\b/i, /\bact\s*(?:no\.?\s*)?843\b/i, /\bpersonal data\b/i],
  },
  {
    key: "CITIZENSHIP",
    label: "Citizenship Act / dual citizenship",
    patterns: [
      /\bdual citizenship\b/i,
      /\bcitizenship act\b/i,
      /\bright to abode\b/i,
      /\bghanaian citizen\b/i,
      /\bnon-citizen ghanaian\b/i,
    ],
  },
  {
    key: "BUSINESS_REGISTRATION",
    label: "Companies Act / business registration",
    patterns: [
      /\bcompanies act\b/i,
      /\bregistrar general\b/i,
      /\bbusiness registration\b/i,
      /\bregister(?:ing)? a company\b/i,
      /\boffice of the registrar\b/i,
    ],
  },
];

/**
 * Language that turns a topic into a claim. "The Land Act says X" is a claim to
 * check; "I am reading the Land Act" is not.
 */
const ASSERTION_PATTERNS: RegExp[] = [
  /\b(?:the law|the act|act\s*\d+|land act|rent act)\s+(?:says|requires|allows|forbids|prohibits|mandates)\b/i,
  /\b(?:is|are|was|were)\s+(?:illegal|legal|required|mandatory|prohibited)\b/i,
  /\b(?:guaranteed?|guarantees|always|never|cannot|must|no need|100%|certain)\b/i,
  /\b(?:is|are)\s+(?:valid|invalid|binding|enforceable)\b/i,
  /\b(?:ensures?|proves?|confirms?)\b/i,
  /\b(?:maximum|minimum|cap|limit)\b.{0,30}\b(?:month|year|ghs|cedi)/i,
  /\b\d+\s*(?:months?|years?)\b.{0,30}\b(?:advance|rent|deposit)/i,
  /\b(?:title|ownership)\s+(?:is|has been|was)\s+(?:clear|verified|confirmed|clean)\b/i,
];

/** Specific figures or document references deserve a human check. */
const SPECIFIC_DETAIL_PATTERNS: RegExp[] = [
  /\b\d+\s*(?:months?|years?)\b/i,
  /\bact\s*(?:no\.?\s*)?\d{2,4}\b/i,
  /\bGHS?\s?[\d,]+/i,
  /\b(?:section|s\.)\s*\d+/i,
];

export type LegalRisk = "NONE" | "INFO" | "REVIEW";

export interface LegalContextResult {
  risk: LegalRisk;
  frameworks: Array<{ key: string; label: string }>;
  labels: string[];
  reasons: string[];
}

export function classifyLegalContext(text: string): LegalContextResult {
  const matched = LEGAL_FRAMEWORKS.filter((framework) =>
    framework.patterns.some((pattern) => pattern.test(text)),
  );
  if (matched.length === 0) {
    return { risk: "NONE", frameworks: [], labels: [], reasons: [] };
  }

  const frameworks = matched.map(({ key, label }) => ({ key, label }));
  const labels = ["LEGAL_CONTEXT", ...matched.map((f) => `LEGAL_CONTEXT_${f.key}`)];
  const reasons: string[] = [];

  const asserts = ASSERTION_PATTERNS.some((pattern) => pattern.test(text));
  const specific = SPECIFIC_DETAIL_PATTERNS.some((pattern) => pattern.test(text));
  if (asserts) reasons.push("ASSERTIVE_LEGAL_CLAIM");
  if (specific) reasons.push("SPECIFIC_LEGAL_DETAIL");

  const risk: LegalRisk = asserts ? "REVIEW" : specific ? "INFO" : "INFO";
  if (risk === "REVIEW") labels.push("LEGAL_REVIEW_REQUIRED");

  return { risk, frameworks, labels, reasons };
}
