import { createAttempt, createPublishedVersion, createUnit, normalizeUnit, validateUnit } from "./domain.js";
import { cloneDeep, normalizeEmail } from "./utils.js";

const STORAGE_KEYS = {
  author: "galub_author",
  units: "galub_units",
  versions: "galub_versions",
  attempts: "galub_attempts"
};

function hasFirebaseConfig(config) {
  const firebase = config?.firebase || {};
  return Boolean(firebase.apiKey && firebase.authDomain && firebase.projectId && firebase.appId);
}

export async function createRepository(config) {
  if (hasFirebaseConfig(config)) {
    try {
      return await createFirebaseRepository(config);
    } catch (error) {
      console.warn("Firebase init failed. Falling back to local demo mode.", error);
    }
  }
  return createLocalRepository(config);
}

function createLocalRepository(config) {
  const demoAuthor = config.demoAuthor;

  const load = (key, fallback) => {
    const raw = window.localStorage.getItem(key);
    if (!raw) return cloneDeep(fallback);
    try {
      return JSON.parse(raw);
    } catch (error) {
      return cloneDeep(fallback);
    }
  };

  const save = (key, value) => {
    window.localStorage.setItem(key, JSON.stringify(value));
  };

  const getUnits = () => load(STORAGE_KEYS.units, []);
  const setUnits = (units) => save(STORAGE_KEYS.units, units);
  const getVersions = () => load(STORAGE_KEYS.versions, []);
  const setVersions = (versions) => save(STORAGE_KEYS.versions, versions);
  const getAttempts = () => load(STORAGE_KEYS.attempts, []);
  const setAttempts = (attempts) => save(STORAGE_KEYS.attempts, attempts);

  return {
    mode: "demo",
    async getAuthor() {
      return load(STORAGE_KEYS.author, null);
    },
    async signInAuthor() {
      save(STORAGE_KEYS.author, demoAuthor);
      return demoAuthor;
    },
    async signOutAuthor() {
      window.localStorage.removeItem(STORAGE_KEYS.author);
    },
    async listUnits(authorId) {
      return getUnits()
        .filter((unit) => unit.ownerId === authorId)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    },
    async createUnit(author) {
      const unit = createUnit(author.id);
      const units = getUnits();
      units.push(unit);
      setUnits(units);
      return unit;
    },
    async getUnit(unitId) {
      return getUnits().find((unit) => unit.id === unitId) || null;
    },
    async saveUnit(unit) {
      const normalized = normalizeUnit(unit);
      const units = getUnits();
      const index = units.findIndex((item) => item.id === normalized.id);
      if (index >= 0) {
        units[index] = normalized;
      } else {
        units.push(normalized);
      }
      setUnits(units);
      return normalized;
    },
    async duplicateUnit(unitId, author) {
      const current = await this.getUnit(unitId);
      if (!current) {
        throw new Error("היחידה לא נמצאה.");
      }
      const duplicate = createUnit(author.id);
      duplicate.title = `${current.title} (עותק)`;
      duplicate.description = current.description;
      duplicate.segments = cloneDeep(current.segments);
      return this.saveUnit(duplicate);
    },
    async publishUnit(unitId) {
      const unit = await this.getUnit(unitId);
      if (!unit) {
        throw new Error("היחידה לא נמצאה.");
      }
      const issues = validateUnit(unit);
      if (issues.length) {
        throw new Error(issues.join("\n"));
      }
      const version = createPublishedVersion(unit);
      const versions = getVersions();
      versions.push(version);
      setVersions(versions);
      const units = getUnits();
      const index = units.findIndex((item) => item.id === unit.id);
      units[index] = {
        ...normalizeUnit(unit),
        publishedVersionId: version.id,
        status: "published",
        updatedAt: new Date().toISOString()
      };
      setUnits(units);
      return version;
    },
    async getPublishedUnit(versionId) {
      return getVersions().find((version) => version.id === versionId) || null;
    },
    async createOrResumeAttempt({ versionId, learnerName, learnerEmail }) {
      const attempts = getAttempts();
      const emailKey = normalizeEmail(learnerEmail);
      const existing = attempts.find(
        (attempt) =>
          attempt.unitVersionId === versionId &&
          attempt.learnerEmailKey === emailKey &&
          attempt.status === "active"
      );
      if (existing) {
        return existing;
      }
      const attempt = createAttempt(versionId, learnerName, learnerEmail);
      attempts.push(attempt);
      setAttempts(attempts);
      return attempt;
    },
    async getAttempt(attemptId) {
      return getAttempts().find((attempt) => attempt.id === attemptId) || null;
    },
    async getSegmentResponses(attemptId) {
      const attempt = await this.getAttempt(attemptId);
      return cloneDeep(attempt?.segmentResponses || {});
    },
    async saveSegmentResponse(attemptId, segmentId, response) {
      const attempts = getAttempts();
      const index = attempts.findIndex((attempt) => attempt.id === attemptId);
      if (index < 0) {
        throw new Error("ניסיון העבודה לא נמצא.");
      }
      const payload = {
        segmentId,
        answers: cloneDeep(response?.answers || {}),
        checks: cloneDeep(response?.checks || {}),
        optionOrders: cloneDeep(response?.optionOrders || {}),
        updatedAt: new Date().toISOString()
      };
      attempts[index].segmentResponses = attempts[index].segmentResponses || {};
      attempts[index].segmentResponses[segmentId] = payload;
      attempts[index].updatedAt = payload.updatedAt;
      setAttempts(attempts);
      return cloneDeep(payload);
    },
    async submitAttempt(attemptId) {
      const attempts = getAttempts();
      const index = attempts.findIndex((attempt) => attempt.id === attemptId);
      if (index < 0) {
        throw new Error("ניסיון העבודה לא נמצא.");
      }
      attempts[index].status = "submitted";
      attempts[index].submittedAt = new Date().toISOString();
      attempts[index].updatedAt = attempts[index].submittedAt;
      setAttempts(attempts);
      return cloneDeep(attempts[index]);
    },
    async exportCanonicalPdf(payload) {
      if (config?.appsScript?.webAppUrl) {
        return postToAppsScript(config.appsScript.webAppUrl, "exportPdf", payload);
      }
      return {
        ok: true,
        mode: "demo",
        message: "אין כרגע חיבור ל-Apps Script, לכן ייצוא ה-PDF זמין דרך הדפדפן בלבד."
      };
    },
    async finalizeSubmission(payload) {
      if (config?.appsScript?.webAppUrl) {
        return postToAppsScript(config.appsScript.webAppUrl, "finalizeSubmission", payload);
      }
      return {
        ok: true,
        mode: "demo",
        message: "ההגשה נשמרה מקומית. אם תרצו לשמור גם PDF ב-Google Drive, צריך להגדיר Apps Script."
      };
    }
  };
}

