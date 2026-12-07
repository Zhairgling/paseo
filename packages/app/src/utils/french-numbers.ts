/** Numbers written out in French: the Pocket voice stumbles on digits (times, counts, versions). */

const SMALL = [
  "zéro",
  "un",
  "deux",
  "trois",
  "quatre",
  "cinq",
  "six",
  "sept",
  "huit",
  "neuf",
  "dix",
  "onze",
  "douze",
  "treize",
  "quatorze",
  "quinze",
  "seize",
  "dix-sept",
  "dix-huit",
  "dix-neuf",
];
const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante"];
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

function below100(n: number): string {
  if (n < 20) return SMALL[n];
  if (n >= 80) {
    return n === 80 ? "quatre-vingts" : `quatre-vingt-${below100(n - 80)}`;
  }
  const ten = n >= 70 ? 6 : Math.floor(n / 10);
  const rest = n - ten * 10;
  if (rest === 0) return TENS[ten];
  const link = rest === 1 || rest === 11 ? " et " : "-";
  return `${TENS[ten]}${link}${SMALL[rest]}`;
}

function below1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) return below100(rest);
  let head = hundreds === 1 ? "cent" : `${SMALL[hundreds]} cent`;
  if (rest === 0) return hundreds === 1 ? head : `${head}s`;
  return `${head} ${below100(rest)}`;
}

export function frenchNumber(n: number): string {
  if (n === 0) return SMALL[0];
  const parts: string[] = [];
  const billions = Math.floor(n / 1e9);
  const millions = Math.floor(n / 1e6) % 1000;
  const thousands = Math.floor(n / 1e3) % 1000;
  const rest = n % 1000;
  if (billions) parts.push(`${below1000(billions)} milliard${billions > 1 ? "s" : ""}`);
  if (millions) parts.push(`${below1000(millions)} million${millions > 1 ? "s" : ""}`);
  if (thousands === 1) parts.push("mille");
  // « deux cent mille », « quatre-vingt mille » : no plural s before mille.
  else if (thousands) parts.push(`${below1000(thousands).replace(/(cent|vingt)s$/, "$1")} mille`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

/** « une heure », « vingt et une heures ». */
function feminine(words: string): string {
  return words.replace(/\bun$/, "une");
}

function spokenTime(hours: string, minutes: string | undefined): string {
  const h = Number(hours);
  const unit = h > 1 ? "heures" : "heure";
  const m = minutes ? Number(minutes) : 0;
  const tail = m ? ` ${feminine(frenchNumber(m))}` : "";
  return `${feminine(frenchNumber(h))} ${unit}${tail}`;
}

function spokenDigits(digits: string): string {
  // Leading zeros are read one by one (« zéro cinq »); very long strings stay as they are.
  if (digits.length > 12) return digits;
  const zeros = /^0+(?=\d)/.exec(digits)?.[0].length ?? 0;
  return [...Array<string>(zeros).fill("zéro"), frenchNumber(Number(digits.slice(zeros)))].join(
    " ",
  );
}

/** Times, dates, versions and numbers of a sentence in words; identifiers such as « fr7b » stay. */
export function speakNumbers(text: string): string {
  return (
    text
      .replace(
        /(?<![\p{L}\d.,])([01]?\d|2[0-3])\s*(?:h|heures?|:)\s*([0-5]\d)(?![\p{L}\d])/gu,
        (_m, h, m) => spokenTime(h, m),
      )
      .replace(/(?<![\p{L}\d.,])([01]?\d|2[0-3])\s*(?:h|heures?)(?![\p{L}\d])/gu, (_m, h) =>
        spokenTime(h, undefined),
      )
      // « 07/12 » or « 25/11 » are dates (scores such as « 9/10 » were already reworded).
      .replace(/(?<![\p{L}\d/])(\d{1,2})\/(\d{1,2})(?![\p{L}\d/])/gu, (match, d, m) => {
        const month = MONTHS[Number(m) - 1];
        const day = Number(d);
        if (!month || day < 1 || day > 31) return match;
        return `${day === 1 ? "premier" : frenchNumber(day)} ${month}`;
      })
      .replace(/(?<![\p{L}\d.])(v?)(\d+(?:\.\d+){2,})(?![\p{L}\d])/gu, (_m, v, version: string) => {
        const words = version.split(".").map(spokenDigits).join(" point ");
        return v ? `version ${words}` : words;
      })
      .replace(/(?<![\p{L}\d.,])\d{1,3}(?:[   ]\d{3})+(?![\p{L}\d])/gu, (grouped) =>
        grouped.replace(/\D/g, ""),
      )
      .replace(/(?<![\p{L}\d.,])(\d+)(?:,(\d+))?(?![\p{L}\d])/gu, (_m, whole, decimals) =>
        decimals ? `${spokenDigits(whole)} virgule ${spokenDigits(decimals)}` : spokenDigits(whole),
      )
  );
}
