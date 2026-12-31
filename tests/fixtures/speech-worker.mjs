// Protocol-level stand-in for the sherpa child process.
process.on('message', (m) => {
  if (m.op === 'stt' && m.samples.length === 1) return process.exit(1);
  if (m.op === 'stt' && m.samples.length === 2) return; // never answers
  if (m.op === 'tts') return process.send({ id: m.id, error: 'sin voz' });
  process.send({ id: m.id, value: m.op === 'stt' ? `heard ${m.samples.length}` : true });
});
process.on('disconnect', () => process.exit(0));
