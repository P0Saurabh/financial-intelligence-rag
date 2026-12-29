import { describe, expect, it } from "vitest";
import type { CompanyFile } from "../shared/types.ts";
import { breakBetween } from "../shared/engine/breaks.ts";
import { toCsv } from "../src/lib/format.ts";

describe("toCsv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv([["a,b", 'say "x"', "two\nlines", null, 3]])).toBe('"a,b","say ""x""","two\nlines",,3\r\n');
  });
  it("neutralises spreadsheet formulas but keeps negative numbers", () => {
    expect(toCsv([["=1+1", "+A1", "@cmd", "-2+3", "-12.50", "-7"]])).toBe("'=1+1,'+A1,'@cmd,'-2+3,-12.50,-7\r\n");
  });
});

/** FY2021 is first filed as 120, then recast to 90 by a filing that does not repeat FY2020. */
const company: CompanyFile = {
  ticker: "TEST", name: "Test", cik: "0000000001", sector: "S", currency: "USD",
  filings: [
    { accn: "a", form: "10-K", filed: "2022-02-01" },
    { accn: "b", form: "10-K", filed: "2024-02-01" },
  ],
  tags: ["t"],
  years: Object.fromEntries(["FY2020", "FY2021", "FY2022"].map((y) => [y, { start: "", end: "" }])),
  facts: {
    revenue: {
      FY2020: [[0, "100", 0]],
      FY2021: [[0, "120", 0], [1, "90", 0]],
      FY2022: [[1, "99", 0]],
    },
  },
};

describe("breakBetween", () => {
  it("breaks the join where a later filing changed only one side", () => {
    expect(breakBetween(company, "revenue", "FY2020", "FY2021")?.reason).toBe(
      "FY2020 and FY2021 are not like for like: a later filing reported FY2021 differently and did not repeat FY2020.",
    );
  });
  it("keeps the join where one filing reports both values as plotted", () => {
    expect(breakBetween(company, "revenue", "FY2021", "FY2022")).toBeNull();
  });
});
