import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Converts a string to Sentence Case with Turkish support.
 */
export function toSentenceCase(str: string): string {
  if (!str) return str;
  const trimmed = str.trim();
  if (trimmed.length === 0) return str;
  const lower = trimmed.toLocaleLowerCase('tr-TR');
  return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
}

/**
 * Converts a string to Title Case with Turkish support.
 * Example: "a36 ekran değişimi" -> "A36 Ekran Değişimi"
 */
export function toTitleCase(str: string): string {
  if (!str) return str;
  return str
    .trim()
    .split(/\s+/)
    .map(word => {
      if (!word) return "";
      const lower = word.toLocaleLowerCase('tr-TR');
      return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
    })
    .join(" ");
}

/**
 * Formats a name string: First Name(s) in Title Case, Last Name in UPPER CASE.
 * Example: "enes başar" -> "Enes BAŞAR"
 */
export function formatName(str: string): string {
  if (!str) return str;
  const parts = str.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].toLocaleUpperCase('tr-TR');

  const lastName = parts.pop()?.toLocaleUpperCase('tr-TR') || "";
  const firstNames = parts.map(name => {
    const lower = name.toLocaleLowerCase('tr-TR');
    return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
  }).join(" ");

  return `${firstNames} ${lastName}`;
}

/**
 * Normalizes text for Turkish-friendly, case-insensitive search.
 * Eliminates 'i', 'İ', 'ı', 'I' and Turkish diacritic discrepancies.
 */
export function normalizeSearchText(text?: string | null): string {
  if (!text) return "";
  return text
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr-TR")
    .replace(/i̇/g, "i")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .trim();
}

const COMPATIBILITY_ATTRIBUTE_KEYS = [
  "compatibility",
  "compatibleModels",
  "uyumluModeller",
  "uyumlu_modeller",
  "uyumluluk",
  "models",
] as const;

const IGNORED_SEARCH_ATTRIBUTE_KEYS = new Set(["currency"]);

