/**
 * The Responses API, spoken over Chat Completions.
 *
 * Storify's text features talk Responses: `instructions` + `input` items in,
 * `output_text` / `output` items / stream events out, and the Sales Agent's
 * tool loop feeds a hop's `output` straight back as the next hop's `input`.
 * A provider that only has Chat Completions (Gemini's OpenAI-compatible
 * endpoint) gets the same calls translated here, both ways, so no caller
 * knows the difference.
 *
 * Only what this codebase sends is mapped. Stored conversations
 * (`previous_response_id`, `store: true`) have no Chat equivalent and are
 * refused rather than silently dropped.
 *
 * Gemini quirks this carries:
 * - Gemini 3 returns `tool_calls[].extra_content.google.thought_signature`
 *   and answers 400 unless it comes back verbatim on the next request. It
 *   rides on the `function_call` output item as `extra_content`, which the
 *   engine re-feeds unchanged, and is put back on the tool call here.
 * - Streamed tool calls may arrive without `index`; finish_reason may say
 *   "stop" while tool calls are present; usage arrives only when asked for.
 * - A schema `response_format` it cannot take is a 400: the request is sent
 *   once more without it (the authoring prompt already asks for JSON).
 */

import type { AITextClient } from "./client";

/** The slice of an OpenAI SDK client the shim calls. */
export type ChatCompletionsClient = {
  chat: {
    completions: {
      create(body: Record<string, unknown>, options?: unknown): Promise<unknown>;
    };
  };
};

type Json = Record<string, unknown>;

type ChatToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  extra_content?: unknown;
};

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
};

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Responses content parts → Chat content parts. */
function toChatParts(content: unknown): unknown {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((part): Json[] => {
    if (!isObject(part)) return [];
    if (part.type === "input_text" || part.type === "output_text" || part.type === "text") {
      return [{ type: "text", text: typeof part.text === "string" ? part.text : "" }];
    }
    if (part.type === "input_image") {
      const url =
        typeof part.image_url === "string"
          ? part.image_url
          : isObject(part.image_url) && typeof part.image_url.url === "string"
            ? part.image_url.url
            : "";
      return url ? [{ type: "image_url", image_url: { url } }] : [];
    }
    return [];
  });
}

/** The text of a message's content, for roles that take only text. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  const parts = toChatParts(content);
  return Array.isArray(parts)
    ? parts
        .map((part) => (isObject(part) && typeof part.text === "string" ? part.text : ""))
        .join("")
    : "";
}

function toChatRole(role: unknown): ChatMessage["role"] | null {
  if (role === "developer" || role === "system") return "system";
  if (role === "user" || role === "assistant") return role;
  return null;
}

/** Responses `input` items → Chat messages. */
function toChatMessages(input: unknown): ChatMessage[] {
  if (typeof input === "string") return [{ role: "user", content: input }];
  if (!Array.isArray(input)) return [];

  const messages: ChatMessage[] = [];
  let calls: ChatToolCall[] | null = null;
  const closeCalls = () => {
    calls = null;
  };

  input.forEach((item) => {
    if (!isObject(item)) return;

    if (item.type === "function_call") {
      const call: ChatToolCall = {
        id: String(item.call_id ?? item.id ?? ""),
        type: "function",
        function: {
          name: String(item.name ?? ""),
          arguments: typeof item.arguments === "string" ? item.arguments : "",
        },
        ...(item.extra_content !== undefined ? { extra_content: item.extra_content } : {}),
      };
      if (calls) {
        calls.push(call);
        return;
      }
      // The hop's own text, written before it asked for tools, is the same
      // assistant turn as the calls.
      const last = messages.at(-1);
      if (last?.role === "assistant" && !last.tool_calls) {
        last.tool_calls = [call];
        calls = last.tool_calls;
      } else {
        calls = [call];
        messages.push({ role: "assistant", content: null, tool_calls: calls });
      }
      return;
    }

    closeCalls();

    if (item.type === "function_call_output") {
      messages.push({
        role: "tool",
        tool_call_id: String(item.call_id ?? ""),
        content: typeof item.output === "string" ? item.output : JSON.stringify(item.output ?? ""),
      });
      return;
    }

    if (item.type === undefined || item.type === "message") {
      const role = toChatRole(item.role);
      if (!role) return;
      if (role === "assistant" || role === "system") {
        messages.push({ role, content: textOf(item.content) });
      } else {
        messages.push({ role, content: toChatParts(item.content) });
      }
    }
    // `reasoning` and anything else has no Chat form: dropped.
  });

  return messages;
}

