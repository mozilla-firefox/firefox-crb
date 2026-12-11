/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const { PdfJsTelemetry } = ChromeUtils.importESModule(
  "resource://pdf.js/PdfJsTelemetry.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

// Test telemetry.
add_task(async function test_telemetry_for_tagged_pdf() {
  const parentReport = sinon.spy(PdfJsTelemetry, "report");
  registerCleanupFunction(() => parentReport.restore());

  await withPdfJsTelemetryTab(
    { url: TESTROOT + "file_pdfjs_tagged.pdf" },
    async () => {
      await assertTelemetryMetric(
        Glean.pdfjs.tagged,
        1,
        "Should count the PDF"
      );
      Assert.ok(
        !parentReport.calledWithMatch({ type: "taggedPDF" }),
        "The viewer's process records the telemetry"
      );
    }
  );
});
