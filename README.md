# SEO description generator (Flowise + NestJS)

## What is implemented

- Flowise chatflow expectations: prompt template with `{product_name}`, `{category}`, `{keywords}` and **structured output** returning JSON:
  `{ title, meta_description, h1, description, bullets }`
- NestJS endpoint `POST /api/generate-seo`
  - Calls Flowise Prediction API
  - Returns **streaming** via SSE (`text/event-stream`)
  - Basic error handling: timeout, empty LLM output, invalid JSON/shape

## Environment variables

- `PORT` (default `3000`)
- `FLOWISE_URL` (e.g. `http://localhost:3000`)
- `FLOWISE_CHATFLOW_ID` (chatflow id)
- `FLOWISE_API_KEY` (optional)
- `FLOWISE_TIMEOUT_MS` (default `30000`)
- `FLOWISE_STREAMING` (default `true`; set to `false` to use non-streaming call)

## Run

```bash
npm i
npm run start:dev
```

## API

### `POST /api/generate-seo`

Request JSON:

```json
{
  "product_name": "Apple iPhone 15 128GB",
  "category": "Смартфоны",
  "keywords": ["iphone 15", "купить", "цена", "характеристики"]
}
```

Response is SSE events:

- `status`: accepted
- `chunk`: raw streaming text from Flowise/LLM
- `result`: parsed JSON object `{ title, meta_description, h1, description, bullets }`
- `error`: `{ message }`
- `done`: `{ ok: true|false }`

## Flowise prompt template (recommended)

Use variables: `{product_name}`, `{category}`, `{keywords}`.

Prompt:

```
You are an SEO copywriter for e-commerce.
Generate SEO content in Russian.

Input:
- product_name: {product_name}
- category: {category}
- keywords: {keywords}

Return ONLY valid minified JSON (no markdown, no extra text) with this exact shape:
{
  "title": "string (<= 60 chars, include main keyword)",
  "meta_description": "string (<= 160 chars, include keywords naturally)",
  "h1": "string",
  "description": "string (1200-2000 chars, structured, no spam, include keywords naturally)",
  "bullets": ["string", "string", "string", "string", "string"]
}
Constraints:
- bullets: 5 items, each <= 120 chars
- no prohibited claims, no phone numbers, no links
```

