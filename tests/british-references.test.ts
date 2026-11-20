import { describe, expect, it } from "vitest";
import { findAnyPassage, parsePassage, resolveBookAlias, tryParsePassage } from "../src";

// Citation styles from British and older academic books, e.g. Bonhoeffer's
// "Life Together" (SCM Press, 1954): "(Ps. 133.1)", "(II John 12)", "(James 3.2ff.)".

const find = (text: string) => findAnyPassage(text, { multiple: true }).map((p) => p.canonical);

describe("British-style references", () => {
  it.each([
    ["Ps. 133.1", "PSA.133.1"],
    ["I Thess. 3.10", "1TH.3.10"],
    ["II Cor. 5.17", "2CO.5.17"],
    ["Ex. 24.11", "EXO.24.11"],
    ["Luke 24.30-31", "LUK.24.30-31"],
    ["Isa. 53.4-5", "ISA.53.4-5"],
  ])("reads a full stop between chapter and verse: %s", (input, canonical) => {
    expect(parsePassage(input).canonical).toBe(canonical);
    expect(find(`as it is written (${input}).`)).toEqual([canonical]);
  });

  it.each([
    ["II John 12", "2JN.1.12"],
    ["III John 4", "3JN.1.4"],
    ["Jude 3", "JUD.1.3"],
    ["Philem. 10", "PHM.1.10"],
    ["Obad. 4", "OBA.1.4"],
  ])("reads a bare number in a single-chapter book as a verse: %s", (input, canonical) => {
    expect(parsePassage(input).canonical).toBe(canonical);
    expect(find(`(${input})`)).toEqual([canonical]);
  });

  it("keeps a short alias that also starts another book on that book's chapter", () => {
    // "Jud" is a Jude alias, but "Jud 5" has always meant Judges 5.
    expect(parsePassage("Jud 5").canonical).toBe("JDG.5");
    expect(find("(Jud 5)")).toEqual(["JDG.5"]);
  });

  it.each([
    ["1John 3:16", "1JN.3.16"],
    ["1Cor 13:4", "1CO.13.4"],
    ["2Tim 3:16", "2TI.3.16"],
    ["1JN 1:7", "1JN.1.7"],
    ["1st John 3:16", "1JN.3.16"],
  ])("still reads compact numbered books: %s", (input, canonical) => {
    expect(parsePassage(input).canonical).toBe(canonical);
    expect(find(`Read ${input} today`)).toEqual([canonical]);
  });

  it("keeps verse caps for single-chapter books", () => {
    expect(() => parsePassage("Jude 30")).toThrowError("Jude 1 has 25 verses.");
    expect(parsePassage("Jude 1").canonical).toBe("JUD.1");
    expect(parsePassage("Jude 3-5").canonical).toBe("JUD.1.3-5");
  });

  it.each([
    ["James 3.2ff.", "JAS.3.2"],
    ["James 3.2 ff.", "JAS.3.2"],
    ["I Tim. 3. 1ff.", "1TI.3.1"],
    ["Rom. 8.28f.", "ROM.8.28"],
  ])("starts an 'and following' reference at its first verse: %s", (input, canonical) => {
    expect(parsePassage(input).canonical).toBe(canonical);
    expect(find(`(${input})`)).toEqual([canonical]);
  });

  it.each([
    ["Zech. 10.8, 9", ["ZEC.10.8", "ZEC.10.9"]],
    ["Ps. 57.7, 8", ["PSA.57.7", "PSA.57.8"]],
    ["Josh. 3.1, 6.12", ["JOS.3.1", "JOS.6.12"]],
    ["John 3:16, 4:2", ["JHN.3.16", "JHN.4.2"]],
  ])("returns every item of a list in multiple mode: %s", (input, canonicals) => {
    expect(find(`(${input})`)).toEqual(canonicals);
    expect(findAnyPassage(`(${input})`)).toBeNull();
    expect(tryParsePassage(input).ok).toBe(false);
  });

  it("reads a semicolon-separated citation across books and chapters", () => {
    expect(find("(cf. Gen. 19.27, 22.3; Ex. 8.16, 9.13, 24.4; Josh. 3.1, 6.12, etc.)")).toEqual([
      "GEN.19.27", "GEN.22.3", "EXO.8.16", "EXO.9.13", "EXO.24.4", "JOS.3.1", "JOS.6.12",
    ]);
  });

  it("ignores translation notes after a reference", () => {
    expect(find("(Ps. 49.7-8 A.R.V.)")).toEqual(["PSA.49.7-8"]);
    expect(find("(II Tim. 3.15, Luther’s tr.)")).toEqual(["2TI.3.15"]);
  });

  it.each([
    ["Pss", "PSA"],
    ["Cant", "SNG"],
    ["S. of S.", "SNG"],
    ["Philem", "PHM"],
  ])("resolves British book abbreviation %s", (alias, osis) => {
    expect(resolveBookAlias(alias)).toBe(osis);
  });

  it.each(["Ecclus", "Ecclus.", "Ecclesiasticus", "Sir", "Wisd", "Tobit", "I Macc", "2 Esd", "Bar"])(
    "never maps an apocryphal book onto a canonical one: %s",
    (alias) => {
      expect(resolveBookAlias(alias)).toBeNull();
      expect(find(`(${alias} 4.2)`)).toEqual([]);
    }
  );

  it.each([
    "Python 3.12 was released.",
    "It was rated 4.5 stars.",
    "Read the v2.1 notes.",
    "Section 3.2 covers this.",
  ])("does not treat ordinary decimals as references: %s", (input) => {
    expect(find(input)).toEqual([]);
  });
});