function toChatTools(tools: unknown): Json[] | undefined {
  if (!Array.isArray(tools)) return undefined;
  const mapped = tools.flatMap((tool) =>
    isObject(tool) && tool.type === "function"
      ? [
          {
            type: "function",
            function: {
              name: tool.name,
              ...(tool.description !== undefined ? { description: tool.description } : {}),
              ...(tool.parameters !== undefined ? { parameters: tool.parameters } : {}),
            },
          },
        ]
      : [],
  );
  return mapped.length ? mapped : undefined;
}

function toResponseFormat(text: unknown): Json | undefined {
  const format = isObject(text) ? text.format : undefined;
  if (!isObject(format)) return undefined;
  if (format.type === "json_schema") {
    return {
      type: "json_schema",
      json_schema: {
        name: format.name,
        schema: format.schema,
        ...(format.strict !== undefined ? { strict: format.strict } : {}),
        ...(format.description !== undefined ? { description: format.description } : {}),
      },
    };
  }
  if (format.type === "json_object") return { type: "json_object" };
  return undefined;
}

/** A Responses request body → a Chat Completions request body. */
export function toChatRequest(body: Json): Json {
  if (body.previous_response_id !== undefined || body.store === true) {
    throw new Error(
      "This provider has no stored responses: previous_response_id and store are not supported",
    );
  }
  const messages: ChatMessage[] = [];
  if (typeof body.instructions === "string" && body.instructions) {
    messages.push({ role: "system", content: body.instructions });
  }
  messages.push(...toChatMessages(body.input));

  const tools = toChatTools(body.tools);
  const responseFormat = toResponseFormat(body.text);
  const effort = isObject(body.reasoning) ? body.reasoning.effort : undefined;

  return {
    model: body.model,
    messages,
    ...(tools ? { tools } : {}),
    ...(responseFormat ? { response_format: responseFormat } : {}),
    ...(typeof effort === "string" ? { reasoning_effort: effort } : {}),
    ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
    ...(typeof body.max_output_tokens === "number"
      ? { max_completion_tokens: body.max_output_tokens }
      : {}),
    ...(body.stream === true ? { stream: true, stream_options: { include_usage: true } } : {}),
  };
}

type ChatUsage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };

type CollectedCall = { id?: string; name: string; arguments: string; extra_content?: unknown };

function toUsage(usage: unknown) {
  if (!isObject(usage)) return undefined;
  const { prompt_tokens, completion_tokens, total_tokens } = usage as ChatUsage;
  const input_tokens = prompt_tokens ?? 0;
  const output_tokens = completion_tokens ?? 0;
  return { input_tokens, output_tokens, total_tokens: total_tokens ?? input_tokens + output_tokens };
}

function buildResponse(parts: {
  id?: unknown;
  model?: unknown;
  text: string;
  calls: CollectedCall[];
  finishReason?: unknown;
  usage?: unknown;
}) {
  const output: Json[] = [];
  if (parts.text) {
    output.push({
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: parts.text, annotations: [] }],
    });
  }
  parts.calls.forEach((call, n) => {
    output.push({
      type: "function_call",
      call_id: call.id || `call_${n}`,
      name: call.name,
      arguments: call.arguments,
      ...(call.extra_content !== undefined ? { extra_content: call.extra_content } : {}),
    });
  });
  const usage = toUsage(parts.usage);
  return {
    ...(typeof parts.id === "string" ? { id: parts.id } : {}),
    object: "response",
    ...(typeof parts.model === "string" ? { model: parts.model } : {}),
    // Tool calls are read from `output`, never from finish_reason: Gemini
    // says "stop" with calls present.
    status: parts.finishReason === "length" ? "incomplete" : "completed",
    output_text: parts.text,
    output,
    ...(usage ? { usage } : {}),
  };
}

