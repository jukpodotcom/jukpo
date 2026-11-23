/**
 * How a Space looks: its icon and its colour, as the names the record stores
 * (`space.set` icon and colour are plain strings), and the search of the icon
 * catalogue.
 *
 * Hides: the catalogue (which icons are offered, what each is called, which
 * words find it) and the palette's names. What the colours and the icons
 * *look* like is the UI's (theme.css has each colour's value for both themes;
 * the UI maps an icon's id to its drawing): the core knows only the ids, so
 * adding an icon or a colour is one entry here and one there, and a test in
 * the UI proves the two agree.
 *
 * What a caller may rely on: `styleOf` always answers with an icon and colour
 * this app has, whatever another device or a newer Jukpo wrote (an unknown
 * name is the default); `searchIcons` is a pure ranking, and an empty query
 * is the whole catalogue in its own order.
 */

export interface IconEntry {
  readonly id: string;
  readonly label: string;
  /** Other words that find it: "dna" is found by "genes". */
  readonly keywords: readonly string[];
}

const icon = (id: string, label: string, keywords = ""): IconEntry => ({ id, label, keywords: keywords.split(" ").filter(Boolean) });

/** The catalogue, in the order it is shown when nothing is searched: the learner's own subjects first, then things and places. */
export const ICONS: readonly IconEntry[] = [
  icon("layers", "Layers", "space default stack"),
  icon("book-open", "Open book", "read study literature"),
  icon("library", "Library", "books shelves"),
  icon("graduation-cap", "Graduation cap", "school university degree exam"),
  icon("brain", "Brain", "mind psychology neuroscience memory"),
  icon("lightbulb", "Light bulb", "idea insight"),
  icon("flask-conical", "Flask", "chemistry lab science experiment"),
  icon("atom", "Atom", "physics chemistry particle"),
  icon("microscope", "Microscope", "biology lab cells science"),
  icon("dna", "DNA", "genes genetics biology"),
  icon("leaf", "Leaf", "plants botany nature photosynthesis"),
  icon("sprout", "Sprout", "growth garden seed"),
  icon("flower-2", "Flower", "botany garden"),
  icon("trees", "Trees", "forest ecology nature"),
  icon("tree-pine", "Pine tree", "forest nature"),
  icon("sun", "Sun", "light solar day astronomy"),
  icon("moon", "Moon", "night astronomy"),
  icon("cloud-rain", "Rain", "weather climate meteorology"),
  icon("snowflake", "Snowflake", "winter ice cold"),
  icon("flame", "Flame", "fire heat energy"),
  icon("droplets", "Droplets", "water hydrology fluid"),
  icon("mountain", "Mountain", "geology hiking climb"),
  icon("globe", "Globe", "world geography earth countries"),
  icon("map", "Map", "geography places cartography"),
  icon("compass", "Compass", "navigation direction explore"),
  icon("landmark", "Landmark", "history government politics civics"),
  icon("scroll-text", "Scroll", "history law text manuscript"),
  icon("pen-tool", "Pen tool", "design drawing vector"),
  icon("pencil", "Pencil", "writing draw notes"),
  icon("palette", "Palette", "art colour painting design"),
  icon("music", "Music note", "song theory"),
  icon("guitar", "Guitar", "music instrument"),
  icon("piano", "Piano", "music instrument keys"),
  icon("mic", "Microphone", "speaking singing podcast voice"),
  icon("headphones", "Headphones", "listening audio music"),
  icon("film", "Film", "cinema movies video"),
  icon("camera", "Camera", "photography photo"),
  icon("image", "Picture", "photo art image"),
  icon("theater", "Theatre", "drama acting stage"),
  icon("gamepad-2", "Game controller", "games video gaming"),
  icon("dices", "Dice", "probability games chance"),
  icon("puzzle", "Puzzle", "logic problem solving"),
  icon("trophy", "Trophy", "competition win sport"),
  icon("medal", "Medal", "award achievement"),
  icon("target", "Target", "goal aim focus"),
  icon("swords", "Swords", "fencing martial combat strategy"),
  icon("shield", "Shield", "security safety defence"),
  icon("lock", "Lock", "security privacy cryptography"),
  icon("key", "Key", "cryptography access"),
  icon("code", "Code", "programming software"),
  icon("terminal", "Terminal", "command line shell programming"),
  icon("cpu", "Chip", "computer hardware processor"),
  icon("database", "Database", "data sql storage"),
  icon("server", "Server", "backend infrastructure systems cloud"),
  icon("network", "Network", "networking graph system design"),
  icon("wifi", "Wi-Fi", "wireless networking"),
  icon("smartphone", "Phone", "mobile apps"),
  icon("laptop", "Laptop", "computer work"),
  icon("bot", "Robot", "ai machine learning automation"),
  icon("binary", "Binary", "bits computing digital"),
  icon("braces", "Braces", "code json programming"),
  icon("git-branch", "Branch", "git version control"),
  icon("bug", "Bug", "debugging testing"),
  icon("wrench", "Wrench", "repair tools engineering"),
  icon("hammer", "Hammer", "build carpentry tools"),
  icon("cog", "Cog", "engineering mechanics settings"),
  icon("calculator", "Calculator", "maths arithmetic accounting"),
  icon("sigma", "Sigma", "maths statistics sums"),
  icon("pi", "Pi", "maths geometry"),
  icon("function-square", "Function", "maths calculus algebra"),
  icon("chart-bar", "Bar chart", "statistics data analytics"),
  icon("chart-line", "Line chart", "statistics trends data"),
  icon("chart-pie", "Pie chart", "statistics data"),
  icon("trending-up", "Trending up", "economics growth markets"),
  icon("coins", "Coins", "money finance economics"),
  icon("banknote", "Banknote", "money cash finance"),
  icon("wallet", "Wallet", "money budget personal finance"),
  icon("briefcase", "Briefcase", "business career work"),
  icon("building-2", "Building", "company architecture city"),
  icon("scale", "Scales", "law justice ethics balance"),
  icon("gavel", "Gavel", "law court legal"),
  icon("heart-pulse", "Heartbeat", "medicine health cardiology"),
  icon("stethoscope", "Stethoscope", "medicine nursing doctor clinical"),
  icon("pill", "Pill", "pharmacology medicine drugs"),
  icon("syringe", "Syringe", "medicine vaccine nursing"),
  icon("activity", "Activity", "health fitness signal"),
  icon("apple", "Apple", "nutrition food health"),
  icon("utensils", "Cutlery", "food cooking meals"),
  icon("chef-hat", "Chef hat", "cooking cuisine kitchen"),
  icon("coffee", "Coffee", "drink cafe barista"),
  icon("wine", "Wine", "drink sommelier"),
  icon("languages", "Languages", "translation spanish french japanese german linguistics"),
  icon("message-circle", "Speech bubble", "conversation talk communication"),
  icon("messages-square", "Conversation", "dialogue discussion debate"),
  icon("users", "People", "social community teams sociology"),
  icon("baby", "Baby", "child development parenting"),
  icon("dumbbell", "Dumbbell", "fitness strength training gym"),
  icon("bike", "Bicycle", "cycling sport"),
  icon("footprints", "Footprints", "walking running steps"),
  icon("tent", "Tent", "camping outdoors"),
  icon("plane", "Plane", "flying aviation travel"),
  icon("car", "Car", "driving vehicles"),
  icon("train", "Train", "rail transport"),
  icon("ship", "Ship", "sailing maritime boats"),
  icon("rocket", "Rocket", "space spaceflight launch startup"),
  icon("satellite", "Satellite", "space orbit communications"),
  icon("telescope", "Telescope", "astronomy stars space"),
  icon("orbit", "Orbit", "astronomy planets physics"),
  icon("star", "Star", "favourite astronomy"),
  icon("sparkles", "Sparkles", "magic new"),
  icon("zap", "Lightning", "electricity energy power"),
  icon("gem", "Gem", "gemstone mineral jewellery"),
  icon("crown", "Crown", "monarchy chess royalty"),
  icon("bookmark", "Bookmark", "save reading"),
  icon("flag", "Flag", "country milestone"),
  icon("calendar", "Calendar", "dates planning schedule"),
  icon("clock", "Clock", "time watch"),
  icon("hourglass", "Hourglass", "time patience history"),
  icon("lamp", "Lamp", "design interior light"),
  icon("house", "House", "home architecture"),
  icon("bird", "Bird", "ornithology birds nature"),
  icon("fish", "Fish", "marine biology aquarium fishing"),
  icon("cat", "Cat", "animals pets"),
  icon("dog", "Dog", "animals pets"),
  icon("paw-print", "Paw print", "animals zoology"),
  icon("shell", "Shell", "sea marine beach"),
];

