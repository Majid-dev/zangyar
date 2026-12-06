"use client";

/**
 * The report's print action.
 *
 * The browser's own print dialog, not a rendering pipeline: the page is already the
 * document, and «ذخیره به‌صورت PDF» is one of the destinations that dialog offers. The
 * print stylesheet does the rest.
 */
export function PrintReportButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-primary px-3 text-xs font-bold text-white hover:bg-primary/90 print:hidden"
    >
      چاپ کارنامه
    </button>
  );
}
