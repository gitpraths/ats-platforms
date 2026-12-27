import * as XLSX from "xlsx";

export interface ExcelColumn<T> {
  header: string;
  accessor: (row: T) => string | number | boolean | null | undefined;
}

/**
 * Exports an array of rows to a formatted .xlsx file with auto-sized columns.
 */
export function exportToExcel<T>(
  rows: T[],
  columns: ExcelColumn<T>[],
  filenamePrefix: string,
  sheetName = "Data"
): void {
  const headerRow = columns.map((c) => c.header);
  const dataRows = rows.map((row) =>
    columns.map((col) => {
      const val = col.accessor(row);
      if (val === null || val === undefined) return "";
      if (typeof val === "boolean") return val ? "Yes" : "No";
      return val;
    })
  );

  const ws = XLSX.utils.aoa_to_sheet([headerRow, ...dataRows]);

  // Auto-fit column widths (clamped between 10 and 45 chars)
  ws["!cols"] = columns.map((col, idx) => {
    let maxLen = col.header.length;
    for (const r of dataRows) {
      const cellStr = String(r[idx] ?? "");
      if (cellStr.length > maxLen) maxLen = cellStr.length;
    }
    return { wch: Math.min(45, Math.max(10, maxLen + 2)) };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));

  const today = new Date().toISOString().slice(0, 10);
  const safePrefix = filenamePrefix.replace(/[^a-zA-Z0-9_-]+/g, "_");
  XLSX.writeFile(wb, `${safePrefix}_${today}.xlsx`);
}
