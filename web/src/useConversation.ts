/** Browser side of the conversation: WebSocket, microphone stream and playback. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { floatToPcm16, pcm16ToFloat } from '../../shared/pcm';
import type { ClientMessage, ConversationState, ServerMessage, SummaryItem } from '../../shared/tutor';
import type { Correction, WordResult } from '../../shared/types';
import { createPlayer, startStreaming, stopPlayback } from './audio';
import { micMessage } from './micError';

export interface Bubble {
  key: string;
  who: 'user' | 'tutor';
  text: string;
  kind?: string;
  turn?: number;
  id?: number;
  audio?: { samples: Float32Array<ArrayBuffer>; sampleRate: number }[];
  words?: WordResult[];
  main?: Correction | null;
}

export type Phase = 'off' | 'connecting' | ConversationState;

export function useConversation(visible: boolean) {
  const [phase, setPhase] = useState<Phase>('off');
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [repeat, setRepeat] = useState<{ chunk: string; word: string } | null>(null);
  const [summary, setSummary] = useState<SummaryItem[] | null>(null);
  const [error, setError] = useState('');
  const [micError, setMicError] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [level, setLevel] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  const player = useRef<ReturnType<typeof createPlayer> | null>(null);
  const microphone = useRef<(() => void) | null>(null);
  const binary = useRef<((samples: Float32Array<ArrayBuffer>) => void) | null>(null);
  const listening = useRef(false);
  const shown = useRef(visible);
  shown.current = visible;

  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);

  const stop = useCallback(() => {
    socket.current?.close();
    socket.current = null;
    microphone.current?.();
    microphone.current = null;
    player.current?.close();
    player.current = null;
    listening.current = false;
    setPhase('off');
    setRepeat(null);
    setLevel(0);
  }, []);

  useEffect(() => stop, [stop]);

  const update = (match: (b: Bubble) => boolean, change: (b: Bubble) => Bubble) =>
    setBubbles((all) => all.map((b) => (match(b) ? change(b) : b)));

  function receive(message: ServerMessage) {
    switch (message.type) {
      case 'ready':
        setNotices(message.notices);
        return;
      case 'state':
        listening.current = message.state === 'listening' || message.state === 'repeat';
        setPhase(message.state);
        if (message.state === 'repeat' && message.chunk) setRepeat({ chunk: message.chunk, word: message.word ?? '' });
        if (message.state === 'listening') setRepeat(null);
        return;
      case 'user':
        setBubbles((all) => [...all, { key: `u${message.turn}`, who: 'user', text: message.text, turn: message.turn }]);
        return;
      case 'user_audio':
        binary.current = (samples) =>
          update((b) => b.key === `u${message.turn}`, (b) => ({ ...b, audio: [{ samples, sampleRate: 16000 }] }));
        return;
      case 'assessment':
        update((b) => b.key === `u${message.turn}`, (b) => ({ ...b, words: message.words, main: message.main }));
        return;
      case 'tutor':
        setBubbles((all) => [
          ...all,
          { key: `t${message.id}`, who: 'tutor', text: '', kind: message.kind, id: message.id, audio: [] },
        ]);
        return;
      case 'sentence': {
        const key = `t${message.id}`;
        update((b) => b.key === key, (b) => ({ ...b, text: `${b.text} ${message.text}`.trim() }));
        if (message.sampleRate > 0) {
          binary.current = (samples) => {
            const clip = { samples, sampleRate: message.sampleRate };
            update((b) => b.key === key, (b) => ({ ...b, audio: [...(b.audio ?? []), clip] }));
            player.current?.enqueue(samples, message.sampleRate);
          };
        }
        return;
      }
      case 'speech_end':
        player.current?.whenDrained(() => send({ type: 'playback_done' }));
        return;
      case 'stop_audio':
        player.current?.stop();
        return;
      case 'summary':
        setSummary(message.items);
        return;
      case 'error':
        setError(message.message);
        return;
    }
  }

  async function start() {
    stop();
    setBubbles([]);
    setSummary(null);
    setError('');
    setMicError('');
    setNotices([]);
    setPhase('connecting');
    // Created inside the click so the browser lets it play.
    player.current = createPlayer();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/conversation`);
    ws.binaryType = 'arraybuffer';
    socket.current = ws;
    ws.onopen = () => send({ type: 'start' });
    ws.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (socket.current !== ws) return;
      if (typeof data === 'string') return receive(JSON.parse(data) as ServerMessage);
      const handle = binary.current;
      binary.current = null;
      handle?.(pcm16ToFloat(new Int16Array(data)) as Float32Array<ArrayBuffer>);
    };
    ws.onclose = () => {
      if (socket.current !== ws) return;
      socket.current = null;
      stop();
    };
    try {
      const release = await startStreaming((samples) => {
        // Half duplex: send only while it is our turn and the screen is visible.
        if (!listening.current || !shown.current || ws.readyState !== WebSocket.OPEN) return;
        let peak = 0;
        for (const s of samples) peak = Math.max(peak, Math.abs(s));
        setLevel(peak);
        ws.send(floatToPcm16(samples));
      });
      if (socket.current === ws) microphone.current = release;
      else release();
    } catch (e) {
      setMicError(micMessage(e));
    }
  }

  const interrupt = useCallback(() => {
    player.current?.stop();
    stopPlayback();
    send({ type: 'interrupt' });
  }, [send]);

  return { phase, bubbles, repeat, summary, error, micError, notices, level, start, stop, send, interrupt };
}
