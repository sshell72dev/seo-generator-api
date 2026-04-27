import { Injectable } from "@nestjs/common";

import type { GenerateSeoDto } from "./dto/generate-seo.dto";
import type { SeoOutput } from "./seo.types";

type FlowisePredictionRequest = {
  question: string;
  overrideConfig?: Record<string, unknown>;
  streaming?: boolean;
};

type FlowisePredictionResponse =
  | { text?: string; json?: unknown }
  | unknown;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isSeoOutput(v: unknown): v is SeoOutput {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    isNonEmptyString(o.title) &&
    isNonEmptyString(o.meta_description) &&
    isNonEmptyString(o.h1) &&
    isNonEmptyString(o.description) &&
    Array.isArray(o.bullets) &&
    o.bullets.every(isNonEmptyString)
  );
}

@Injectable()
export class SeoService {
  buildQuestion(input: GenerateSeoDto): string {
    const kw = input.keywords?.length ? input.keywords.join(", ") : "";
    return [
      `product_name: ${input.product_name}`,
      `category: ${input.category}`,
      `keywords: ${kw}`
    ].join("\n");
  }

  flowiseUrl(): { baseUrl: string; chatflowId: string; apiKey?: string } {
    const baseUrl = process.env.FLOWISE_URL?.trim() ?? "";
    const chatflowId = process.env.FLOWISE_CHATFLOW_ID?.trim() ?? "";
    const apiKey = process.env.FLOWISE_API_KEY?.trim();

    if (!baseUrl) throw new Error("Missing FLOWISE_URL");
    if (!chatflowId) throw new Error("Missing FLOWISE_CHATFLOW_ID");
    return { baseUrl, chatflowId, apiKey };
  }

  timeoutMs(): number {
    const raw = process.env.FLOWISE_TIMEOUT_MS;
    const n = raw ? Number(raw) : 30000;
    return Number.isFinite(n) && n > 0 ? n : 30000;
  }

  async callFlowiseNonStreaming(input: GenerateSeoDto): Promise<SeoOutput> {
    const { baseUrl, chatflowId, apiKey } = this.flowiseUrl();
    const url = new URL(`/api/v1/prediction/${encodeURIComponent(chatflowId)}`, baseUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs());

    try {
      const body: FlowisePredictionRequest = {
        question: this.buildQuestion(input)
      };

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Flowise HTTP ${res.status}: ${text.slice(0, 500)}`);
      }
      if (!isNonEmptyString(text)) throw new Error("Empty response from Flowise");

      let parsed: FlowisePredictionResponse;
      try {
        parsed = JSON.parse(text) as FlowisePredictionResponse;
      } catch {
        // Sometimes Flowise returns plain text (LLM output). Accept that too.
        parsed = { text };
      }

      const candidate =
        typeof parsed === "object" && parsed !== null && "json" in (parsed as any)
          ? (parsed as any).json
          : typeof parsed === "object" && parsed !== null && "text" in (parsed as any)
            ? (parsed as any).text
            : parsed;

      if (typeof candidate === "string") {
        const trimmed = candidate.trim();
        if (!trimmed) throw new Error("Empty LLM output");
        try {
          const asJson = JSON.parse(trimmed) as unknown;
          if (!isSeoOutput(asJson)) throw new Error("Invalid JSON shape");
          return asJson;
        } catch {
          throw new Error("LLM returned non-JSON text");
        }
      }

      if (!isSeoOutput(candidate)) throw new Error("Invalid JSON shape");
      return candidate;
    } finally {
      clearTimeout(timer);
    }
  }

  parseMaybeJsonFromText(buffer: string): SeoOutput {
    const trimmed = buffer.trim();
    if (!trimmed) throw new Error("Empty LLM output");
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed) as unknown;
    } catch {
      // try to extract JSON object from surrounding text
      const start = trimmed.indexOf("{");
      const end = trimmed.lastIndexOf("}");
      if (start === -1 || end === -1 || end <= start) throw new Error("Invalid JSON");
      obj = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    }
    if (!isSeoOutput(obj)) throw new Error("Invalid JSON shape");
    return obj;
  }
}

