/**
 * DLP / NLP screening for listing text, reviews and moderated inquiry messages.
 *
 * The pipeline is deliberately deterministic: every message is checked by
 * regexes and scam-phrase rules before it is stored or indexed, and any match
 * is replaced with a labelled placeholder. The returned flags are persisted
 * alongside the sanitized text and written to the legal-handoff audit trail.
 */

export const DLP_FLAGS = {
  EMAIL: "EMAIL",
  PHONE_NUMBER: "PHONE_NUMBER",
  SOCIAL_HANDLE: "SOCIAL_HANDLE",
  PAYMENT_LINK: "PAYMENT_LINK",
  PAYMENT_CHANNEL: "PAYMENT_CHANNEL",
  EXTERNAL_LINK: "EXTERNAL_LINK",
  SCAM_PHRASE: "SCAM_PHRASE",
} as const;

export type DlpFlag = (typeof DLP_FLAGS)[keyof typeof DLP_FLAGS];

export interface DlpRedactionResult {
  /** Sanitized text safe to store/index. */
  text: string;
  /** Alias for consumers that name the field `redacted`. */
  redacted: string;
  /** Unique, stable flag names detected in the input. */
  flags: string[];
  changed: boolean;
}

const PAYMENT_HOSTS =
  /(?:paypal\.me|paypal\.com|paystack\.com|paystack\.co|flutterwave\.com|hubtel\.com|venmo\.com|cash\.app|wise\.com|revolut\.com|remitly\.com|westernunion\.com|moneygram\.com|bit\.ly|tinyurl\.com|linktr\.ee)/i;

const SOCIAL_HOSTS =
  /(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|t\.me|telegram\.me|instagram\.com|facebook\.com|fb\.com|tiktok\.com|snapchat\.com|twitter\.com|x\.com|linkedin\.com|threads\.net|imo\.im|wechat\.com)/i;

const SOCIAL_WORDS =
  /\b(?:whats\s?app|telegram|snapchat|instagram|insta|facebook|tiktok|twitter|linkedin|wechat|viber|signal|imo)\b/gi;

const PAYMENT_WORDS =
  /\b(?:paypal|paystack|flutterwave|hubtel|venmo|cash\s?app|zelle|western\s+union|moneygram|remitly|momo|mobile\s+money|bitcoin|crypto|usdt|btc|wallet\s+address)\b/gi;

