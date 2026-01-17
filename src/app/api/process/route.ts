import { NextResponse } from "next/server";
import OpenAI from "openai";
import { toFile } from "openai/uploads";
import { generateVideo, type ProviderName } from "@/lib/videoProviders";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

type RequestBody = {
  videoUrl?: string;
  provider?: string;
  companyContext?: string;
  extraPrompt?: string;
  themePrompt?: string;
  sampleVideoUrl?: string;
  durationSeconds?: number;
  targetDurationSeconds?: number;
};

type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

type TranscriptResult = {
  text: string;
  timestamped: string;
  segments: TranscriptSegment[];
};

export async function POST(request: Request) {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return NextResponse.json(
        { error: "OPENAI_API_KEY is not configured." },
        { status: 500 },
      );
    }

    const contentType = request.headers.get("content-type") ?? "";
    const payload = contentType.includes("multipart/form-data")
      ? await parseMultipart(request)
      : await parseJson(request);

    const videoUrl = payload.videoUrl?.trim();
    const upload = payload.videoFile;

    if (!videoUrl && !upload) {
      return NextResponse.json(
        { error: "Upload a video or provide a video URL." },
        { status: 400 },
      );
    }

    if (videoUrl && !isHttpUrl(videoUrl)) {
      return NextResponse.json(
        { error: "Video URL must start with http or https." },
        { status: 400 },
      );
    }

    const providerInput = payload.provider?.trim() || "veo";
    const provider: ProviderName = providerInput === "higgsfield" ? "higgsfield" : "veo";
    const companyContext = payload.companyContext?.trim();
    const extraPrompt = payload.extraPrompt?.trim();
    const themePrompt = payload.themePrompt?.trim();
    const sampleVideoUrl = payload.sampleVideoUrl?.trim();
    const sampleVideoFile = payload.sampleVideoFile;
    const durationSeconds = payload.durationSeconds;
    const targetDurationSeconds = payload.targetDurationSeconds;
    const adaptScript = Boolean(companyContext);

    if (sampleVideoUrl && !isHttpUrl(sampleVideoUrl)) {
      return NextResponse.json(
        { error: "Sample video URL must start with http or https." },
        { status: 400 },
      );
    }

    // Validate duration (Veo supports 4, 6, or 8 seconds per clip)
    if (durationSeconds && ![4, 6, 8].includes(durationSeconds)) {
      return NextResponse.json(
        { error: "durationSeconds must be 4, 6, or 8." },
        { status: 400 },
      );
    }

    // Convert sample video file to base64 data URL if provided
    let sampleVideoBase64: string | undefined;
    if (sampleVideoFile) {
      sampleVideoBase64 = `data:video/mp4;base64,${sampleVideoFile.buffer.toString("base64")}`;
    } else if (sampleVideoUrl) {
      // Download sample video from URL and convert to base64
      const sampleSource = await downloadVideo(sampleVideoUrl);
      sampleVideoBase64 = `data:video/mp4;base64,${sampleSource.buffer.toString("base64")}`;
    }

    const source =
      upload ?? (videoUrl ? await downloadVideo(videoUrl) : null);

    if (!source) {
      return NextResponse.json(
        { error: "Unable to read the uploaded video." },
        { status: 400 },
      );
    }

    const { buffer, filename } = source;
    const transcriptResult = await transcribeVideo(buffer, filename);
    const transcript = transcriptResult.timestamped;

    let adaptedScript: string | null = null;
    let scriptUsed = transcript;

    if (adaptScript && companyContext) {
      adaptedScript = await adaptTranscript(transcript, companyContext);
      if (adaptedScript) {
        scriptUsed = adaptedScript;
      }
    }

    const providerResult = await generateVideo(provider, {
      script: scriptUsed,
      transcript,
      companyContext,
      extraPrompt,
      themePrompt,
      sourceVideoUrl: videoUrl,
      sampleVideoBase64,
      durationSeconds,
      targetDurationSeconds,
    });

    return NextResponse.json({
      transcript,
      segments: transcriptResult.segments,
      adaptedScript,
      scriptUsed,
      provider,
      videoUrl: providerResult.videoUrl ?? null,
      providerResponse: providerResult.raw,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

async function downloadVideo(videoUrl: string) {
  const response = await fetch(videoUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch video (${response.status}). Ensure the link is public and points to a video file.`,
    );
  }

  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_AUDIO_BYTES) {
    throw new Error(
      "Video is too large for transcription. Keep it under 25 MB.",
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength > MAX_AUDIO_BYTES) {
    throw new Error(
      "Video is too large for transcription. Keep it under 25 MB.",
    );
  }

  return { buffer, filename: filenameFromUrl(videoUrl) };
}

async function parseMultipart(request: Request) {
  const formData = await request.formData();
  const file = formData.get("video");
  const videoFile = await fileToBuffer(file);
  const sampleFile = formData.get("sampleVideo");
  const sampleVideoFile = await fileToBuffer(sampleFile);

  return {
    videoUrl: asString(formData.get("videoUrl")),
    provider: asString(formData.get("provider")),
    companyContext: asString(formData.get("companyContext")),
    extraPrompt: asString(formData.get("extraPrompt")),
    themePrompt: asString(formData.get("themePrompt")),
    sampleVideoUrl: asString(formData.get("sampleVideoUrl")),
    durationSeconds: asNumber(formData.get("durationSeconds")),
    targetDurationSeconds: asNumber(formData.get("targetDurationSeconds")),
    videoFile,
    sampleVideoFile,
  };
}

async function parseJson(
  request: Request,
): Promise<RequestBody & { videoFile: null; sampleVideoFile: null }> {
  const body = (await request.json()) as RequestBody;
  return { ...body, videoFile: null, sampleVideoFile: null };
}

async function fileToBuffer(file: FormDataEntryValue | null) {
  if (!file || typeof file === "string") {
    return null;
  }

  if (file.size > MAX_AUDIO_BYTES) {
    throw new Error("Video is too large for transcription. Keep it under 25 MB.");
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return { buffer, filename: file.name || "upload.mp4" };
}

function asString(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: FormDataEntryValue | null) {
  if (typeof value === "string") {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }
  return undefined;
}

async function transcribeVideo(
  buffer: Buffer,
  filename: string,
): Promise<TranscriptResult> {
  const file = await toFile(buffer, filename);
  const transcription = (await openai.audio.transcriptions.create({
    model: process.env.OPENAI_TRANSCRIBE_MODEL ?? "whisper-1",
    file,
    response_format: "verbose_json",
  })) as unknown as {
    text?: string;
    segments?: Array<{
      start?: number;
      end?: number;
      text?: string;
    }>;
  };

  const text = typeof transcription.text === "string" ? transcription.text.trim() : "";
  const segments = normalizeSegments(transcription.segments);
  const timestamped = segments.length ? formatSegments(segments) : text;

  return {
    text,
    timestamped,
    segments,
  };
}

function normalizeSegments(
  segments:
    | Array<{
        start?: number;
        end?: number;
        text?: string;
      }>
    | undefined,
) {
  if (!Array.isArray(segments)) {
    return [];
  }

  return segments
    .map((segment) => {
      if (!segment) {
        return null;
      }

      const start = typeof segment.start === "number" ? segment.start : null;
      const end = typeof segment.end === "number" ? segment.end : null;
      const text = typeof segment.text === "string" ? segment.text.trim() : "";

      if (start === null || end === null || !text) {
        return null;
      }

      return { start, end, text };
    })
    .filter((segment): segment is TranscriptSegment => Boolean(segment));
}

function formatSegments(segments: TranscriptSegment[]) {
  return segments
    .map((segment) => {
      const start = formatTimestamp(segment.start);
      const end = formatTimestamp(segment.end);
      return `[${start} - ${end}] ${segment.text}`;
    })
    .join("\n");
}

function formatTimestamp(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalSeconds = Math.floor(safe);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const fraction = Math.round((safe - totalSeconds) * 100);
  const fractionText = fraction ? `.${String(fraction).padStart(2, "0")}` : "";
  const secondsText = `${String(secs).padStart(2, "0")}${fractionText}`;

  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${secondsText}`;
  }

  return `${pad2(minutes)}:${secondsText}`;
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

async function adaptTranscript(transcript: string, companyContext: string) {
  const response = await openai.chat.completions.create({
    model: process.env.OPENAI_SCRIPT_MODEL ?? "gpt-4o-mini",
    temperature: 0.3,
    messages: [
      {
        role: "system",
        content:
          "You are a Trupeer-style script editor. Preserve timestamps exactly and rewrite the spoken text to match the company context.",
      },
      {
        role: "user",
        content: `Timestamped transcript (keep each timestamp block intact):\n${transcript}\n\nCompany context:\n${companyContext}\n\nRewrite the script so it reflects the company context in a clear, instructional SaaS demo voice. Preserve every timestamp and keep the same line count. Output only the rewritten timestamped script.`,
      },
    ],
  });

  return response.choices[0]?.message?.content?.trim() ?? null;
}

function filenameFromUrl(videoUrl: string) {
  try {
    const { pathname } = new URL(videoUrl);
    const last = pathname.split("/").filter(Boolean).pop() || "source.mp4";
    const safe = last.replace(/[^a-zA-Z0-9._-]/g, "_");
    return safe.includes(".") ? safe : `${safe}.mp4`;
  } catch {
    return "source.mp4";
  }
}
