import { speakNumbers } from "./french-numbers";

/**
 * What the « lire » button hands to the TTS voice: an agent message rewritten as plain French prose.
 * The native engine splits on line breaks and sentence ends (and turns « : » and « ; » into commas), so every
 * line ends with punctuation, and tables become one sentence per row instead of a stream of cells.
 */

const CODE_EXTENSIONS =
  "tsx?|jsx?|mjs|cjs|kts?|java|py|rs|go|rb|php|css|scss|html|json|yaml|yml|toml|md|mdx|sh|bash|zsh|gradle|xml|sql|lock|txt";

function humanizeIdentifier(token: string): string {
  return token
    .replace(new RegExp(`\\.(?:${CODE_EXTENSIONS})\\b`, "gi"), "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

function pathName(path: string): string {
  const name = path
    .replace(/(?:#L\d+(?:-L\d+)?|:\d+(?::\d+)?)$/i, "")
    .split("/")
    .findLast(Boolean);
  return humanizeIdentifier(name ?? path) || "fichier";
}

/** Units and signs the voice stumbles on, written as they are said. */
const SPOKEN_SYMBOLS: Array<[RegExp, string]> = [
  [/✅|✔️?/gu, " oui "],
  [/❌|✖️?|✗/gu, " non "],
  [/\s*(?:→|⇒|->|=>|<-|←)\s*/g, ", "],
  [/(?:≈|~)\s*(?=\d)/g, "environ "],
  [/≥\s*/g, "au moins "],
  [/≤\s*/g, "au plus "],
  [/(\d)\s*×\s*(?=\d)/g, "$1 fois "],
  [/(\d)\s*%/g, "$1 pour cent"],
  [/(\d)\s*€/g, "$1 euros"],
  [/(\d)\s*°C\b/g, "$1 degrés"],
  [/(\d)\s*ms\b/g, "$1 millisecondes"],
  [/(\d)\s*Ko\b/g, "$1 kilo-octets"],
  [/(\d)\s*Mo\b/g, "$1 méga-octets"],
  [/(\d)\s*Go\b/g, "$1 giga-octets"],
  [/(\d)\s*To\b/g, "$1 téra-octets"],
  [/(\d)\s*kHz\b/g, "$1 kilohertz"],
  [/(\d{1,2})\s*h\s*(\d{2})\b/g, "$1 heures $2"],
  [/(\d{1,2})\s*h\b/g, "$1 heures"],
];

function spokenInline(text: string): string {
  let out = text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(?:https?|file|wss?):\/\/\S+/g, "")
    // Git hashes (letters AND digits: a large number is not a hash).
    .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}(?:\.\.[0-9a-f]{7,40})?\b/gi, "")
    .replace(/`([^`]+)`/g, (_m, inner: string) => {
      const code = inner.trim();
      if (code.includes("/") && code.length < 160 && !code.includes(" ")) return pathName(code);
      return code.length > 56 ? "" : humanizeIdentifier(code);
    })
    .replace(/(?:~|\.{1,2})?(?:\/[\w.@-]+){2,}(?:#L\d+(?:-L\d+)?)?/g, pathName)
    .replace(new RegExp(`(?:[\\w.-]+/)+[\\w.-]+\\.(?:${CODE_EXTENSIONS})\\b`, "gi"), pathName)
    .replace(new RegExp(`\\b[\\w-]+\\.(?:${CODE_EXTENSIONS})\\b`, "gi"), humanizeIdentifier)
    .replace(/\b[A-Za-z]+(?:_[A-Za-z0-9]+)+\b/g, humanizeIdentifier)
    .replace(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, humanizeIdentifier);
  for (const [pattern, spoken] of SPOKEN_SYMBOLS) out = out.replace(pattern, spoken);
  out = out.replace(/(?<![\d/])([1-9]\d*)\/([1-9]\d*)(?![\d/])/g, (m, a: string, b: string) =>
    Number(a) <= Number(b) ? `${a} sur ${b}` : m,
  );
  return (
    speakNumbers(out)
      .replace(/[*~#]+|(?<![\w])_+|_+(?![\w])/g, "")
      .replace(/\(\s*\)/g, "")
      // The voice drops parentheses without pausing: say the aside between commas.
      .replace(/\s*\(\s*/g, ", ")
      .replace(/\s*\)/g, ",")
      .replace(/,\s*(?=[.,!?…:;])/g, "")
      .replace(/^\s*,\s*|\s*,\s*$/g, "")
      .replace(/\s+([.,!?…])/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function asSentence(text: string): string {
  const trimmed = text.replace(/[\s,;:]+$/, "");
  if (!trimmed) return "";
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => spokenInline(cell));
}

const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * One sentence per row, led by its first cell: « Tours justes. Avant : 96 pour cent. Après : 89 pour cent. »
 * With two columns: « Tours justes : 96 pour cent. »
 */
function spokenTable(header: string[], rows: string[][]): string[] {
  const out = ["Tableau."];
  for (const row of rows) {
    const [name = "", ...values] = row;
    if (header.length <= 2) {
      out.push(asSentence(values[0] ? `${name} : ${values[0]}` : name));
      continue;
    }
    out.push(asSentence(name));
    values.forEach((value, i) => {
      if (value) out.push(asSentence(header[i + 1] ? `${header[i + 1]} : ${value}` : value));
    });
  }
  out.push("Fin du tableau.");
  return out.filter(Boolean);
}

export function prepareTextForSpeech(markdown: string): string {
  const lines = markdown.replace(/```[\s\S]*?(?:```|$)/g, "\nBloc de code.\n").split(/\r?\n/);
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    const sentence = asSentence(spokenInline(paragraph.join(" ")));
    if (sentence) out.push(sentence);
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes("|") && TABLE_RULE.test(lines[i + 1] ?? "")) {
      flush();
      const header = tableCells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i += 1) {
        rows.push(tableCells(lines[i]));
      }
      i -= 1;
      out.push(...spokenTable(header, rows));
      continue;
    }
    const block = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|(\d+)[.)]\s+)(.*)$/.exec(line);
    if (!line.trim() || /^\s*([-*_])\1{2,}\s*$/.test(line)) {
      flush();
    } else if (block) {
      flush();
      const [, number, rest] = block;
      paragraph.push(number ? `${number}, ${rest}` : rest);
      flush();
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return out.join("\n");
}
