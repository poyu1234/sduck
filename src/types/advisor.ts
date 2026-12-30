/** Events streamed (NDJSON) from /api/claude/chat to the advisor chat. */
export type AdvisorEvent =
    | { type: 'tool'; name: string }                   // Claude called a Sduck tool
    | { type: 'text'; text: string }                   // a chunk of the reply
    | { type: 'done'; text: string; durationMs: number } // final reply (authoritative)
    | { type: 'error'; message: string };
