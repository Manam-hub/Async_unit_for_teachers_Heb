import { cloneDeep, generateId, hashString, isBlank, normalizeEmail, sanitizeRichText, stripHtml } from "./utils.js";

export function createInformationBlock() {
  return {
    id: generateId("block"),
    type: "information",
    richText: "<p>כתבו כאן תוכן הדרכה בעברית.</p>"
  };
}

export function createOpenEndedBlock() {
  return {
    id: generateId("block"),
    type: "open_ended",
    prompt: "כתבו שאלה פתוחה לסטודנט.",
    placeholder: "הסטודנט יכתוב כאן תשובה חופשית.",
    required: true
  };
}

export function createMcqBlock() {
  return {
    id: generateId("block"),
    type: "mcq",
    prompt: "כתבו שאלת רב-ברירה.",
    options: ["אפשרות 1", "אפשרות 2", "אפשרות 3", "אפשרות 4"],
    correctOptionIndex: null,
    explanation: "",
    required: true
  };
}

export function createSegment(order = 1) {
  return {
    id: generateId("segment"),
    order,
    title: `מקטע ${order}`,
    blocks: [createInformationBlock()]
  };
}

export function createUnit(ownerId = "demo-author") {
  const now = new Date().toISOString();
  return {
    id: generateId("unit"),
    ownerId,
    title: "יחידה חדשה",
    description: "תיאור קצר בעברית עבור הסטודנטים.",
    status: "draft",
    publishedVersionId: "",
    createdAt: now,
    updatedAt: now,
    segments: [createSegment(1)]
  };
}

export function normalizeUnit(unit) {
  const next = cloneDeep(unit);
  next.title = next.title?.trim() || "יחידה חדשה";
  next.description = next.description?.trim() || "";
  next.segments = (next.segments || []).map((segment, index) => ({
    ...segment,
    order: index + 1,
    title: segment.title?.trim() || `מקטע ${index + 1}`,
    blocks: (segment.blocks || []).map((block) => sanitizeBlock(block))
  }));
  next.updatedAt = new Date().toISOString();
  next.status = next.publishedVersionId ? "published" : "draft";
  return next;
}

export function sanitizeBlock(block) {
  if (block.type === "information") {
    return {
      ...block,
      richText: sanitizeRichText(block.richText || "")
    };
  }
  if (block.type === "open_ended") {
    return {
      ...block,
      prompt: block.prompt?.trim() || "",
      placeholder: block.placeholder?.trim() || "",
      required: Boolean(block.required)
    };
  }
  if (block.type === "mcq") {
    const options = Array.isArray(block.options) ? block.options.slice(0, 4) : [];
    while (options.length < 4) {
      options.push("");
    }
    const correctOptionIndex = Number(block.correctOptionIndex);
    return {
      ...block,
      prompt: block.prompt?.trim() || "",
      options: options.map((option) => option?.trim() || ""),
      correctOptionIndex:
        Number.isInteger(correctOptionIndex) && correctOptionIndex >= 0 && correctOptionIndex < 4
          ? correctOptionIndex
          : null,
      explanation: block.explanation?.trim() || "",
      required: Boolean(block.required)
    };
  }
  return block;
}

export function createPublishedVersion(unit) {
  const normalized = normalizeUnit(unit);
  const now = new Date().toISOString();
  return {
    id: generateId("version"),
    unitId: normalized.id,
    title: normalized.title,
    description: normalized.description,
    status: "published",
    publishedAt: now,
    segments: normalized.segments
  };
}

