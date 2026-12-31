/**
 * Natural sentences whose context strongly favours the right word. `say` is what the voice reads;
 * the evaluator is always given `text`. Half is for developing the evaluator ("dev"); the other
 * half ("held") is only ever reported as totals, never used to tune.
 */
export interface ContextPair {
  id: string;
  set: 'dev' | 'held';
  text: string;
  focus: string;
  /** The same sentence with the mispronunciation written out. */
  say: string;
}

const pair = (set: ContextPair['set'], id: string, text: string, focus: string, wrong: string): ContextPair => ({
  set, id, text, focus, say: text.replace(new RegExp(`\\b${focus}\\b`, 'i'), wrong),
});

export const CONTEXT_PAIRS: readonly ContextPair[] = [
  pair('dev', 'th-s', 'I think that is a good idea.', 'think', 'sink'),
  pair('dev', 'th-t', 'We need three tickets for the show.', 'three', 'tree'),
  pair('dev', 'v-b', 'This is a very good restaurant.', 'very', 'berry'),
  pair('dev', 'ih-iy', 'I need to sit down for a minute.', 'sit', 'seat'),
  pair('dev', 'iy-ih', 'Please leave your shoes by the door.', 'leave', 'live'),
  pair('dev', 'ae', 'My cat is sleeping on the sofa.', 'cat', 'cut'),
  pair('dev', 'z-s', 'His eyes are very blue.', 'eyes', 'ice'),
  pair('dev', 'sh-ch', 'She bought a new pair of shoes.', 'shoes', 'choose'),
  pair('dev', 'jh', 'He got a new job at the bank.', 'job', 'yob'),
  pair('dev', 'y-jh', 'I was there yesterday afternoon.', 'yesterday', 'jesterday'),
  pair('dev', 'eschool', 'The children go to school every day.', 'school', 'eschool'),
  pair('dev', 'final', 'It is very cold outside today.', 'cold', 'coal'),
  pair('dev', 'ed', 'She walked all the way home.', 'walked', 'walk'),
  pair('dev', 'th-s2', 'Thank you very much for your help.', 'Thank', 'Sank'),
  pair('dev', 'v-b2', 'We drove our van to the mountains.', 'van', 'ban'),
  pair('dev', 'ih-iy2', 'The ship arrived at the harbor.', 'ship', 'sheep'),

  pair('held', 'th-s', 'She is thinking about her future.', 'thinking', 'sinking'),
  pair('held', 'th-t', 'He thought about it all night.', 'thought', 'taught'),
  pair('held', 'v-b', 'I have to visit my grandmother.', 'visit', 'bisit'),
  pair('held', 'ih-iy', 'You have to give it back tomorrow.', 'give', 'geeve'),
  pair('held', 'iy-ih', 'He wants to eat a sandwich.', 'eat', 'it'),
  pair('held', 'ae', 'I left my bag on the train.', 'bag', 'bug'),
  pair('held', 'ah', 'Come and have lunch with us.', 'lunch', 'lanch'),
  pair('held', 'z-s', 'The zoo opens at nine o\'clock.', 'zoo', 'sue'),
  pair('held', 'sh-ch', 'We should wash the car this afternoon.', 'wash', 'watch'),
  pair('held', 'jh', 'Orange juice is good for breakfast.', 'juice', 'yuice'),
  pair('held', 'y-jh', 'Last year we traveled to Spain.', 'year', 'jeer'),
  pair('held', 'eschool', 'I will study Spanish next year.', 'study', 'estudy'),
  pair('held', 'final', 'Can you help me with this?', 'help', 'hell'),
  pair('held', 'ed', 'They played outside all afternoon.', 'played', 'play'),
  pair('held', 'th-s2', 'I brush my teeth every morning.', 'teeth', 'teess'),
  pair('held', 'v-b2', 'The river is very deep here.', 'river', 'riber'),
];