async function createFirebaseRepository(config) {
  const [{ initializeApp }, authModule, firestoreModule] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js")
  ]);

  const app = initializeApp(config.firebase);
  const auth = authModule.getAuth(app);
  const db = firestoreModule.getFirestore(app);

  let currentUser = null;
  await new Promise((resolve) => {
    const unsubscribe = authModule.onAuthStateChanged(auth, (user) => {
      currentUser = user
        ? {
            id: user.uid,
            name: user.displayName || "מרצה",
            email: user.email || ""
          }
        : null;
      unsubscribe();
      resolve();
    });
  });

  const mapDoc = (docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() });

  return {
    mode: "firebase",
    async getAuthor() {
      return currentUser;
    },
    async signInAuthor() {
      const provider = new authModule.GoogleAuthProvider();
      const result = await authModule.signInWithPopup(auth, provider);
      currentUser = {
        id: result.user.uid,
        name: result.user.displayName || "מרצה",
        email: result.user.email || ""
      };
      return currentUser;
    },
    async signOutAuthor() {
      await authModule.signOut(auth);
      currentUser = null;
    },
    async listUnits(authorId) {
      const snapshot = await firestoreModule.getDocs(
        firestoreModule.query(
          firestoreModule.collection(db, "units"),
          firestoreModule.where("ownerId", "==", authorId)
        )
      );
      return snapshot.docs
        .map(mapDoc)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    },
    async createUnit(author) {
      const unit = createUnit(author.id);
      await firestoreModule.setDoc(firestoreModule.doc(db, "units", unit.id), unit);
      return unit;
    },
    async getUnit(unitId) {
      const snapshot = await firestoreModule.getDoc(firestoreModule.doc(db, "units", unitId));
      return snapshot.exists() ? mapDoc(snapshot) : null;
    },
    async saveUnit(unit) {
      const normalized = normalizeUnit(unit);
      await firestoreModule.setDoc(firestoreModule.doc(db, "units", normalized.id), normalized);
      return normalized;
    },
    async duplicateUnit(unitId, author) {
      const current = await this.getUnit(unitId);
      if (!current) {
        throw new Error("היחידה לא נמצאה.");
      }
      const duplicate = createUnit(author.id);
      duplicate.title = `${current.title} (עותק)`;
      duplicate.description = current.description;
      duplicate.segments = cloneDeep(current.segments);
      return this.saveUnit(duplicate);
    },
    async publishUnit(unitId) {
      const unit = await this.getUnit(unitId);
      if (!unit) {
        throw new Error("היחידה לא נמצאה.");
      }
      const issues = validateUnit(unit);
      if (issues.length) {
        throw new Error(issues.join("\n"));
      }
      const version = createPublishedVersion(unit);
      await firestoreModule.setDoc(firestoreModule.doc(db, "publishedUnitVersions", version.id), version);
      const normalized = normalizeUnit({
        ...unit,
        publishedVersionId: version.id,
        status: "published"
      });
      await firestoreModule.setDoc(firestoreModule.doc(db, "units", unit.id), normalized);
      return version;
    },
    async getPublishedUnit(versionId) {
      const snapshot = await firestoreModule.getDoc(
        firestoreModule.doc(db, "publishedUnitVersions", versionId)
      );
      return snapshot.exists() ? mapDoc(snapshot) : null;
    },
    async createOrResumeAttempt({ versionId, learnerName, learnerEmail }) {
      const emailKey = normalizeEmail(learnerEmail);
      const snapshot = await firestoreModule.getDocs(
        firestoreModule.query(
          firestoreModule.collection(db, "attempts"),
          firestoreModule.where("learnerEmailKey", "==", emailKey)
        )
      );
      const existing = snapshot.docs
        .map(mapDoc)
        .find((attempt) => attempt.unitVersionId === versionId && attempt.status === "active");
      if (existing) {
        return existing;
      }
      const attempt = createAttempt(versionId, learnerName, learnerEmail);
      attempt.attemptToken = attempt.id;
      await firestoreModule.setDoc(firestoreModule.doc(db, "attempts", attempt.id), attempt);
      return attempt;
    },
    async getAttempt(attemptId) {
      const snapshot = await firestoreModule.getDoc(firestoreModule.doc(db, "attempts", attemptId));
      return snapshot.exists() ? mapDoc(snapshot) : null;
    },
    async getSegmentResponses(attemptId) {
      const snapshot = await firestoreModule.getDocs(
        firestoreModule.collection(db, "attempts", attemptId, "segmentResponses")
      );
      return snapshot.docs.reduce((acc, docSnapshot) => {
        acc[docSnapshot.id] = docSnapshot.data();
        return acc;
      }, {});
    },
    async saveSegmentResponse(attemptId, segmentId, response) {
      const payload = {
        segmentId,
        answers: cloneDeep(response?.answers || {}),
        checks: cloneDeep(response?.checks || {}),
        optionOrders: cloneDeep(response?.optionOrders || {}),
        updatedAt: new Date().toISOString()
      };
      await firestoreModule.setDoc(
        firestoreModule.doc(db, "attempts", attemptId, "segmentResponses", segmentId),
        payload
      );
      await firestoreModule.updateDoc(firestoreModule.doc(db, "attempts", attemptId), {
        updatedAt: payload.updatedAt
      });
      return payload;
    },
    async submitAttempt(attemptId) {
      const submittedAt = new Date().toISOString();
      await firestoreModule.updateDoc(firestoreModule.doc(db, "attempts", attemptId), {
        status: "submitted",
        submittedAt,
        updatedAt: submittedAt
      });
      return this.getAttempt(attemptId);
    },
    async exportCanonicalPdf(payload) {
      if (!config?.appsScript?.webAppUrl) {
        return {
          ok: false,
          message: "לא הוגדר URL של Apps Script."
        };
      }
      return postToAppsScript(config.appsScript.webAppUrl, "exportPdf", payload);
    },
    async finalizeSubmission(payload) {
      if (!config?.appsScript?.webAppUrl) {
        return {
          ok: false,
          message: "לא הוגדר URL של Apps Script."
        };
      }
      return postToAppsScript(config.appsScript.webAppUrl, "finalizeSubmission", payload);
    }
  };
}

async function postToAppsScript(url, action, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      action,
      payload
    })
  });

  if (!response.ok) {
    throw new Error(`Apps Script error: ${response.status}`);
  }

  return response.json();
}
