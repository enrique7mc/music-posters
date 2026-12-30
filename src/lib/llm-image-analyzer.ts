import { Artist } from '@/types';
import { generateText, isNonRetryableLlmError, LLM_LABELS, LlmProvider } from './llm';
import { parseLineupResponse } from './llm-response-parser';

/**
 * LLM image analysis for festival posters (Gemini or Claude, no OCR)
 * Uses vision-first approach with few-shot prompting
 */

const FEW_SHOT_PROMPT = `You are an expert at analyzing music festival posters and extracting performing artists.

EXAMPLES to guide your analysis:

Example 1 - Clean Poster:
Image shows large text "BEYONCÉ" at top, medium "SZA" below, small "Arlo Parks" at bottom
Output: [
  {"name": "Beyoncé", "weight": 10, "tier": "headliner", "reasoning": "Largest text, top position"},
  {"name": "SZA", "weight": 7, "tier": "sub-headliner", "reasoning": "Medium text, upper-middle"},
  {"name": "Arlo Parks", "weight": 3, "tier": "undercard", "reasoning": "Small text, bottom"}
]

Example 2 - Merged Text:
Image shows "BAD BUNNYTAME IMPALA" (no spaces), "21 Savage" below
Output: [
  {"name": "Bad Bunny", "weight": 9, "tier": "headliner", "reasoning": "Large merged text, top"},
  {"name": "Tame Impala", "weight": 9, "tier": "headliner", "reasoning": "Large merged text, top"},
  {"name": "21 Savage", "weight": 6, "tier": "mid-tier", "reasoning": "Medium text, middle"}
]

Example 3 - Poster Noise:
Image shows "COACHELLA 2025" (festival name), "APRIL 12-14" (dates), "Travis Scott" (artist), "TICKETS ON SALE FRI" (info)
Output: [
  {"name": "Travis Scott", "weight": 10, "tier": "headliner", "reasoning": "Only artist, large text"}
]

NOW ANALYZE THIS FESTIVAL POSTER:

INSTRUCTIONS:
1. Identify all performing artists/bands listed on the poster
2. Rank them by visual prominence:
   - Font size (larger = more important)
   - Position (top/center = more important)
   - Styling (bold, color, effects)
3. Assign weight score:
   - 10: Main headliner (largest, top billing)
   - 8-9: Co-headliners (large text, prominent)
   - 6-7: Sub-headliners (medium text, upper tier)
   - 4-5: Mid-tier acts (medium-small text, middle)
   - 1-3: Undercard (small text, bottom/sides)
4. Assign tier category:
   - "headliner" for weight 8-10
   - "sub-headliner" for weight 6-7
   - "mid-tier" for weight 4-5
   - "undercard" for weight 1-3

EXCLUDE (these are NOT artists):
- Festival names (Coachella, Lollapalooza, Bonnaroo, etc.)
- Dates and times (any date format, time stamps)
- Locations and venues
- "Tickets", "VIP", "Presale", "On Sale", "General Admission"
- "Presented by", "Sponsored by", sponsor names
- Stage names ("Main Stage", "Sahara Tent")
- Generic words ("Festival", "Music", "Live", "Tour", "World Tour")
- Website URLs, social media handles
- Age restrictions ("18+", "21+", "All Ages")
- Amenities ("Food", "Drinks", "Parking", "Camping")

HANDLING EDGE CASES:
- If text is merged (no spaces between artists), separate them intelligently
- If unsure about a name, include it with lower weight and explain in reasoning
- If dates are part of artist names (e.g., "88rising"), keep them
- Sort output by weight descending (highest weight first)

Also extract the event or festival name from the poster (e.g., "Coachella 2025", "Lollapalooza 2024"). Include the year if visible.

Return ONLY a valid JSON object with this exact format:
{
  "eventName": "Festival Name 2025",
  "artists": [
    {
      "name": "Exact Artist Name",
      "weight": 8,
      "tier": "headliner",
      "reasoning": "Brief explanation of weight"
    }
  ]
}

If no event name is visible, set "eventName" to "".

Be precise with artist spellings. No additional text, only the JSON object.`;

/**
 * Analyzes a festival poster image with the given LLM
 * @param imageBuffer - Buffer containing the image data
 * @param mimeType - MIME type of the image (e.g., 'image/jpeg', 'image/png', 'image/webp')
 * @param provider - Which LLM to call
 * @returns Object with artists array and the raw LLM response
 */
async function analyzeImageWithLlm(
  imageBuffer: Buffer,
  mimeType: string,
  provider: LlmProvider
): Promise<{ artists: Artist[]; rawText: string; eventName?: string }> {
  const label = LLM_LABELS[provider];
  try {
    console.log(`[${label}] Analyzing poster image...`);
    const responseText = await generateText(provider, {
      prompt: FEW_SHOT_PROMPT,
      image: { data: imageBuffer, mimeType },
    });
    console.log(`[${label}] Raw response:`, responseText);

    const parsed = parseLineupResponse(responseText);

    console.log(`[${label}] Extracted ${parsed.artists.length} artists`);
    console.log(`[${label}] Artists:`, parsed.artists);
    console.log(`[${label}] Event name:`, parsed.eventName || '(none)');

    return {
      artists: parsed.artists,
      rawText: responseText,
      eventName: parsed.eventName,
    };
  } catch (error) {
    console.error(`[${label}] Error analyzing image:`, error);
    // Keep the SDK error as `cause` so retry logic can read its HTTP status
    throw new Error(
      `${label} analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      { cause: error }
    );
  }
}

/**
 * Retry logic with exponential backoff for API failures
 */
export async function analyzeImageWithLlmRetry(
  imageBuffer: Buffer,
  mimeType: string,
  provider: LlmProvider,
  maxRetries: number = 3
): Promise<{ artists: Artist[]; rawText: string; eventName?: string }> {
  const label = LLM_LABELS[provider];
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[${label}] Analysis attempt ${attempt}/${maxRetries}`);
      const result = await analyzeImageWithLlm(imageBuffer, mimeType, provider);

      // Validate result
      if (!result.artists || result.artists.length === 0) {
        throw new Error('No artists found in response');
      }

      return result;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Unknown error');
      console.error(`[${label}] Attempt ${attempt} failed:`, lastError.message);

      if (isNonRetryableLlmError(error)) {
        console.error(`[${label}] Non-retryable error, skipping remaining attempts`);
        break;
      }

      if (attempt < maxRetries) {
        // Exponential backoff: 2^attempt seconds
        const waitTime = Math.pow(2, attempt) * 1000;
        console.log(`[${label}] Retrying in ${waitTime}ms...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
      }
    }
  }

  throw new Error(`${label} analysis failed after ${maxRetries} attempts: ${lastError?.message}`);
}
