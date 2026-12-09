// Regelverket för Napoleonic Hex General. Alla siffror som styr striden finns här.
// Ändra helst i spelets regelvy (📜 Regelverket). Körs spelet med `python3 dev_server.py`
// kan regelvyn spara filen och pusha den till GitHub direkt.
const RULES = {
  "units": {
    "inf": { "str": 5, "move": 2, "fireMove": 1, "turn": 2, "dice": [3, 2] },
    "cav": { "str": 4, "move": 4, "fireMove": 3, "turn": 1, "dice": [3, 1] },
    "art": { "str": 2, "move": 1, "fireMove": 0, "turn": 1, "dice": [4, 3, 2, 1, 1] },
    "ski": { "str": 2, "move": 3, "fireMove": 2, "turn": 2, "dice": [2, 1, 1] }
  },
  "aim": { "straight": 0, "angled": -1, "back": -3 },
  "flank": { "inf": [0, 0, 1, 2], "cav": [0, 0, 1, 2], "art": [0, 0, 0, 0], "ski": [0, 1, 1, 2] },
  "terrain": {
    "F": { "mod": -1, "cavMod": -1, "blocksLOS": true, "stopsMove": true, "ignoreFlags": 1, "skiExtra": -1, "noFireAfterMove": true, "artExtra": 0 },
    "T": { "mod": -1, "cavMod": -2, "blocksLOS": true, "stopsMove": true, "ignoreFlags": 1, "skiExtra": 0, "noFireAfterMove": true, "artExtra": -1 },
    "H": { "mod": -1, "cavMod": -1, "blocksLOS": true, "stopsMove": false, "ignoreFlags": 0, "skiExtra": 0, "noFireAfterMove": false, "artExtra": 0 }
  },
  "faces": { "inf": 2, "cav": 1, "art": 1, "flag": 1, "sabre": 1 },
  "support": { "one": 33, "two": 67 },
  "combat": { "minDice": 1, "cavAdvance": true },
  "battle": { "ordersPer10": 4, "winPer10": 6 },
  "realMap": { "maxTownPct": 30, "hillPct": 18 },
  "square": { "attack": -1, "defense": 0, "vsCav": -1 },
  "move": { "backStepTurn": 3 },
  "charge": { "dice": 1, "minMove": 2 }
};
