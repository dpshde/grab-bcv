import { describe, expect, it } from "vitest";
import {
  createParagraphStyles,
  formatContext,
  getParagraphData,
  getVerseContext,
  parsePassage,
} from "../src/index";

describe("verse context expansion", () => {
  it("stops at book boundaries for single-chapter books when respectBoundaries is true", () => {
    const judeEnd = getVerseContext(parsePassage("JUD.1.24"));
    expect(judeEnd?.after).toEqual([{ book: "JUD", chapter: 1, verse: 25 }]);

    const obadEnd = getVerseContext(parsePassage("OBA.1.20"));
    expect(obadEnd?.after).toEqual([{ book: "OBA", chapter: 1, verse: 21 }]);

    const phmEnd = getVerseContext(parsePassage("PHM.1.24"));
    expect(phmEnd?.after).toEqual([{ book: "PHM", chapter: 1, verse: 25 }]);

    const revStart = getVerseContext(parsePassage("REV.1.1"));
    expect(revStart?.before).toEqual([]);

    const hebStart = getVerseContext(parsePassage("HEB.1.1"));
    expect(hebStart?.before).toEqual([]);

    const judeStart = getVerseContext(parsePassage("JUD.1.1"));
    expect(judeStart?.before).toEqual([]);
  });

  it("stops at book boundaries in paragraph-aware mode even across single-chapter books", () => {
    const entries = [
      ...getParagraphData("PHM", 1).map((e) => ({ book: "PHM", chapter: 1, verse: e.v, paraStyle: e.s })),
      ...getParagraphData("HEB", 1).map((e) => ({ book: "HEB", chapter: 1, verse: e.v, paraStyle: e.s })),
      ...getParagraphData("JUD", 1).map((e) => ({ book: "JUD", chapter: 1, verse: e.v, paraStyle: e.s })),
      ...getParagraphData("REV", 1).map((e) => ({ book: "REV", chapter: 1, verse: e.v, paraStyle: e.s })),
    ];
    const styles = createParagraphStyles(entries);

    const rev1 = getVerseContext(parsePassage("REV.1.1"), { paragraphStyles: styles });
    expect(rev1?.before).toEqual([]);

    const heb1 = getVerseContext(parsePassage("HEB.1.1"), { paragraphStyles: styles });
    expect(heb1?.before).toEqual([]);

    const jude24 = getVerseContext(parsePassage("JUD.1.24"), { paragraphStyles: styles });
    expect(jude24?.after).toEqual([{ book: "JUD", chapter: 1, verse: 25 }]);
  });

  it("expands paragraph-aware context and formats OSIS and display strings", () => {
    const styles = createParagraphStyles(
      getParagraphData("JHN", 3).map((e) => ({ book: "JHN", chapter: 3, verse: e.v, paraStyle: e.s }))
    );
    const ctx = getVerseContext(parsePassage("JHN.3.16"), { paragraphStyles: styles });
    expect(ctx).not.toBeNull();
    expect(formatContext(ctx!, "osis")).toBe("JHN.3.13-18");
    expect(formatContext(ctx!, "display")).toBe("John 3:13-18");
  });
});
