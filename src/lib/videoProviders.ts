export type ProviderName = "veo";

export type ProviderPayload = {
  script: string;
  transcript: string;
  companyContext?: string;
  sourceVideoUrl?: string;
  extraPrompt?: string;
  sampleVideoUrl?: string;
  sampleVideoBase64?: string;
  durationSeconds?: number;
  targetDurationSeconds?: number;
};

export type ProviderResult = {
  videoUrl?: string;
  raw: unknown;
};

export async function generateVideo(
  _provider: ProviderName,
  payload: ProviderPayload,
): Promise<ProviderResult> {
  return generateVeoVideo(payload);
}

async function generateVeoVideo(payload: ProviderPayload): Promise<ProviderResult> {
  const { GoogleGenAI } = await import("@google/genai");
  const { randomUUID } = await import("crypto");
  const { promises: fs } = await import("fs");
  const { join } = await import("path");

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const model = process.env.VEO_MODEL ?? "veo-3.1-generate-preview";
  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildPrompt(payload);
  const pollIntervalMs = Number(process.env.VEO_POLL_INTERVAL_MS ?? 10000);
  const maxWaitMs = Number(process.env.VEO_MAX_WAIT_MS ?? 8 * 60 * 1000);
  
  // Build generation config
  const generateConfig: {
    model: string;
    prompt: string;
    config?: {
      numberOfVideos?: number;
      durationSeconds?: number;
      aspectRatio?: string;
    };
    image?: {
      imageBytes: string;
      mimeType: string;
    };
  } = {
    model,
    prompt,
  };

  // Set duration (valid values: 4, 6, 8 for Veo 3)
  const durationSeconds = payload.durationSeconds ?? 8;
  generateConfig.config = {
    numberOfVideos: 1,
    durationSeconds,
    aspectRatio: "9:16",
  };

  // Note: Veo's image parameter only accepts actual images (not videos)
  // For style guidance, include instructions in the prompt instead
  // The sampleVideoBase64 feature is disabled as Veo doesn't support video-to-video generation

  console.log("Starting Veo video generation...");
  console.log("Config:", JSON.stringify({ ...generateConfig, image: generateConfig.image ? "[base64 data]" : undefined }, null, 2));
  const startedAt = Date.now();
  
  let operation;
  try {
    operation = await ai.models.generateVideos(generateConfig);
    console.log("Veo operation started:", operation.name);
  } catch (err) {
    console.error("Veo generateVideos failed:", err);
    throw new Error(`Veo API error: ${err instanceof Error ? err.message : String(err)}`);
  }

  while (!operation.done) {
    if (Date.now() - startedAt > maxWaitMs) {
      throw new Error(
        `Veo generation timed out after ${Math.round(maxWaitMs / 1000)}s.`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    operation = await ai.operations.getVideosOperation({ operation });
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    console.log(`Polling Veo operation [${elapsed}s elapsed], done: ${operation.done}`);
  }

  const video = operation.response?.generatedVideos?.[0]?.video;
  if (!video) {
    console.log("No video generated, response:", JSON.stringify(operation.response, null, 2));
    throw new Error("Veo did not return a video. Check the prompt or try again.");
  }

  console.log("Video generated, downloading...");
  let downloadPath = join("/tmp", `veo-${randomUUID()}.mp4`);
  await ai.files.download({ file: video, downloadPath });
  let fileBuffer = await fs.readFile(downloadPath);
  await fs.unlink(downloadPath);
  console.log("Video downloaded, size:", fileBuffer.length);

  // If target duration is longer than base clip, extend the video
  const targetDuration = payload.targetDurationSeconds ?? durationSeconds;
  let currentDuration = durationSeconds;

  // Skip extension for now - just use the base video
  // Extension can cause memory issues with large videos
  const extensionCount = 0;

  // Save video to public folder
  const outputFilename = `veo-output-${randomUUID()}.mp4`;
  const outputPath = join(process.cwd(), "public", "videos", outputFilename);
  
  // Ensure videos directory exists
  const videosDir = join(process.cwd(), "public", "videos");
  await fs.mkdir(videosDir, { recursive: true });
  
  // Write the final video directly from buffer (no base64 conversion)
  await fs.writeFile(outputPath, fileBuffer);
  console.log("Video saved to:", outputPath);
  
  const videoUrl = `/videos/${outputFilename}`;
  return {
    videoUrl,
    raw: {
      name: operation.name,
      done: operation.done,
      response: operation.response ?? null,
      extensionsApplied: extensionCount,
      finalDurationEstimate: currentDuration,
      targetDurationRequested: targetDuration,
    },
  };
}

function buildPrompt(payload: ProviderPayload) {
  const base = payload.script || payload.transcript;
  const extra = payload.extraPrompt?.trim();

  let prompt = base;

  // Note: When sampleVideoBase64 is provided, it's passed as the image parameter
  // to the API for style/format reference, so we don't need to mention it in the prompt

  if (extra) {
    prompt += `\n\nAdditional direction:\n${extra}`;
  }

  return prompt;
}
