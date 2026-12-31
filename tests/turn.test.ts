import { describe, expect, it } from 'vitest';
import { createTurnDetector } from '../server/vad/turn.js';

const chunk = () => new Float32Array(5120); // ten windows
const flags = (speech: boolean) => Array<boolean>(10).fill(speech);

describe('turn detector', () => {
  it('ends after the configured silence and keeps a little audio around the speech', () => {
    const turn = createTurnDetector(() => 800);
    for (let i = 0; i < 20; i++) expect(turn.push(chunk(), flags(false))).toBeNull();
    expect(turn.push(chunk(), flags(true))).toBeNull();
    expect(turn.push(chunk(), flags(true))).toBeNull();
    expect(turn.push(chunk(), flags(false))).toBeNull();
    expect(turn.push(chunk(), flags(false))).toBeNull();
    const done = turn.push(chunk(), flags(false))!;
    // 0.3 s before the speech, the speech, and 0.3 s after it; not the whole silence.
    expect(done.length).toBe(4800 + 2 * 5120 + 4800);
  });

  it('forgets clicks and limits the length', () => {
    const turn = createTurnDetector(() => 800);
    turn.push(chunk(), [true, ...Array<boolean>(9).fill(false)]);
    for (let i = 0; i < 5; i++) expect(turn.push(chunk(), flags(false))).toBeNull();
    let long: Float32Array | null = null;
    for (let i = 0; i < 200 && !long; i++) long = turn.push(chunk(), flags(true));
    expect(long!.length).toBe(30 * 16000);
  });

  it('the manual button sends what was captured', () => {
    const turn = createTurnDetector(() => 800);
    expect(turn.finish()).toBeNull();
    turn.push(chunk(), flags(false));
    expect(turn.finish()!.length).toBe(5120);
    expect(turn.finish()).toBeNull();
  });
});
