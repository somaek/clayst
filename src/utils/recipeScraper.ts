export interface ScrapedRecipeResult {
  title: string | null;
  ingredients: string[];
  method: 'json-ld' | 'microdata' | 'text-heuristic' | 'none';
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  frac12: '1/2',
  frac14: '1/4',
  frac34: '3/4',
  frac13: '1/3',
  frac23: '2/3',
  frac18: '1/8',
  frac38: '3/8',
  frac58: '5/8',
  frac78: '7/8',
  deg: '°',
  ndash: '–',
  mdash: '—',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  hellip: '...',
  trade: '™',
  reg: '®',
  copy: '©',
};

/**
 * Decodes HTML entities and strips HTML tags into clean single-line plain text.
 */
export function cleanHtmlText(raw: string): string {
  if (!raw) return '';
  const withoutTags = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const decoded = withoutTags
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z0-9]+);/g, (full, name) => {
      const lower = name.toLowerCase();
      return lower in NAMED_ENTITIES ? NAMED_ENTITIES[lower] : full;
    });

  return decoded
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cleans an individual ingredient line (removes checkboxes, leading bullets, excessive spaces).
 */
export function cleanIngredientLine(raw: string): string {
  const cleaned = cleanHtmlText(raw)
    .replace(/^[\s☐☑✓✔✗✘•▪◦‣⁃*–—-]+/, '')
    .replace(/^\(\s*\)\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

function dedupeIngredientLines(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of lines) {
    const line = cleanIngredientLine(raw);
    if (!line || line.length < 2 || line.length > 220) continue;
    // Skip lines that are just section sub-headers like "For the sauce:"
    if (/^(for the|ingredients|instructions|directions|method|notes|equipment|garnish)\b.*:?$/i.test(line) && line.endsWith(':')) {
      continue;
    }
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

function isRecipeSchemaType(typeVal: unknown): boolean {
  if (typeof typeVal === 'string') {
    return (
      typeVal.toLowerCase() === 'recipe' ||
      typeVal.toLowerCase().endsWith('/recipe') ||
      typeVal.toLowerCase().endsWith(':recipe')
    );
  }
  if (Array.isArray(typeVal)) {
    return typeVal.some((item) => isRecipeSchemaType(item));
  }
  return false;
}

function extractRecipeNodeFromJsonLd(node: unknown): {
  title: string | null;
  ingredients: string[];
} | null {
  if (!node || typeof node !== 'object') return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractRecipeNodeFromJsonLd(item);
      if (found && found.ingredients.length > 0) return found;
    }
    return null;
  }

  const obj = node as Record<string, unknown>;

  if (isRecipeSchemaType(obj['@type'])) {
    const rawIngr = obj.recipeIngredient ?? obj.ingredients;
    const extracted: string[] = [];

    if (Array.isArray(rawIngr)) {
      for (const item of rawIngr) {
        if (typeof item === 'string') {
          extracted.push(item);
        } else if (item && typeof item === 'object') {
          const itemObj = item as Record<string, unknown>;
          const text =
            typeof itemObj.text === 'string'
              ? itemObj.text
              : typeof itemObj.name === 'string'
              ? itemObj.name
              : '';
          if (text) extracted.push(text);
        }
      }
    } else if (typeof rawIngr === 'string') {
      extracted.push(...rawIngr.split(/\r?\n/));
    }

    const cleanList = dedupeIngredientLines(extracted);
    const rawName =
      typeof obj.name === 'string'
        ? obj.name
        : typeof obj.headline === 'string'
        ? obj.headline
        : '';
    const cleanTitle = cleanHtmlText(rawName) || null;

    if (cleanList.length > 0) {
      return { title: cleanTitle, ingredients: cleanList };
    }
  }

  // Check @graph or nested structures
  if (Array.isArray(obj['@graph'])) {
    const found = extractRecipeNodeFromJsonLd(obj['@graph']);
    if (found && found.ingredients.length > 0) return found;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const found = extractRecipeNodeFromJsonLd(val);
      if (found && found.ingredients.length > 0) return found;
    }
  }

  return null;
}

/**
 * Strips common site branding suffixes from page <title> tags.
 */
function cleanPageTitle(rawTitle: string): string | null {
  const base = cleanHtmlText(rawTitle);
  if (!base) return null;
  const stripped = base
    .replace(/\s+(?:\||-|–|—|•|::)\s+[^|\-–—•:]+$/, '')
    .replace(/\s+Recipe$/i, '')
    .trim();
  return stripped || base;
}

function extractFallbackHtmlTitle(html: string): string | null {
  const ogMatch =
    html.match(
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i
    );
  if (ogMatch?.[1]) {
    const cleaned = cleanPageTitle(ogMatch[1]);
    if (cleaned) return cleaned;
  }

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match?.[1]) {
    const cleaned = cleanPageTitle(h1Match[1]);
    if (cleaned) return cleaned;
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const cleaned = cleanPageTitle(titleMatch[1]);
    if (cleaned) return cleaned;
  }

  return null;
}