export const DEFAULT_ICON = "layers";

/** The palette's ids, in the order shown. Each has a value for Graphite and for Paper in `theme.css` (`--space-<id>`). */
export const COLOURS = [
  { id: "sage", label: "Sage" },
  { id: "peach", label: "Peach" },
  { id: "sky", label: "Sky" },
  { id: "lilac", label: "Lilac" },
  { id: "rose", label: "Rose" },
  { id: "amber", label: "Amber" },
  { id: "teal", label: "Teal" },
  { id: "stone", label: "Stone" },
] as const;
export type ColourId = (typeof COLOURS)[number]["id"];
/** A real hue, not the palette's grey: a Space nobody has coloured still reads as one. */
export const DEFAULT_COLOUR: ColourId = "sage";

export interface Style {
  readonly icon: string;
  readonly colour: ColourId;
}

/** A Space's icon and colour as this app shows them. */
export function styleOf(space: { readonly icon: string | null; readonly colour: string | null }): Style {
  return {
    icon: ICONS.some((i) => i.id === space.icon) ? space.icon! : DEFAULT_ICON,
    colour: COLOURS.find((c) => c.id === space.colour)?.id ?? DEFAULT_COLOUR,
  };
}

/**
 * The icons that answer `query`: every word of it must start a word of the
 * icon's name or keywords, or be inside its name; a name match comes before a
 * keyword match, and an exact id before both. Ties keep the catalogue's order.
 */
export function searchIcons(query: string): readonly IconEntry[] {
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (words.length === 0) return ICONS;
  const scored: { entry: IconEntry; score: number; order: number }[] = [];
  ICONS.forEach((entry, order) => {
    const name = entry.label.toLowerCase().split(/[\s-]+/).concat(entry.id.split("-"));
    let score = 0;
    for (const w of words) {
      const best = entry.id === w ? 4 : name.some((n) => n.startsWith(w)) ? 3 : entry.label.toLowerCase().includes(w) ? 2 : entry.keywords.some((k) => k.startsWith(w)) ? 1 : 0;
      if (best === 0) return;
      score += best;
    }
    scored.push({ entry, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.entry);
}
