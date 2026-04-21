# בונה יחידות לימוד אסינכרוניות, Hebrew RTL-First

יישום סטטי ללא תהליך build, שנועד לרוץ ישירות על Firebase Hosting ולהשתלב בתוך Moodle או Google Sites. המערכת כוללת:

- פורטל מרצים ליצירה, עריכה, שכפול ופרסום יחידות
- נגן סטודנטים להשלים יחידה עצמאית עם שמירה אוטומטית
- ייצוא PDF מתוך הממשק, ואפשרות לשמירה נוספת דרך Google Apps Script
- Firebase Auth + Firestore כאשר יש קונפיגורציה אמיתית
- מצב הדגמה מקומי דרך `localStorage` כאשר הקונפיגורציה חסרה

## מבנה הפרויקט

- `index.html`: מעטפת ה-SPA
- `styles.css`: עיצוב עברי RTL מלא, כולל הדפסה
- `src/app-config.js`: קובץ קונפיגורציה מקומי
- `src/domain.js`: מודל הנתונים, factories וולידציה
- `src/repository.js`: שכבת אחסון ל-Firebase או local demo
- `src/main.js`: router, rendering ו-flow של מרצה/סטודנט
- `firestore.rules`: חוקי אבטחה התחלתיים
- `apps-script/`: חבילת Apps Script עבור PDF והגשות

## הגדרה

1. ערכו את [src/app-config.js](/c:/Users/sharo/Desktop/פרוייקט%20קוד/אסינכרוני%20גנרי/src/app-config.js:1) והכניסו פרטי Firebase אמיתיים.
2. הגדירו `appsScript.webAppUrl` אחרי פריסה של Google Apps Script.
3. פרסמו את האתר ל-Firebase Hosting עם rewrite ל-`index.html`.
4. הטמיעו את ה-URL בתוך Moodle או Google Sites.

## קונפיגורציה של Firebase

מינימום שדות נדרשים:

- `apiKey`
- `authDomain`
- `projectId`
- `appId`

שדות אופציונליים:

- `storageBucket`
- `messagingSenderId`

כאשר השדות חסרים, המערכת עוברת אוטומטית למצב הדגמה מקומי.

## Google Apps Script

בתיקייה `apps-script/` יש:

- `Code.gs`: נקודת כניסה ל-`doPost`
- `PdfTemplate.html`: תבנית RTL לעיבוד PDF
- `appsscript.json`: מניפסט בסיסי

יש להגדיר ב-Script Properties אופציונליים:

- `PDF_OUTPUT_FOLDER_ID`
- `SUBMISSION_LOG_SHEET_ID`

## מגבלות ידועות

- עריכת rich text מבוססת על `document.execCommand`, כדי לשמור על תאימות ללא build.
- ייצוא PDF נשען על חלון ההדפסה של המשתמש.
- חוקי Firestore המצורפים הם בסיס טוב ל-v1, אבל כדאי להקשיח אותם לפני production.

## תרחיש עבודה מהיר

1. מרצה נכנס לפורטל המחבר.
2. יוצר יחידה, מוסיף מקטעים ובלוקים.
3. מפרסם גרסה.
4. שולח את הקישור `/u/<publishedVersionId>` לסטודנטים.
5. סטודנט מזין שם ואימייל, ממלא תשובות, שומר אוטומטית, מייצא PDF ומגיש.
