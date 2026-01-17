"use client";

import { type FormEvent, useState } from "react";

const VIDEO_PROVIDERS = [
  {
    id: "veo",
    name: "Google Veo",
    description: "AI-generated video with motion and effects",
    icon: "🎬",
  },
  {
    id: "higgsfield",
    name: "HiggsField",
    description: "AI video generation with cinematic quality",
    icon: "⚛️",
  },
];

const VIDEO_THEMES = [
  {
    id: "modern-minimal",
    name: "Modern Minimal",
    description:
      "Clean, sleek visuals with smooth transitions and muted colors",
    prompt:
      "Modern minimalist style with clean lines, smooth transitions, muted color palette, professional corporate look, subtle animations",
  },
  {
    id: "vibrant-energetic",
    name: "Vibrant & Energetic",
    description: "Bold colors, dynamic movements, high energy feel",
    prompt:
      "Vibrant energetic style with bold bright colors, dynamic camera movements, fast-paced transitions, high energy visuals, exciting and engaging",
  },
  {
    id: "tech-futuristic",
    name: "Tech Futuristic",
    description: "Sci-fi inspired with neon accents and digital effects",
    prompt:
      "Futuristic tech style with neon accents, holographic effects, dark background with glowing elements, sci-fi inspired, digital and high-tech aesthetic",
  },
  {
    id: "warm-friendly",
    name: "Warm & Friendly",
    description: "Approachable, soft colors, human-centered feel",
    prompt:
      "Warm friendly style with soft pastel colors, gentle transitions, approachable and welcoming feel, human-centered visuals, cozy and inviting",
  },
  {
    id: "cinematic-dramatic",
    name: "Cinematic Dramatic",
    description: "Movie-like quality with dramatic lighting and depth",
    prompt:
      "Cinematic dramatic style with film-like quality, dramatic lighting, shallow depth of field, epic wide shots, movie trailer aesthetic",
  },
  {
    id: "playful-cartoon",
    name: "Playful Cartoon",
    description: "Fun, animated style with bold outlines and bright colors",
    prompt:
      "Playful cartoon style with animated feel, bold outlines, bright saturated colors, fun and whimsical, suitable for all ages",
  },
  {
    id: "elegant-luxury",
    name: "Elegant Luxury",
    description: "Sophisticated, premium feel with gold accents",
    prompt:
      "Elegant luxury style with sophisticated visuals, gold and black color scheme, premium feel, slow graceful movements, high-end aesthetic",
  },
  {
    id: "none",
    name: "No Theme",
    description: "Let Veo decide the visual style",
    prompt: "",
  },
];

const DEFAULT_COMPANY_CONTEXT = `Trupeer.ai is an AI-powered platform designed to automate the creation of product documentation and support videos. It transforms raw screen recordings into polished, professional assets—including step-by-step written guides, scripts, and videos featuring AI avatars and synthetic voiceovers. The tool aims to eliminate the manual labor of video editing and technical writing for SaaS product demos and tutorials.
Value Proposition
Create studio-quality product videos and documentation in minutes, not days, without cameras, microphones, or editing software. Its core USP is the "record once, publish everywhere" capability, turning a single screen interaction into both a video tutorial with a human-like avatar and a written step-by-step guide simultaneously.
Target Audience
Primary Audience
Customer Success Managers, Product Marketing Managers, and Technical Writers within B2B SaaS companies. These users are tasked with creating help center content, release notes, and onboarding materials but often lack video editing skills or time.
Secondary Audience
HR and Learning & Development (L&D) professionals responsible for internal employee training and onboarding; Solopreneurs and early-stage founders needing to produce high-quality support assets with limited resources.
Demographics
Primarily B2B Technology and Software sectors; focused on English-speaking markets but expanding to global companies via translation features; Target professionals range from mid-level operational roles to department heads.
Market Positioning
Trupeer positions itself as a "Zero-Edit" production solution. It occupies a niche between simple screen capture tools (like Loom or Scribe) and high-end video production/avatar software (like Synthesia or Camtasia). By bundling process capture, scriptwriting, and avatar generation into one workflow, it targets the "speed-to-publish" market rather than the "creative control" market.
Strengths
High degree of automation: Auto-generates scripts and zooms based on mouse clicks.
Multi-modal output: Produces both video and text documentation from one input.
Professional polish: AI avatars and voiceovers replace the need for professional recording equipment.
Ease of use: Low learning curve suitable for non-technical users.
Weaknesses
Customization limits: Automated editing may not offer the granular control required by professional video editors.
Avatar perception: Some audiences may still find AI avatars impersonal or falling into the "uncanny valley".
Browser dependency: Likely relies heavily on browser extensions for capture, which can have technical limitations.
Opportunities
Localization: Leveraging AI to automatically translate guides and dub videos for global software rollouts.
Integration ecosystems: Embedding directly into help desk software (Intercom, Zendesk) or knowledge bases (Notion, Confluence).
Enterprise PLG: Catering to the Product-Led Growth trend where high-quality self-serve documentation is critical for sales.`;

