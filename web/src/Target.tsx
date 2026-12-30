export const isFocus = (word: string, focus: string | undefined) =>
  !!focus && word.toLowerCase().replace(/[^a-z']/g, '') === focus.toLowerCase();

/** The sentence to read, with the focus word marked (underline and weight, not only colour). */
export function Target({ text, focus }: { text: string; focus: string | undefined }) {
  return (
    <p className="target" lang="en">
      {text.split(/(\s+)/).map((part, i) => (isFocus(part, focus) ? <mark key={i}>{part}</mark> : part))}
    </p>
  );
}
