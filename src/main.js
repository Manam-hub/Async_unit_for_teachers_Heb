import {
  compileSubmission,
  createInformationBlock,
  createMcqBlock,
  createOpenEndedBlock,
  createSegment,
  findFirstIncompleteSegment,
  isSegmentComplete,
  normalizeUnit,
  validateUnit
} from "./domain.js";
import { createRepository } from "./repository.js";
import {
  cloneDeep,
  debounce,
  escapeHtml,
  formatDate,
  formatDateTime,
  moveItem,
  sanitizeRichText,
  shuffleArray,
  syncEmbedHeight
} from "./utils.js";

const app = document.querySelector("#app");
const ATTEMPT_CACHE_PREFIX = "galub_active_attempt_";
const PUBLIC_APP_ORIGIN = getPublicAppOrigin();

const state = {
  repo: null,
  author: null,
  route: null,
  loading: true,
  currentUnit: null,
  units: [],
  currentVersion: null,
  currentAttempt: null,
  segmentResponses: {},
  currentSegmentIndex: 0,
  previewEnabled: true,
  message: null,
  demoMode: false,
  saveStatus: "",
  responseSaveStatus: "",
  exportResult: null
};

const draftSaver = debounce(async () => {
  if (!state.currentUnit || !isAuthorEditorRoute(state.route)) {
    return;
  }
  try {
    state.saveStatus = "שומר טיוטה...";
    updateInlineStatuses();
    const saved = await state.repo.saveUnit(state.currentUnit);
    state.currentUnit.updatedAt = saved.updatedAt;
    state.currentUnit.status = saved.status;
    state.currentUnit.publishedVersionId = saved.publishedVersionId;
    state.saveStatus = `טיוטה נשמרה ב-${formatDateTime(saved.updatedAt)}`;
    updateInlineStatuses();
  } catch (error) {
    state.saveStatus = `שמירת טיוטה נכשלה: ${error.message}`;
    updateInlineStatuses();
  }
}, 900);

const responseDebouncers = new Map();

bootstrap();

async function bootstrap() {
  state.repo = await createRepository(window.APP_CONFIG || {});
  state.demoMode = state.repo.mode === "demo";
  state.author = await state.repo.getAuthor();
  window.addEventListener("popstate", handleRouteChange);
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("input", onDocumentInput);
  document.addEventListener("change", onDocumentChange);
  window.addEventListener("resize", syncEmbedHeight);
  observeHeight();
  await handleRouteChange();
}

function observeHeight() {
  if (!("ResizeObserver" in window)) {
    return;
  }
  const observer = new ResizeObserver(() => {
    syncEmbedHeight();
  });
  observer.observe(document.body);
}

async function handleRouteChange() {
  state.loading = true;
  render();
  try {
    state.route = parseRoute(window.location.pathname);
    state.message = null;
    if (state.route.name !== "attempt-review") {
      state.exportResult = null;
    }

    if (state.route.name === "home") {
      if (state.author) {
        state.units = await state.repo.listUnits(state.author.id);
      }
    }

    if (state.route.name === "author") {
      if (!state.author) {
        state.currentUnit = null;
      } else {
        state.units = await state.repo.listUnits(state.author.id);
      }
    }

    if (state.route.name === "author-unit") {
      if (!state.author) {
        navigate("/author", true);
        return;
      }
      state.currentUnit = await state.repo.getUnit(state.route.params.unitId);
      if (!state.currentUnit) {
        state.message = {
          kind: "error",
          text: "היחידה שביקשתם לא נמצאה."
        };
      }
    }

    if (state.route.name === "student-unit") {
      state.currentVersion = await state.repo.getPublishedUnit(state.route.params.versionId);
      state.currentAttempt = null;
      state.segmentResponses = {};
      state.currentSegmentIndex = 0;
      if (!state.currentVersion) {
        state.message = {
          kind: "error",
          text: "היחידה שפורסמה לא נמצאה."
        };
      } else {
        const cachedAttemptId = getCachedAttemptId(state.currentVersion.id);
        if (cachedAttemptId) {
          const cachedAttempt = await state.repo.getAttempt(cachedAttemptId);
          if (cachedAttempt && cachedAttempt.unitVersionId === state.currentVersion.id) {
            state.currentAttempt = cachedAttempt;
            state.segmentResponses = await state.repo.getSegmentResponses(cachedAttempt.id);
            await ensureMcqOptionOrdersForCurrentVersion();
            state.currentSegmentIndex = findFirstIncompleteSegment(state.currentVersion, state.segmentResponses);
          } else {
            clearCachedAttemptId(state.currentVersion.id);
          }
        }
      }
    }

    if (state.route.name === "attempt-review") {
      state.currentAttempt = await state.repo.getAttempt(state.route.params.attemptId);
      if (!state.currentAttempt) {
        state.message = {
          kind: "error",
          text: "לא נמצא ניסיון עבודה להצגה."
        };
      } else {
        state.currentVersion = await state.repo.getPublishedUnit(state.currentAttempt.unitVersionId);
        state.segmentResponses = await state.repo.getSegmentResponses(state.currentAttempt.id);
        await ensureMcqOptionOrdersForCurrentVersion();
        cacheAttemptId(state.currentAttempt.unitVersionId, state.currentAttempt.id);
      }
    }
  } catch (error) {
    state.message = {
      kind: "error",
      text: error.message
    };
  } finally {
    state.loading = false;
    render();
    syncEmbedHeight();
  }
}

function parseRoute(pathname) {
  if (pathname === "/" || pathname === "") {
    return { name: "home", params: {} };
  }
  if (pathname === "/author") {
    return { name: "author", params: {} };
  }
  const authorMatch = pathname.match(/^\/author\/unit\/([^/]+)$/);
  if (authorMatch) {
    return { name: "author-unit", params: { unitId: decodeURIComponent(authorMatch[1]) } };
  }
  const studentMatch = pathname.match(/^\/u\/([^/]+)$/);
  if (studentMatch) {
    return { name: "student-unit", params: { versionId: decodeURIComponent(studentMatch[1]) } };
  }
  const reviewMatch = pathname.match(/^\/attempt\/([^/]+)\/review$/);
  if (reviewMatch) {
    return { name: "attempt-review", params: { attemptId: decodeURIComponent(reviewMatch[1]) } };
  }
  return { name: "not-found", params: {} };
}

function navigate(path, replace = false) {
  if (replace) {
    window.history.replaceState({}, "", path);
  } else {
    window.history.pushState({}, "", path);
  }
  handleRouteChange();
}

function getPublicAppOrigin() {
  const configured = String(window.APP_CONFIG?.publicAppUrl || "").trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  const currentOrigin = window.location.origin;
  const hostname = window.location.hostname || "";
  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".local");

  if (!isLocalHost) {
    return currentOrigin;
  }

  const projectId = String(window.APP_CONFIG?.firebase?.projectId || "").trim();
  if (projectId) {
    return `https://${projectId}.web.app`;
  }

  const authDomain = String(window.APP_CONFIG?.firebase?.authDomain || "")
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (authDomain) {
    return `https://${authDomain}`;
  }

  return currentOrigin;
}

