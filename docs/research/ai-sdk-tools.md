# Wiring an AI SDK v5 tool-calling agent in Expo

## TL;DR

- The v5 mobile client is `useChat` from `@ai-sdk/react` plus `DefaultChatTransport` from `ai`, with `fetch: expoFetch as unknown as typeof globalThis.fetch` and an absolute API URL. The official Expo example derives development origin from `Constants.experienceUrl` (`exp://...` -> `http://...`) and calls `/api/chat`.
- Add `web.output: "server"` to app config and put the handler at `app/api/chat+api.ts` (or `src/app/...`). Expo Router recognizes `+api.ts`; the handler is a server process, not the Android app and cannot directly open the device SQLite file.
- For this demo, use the Expo API route on the Metro development server, with the phone and computer on the same LAN; use `npx expo start --tunnel` when LAN discovery/routing fails. An external hosted endpoint is the more reliable demo/sharing option, but then the mobile client must use `EXPO_PUBLIC_API_BASE_URL`.
- Keep the model loop and provider key server-side. Keep device-SQLite reads/writes client-side: expose client tools without `execute`, handle them in `onToolCall` or a confirmation card, then call `addToolOutput` (not the old v4 `addToolResult`).
- Server write tools use `needsApproval: true`. The v5 client renders a `tool-*` part with `state: "approval-requested"`, then calls `addToolApprovalResponse({ id: part.approval.id, approved, reason? })`; configure `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses`.

## Findings

### Version scope (checked 2026-08-18)

The v5 line is no longer the current major: npm registry reports latest v5 versions as `ai@5.0.238`, `@ai-sdk/react@2.0.241`, and `@ai-sdk/openai@2.0.118`. The unqualified `ai` package is already v7 (`7.0.66` at this check), so pin v5 explicitly if this ticket requires v5. Expo registry reports `expo@57.0.14` and `expo-router@57.0.14`; the official AI SDK Expo guide says Expo 52+ is required.

### Client transport and streaming

Official Expo setup (v5-era API surface):

```tsx
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { fetch as expoFetch } from 'expo/fetch';

const { messages, sendMessage } = useChat({
  transport: new DefaultChatTransport({
    fetch: expoFetch as unknown as typeof globalThis.fetch,
    api: generateAPIUrl('/api/chat'),
    headers: { Authorization: `Bearer ${token}` }, // optional
    body: { sessionId },                              // optional
  }),
});
```

`DefaultChatTransport` POSTs the current UI message list by default. Hook/transport options support static or function-valued `api`, `headers`, `body`, and `credentials`; use function values for changing auth/session data. The important v5 change is that `useChat` no longer owns an input field: call `sendMessage({ text: input })`. Render `message.parts`, not a v4 `content` string. Parts include `text`, `step-start`, and typed tool parts such as `tool-logMeal`.

The official Expo guide uses `expo/fetch` because native fetch does not provide the required streaming behavior. For non-web native builds it also documents importing a root polyfill module containing `@ungap/structured-clone` and `@stardazed/streams-text-encoding`, installing `structuredClone`, `TextEncoderStream`, and `TextDecoderStream` through React Native’s `polyfillGlobal`.

The documented URL helper is: development origin is `Constants.experienceUrl.replace('exp://', 'http://')`; append `/api/chat`. Production requires `EXPO_PUBLIC_API_BASE_URL`, appended with `/api/chat`. Do not put an OpenAI key in an `EXPO_PUBLIC_*` variable.

### Route and where the loop runs

```json
{
  "web": { "output": "server" }
}
```

This enables Expo Router API Routes. `app/api/chat+api.ts` is a POST endpoint at `/api/chat`. The route receives the HTTP request and runs server-side JavaScript; the native client remains a client. Expo documents exporting API routes with `npx expo export --platform web --no-ssg`; the resulting server bundle can be tested with `npx expo serve` and deployed with EAS Hosting or another server host.

For local physical-Android development, the simple path is: start Metro normally, build/run the dev client, and target the host machine’s Metro/API origin derived from the Expo experience URL. The phone must be able to reach that host (same Wi-Fi/LAN). `npx expo start --tunnel` is the documented fallback when the device is on another network or LAN routing is troublesome. A dev-client build does not magically make an API route run inside Android or grant it the phone’s SQLite; it only loads the JS client from Metro.