function parseProductAttributes(attributes: unknown): Record<string, unknown> | null {
  if (!attributes) return null;
  if (typeof attributes === "string") {
    try {
      const parsed = JSON.parse(attributes);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof attributes === "object" && !Array.isArray(attributes)) {
    return attributes as Record<string, unknown>;
  }
  return null;
}

/**
 * Extracts a displayable compatible-models string from a product's JSON attributes.
 */
export function getProductCompatibility(product: any): string {
  const attrs = parseProductAttributes(product?.attributes);
  if (!attrs) return "";

  for (const key of COMPATIBILITY_ATTRIBUTE_KEYS) {
    const val = attrs[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
    if (Array.isArray(val) && val.length > 0) {
      const joined = val
        .map((v) => String(v ?? "").trim())
        .filter(Boolean)
        .join(", ");
      if (joined) return joined;
    }
  }

  return "";
}

function getSearchableProductTexts(product: any, options: { includeCodes?: boolean } = {}): string[] {
  const { includeCodes = true } = options;
  const parts: string[] = [];
  if (!product) return parts;

  if (product.name) parts.push(String(product.name));
  if (includeCodes && product.sku) parts.push(String(product.sku));
  if (includeCodes && product.barcode) parts.push(String(product.barcode));
  if (product.description) parts.push(String(product.description));
  if (product.category?.name) parts.push(String(product.category.name));

  if (product.deviceInfo) {
    if (includeCodes && product.deviceInfo.imei) parts.push(String(product.deviceInfo.imei));
    if (includeCodes && product.deviceInfo.serialNumber) parts.push(String(product.deviceInfo.serialNumber));
    if (product.deviceInfo.color) parts.push(String(product.deviceInfo.color));
    if (product.deviceInfo.capacity) parts.push(String(product.deviceInfo.capacity));
  }

  const compat = getProductCompatibility(product);
  if (compat) parts.push(compat);

  const attrs = parseProductAttributes(product.attributes);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (IGNORED_SEARCH_ATTRIBUTE_KEYS.has(key) || val == null || typeof val === "boolean") continue;
      if (typeof val === "string" && val.trim()) {
        parts.push(val);
      } else if (Array.isArray(val)) {
        const joined = val.map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
        if (joined) parts.push(joined);
      }
    }
  }

  return parts;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesCompactWithBoundary(compactText: string, compactQuery: string): boolean {
  if (!compactQuery || compactQuery.length < 3) return false;
  let idx = compactText.indexOf(compactQuery);
  const endsWithDigit = /\d$/.test(compactQuery);
  while (idx !== -1) {
    const afterChar = compactText[idx + compactQuery.length] || "";
    // Avoid matching "smart90" when searching "smart 9"
    if (!endsWithDigit || !/\d/.test(afterChar)) {
      return true;
    }
    idx = compactText.indexOf(compactQuery, idx + 1);
  }
  return false;
}

function matchesTokenInText(text: string, token: string): boolean {
  if (!token) return true;
  if (/^\d+$/.test(token)) {
    // Pure numeric token (e.g. "9" or "13") must not match inside "3900" or "19"
    const regex = new RegExp(`(?:^|[^0-9])${escapeRegExp(token)}(?:$|[^0-9])`);
    return regex.test(text);
  }
  if (token.length === 1) {
    const regex = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(token)}(?:$|[^a-z0-9])`);
    return regex.test(text);
  }
  return text.includes(token);
}

/**
 * Matches a product against a user search query using Turkish normalization across
 * core product fields and JSON attributes (including compatible models).
 */
export function matchesProductSearch(product: any, query?: string | null): boolean {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return true;

  const allParts = getSearchableProductTexts(product, { includeCodes: true })
    .map((text) => normalizeSearchText(text))
    .filter(Boolean);

  if (allParts.some((part) => part.includes(normQuery))) {
    return true;
  }

  const compactQuery = normQuery.replace(/[\s\-_./]+/g, "");
  const textParts = getSearchableProductTexts(product, { includeCodes: false })
    .map((text) => normalizeSearchText(text))
    .filter(Boolean);

  if (compactQuery.length >= 3) {
    if (textParts.some((part) => matchesCompactWithBoundary(part.replace(/[\s\-_./]+/g, ""), compactQuery))) {
      return true;
    }
  }

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const combinedText = textParts.join(" ");
    return tokens.every((token) => matchesTokenInText(combinedText, token));
  }

  return false;
}

/**
 * Serializes Prisma objects for Next.js Server Components to Client Components.
 * Handles Dates, Decimals, and recursive objects/arrays.
 */
export function serializePrisma<T>(data: T): any {
  if (data === null || data === undefined) return data;

  // Handle Date
  if (data instanceof Date) {
    return data.toISOString();
  }

  // Handle Prisma Decimal / Decimal.js
  if (typeof data === "object" && data !== null) {
    if (typeof (data as any).toNumber === "function") {
      return Number((data as any).toNumber());
    }
    // Deep check for Decimal.js-like structure
    if ('d' in data && 'e' in data && 's' in data && Array.isArray((data as any).d)) {
      // Use valueOf if available, otherwise reconstruct
      if (typeof (data as any).valueOf === "function") {
        const val = (data as any).valueOf();
        return typeof val === "number" ? val : Number(val);
      }
    }
  }

  // Handle Array
  if (Array.isArray(data)) {
    return data.map((item) => serializePrisma(item));
  }

  // Handle Objects recursively
  if (typeof data === "object" && data !== null) {
    const obj: any = {};
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        obj[key] = serializePrisma((data as any)[key]);
      }
    }
    return obj;
  }

  return data;
}

/**
 * Formats a 10-digit phone number to +90 (5XX) XXX XX XX
 * Example: 5431234567 -> +90 (543) 123 45 67
 */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  let cleaned = phone.replace(/\D/g, "");
  if (cleaned.startsWith("90")) cleaned = cleaned.substring(2);
  if (cleaned.startsWith("0")) cleaned = cleaned.substring(1);
  cleaned = cleaned.substring(0, 10);

  if (cleaned.length < 10) return phone;
  const part1 = cleaned.substring(0, 3);
  const part2 = cleaned.substring(3, 6);
  const part3 = cleaned.substring(6, 10);
  return `+90 (${part1}) ${part2} ${part3}`;
}

/**
 * Formats a number or string to Turkish currency format (1.234,56)
 * @param amount Number or string to format
 * @param showSymbol Whether to include ₺ symbol
 */
export function formatCurrency(amount: number | string | null | undefined, showSymbol: boolean = false): string {
  if (amount === null || amount === undefined || amount === "") return showSymbol ? "₺0" : "0,00";
  const num = typeof amount === "string" ? parseFloat(amount.replace(",", ".")) : amount;
  if (isNaN(num)) return showSymbol ? "₺0" : "0,00";

  const formatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);

  return showSymbol ? `₺${formatted}` : formatted;
}

/**
 * Parses a numeric string back to a standard number.
 * Intelligent enough to handle both Turkish (1.234,56) and International (1,234.56) formats,
 * or simple inputs with either a dot or a comma as a decimal separator.
 */
export function parseCurrency(value: string | number): number {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return value;

  let str = value.trim();
  if (!str) return 0;

  // Remove currency symbols
  str = str.replace(/[₺$€\s]/g, "");

  // If it has both . and ,
  if (str.includes(".") && str.includes(",")) {
    const lastDot = str.lastIndexOf(".");
    const lastComma = str.lastIndexOf(",");

    if (lastComma > lastDot) {
      // Turkish format: 1.234,56
      str = str.replace(/\./g, "").replace(",", ".");
    } else {
      // International format: 1,234.56
      str = str.replace(/,/g, "");
    }
  } else if (str.includes(",")) {
    // Only comma: 1234,56 or 1.234 (comma as thousand)
    // In Turkish context, comma is almost always decimal.
    // However, if there are multiple commas, they are thousand separators
    const commaCount = (str.match(/,/g) || []).length;
    if (commaCount > 1) {
      str = str.replace(/,/g, "");
    } else {
      // Single comma: 1234,56 -> 1234.56
      // But wait! If it's something like "1,000", is it 1 or 1000?
      // Heuristic: if exactly 3 digits after comma, and no dots elsewhere, 
      // check if it's > 999. Usually, we treat single comma as decimal in TR.
      str = str.replace(",", ".");
    }
  } else if (str.includes(".")) {
    // Only dot: 1.234 or 1234.56
    const dotCount = (str.match(/\./g) || []).length;
    if (dotCount > 1) {
      // 1.000.000 -> thousand separators
      str = str.replace(/\./g, "");
    } else {
      // Single dot: 1.234 OR 1.23
      const parts = str.split(".");
      const decimals = parts[1];

      // IMPROVED HEURISTIC: 
      // In International format, a single dot is ALWAYS a decimal.
      // In Turkish format, a single dot can be a thousand separator (1.000).
      // If we see exactly 3 zeros or digits after a dot, it might be a thousand separator.
      // BUT if the number is small (like 5.500), it's more likely 5.5 in a financial context.
      // Or if the user typed it in a field that expects USD.

      // Let's be safer: if it's 1.000, 2.000 etc., it's ambiguous.
      // But if it's 1.234, it's 1234.
      // If it's 1.23, it's 1.23.

      if (decimals.length === 3) {
        // Heuristic: If it's something like "1.000" and the first part is 1-3 digits,
        // it's likely a thousand separator in Turkish context.
        // HOWEVER, if it's "14.000" it's still ambiguous.
        // Let's only treat it as thousand separator if the number is >= 1000 and has no other dots.
        // Actually, the most reliable way in the absence of locale is to check the number of digits.
        const firstPart = parts[0];
        if (firstPart.length >= 1 && firstPart.length <= 3) {
          str = str.replace(/\./g, "");
        }
      }
    }
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : Math.round(num * 100) / 100;
}

/**
 * Gets initials from a name (max 2 characters).
 */
export function getInitials(name: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toLocaleUpperCase('tr-TR');
  return (parts[0][0] + parts[parts.length - 1][0]).toLocaleUpperCase('tr-TR');
}

/**
 * Returns a deterministic tailwind background color based on a string.
 */
export function getDeterministicColor(name: string): string {
  const colors = [
    "bg-blue-500", "bg-emerald-500", "bg-rose-500", "bg-amber-500",
    "bg-violet-500", "bg-cyan-500", "bg-orange-500", "bg-fuchsia-500",
    "bg-indigo-500", "bg-teal-500"
  ];
  if (!name) return colors[0];
  const charCodeSum = name.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return colors[charCodeSum % colors.length];
}
