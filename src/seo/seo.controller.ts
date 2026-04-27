import type { Response } from "express";

import { Body, Controller, HttpException, Post, Res } from "@nestjs/common";

import { GenerateSeoDto } from "./dto/generate-seo.dto";
import { SeoService } from "./seo.service";

function sseEvent(event: string, data: unknown): string {
  const payload = typeof data === "string" ? data : JSON.stringify(data);
  // SSE requires each line prefixed with "data:"
  const lines = payload.split(/\r?\n/).map((l) => `data: ${l}`);
  return [`event: ${event}`, ...lines, "", ""].join("\n");
}

@Controller("/api")
export class SeoController {
  constructor(private readonly seo: SeoService) {}

  @Post("/generate-seo")
  async generateSeo(@Body() body: GenerateSeoDto, @Res() res: Response) {
    // Stream as SSE so we can report parsing/validation errors at the end.
    res.status(200);
    res.setHeader("content-type", "text/event-stream; charset=utf-8");
    res.setHeader("cache-control", "no-cache, no-transform");
    res.setHeader("connection", "keep-alive");
    res.flushHeaders();

    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      res.end();
    };
    res.on("close", close);

    // First, notify client we accepted the request.
    res.write(sseEvent("status", { ok: true }));

    // Best effort: use Flowise streaming if enabled, otherwise fallback.
    const useFlowiseStreaming = (process.env.FLOWISE_STREAMING ?? "true").toLowerCase() !== "false";

    if (!useFlowiseStreaming) {
      try {
        const json = await this.seo.callFlowiseNonStreaming(body);
        res.write(sseEvent("result", json));
        res.write(sseEvent("done", { ok: true }));
        close();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Unknown error";
        res.write(sseEvent("error", { message: msg }));
        res.write(sseEvent("done", { ok: false }));
        close();
      }
      return;
    }

    // Streaming proxy mode.
    let baseUrl = "";
    let chatflowId = "";
    let apiKey: string | undefined;
    try {
      const cfg = this.seo.flowiseUrl();
      baseUrl = cfg.baseUrl;
      chatflowId = cfg.chatflowId;
      apiKey = cfg.apiKey;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Missing Flowise config";
      res.write(sseEvent("error", { message: msg }));
      res.write(sseEvent("done", { ok: false }));
      close();
      return;
    }

    const url = new URL(`/api/v1/prediction/${encodeURIComponent(chatflowId)}`, baseUrl);
    url.searchParams.set("streaming", "true");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.seo.timeoutMs());

    let buffer = "";
    try {
      const flowiseRes = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify({
          question: this.seo.buildQuestion(body),
          streaming: true
        }),
        signal: controller.signal
      });

      if (!flowiseRes.ok) {
        const t = await flowiseRes.text();
        throw new Error(`Flowise HTTP ${flowiseRes.status}: ${t.slice(0, 500)}`);
      }

      if (!flowiseRes.body) throw new Error("Flowise returned no body stream");

      const reader = flowiseRes.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done: rdDone, value } = await reader.read();
        if (rdDone) break;
        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;
        res.write(sseEvent("chunk", chunk));
      }

      if (!buffer.trim()) throw new Error("Empty response from LLM");
      const json = this.seo.parseMaybeJsonFromText(buffer);
      res.write(sseEvent("result", json));
      res.write(sseEvent("done", { ok: true }));
      close();
    } catch (e) {
      const msg =
        e instanceof DOMException && e.name === "AbortError"
          ? "Timeout while calling Flowise"
          : e instanceof Error
            ? e.message
            : "Unknown error";

      res.write(sseEvent("error", { message: msg }));
      res.write(sseEvent("done", { ok: false }));
      close();
    } finally {
      clearTimeout(timer);
    }
  }
}

