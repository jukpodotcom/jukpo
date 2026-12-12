// Generates a 12-word Recovery key on the Device using unbiased random selection.

const WORDS = (
  "amber anchor apple arrow aspen basil beacon birch bramble breeze brook cabin canyon cedar cider clover " +
  "comet copper coral cotton crane dawn delta ember fable fern fjord flint garden glade harbor hazel " +
  "heron indigo island ivy juniper kettle lantern lemon linen maple meadow mint moss nectar oak orchid " +
  "pebble pepper pine plum quartz quiet raven river saffron sage summit thistle tulip velvet willow"
).split(" ");

/** Returns twelve distinct words for a new Recovery key. */
export function newRecoveryWords(): string[] {
  const remaining = [...WORDS];
  const chosen: string[] = [];
  for (let i = 0; i < 12; i++) {
    const index = randomIndex(remaining.length);
    const [word] = remaining.splice(index, 1);
    if (word !== undefined) chosen.push(word);
  }
  return chosen;
}

function randomIndex(bound: number): number {
  const maxUnbiased = Math.floor(0x1_0000_0000 / bound) * bound;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const value = buf[0];
    if (value !== undefined && value < maxUnbiased) return value % bound;
  }
}