/**
 * Tier 2: Extracts ingredients from standard Microdata attributes and common recipe plugin classes.
 */
function extractFromMicrodataAndClasses(html: string): string[] {
  const results: string[] = [];

  // 1. itemprop="recipeIngredient" or itemprop="ingredients"
  const itempropRegex =
    /<([a-z0-9]+)\b[^>]*\bitemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = itempropRegex.exec(html)) !== null) {
    results.push(match[2]);
  }
  const dedupedMicrodata = dedupeIngredientLines(results);
  if (dedupedMicrodata.length >= 2) {
    return dedupedMicrodata;
  }

  // 2. Popular WordPress / recipe card plugin ingredient list items (WPRM, Tasty, Mediavine, etc.)
  const liClassRegex =
    /<li\b[^>]*\bclass=["'][^"']*(?:wprm-recipe-ingredient|tasty-recipes-ingredient|mv-create-ingredients|ersIngredients|ingredient-item|recipe-ingredient|structured-ingredients__list-item|mntl-structured-ingredients__list-item)[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  const classMatches: string[] = [];
  while ((match = liClassRegex.exec(html)) !== null) {
    classMatches.push(match[1]);
  }
  const dedupedClassLi = dedupeIngredientLines(classMatches);
  if (dedupedClassLi.length >= 2) {
    return dedupedClassLi;
  }

  // 3. Any container whose class/id mentions "ingredient" containing <li> items
  const containerRegex =
    /<(?:ul|ol|div|section)\b[^>]*(?:class|id)=["'][^"']*ingredient[^"']*["'][^>]*>([\s\S]*?)<\/(?:ul|ol|div|section)>/gi;
  const containerLiMatches: string[] = [];
  while ((match = containerRegex.exec(html)) !== null) {
    const inner = match[1];
    const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch: RegExpExecArray | null;
    while ((liMatch = liRegex.exec(inner)) !== null) {
      containerLiMatches.push(liMatch[1]);
    }
  }
  const dedupedContainer = dedupeIngredientLines(containerLiMatches);
  if (dedupedContainer.length >= 2) {
    return dedupedContainer;
  }

  return [];
}

// Classic culinary quantity & measurement patterns for deterministic Tier 3 extraction
const QUANTITY_PREFIX_REGEX =
  /^(?:about\s+|approx\.?\s+)?(?:\d+(?:\s+\d+\/\d+|\/\d+|\.\d+)?|\d+\s*[-–to]+\s*\d+|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|one|two|three|four|five|six|a\s+pinch|a\s+dash|a\s+handful|pinch\s+of|dash\s+of|juice\s+of|zest\s+of)\b/i;

const CULINARY_UNIT_REGEX =
  /\b(?:cups?|tbsp\.?|tablespoons?|tsp\.?|teaspoons?|oz\.?|ounces?|lbs?\.?|pounds?|g|grams?|kg|kilograms?|ml|milliliters?|l|liters?|cloves?|cans?|jars?|bunche?s?|sprigs?|stalks?|heads?|pinch(?:es)?|dash(?:es)?|slices?|pieces?|pkgs?\.?|packages?|packets?|sticks?|fillets?|breasts?|thighs?|quarts?|pints?|gallons?|drops?|sheets?|leaves)\b/i;

const INSTRUCTION_START_VERB_REGEX =
  /^(?:step\s*\d+|preheat|heat|bake|roast|boil|simmer|whisk|stir|combine|mix|pour|serve|meanwhile|in\s+a\s+(?:large|medium|small)|place\s+the|bring\s+to|transfer\s+to|cook\s+for|let\s+cool|remove\s+from|season\s+with\s+salt\s+and\s+serve|arrange\s+on|line\s+a|grease\s+a)\b/i;

const SECTION_START_HEADER_REGEX =
  /^(?:ingredients?|what\s+you(?:'ll|\s+will)\s+need|shopping\s+list)\s*:?$/i;

const SECTION_END_HEADER_REGEX =
  /^(?:instructions?|directions?|method|preparation|steps?|how\s+to\s+make(?:\s+it)?|recipe\s+notes?|notes?|nutrition(?:al)?\s*(?:info|information|facts)?|equipment|video|rate\s+this\s+recipe|leave\s+a\s+review)\s*:?$/i;

function looksLikeIngredientLine(line: string): boolean {
  if (!line || line.length < 3 || line.length > 140) return false;
  if (INSTRUCTION_START_VERB_REGEX.test(line)) return false;

  // Reject multi-sentence instruction paragraphs
  const sentencePeriods = (line.match(/\.\s+[A-Z]/g) || []).length;
  if (sentencePeriods >= 1 && line.length > 75) return false;

  if (QUANTITY_PREFIX_REGEX.test(line)) return true;
  if (CULINARY_UNIT_REGEX.test(line) && line.split(/\s+/).length <= 14) {
    return true;
  }
  if (
    /\b(?:to\s+taste|for\s+serving|for\s+garnish|freshly\s+ground|kosher\s+salt|olive\s+oil|black\s+pepper)\b/i.test(
      line
    ) &&
    line.split(/\s+/).length <= 12
  ) {
    return true;
  }
  return false;
}

/**
 * Tier 3: Deterministic text extractor for raw pasted recipe text or fallback HTML pages.
 * Can be called directly in the browser or on the server.
 */
export function extractIngredientsFromRawText(rawInput: string): {
  title: string | null;
  ingredients: string[];
} {
  if (!rawInput || !rawInput.trim()) {
    return { title: null, ingredients: [] };
  }

  // If the user pasted raw HTML source, run HTML extraction first
  if (/<script[^>]+application\/ld\+json/i.test(rawInput) || /<li\b/i.test(rawInput)) {
    const htmlParsed = scrapeRecipeFromHtml(rawInput);
    if (htmlParsed.ingredients.length > 0) {
      return {
        title: htmlParsed.title,
        ingredients: htmlParsed.ingredients,
      };
    }
  }

  // Convert block tags to newlines before stripping HTML
  const normalizedText = rawInput
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|header)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const rawLines = normalizedText
    .split(/\r?\n/)
    .map((l) => cleanIngredientLine(l))
    .filter(Boolean);

  // 1. Check if there is an explicit "Ingredients" section header
  let inIngredientsSection = false;
  const sectionedLines: string[] = [];

  for (const line of rawLines) {
    if (SECTION_START_HEADER_REGEX.test(line)) {
      inIngredientsSection = true;
      continue;
    }
    if (inIngredientsSection && SECTION_END_HEADER_REGEX.test(line)) {
      break;
    }
    if (inIngredientsSection) {
      // Skip sub-headings like "For the Dressing:"
      if (line.endsWith(':') && line.length < 45) continue;
      if (
        !INSTRUCTION_START_VERB_REGEX.test(line) &&
        line.length >= 2 &&
        line.length <= 150
      ) {
        sectionedLines.push(line);
      }
    }
  }

  const dedupedSection = dedupeIngredientLines(sectionedLines);
  if (dedupedSection.length >= 2) {
    return { title: null, ingredients: dedupedSection };
  }

  // 2. Otherwise, filter all lines using culinary quantity + unit pattern matching
  const heuristicLines = rawLines.filter((line) => looksLikeIngredientLine(line));
  const dedupedHeuristic = dedupeIngredientLines(heuristicLines);

  if (dedupedHeuristic.length > 0) {
    return { title: null, ingredients: dedupedHeuristic };
  }

  // 3. If the user pasted a short list of plain items (e.g. 2-25 short lines, no long sentences), keep them
  const shortLines = rawLines.filter(
    (line) =>
      line.length >= 2 &&
      line.length <= 80 &&
      !INSTRUCTION_START_VERB_REGEX.test(line) &&
      !SECTION_START_HEADER_REGEX.test(line) &&
      !SECTION_END_HEADER_REGEX.test(line)
  );
  return {
    title: null,
    ingredients: dedupeIngredientLines(shortLines.slice(0, 40)),
  };
}

/**
 * Full 3-tier deterministic recipe scraper from HTML content.
 */
export function scrapeRecipeFromHtml(html: string): ScrapedRecipeResult {
  if (!html || !html.trim()) {
    return { title: null, ingredients: [], method: 'none' };
  }

  const fallbackTitle = extractFallbackHtmlTitle(html);

  // Tier 1: Schema.org JSON-LD (<script type="application/ld+json">)
  const scriptRegex =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let scriptMatch: RegExpExecArray | null;
  while ((scriptMatch = scriptRegex.exec(html)) !== null) {
    const rawJson = scriptMatch[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const found = extractRecipeNodeFromJsonLd(parsed);
      if (found && found.ingredients.length > 0) {
        return {
          title: found.title || fallbackTitle,
          ingredients: found.ingredients,
          method: 'json-ld',
        };
      }
    } catch {
      // Some sites put unescaped control chars in JSON-LD; try sanitizing newlines inside strings
      try {
        const sanitized = rawJson.replace(/[\u0000-\u0019]+/g, ' ');
        const parsed = JSON.parse(sanitized);
        const found = extractRecipeNodeFromJsonLd(parsed);
        if (found && found.ingredients.length > 0) {
          return {
            title: found.title || fallbackTitle,
            ingredients: found.ingredients,
            method: 'json-ld',
          };
        }
      } catch {
        // Continue to next block or Tier 2
      }
    }
  }

  // Tier 2: Microdata & Recipe Plugin Selectors
  const microdataIngredients = extractFromMicrodataAndClasses(html);
  if (microdataIngredients.length > 0) {
    return {
      title: fallbackTitle,
      ingredients: microdataIngredients,
      method: 'microdata',
    };
  }

  // Tier 3: Text section & culinary measurement heuristics on visible body content
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : html;
  const textResult = extractIngredientsFromRawText(bodyHtml);
  if (textResult.ingredients.length >= 2) {
    return {
      title: textResult.title || fallbackTitle,
      ingredients: textResult.ingredients,
      method: 'text-heuristic',
    };
  }

  return {
    title: fallbackTitle,
    ingredients: [],
    method: 'none',
  };
}
