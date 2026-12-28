import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { normalizeSearchText } from "@/lib/utils";

function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function escapeSqlRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NORMALIZE_SQL = (expr: string) => `
  REPLACE(
    LOWER(
      TRANSLATE(
        ${expr},
        'İIıĞÜŞÖÇğüşöç',
        'iiigusocgusoc'
      )
    ),
    chr(775),
    ''
  )
`;

const TEXT_ONLY_PRODUCT_SEARCH_SQL = Prisma.raw(
  NORMALIZE_SQL(`
    COALESCE(p."name", '') || ' ' ||
    COALESCE(p."description", '') || ' ' ||
    COALESCE(c."name", '') || ' ' ||
    COALESCE(p."attributes"->>'compatibility', '') || ' ' ||
    COALESCE(p."attributes"->>'compatibleModels', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumluModeller', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumlu_modeller', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumluluk', '') || ' ' ||
    COALESCE(p."attributes"->>'models', '') || ' ' ||
    COALESCE(p."attributes"->>'oemNo', '') || ' ' ||
    COALESCE(p."attributes"->>'brand', '') || ' ' ||
    COALESCE(p."attributes"->>'deviceBrand', '') || ' ' ||
    COALESCE(p."attributes"->>'deviceModel', '') || ' ' ||
    COALESCE(p."attributes"->>'model', '') || ' ' ||
    COALESCE(p."attributes"->>'color', '') || ' ' ||
    COALESCE(p."attributes"->>'capacity', '') || ' ' ||
    COALESCE(p."attributes"->>'quality', '')
  `)
);

const ALL_FIELDS_PRODUCT_SEARCH_SQL = Prisma.raw(
  NORMALIZE_SQL(`
    COALESCE(p."name", '') || ' ' ||
    COALESCE(p."sku", '') || ' ' ||
    COALESCE(p."barcode", '') || ' ' ||
    COALESCE(p."description", '') || ' ' ||
    COALESCE(c."name", '') || ' ' ||
    COALESCE(p."attributes"->>'compatibility', '') || ' ' ||
    COALESCE(p."attributes"->>'compatibleModels', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumluModeller', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumlu_modeller', '') || ' ' ||
    COALESCE(p."attributes"->>'uyumluluk', '') || ' ' ||
    COALESCE(p."attributes"->>'models', '') || ' ' ||
    COALESCE(p."attributes"->>'oemNo', '') || ' ' ||
    COALESCE(p."attributes"->>'brand', '') || ' ' ||
    COALESCE(p."attributes"->>'deviceBrand', '') || ' ' ||
    COALESCE(p."attributes"->>'deviceModel', '') || ' ' ||
    COALESCE(p."attributes"->>'model', '') || ' ' ||
    COALESCE(p."attributes"->>'color', '') || ' ' ||
    COALESCE(p."attributes"->>'capacity', '') || ' ' ||
    COALESCE(p."attributes"->>'quality', '')
  `)
);

export function buildTurkishProductQueryVariants(rawQuery: string, minLength = 1): string[] {
  const rawTrimmed = rawQuery.trim();
  if (!rawTrimmed) return [];

  return Array.from(
    new Set([
      rawTrimmed,
      rawTrimmed.toLowerCase(),
      rawTrimmed.toUpperCase(),
      rawTrimmed.toLocaleLowerCase("tr-TR"),
      rawTrimmed.toLocaleUpperCase("tr-TR"),
      rawTrimmed.replace(/i/g, "ı").replace(/İ/g, "I"),
      rawTrimmed.replace(/ı/g, "i").replace(/I/g, "İ"),
      rawTrimmed.replace(/i/g, "İ"),
      rawTrimmed.replace(/ı/g, "I"),
    ])
  ).filter((v) => v.length >= minLength);
}

/**
 * Finds product IDs whose core fields, category, or JSON attributes (including compatible models)
 * match the normalized search tokens in PostgreSQL.
 */
