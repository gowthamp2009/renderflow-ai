// Handwritten sample scripts (one narration line per shot) so every style can be tried in one click.
export interface SampleScript { title: string; text: string }

export const SAMPLES: Record<string, SampleScript[]> = {
  'deep-dive': [
    {
      title: 'What Happens If You Hold Your Breath?',
      text: [
        'What happens if you hold your breath for ten minutes?',
        "At first your diaphragm starts to spasm, which is your body's alarm telling you to breathe.",
        'Your oxygen level drops and your brain signals the heart to slow down.',
        'Your spleen contracts and releases extra red blood cells to carry more oxygen.',
        'Then your blood turns darker, and your fingertips and lips start to look blue.',
        'Finally, your brain makes you pass out so your body can breathe on its own again.',
      ].join('\n'),
    },
  ],
  'night-file': [
    {
      title: 'The Man Who Jumped Out Of A Plane',
      text: [
        'November twenty-fourth, nineteen seventy-one.',
        'A man in a dark suit boards a flight from Portland to Seattle.',
        'He hands a note to a flight attendant and opens his briefcase.',
        'Inside, he shows her a bomb.',
        'He demands two hundred thousand dollars in cash and four parachutes.',
        'After the plane takes off again, he jumps into the storm and is never seen again.',
      ].join('\n'),
    },
  ],
  'inside-out': [
    {
      title: 'Why Does Your Stomach Growl?',
      text: [
        'What happens if your stomach growls in a quiet room?',
        'That rumble is called borborygmi, and it is just gas and liquid moving through your gut.',
        'Your intestines squeeze in waves all day long to push food along.',
        'When your stomach is empty, those waves echo through the empty space.',
        'So the growl is not hunger itself. It is your gut cleaning house, and it happens even when you are not hungry.',
      ].join('\n'),
    },
  ],
  'stick-story': [
    {
      title: 'What If The Power Goes Out For 3 Days?',
      text: [
        'What would you do if the power goes out for three days?',
        'Step one: fill every clean container with water before the tap pressure drops.',
        'Step two: keep your fridge closed. A full fridge stays cold for about a day.',
        'Step three: unplug computers and TVs so a returning surge cannot fry them.',
        'Step four: use one room, keep everyone warm, and never run a generator indoors.',
        'Stay calm, and the blackout is just a few quiet nights.',
      ].join('\n'),
    },
  ],
  'paper-atlas': [
    {
      title: 'How The Great Fire Of London Started',
      text: [
        'In sixteen sixty-six, a fire began in a bakery on Pudding Lane.',
        'London was a city of timber houses packed tightly together.',
        'A strong east wind carried sparks from street to street.',
        'Within four days, more than thirteen thousand houses were gone.',
        'Yet only a handful of deaths were recorded, and the city was rebuilt in brick and stone.',
      ].join('\n'),
    },
  ],
  'tall-tale': [
    {
      title: 'The Family Who Mailed Their Children',
      text: [
        'In nineteen fourteen, a family mailed their daughter by parcel post.',
        'They lived in Ohio and wanted to visit grandma in Pennsylvania.',
        'A train ticket cost more than postage, and the girl was just under the weight limit.',
        'So her parents stamped her, insured her for fifty dollars, and put her on the mail train.',
        'The postmaster caught on after the second child, her four-year-old brother.',
        'The Post Office banned mailing children, and the family went back to the railway.',
      ].join('\n'),
    },
  ],
};
