/**
 * Sentences for listening practice, written for this project. In them 's only means "is" (or "let's")
 * and 'd only "would"; dictation.ts relies on that.
 */
export type PhraseLevel = 'facil' | 'media' | 'dificil';

export const LEVEL_LABELS: Record<PhraseLevel, string> = { facil: 'Fácil', media: 'Media', dificil: 'Difícil' };

export const PHRASES: Record<PhraseLevel, string[]> = {
  facil: [
    "I'm really hungry right now.",
    'Where do you work?',
    'The coffee is too hot.',
    "She doesn't like cold weather.",
    'Can you help me, please?',
    'My head hurts a lot.',
    'We live near the station.',
    'Do you have any plans?',
    'This bag is very heavy.',
    "I don't understand the question.",
    'He walks his dog every morning.',
    'What time is the meeting?',
    "It's a beautiful day today.",
    'I need a glass of water.',
    'Are you tired after work?',
    'The kitchen smells really good.',
    'Turn left at the corner.',
    'How much is this shirt?',
    "They aren't home right now.",
    'I usually cook dinner at home.',
  ],
  media: [
    'I forgot to charge my phone last night.',
    "We're going to visit my parents next weekend.",
    'Did you finish the report before the deadline?',
    "She'll call you as soon as she lands.",
    "I haven't eaten anything since this morning.",
    'The flight was delayed because of the storm.',
    "He couldn't sleep, so he watched a movie.",
    'Would you like something to drink while you wait?',
    "I'd rather stay home and read a book.",
    "They've already sold all the tickets for tonight.",
    'What did the doctor say about your back?',
    "I won't be able to join you tomorrow.",
    'We had a great time at the beach yesterday.',
    "You should drink more water when it's hot.",
    'I was so nervous before my job interview.',
    'Are you going to take the bus or walk?',
    'My boss wants us to work late on Friday.',
    "It didn't rain at all during our trip.",
    'Can we talk about this after lunch?',
    "I'm thinking about learning how to cook.",
  ],
  dificil: [
    'If I had known you were coming, I would have baked something.',
    "I've been looking forward to this vacation for almost three months.",
    'Could you pick up some bread on your way back from the office?',
    "She would have called you if her battery hadn't run out.",
    "We ran out of time, so we'll have to finish it tomorrow.",
    "I'm not sure whether I turned off the stove before we left.",
    "If it doesn't stop raining, we might have to call off the picnic.",
    'Have you ever tried to put up a tent in the dark?',
    "He's going to look after the kids while we're out for dinner.",
    'I should have checked the address before I got in the car.',
    "They've been working on that bridge since before we moved here.",
    'Let me know if you want me to save you a seat.',
    "I'd appreciate it if you could get back to me by Thursday.",
    'What would you do if you could take a whole year off?',
    "I used to wake up early, but lately I can't get out of bed.",
    "You'll feel a lot better once you've had some time to rest.",
    'As far as I can tell, nobody has figured out what went wrong.',
    "I wouldn't have taken the highway if I had seen the traffic report.",
    "We've been meaning to have you over, but things keep coming up.",
    'By the time we got there, the store had already closed for the night.',
  ],
};

/**
 * A random phrase of the level among the least heard ones: all of them come up before any repeats,
 * and the last one heard never comes twice in a row.
 */
export function nextPhrase(level: PhraseLevel, seen: string[], random = Math.random): string {
  const others = PHRASES[level].filter((phrase) => phrase !== seen.at(-1));
  const times = others.map((phrase) => seen.filter((s) => s === phrase).length);
  const least = Math.min(...times);
  const pool = others.filter((_, i) => times[i] === least);
  return pool[Math.floor(random() * pool.length)]!;
}