export async function findProductIdsMatchingQuery(
  shopId: string,
  rawQuery: string,
  includeDeleted = false
): Promise<string[]> {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery || !shopId) return [];

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  // 1. Tam ifade kontrolü (name, uyumluModeller, sku, barcode vb.)
  const fullPhrasePattern = `%${escapeSqlLikePattern(normQuery)}%`;
  const fullPhraseClause = Prisma.sql`${ALL_FIELDS_PRODUCT_SEARCH_SQL} LIKE ${fullPhrasePattern} ESCAPE '\\'`;

  let matchClause: Prisma.Sql = fullPhraseClause;

  if (tokens.length > 1) {
    // 2. Çok kelimeli aramada:
    // - Boşluksuz birleşik eşleşme (örn. "smart 6" -> "smart6", ancak "smart60" değil)
    // - Veya SKU/barkod hariç metin alanlarında tüm kelimelerin AND ile eşleşmesi
    //   ve rakam/tek-karakter tokenlarda kelime/rakam sınırı uygulanması (6 -> hot60i veya 566 ile eşleşmez)
    const compactQuery = normQuery.replace(/[\s\-_./]+/g, "");
    const compactRegex = /\d$/.test(compactQuery)
      ? `${escapeSqlRegex(compactQuery)}([^0-9]|$)`
      : escapeSqlRegex(compactQuery);

    const tokenClauses = tokens.map((token) => {
      if (/^\d+$/.test(token)) {
        const regexPattern = `(^|[^0-9])${escapeSqlRegex(token)}([^0-9]|$)`;
        return Prisma.sql`${TEXT_ONLY_PRODUCT_SEARCH_SQL} ~ ${regexPattern}`;
      }
      if (token.length === 1) {
        const regexPattern = `(^|[^a-z0-9])${escapeSqlRegex(token)}([^a-z0-9]|$)`;
        return Prisma.sql`${TEXT_ONLY_PRODUCT_SEARCH_SQL} ~ ${regexPattern}`;
      }
      const pattern = `%${escapeSqlLikePattern(token)}%`;
      return Prisma.sql`${TEXT_ONLY_PRODUCT_SEARCH_SQL} LIKE ${pattern} ESCAPE '\\'`;
    });

    const tokensAndClause = Prisma.sql`(${Prisma.join(tokenClauses, " AND ")})`;

    if (compactQuery.length >= 3) {
      const compactClause = Prisma.sql`REGEXP_REPLACE(${TEXT_ONLY_PRODUCT_SEARCH_SQL}, '[\\s\\-_./]+', '', 'g') ~ ${compactRegex}`;
      matchClause = Prisma.sql`(${fullPhraseClause} OR ${compactClause} OR ${tokensAndClause})`;
    } else {
      matchClause = Prisma.sql`(${fullPhraseClause} OR ${tokensAndClause})`;
    }
  } else if (/^\d+$/.test(tokens[0])) {
    const regexPattern = `(^|[^0-9])${escapeSqlRegex(tokens[0])}([^0-9]|$)`;
    matchClause = Prisma.sql`(${fullPhraseClause} OR ${TEXT_ONLY_PRODUCT_SEARCH_SQL} ~ ${regexPattern})`;
  }

  const deletedClause = includeDeleted ? Prisma.empty : Prisma.sql`AND p."isDeleted" = false`;

  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT p."id"
    FROM "Product" p
    LEFT JOIN "Category" c ON c."id" = p."categoryId"
    WHERE p."shopId" = ${shopId}
      ${deletedClause}
      AND ${matchClause}
    ORDER BY p."createdAt" DESC
  `);

  return rows.map((row) => row.id);
}

/**
 * Builds shared Prisma `OR` conditions covering Turkish character variants,
 * core fields, device fields, category name, and JSON attributes (including compatible models).
 */
export async function buildProductSearchOrConditions(
  shopId: string,
  rawQuery: string,
  options?: { minLength?: number; includeDeleted?: boolean }
): Promise<Prisma.ProductWhereInput[]> {
  const minLength = options?.minLength ?? 1;
  const queryVariants = buildTurkishProductQueryVariants(rawQuery, minLength);
  if (queryVariants.length === 0) return [];

  const matchedIds = await findProductIdsMatchingQuery(
    shopId,
    rawQuery,
    options?.includeDeleted ?? false
  );

  const orConditions: Prisma.ProductWhereInput[] = [];
  for (const q of queryVariants) {
    orConditions.push(
      { name: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
      { barcode: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { category: { name: { contains: q, mode: "insensitive" } } },
      { deviceInfo: { color: { contains: q, mode: "insensitive" } } },
      { deviceInfo: { capacity: { contains: q, mode: "insensitive" } } },
      { deviceInfo: { serialNumber: { contains: q, mode: "insensitive" } } },
      { deviceInfo: { imei: { contains: q, mode: "insensitive" } } }
    );
  }

  if (matchedIds.length > 0) {
    orConditions.push({ id: { in: matchedIds } });
  }

  return orConditions;
}