/** A Chat completion → a Responses response. */
export function toResponse(completion: unknown) {
  const source = isObject(completion) ? completion : {};
  const choice = Array.isArray(source.choices) && isObject(source.choices[0]) ? source.choices[0] : {};
  const message = isObject(choice.message) ? choice.message : {};
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  return buildResponse({
    id: source.id,
    model: source.model,
    text: typeof message.content === "string" ? message.content : "",
    calls: toolCalls.filter(isObject).map((call) => {
      const fn = isObject(call.function) ? call.function : {};
      return {
        id: typeof call.id === "string" ? call.id : undefined,
        name: typeof fn.name === "string" ? fn.name : "",
        arguments: typeof fn.arguments === "string" ? fn.arguments : "",
        ...(call.extra_content !== undefined ? { extra_content: call.extra_content } : {}),
      };
    }),
    finishReason: choice.finish_reason,
    usage: source.usage,
  });
}

/** Chat stream chunks → Responses stream events, ending with the whole response. */
async function* toResponseEvents(stream: AsyncIterable<unknown>) {
  let text = "";
  let id: unknown;
  let model: unknown;
  let finishReason: unknown;
  let usage: unknown;
  const calls: CollectedCall[] = [];
  const byIndex = new Map<number, CollectedCall>();
  const byId = new Map<string, CollectedCall>();

  for await (const chunk of stream) {
    if (!isObject(chunk)) continue;
    id ??= chunk.id;
    model ??= chunk.model;
    if (isObject(chunk.usage)) usage = chunk.usage;
    const choice = Array.isArray(chunk.choices) && isObject(chunk.choices[0]) ? chunk.choices[0] : null;
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = isObject(choice.delta) ? choice.delta : {};

    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      yield { type: "response.output_text.delta", delta: delta.content };
    }

    for (const fragment of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      if (!isObject(fragment)) continue;
      const fragmentId = typeof fragment.id === "string" && fragment.id ? fragment.id : undefined;
      // Fragments of one call share an index; Gemini sends whole calls with
      // no index, so an id — or, with neither, arrival order — keys them.
      let call =
        typeof fragment.index === "number"
          ? byIndex.get(fragment.index)
          : fragmentId
            ? byId.get(fragmentId)
            : undefined;
      if (!call) {
        call = { name: "", arguments: "" };
        calls.push(call);
        if (typeof fragment.index === "number") byIndex.set(fragment.index, call);
      }
      if (fragmentId) {
        call.id = fragmentId;
        byId.set(fragmentId, call);
      }
      const fn = isObject(fragment.function) ? fragment.function : {};
      if (typeof fn.name === "string" && fn.name && !call.name) call.name = fn.name;
      if (typeof fn.arguments === "string") call.arguments += fn.arguments;
      if (fragment.extra_content !== undefined) call.extra_content = fragment.extra_content;
    }
  }

  const response = buildResponse({ id, model, text, calls, finishReason, usage });
  yield {
    type: response.status === "incomplete" ? "response.incomplete" : "response.completed",
    response,
  };
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/**
 * An `AITextClient` over a Chat Completions client: `responses.create` takes
 * the Responses body this codebase sends and answers as Responses does —
 * a response object, or with `stream: true` an async iterable of events.
 */
export function responsesOverChat(
  chatClient: ChatCompletionsClient,
  label = "The AI provider",
): AITextClient {
  const send = async (request: Json, options?: unknown) => {
    try {
      return await chatClient.chat.completions.create(request, options);
    } catch (error) {
      if (!request.response_format || statusOf(error) !== 400) throw error;
      console.warn(`[ai] ${label} refused response_format; retrying once without it`);
      const { response_format: _format, ...rest } = request;
      return chatClient.chat.completions.create(rest, options);
    }
  };

  return {
    responses: {
      async create(body, options) {
        const request = toChatRequest(body);
        const result = await send(request, options);
        if (request.stream) return toResponseEvents(result as AsyncIterable<unknown>);
        return toResponse(result);
      },
    },
  };
}
