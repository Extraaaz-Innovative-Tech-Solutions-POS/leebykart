/**
 * Tabular exports for network statements and reports (FR-32, phase 9): CSV
 * and Excel. Excel is SpreadsheetML 2003 XML, which Excel and LibreOffice
 * open natively, so no spreadsheet library is added.
 */

export type Cell = string | number | null | undefined;

export interface Sheet {
  name: string;
  columns: string[];
  rows: Cell[][];
}

function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(text) && typeof value !== "number" ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(sheet: Sheet): string {
  return [sheet.columns, ...sheet.rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function xml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function xmlCell(value: Cell) {
  if (typeof value === "number" && Number.isFinite(value)) return `<Cell><Data ss:Type="Number">${value}</Data></Cell>`;
  if (value === null || value === undefined) return "<Cell/>";
  return `<Cell><Data ss:Type="String">${xml(String(value))}</Data></Cell>`;
}

export function toExcelXml(sheets: Sheet[]): string {
  const body = sheets
    .map(
      (sheet) =>
        `<Worksheet ss:Name="${xml(sheet.name.slice(0, 31))}"><Table>` +
        `<Row>${sheet.columns.map((c) => `<Cell ss:StyleID="h"><Data ss:Type="String">${xml(c)}</Data></Cell>`).join("")}</Row>` +
        sheet.rows.map((row) => `<Row>${row.map(xmlCell).join("")}</Row>`).join("") +
        `</Table></Worksheet>`,
    )
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>` +
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
    `<Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>${body}</Workbook>`
  );
}

/** Rupees with two decimals, for export cells (numbers stay numbers in Excel). */
export function paiseToRupees(paise: number | null | undefined): number {
  return Math.round(paise ?? 0) / 100;
}

export function exportResponse(sheet: Sheet | Sheet[], format: string, filename: string): Response {
  const sheets = Array.isArray(sheet) ? sheet : [sheet];
  if (format === "xls" || format === "excel") {
    return new Response(toExcelXml(sheets), {
      headers: {
        "Content-Type": "application/vnd.ms-excel; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}.xls"`,
        "Cache-Control": "no-store",
      },
    });
  }
  return new Response("\uFEFF" + sheets.map(toCsv).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
