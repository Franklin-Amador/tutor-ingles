/**
 * The only place native inference libraries are loaded from.
 *
 * onnxruntime ships with Microsoft telemetry ON in its Windows builds and opens HTTPS connections
 * (https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md). The variable must be set
 * BEFORE the library initialises, so loading goes through here and child processes inherit it.
 */
import { createRequire } from 'node:module';

export const PRIVATE_ENV = { ORT_DISABLE_TELEMETRY: '1' } as const;

export function privateEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, ...PRIVATE_ENV };
}

export async function loadOrt(): Promise<typeof import('onnxruntime-node')> {
  Object.assign(process.env, PRIVATE_ENV);
  return import('onnxruntime-node');
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export function loadSherpa(): any {
  Object.assign(process.env, PRIVATE_ENV);
  return createRequire(import.meta.url)('sherpa-onnx-node');
}
