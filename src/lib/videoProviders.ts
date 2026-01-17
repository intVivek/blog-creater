export type ProviderName = "veo" | "higgsfield";

export type ProviderPayload = {
  script: string;
  transcript: string;
  companyContext?: string;
  sourceVideoUrl?: string;
  extraPrompt?: string;
  themePrompt?: string;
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
  provider: ProviderName,
  payload: ProviderPayload,
): Promise<ProviderResult> {
  if (provider === "higgsfield") {
    return generateHiggsFieldVideo(payload);
  }
  return generateVeoVideo(payload);
}

async function generateVeoVideo(payload: ProviderPayload): Promise<ProviderResult> {
  const { GoogleGenAI } = await import("@google/genai");
  const { randomUUID } = await import("crypto");
  const { promises: fs } = await import("fs");
  const { join } = await import("path");
  const { exec } = await import("child_process");
  const { promisify } = await import("util");
  const execAsync = promisify(exec);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const model = process.env.VEO_MODEL ?? "veo-3.1-generate-preview";
  const ai = new GoogleGenAI({ apiKey });
  const basePrompt = buildPrompt(payload);
  const pollIntervalMs = Number(process.env.VEO_POLL_INTERVAL_MS ?? 10000);
  const maxWaitMs = Number(process.env.VEO_MAX_WAIT_MS ?? 8 * 60 * 1000);

  // Generate single 8-second video (Veo max per clip)
  const clipDuration = 8;
  const targetDuration = 8; // Fixed 8 seconds
  const numChunks = 1;

  console.log(`Target duration: ${targetDuration}s, generating ${numChunks} chunk(s) of ${clipDuration}s each`);

  const videosDir = join(process.cwd(), "public", "videos");
  const tempDir = join("/tmp", `veo-${randomUUID()}`);
  await fs.mkdir(videosDir, { recursive: true });
  await fs.mkdir(tempDir, { recursive: true });

  // Split the script/transcript into chunks for each video segment
  const scriptLines = basePrompt.split('\n').filter(line => line.trim());
  const linesPerChunk = Math.ceil(scriptLines.length / numChunks);

  // Prepare chunk prompts
  const chunkPrompts: string[] = [];
  for (let i = 0; i < numChunks; i++) {
    const chunkStart = i * linesPerChunk;
    const chunkEnd = Math.min((i + 1) * linesPerChunk, scriptLines.length);
    const chunkScript = scriptLines.slice(chunkStart, chunkEnd).join('\n');
    
    // Add context about which part of the video this is
    let chunkPrompt = chunkScript;
    if (numChunks > 1) {
      if (i === 0) {
        chunkPrompt = `Beginning of video. ${chunkScript}`;
      } else if (i === numChunks - 1) {
        chunkPrompt = `Conclusion of video. ${chunkScript}`;
      } else {
        chunkPrompt = `Continuation of video (part ${i + 1}). ${chunkScript}`;
      }
    }
    chunkPrompts.push(chunkPrompt);
  }

  const startedAt = Date.now();

  // Generate a single chunk (helper function)
  async function generateChunk(index: number, prompt: string): Promise<string> {
    console.log(`Starting chunk ${index + 1}/${numChunks}...`);

    const generateConfig = {
      model,
      prompt,
      config: {
        numberOfVideos: 1,
        durationSeconds: clipDuration,
        aspectRatio: "9:16",
      },
    };

    let operation;
    try {
      operation = await ai.models.generateVideos(generateConfig);
      console.log(`Chunk ${index + 1} operation started:`, operation.name);
    } catch (err) {
      console.error(`Chunk ${index + 1} generation failed:`, err);
      throw new Error(`Veo API error on chunk ${index + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Poll until complete
    while (!operation.done) {
      if (Date.now() - startedAt > maxWaitMs) {
        throw new Error(`Veo generation timed out after ${Math.round(maxWaitMs / 1000)}s.`);
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      operation = await ai.operations.getVideosOperation({ operation });
      const elapsed = Math.round((Date.now() - startedAt) / 1000);
      console.log(`Polling chunk ${index + 1} [${elapsed}s elapsed], done: ${operation.done}`);
    }

    const video = operation.response?.generatedVideos?.[0]?.video;
    if (!video) {
      console.log(`No video for chunk ${index + 1}, response:`, JSON.stringify(operation.response, null, 2));
      throw new Error(`Veo did not return video for chunk ${index + 1}.`);
    }

    // Download chunk - use index for proper ordering
    const chunkPath = join(tempDir, `chunk-${String(index).padStart(3, '0')}.mp4`);
    await ai.files.download({ file: video, downloadPath: chunkPath });
    console.log(`Chunk ${index + 1} downloaded: ${chunkPath}`);
    return chunkPath;
  }

  // Generate all chunks sequentially to avoid rate limits
  console.log(`Generating ${numChunks} chunks sequentially...`);
  const chunkPaths: string[] = [];
  for (let i = 0; i < chunkPrompts.length; i++) {
    const chunkPath = await generateChunk(i, chunkPrompts[i]);
    chunkPaths.push(chunkPath);
  }

  // If only one chunk, just move it to output
  const outputFilename = `veo-output-${randomUUID()}.mp4`;
  const outputPath = join(videosDir, outputFilename);

  if (chunkPaths.length === 1) {
    await fs.rename(chunkPaths[0], outputPath);
    console.log("Single chunk, no stitching needed");
  } else {
    // Stitch chunks together using FFmpeg
    console.log(`Stitching ${chunkPaths.length} chunks with FFmpeg...`);
    
    // Create concat file for FFmpeg
    const concatListPath = join(tempDir, "concat.txt");
    const concatContent = chunkPaths.map(p => `file '${p}'`).join('\n');
    await fs.writeFile(concatListPath, concatContent);

    try {
      // Use FFmpeg to concatenate videos with crossfade transitions
      // Each crossfade is 0.5 seconds for smooth transitions
      const crossfadeDuration = 0.5;
      
      if (chunkPaths.length === 2) {
        // Simple case: 2 videos with one crossfade
        const ffmpegCmd = `ffmpeg -y -i "${chunkPaths[0]}" -i "${chunkPaths[1]}" -filter_complex "[0:v][1:v]xfade=transition=fade:duration=${crossfadeDuration}:offset=${clipDuration - crossfadeDuration}[v];[0:a][1:a]acrossfade=d=${crossfadeDuration}[a]" -map "[v]" -map "[a]" "${outputPath}"`;
        console.log("Running FFmpeg with crossfade...");
        await execAsync(ffmpegCmd);
      } else {
        // Multiple videos: build complex filter for chain of crossfades
        let filterComplex = "";
        let currentVideo = "0:v";
        let currentAudio = "0:a";
        let offset = clipDuration - crossfadeDuration;
        
        for (let i = 1; i < chunkPaths.length; i++) {
          const outVideo = i === chunkPaths.length - 1 ? "[v]" : `[v${i}]`;
          const outAudio = i === chunkPaths.length - 1 ? "[a]" : `[a${i}]`;
          
          filterComplex += `[${currentVideo}][${i}:v]xfade=transition=fade:duration=${crossfadeDuration}:offset=${offset}${outVideo};`;
          filterComplex += `[${currentAudio}][${i}:a]acrossfade=d=${crossfadeDuration}${outAudio};`;
          
          currentVideo = `v${i}`;
          currentAudio = `a${i}`;
          offset += clipDuration - crossfadeDuration;
        }
        
        // Remove trailing semicolon
        filterComplex = filterComplex.slice(0, -1);
        
        const inputs = chunkPaths.map(p => `-i "${p}"`).join(" ");
        const ffmpegCmd = `ffmpeg -y ${inputs} -filter_complex "${filterComplex}" -map "[v]" -map "[a]" "${outputPath}"`;
        console.log("Running FFmpeg with crossfades...");
        await execAsync(ffmpegCmd);
      }
      console.log("FFmpeg stitching complete");
    } catch (err) {
      console.error("FFmpeg crossfade failed, trying simple concat:", err);
      // Fallback: simple concat without transitions
      try {
        const ffmpegCmd = `ffmpeg -y -f concat -safe 0 -i "${concatListPath}" -c copy "${outputPath}"`;
        await execAsync(ffmpegCmd);
        console.log("FFmpeg simple concat complete");
      } catch {
        // Last resort: just use the first chunk
        await fs.rename(chunkPaths[0], outputPath);
        console.log("FFmpeg failed, using first chunk only");
      }
    }

    // Clean up chunk files
    for (const chunkPath of chunkPaths) {
      try {
        await fs.unlink(chunkPath);
      } catch {
        // Ignore
      }
    }
  }

  // Clean up temp directory
  try {
    await fs.rmdir(tempDir);
  } catch {
    // Ignore
  }

  const finalDuration = chunkPaths.length * clipDuration;
  console.log(`Video saved to: ${outputPath} (~${finalDuration}s)`);

  const videoUrl = `/videos/${outputFilename}`;
  return {
    videoUrl,
    raw: {
      chunksGenerated: chunkPaths.length,
      finalDurationEstimate: finalDuration,
      targetDurationRequested: targetDuration,
    },
  };
}

/**
 * HiggsField flow: Generate video directly using HiggsField API (similar to Veo)
 */
async function generateHiggsFieldVideo(payload: ProviderPayload): Promise<ProviderResult> {
  const { randomUUID } = await import("crypto");
  const { promises: fs } = await import("fs");
  const { join } = await import("path");

  const keyId = process.env.HIGGSFIELD_KEY_ID;
  const secret = process.env.HIGGSFIELD_SECRET;
  
  if (!keyId || !secret) {
    throw new Error("HIGGSFIELD_KEY_ID or HIGGSFIELD_SECRET is not configured.");
  }

  const baseUrl = process.env.HIGGSFIELD_API_URL || "https://api.higgsfield.ai";
  const pollIntervalMs = Number(process.env.HIGGSFIELD_POLL_INTERVAL_MS || 10000);
  const maxWaitMs = Number(process.env.HIGGSFIELD_MAX_WAIT_MS || 8 * 60 * 1000);
  
  console.log("HiggsField config:", { keyId: keyId ? "set" : "missing", secret: secret ? "set" : "missing", baseUrl });

  const videosDir = join(process.cwd(), "public", "videos");
  await fs.mkdir(videosDir, { recursive: true });

  // Build prompt from payload
  const prompt = buildPrompt(payload);
  const clipDuration = 8; // 8 second video

  console.log("HiggsField: Starting video generation...");
  console.log(`Prompt: ${prompt.substring(0, 200)}...`);
  console.log(`API URL: ${baseUrl}/v1/videos/generate`);

  const startedAt = Date.now();

  // Step 1: Create video generation job
  let createResponse;
  try {
    createResponse = await fetch(`${baseUrl}/v1/videos/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key-ID": keyId,
        "X-API-Secret": secret,
      },
      body: JSON.stringify({
        prompt,
        duration: clipDuration,
        aspect_ratio: "9:16",
      }),
    });
  } catch (fetchError) {
    console.error("HiggsField fetch error:", fetchError);
    throw new Error(`HiggsField network error: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`);
  }

  console.log(`HiggsField response status: ${createResponse.status}`);

  if (!createResponse.ok) {
    const errorText = await createResponse.text();
    console.error(`HiggsField API error response: ${errorText}`);
    throw new Error(`HiggsField API error: ${createResponse.status} - ${errorText}`);
  }

  const createResult = await createResponse.json() as { job_id?: string; id?: string; status?: string };
  const jobId = createResult.job_id || createResult.id;

  if (!jobId) {
    throw new Error("HiggsField did not return a job ID");
  }

  console.log(`HiggsField job created: ${jobId}`);

  // Step 2: Poll for completion
  let videoUrl: string | null = null;
  let jobStatus = "pending";

  while (jobStatus !== "completed" && jobStatus !== "failed") {
    if (Date.now() - startedAt > maxWaitMs) {
      throw new Error(`HiggsField generation timed out after ${Math.round(maxWaitMs / 1000)}s.`);
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));

    const statusResponse = await fetch(`${baseUrl}/v1/videos/${jobId}`, {
      method: "GET",
      headers: {
        "X-API-Key-ID": keyId,
        "X-API-Secret": secret,
      },
    });

    if (!statusResponse.ok) {
      const errorText = await statusResponse.text();
      console.error(`HiggsField status check failed: ${statusResponse.status} - ${errorText}`);
      continue;
    }

    const statusResult = await statusResponse.json() as { 
      status?: string; 
      video_url?: string; 
      output_url?: string;
      result_url?: string;
      error?: string;
    };
    
    jobStatus = statusResult.status || "pending";
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    console.log(`HiggsField polling [${elapsed}s elapsed], status: ${jobStatus}`);

    if (jobStatus === "completed") {
      videoUrl = statusResult.video_url || statusResult.output_url || statusResult.result_url || null;
    } else if (jobStatus === "failed") {
      throw new Error(`HiggsField generation failed: ${statusResult.error || "Unknown error"}`);
    }
  }

  if (!videoUrl) {
    throw new Error("HiggsField completed but did not return a video URL");
  }

  // Step 3: Download the video
  console.log(`Downloading video from: ${videoUrl}`);
  
  const videoResponse = await fetch(videoUrl);
  if (!videoResponse.ok) {
    throw new Error(`Failed to download video: ${videoResponse.status}`);
  }

  const videoBuffer = await videoResponse.arrayBuffer();
  const outputFilename = `higgsfield-output-${randomUUID()}.mp4`;
  const outputPath = join(videosDir, outputFilename);
  
  await fs.writeFile(outputPath, Buffer.from(videoBuffer));
  console.log(`HiggsField video saved to: ${outputPath}`);

  const localVideoUrl = `/videos/${outputFilename}`;
  return {
    videoUrl: localVideoUrl,
    raw: {
      jobId,
      provider: "higgsfield",
      durationSeconds: clipDuration,
    },
  };
}

function buildPrompt(payload: ProviderPayload) {
  const base = payload.script || payload.transcript;
  const theme = payload.themePrompt?.trim();
  const extra = payload.extraPrompt?.trim();

  let prompt = base;

  // Core video style instructions
  prompt += `\n\nVideo style requirements:
- NO text visible inside the video content (no screens, websites, documents, signs with text)
- NO computer screens, phones, or devices showing text
- Use cinematic visuals, abstract backgrounds, nature, or symbolic imagery instead
- Display spoken words as large, bold, centered subtitle-style text overlays with smooth fade/slide transitions
- Text overlays should be clean, modern typography (white or bright colored text with subtle shadow)
- Ensure smooth, seamless transitions between scenes - no abrupt cuts
- Each scene should flow naturally into the next with cross-fades or motion transitions`;

  // Add theme styling instructions
  if (theme) {
    prompt += `\n\nVisual theme: ${theme}`;
  }

  // Add extra user-provided directions
  if (extra) {
    prompt += `\n\nAdditional direction:\n${extra}`;
  }

  return prompt;
}
