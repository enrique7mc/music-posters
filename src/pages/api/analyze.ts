import { NextApiRequest, NextApiResponse } from 'next';
import formidable, { Fields, Files } from 'formidable';
import fs from 'fs';
import { analyzeImage } from '@/lib/ocr';
import { analyzeImageWithLlmRetry } from '@/lib/llm-image-analyzer';
import { analyzeImageHybrid } from '@/lib/hybrid-analyzer';
import { isAuthenticatedOrDev } from '@/lib/auth';
import { ANALYSIS_PROVIDER_LABELS } from '@/lib/constants';
import { isDevModeAvailable, getDevConfig } from '@/lib/dev-mode';
import { mockVisionArtists, mockRankedArtists } from '@/lib/mock-data';
import { AnalysisProvider, AnalyzeResponse } from '@/types';
import { applyRateLimit, RateLimitPresets } from '@/lib/rate-limit';
import { validateImageFile, ALLOWED_IMAGE_MIME_TYPES } from '@/lib/validation';

export const config = {
  api: {
    bodyParser: false, // Disable default body parser for file uploads
  },
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Apply rate limiting (5 requests per minute for expensive image analysis)
  if (applyRateLimit(req, res, RateLimitPresets.strict())) {
    return; // Rate limit exceeded, response already sent
  }

  // Check authentication
  if (!isAuthenticatedOrDev(req)) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  let tempFilePath: string | undefined;

  try {
    const form = formidable({
      maxFileSize: 10 * 1024 * 1024, // 10MB max
      keepExtensions: true,
    });

    const [fields, files] = await new Promise<[Fields, Files]>((resolve, reject) => {
      form.parse(req, (err, fields, files) => {
        if (err) reject(err);
        else resolve([fields, files]);
      });
    });

    const imageFile = files.image?.[0];

    if (!imageFile) {
      return res.status(400).json({ error: 'No image file provided' });
    }

    tempFilePath = imageFile.filepath;

    // Read the image file
    const imageBuffer = fs.readFileSync(tempFilePath);

    // Validate file type and size using magic bytes
    console.log('[Analyze API] Validating file type and size...');
    const validation = await validateImageFile(imageBuffer);
    if (!validation.isValid) {
      return res.status(400).json({
        error: validation.error || 'Invalid file',
        allowedTypes: ALLOWED_IMAGE_MIME_TYPES,
      });
    }

    console.log(`[Analyze API] File validation passed. Detected type: ${validation.detectedType}`);

    // Check if we should use mock data (dev config takes precedence, then env var)
    const devConfig = isDevModeAvailable() ? getDevConfig() : null;
    const useMockData = devConfig?.mockAnalysis ?? false;
    const mockDelayMs = devConfig?.mockDelayMs ?? 0;

    // Determine which analysis provider to use
    const configured = process.env.IMAGE_ANALYSIS_PROVIDER || 'vision';
    // An unknown value (a typo) runs Vision, so report Vision to the client too
    const provider = (
      Object.hasOwn(ANALYSIS_PROVIDER_LABELS, configured) ? configured : 'vision'
    ) as AnalysisProvider;

    console.log(`[Analyze API] Using provider: ${provider}`);
    if (useMockData) {
      console.log('[DEV MODE] Mock analysis enabled - returning mock data');
    }

    let result: { artists: any[]; rawText: string; eventName?: string };

    if (useMockData) {
      // Return mock data instead of calling real APIs
      const mockArtists = ['gemini', 'claude', 'hybrid'].includes(provider)
        ? mockRankedArtists
        : mockVisionArtists;

      // Apply configurable delay
      if (mockDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, mockDelayMs));
      }

      result = {
        artists: mockArtists,
        rawText: mockArtists.map((a) => a.name).join('\n'),
        eventName: 'Summer Fest 2025',
      };
      console.log(`[DEV MODE] Returning ${mockArtists.length} mock artists (${provider} style)`);
    } else if (provider === 'hybrid') {
      // Use Hybrid Mode: Vision OCR + the LLM_PROVIDER model
      console.log('[Analyze API] Analyzing with Hybrid Mode (Vision + LLM)...');
      result = await analyzeImageHybrid(imageBuffer, imageFile.mimetype ?? 'image/jpeg');
    } else if (provider === 'gemini' || provider === 'claude') {
      // Send the image alone to that LLM
      console.log(`[Analyze API] Analyzing with ${provider}...`);
      result = await analyzeImageWithLlmRetry(
        imageBuffer,
        imageFile.mimetype ?? 'image/jpeg',
        provider
      );
    } else {
      // Use Google Cloud Vision (default)
      console.log('[Analyze API] Analyzing with Vision API...');
      result = await analyzeImage(imageBuffer);
    }

    // Generate a thumbnail version of the poster for playlist cover (300x300)
    // This is stored in sessionStorage and later used to create the playlist cover
    let posterThumbnail: string | undefined;
    try {
      const sharp = (await import('sharp')).default;
      const thumbnailBuffer = await sharp(imageBuffer)
        .resize(300, 300, { fit: 'cover', position: 'center' })
        .jpeg({ quality: 80 })
        .toBuffer();
      posterThumbnail = thumbnailBuffer.toString('base64');
      console.log(`Generated poster thumbnail: ${thumbnailBuffer.length} bytes`);
    } catch (thumbnailError) {
      console.error('Failed to generate poster thumbnail:', thumbnailError);
      // Non-critical error, continue without thumbnail
    }

    // Validate and pass through event name
    const eventName =
      typeof result.eventName === 'string' && result.eventName.trim().length > 0
        ? result.eventName.trim()
        : undefined;
    console.log('[Analyze API] Extracted event name:', eventName || '(none)');

    // Return result with provider information
    const response: AnalyzeResponse = {
      artists: result.artists,
      rawText: result.rawText,
      provider,
      posterThumbnail, // Optional: base64 thumbnail for playlist cover
      eventName,
    };

    // Log extracted artists for debugging
    console.log(`\n=== IMAGE ANALYSIS COMPLETE (Provider: ${provider}) ===`);
    console.log(`Total artists extracted: ${result.artists.length}`);
    if ((provider === 'gemini' || provider === 'claude') && result.artists.some((a) => a.weight)) {
      console.log('\nArtists (sorted by weight):');
      const sorted = [...result.artists].sort((a, b) => (b.weight || 0) - (a.weight || 0));
      sorted.forEach((artist, index) => {
        const weightStr = artist.weight
          ? ` [Weight: ${artist.weight}/10, Tier: ${artist.tier}]`
          : '';
        console.log(`${index + 1}. ${artist.name}${weightStr}`);
      });
    } else {
      console.log('\nArtists:');
      result.artists.forEach((artist, index) => {
        console.log(`${index + 1}. ${artist.name}`);
      });
    }
    console.log('=== END IMAGE ANALYSIS ===\n');

    res.status(200).json(response);
  } catch (error: any) {
    console.error('Error analyzing image:', error);
    res.status(500).json({
      error: error.message || 'Failed to analyze image',
    });
  } finally {
    if (tempFilePath) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch (cleanupError) {
        console.error('Failed to delete temporary upload:', cleanupError);
      }
    }
  }
}
