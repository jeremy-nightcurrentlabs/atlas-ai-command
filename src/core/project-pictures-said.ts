// What the person reads about pictures for a project, apart from the screen itself: the questions and the reasons. It stands by itself
// so that tools/words.ts finds it for the translations, one sentence at a time, and nothing of what a model is told (parts/project-pictures.ts).

/** How long it takes, in round numbers. Rounded up, because waiting longer than promised is worse. */
export function timeSaid(ms: number): string {
  const s = Math.max(10, Math.ceil(ms / 10_000) * 10);
  return s < 90 ? `This takes about ${s} seconds.` : `This takes about ${Math.ceil(s / 60)} minutes.`;
}

/** What a yes does. n: pictures to make. photos: places for photos of real people. had: how many are there already. swap: the model that has to make room. */
export function planSaid(o: { n: number; model?: string; photos: number; name: string; had: number; later: boolean; ms?: number; swap?: string }): string {
  return [
    o.n === 1 && o.model ? `Make 1 picture with ${o.model} in "${o.name}".` : '',
    o.n > 1 && o.model ? `Make ${o.n} pictures with ${o.model} in "${o.name}".` : '',
    o.photos ? `Places for photos of real people in "${o.name}": ${o.photos}.` : '',
    o.photos ? 'Atlas does not make up their faces.' : '',
    o.later ? 'They are made when all parts of the work are built.' : '',
    o.ms ? timeSaid(o.ms) : '',
    o.swap ? `${o.swap} makes room on the graphics card and is loaded again afterwards.` : '',
    o.had ? `Pictures that are there now and will be replaced: ${o.had}.` : '',
    o.had ? 'A copy of each is kept.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The one question where there is no picture model. */
export const offerSaid = (n: number, o: { name: string; size: string; licence: string }, name: string) =>
  [
    n === 1 ? 'This project needs 1 picture, and there is no model on this PC that can make it.' : `This project needs ${n} pictures, and there is no model on this PC that can make them.`,
    `Your yes downloads ${o.name} (${o.size}) from Hugging Face, makes the pictures on this PC and saves them in "${name}".`,
    'It is free and open source, for private use and for business.',
    `Licence: ${o.licence}.`,
    'If you say no, the pictures are drawn in a simple way instead.',
  ].join(' ');
export const OFFER_YES = 'Yes, download it';

/** Why something did not work. */
export const WHY = {
  stopped: 'it was stopped',
  not: 'it could not be made',
  unknown: 'Atlas does not know that picture any more.',
  none: 'There is no model on this PC that can make pictures. Get one on the Models screen first.',
  twice: 'This picture is being made already.',
  words: 'Say in a few more words what the picture should show.',
  earlier: 'There is no earlier version of this picture.',
  ended: 'That has ended already.',
  model: 'That model cannot make pictures here.',
  large: 'That picture is too large.',
  kind: 'That is not a picture Atlas can use.',
};