type ResultPayload = {
  transcript: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  adaptedScript: string | null;
  scriptUsed: string;
  provider: string;
  videoUrl: string | null;
  providerResponse: unknown;
};

export default function Home() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [selectedProvider, setSelectedProvider] = useState("veo");
  const [selectedTheme, setSelectedTheme] = useState("modern-minimal");
  const [extraPrompt, setExtraPrompt] = useState("");
  const [companyContext, setCompanyContext] = useState(DEFAULT_COMPANY_CONTEXT);
  const [targetDurationSeconds, setTargetDurationSeconds] = useState<number>(8);
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">(
    "idle"
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultPayload | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!videoFile) {
      setStatus("error");
      setError("Please upload a video.");
      return;
    }

    setStatus("working");
    setError(null);
    setResult(null);

    try {
      const response = await fetch("/api/process", {
        method: "POST",
        body: buildFormData({
          videoFile,
          provider: selectedProvider,
          theme: selectedTheme,
          extraPrompt,
          companyContext,
          targetDurationSeconds,
        }),
      });

      const data = (await response.json()) as ResultPayload & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || "Something went wrong.");
      }

      setResult(data);
      setStatus("done");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Unexpected error.");
    }
  };

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
        <header className="space-y-2">
          <p className="text-xs uppercase tracking-[0.35em] text-[var(--muted)]">
            Veo remix
          </p>
          <h1 className="font-display text-3xl">Upload, prompt, generate.</h1>
          <p className="text-sm text-[var(--muted)]">
            The video is transcribed with Whisper and re-rendered with Veo.
          </p>
        </header>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-[var(--ring)] bg-white px-5 py-6 shadow-[var(--shadow)]"
        >
          <div className="space-y-2">
            <label className="text-sm font-medium">Upload video</label>
            <input
              type="file"
              accept="video/*"
              onChange={(event) =>
                setVideoFile(event.target.files?.[0] ?? null)
              }
              className="w-full rounded-xl border border-[var(--ring)] bg-white px-3 py-2 text-sm"
              required
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Video Provider</label>
            <div className="grid grid-cols-2 gap-3">
              {VIDEO_PROVIDERS.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => setSelectedProvider(provider.id)}
                  className={`rounded-xl border px-4 py-3 text-left transition-all ${
                    selectedProvider === provider.id
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--ring)] bg-white hover:border-[var(--ink)]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{provider.icon}</span>
                    <div>
                      <div className="font-medium">{provider.name}</div>
                      <div
                        className={`text-xs ${
                          selectedProvider === provider.id
                            ? "text-white/70"
                            : "text-[var(--muted)]"
                        }`}
                      >
                        {provider.description}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Video Theme</label>
            <div className="grid grid-cols-2 gap-2">
              {VIDEO_THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => setSelectedTheme(theme.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-sm transition-all ${
                    selectedTheme === theme.id
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--ring)] bg-white hover:border-[var(--ink)]"
                  }`}
                >
                  <div className="font-medium">{theme.name}</div>
                  <div
                    className={`text-xs ${
                      selectedTheme === theme.id
                        ? "text-white/70"
                        : "text-[var(--muted)]"
                    }`}
                  >
                    {theme.description}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">
              Target duration (seconds)
            </label>
            <input
              type="number"
              min={4}
              max={148}
              value={targetDurationSeconds}
              onChange={(event) =>
                setTargetDurationSeconds(Number(event.target.value))
              }
              className="w-full rounded-xl border border-[var(--ring)] bg-white px-3 py-2 text-sm"
            />
            <p className="text-xs text-[var(--muted)]">
              4-148 seconds (auto-extends if longer than 8s)
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Extra prompt</label>
            <textarea
              value={extraPrompt}
              onChange={(event) => setExtraPrompt(event.target.value)}
              rows={3}
              placeholder="Add style, tone, or extra direction for Veo."
              className="w-full rounded-xl border border-[var(--ring)] bg-white px-3 py-2 text-sm"
            />
          </div>

          <details className="rounded-xl border border-[var(--ring)] bg-white px-3 py-2 text-sm">
            <summary className="cursor-pointer">
              Company context (optional)
            </summary>
            <textarea
              value={companyContext}
              onChange={(event) => setCompanyContext(event.target.value)}
              rows={4}
              placeholder="Who you are, what you sell, voice, and must-include details."
              className="mt-3 w-full rounded-xl border border-[var(--ring)] bg-white px-3 py-2 text-sm"
            />
          </details>

          <button
            type="submit"
            disabled={status === "working"}
            className="w-full rounded-xl bg-[var(--ink)] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {status === "working" ? "Processing…" : "Generate video"}
          </button>

          {status === "working" && (
            <p className="text-xs text-[var(--muted)]">
              Uploading, transcribing, and generating with Veo.
            </p>
          )}
          {status === "error" && error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
        </form>

        {result && (
          <section className="space-y-4 rounded-2xl border border-[var(--ring)] bg-white px-5 py-6 shadow-[var(--shadow)]">
            {result.videoUrl ? (
              <video
                className="w-full rounded-xl border border-[var(--ring)]"
                src={result.videoUrl}
                controls
              />
            ) : (
              <p className="text-sm text-[var(--muted)]">
                Veo finished, but no video URL was returned.
              </p>
            )}

            <details className="text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">Transcript</summary>
              <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--ink)]">
                {result.transcript}
              </p>
            </details>

            <details className="text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">Script used</summary>
              <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--ink)]">
                {result.scriptUsed}
              </p>
            </details>
          </section>
        )}
      </main>
    </div>
  );
}

type FormPayload = {
  videoFile: File | null;
  provider: string;
  theme: string;
  extraPrompt: string;
  companyContext: string;
  targetDurationSeconds: number;
};

function buildFormData(payload: FormPayload) {
  const formData = new FormData();
  if (payload.videoFile) {
    formData.append("video", payload.videoFile);
  }
  // Add provider
  formData.append("provider", payload.provider);
  // Get theme prompt
  const themeConfig = VIDEO_THEMES.find((t) => t.id === payload.theme);
  const themePrompt = themeConfig?.prompt || "";
  if (themePrompt) {
    formData.append("themePrompt", themePrompt);
  }
  if (payload.extraPrompt) {
    formData.append("extraPrompt", payload.extraPrompt);
  }
  if (payload.companyContext) {
    formData.append("companyContext", payload.companyContext);
  }
  formData.append(
    "targetDurationSeconds",
    String(payload.targetDurationSeconds)
  );
  return formData;
}