function render() {
  if (state.loading) {
    updateDocumentTitle();
    app.innerHTML = `
      <div class="app-shell">
        <div class="spinner-wrap">
          <div class="card spinner-card">
            <div class="card-content">
              <div class="spinner" aria-hidden="true"></div>
              <h2>טוען את סביבת העבודה</h2>
              <p class="muted">המערכת מכינה את מסך העבודה.</p>
            </div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  const studentMode = state.route.name === "student-unit" || state.route.name === "attempt-review";
  updateDocumentTitle();
  app.innerHTML = `
    <div class="app-shell">
      ${studentMode ? "" : renderTopbar(false)}
      <main class="content-wrap">
        ${renderGlobalBanners()}
        ${renderRoute()}
      </main>
      ${
        studentMode
          ? ""
          : `
            <p class="footer-note no-print">
              המערכת בנויה להיות ידידותית להטמעה בתוך Moodle ו-Google Sites, עם שמירה אוטומטית ו-RTL מלא.
            </p>
          `
      }
    </div>
  `;
  syncEmbedHeight();
}

function renderTopbar(studentMode) {
  return `
    <header class="topbar ${studentMode ? "no-print" : ""}">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true"></div>
        <div class="brand-copy">
          <h1>בונה יחידות לימוד אסינכרוניות</h1>
          <p>פורטל מרצים וממשק סטודנטים ליחידה אסינכרונית.</p>
        </div>
      </div>
      <div class="topbar-actions">
        ${state.demoMode ? `<span class="mode-badge">מצב הדגמה מקומי</span>` : `<span class="mode-badge">Firebase פעיל</span>`}
        <button class="btn btn-ghost" data-nav="/">דף הבית</button>
        <button class="btn btn-ghost" data-nav="/author">פורטל מרצה</button>
        ${
          state.author
            ? `
              <span class="code-badge">${escapeHtml(state.author.name || state.author.email)}</span>
              <button class="btn" data-action="sign-out-author">התנתקות</button>
            `
            : `
              <button class="btn btn-primary" data-action="sign-in-author">כניסת מרצה</button>
            `
        }
      </div>
    </header>
  `;
}

function updateDocumentTitle() {
  const suffix = "בונה יחידות לימוד אסינכרוניות";

  if (state.route?.name === "attempt-review" && state.currentVersion?.title) {
    document.title = `${state.currentVersion.title} - ${state.currentAttempt?.learnerName || "הגשה"}`
      .replace(/\s+/g, " ")
      .trim();
    return;
  }

  if (state.route?.name === "student-unit" && state.currentVersion?.title) {
    document.title = `${state.currentVersion.title} - יחידת סטודנט`;
    return;
  }

  if (state.route?.name === "author-unit" && state.currentUnit?.title) {
    document.title = `${state.currentUnit.title} - עריכת יחידה`;
    return;
  }

  document.title = suffix;
}

function renderGlobalBanners() {
  const banners = [];
  if (state.demoMode) {
    banners.push(`
      <div class="system-banner">
        <strong>מצב הדגמה</strong>
        <div class="support-copy">אין כרגע קונפיגורציית Firebase מלאה, ולכן הנתונים נשמרים ב-<code>localStorage</code> בדפדפן הנוכחי.</div>
      </div>
    `);
  }
  if (state.message) {
    banners.push(`
      <div class="message-banner ${state.message.kind}">
        ${escapeHtml(state.message.text)}
      </div>
    `);
  }
  return banners.join("");
}

function renderRoute() {
  switch (state.route.name) {
    case "home":
      return renderHome();
    case "author":
      return renderAuthorDashboard();
    case "author-unit":
      return renderAuthorEditor();
    case "student-unit":
      return renderStudentUnit();
    case "attempt-review":
      return renderReviewPage();
    default:
      return `
        <section class="card">
          <div class="card-content empty-state">
            <h2>העמוד לא נמצא</h2>
            <p class="muted">בדקו את הקישור או חזרו לדף הבית.</p>
            <button class="btn btn-primary" data-nav="/">חזרה לדף הבית</button>
          </div>
        </section>
      `;
  }
}

function renderHome() {
  return `
    <section class="hero">
      <article class="card hero-panel">
        <div class="card-content">
          <h2>בנו יחידות לימוד עצמאיות, מודולריות ומוטמעות בתוך ה-LMS</h2>
          <p>
            כל יחידה מורכבת ממקטעים גמישים: בלוקי מידע, שאלות פתוחות ושאלות רב-ברירה. 
            המרצה מפרסם גרסה קפואה לסטודנטים, והסטודנטים משלימים אותה בקצב אישי עם שמירה אוטומטית וייצוא PDF.
          </p>
          <div class="action-row no-print">
            <button class="btn btn-primary" data-nav="/author">כניסה לפורטל מרצה</button>
            <button class="btn btn-soft" data-action="create-unit">יצירת יחידה חדשה</button>
          </div>
        </div>
      </article>
      <aside class="card">
        <div class="card-content">
          <h2>מה מוכן במימוש הזה</h2>
          <div class="feature-grid">
            <article class="feature-card">
              <strong>פורטל מרצים</strong>
              <span class="muted">ניהול טיוטות, שכפול, פרסום ותצוגה מקדימה בעברית.</span>
            </article>
            <article class="feature-card">
              <strong>נגן סטודנטים</strong>
              <span class="muted">שמירה אוטומטית, המשך ניסיון קיים וניווט בין מקטעים.</span>
            </article>
            <article class="feature-card">
              <strong>ייצוא והגשה</strong>
              <span class="muted">ייצוא PDF והשלמת הגשה מסודרת לסטודנט ולמרצה.</span>
            </article>
          </div>
        </div>
      </aside>
    </section>
    ${
      state.author
        ? `
          <section class="card">
            <div class="card-content">
              <div class="editor-header">
                <div>
                  <h2 class="section-title">היחידות שלי</h2>
                  <p class="muted">גישה מהירה לטיוטות ולגרסאות שפורסמו.</p>
                </div>
                <div class="inline-actions no-print">
                  <button class="btn btn-primary" data-action="create-unit">יחידה חדשה</button>
                </div>
              </div>
              ${renderUnitsGrid(state.units)}
            </div>
          </section>
        `
        : ""
    }
  `;
}

function renderAuthorDashboard() {
  if (!state.author) {
    return `
      <section class="card">
        <div class="card-content">
          <h2>כניסת מרצה</h2>
          <p class="muted">
            פורטל המחבר בנוי לעבודה ב-Google Sign-In כאשר יש Firebase, או במצב הדגמה מקומי כאשר אין קונפיגורציה מלאה.
          </p>
          <div class="action-row">
            <button class="btn btn-primary" data-action="sign-in-author">כניסה כמרצה</button>
          </div>
        </div>
      </section>
    `;
  }

  return `
    <section class="card">
      <div class="card-content">
        <div class="editor-header">
          <div>
            <h2 class="section-title">פורטל המרצה</h2>
            <p class="muted">צרו יחידות אסינכרוניות, ערכו טיוטות ופרסמו גרסאות קפואות לסטודנטים.</p>
          </div>
          <div class="inline-actions no-print">
            <button class="btn btn-primary" data-action="create-unit">יחידה חדשה</button>
          </div>
        </div>
        ${renderUnitsGrid(state.units)}
      </div>
    </section>
  `;
}

function renderUnitsGrid(units) {
  if (!units.length) {
    return `
      <div class="empty-state card">
        <div class="card-content">
          <h3>עדיין אין יחידות</h3>
          <p class="muted">צרו יחידת לימוד ראשונה כדי להתחיל לבנות מסלול אסינכרוני מודולרי.</p>
          <button class="btn btn-primary no-print" data-action="create-unit">יצירת יחידה חדשה</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="dashboard-grid">
      ${units
        .map(
          (unit) => `
            <article class="card unit-card">
              <div class="card-content">
                <div class="unit-meta">
                  <span class="status-badge ${unit.publishedVersionId ? "" : "warn"}">
                    ${unit.publishedVersionId ? "פורסמה גרסה" : "טיוטה בלבד"}
                  </span>
                  <span>עודכן: ${formatDateTime(unit.updatedAt)}</span>
                </div>
                <h3>${escapeHtml(unit.title)}</h3>
                <p class="muted">${escapeHtml(unit.description || "ללא תיאור.")}</p>
                <div class="unit-meta">
                  <span>${unit.segments.length} מקטעים</span>
                  ${
                    unit.publishedVersionId
                      ? `<span>קישור לסטודנט: <span class="code-badge">${PUBLIC_APP_ORIGIN}/u/${unit.publishedVersionId}</span><button class="btn btn-ghost" data-action="copy-link" data-copy-text="${PUBLIC_APP_ORIGIN}/u/${unit.publishedVersionId}" title="העתק קישור">העתק</button></span>`
                      : ""
                  }
                </div>
                <div class="unit-card-actions no-print">
                  <button class="btn btn-primary" data-nav="/author/unit/${unit.id}">עריכה</button>
                  <button class="btn btn-soft" data-action="duplicate-unit" data-unit-id="${unit.id}">שכפול</button>
                  <button class="btn" data-action="publish-unit" data-unit-id="${unit.id}">פרסום</button>
                  ${
                    unit.publishedVersionId
                      ? `<button class="btn btn-ghost" data-nav="/u/${unit.publishedVersionId}">תצוגת סטודנט</button>`
                      : ""
                  }
                </div>
              </div>
            </article>
          `
        )
        .join("")}
    </div>
  `;
}

function renderAuthorEditor() {
  if (!state.currentUnit) {
    return `
      <section class="card">
        <div class="card-content empty-state">
          <h2>לא נטענה יחידה לעריכה</h2>
          <button class="btn btn-primary" data-nav="/author">חזרה לפורטל המרצה</button>
        </div>
      </section>
    `;
  }

  const issues = validateUnit(state.currentUnit);
  return `
    <section class="editor-shell">
      <article class="card">
        <div class="card-content">
          <div class="editor-header">
            <div>
              <div class="pill-row">
                <span class="status-badge ${state.currentUnit.publishedVersionId ? "" : "warn"}">
                  ${state.currentUnit.publishedVersionId ? "פורסמה גרסה חיה" : "טיוטה"}
                </span>
                <span class="status-badge">${state.currentUnit.segments.length} מקטעים</span>
              </div>
              <h2>עריכת יחידה</h2>
              <p class="muted">כאן בונים את מבנה היחידה, שומרים טיוטה, ומייצרים גרסה לסטודנטים.<br>בהצלחה! שרון חנם.</p>
            </div>
            <div class="inline-actions no-print">
              <button class="btn btn-soft" data-action="toggle-preview">
                ${state.previewEnabled ? "הסתרת" : "הצגת"} תצוגה מקדימה
              </button>
              <button class="btn" data-action="save-draft">שמירה עכשיו</button>
              <button class="btn btn-primary" data-action="publish-current-unit">פרסום גרסה</button>
            </div>
          </div>
              <div class="unit-meta">
                <span>עודכן: ${formatDateTime(state.currentUnit.updatedAt)}</span>
            <span data-save-status>${state.saveStatus || "שמירה אוטומטית פעילה"}</span>
            ${
              state.currentUnit.publishedVersionId
                ? `<span>קישור סטודנט: <span class="code-badge">${PUBLIC_APP_ORIGIN}/u/${state.currentUnit.publishedVersionId}</span><button class="btn btn-ghost" data-action="copy-link" data-copy-text="${PUBLIC_APP_ORIGIN}/u/${state.currentUnit.publishedVersionId}" title="העתק קישור">העתק</button></span>`
                : ""
            }
          </div>
        </div>
      </article>

      ${
        issues.length
          ? `
            <article class="message-banner warn">
              <strong>לפני פרסום יש לטפל בנקודות הבאות:</strong>
              <div>${issues.map((issue) => `<div>• ${escapeHtml(issue)}</div>`).join("")}</div>
            </article>
          `
          : ""
      }

      <div class="split-layout">
        <div class="field-grid">
          <article class="card">
            <div class="card-content field-grid">
              <div class="field-row">
                <label for="unit-title">כותרת היחידה</label>
                <input id="unit-title" data-unit-field="title" value="${escapeHtml(state.currentUnit.title)}" />
              </div>
              <div class="field-row">
                <label for="unit-description">תיאור קצר לסטודנטים</label>
                <textarea id="unit-description" data-unit-field="description">${escapeHtml(
                  state.currentUnit.description || ""
                )}</textarea>
              </div>
              <div class="action-row no-print">
                <button class="btn btn-primary" data-action="add-segment">הוספת מקטע</button>
              </div>
            </div>
          </article>

          <section class="segment-list">
            ${state.currentUnit.segments
              .map((segment, segmentIndex) => renderSegmentEditor(segment, segmentIndex))
              .join("")}
          </section>
        </div>

        ${
          state.previewEnabled
            ? `
              <aside class="preview-pane">
                <article class="card">
                  <div class="card-content">
                    <h3>תצוגה מקדימה לסטודנט</h3>
                    <p class="muted">התצוגה הזו משתמשת בטיוטה הנוכחית ובסדר הרכיבים כפי שיופיעו לסטודנט.</p>
                    ${renderStudentPreview(state.currentUnit)}
                  </div>
                </article>
              </aside>
            `
            : ""
        }
      </div>
    </section>
  `;
}

function renderSegmentEditor(segment, segmentIndex) {
  return `
    <article class="segment-card">
      <div class="card-content">
        <div class="segment-header">
          <div>
            <h3>מקטע ${segmentIndex + 1}</h3>
            <p class="muted">סדר, תוכן והערכה נקבעים כאן.</p>
          </div>
          <div class="segment-actions no-print">
            <button class="btn btn-ghost" data-action="move-segment-up" data-segment-id="${segment.id}" ${
              segmentIndex === 0 ? "disabled" : ""
            }>למעלה</button>
            <button class="btn btn-ghost" data-action="move-segment-down" data-segment-id="${segment.id}" ${
              segmentIndex === state.currentUnit.segments.length - 1 ? "disabled" : ""
            }>למטה</button>
            <button class="btn btn-danger" data-action="remove-segment" data-segment-id="${segment.id}" ${
              state.currentUnit.segments.length === 1 ? "disabled" : ""
            }>מחיקה</button>
          </div>
        </div>
        <div class="field-row">
          <label>כותרת המקטע</label>
          <input data-segment-id="${segment.id}" data-segment-field="title" value="${escapeHtml(segment.title)}" />
        </div>
        <div class="toolbar-row no-print" style="margin-block: 14px 10px;">
          <button class="btn btn-soft" data-action="add-block" data-segment-id="${segment.id}" data-block-type="information">הוספת מידע</button>
          <button class="btn btn-soft" data-action="add-block" data-segment-id="${segment.id}" data-block-type="open_ended">הוספת שאלה פתוחה</button>
          <button class="btn btn-soft" data-action="add-block" data-segment-id="${segment.id}" data-block-type="mcq">הוספת שאלה רב-ברירה</button>
        </div>
        <div class="field-grid">
          ${segment.blocks.map((block, blockIndex) => renderBlockEditor(segment, block, blockIndex)).join("")}
        </div>
      </div>
    </article>
  `;
}

function renderBlockEditor(segment, block, blockIndex) {
  if (block.type === "information") {
    return `
      <article class="block-card">
        <div class="card-content">
          <div class="block-header">
            <div>
              <strong>בלוק מידע</strong>
              <div class="muted">טקסט עשיר בעברית: כותרות, פסקאות, רשימות וקישורים.</div>
            </div>
            ${renderBlockActions(segment, block, blockIndex)}
          </div>
          <div class="toolbar no-print">
            <button data-action="format-rich-text" data-editor-for="${block.id}" data-command="bold">מודגש</button>
            <button data-action="format-rich-text" data-editor-for="${block.id}" data-command="italic">נטוי</button>
            <button data-action="format-rich-text" data-editor-for="${block.id}" data-command="formatBlock" data-command-value="h2">כותרת</button>
            <button data-action="format-rich-text" data-editor-for="${block.id}" data-command="insertUnorderedList">רשימה</button>
            <button data-action="format-rich-text" data-editor-for="${block.id}" data-command="createLink">קישור</button>
          </div>
          <div
            class="rich-editor"
            contenteditable="true"
            spellcheck="true"
            data-richtext-editor="true"
            data-block-id="${block.id}"
          >${sanitizeRichText(block.richText || "")}</div>
        </div>
      </article>
    `;
  }

  if (block.type === "open_ended") {
    return `
      <article class="block-card">
        <div class="card-content">
          <div class="block-header">
            <div>
              <strong>שאלה פתוחה</strong>
              <div class="muted">הסטודנט יזין תשובה טקסטואלית חופשית.</div>
            </div>
            ${renderBlockActions(segment, block, blockIndex)}
          </div>
          <div class="field-grid">
            <div class="field-row">
              <label>נוסח השאלה</label>
              <textarea data-block-id="${block.id}" data-block-field="prompt">${escapeHtml(block.prompt || "")}</textarea>
            </div>
            <div class="field-row">
              <label>Placeholder</label>
              <input data-block-id="${block.id}" data-block-field="placeholder" value="${escapeHtml(
                block.placeholder || ""
              )}" />
            </div>
            <label class="checkbox-row">
              <input type="checkbox" data-block-id="${block.id}" data-block-field="required" ${
                block.required ? "checked" : ""
              } />
              <span>שדה חובה</span>
            </label>
          </div>
        </div>
      </article>
    `;
  }

  return `
    <article class="block-card">
      <div class="card-content">
        <div class="block-header">
          <div>
            <strong>שאלת רב-ברירה</strong>
            <div class="muted">ב-v1 יש בדיוק 4 אפשרויות לכל שאלה.</div>
          </div>
          ${renderBlockActions(segment, block, blockIndex)}
        </div>
        <div class="field-grid">
          <div class="field-row">
            <label>נוסח השאלה</label>
            <textarea data-block-id="${block.id}" data-block-field="prompt">${escapeHtml(block.prompt || "")}</textarea>
          </div>
          <div class="mcq-option-grid">
            ${block.options
              .map(
                (option, optionIndex) => `
                  <div class="field-row">
                    <label>אפשרות ${optionIndex + 1}</label>
                    <input
                      data-block-id="${block.id}"
                      data-block-field="options"
                      data-option-index="${optionIndex}"
                      value="${escapeHtml(option)}"
                    />
                    <label class="radio-row correct-choice-row">
                      <input
                        type="radio"
                        name="correct_${block.id}"
                        value="${optionIndex}"
                        data-block-id="${block.id}"
                        data-block-field="correctOptionIndex"
                        data-option-index="${optionIndex}"
                        ${Number(block.correctOptionIndex) === optionIndex ? "checked" : ""}
                      />
                      <span>זו התשובה הנכונה</span>
                    </label>
                  </div>
                `
              )
              .join("")}
          </div>
          <div class="field-row">
            <label>הסבר שיופיע לסטודנט אם יענה לא נכון</label>
            <textarea data-block-id="${block.id}" data-block-field="explanation">${escapeHtml(block.explanation || "")}</textarea>
          </div>
          <label class="checkbox-row">
            <input type="checkbox" data-block-id="${block.id}" data-block-field="required" ${
              block.required ? "checked" : ""
            } />
            <span>שדה חובה</span>
          </label>
        </div>
      </div>
    </article>
  `;
}

function renderBlockActions(segment, block, blockIndex) {
  return `
    <div class="block-actions no-print">
      <button class="btn btn-ghost" data-action="move-block-up" data-segment-id="${segment.id}" data-block-id="${block.id}" ${
        blockIndex === 0 ? "disabled" : ""
      }>למעלה</button>
      <button class="btn btn-ghost" data-action="move-block-down" data-segment-id="${segment.id}" data-block-id="${block.id}" ${
        blockIndex === segment.blocks.length - 1 ? "disabled" : ""
      }>למטה</button>
      <button class="btn btn-danger" data-action="remove-block" data-segment-id="${segment.id}" data-block-id="${block.id}">מחיקה</button>
    </div>
  `;
}

function renderStudentPreview(unit) {
  return `
    <div class="student-shell">
      ${unit.segments
        .map(
          (segment) => `
            <article class="attempt-shell">
              <div class="card-content">
                <div class="attempt-header">
                  <div>
                    <strong>${escapeHtml(segment.title)}</strong>
                  </div>
                  <span class="status-badge">תצוגה מקדימה</span>
                </div>
                <div class="segment-content">
                  ${segment.blocks.map((block) => renderStudentBlock(block, segment.id, {}, true)).join("")}
                </div>
              </div>
            </article>
          `
        )
        .join("")}
    </div>
  `;
}

function renderStudentUnit() {
  if (!state.currentVersion) {
    return `
      <section class="card">
        <div class="card-content empty-state">
          <h2>היחידה אינה זמינה</h2>
          <p class="muted">בדקו עם המרצה שהקישור נכון ושהגרסה פורסמה.</p>
        </div>
      </section>
    `;
  }

  if (!state.currentAttempt) {
    return `
      <section class="student-shell">
        <article class="card">
          <div class="card-content">
            <span class="hero-kicker">ממשק סטודנט</span>
            <h2>${escapeHtml(state.currentVersion.title)}</h2>
            <p class="muted">${escapeHtml(state.currentVersion.description || "יחידה אסינכרונית להגשה עצמית.")}</p>
            <div class="unit-meta">
              <span>פורסם בתאריך ${formatDate(state.currentVersion.publishedAt)}</span>
              <span>${state.currentVersion.segments.length} מקטעים</span>
            </div>
          </div>
        </article>
        <article class="card identity-card">
          <div class="card-content identity-form">
            <h3>לפני שמתחילים</h3>
            <p class="muted">הזינו שם מלא ואימייל כדי לפתוח ניסיון עבודה אחד שניתן להמשיך ממנו מאוחר יותר.</p>
            <div class="field-row">
              <label for="learner-name">שם מלא</label>
              <input id="learner-name" data-identity-field="learnerName" placeholder="לדוגמה: יעל כהן" />
            </div>
            <div class="field-row">
              <label for="learner-email">אימייל</label>
              <input id="learner-email" data-identity-field="learnerEmail" placeholder="student@example.com" dir="ltr" />
            </div>
            <div class="action-row no-print">
              <button class="btn btn-primary" data-action="start-attempt">התחלת היחידה</button>
            </div>
          </div>
        </article>
      </section>
    `;
  }

  const activeSegment = state.currentVersion.segments[state.currentSegmentIndex];
  return `
    <section class="student-shell">
      <article class="card">
        <div class="card-content">
          <div class="attempt-header">
            <div>
              <span class="hero-kicker">יחידה פעילה</span>
              <h2>${escapeHtml(state.currentVersion.title)}</h2>
              <p class="muted">שלום ${escapeHtml(state.currentAttempt.learnerName)}, השמירה מתבצעת אוטומטית תוך כדי עבודה.</p>
            </div>
            <div class="pill-row">
              <span class="status-badge">${state.currentAttempt.status === "submitted" ? "הוגש" : "בטיוטת סטודנט"}</span>
              <span class="status-badge" data-response-save-status>${state.responseSaveStatus || "שמירה אוטומטית פעילה"}</span>
            </div>
          </div>
          <div class="progress-tabs">
            ${state.currentVersion.segments
              .map((segment, index) => {
                const complete = isSegmentComplete(segment, state.segmentResponses[segment.id]);
                return `
                  <button class="segment-tab ${index === state.currentSegmentIndex ? "active" : ""}" data-action="set-student-segment" data-segment-index="${index}">
                    ${escapeHtml(segment.title)} ${complete ? "•" : ""}
                  </button>
                `;
              })
              .join("")}
          </div>
        </div>
      </article>
      <article class="attempt-shell">
        <div class="card-content">
          <div class="attempt-header">
            <div>
              <strong>${escapeHtml(activeSegment.title)}</strong>
              <div class="muted">מקטע ${state.currentSegmentIndex + 1} מתוך ${state.currentVersion.segments.length}</div>
            </div>
          </div>
          <div class="segment-content">
            ${activeSegment.blocks
              .map((block) =>
                renderStudentBlock(block, activeSegment.id, state.segmentResponses[activeSegment.id] || {}, state.currentAttempt.status === "submitted")
              )
              .join("")}
          </div>
          <div class="action-row no-print" style="margin-block-start: 18px;">
            <button class="btn" data-action="previous-student-segment" ${state.currentSegmentIndex === 0 ? "disabled" : ""}>מקטע קודם</button>
            <button class="btn" data-action="next-student-segment" ${
              state.currentSegmentIndex === state.currentVersion.segments.length - 1 ? "disabled" : ""
            }>מקטע הבא</button>
            <button class="btn btn-soft" data-nav="/attempt/${state.currentAttempt.id}/review">סיכום וייצוא PDF</button>
          </div>
        </div>
      </article>
    </section>
  `;
}

function renderStudentBlock(block, segmentId, answers, readOnly) {
  const response = answers || {};
  const responseAnswers = response.answers || {};
  const checks = response.checks || {};

  if (block.type === "information") {
    return `
      <div class="info-block-view">
        ${sanitizeRichText(block.richText || "")}
      </div>
    `;
  }

  if (block.type === "open_ended") {
    return `
      <div class="block-card">
        <div class="card-content">
          <p class="prompt">${escapeHtml(block.prompt || "")}${block.required ? " *" : ""}</p>
          <textarea
            class="response-textarea"
            placeholder="${escapeHtml(block.placeholder || "")}"
            data-response-segment-id="${segmentId}"
            data-response-block-id="${block.id}"
            ${readOnly ? "disabled" : ""}
          >${escapeHtml(String(responseAnswers[block.id] || ""))}</textarea>
        </div>
      </div>
    `;
  }

  const feedback = checks[block.id] || null;
  const hasConfiguredAnswer =
    Number.isInteger(block.correctOptionIndex) &&
    block.correctOptionIndex >= 0 &&
    block.correctOptionIndex < (block.options || []).length;
  const optionOrder = getOptionOrderForBlock(segmentId, block);

  return `
    <div class="block-card">
      <div class="card-content">
        <p class="prompt">${escapeHtml(block.prompt || "")}${block.required ? " *" : ""}</p>
        <div class="mcq-group">
          ${optionOrder
            .map(
              (originalIndex) => `
                <button
                  type="button"
                  class="mcq-option-button ${String(responseAnswers[block.id] ?? "") === String(originalIndex) ? "selected" : ""}"
                  data-action="select-mcq-option"
                  data-segment-id="${segmentId}"
                  data-block-id="${block.id}"
                  data-option-index="${originalIndex}"
                  aria-pressed="${String(responseAnswers[block.id] ?? "") === String(originalIndex) ? "true" : "false"}"
                  ${readOnly ? "disabled" : ""}
                >
                  <span class="mcq-option-indicator" aria-hidden="true"></span>
                  <span>${escapeHtml(block.options[originalIndex])}</span>
                </button>
              `
            )
            .join("")}
        </div>
        ${
          hasConfiguredAnswer
            ? `
              <div class="action-row mcq-submit-row no-print">
                <button
                  class="btn btn-primary"
                  data-action="submit-mcq-answer"
                  data-segment-id="${segmentId}"
                  data-block-id="${block.id}"
                  ${readOnly ? "disabled" : ""}
                >שלח</button>
              </div>
            `
            : `
              <div class="editor-note">לשאלה זו עדיין לא הוגדרה תשובה נכונה.</div>
            `
        }
        ${renderMcqFeedback(block, feedback)}
      </div>
    </div>
  `;
}

function renderMcqFeedback(block, feedback) {
  if (!feedback?.status) {
    return "";
  }

  if (feedback.status === "missing_selection") {
    return `
      <div class="mcq-feedback warn">
        <strong class="mcq-feedback-title">יש לבחור תשובה לפני שליחה.</strong>
      </div>
    `;
  }

  if (feedback.status === "correct") {
    return `
      <div class="mcq-feedback correct">
        <strong class="mcq-feedback-title">V תשובה נכונה</strong>
      </div>
    `;
  }

  return `
    <div class="mcq-feedback incorrect">
      <strong class="mcq-feedback-title">התשובה אינה נכונה.</strong>
      <div class="mcq-feedback-body">${escapeHtml(block.explanation || "אין הסבר זמין.")}</div>
    </div>
  `;
}

function renderReviewPage() {
  if (!state.currentAttempt || !state.currentVersion) {
    return `
      <section class="card">
        <div class="card-content empty-state">
          <h2>אין נתוני הגשה להצגה</h2>
          <button class="btn btn-primary" data-nav="/">חזרה לדף הבית</button>
        </div>
      </section>
    `;
  }

  const submission = compileSubmission(state.currentVersion, state.currentAttempt, state.segmentResponses);
  return `
    <section class="review-shell">
      <div class="card-content">
        <div class="print-only">
          <h1>${escapeHtml(submission.unit.title)}</h1>
          <p>שם הסטודנט: ${escapeHtml(submission.learner.name)}</p>
          <p>אימייל: ${escapeHtml(submission.learner.email)}</p>
        </div>
        <div class="review-header">
          <div>
            <span class="hero-kicker">סיכום תשובות</span>
            <h2>${escapeHtml(submission.unit.title)}</h2>
            <p class="muted">כאן אפשר לעבור על כל התשובות ולייצא PDF עם עותק מסודר של העבודה.</p>
          </div>
          <div class="pill-row">
            <span class="status-badge">${state.currentAttempt.status === "submitted" ? "עותק נשמר" : "טיוטת תשובות"}</span>
            <span class="status-badge">${formatDateTime(state.currentAttempt.updatedAt)}</span>
          </div>
        </div>
        <div class="review-grid">
          <article class="review-card">
            <strong>סטודנט</strong>
            <span>${escapeHtml(submission.learner.name)}</span>
            <span dir="ltr">${escapeHtml(submission.learner.email)}</span>
          </article>
          <article class="review-card">
            <strong>יחידה</strong>
            <span>${escapeHtml(submission.unit.title)}</span>
            <span>פורסמה: ${formatDate(submission.unit.publishedAt)}</span>
          </article>
          <article class="review-card">
            <strong>מצב עבודה</strong>
            <span class="code-badge">${escapeHtml(submission.attempt.id)}</span>
            <span>${submission.attempt.status === "submitted" ? "עותק סופי נשמר" : "טיוטת סטודנט"}</span>
          </article>
        </div>
        <div class="action-row no-print" style="margin-block: 18px 22px;">
          <button class="btn" data-nav="/u/${state.currentVersion.id}">חזרה ליחידה</button>
          <button class="btn btn-soft" data-action="export-browser-pdf">ייצוא PDF</button>
        </div>
        ${
          state.exportResult
            ? `
              <div class="message-banner ${state.exportResult.ok ? "" : "warn"} no-print">
                ${
                  state.exportResult.url
                    ? `<a href="${escapeHtml(state.exportResult.url)}" target="_blank" rel="noopener noreferrer">פתיחת קובץ ה-PDF</a>`
                    : escapeHtml(state.exportResult.message || "הפעולה הושלמה.")
                }
              </div>
            `
            : ""
        }
        <div class="field-grid">
          ${submission.segments
            .map(
              (segment) => `
                <article class="segment-card">
                  <div class="card-content">
                    <div class="segment-header">
                      <div>
                        <strong>${escapeHtml(segment.title)}</strong>
                      </div>
                    </div>
                    <div class="review-list">
                      ${segment.blocks
                        .map((block) => {
                          if (block.type === "information") {
                            return `
                              <div class="review-item">
                                <strong>תוכן הדרכה</strong>
                                <div class="info-block-view">${sanitizeRichText(block.richText || "")}</div>
                              </div>
                            `;
                          }
                          return `
                            <div class="review-item">
                              <p class="prompt">${escapeHtml(block.prompt || "")}</p>
                              <div class="review-answer ${block.answer ? "" : "empty"}">
                                ${
                                  block.answer
                                    ? escapeHtml(block.answer)
                                    : "לא הוזנה תשובה."
                                }
                              </div>
                            </div>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>
                </article>
              `
            )
            .join("")}
        </div>
      </div>
    </section>
  `;
}

async function onDocumentClick(event) {
  const target = event.target.closest("[data-action], [data-nav]");
  if (!target) {
    return;
  }
  if (target.dataset.nav) {
    navigate(target.dataset.nav);
    return;
  }

  const action = target.dataset.action;
  try {
    switch (action) {
      case "sign-in-author":
        await signInAuthor();
        break;
      case "sign-out-author":
        await state.repo.signOutAuthor();
        state.author = null;
        navigate("/", true);
        break;
      case "create-unit":
        await createUnitAction();
        break;
      case "duplicate-unit":
        await duplicateUnitAction(target.dataset.unitId);
        break;
      case "publish-unit":
        await publishUnitAction(target.dataset.unitId);
        break;
      case "publish-current-unit":
        await publishUnitAction(state.currentUnit.id);
        break;
      case "save-draft":
        await saveDraftNow();
        break;
      case "toggle-preview":
        state.previewEnabled = !state.previewEnabled;
        render();
        break;
      case "add-segment":
        addSegmentAction();
        break;
      case "remove-segment":
        removeSegmentAction(target.dataset.segmentId);
        break;
      case "move-segment-up":
        moveSegmentAction(target.dataset.segmentId, -1);
        break;
      case "move-segment-down":
        moveSegmentAction(target.dataset.segmentId, 1);
        break;
      case "add-block":
        addBlockAction(target.dataset.segmentId, target.dataset.blockType);
        break;
      case "remove-block":
        removeBlockAction(target.dataset.segmentId, target.dataset.blockId);
        break;
      case "move-block-up":
        moveBlockAction(target.dataset.segmentId, target.dataset.blockId, -1);
        break;
      case "move-block-down":
        moveBlockAction(target.dataset.segmentId, target.dataset.blockId, 1);
        break;
      case "format-rich-text":
        formatRichTextAction(target);
        break;
      case "start-attempt":
        await startAttemptAction();
        break;
      case "submit-mcq-answer":
        await submitMcqAnswerAction(target.dataset.segmentId, target.dataset.blockId);
        break;
      case "select-mcq-option":
        selectMcqOptionAction(target.dataset.segmentId, target.dataset.blockId, target.dataset.optionIndex);
        break;
      case "set-student-segment":
        state.currentSegmentIndex = Number(target.dataset.segmentIndex);
        render();
        break;
      case "previous-student-segment":
        state.currentSegmentIndex = Math.max(0, state.currentSegmentIndex - 1);
        render();
        break;
      case "next-student-segment":
        state.currentSegmentIndex = Math.min(state.currentVersion.segments.length - 1, state.currentSegmentIndex + 1);
        render();
        break;
      case "export-browser-pdf":
        window.print();
        break;
      case "submit-attempt":
        await submitAttemptAction();
        break;
      case "copy-link":
        copyLinkToClipboard(target.dataset.copyText);
        break;
      default:
        break;
    }
  } catch (error) {
    state.message = {
      kind: "error",
      text: error.message
    };
    render();
  }
}

function onDocumentInput(event) {
  const target = event.target;

  if (target.matches("[data-unit-field]")) {
    state.currentUnit[target.dataset.unitField] = target.value;
    draftSaver();
    return;
  }

  if (target.matches("[data-segment-field]")) {
    const segment = findSegment(target.dataset.segmentId);
    if (!segment) return;
    segment[target.dataset.segmentField] = target.value;
    draftSaver();
    return;
  }

  if (target.matches("[data-block-field]")) {
    const block = findBlock(target.dataset.blockId);
    if (!block) return;
    if (target.dataset.blockField === "options") {
      block.options[Number(target.dataset.optionIndex)] = target.value;
    } else if (target.dataset.blockField === "correctOptionIndex") {
      block.correctOptionIndex = Number(target.dataset.optionIndex);
    } else if (target.type === "checkbox") {
      block[target.dataset.blockField] = target.checked;
    } else {
      block[target.dataset.blockField] = target.value;
    }
    draftSaver();
    return;
  }

  if (target.matches("[data-richtext-editor]")) {
    const block = findBlock(target.dataset.blockId);
    if (!block) return;
    block.richText = target.innerHTML;
    draftSaver();
    return;
  }

  if (target.matches("[data-response-block-id]")) {
    updateStudentResponse(target);
    return;
  }
}

function onDocumentChange(event) {
  const target = event.target;
  if (target.matches("[data-block-field]")) {
    const block = findBlock(target.dataset.blockId);
    if (!block) return;
    if (target.dataset.blockField === "correctOptionIndex") {
      block.correctOptionIndex = Number(target.dataset.optionIndex);
      draftSaver();
      return;
    }
    if (target.type === "checkbox") {
      block[target.dataset.blockField] = target.checked;
      draftSaver();
    }
    return;
  }
  if (target.matches("[data-response-block-id]")) {
    updateStudentResponse(target);
  }
}

async function signInAuthor() {
  state.author = await state.repo.signInAuthor();
  state.units = await state.repo.listUnits(state.author.id);
  navigate("/author", true);
}

async function createUnitAction() {
  if (!state.author) {
    await signInAuthor();
  }
  const unit = await state.repo.createUnit(state.author);
  navigate(`/author/unit/${unit.id}`);
}

async function duplicateUnitAction(unitId) {
  await state.repo.duplicateUnit(unitId, state.author);
  state.units = await state.repo.listUnits(state.author.id);
  state.message = {
    kind: "info",
    text: "היחידה שוכפלה בהצלחה."
  };
  render();
}

async function publishUnitAction(unitId) {
  if (state.currentUnit && state.currentUnit.id === unitId) {
    await saveDraftNow();
  }
  const version = await state.repo.publishUnit(unitId);
  if (state.currentUnit && state.currentUnit.id === unitId) {
    state.currentUnit.publishedVersionId = version.id;
    state.currentUnit.status = "published";
    state.currentUnit.updatedAt = new Date().toISOString();
  }
  if (state.author) {
    state.units = await state.repo.listUnits(state.author.id);
  }
  state.message = {
    kind: "info",
    text: `הגרסה פורסמה בהצלחה. קישור סטודנטים: ${PUBLIC_APP_ORIGIN}/u/${version.id}`
  };
  render();
}

async function saveDraftNow() {
  if (!state.currentUnit) return;
  try {
    state.currentUnit = normalizeUnit(state.currentUnit);
    state.currentUnit = await state.repo.saveUnit(state.currentUnit);
    state.saveStatus = `טיוטה נשמרה ב-${formatDateTime(state.currentUnit.updatedAt)}`;
    state.message = {
      kind: "success",
      text: "✓ הטיוטה נשמרה בהצלחה"
    };
    render();
    setTimeout(() => {
      state.message = null;
      render();
    }, 3000);
  } catch (error) {
    state.message = {
      kind: "error",
      text: "שמירה נכשלה: " + error.message
    };
    render();
  }
}

function addSegmentAction() {
  const nextOrder = state.currentUnit.segments.length + 1;
  state.currentUnit.segments.push(createSegment(nextOrder));
  state.currentUnit = normalizeUnit(state.currentUnit);
  render();
  draftSaver();
}

function removeSegmentAction(segmentId) {
  state.currentUnit.segments = state.currentUnit.segments.filter((segment) => segment.id !== segmentId);
  state.currentUnit = normalizeUnit(state.currentUnit);
  render();
  draftSaver();
}

function moveSegmentAction(segmentId, direction) {
  const index = state.currentUnit.segments.findIndex((segment) => segment.id === segmentId);
  const nextIndex = index + direction;
  if (index < 0 || nextIndex < 0 || nextIndex >= state.currentUnit.segments.length) {
    return;
  }
  state.currentUnit.segments = moveItem(state.currentUnit.segments, index, nextIndex);
  state.currentUnit = normalizeUnit(state.currentUnit);
  render();
  draftSaver();
}

function addBlockAction(segmentId, type) {
  const segment = findSegment(segmentId);
  if (!segment) return;
  if (type === "mcq" && segment.blocks.filter((block) => block.type === "mcq").length >= 4) {
    state.message = {
      kind: "warn",
      text: "בכל מקטע אפשר להוסיף עד 4 שאלות רב-ברירה."
    };
    render();
    return;
  }
  if (type === "information") segment.blocks.push(createInformationBlock());
  if (type === "open_ended") segment.blocks.push(createOpenEndedBlock());
  if (type === "mcq") segment.blocks.push(createMcqBlock());
  render();
  draftSaver();
}

function removeBlockAction(segmentId, blockId) {
  const segment = findSegment(segmentId);
  if (!segment) return;
  segment.blocks = segment.blocks.filter((block) => block.id !== blockId);
  if (!segment.blocks.length) {
    segment.blocks.push(createInformationBlock());
  }
  render();
  draftSaver();
}

function moveBlockAction(segmentId, blockId, direction) {
  const segment = findSegment(segmentId);
  if (!segment) return;
  const index = segment.blocks.findIndex((block) => block.id === blockId);
  const nextIndex = index + direction;
  if (index < 0 || nextIndex < 0 || nextIndex >= segment.blocks.length) {
    return;
  }
  segment.blocks = moveItem(segment.blocks, index, nextIndex);
  render();
  draftSaver();
}

function formatRichTextAction(button) {
  const editor = document.querySelector(`[data-richtext-editor][data-block-id="${button.dataset.editorFor}"]`);
  if (!editor) return;
  editor.focus();
  const command = button.dataset.command;
  let value = button.dataset.commandValue || null;
  if (command === "createLink") {
    value = window.prompt("הזינו כתובת קישור מלאה", "https://");
    if (!value) {
      return;
    }
  }
  document.execCommand(command, false, value);
  const block = findBlock(button.dataset.editorFor);
  if (block) {
    block.richText = editor.innerHTML;
    draftSaver();
  }
}

async function startAttemptAction() {
  const learnerName = document.querySelector("[data-identity-field='learnerName']")?.value?.trim();
  const learnerEmail = document.querySelector("[data-identity-field='learnerEmail']")?.value?.trim();
  if (!learnerName || !learnerEmail) {
    throw new Error("יש להזין שם מלא ואימייל לפני תחילת היחידה.");
  }
  state.currentAttempt = await state.repo.createOrResumeAttempt({
    versionId: state.currentVersion.id,
    learnerName,
    learnerEmail
  });
  cacheAttemptId(state.currentVersion.id, state.currentAttempt.id);
  state.segmentResponses = await state.repo.getSegmentResponses(state.currentAttempt.id);
  await ensureMcqOptionOrdersForCurrentVersion();
  state.currentSegmentIndex = findFirstIncompleteSegment(state.currentVersion, state.segmentResponses);
  render();
}

async function submitMcqAnswerAction(segmentId, blockId) {
  if (!state.currentAttempt || state.currentAttempt.status === "submitted") {
    return;
  }

  const segment = state.currentVersion?.segments.find((item) => item.id === segmentId);
  const block = segment?.blocks.find((item) => item.id === blockId && item.type === "mcq");
  if (!block) {
    return;
  }

  const response = ensureSegmentResponse(segmentId);
  const selectedValue = response.answers[blockId];

  if (selectedValue === "" || selectedValue === undefined || selectedValue === null) {
    response.checks[blockId] = {
      status: "missing_selection",
      submittedAt: new Date().toISOString()
    };
    response.updatedAt = new Date().toISOString();
    render();
    return;
  }

  response.checks[blockId] = {
    status: Number(selectedValue) === Number(block.correctOptionIndex) ? "correct" : "incorrect",
    submittedAt: new Date().toISOString()
  };
  response.updatedAt = new Date().toISOString();
  state.responseSaveStatus = "שומר תשובה...";
  render();

  try {
    const saved = await state.repo.saveSegmentResponse(state.currentAttempt.id, segmentId, response);
    state.segmentResponses[segmentId] = saved;
    state.responseSaveStatus = `נשמר אוטומטית ב-${formatDateTime(saved.updatedAt)}`;
  } catch (error) {
    state.responseSaveStatus = `שמירת תשובה נכשלה: ${error.message}`;
  }
  render();
}

function updateStudentResponse(target) {
  if (!state.currentAttempt || state.currentAttempt.status === "submitted") {
    return;
  }
  const segmentId = target.dataset.responseSegmentId;
  const blockId = target.dataset.responseBlockId;
  const response = ensureSegmentResponse(segmentId);
  const nextValue = target.type === "radio" ? target.value : target.value;
  response.answers[blockId] = nextValue;
  delete response.checks[blockId];
  response.updatedAt = new Date().toISOString();
  state.responseSaveStatus = "שומר תשובה...";
  updateInlineStatuses();
  getResponseDebouncer(segmentId)();
}

function getResponseDebouncer(segmentId) {
  if (!responseDebouncers.has(segmentId)) {
    responseDebouncers.set(
      segmentId,
      debounce(async () => {
        try {
          const response = state.segmentResponses[segmentId];
          const saved = await state.repo.saveSegmentResponse(state.currentAttempt.id, segmentId, response);
          state.segmentResponses[segmentId] = saved;
          state.responseSaveStatus = `נשמר אוטומטית ב-${formatDateTime(new Date().toISOString())}`;
          updateInlineStatuses();
        } catch (error) {
          state.responseSaveStatus = `שמירת תשובה נכשלה: ${error.message}`;
          updateInlineStatuses();
        }
      }, 700)
    );
  }
  return responseDebouncers.get(segmentId);
}

async function flushAllResponses() {
  if (!state.currentAttempt) return;
  const segments = Object.keys(state.segmentResponses);
  for (const segmentId of segments) {
    const saved = await state.repo.saveSegmentResponse(state.currentAttempt.id, segmentId, state.segmentResponses[segmentId]);
    state.segmentResponses[segmentId] = saved;
  }
  state.responseSaveStatus = `כל התשובות נשמרו ב-${formatDateTime(new Date().toISOString())}`;
  updateInlineStatuses();
}

async function submitAttemptAction() {
  if (!state.currentAttempt || !state.currentVersion) {
    return;
  }
  await flushAllResponses();
  state.currentAttempt = await state.repo.submitAttempt(state.currentAttempt.id);
  state.exportResult = {
    ok: true,
    message: "ההגשה נשמרה בהצלחה. אפשר לייצא PDF מהדפדפן ולשמור עותק."
  };
  navigate(`/attempt/${state.currentAttempt.id}/review`, true);
}

function findSegment(segmentId) {
  return state.currentUnit?.segments.find((segment) => segment.id === segmentId) || null;
}

function findBlock(blockId) {
  for (const segment of state.currentUnit?.segments || []) {
    const block = segment.blocks.find((item) => item.id === blockId);
    if (block) return block;
  }
  return null;
}

function ensureSegmentResponse(segmentId) {
  if (!state.segmentResponses[segmentId]) {
    state.segmentResponses[segmentId] = {
      segmentId,
      answers: {},
      checks: {},
      optionOrders: {},
      updatedAt: ""
    };
  }
  state.segmentResponses[segmentId].answers = state.segmentResponses[segmentId].answers || {};
  state.segmentResponses[segmentId].checks = state.segmentResponses[segmentId].checks || {};
  state.segmentResponses[segmentId].optionOrders = state.segmentResponses[segmentId].optionOrders || {};
  return state.segmentResponses[segmentId];
}

function selectMcqOptionAction(segmentId, blockId, optionIndex) {
  if (!state.currentAttempt || state.currentAttempt.status === "submitted") {
    return;
  }

  const response = ensureSegmentResponse(segmentId);
  response.answers[blockId] = String(optionIndex);
  delete response.checks[blockId];
  response.updatedAt = new Date().toISOString();
  state.responseSaveStatus = "שומר תשובה...";
  updateInlineStatuses();
  getResponseDebouncer(segmentId)();
  render();
}

function isAuthorEditorRoute(route) {
  return route?.name === "author-unit";
}

function updateInlineStatuses() {
  const saveStatusNode = document.querySelector("[data-save-status]");
  if (saveStatusNode) {
    saveStatusNode.textContent = state.saveStatus || "שמירה אוטומטית פעילה";
  }
  const responseStatusNode = document.querySelector("[data-response-save-status]");
  if (responseStatusNode) {
    responseStatusNode.textContent = state.responseSaveStatus || "שמירה אוטומטית פעילה";
  }
}

function getCachedAttemptId(versionId) {
  return window.localStorage.getItem(`${ATTEMPT_CACHE_PREFIX}${versionId}`) || "";
}

function cacheAttemptId(versionId, attemptId) {
  window.localStorage.setItem(`${ATTEMPT_CACHE_PREFIX}${versionId}`, attemptId);
}

function clearCachedAttemptId(versionId) {
  window.localStorage.removeItem(`${ATTEMPT_CACHE_PREFIX}${versionId}`);
}

function getOptionOrderForBlock(segmentId, block) {
  if (!state.currentAttempt || block.type !== "mcq") {
    return block.options.map((_, index) => index);
  }

  const response = ensureSegmentResponse(segmentId);
  const savedOrder = response.optionOrders[block.id];
  if (isValidOptionOrder(savedOrder, block.options.length)) {
    return savedOrder;
  }

  const nextOrder = shuffleArray(block.options.map((_, index) => index));
  response.optionOrders[block.id] = nextOrder;
  return nextOrder;
}

function isValidOptionOrder(order, length) {
  if (!Array.isArray(order) || order.length !== length) {
    return false;
  }
  return new Set(order).size === length && order.every((value) => Number.isInteger(value) && value >= 0 && value < length);
}

async function ensureMcqOptionOrdersForCurrentVersion() {
  if (!state.currentAttempt || !state.currentVersion) {
    return;
  }

  const changedSegments = new Set();
  state.currentVersion.segments.forEach((segment) => {
    segment.blocks.forEach((block) => {
      if (block.type !== "mcq") {
        return;
      }
      const response = ensureSegmentResponse(segment.id);
      if (!isValidOptionOrder(response.optionOrders[block.id], block.options.length)) {
        response.optionOrders[block.id] = shuffleArray(block.options.map((_, index) => index));
        response.updatedAt = new Date().toISOString();
        changedSegments.add(segment.id);
      }
    });
  });

  for (const segmentId of changedSegments) {
    const saved = await state.repo.saveSegmentResponse(state.currentAttempt.id, segmentId, state.segmentResponses[segmentId]);
    state.segmentResponses[segmentId] = saved;
  }
}

function copyLinkToClipboard(text) {
  if (!text) {
    return;
  }
  
  navigator.clipboard.writeText(text).then(() => {
    state.message = {
      kind: "success",
      text: "הקישור הועתק ללוח"
    };
    render();
    setTimeout(() => {
      state.message = null;
      render();
    }, 3000);
  }).catch((error) => {
    state.message = {
      kind: "error",
      text: "לא היה ניתן להעתיק את הקישור: " + error.message
    };
    render();
  });
}