For a shareable demo, host the API route externally (EAS Hosting or a Node/other host) and set `EXPO_PUBLIC_API_BASE_URL` at build time. This is operationally more reliable than asking a reviewer’s phone to reach a laptop, but the endpoint still cannot access each phone’s local DB.

### Server-side tools and multi-step loop

A route uses `inputSchema` (not v4 `parameters`) and converts UI messages before calling the model:

```ts
import {
  convertToModelMessages, createUIMessageStreamResponse, isStepCount,
  streamText, toUIMessageStream, tool,
} from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod';

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: openai('gpt-4o-mini'),
    messages: await convertToModelMessages(messages),
    stopWhen: isStepCount(5),
    tools: {
      getWellbeing: tool({
        description: 'Read wellbeing records',
        inputSchema: z.object({ date: z.string() }),
        execute: async ({ date }) => readServerData(date),
      }),
    },
  });
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'none' },
  });
}
```

AI SDK defaults to one step (`isStepCount(1)` behavior); `stopWhen: isStepCount(5)` allows tool result -> next model generation, up to five steps. The streamed UI protocol turns tool calls/results into `message.parts`; a named tool is `type: "tool-getWellbeing"`, with states including `input-streaming`, `input-available`, `approval-requested`, `approval-responded`, `output-available`, `output-error`, and `output-denied`.

### Human approval (server tool)

Use the v5 approval mechanism, not a home-grown `confirm` message:

```ts
logMeal: tool({
  description: 'Propose a meal log',
  inputSchema: z.object({ name: z.string(), calories: z.number() }),
  needsApproval: true,
  execute: async input => insertMeal(input),
})
```

On the RN side, inspect `message.parts` and render an approval card for the matching `tool-logMeal` part:

```tsx
const { messages, addToolApprovalResponse } = useChat({
  transport,
  sendAutomaticallyWhen:
    lastAssistantMessageIsCompleteWithApprovalResponses,
});

if (part.type === 'tool-logMeal' && part.state === 'approval-requested') {
  return (
    <ApprovalCard
      input={part.input}
      onApprove={() => addToolApprovalResponse({
        id: part.approval.id, approved: true,
      })}
      onDeny={() => addToolApprovalResponse({
        id: part.approval.id, approved: false, reason: 'User declined',
      })}
    />
  );
}
```

After approval, the part becomes `approval-responded`; successful execution becomes `output-available` with `part.output`; denial becomes `output-denied` with `part.approval.approved === false`. `addToolApprovalResponse` has signature `{ id: string; approved: boolean; reason?: string }`. The `sendAutomaticallyWhen` predicate resumes the request after all approval responses. In v5, `addToolResult` was renamed to `addToolOutput` and is deprecated (still aliased); do not use `addToolResult` in new code.

### Device SQLite tools vs server tools

A server-side tool’s `execute` runs wherever `streamText` runs. It can read a server DB or external API, but cannot read a SQLite file inside the Android sandbox. Therefore: device-local `getRings`, `getMeals`, `getActivities`, and `getWellbeing` must be client-side tools; device-local `logMeal` must also execute on-device after approval. The model still sees their outputs because the client submits them into the chat protocol.

Client-side tool shape: define the tool in the route/tool schema but omit `execute` (or otherwise expose it as a client tool), then handle the incoming call in `useChat({ onToolCall })`; call `addToolOutput` without awaiting it.

```tsx
const { addToolOutput } = useChat({
  transport,
  sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
  onToolCall: ({ toolCall }) => {
    if (toolCall.toolName === 'getMeals') {
      void readMealsFromSQLite(toolCall.input).then(output => {
        addToolOutput({ tool: 'getMeals', toolCallId: toolCall.toolCallId, output });
      });
    }
  },
});
```

For a write requiring a human card, defer `addToolOutput` until the button is pressed; use `{ tool, toolCallId, output }` for success or `{ tool, toolCallId, state: 'output-error', errorText }` for failure. If using server `needsApproval`, use `addToolApprovalResponse` instead; that approval only gates the server `execute`, so it cannot make a server tool access device SQLite.

### Provider and key

