export function generateId(prefix = "id") {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${stamp}_${random}`;
}

export function cloneDeep(value) {
  return JSON.parse(JSON.stringify(value));
}

export function debounce(fn, wait = 500) {
  let timeoutId = null;
  return (...args) => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => fn(...args), wait);
  };
}

export function moveItem(list, fromIndex, toIndex) {
  const next = [...list];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

export function shuffleArray(list) {
  const next = [...list];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [next[index], next[swapIndex]] = [next[swapIndex], next[index]];
  }
  return next;
}

export function formatDateTime(value) {
  if (!value) return "לא זמין";
  return new Intl.DateTimeFormat("he-IL", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

export function formatDate(value) {
  if (!value) return "לא זמין";
  return new Intl.DateTimeFormat("he-IL", {
    dateStyle: "medium"
  }).format(new Date(value));
}

export function escapeHtml(value = "") {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function sanitizeRichText(html = "") {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const allowedTags = new Set(["DIV", "P", "BR", "STRONG", "EM", "UL", "OL", "LI", "A", "H2", "H3", "H4"]);

  function walk(node) {
    [...node.children].forEach((child) => {
      if (!allowedTags.has(child.tagName)) {
        const fragment = document.createDocumentFragment();
        while (child.firstChild) {
          fragment.appendChild(child.firstChild);
        }
        child.replaceWith(fragment);
      } else {
        [...child.attributes].forEach((attr) => {
          const name = attr.name.toLowerCase();
          if (child.tagName === "A" && name === "href") {
            const href = child.getAttribute("href") || "";
            if (!href.startsWith("http://") && !href.startsWith("https://")) {
              child.removeAttribute("href");
            }
            child.setAttribute("target", "_blank");
            child.setAttribute("rel", "noopener noreferrer");
            return;
          }
          child.removeAttribute(attr.name);
        });
        walk(child);
      }
    });
  }

  walk(doc.body);
  return doc.body.innerHTML.trim();
}

export function stripHtml(html = "") {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").trim();
}

export function hashString(value = "") {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function normalizeEmail(email = "") {
  return email.trim().toLowerCase();
}

export function syncEmbedHeight() {
  if (window.parent === window) {
    return;
  }
  const height = Math.max(
    document.body.scrollHeight,
    document.documentElement.scrollHeight,
    document.body.offsetHeight,
    document.documentElement.offsetHeight
  );
  window.parent.postMessage(
    {
      type: "async-learning-unit-builder:height",
      height
    },
    "*"
  );
}

export function isBlank(value = "") {
  return !value || !value.trim();
}
