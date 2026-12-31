/** Says, in plain words, what a silent tutor does and does not mean. */
const NAMES: Record<string, string> = {
  'z-s': 'la /z/ dicha como /s/ («zoo», «eyes»)',
  th: 'la /θ/ de «think» dicha como otra consonante',
  'ed-deletion': 'la terminación «-ed» que falta («walked»)',
};

export function Reliability({ reliable, conversation }: { reliable: string[] | undefined; conversation?: boolean }) {
  if (!reliable) return null;
  return (
    <div className="notice reliability">
      <p>Ahora mismo {conversation ? 'conversando ' : ''}solo puedo corregir con cierta fiabilidad:</p>
      <ul>
        {reliable.map((id) => (
          <li key={id}>{NAMES[id] ?? id}</li>
        ))}
      </ul>
      {conversation && (
        <p>
          La terminación «-ed» no la corrijo al conversar, porque el reconocimiento de voz a veces inventa o cambia
          las terminaciones. Para eso usa «Practicar».
        </p>
      )}
      <p>
        Incluso de estos se me escapan muchos, y los demás errores no los marco. <strong>Que no diga nada no significa
        que lo hayas pronunciado bien.</strong> «Posible, sin confirmar» no cuenta como error.
      </p>
    </div>
  );
}