Install/import `@ai-sdk/openai` on the server and use `openai('model-id')`. Set `OPENAI_API_KEY` only in the server process environment (local `.env.local` ignored by source control, or the host’s secret/environment settings). The Expo client sends chat messages to the route; it must never receive the key. For an external endpoint, configure the hosted service’s secret. If using Vercel AI Gateway instead, use its server-side key (`AI_GATEWAY_API_KEY`); the official current Expo page uses Gateway, while this ticket’s requested direct provider uses `@ai-sdk/openai`.

## Recommended default

For the demo, use a server API route for the model/agent loop and provider key, enabled with `web.output: "server"`; run it through Metro on the developer LAN, with tunnel mode as fallback. Keep every ring/meal/activity/wellbeing tool that touches local SQLite client-side. Make `get*` client tools automatic; make `logMeal` a client-side confirmation card and persist only after the user presses Confirm. Use `addToolOutput` and `lastAssistantMessageIsCompleteWithToolCalls` for client results. If the design instead insists on the SDK’s `needsApproval`/`addToolApprovalResponse` flow, the write must be server-owned and requires a server database or an authenticated device-write API—not the phone’s SQLite file.

Pin the v5-compatible set (`ai@5.0.238`, `@ai-sdk/react@2.0.241`, `@ai-sdk/openai@2.0.118`) rather than installing unqualified packages, and verify their peer/dependency lockfile together.

## Open questions & risks

- Confirm this repository’s Expo Router layout and whether its current config already uses `web.output: "server"`; route support is a config/deployment concern, not an EAS dev-client native module.
- LAN/tunnel API reachability, Android cleartext/network security, and Metro’s route behavior should be tested on the actual physical device; an externally hosted HTTPS endpoint avoids laptop reachability.
- `Constants.experienceUrl` and the route’s development hosting assumptions should be validated against the exact Expo SDK/router versions in the project; the official AI example is the authoritative starting point.
- A client tool sends SQLite-derived health data to the model server; review privacy/consent and minimize fields.
- Client-side tool outputs are user-controlled from the server’s perspective; never trust them for authorization, billing, or security-sensitive writes.
- Tool approval is not database transaction authorization. The server must still validate any write; a local client write must validate input before SQLite insertion.
- AI SDK v5 is an older major as of this research date; later docs default to v7 and may show renamed/new APIs.

## Sources

- [AI SDK Expo Quickstart](https://ai-sdk.dev/docs/getting-started/expo) — official Expo transport, URL helper, polyfills, API route, tools, `stopWhen`, and `message.parts` examples.
- [AI SDK useChat reference](https://ai-sdk.dev/docs/reference/ai-sdk-ui/use-chat) — transport, `addToolOutput`, `addToolApprovalResponse`, and `sendAutomaticallyWhen`.
- [AI SDK Chatbot Tool Usage](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage) — client-side tool execution via `onToolCall` and `addToolOutput`.
- [AI SDK Human-in-the-loop cookbook](https://ai-sdk.dev/docs/cookbook/next/human-in-the-loop) — `needsApproval: true` and approval-card states.
- [AI SDK v4 -> v5 migration](https://ai-sdk.dev/docs/migration-guides/migration-guide-5-0) — `addToolResult` -> `addToolOutput`, transport-based `useChat`, and message changes.
- [Expo API Routes guide](https://docs.expo.dev/router/reference/api-routes/) — `web.output: "server"`, `+api.ts`, export/deployment model (the docs URL may move; current Context7 Expo docs mirror was used).
- [Expo local development](https://docs.expo.dev/guides/local-app-development/) — dev-client/Metro workflow.
- [Vercel AI SDK Expo example repo](https://github.com/expo-ai-chatbot/expo-ai-chatbot-lite) — real Expo usage of `expo/fetch`, `DefaultChatTransport`, and an absolute API URL.
- [Vercel AI SDK GitHub tool-approval example](https://github.com/vercel/ai/tree/main/examples/ai-e2e-next/app/chat/tool-approval) — current approval card wiring and `addToolApprovalResponse`.
- [npm ai v5 versions](https://www.npmjs.com/package/ai?activeTab=versions), [@ai-sdk/react versions](https://www.npmjs.com/package/@ai-sdk/react?activeTab=versions), [@ai-sdk/openai versions](https://www.npmjs.com/package/@ai-sdk/openai?activeTab=versions) — versions checked 2026-08-18.
