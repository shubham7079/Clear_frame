import { GoogleGenAI } from '@google/genai';
import type { RawGeminiDetection, WatermarkRegion } from '../src/lib/types';
import { mergeDetectedRegions, type FrameDetectionBatch } from '../src/lib/videoMath';

let sharedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your API key in Settings > Secrets to run automatic AI watermark detection, or draw watermark regions manually.'
    );
  }
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 25000,
      },
    });
  }
  return sharedClient;
}

const DETECTION_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      frameIndex: {
        type: 'integer',
        description: 'Zero-based index of the video frame image where the watermark appears.',
      },
      label: {
        type: 'string',
        description: 'Concise 2-4 word label describing the watermark, logo, or overlay text.',
      },
      category: {
        type: 'string',
        enum: ['logo', 'text', 'timestamp', 'banner', 'ticker', 'other'],
        description: 'Category of the overlaid watermark.',
      },
      box_2d: {
        type: 'array',
        items: { type: 'number' },
        description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized to 0..1000.',
      },
      confidence: {
        type: 'number',
        description: 'Detection confidence from 0.0 to 1.0.',
      },
    },
    required: ['frameIndex', 'label', 'category', 'box_2d', 'confidence'],
  },
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RawFrameDetection extends RawGeminiDetection {
  frameIndex: number;
}

export async function detectWatermarksAcrossFrames(
  frames: Array<{ timestamp: number; base64: string }>,
  totalDuration: number
): Promise<WatermarkRegion[]> {
  if (frames.length === 0) {
    return [];
  }

  const ai = getGeminiClient();

  // Send up to 10 compact frames in a single API call to minimize latency and request quota usage
  const batchSize = 10;
  const perFrameResults: FrameDetectionBatch[] = frames.map((f) => ({
    timestamp: f.timestamp,
    detections: [],
  }));

  for (let start = 0; start < frames.length; start += batchSize) {
    const slice = frames.slice(start, start + batchSize);
    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];

    inputBlocks.push({
      type: 'text',
      text:
        `Analyze the following ${slice.length} video frame(s) (indexed 0 to ${slice.length - 1}) and locate ALL superimposed watermarks, studio logos, channel bugs, corner copyright stamps, date/time recording overlays, promotional banners, "PREVIEW"/"SAMPLE" text badges, and scrolling tickers.\n` +
        `Do NOT mark normal scene objects, buildings, sky, or people.\n` +
        `Return tight bounding boxes [ymin, xmin, ymax, xmax] normalized from 0 to 1000, referencing each local frameIndex (0..${slice.length - 1}). Include any translucent box or border surrounding the watermark text.`,
    });

    slice.forEach((frame, localIdx) => {
      inputBlocks.push({
        type: 'text',
        text: `Frame index ${localIdx} (at ${frame.timestamp.toFixed(1)}s):`,
      });
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: frame.base64,
      });
    });

    let lastError: Error | null = null;
    let parsedItems: RawFrameDetection[] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'You are a precision video restoration vision detector. Identify superimposed watermarks, logos, timestamps, and text badges with tight bounding boxes.',
          input: inputBlocks,
          generation_config: { thinking_level: 'minimal' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DETECTION_SCHEMA,
          },
          store: false,
        });

        const rawText = interaction.output_text?.trim() || '[]';
        const data = JSON.parse(rawText);
        if (Array.isArray(data)) {
          parsedItems = data as RawFrameDetection[];
        }
        lastError = null;
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        lastError = new Error(message);
        const isQuota = /RESOURCE_EXHAUSTED|429|Rate limit/i.test(message);
        const isTransient = !isQuota && /503|500|overloaded|ECONNRESET/i.test(message);
        if (attempt === 0 && isTransient) {
          await sleep(1000);
          continue;
        }
        break;
      }
    }

    if (lastError) {
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(lastError.message)) {
        throw new Error(
          'Gemini API key was rejected. Please verify your GEMINI_API_KEY in Settings > Secrets.'
        );
      }
      if (/RESOURCE_EXHAUSTED|429|Rate limit/i.test(lastError.message)) {
        throw new Error(
          'AI detection rate limit reached on the current API tier. Wait for quota reset or upgrade in Settings > Secrets — meanwhile, you can draw and remove watermark boxes manually.'
        );
      }
      throw new Error(`AI watermark detection failed: ${lastError.message}`);
    }

    for (const item of parsedItems) {
      const localIdx = Number(item.frameIndex);
      if (
        Number.isInteger(localIdx) &&
        localIdx >= 0 &&
        localIdx < slice.length &&
        Array.isArray(item.box_2d) &&
        item.box_2d.length === 4
      ) {
        const globalIdx = start + localIdx;
        perFrameResults[globalIdx].detections.push({
          label: item.label || 'Watermark',
          category: item.category || 'logo',
          box_2d: item.box_2d as [number, number, number, number],
          confidence: typeof item.confidence === 'number' ? item.confidence : 0.85,
        });
      }
    }
  }

  return mergeDetectedRegions(perFrameResults, totalDuration, 0.25);
}