const SCAM_PHRASES =
  /\b(?:send\s+(?:a\s+)?(?:deposit|cash|money|funds?)|advance\s+(?:fee|payment)|wire\s+transfer|gift\s+cards?|pay\s+(?:me\s+)?(?:directly|outside|off)|outside\s+(?:the\s+)?app|off[- ]?platform|bypass\s+(?:the\s+)?(?:app|checkout|fee|system)|avoid\s+(?:the\s+)?(?:service\s+)?fee|don'?t\s+(?:tell|inform|report)|do\s+not\s+(?:tell|inform|report)|guaranteed\s+(?:profit|returns?)|double\s+your\s+money|act\s+now|urgent\s+payment|claim\s+your\s+prize|secret\s+deal|under\s+the\s+table|no\s+need\s+to\s+(?:use|pay|checkout))\b/gi;

const PAYMENT_TRANSFER_PHRASE =
  /\b(?:send|pay|transfer)\s+(?:money|cash|deposit|fee|funds?|amount)\b/gi;

function replacePattern(
  input: string,
  pattern: RegExp,
  placeholder: string,
  flag: string,
  flags: Set<string>,
): string {
  return input.replace(pattern, () => {
    flags.add(flag);
    return placeholder;
  });
}

/**
 * Screen and redact free text. Email is processed before social handles so the
 * `@` in an email address is not half-captured as a handle.
 */
export function redactDlp(input: string | null | undefined): DlpRedactionResult {
  const original = typeof input === "string" ? input : "";
  const flags = new Set<string>();
  let text = original;

  // 1. URLs / links. Classify payment vs social vs generic external.
  text = text.replace(/https?:\/\/[^\s<>"'`]+/gi, (match) => {
    if (PAYMENT_HOSTS.test(match)) {
      flags.add(DLP_FLAGS.PAYMENT_LINK);
      return "[REDACTED_PAYMENT_LINK]";
    }
    if (SOCIAL_HOSTS.test(match)) {
      flags.add(DLP_FLAGS.SOCIAL_HANDLE);
      return "[REDACTED_SOCIAL_HANDLE]";
    }
    if (/(?:pay|payment|checkout|invoice|transfer|donate|deposit|momo)/i.test(match)) {
      flags.add(DLP_FLAGS.PAYMENT_LINK);
      return "[REDACTED_PAYMENT_LINK]";
    }
    flags.add(DLP_FLAGS.EXTERNAL_LINK);
    return "[REDACTED_LINK]";
  });

  // Also catch bare protocol-less payment/social short links.
  text = text.replace(/\b(?:wa\.me|t\.me|m\.me|paypal\.me|cash\.app)\/[^\s<>"']+/gi, (match) => {
    flags.add(SOCIAL_HOSTS.test(match) ? DLP_FLAGS.SOCIAL_HANDLE : DLP_FLAGS.PAYMENT_LINK);
    return SOCIAL_HOSTS.test(match) ? "[REDACTED_SOCIAL_HANDLE]" : "[REDACTED_PAYMENT_LINK]";
  });

  // 2. Email addresses.
  text = replacePattern(
    text,
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    "[REDACTED_EMAIL]",
    DLP_FLAGS.EMAIL,
    flags,
  );

  // 3. Phone numbers: Ghana local/international, E.164 and long digit runs.
  const phonePatterns: RegExp[] = [
    /(?:\+?233|0)[\s.-]?(?:\d[\s.-]?){9}\b/g,
    /\+\d{1,3}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){2,5}\d{2,4}\b/g,
    /(?<!\d)(?:\+?\d[\s().-]?){9,15}\d(?!\d)/g,
  ];
  for (const pattern of phonePatterns) {
    text = replacePattern(text, pattern, "[REDACTED_PHONE]", DLP_FLAGS.PHONE_NUMBER, flags);
  }

  // 4. @handles (after emails so no email local-parts are left).
  text = replacePattern(
    text,
    /(?<![\w.])@[A-Za-z][A-Za-z0-9_.]{2,}\b/g,
    "[REDACTED_SOCIAL_HANDLE]",
    DLP_FLAGS.SOCIAL_HANDLE,
    flags,
  );

  // 5. Named social platforms / WhatsApp phrasing, with optional handle token.
  text = text.replace(
    /\b(?:whats\s?app|telegram|snapchat|instagram|insta|facebook|tiktok|twitter|linkedin|wechat|viber|signal|imo)\b(?:\s*(?:me|us|at|on|via|:|-))?\s*[@:#]?[A-Za-z0-9_.-]{2,}?/gi,
    () => {
      flags.add(DLP_FLAGS.SOCIAL_HANDLE);
      return "[REDACTED_SOCIAL_HANDLE]";
    },
  );
  SOCIAL_WORDS.lastIndex = 0;
  if (SOCIAL_WORDS.test(text)) {
    flags.add(DLP_FLAGS.SOCIAL_HANDLE);
    SOCIAL_WORDS.lastIndex = 0;
    text = text.replace(SOCIAL_WORDS, "[REDACTED_SOCIAL_HANDLE]");
  }

  // 6. Payment providers/channels.
  PAYMENT_WORDS.lastIndex = 0;
  if (PAYMENT_WORDS.test(text)) {
    flags.add(DLP_FLAGS.PAYMENT_CHANNEL);
    flags.add(DLP_FLAGS.PAYMENT_LINK);
    PAYMENT_WORDS.lastIndex = 0;
    text = text.replace(PAYMENT_WORDS, "[REDACTED_PAYMENT_LINK]");
  }

  // 7. Transfer requests and scam phrasing.
  text = replacePattern(
    text,
    PAYMENT_TRANSFER_PHRASE,
    "[REDACTED_PAYMENT_REQUEST]",
    DLP_FLAGS.PAYMENT_LINK,
    flags,
  );
  text = replacePattern(text, SCAM_PHRASES, "[REDACTED_SCAM_PHRASE]", DLP_FLAGS.SCAM_PHRASE, flags);

  return {
    text,
    redacted: text,
    flags: [...flags],
    changed: text !== original,
  };
}

export interface ListingTextScreen {
  title: string;
  description: string;
  flags: string[];
}

/** Screen listing title + description before indexing. */
export function screenListingText(
  title: string | null | undefined,
  description: string | null | undefined,
): ListingTextScreen {
  const titleResult = redactDlp(title ?? "");
  const descriptionResult = redactDlp(description ?? "");
  return {
    title: titleResult.text,
    description: descriptionResult.text,
    flags: [...new Set([...titleResult.flags, ...descriptionResult.flags])],
  };
}

/** True when the text contains any direct-contact or off-platform payment cue. */
export function containsContactLeak(input: string | null | undefined): boolean {
  return redactDlp(input).flags.length > 0;
}
