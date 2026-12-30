import { statSync } from 'node:fs';
import { join } from 'node:path';

export interface ModelFile {
  name: string;
  size: number;
  sha256?: string;
}

export const MODEL = {
  repository: 'mehuljain97/accent-improver-wav2vec2-onnx',
  license: 'Apache-2.0',
  /** Pinned repository commit, so the files cannot change under us. */
  revision: 'e579117b8b8b553cccc0676cc098a959a780548c',
  get baseUrl() {
    return `https://huggingface.co/${this.repository}/resolve/${this.revision}/`;
  },
  files: [
    {
      name: 'model_int8.onnx',
      size: 359341074,
      sha256: 'dba0d3a0781b0d746619304dbfe57feae4ffd3273a77726be3f5bcc0c6b0e3fd',
    },
    {
      name: 'vocab.json',
      size: 4637,
      sha256: 'd732ab2456c0c017930001dc9af0b41b3b93d25b2eb9740bf9d925508d7d87d0',
    },
  ] satisfies ModelFile[],
};

/** Files only reach their final name after verification; the size check catches later damage. */
export function isInstalled(directory: string, files: readonly ModelFile[] = MODEL.files): boolean {
  return files.every((f) => {
    try {
      return statSync(join(directory, f.name)).size === f.size;
    } catch {
      return false;
    }
  });
}
