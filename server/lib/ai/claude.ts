/**
 * Claude (Anthropic Messages API) — a small client with a tool-use loop.
 *
 *   ANTHROPIC_API_KEY   platform key (required; the AI Chatbot extension is off without it)
 *   AI_MODEL            model id, default claude-sonnet-5-5
 *
 * The system prompt is sent as a cached block, so the knowledge / instructions part of every
 * turn is billed at the cache rate after the first message of a conversation.
 */
type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
export type Msg = { role: 'user' | 'assistant'; content: string | Block[] }
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> }
export type ToolHandler = (input: Record<string, unknown>) => Promise<unknown>
export type AgentResult = { text: string; tokensIn: number; tokensOut: number; toolCalls: { name: string; input: unknown; ok: boolean }[] }

export class AiError extends Error {
  constructor(message: string, public status = 503) { super(message) }
}

export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY
export const aiModel = () => process.env.AI_MODEL || 'claude-sonnet-5-5'

async function callClaude(body: Record<string, unknown>) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new AiError('AI is not set up on this server (ANTHROPIC_API_KEY is missing).')
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 90_000)
    let res: Response
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch (e) {
      clearTimeout(timer)
      if (attempt < 2) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue }
      throw new AiError(`Could not reach the AI service: ${(e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message}`)
    }
    clearTimeout(timer)
    const data = await res.json().catch(() => ({})) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    if (res.ok) return data
    // 429 rate limit, 529 overloaded, 5xx — retry a couple of times
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const after = Number(res.headers.get('retry-after'))
      await new Promise(r => setTimeout(r, (Number.isFinite(after) && after > 0 ? Math.min(after, 15) : 2 * (attempt + 1)) * 1000))
      continue
    }
    const msg = data?.error?.message ?? `HTTP ${res.status}`
    console.error('[ai] Claude error', res.status, msg)
    throw new AiError(res.status === 401 ? 'The AI service key is not valid.' : res.status === 429 ? 'The AI service is busy — please try again in a moment.' : `AI service error: ${msg}`, res.status === 400 ? 400 : 503)
  }
}

/**
 * Run a conversation turn: Claude may call tools (up to maxSteps rounds); returns the final text.
 * Tool errors are returned to Claude as tool results, so it can explain or try another way.
 */
export async function runAgent(o: { system: string; messages: Msg[]; tools?: Tool[]; handlers?: Record<string, ToolHandler>; maxTokens?: number; maxSteps?: number }): Promise<AgentResult> {
  const messages: Msg[] = [...o.messages]
  const out: AgentResult = { text: '', tokensIn: 0, tokensOut: 0, toolCalls: [] }
  const system = [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }]
  for (let step = 0; step < (o.maxSteps ?? 6); step++) {
    const data = await callClaude({ model: aiModel(), max_tokens: o.maxTokens ?? 1024, system, messages, ...(o.tools?.length ? { tools: o.tools } : {}) })
    const u = data.usage ?? {}
    out.tokensIn += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
    out.tokensOut += u.output_tokens ?? 0
    const content = (data.content ?? []) as Block[]
    const text = content.filter((b): b is { type: 'text'; text: string } => b.type === 'text').map(b => b.text).join('\n').trim()
    const uses = content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
    if (data.stop_reason !== 'tool_use' || !uses.length) { out.text = text; return out }
    messages.push({ role: 'assistant', content })
    const results: Block[] = []
    for (const u2 of uses) {
      const h = o.handlers?.[u2.name]
      try {
        if (!h) throw new Error(`Unknown tool ${u2.name}`)
        const r = await h(u2.input ?? {})
        results.push({ type: 'tool_result', tool_use_id: u2.id, content: typeof r === 'string' ? r : JSON.stringify(r).slice(0, 12000) })
        out.toolCalls.push({ name: u2.name, input: u2.input, ok: true })
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: u2.id, content: `Error: ${(e as Error).message}`, is_error: true })
        out.toolCalls.push({ name: u2.name, input: u2.input, ok: false })
      }
    }
    messages.push({ role: 'user', content: results })
  }
  out.text = 'Sorry — I could not finish that. Please try asking in a simpler way.'
  return out
}