export function validateUnit(unit) {
  const issues = [];
  const normalized = normalizeUnit(unit);

  if (isBlank(normalized.title)) {
    issues.push("יש להזין כותרת ליחידה.");
  }

  if (!normalized.segments.length) {
    issues.push("יש להוסיף לפחות מקטע אחד.");
  }

  normalized.segments.forEach((segment, segmentIndex) => {
    const label = `מקטע ${segmentIndex + 1}`;
    if (isBlank(segment.title)) {
      issues.push(`${label}: יש להזין כותרת.`);
    }
    const mcqBlocks = segment.blocks.filter((block) => block.type === "mcq");
    if (mcqBlocks.length > 4) {
      issues.push(`${label}: ניתן להוסיף עד 4 שאלות רב-ברירה.`);
    }
    segment.blocks.forEach((block, blockIndex) => {
      const blockLabel = `${label}, רכיב ${blockIndex + 1}`;
      if (block.type === "information" && isBlank(stripHtml(block.richText || ""))) {
        issues.push(`${blockLabel}: תוכן המידע ריק.`);
      }
      if (block.type === "open_ended" && isBlank(block.prompt)) {
        issues.push(`${blockLabel}: יש להזין נוסח לשאלה פתוחה.`);
      }
      if (block.type === "mcq") {
        if (isBlank(block.prompt)) {
          issues.push(`${blockLabel}: יש להזין נוסח לשאלת רב-ברירה.`);
        }
        if (!Array.isArray(block.options) || block.options.length !== 4) {
          issues.push(`${blockLabel}: לשאלת רב-ברירה חייבות להיות בדיוק 4 תשובות.`);
        } else if (block.options.some((option) => isBlank(option))) {
          issues.push(`${blockLabel}: כל ארבע האפשרויות חייבות להיות מלאות.`);
        }
        if (!Number.isInteger(block.correctOptionIndex) || block.correctOptionIndex < 0 || block.correctOptionIndex > 3) {
          issues.push(`${blockLabel}: יש לבחור איזו אפשרות היא התשובה הנכונה.`);
        }
        if (isBlank(block.explanation || "")) {
          issues.push(`${blockLabel}: יש להזין הסבר שיוצג לסטודנט אם יענה לא נכון.`);
        }
      }
    });
  });

  return issues;
}

export function createAttempt(versionId, learnerName, learnerEmail) {
  const now = new Date().toISOString();
  return {
    id: generateId("attempt"),
    attemptToken: generateId("token"),
    unitVersionId: versionId,
    learnerName: learnerName.trim(),
    learnerEmail: learnerEmail.trim(),
    learnerEmailKey: normalizeEmail(learnerEmail),
    resumeKey: `${versionId}_${hashString(normalizeEmail(learnerEmail))}`,
    status: "active",
    startedAt: now,
    updatedAt: now,
    submittedAt: "",
    segmentResponses: {}
  };
}

export function isSegmentComplete(segment, response = {}) {
  const answers = response.answers || {};
  return segment.blocks.every((block) => {
    if (!block.required) {
      return true;
    }
    if (block.type === "information") {
      return true;
    }
    if (block.type === "open_ended") {
      return !isBlank(String(answers[block.id] || ""));
    }
    if (block.type === "mcq") {
      return !isBlank(String(answers[block.id] ?? ""));
    }
    return true;
  });
}

export function findFirstIncompleteSegment(version, responses = {}) {
  const index = version.segments.findIndex((segment) => !isSegmentComplete(segment, responses[segment.id]));
  return index >= 0 ? index : 0;
}

export function compileSubmission(version, attempt, segmentResponses = {}) {
  return {
    generatedAt: new Date().toISOString(),
    unit: {
      id: version.id,
      title: version.title,
      description: version.description,
      publishedAt: version.publishedAt
    },
    learner: {
      name: attempt.learnerName,
      email: attempt.learnerEmail
    },
    attempt: {
      id: attempt.id,
      status: attempt.status,
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt
    },
    segments: version.segments.map((segment) => {
      const response = segmentResponses[segment.id]?.answers || {};
      return {
        id: segment.id,
        title: segment.title,
        blocks: segment.blocks.map((block) => {
          if (block.type === "information") {
            return {
              id: block.id,
              type: block.type,
              richText: sanitizeRichText(block.richText)
            };
          }
          if (block.type === "open_ended") {
            return {
              id: block.id,
              type: block.type,
              prompt: block.prompt,
              answer: String(response[block.id] || "")
            };
          }
          if (block.type === "mcq") {
            const selected = response[block.id];
            const selectedIndex = selected === "" || selected === undefined || selected === null ? -1 : Number(selected);
            const correctOptionIndex =
              Number.isInteger(block.correctOptionIndex) && block.correctOptionIndex >= 0
                ? block.correctOptionIndex
                : -1;
            return {
              id: block.id,
              type: block.type,
              prompt: block.prompt,
              options: block.options,
              answer: selectedIndex >= 0 ? block.options[selectedIndex] : "",
              answerIndex: selectedIndex,
              isCorrect: selectedIndex >= 0 && selectedIndex === correctOptionIndex,
              correctOptionIndex,
              correctAnswer: correctOptionIndex >= 0 ? block.options[correctOptionIndex] : "",
              explanation: block.explanation || ""
            };
          }
          return block;
        })
      };
    })
  };
}
