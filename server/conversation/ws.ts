/** WebSocket glue: one conversation at a time, bounded and validated messages. */
import { upgradeWebSocket } from '@hono/node-server';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { CONVERSATION, type ServerMessage } from '../../shared/tutor.js';
import { floatToPcm16, pcm16ToFloat } from '../../shared/pcm.js';
import type { Session, SessionDeps } from './session.js';
import { createSession } from './session.js';

export const clientMessage = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start') }),
  z.strictObject({ type: z.literal('end_turn') }),
  z.strictObject({ type: z.literal('typed'), text: z.string().trim().min(1).max(CONVERSATION.maxTypedLength) }),
  z.strictObject({ type: z.literal('interrupt') }),
  z.strictObject({ type: z.literal('playback_done') }),
  z.strictObject({ type: z.literal('skip_repeat') }),
  z.strictObject({ type: z.literal('finish') }),
]);

/** Stop queueing audio for a client that is not reading. */
const MAX_BUFFERED = 16 * 1024 * 1024;

export interface Opened {
  deps: Omit<SessionDeps, 'send' | 'sendAudio'>;
  simulated: boolean;
  notices: string[];
}

export interface Conversations {
  /** Throws an Error with a Spanish message when a conversation cannot start. */
  open(): Promise<Opened>;
  closed(): void;
}

export interface ConversationGate {
  handler: MiddlewareHandler;
  active(): boolean;
}

export function conversationGate(conversations: Conversations): ConversationGate {
  let busy = false;
  const handler = upgradeWebSocket(() => {
    let session: Session | null = null;
    let mine = false;
    let gone = false;
    let starting = false;

    type Socket = { send(data: string | Uint8Array<ArrayBuffer>): void; close(code?: number, reason?: string): void; raw?: unknown };
    const send = (ws: Socket, message: ServerMessage) => {
      if (!gone) ws.send(JSON.stringify(message));
    };

    async function start(ws: Socket): Promise<void> {
      if (starting || session) return;
      starting = true;
      try {
        const opened = await conversations.open();
        if (gone) return;
        session = createSession({
          ...opened.deps,
          send: (message) => send(ws, message),
          sendAudio(samples) {
            const buffered = (ws.raw as { bufferedAmount?: number } | undefined)?.bufferedAmount ?? 0;
            if (buffered > MAX_BUFFERED) return ws.close(1013, 'slow client');
            if (!gone) ws.send(new Uint8Array(floatToPcm16(samples).buffer));
          },
        });
        send(ws, { type: 'ready', simulated: opened.simulated, notices: opened.notices });
        session.start();
      } catch (error) {
        console.error(error);
        send(ws, { type: 'error', message: error instanceof Error ? error.message : 'No se pudo empezar.' });
        ws.close(1011, 'cannot start');
      } finally {
        starting = false;
      }
    }

    return {
      onOpen(_event, ws) {
        if (busy) {
          send(ws, { type: 'error', message: 'Ya hay una conversación abierta en otra pestaña.' });
          ws.close(1013, 'busy');
          return;
        }
        busy = mine = true;
      },
      onMessage(event, ws) {
        if (!mine) return;
        const data = event.data as unknown;
        if (typeof data !== 'string') {
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : (data as Uint8Array);
          if (bytes.byteLength === 0 || bytes.byteLength % 2 !== 0 || bytes.byteLength > CONVERSATION.maxMessageBytes) {
            return ws.close(1009, 'bad audio frame');
          }
          // Copy: the view may not be 2-byte aligned.
          session?.audio(pcm16ToFloat(new Int16Array(bytes.slice().buffer)));
          return;
        }
        let parsed;
        try {
          parsed = clientMessage.parse(JSON.parse(data));
        } catch {
          return ws.close(1008, 'bad message');
        }
        if (parsed.type === 'start') return void start(ws);
        if (!session) return;
        switch (parsed.type) {
          case 'end_turn':
            return session.endTurn();
          case 'typed':
            return session.typed(parsed.text);
          case 'interrupt':
            return session.interrupt();
          case 'playback_done':
            return session.playbackDone();
          case 'skip_repeat':
            return session.skipRepeat();
          case 'finish':
            return session.finish();
        }
      },
      onClose() {
        gone = true;
        session?.close();
        session = null;
        if (!mine) return;
        mine = busy = false;
        conversations.closed();
      },
      onError(error) {
        console.error(error);
      },
    };
  });
  return { handler, active: () => busy };
}
