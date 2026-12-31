export function micMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'No tengo permiso para usar el micrófono. Permítelo desde el icono junto a la barra de direcciones y vuelve a intentarlo. También puedes escribir o cargar un archivo WAV.';
  }
  if (name === 'NotFoundError') return 'No encuentro ningún micrófono. Conecta uno, o escribe.';
  return `No se pudo usar el micrófono: ${(error as Error).message}`;
}
