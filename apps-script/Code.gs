function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents || "{}");
    var action = body.action;
    var payload = body.payload || {};

    if (action === "exportPdf") {
      return jsonResponse_(handleExportPdf_(payload));
    }

    if (action === "finalizeSubmission") {
      return jsonResponse_(handleFinalizeSubmission_(payload));
    }

    return jsonResponse_({
      ok: false,
      message: "Unsupported action"
    });
  } catch (error) {
    return jsonResponse_({
      ok: false,
      message: error.message
    });
  }
}

function handleExportPdf_(submission) {
  var html = renderSubmissionHtml_(submission);
  var safeTitle = buildFileName_(submission);
  var htmlBlob = Utilities.newBlob(html, "text/html", safeTitle + ".html");
  var pdfBlob = htmlBlob.getAs(MimeType.PDF).setName(safeTitle + ".pdf");
  var targetFolder = getOutputFolder_();
  var file = targetFolder.createFile(pdfBlob);

  logSubmission_(submission, file);

  return {
    ok: true,
    fileId: file.getId(),
    name: file.getName(),
    url: file.getUrl()
  };
}

function handleFinalizeSubmission_(submission) {
  var exportResult = handleExportPdf_(submission);
  return {
    ok: true,
    message: "ההגשה נארזה ונשמרה בהצלחה.",
    fileId: exportResult.fileId,
    name: exportResult.name,
    url: exportResult.url
  };
}

function renderSubmissionHtml_(submission) {
  var template = HtmlService.createTemplateFromFile("PdfTemplate");
  template.submission = submission;
  return template.evaluate().getContent();
}

function buildFileName_(submission) {
  var unitTitle = (submission.unit && submission.unit.title) || "unit";
  var learnerName = (submission.learner && submission.learner.name) || "learner";
  return sanitizeFilePart_(unitTitle) + "_" + sanitizeFilePart_(learnerName) + "_" + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyyMMdd_HHmm");
}

function sanitizeFilePart_(value) {
  return String(value)
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 40);
}

function getOutputFolder_() {
  var folderId = PropertiesService.getScriptProperties().getProperty("PDF_OUTPUT_FOLDER_ID");
  return folderId ? DriveApp.getFolderById(folderId) : DriveApp.getRootFolder();
}

function logSubmission_(submission, file) {
  var sheetId = PropertiesService.getScriptProperties().getProperty("SUBMISSION_LOG_SHEET_ID");
  if (!sheetId) {
    return;
  }
  var sheet = SpreadsheetApp.openById(sheetId).getSheets()[0];
  sheet.appendRow([
    new Date(),
    submission.unit && submission.unit.title,
    submission.learner && submission.learner.name,
    submission.learner && submission.learner.email,
    submission.attempt && submission.attempt.id,
    file.getUrl()
  ]);
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
